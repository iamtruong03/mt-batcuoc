// MT BắtCuốc – hệ thống bắt cuốc trên nền web.
// Chạy: npm start   (xem biến môi trường ở phần CẤU HÌNH bên dưới)

import express from 'express';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { WebSocketServer } from 'ws';
import * as webpush from 'web-push';
import { Zalo, ThreadType, LoginQRCallbackEventType, CloseReason } from 'zca-js';

const require = createRequire(import.meta.url);
const { evaluate } = require('./lib/keyword.js');

// ---------------------------------------------------------------- CẤU HÌNH
const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '127.0.0.1'; // đặt HOST=0.0.0.0 khi chạy sau reverse proxy HTTPS
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, 'data');
const TRUST_PROXY = process.env.TRUST_PROXY === '1';
const MAX_RIDES = 300;
const STALE_MS = 60_000; // bỏ qua tin cũ hơn mức này (tránh nhận nhầm sau khi kết nối lại)
const SESSION_MS = 7 * 24 * 3600 * 1000;

fs.mkdirSync(DATA_DIR, { recursive: true });

// ---------------------------------------------------------------- LƯU TRỮ
function readJson(name, fallback) {
  try {
    return JSON.parse(fs.readFileSync(path.join(DATA_DIR, name), 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJson(name, value) {
  const file = path.join(DATA_DIR, name);
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

const DEFAULT_SETTINGS = {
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

let settings = { ...DEFAULT_SETTINGS, ...readJson('settings.json', {}) };
/** @type {Record<string, {name: string, enabled: boolean}>} */
let groups = readJson('groups.json', {});
let rides = readJson('rides.json', []).map((r) =>
  r.status === 'pending' || r.status === 'sending'
    ? { ...r, status: 'expired', statusText: 'Hết hạn (máy chủ đã khởi động lại)' }
    : r
);

let ridesTimer = null;
function saveRidesSoon() {
  if (ridesTimer) return;
  ridesTimer = setTimeout(() => {
    ridesTimer = null;
    writeJson('rides.json', rides);
  }, 500);
}

// Mật khẩu trang điều khiển: lấy từ ADMIN_PASSWORD, nếu không có thì tự sinh và lưu lại.
let adminPassword = process.env.ADMIN_PASSWORD;
if (!adminPassword) {
  const cfg = readJson('admin.json', null);
  if (cfg?.password) adminPassword = cfg.password;
  else {
    adminPassword = crypto.randomBytes(9).toString('base64url');
    writeJson('admin.json', { password: adminPassword });
  }
  console.log(`Mật khẩu trang điều khiển: ${adminPassword}  (đổi bằng biến ADMIN_PASSWORD)`);
}

// ---------------------------------------------------------------- PHÁT TRẠNG THÁI
const wss = new WebSocketServer({ noServer: true });

function broadcast(msg) {
  const data = JSON.stringify(msg);
  for (const client of wss.clients) if (client.readyState === 1) client.send(data);
}

const status = { state: 'logged_out', qr: null, account: null, message: '' };

function setStatus(patch) {
  Object.assign(status, patch);
  broadcast({ type: 'status', status });
}

// ---------------------------------------------------------------- ZALO
const zalo = new Zalo({ selfListen: false, checkUpdate: false, logging: false });
let api = null;
let generation = 0; // tăng mỗi lần đổi phiên để bỏ qua sự kiện của phiên cũ
let qrActions = null;
let qrCancelled = false;
const pending = new Map(); // rideId -> { threadId, data } cho chế độ nhận 1 chạm
const seenMsgIds = new Set();

function errText(e) {
  return e instanceof Error ? e.message : String(e);
}

function detach() {
  generation++;
  try {
    api?.listener.stop();
  } catch { /* phiên đã đóng */ }
  api = null;
}

async function attach(newApi) {
  detach();
  const gen = generation;
  api = newApi;
  const live = () => gen === generation;

  api.listener.on('connected', () => live() && setStatus({ state: 'connected', message: '' }));
  api.listener.on('disconnected', () => live() && setStatus({ message: 'Mất kết nối, đang thử lại…' }));
  api.listener.on('closed', (code) => {
    if (!live()) return;
    const why =
      code === CloseReason.DuplicateConnection || code === CloseReason.KickConnection
        ? 'Zalo Web đang được mở ở nơi khác nên phiên này bị ngắt. Đóng Zalo Web rồi bấm Kết nối lại.'
        : `Kết nối đã đóng (mã ${code}).`;
    setStatus({ state: 'disconnected', message: why });
    tgSend(`⚠️ Mất kết nối Zalo. ${why}`);
    pushSend({ id: 'zalo-status', title: 'Mất kết nối Zalo', body: why });
  });
  api.listener.on('error', (e) => console.error('Lỗi listener:', errText(e)));
  api.listener.on('message', (m) => {
    if (!live()) return;
    try {
      onMessage(m);
    } catch (e) {
      console.error('Lỗi xử lý tin:', errText(e));
    }
  });
  api.listener.start({ retryOnClose: true });
  setStatus({ state: 'connecting', qr: null, message: '' });

  try {
    const { profile } = await api.fetchAccountInfo();
    if (live()) setStatus({ account: { name: profile.displayName || profile.zaloName || 'Tài khoản Zalo', avatar: profile.avatar || '' } });
  } catch (e) {
    console.error('Không lấy được thông tin tài khoản:', errText(e));
  }
  refreshGroups(gen).catch((e) => console.error('Không tải được danh sách nhóm:', errText(e)));
}

async function refreshGroups(gen) {
  const all = await api.getAllGroups();
  const ids = Object.keys(all.gridVerMap || {});
  for (let i = 0; i < ids.length; i += 50) {
    if (gen !== generation) return;
    const info = await api.getGroupInfo(ids.slice(i, i + 50));
    for (const [id, g] of Object.entries(info.gridInfoMap || {})) {
      groups[id] = { name: g.name || id, enabled: groups[id]?.enabled ?? settings.newGroupsEnabled };
    }
  }
  writeJson('groups.json', groups);
  broadcast({ type: 'groups', groups });
}

function ensureGroup(id) {
  if (!groups[id]) {
    groups[id] = { name: `Nhóm ${id}`, enabled: settings.newGroupsEnabled };
    writeJson('groups.json', groups);
    broadcast({ type: 'groups', groups });
    const gen = generation;
    api?.getGroupInfo(id).then((info) => {
      const name = info.gridInfoMap?.[id]?.name;
      if (!name || gen !== generation || !groups[id]) return;
      groups[id].name = name;
      writeJson('groups.json', groups);
      broadcast({ type: 'groups', groups });
    }).catch(() => {});
  }
  return groups[id];
}

function updateRide(id, patch) {
  const ride = rides.find((r) => r.id === id);
  if (!ride) return;
  Object.assign(ride, patch);
  saveRidesSoon();
  broadcast({ type: 'ride', ride });
  tgSyncRide(ride);
}

async function sendReply(ride, src, how) {
  const text = ride.scheduled ? settings.scheduledReplyText : settings.replyText;
  if (!api) {
    updateRide(ride.id, { status: 'failed', statusText: 'Chưa kết nối Zalo' });
    return;
  }
  try {
    await api.sendMessage(settings.quote ? { msg: text, quote: src.data } : { msg: text }, src.threadId, ThreadType.Group);
    updateRide(ride.id, { status: 'accepted', statusText: `${how}: "${text}"` });
  } catch (e) {
    updateRide(ride.id, { status: 'failed', statusText: `Gửi thất bại: ${errText(e)}` });
  }
}

function onMessage(m) {
  if (m.type !== ThreadType.Group || m.isSelf) return;
  const text = m.data.content;
  if (typeof text !== 'string' || !text.trim()) return;

  const msgId = String(m.data.msgId);
  if (seenMsgIds.has(msgId)) return;
  seenMsgIds.add(msgId);
  if (seenMsgIds.size > 2000) seenMsgIds.delete(seenMsgIds.values().next().value);

  const group = ensureGroup(m.threadId);
  if (!settings.enabled || !group.enabled) return;

  const ts = Number(m.data.ts);
  if (Number.isFinite(ts) && Date.now() - ts > STALE_MS) return;

  const result = evaluate(text, settings.accept, settings.scheduled, settings.exclude);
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
    status: settings.autoMode ? 'sending' : 'pending',
    statusText: settings.autoMode ? 'Đang gửi…' : 'Chờ bạn bấm Nhận',
  };
  rides.unshift(ride);
  for (const old of rides.splice(MAX_RIDES)) pending.delete(old.id);
  saveRidesSoon();
  broadcast({ type: 'ride', ride, isNew: true });
  tgNotifyRide(ride);
  pushSend({
    id: ride.id,
    title: `${settings.autoMode ? 'Cuốc mới (tự động nhận)' : 'Cuốc mới'} • ${ride.group}`,
    body: `${ride.sender ? ride.sender + ': ' : ''}${ride.text}`.slice(0, 300),
    pending: ride.status === 'pending',
  });

  const src = { threadId: m.threadId, data: m.data };
  if (settings.autoMode) setTimeout(() => sendReply(ride, src, 'Đã tự động nhận'), settings.delayMs);
  else pending.set(ride.id, src);
}

/** Nhận một cuốc đang chờ (dùng chung cho trang web và nút bấm Telegram). */
async function acceptRide(id) {
  const ride = rides.find((r) => r.id === id);
  const src = pending.get(id);
  if (!ride || !src || ride.status !== 'pending') return { ok: false, text: 'Cuốc này không còn chờ nhận.' };
  pending.delete(id);
  updateRide(id, { status: 'sending', statusText: 'Đang gửi…' });
  await sendReply(ride, src, 'Đã nhận');
  return { ok: ride.status === 'accepted', text: ride.statusText };
}

function skipRide(id) {
  const ride = rides.find((r) => r.id === id);
  if (!ride || ride.status !== 'pending') return { ok: false, text: 'Cuốc này không còn chờ nhận.' };
  pending.delete(id);
  updateRide(id, { status: 'skipped', statusText: 'Đã bỏ qua' });
  return { ok: true, text: 'Đã bỏ qua' };
}

async function loginSaved() {
  const cred = readJson('credentials.json', null);
  if (!cred) return false;
  setStatus({ state: 'connecting', qr: null, message: '' });
  try {
    await attach(await zalo.login(cred));
    return true;
  } catch (e) {
    console.error('Đăng nhập lại thất bại:', errText(e));
    setStatus({ state: 'logged_out', account: null, message: 'Phiên Zalo đã hết hạn, hãy quét mã QR lại.' });
    return false;
  }
}

async function loginQr() {
  if (['qr', 'scanned', 'connecting'].includes(status.state)) return;
  detach();
  qrCancelled = false;
  setStatus({ state: 'qr', qr: null, account: null, message: '' });
  try {
    const newApi = await zalo.loginQR({}, (ev) => {
      switch (ev.type) {
        case LoginQRCallbackEventType.QRCodeGenerated:
          qrActions = ev.actions;
          setStatus({ state: 'qr', qr: ev.data.image, message: '' });
          break;
        case LoginQRCallbackEventType.QRCodeExpired:
          ev.actions.retry();
          break;
        case LoginQRCallbackEventType.QRCodeScanned:
          setStatus({ state: 'scanned', qr: null, account: { name: ev.data.display_name, avatar: ev.data.avatar } });
          break;
        case LoginQRCallbackEventType.QRCodeDeclined:
          setStatus({ state: 'qr', qr: null, account: null, message: 'Bạn đã từ chối trên điện thoại. Đang tạo mã mới…' });
          ev.actions.retry();
          break;
        case LoginQRCallbackEventType.GotLoginInfo:
          writeJson('credentials.json', ev.data);
          break;
      }
    });
    qrActions = null;
    await attach(newApi);
  } catch (e) {
    qrActions = null;
    // Người dùng tự bấm Hủy thì không báo lỗi.
    setStatus({ state: 'logged_out', qr: null, account: null, message: qrCancelled ? '' : `Đăng nhập chưa thành công: ${errText(e)}` });
  }
}

function logout() {
  qrCancelled = true;
  try {
    qrActions?.abort();
  } catch { /* không có mã QR đang chờ */ }
  qrActions = null;
  detach();
  pending.clear();
  fs.rmSync(path.join(DATA_DIR, 'credentials.json'), { force: true });
  setStatus({ state: 'logged_out', qr: null, account: null, message: '' });
}

// ---------------------------------------------------------------- TELEGRAM
// Báo cuốc mới qua bot Telegram, kèm nút Nhận/Bỏ qua. Mã bot là bí mật: chỉ lưu ở
// data/telegram.json, không bao giờ gửi về trình duyệt hay ghi ra log.
let tg = { token: '', chatId: null, botName: '', ...readJson('telegram.json', {}) };
let tgPairCode = null;
let tgAbort = null;
let tgOffset = 0;
const tgMessages = new Map(); // rideId -> message_id của tin báo trên Telegram

function tgPublic() {
  return {
    configured: !!tg.token,
    linked: !!tg.chatId,
    botName: tg.botName,
    pairCode: tg.token && !tg.chatId ? tgPairCode : null,
  };
}

function tgChanged() {
  broadcast({ type: 'telegram', telegram: tgPublic() });
}

async function tgCall(method, body, { token = tg.token, signal } = {}) {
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
function tgSend(text, extra) {
  if (!tg.token || !tg.chatId) return Promise.resolve(null);
  return tgCall('sendMessage', { chat_id: tg.chatId, text, ...extra }).catch((e) => {
    console.error('Telegram:', errText(e));
    return null;
  });
}

function tgRideText(ride) {
  const head = `🚕 Cuốc mới • ${ride.group}${ride.scheduled ? ' • hẹn giờ' : ''}`;
  const body = `${ride.sender ? ride.sender + ': ' : ''}${ride.text}`.slice(0, 3500);
  return `${head}\n\n${body}\n\n— ${ride.statusText}`;
}

function tgRideButtons(ride) {
  if (ride.status !== 'pending') return { inline_keyboard: [] };
  return {
    inline_keyboard: [[
      { text: '✅ NHẬN CUỐC', callback_data: `a:${ride.id}` },
      { text: 'Bỏ qua', callback_data: `s:${ride.id}` },
    ]],
  };
}

async function tgNotifyRide(ride) {
  const sent = await tgSend(tgRideText(ride), { reply_markup: tgRideButtons(ride) });
  if (!sent) return;
  tgMessages.set(ride.id, sent.message_id);
  if (tgMessages.size > MAX_RIDES) tgMessages.delete(tgMessages.keys().next().value);
  // Trạng thái có thể đã đổi trong lúc tin đang gửi (tự động nhận rất nhanh).
  const now = rides.find((r) => r.id === ride.id);
  if (now && tgRideText(now) !== tgRideText(ride)) tgSyncRide(now);
}

function tgSyncRide(ride) {
  const messageId = tgMessages.get(ride.id);
  if (!messageId || !tg.token || !tg.chatId) return;
  tgCall('editMessageText', {
    chat_id: tg.chatId,
    message_id: messageId,
    text: tgRideText(ride),
    reply_markup: tgRideButtons(ride),
  }).catch((e) => {
    if (!/not modified/i.test(errText(e))) console.error('Telegram:', errText(e));
  });
}

async function tgHandle(update) {
  const msg = update.message;
  if (msg?.text) {
    const text = msg.text.trim();
    const reply = (t) => tgCall('sendMessage', { chat_id: msg.chat.id, text: t }).catch(() => {});
    if (!tg.chatId) {
      if (msg.chat.type === 'private' && tgPairCode && text === tgPairCode) {
        tg.chatId = msg.chat.id;
        tgPairCode = null;
        writeJson('telegram.json', tg);
        tgChanged();
        await reply('✅ Đã liên kết. Từ giờ cuốc mới sẽ được báo vào đây.');
      } else {
        await reply('Hãy gửi mã ghép nối 6 số đang hiện trên bảng điều khiển (tab Telegram).');
      }
    } else if (msg.chat.id === tg.chatId) {
      const waiting = rides.filter((r) => r.status === 'pending').length;
      await reply(
        `Zalo: ${status.state === 'connected' ? 'đã kết nối' : 'CHƯA kết nối'}\n` +
        `Bắt cuốc: ${settings.enabled ? 'đang bật' : 'đang tắt'} (${settings.autoMode ? 'tự động nhận' : 'nhận một chạm'})\n` +
        `Cuốc đang chờ: ${waiting}`
      );
    }
    return;
  }

  const cq = update.callback_query;
  if (!cq) return;
  const answer = (text) => tgCall('answerCallbackQuery', { callback_query_id: cq.id, text }).catch(() => {});
  // Chỉ chat đã liên kết mới được bấm nút.
  if (!tg.chatId || cq.message?.chat?.id !== tg.chatId) return answer('Không có quyền.');
  const [action, id] = String(cq.data || '').split(':');
  if (action === 'a') return answer((await acceptRide(id)).text.slice(0, 190));
  if (action === 's') return answer(skipRide(id).text);
  return answer('Không hiểu lệnh.');
}

function tgStop() {
  tgAbort?.abort();
  tgAbort = null;
}

function tgStart() {
  tgStop();
  if (!tg.token) return;
  if (!tg.chatId && !tgPairCode) tgPairCode = String(crypto.randomInt(100000, 1000000));
  const ctl = (tgAbort = new AbortController());
  const token = tg.token;
  (async () => {
    while (!ctl.signal.aborted) {
      try {
        const updates = await tgCall(
          'getUpdates',
          { offset: tgOffset, timeout: 25, allowed_updates: ['message', 'callback_query'] },
          { token, signal: AbortSignal.any([ctl.signal, AbortSignal.timeout(40_000)]) }
        );
        for (const u of updates) {
          tgOffset = u.update_id + 1;
          if (ctl.signal.aborted) return;
          await tgHandle(u).catch((e) => console.error('Telegram:', errText(e)));
        }
      } catch (e) {
        if (ctl.signal.aborted) return;
        if (e?.name !== 'TimeoutError') console.error('Telegram:', errText(e));
        await new Promise((r) => setTimeout(r, 5000));
      }
    }
  })();
}

// ---------------------------------------------------------------- THÔNG BÁO ĐẨY (WEB PUSH)
// Trình duyệt đăng ký nhận thông báo; máy chủ đẩy tin qua dịch vụ đẩy của trình duyệt
// (Chrome/Edge: FCM, Firefox: Mozilla, Safari: Apple) nên tới được cả khi đã đóng trang.
const MAX_PUSH_SUBS = 20;
let vapid = readJson('vapid.json', null);
if (!vapid?.publicKey || !vapid?.privateKey) {
  vapid = webpush.generateVAPIDKeys();
  writeJson('vapid.json', vapid);
}
// Apple yêu cầu VAPID_SUBJECT là địa chỉ liên hệ thật (mailto: hoặc https://) khi dùng trên iPhone.
webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:admin@mt-batcuoc.invalid', vapid.publicKey, vapid.privateKey);

/** @type {{endpoint: string, keys: {p256dh: string, auth: string}}[]} */
let pushSubs = readJson('push.json', []);

function pushRemove(endpoint) {
  const before = pushSubs.length;
  pushSubs = pushSubs.filter((s) => s.endpoint !== endpoint);
  if (pushSubs.length !== before) writeJson('push.json', pushSubs);
}

async function pushOne(sub, payload) {
  const opts = { TTL: 120, urgency: 'high', timeout: 10_000 };
  try {
    await webpush.sendNotification(sub, payload, opts);
  } catch (e) {
    if (e?.statusCode === 404 || e?.statusCode === 410) {
      pushRemove(sub.endpoint); // trình duyệt đã hủy đăng ký
      return false;
    }
    if (e?.statusCode) throw e;
    await webpush.sendNotification(sub, payload, opts); // lỗi mạng: thử lại một lần
  }
  return true;
}

/** Đẩy tới mọi trình duyệt đã đăng ký; trả về số lượt gửi thành công. */
async function pushSend(data) {
  if (!pushSubs.length) return 0;
  const payload = JSON.stringify(data);
  const results = await Promise.allSettled(pushSubs.map((sub) => pushOne(sub, payload)));
  for (const r of results) if (r.status === 'rejected') console.error('Thông báo đẩy:', r.reason?.statusCode || errText(r.reason));
  return results.filter((r) => r.status === 'fulfilled' && r.value).length;
}

// ---------------------------------------------------------------- HTTP
const app = express();
if (TRUST_PROXY) app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(express.json({ limit: '100kb' }));
app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'self'; img-src 'self' data: https:; connect-src 'self'; style-src 'self'; script-src 'self'; frame-ancestors 'none'",
  });
  next();
});

const sessions = new Map(); // token -> hết hạn
const attempts = new Map(); // ip -> { count, reset }

function parseCookies(header = '') {
  return Object.fromEntries(
    header.split(';').map((p) => p.trim().split('=')).filter((p) => p.length === 2)
  );
}

function isAuthed(req) {
  const sid = parseCookies(req.headers.cookie).sid;
  const exp = sid && sessions.get(sid);
  if (!exp) return false;
  if (exp < Date.now()) {
    sessions.delete(sid);
    return false;
  }
  return true;
}

function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

app.post('/api/login', (req, res) => {
  const now = Date.now();
  const a = attempts.get(req.ip);
  if (a && a.reset > now && a.count >= 5) {
    return res.status(429).json({ error: 'Thử sai quá nhiều lần. Đợi một phút rồi thử lại.' });
  }
  if (!safeEqual(req.body?.password ?? '', adminPassword)) {
    attempts.set(req.ip, a && a.reset > now ? { ...a, count: a.count + 1 } : { count: 1, reset: now + 60_000 });
    return res.status(401).json({ error: 'Sai mật khẩu.' });
  }
  attempts.delete(req.ip);
  const sid = crypto.randomBytes(32).toString('base64url');
  sessions.set(sid, now + SESSION_MS);
  res.cookie('sid', sid, { httpOnly: true, sameSite: 'strict', secure: req.secure, maxAge: SESSION_MS, path: '/' });
  res.json({ ok: true });
});

app.post('/api/logout', (req, res) => {
  sessions.delete(parseCookies(req.headers.cookie).sid);
  res.clearCookie('sid', { path: '/' });
  res.json({ ok: true });
});

app.use('/api', (req, res, next) => (isAuthed(req) ? next() : res.status(401).json({ error: 'Chưa đăng nhập.' })));

app.get('/api/state', (req, res) => res.json({ status, settings, groups, rides, telegram: tgPublic() }));

const BOOL_KEYS = ['enabled', 'autoMode', 'quote', 'newGroupsEnabled'];
const RULE_KEYS = ['accept', 'scheduled', 'exclude'];
const REPLY_KEYS = ['replyText', 'scheduledReplyText'];

app.put('/api/settings', (req, res) => {
  const body = req.body || {};
  const next = { ...settings };
  for (const k of BOOL_KEYS) if (typeof body[k] === 'boolean') next[k] = body[k];
  for (const k of RULE_KEYS) if (typeof body[k] === 'string') next[k] = body[k].slice(0, 5000);
  for (const k of REPLY_KEYS) {
    if (typeof body[k] !== 'string') continue;
    const v = body[k].trim().slice(0, 200);
    if (!v) return res.status(400).json({ error: 'Nội dung trả lời không được để trống.' });
    next[k] = v;
  }
  if (body.delayMs !== undefined) {
    const d = Number(body.delayMs);
    if (!Number.isFinite(d) || d < 0 || d > 60_000) return res.status(400).json({ error: 'Độ trễ phải từ 0 đến 60000 mili giây.' });
    next.delayMs = Math.round(d);
  }
  settings = next;
  writeJson('settings.json', settings);
  broadcast({ type: 'settings', settings });
  res.json({ ok: true });
});

app.put('/api/groups', (req, res) => {
  const { id, enabled } = req.body || {};
  if (typeof enabled !== 'boolean') return res.status(400).json({ error: 'Thiếu trạng thái bật/tắt.' });
  if (id === undefined) {
    for (const g of Object.values(groups)) g.enabled = enabled;
  } else if (Object.hasOwn(groups, id)) {
    groups[id].enabled = enabled;
  } else {
    return res.status(404).json({ error: 'Không tìm thấy nhóm.' });
  }
  writeJson('groups.json', groups);
  broadcast({ type: 'groups', groups });
  res.json({ ok: true });
});

app.post('/api/groups/refresh', async (req, res) => {
  if (!api) return res.status(409).json({ error: 'Chưa kết nối Zalo.' });
  try {
    await refreshGroups(generation);
    res.json({ ok: true });
  } catch (e) {
    res.status(502).json({ error: `Không tải được danh sách nhóm: ${errText(e)}` });
  }
});

app.post('/api/rides/:id/accept', async (req, res) => {
  const r = await acceptRide(req.params.id);
  if (!r.ok && r.text === 'Cuốc này không còn chờ nhận.') return res.status(409).json({ error: r.text });
  res.json({ ok: r.ok, statusText: r.text });
});

app.post('/api/rides/:id/skip', (req, res) => {
  const r = skipRide(req.params.id);
  if (!r.ok) return res.status(409).json({ error: r.text });
  res.json({ ok: true });
});

app.delete('/api/rides', (req, res) => {
  rides = [];
  pending.clear();
  saveRidesSoon();
  broadcast({ type: 'rides', rides });
  res.json({ ok: true });
});

app.get('/api/push/key', (req, res) => res.json({ publicKey: vapid.publicKey }));

app.post('/api/push/subscribe', (req, res) => {
  const sub = req.body?.subscription;
  const ok =
    typeof sub?.endpoint === 'string' && sub.endpoint.length <= 1000 && /^https:\/\//.test(sub.endpoint) &&
    typeof sub.keys?.p256dh === 'string' && sub.keys.p256dh.length <= 200 &&
    typeof sub.keys?.auth === 'string' && sub.keys.auth.length <= 100;
  if (!ok) return res.status(400).json({ error: 'Đăng ký thông báo không hợp lệ.' });
  pushSubs = pushSubs.filter((s) => s.endpoint !== sub.endpoint);
  pushSubs.push({ endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } });
  pushSubs = pushSubs.slice(-MAX_PUSH_SUBS);
  writeJson('push.json', pushSubs);
  res.json({ ok: true });
});

app.post('/api/push/unsubscribe', (req, res) => {
  if (typeof req.body?.endpoint === 'string') pushRemove(req.body.endpoint);
  res.json({ ok: true });
});

app.post('/api/push/test', async (req, res) => {
  if (!pushSubs.length) return res.status(409).json({ error: 'Chưa có trình duyệt nào bật thông báo đẩy.' });
  const sent = await pushSend({ id: 'test', title: 'MT BắtCuốc', body: 'Tin thử: thông báo đẩy đang hoạt động.' });
  if (!sent) return res.status(502).json({ error: 'Không gửi được. Hãy tắt rồi bật lại công tắc Thông báo đẩy trên thiết bị này.' });
  res.json({ ok: true, sent });
});

app.put('/api/telegram', async (req, res) => {
  const token = String(req.body?.token ?? '').trim();
  if (!/^\d{5,}:[\w-]{30,}$/.test(token)) return res.status(400).json({ error: 'Mã bot không đúng dạng. Hãy dán nguyên mã BotFather gửi cho bạn.' });
  let me;
  try {
    me = await tgCall('getMe', {}, { token });
  } catch (e) {
    return res.status(400).json({ error: `Telegram không chấp nhận mã bot này: ${errText(e)}` });
  }
  tg = { token, chatId: null, botName: me.username || '' };
  tgPairCode = null;
  tgOffset = 0;
  tgMessages.clear();
  writeJson('telegram.json', tg);
  tgStart();
  tgChanged();
  res.json({ ok: true });
});

app.delete('/api/telegram', (req, res) => {
  tgStop();
  tg = { token: '', chatId: null, botName: '' };
  tgPairCode = null;
  tgMessages.clear();
  fs.rmSync(path.join(DATA_DIR, 'telegram.json'), { force: true });
  tgChanged();
  res.json({ ok: true });
});

app.post('/api/telegram/test', async (req, res) => {
  if (!tg.token || !tg.chatId) return res.status(409).json({ error: 'Chưa liên kết Telegram.' });
  try {
    await tgCall('sendMessage', { chat_id: tg.chatId, text: '🔔 Tin thử từ MT BắtCuốc. Thông báo đang hoạt động.' });
    res.json({ ok: true });
  } catch (e) {
    res.status(502).json({ error: `Gửi thử thất bại: ${errText(e)}` });
  }
});

app.post('/api/zalo/login', (req, res) => {
  loginQr();
  res.json({ ok: true });
});

app.post('/api/zalo/reconnect', async (req, res) => {
  if (['qr', 'scanned', 'connecting'].includes(status.state)) return res.json({ ok: true });
  res.json({ ok: await loginSaved() });
});

app.post('/api/zalo/logout', (req, res) => {
  logout();
  res.json({ ok: true });
});

app.get('/keyword.js', (req, res) => res.sendFile(path.join(ROOT, 'lib', 'keyword.js')));
app.use(express.static(path.join(ROOT, 'public')));
// Đường dẫn lạ (ví dụ /login do trình duyệt nhớ từ ứng dụng khác) thì đưa về trang chính.
app.use((req, res) => (req.method === 'GET' ? res.redirect('/') : res.status(404).json({ error: 'Không tìm thấy.' })));

const server = http.createServer(app);
server.on('upgrade', (req, socket, head) => {
  // Chỉ nhận kết nối WebSocket từ chính trang này và đã đăng nhập.
  const origin = req.headers.origin;
  let sameOrigin = false;
  try {
    sameOrigin = !origin || new URL(origin).host === req.headers.host;
  } catch { /* origin không hợp lệ */ }
  if (req.url !== '/ws' || !sameOrigin || !isAuthed(req)) {
    socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => ws.send(JSON.stringify({ type: 'state', status, settings, groups, rides, telegram: tgPublic() })));
});

server.listen(PORT, HOST, () => {
  console.log(`MT BắtCuốc đang chạy tại http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`);
  loginSaved();
  tgStart();
});

function shutdown() {
  if (ridesTimer) writeJson('rides.json', rides);
  detach();
  tgStop();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
