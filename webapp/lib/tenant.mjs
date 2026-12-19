// Một "Tenant" là toàn bộ phần bắt cuốc của MỘT tài khoản người dùng:
// phiên Zalo, cài đặt, nhóm, lịch sử cuốc, Telegram và thông báo đẩy.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import * as webpush from 'web-push';
import { Zalo, ThreadType, LoginQRCallbackEventType, CloseReason } from 'zca-js';

const require = createRequire(import.meta.url);
const { evaluate } = require('./keyword.js');

const MAX_RIDES = 300;
const MAX_PUSH_SUBS = 20;
const STALE_MS = 60_000; // bỏ qua tin cũ hơn mức này (tránh nhận nhầm sau khi kết nối lại)
const NOT_PENDING = 'Cuốc này không còn chờ nhận.';

export const DEFAULT_SETTINGS = {
  enabled: false,
  autoMode: false,
  quote: true,
  newGroupsEnabled: true,
  replyText: 'nhận',
  scheduledReplyText: 'nhận',
  delayMs: 0,
  accept: '',
  scheduled: '',
  exclude: '',
};

export function errText(e) {
  return e instanceof Error ? e.message : String(e);
}

export function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

export function writeJson(file, value) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

export class Tenant {
  /**
   * @param {string} id   mã người dùng
   * @param {string} dir  thư mục dữ liệu riêng của người dùng
   * @param {string} label tên dùng trong log
   */
  constructor(id, dir, label) {
    this.id = id;
    this.dir = dir;
    this.label = label;
    fs.mkdirSync(dir, { recursive: true });

    this.settings = { ...DEFAULT_SETTINGS, ...this.read('settings.json', {}) };
    /** @type {Record<string, {name: string, enabled: boolean}>} */
    this.groups = this.read('groups.json', {});
    this.rides = this.read('rides.json', []).map((r) =>
      r.status === 'pending' || r.status === 'sending'
        ? { ...r, status: 'expired', statusText: 'Hết hạn (máy chủ đã khởi động lại)' }
        : r
    );
    /** @type {{endpoint: string, keys: {p256dh: string, auth: string}}[]} */
    this.pushSubs = this.read('push.json', []);
    /** Mã nhận thông báo của app điện thoại (dịch vụ đẩy Expo), dạng "ExponentPushToken[...]". */
    this.expoTokens = this.read('expo.json', []);
    this.tg = { token: '', chatId: null, botName: '', ...this.read('telegram.json', {}) };

    this.status = { state: 'logged_out', qr: null, account: null, message: '' };
    this.sockets = new Set();
    this.running = false;

    this.zalo = new Zalo({ selfListen: false, checkUpdate: false, logging: false });
    this.api = null;
    this.generation = 0; // tăng mỗi lần đổi phiên để bỏ qua sự kiện của phiên cũ
    this.qrActions = null;
    this.qrCancelled = false;
    this.pending = new Map(); // rideId -> { threadId, data } cho chế độ nhận 1 chạm
    this.seenMsgIds = new Set();
    this.ridesTimer = null;

    this.tgPairCode = null;
    this.tgAbort = null;
    this.tgOffset = 0;
    this.tgMessages = new Map(); // rideId -> message_id của tin báo trên Telegram
  }

  // ------------------------------------------------------------ tiện ích
  read(name, fallback) {
    return readJson(path.join(this.dir, name), fallback);
  }

  write(name, value) {
    writeJson(path.join(this.dir, name), value);
  }

  log(...args) {
    console.error(`[${this.label}]`, ...args);
  }

  broadcast(msg) {
    const data = JSON.stringify(msg);
    for (const ws of this.sockets) if (ws.readyState === 1) ws.send(data);
  }

  closeSockets() {
    for (const ws of this.sockets) ws.close();
    this.sockets.clear();
  }

  snapshot() {
    return {
      status: this.status,
      settings: this.settings,
      groups: this.groups,
      rides: this.rides,
      telegram: this.tgPublic(),
    };
  }

  setStatus(patch) {
    Object.assign(this.status, patch);
    this.broadcast({ type: 'status', status: this.status });
  }

  saveRidesSoon() {
    if (this.ridesTimer) return;
    this.ridesTimer = setTimeout(() => {
      this.ridesTimer = null;
      this.write('rides.json', this.rides);
    }, 500);
  }

  flush() {
    if (!this.ridesTimer) return;
    clearTimeout(this.ridesTimer);
    this.ridesTimer = null;
    this.write('rides.json', this.rides);
  }

  // ------------------------------------------------------------ vòng đời
  /** Bắt đầu chạy: tự đăng nhập lại Zalo bằng phiên đã lưu và bật Telegram. */
  start() {
    if (this.running) return;
    this.running = true;
    this.loginSaved();
    this.tgStart();
  }

  /** Dừng mọi hoạt động (khi tài khoản bị khóa/hết hạn hoặc tắt máy chủ). Giữ nguyên phiên Zalo đã lưu. */
  stop(message = '') {
    this.running = false;
    this.qrCancelled = true;
    try {
      this.qrActions?.abort();
    } catch { /* không có mã QR đang chờ */ }
    this.qrActions = null;
    this.detach();
    this.tgStop();
    this.pending.clear();
    this.flush();
    this.setStatus({ state: 'logged_out', qr: null, account: null, message });
  }

  /** Dừng và xóa toàn bộ dữ liệu của người dùng. */
  destroy() {
    this.stop();
    this.closeSockets();
    fs.rmSync(this.dir, { recursive: true, force: true });
  }

  // ------------------------------------------------------------ cài đặt, nhóm
  setSettings(next) {
    this.settings = next;
    this.write('settings.json', next);
    this.broadcast({ type: 'settings', settings: next });
  }

  saveGroups() {
    this.write('groups.json', this.groups);
    this.broadcast({ type: 'groups', groups: this.groups });
  }

  /** @returns {boolean} false nếu không tìm thấy nhóm */
  setGroupEnabled(id, enabled) {
    if (id === undefined) {
      for (const g of Object.values(this.groups)) g.enabled = enabled;
    } else if (Object.hasOwn(this.groups, id)) {
      this.groups[id].enabled = enabled;
    } else {
      return false;
    }
    this.saveGroups();
    return true;
  }

  async refreshGroups(gen = this.generation) {
    const all = await this.api.getAllGroups();
    const ids = Object.keys(all.gridVerMap || {});
    for (let i = 0; i < ids.length; i += 50) {
      if (gen !== this.generation) return;
      const info = await this.api.getGroupInfo(ids.slice(i, i + 50));
      for (const [id, g] of Object.entries(info.gridInfoMap || {})) {
        this.groups[id] = { name: g.name || id, enabled: this.groups[id]?.enabled ?? this.settings.newGroupsEnabled };
      }
    }
    this.saveGroups();
  }

  ensureGroup(id) {
    if (!this.groups[id]) {
      this.groups[id] = { name: `Nhóm ${id}`, enabled: this.settings.newGroupsEnabled };
      this.saveGroups();
      const gen = this.generation;
      this.api?.getGroupInfo(id).then((info) => {
        const name = info.gridInfoMap?.[id]?.name;
        if (!name || gen !== this.generation || !this.groups[id]) return;
        this.groups[id].name = name;
        this.saveGroups();
      }).catch(() => {});
    }
    return this.groups[id];
  }

  // ------------------------------------------------------------ Zalo
  detach() {
    this.generation++;
    try {
      this.api?.listener.stop();
    } catch { /* phiên đã đóng */ }
    this.api = null;
  }

  async attach(newApi) {
    this.detach();
    const gen = this.generation;
    const api = (this.api = newApi);
    const live = () => gen === this.generation;

    api.listener.on('connected', () => live() && this.setStatus({ state: 'connected', message: '' }));
    api.listener.on('disconnected', () => live() && this.setStatus({ message: 'Mất kết nối, đang thử lại…' }));
    api.listener.on('closed', (code) => {
      if (!live()) return;
      const why =
        code === CloseReason.DuplicateConnection || code === CloseReason.KickConnection
          ? 'Zalo Web đang được mở ở nơi khác nên phiên này bị ngắt. Đóng Zalo Web rồi bấm Kết nối lại.'
          : `Kết nối đã đóng (mã ${code}).`;
      this.setStatus({ state: 'disconnected', message: why });
      this.tgSend(`⚠️ Mất kết nối Zalo. ${why}`);
      this.pushSend({ id: 'zalo-status', title: 'Mất kết nối Zalo', body: why });
    });
    api.listener.on('error', (e) => this.log('Lỗi listener:', errText(e)));
    api.listener.on('message', (m) => {
      if (!live()) return;
      try {
        this.onMessage(m);
      } catch (e) {
        this.log('Lỗi xử lý tin:', errText(e));
      }
    });
    api.listener.start({ retryOnClose: true });
    this.setStatus({ state: 'connecting', qr: null, message: '' });

    try {
      const { profile } = await api.fetchAccountInfo();
      if (live()) this.setStatus({ account: { name: profile.displayName || profile.zaloName || 'Tài khoản Zalo', avatar: profile.avatar || '' } });
    } catch (e) {
      this.log('Không lấy được thông tin tài khoản:', errText(e));
    }
    this.refreshGroups(gen).catch((e) => this.log('Không tải được danh sách nhóm:', errText(e)));
  }

  async loginSaved() {
    const cred = this.read('credentials.json', null);
    if (!cred) return false;
    this.setStatus({ state: 'connecting', qr: null, message: '' });
    try {
      const api = await this.zalo.login(cred);
      if (!this.running) return false;
      await this.attach(api);
      return true;
    } catch (e) {
      this.log('Đăng nhập lại thất bại:', errText(e));
      this.setStatus({ state: 'logged_out', account: null, message: 'Phiên Zalo đã hết hạn, hãy quét mã QR lại.' });
      return false;
    }
  }

  async loginQr() {
    if (!this.running || ['qr', 'scanned', 'connecting'].includes(this.status.state)) return;
    this.detach();
    this.qrCancelled = false;
    this.setStatus({ state: 'qr', qr: null, account: null, message: '' });
    try {
      const newApi = await this.zalo.loginQR({}, (ev) => {
        switch (ev.type) {
          case LoginQRCallbackEventType.QRCodeGenerated:
            this.qrActions = ev.actions;
            this.setStatus({ state: 'qr', qr: ev.data.image, message: '' });
            break;
          case LoginQRCallbackEventType.QRCodeExpired:
            ev.actions.retry();
            break;
          case LoginQRCallbackEventType.QRCodeScanned:
            this.setStatus({ state: 'scanned', qr: null, account: { name: ev.data.display_name, avatar: ev.data.avatar } });
            break;
          case LoginQRCallbackEventType.QRCodeDeclined:
            this.setStatus({ state: 'qr', qr: null, account: null, message: 'Bạn đã từ chối trên điện thoại. Đang tạo mã mới…' });
            ev.actions.retry();
            break;
          case LoginQRCallbackEventType.GotLoginInfo:
            this.write('credentials.json', ev.data);
            break;
        }
      });
      this.qrActions = null;
      if (!this.running) return;
      await this.attach(newApi);
    } catch (e) {
      this.qrActions = null;
      // Người dùng tự bấm Hủy thì không báo lỗi.
      if (this.running) {
        this.setStatus({ state: 'logged_out', qr: null, account: null, message: this.qrCancelled ? '' : `Đăng nhập chưa thành công: ${errText(e)}` });
      }
    }
  }

  /** Đăng xuất Zalo và xóa phiên đã lưu. */
  logoutZalo() {
    this.qrCancelled = true;
    try {
      this.qrActions?.abort();
    } catch { /* không có mã QR đang chờ */ }
    this.qrActions = null;
    this.detach();
    this.pending.clear();
    fs.rmSync(path.join(this.dir, 'credentials.json'), { force: true });
    this.setStatus({ state: 'logged_out', qr: null, account: null, message: '' });
  }

  // ------------------------------------------------------------ cuốc
  updateRide(id, patch) {
    const ride = this.rides.find((r) => r.id === id);
    if (!ride) return;
    Object.assign(ride, patch);
    this.saveRidesSoon();
    this.broadcast({ type: 'ride', ride });
    this.tgSyncRide(ride);
  }

  async sendReply(ride, src, how) {
    const text = ride.scheduled ? this.settings.scheduledReplyText : this.settings.replyText;
    if (!this.api) {
      this.updateRide(ride.id, { status: 'failed', statusText: 'Chưa kết nối Zalo' });
      return;
    }
    try {
      await this.api.sendMessage(this.settings.quote ? { msg: text, quote: src.data } : { msg: text }, src.threadId, ThreadType.Group);
      this.updateRide(ride.id, { status: 'accepted', statusText: `${how}: "${text}"` });
    } catch (e) {
      this.updateRide(ride.id, { status: 'failed', statusText: `Gửi thất bại: ${errText(e)}` });
    }
  }

  onMessage(m) {
    if (!this.running || m.type !== ThreadType.Group || m.isSelf) return;
    const text = m.data.content;
    if (typeof text !== 'string' || !text.trim()) return;

    const msgId = String(m.data.msgId);
    if (this.seenMsgIds.has(msgId)) return;
    this.seenMsgIds.add(msgId);
    if (this.seenMsgIds.size > 2000) this.seenMsgIds.delete(this.seenMsgIds.values().next().value);

    const group = this.ensureGroup(m.threadId);
    const s = this.settings;
    if (!s.enabled || !group.enabled) return;

    const ts = Number(m.data.ts);
    if (Number.isFinite(ts) && Date.now() - ts > STALE_MS) return;

    const result = evaluate(text, s.accept, s.scheduled, s.exclude);
    if (result.kind !== 'ACCEPT' && result.kind !== 'SCHEDULED') return;

    const ride = {
      id: crypto.randomUUID(),
      time: Date.now(),
      groupId: m.threadId,
      group: group.name,
      sender: m.data.dName || '',
      text,
      rule: result.rule,
      scheduled: result.kind === 'SCHEDULED',
      status: s.autoMode ? 'sending' : 'pending',
      statusText: s.autoMode ? 'Đang gửi…' : 'Chờ bạn chọn Nhận cuốc hoặc Không nhận',
    };
    this.rides.unshift(ride);
    for (const old of this.rides.splice(MAX_RIDES)) this.pending.delete(old.id);
    this.saveRidesSoon();
    this.broadcast({ type: 'ride', ride, isNew: true });
    this.tgNotifyRide(ride);
    this.pushSend({
      id: ride.id,
      title: `${s.autoMode ? 'Cuốc mới (tự động nhận)' : 'Cuốc mới'} • ${ride.group}`,
      body: `${ride.sender ? ride.sender + ': ' : ''}${ride.text}`.slice(0, 300),
      pending: ride.status === 'pending',
    });

    const src = { threadId: m.threadId, data: m.data };
    if (s.autoMode) setTimeout(() => this.sendReply(ride, src, 'Đã tự động nhận'), s.delayMs);
    else this.pending.set(ride.id, src);
  }

  /** Nhận một cuốc đang chờ (dùng chung cho trang web, thông báo đẩy và nút bấm Telegram). */
  async acceptRide(id) {
    const ride = this.rides.find((r) => r.id === id);
    const src = this.pending.get(id);
    if (!ride || !src || ride.status !== 'pending') return { ok: false, gone: true, text: NOT_PENDING };
    this.pending.delete(id);
    this.updateRide(id, { status: 'sending', statusText: 'Đang gửi…' });
    await this.sendReply(ride, src, 'Đã nhận');
    return { ok: ride.status === 'accepted', text: ride.statusText };
  }

  skipRide(id) {
    const ride = this.rides.find((r) => r.id === id);
    if (!ride || ride.status !== 'pending') return { ok: false, gone: true, text: NOT_PENDING };
    this.pending.delete(id);
    this.updateRide(id, { status: 'skipped', statusText: 'Không nhận' });
    return { ok: true, text: 'Không nhận' };
  }

  clearRides() {
    this.rides = [];
    this.pending.clear();
    this.saveRidesSoon();
    this.broadcast({ type: 'rides', rides: this.rides });
  }

  // ------------------------------------------------------------ thông báo đẩy (Web Push)
  pushAdd(sub) {
    this.pushSubs = this.pushSubs.filter((s) => s.endpoint !== sub.endpoint);
    this.pushSubs.push(sub);
    this.pushSubs = this.pushSubs.slice(-MAX_PUSH_SUBS);
    this.write('push.json', this.pushSubs);
  }

  pushRemove(endpoint) {
    const before = this.pushSubs.length;
    this.pushSubs = this.pushSubs.filter((s) => s.endpoint !== endpoint);
    if (this.pushSubs.length !== before) this.write('push.json', this.pushSubs);
  }

  async pushOne(sub, payload) {
    const opts = { TTL: 120, urgency: 'high', timeout: 6_000 };
    // Đường truyền tới dịch vụ đẩy đôi khi chập chờn: lỗi mạng thì thử lại, tối đa 3 lần.
    for (let attempt = 1; ; attempt++) {
      try {
        await webpush.sendNotification(sub, payload, opts);
        return true;
      } catch (e) {
        if (e?.statusCode === 404 || e?.statusCode === 410) {
          this.pushRemove(sub.endpoint); // trình duyệt đã hủy đăng ký
          return false;
        }
        if (e?.statusCode || attempt >= 3) throw e;
      }
    }
  }

  /** Đẩy tới mọi trình duyệt người dùng đã đăng ký; trả về số lượt gửi thành công. */
  expoAdd(token) {
    this.expoTokens = [...this.expoTokens.filter((t) => t !== token), token].slice(-MAX_PUSH_SUBS);
    this.write('expo.json', this.expoTokens);
  }

  expoRemove(token) {
    const before = this.expoTokens.length;
    this.expoTokens = this.expoTokens.filter((t) => t !== token);
    if (this.expoTokens.length !== before) this.write('expo.json', this.expoTokens);
  }

  /** Gửi tới app điện thoại qua dịch vụ đẩy của Expo; trả về số thiết bị được nhận. */
  async expoSend(data) {
    if (!this.expoTokens.length) return 0;
    const tokens = [...this.expoTokens];
    const messages = tokens.map((to) => ({
      to,
      title: data.title,
      body: data.body,
      data: { id: data.id, pending: !!data.pending },
      sound: 'chime.wav', // iOS; Android lấy tiếng chuông từ kênh thông báo bên dưới
      channelId: 'rides', // kênh do app Android tạo (src/notify.ts)
      priority: 'high',
      ttl: 120,
      ...(data.pending ? { categoryId: 'ride' } : {}),
    }));
    for (let attempt = 1; ; attempt++) {
      try {
        const res = await fetch('https://exp.host/--/api/v2/push/send', {
          method: 'POST',
          headers: { accept: 'application/json', 'content-type': 'application/json' },
          body: JSON.stringify(messages),
          signal: AbortSignal.timeout(10_000),
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok || !Array.isArray(body.data)) throw new Error(`Expo trả về lỗi ${res.status}`);
        let ok = 0;
        body.data.forEach((ticket, i) => {
          if (ticket.status === 'ok') ok++;
          else if (ticket.details?.error === 'DeviceNotRegistered') this.expoRemove(tokens[i]); // app đã gỡ hoặc tắt thông báo
          else this.log('Thông báo app:', ticket.message || ticket.details?.error);
        });
        return ok;
      } catch (e) {
        if (attempt >= 3) {
          this.log('Thông báo app:', errText(e));
          return 0;
        }
      }
    }
  }

  /** Gửi tới mọi trình duyệt và app điện thoại của người dùng; trả về tổng số thiết bị được nhận. */
  async pushSend(data) {
    const [web, app] = await Promise.all([this.webPushSend(data), this.expoSend(data)]);
    return web + app;
  }

  pushCount() {
    return this.pushSubs.length + this.expoTokens.length;
  }

  async webPushSend(data) {
    if (!this.pushSubs.length) return 0;
    const payload = JSON.stringify(data);
    const results = await Promise.allSettled(this.pushSubs.map((sub) => this.pushOne(sub, payload)));
    for (const r of results) if (r.status === 'rejected') this.log('Thông báo đẩy:', r.reason?.statusCode || errText(r.reason));
    return results.filter((r) => r.status === 'fulfilled' && r.value).length;
  }

  // ------------------------------------------------------------ Telegram
  // Mã bot là bí mật: chỉ lưu ở telegram.json, không gửi về trình duyệt hay ghi ra log.
  tgPublic() {
    const tg = this.tg;
    return {
      configured: !!tg.token,
      linked: !!tg.chatId,
      botName: tg.botName,
      pairCode: tg.token && !tg.chatId ? this.tgPairCode : null,
    };
  }

  tgChanged() {
    this.broadcast({ type: 'telegram', telegram: this.tgPublic() });
  }

  async tgCall(method, body, { token = this.tg.token, signal } = {}) {
    let res;
    try {
      res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body || {}),
        signal: signal || AbortSignal.timeout(15_000),
      });
    } catch (e) {
      if (e?.name === 'AbortError') throw e;
      throw new Error('Không kết nối được tới Telegram.'); // không lặp lại lỗi gốc vì có thể chứa mã bot
    }
    const data = await res.json().catch(() => ({}));
    if (!data.ok) throw new Error(data.description || `Telegram trả về lỗi ${res.status}`);
    return data.result;
  }

  /** Gửi một dòng thông báo tới chat đã liên kết; lỗi chỉ ghi log, không làm hỏng luồng chính. */
  tgSend(text, extra) {
    if (!this.tg.token || !this.tg.chatId) return Promise.resolve(null);
    return this.tgCall('sendMessage', { chat_id: this.tg.chatId, text, ...extra }).catch((e) => {
      this.log('Telegram:', errText(e));
      return null;
    });
  }

  tgRideText(ride) {
    const head = `🚕 Cuốc mới • ${ride.group}${ride.scheduled ? ' • hẹn giờ' : ''}`;
    const body = `${ride.sender ? ride.sender + ': ' : ''}${ride.text}`.slice(0, 3500);
    return `${head}\n\n${body}\n\n— ${ride.statusText}`;
  }

  tgRideButtons(ride) {
    if (ride.status !== 'pending') return { inline_keyboard: [] };
    return {
      inline_keyboard: [[
        { text: '✅ NHẬN CUỐC', callback_data: `a:${ride.id}` },
        { text: 'Không nhận', callback_data: `s:${ride.id}` },
      ]],
    };
  }

  async tgNotifyRide(ride) {
    const before = this.tgRideText(ride);
    const sent = await this.tgSend(before, { reply_markup: this.tgRideButtons(ride) });
    if (!sent) return;
    this.tgMessages.set(ride.id, sent.message_id);
    if (this.tgMessages.size > MAX_RIDES) this.tgMessages.delete(this.tgMessages.keys().next().value);
    // Trạng thái có thể đã đổi trong lúc tin đang gửi (tự động nhận rất nhanh).
    if (this.tgRideText(ride) !== before) this.tgSyncRide(ride);
  }

  tgSyncRide(ride) {
    const messageId = this.tgMessages.get(ride.id);
    if (!messageId || !this.tg.token || !this.tg.chatId) return;
    this.tgCall('editMessageText', {
      chat_id: this.tg.chatId,
      message_id: messageId,
      text: this.tgRideText(ride),
      reply_markup: this.tgRideButtons(ride),
    }).catch((e) => {
      if (!/not modified/i.test(errText(e))) this.log('Telegram:', errText(e));
    });
  }

  async tgHandle(update) {
    const tg = this.tg;
    const msg = update.message;
    if (msg?.text) {
      const text = msg.text.trim();
      const reply = (t) => this.tgCall('sendMessage', { chat_id: msg.chat.id, text: t }).catch(() => {});
      if (!tg.chatId) {
        if (msg.chat.type === 'private' && this.tgPairCode && text === this.tgPairCode) {
          tg.chatId = msg.chat.id;
          this.tgPairCode = null;
          this.write('telegram.json', tg);
          this.tgChanged();
          await reply('✅ Đã liên kết. Từ giờ cuốc mới sẽ được báo vào đây.');
        } else {
          await reply('Hãy gửi mã ghép nối 6 số đang hiện trên bảng điều khiển (tab Telegram).');
        }
      } else if (msg.chat.id === tg.chatId) {
        const waiting = this.rides.filter((r) => r.status === 'pending').length;
        const s = this.settings;
        await reply(
          `Zalo: ${this.status.state === 'connected' ? 'đã kết nối' : 'CHƯA kết nối'}\n` +
          `Bắt cuốc: ${s.enabled ? 'đang bật' : 'đang tắt'} (${s.autoMode ? 'tự động nhận' : 'hỏi trước khi nhận'})\n` +
          `Cuốc đang chờ: ${waiting}`
        );
      }
      return;
    }

    const cq = update.callback_query;
    if (!cq) return;
    const answer = (text) => this.tgCall('answerCallbackQuery', { callback_query_id: cq.id, text }).catch(() => {});
    // Chỉ chat đã liên kết mới được bấm nút.
    if (!tg.chatId || cq.message?.chat?.id !== tg.chatId) return answer('Không có quyền.');
    const [action, id] = String(cq.data || '').split(':');
    if (action === 'a') return answer((await this.acceptRide(id)).text.slice(0, 190));
    if (action === 's') return answer(this.skipRide(id).text);
    return answer('Không hiểu lệnh.');
  }

  tgStop() {
    this.tgAbort?.abort();
    this.tgAbort = null;
  }

  tgStart() {
    this.tgStop();
    const token = this.tg.token;
    if (!token || !this.running) return;
    if (!this.tg.chatId && !this.tgPairCode) this.tgPairCode = String(crypto.randomInt(100000, 1000000));
    const ctl = (this.tgAbort = new AbortController());
    (async () => {
      while (!ctl.signal.aborted) {
        try {
          const updates = await this.tgCall(
            'getUpdates',
            { offset: this.tgOffset, timeout: 25, allowed_updates: ['message', 'callback_query'] },
            { token, signal: AbortSignal.any([ctl.signal, AbortSignal.timeout(40_000)]) }
          );
          for (const u of updates) {
            this.tgOffset = u.update_id + 1;
            if (ctl.signal.aborted) return;
            await this.tgHandle(u).catch((e) => this.log('Telegram:', errText(e)));
          }
        } catch (e) {
          if (ctl.signal.aborted) return;
          if (e?.name !== 'TimeoutError') this.log('Telegram:', errText(e));
          await new Promise((r) => setTimeout(r, 5000));
        }
      }
    })();
  }

  /** Lưu mã bot mới (đã kiểm tra hợp lệ với Telegram). Ném lỗi nếu Telegram từ chối. */
  async tgSetToken(token) {
    const me = await this.tgCall('getMe', {}, { token });
    this.tg = { token, chatId: null, botName: me.username || '' };
    this.tgPairCode = null;
    this.tgOffset = 0;
    this.tgMessages.clear();
    this.write('telegram.json', this.tg);
    this.tgStart();
    this.tgChanged();
  }

  tgClear() {
    this.tgStop();
    this.tg = { token: '', chatId: null, botName: '' };
    this.tgPairCode = null;
    this.tgMessages.clear();
    fs.rmSync(path.join(this.dir, 'telegram.json'), { force: true });
    this.tgChanged();
  }
}
