// MT BắtCuốc – hệ thống bắt cuốc trên nền web, nhiều tài khoản.
// Chạy: npm start   (xem biến môi trường ở phần CẤU HÌNH bên dưới)
//
// server.mjs lo phần web: tài khoản, phiên đăng nhập, quản trị, API.
// Toàn bộ phần bắt cuốc của từng người dùng nằm trong lib/tenant.mjs.

import express from 'express';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import * as webpush from 'web-push';
import { Tenant, readJson, writeJson, errText } from './lib/tenant.mjs';

// ---------------------------------------------------------------- CẤU HÌNH
const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '127.0.0.1'; // đặt HOST=0.0.0.0 khi chạy sau reverse proxy HTTPS
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, 'data');
const USERS_DIR = path.join(DATA_DIR, 'users');
const TRUST_PROXY = process.env.TRUST_PROXY === '1';
const SESSION_MS = 12 * 3600 * 1000; // phiên thường: tối đa 12 giờ, mất khi đóng trình duyệt
const REMEMBER_MS = 30 * 24 * 3600 * 1000; // có chọn "Ghi nhớ đăng nhập": 30 ngày
const MAX_USERS = 500;

fs.mkdirSync(USERS_DIR, { recursive: true });
const dataFile = (name) => path.join(DATA_DIR, name);

// ---------------------------------------------------------------- TÀI KHOẢN
/**
 * @typedef {{id: string, username: string, name: string, role: 'admin'|'user', passHash: string,
 *            disabled: boolean, expiresAt: number|null, createdAt: number}} User
 */
/** @type {User[]} */
let users = readJson(dataFile('users.json'), []);

function saveUsers() {
  writeJson(dataFile('users.json'), users);
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  return `${salt.toString('hex')}:${crypto.scryptSync(password, salt, 64).toString('hex')}`;
}

function checkPassword(password, stored) {
  const [saltHex, hashHex] = String(stored).split(':');
  const expected = Buffer.from(hashHex || '', 'hex');
  const actual = crypto.scryptSync(String(password), Buffer.from(saltHex || '', 'hex'), 64);
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

// Để thời gian trả lời không lộ tên tài khoản có tồn tại hay không.
const DUMMY_HASH = hashPassword(crypto.randomBytes(8).toString('hex'));

const isExpired = (u) => u.expiresAt !== null && u.expiresAt <= Date.now();
const isActive = (u) => !u.disabled && !isExpired(u);

function publicUser(u) {
  return { id: u.id, username: u.username, name: u.name, role: u.role, disabled: u.disabled, expiresAt: u.expiresAt, createdAt: u.createdAt };
}

function validUsername(v) {
  return typeof v === 'string' && /^[a-z0-9._-]{3,32}$/.test(v);
}

function validPassword(v) {
  return typeof v === 'string' && v.length >= 8 && v.length <= 200;
}

/** @returns {number|null|undefined} undefined nghĩa là giá trị không hợp lệ */
function parseExpiry(v) {
  if (v === null || v === '' || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : undefined;
}

// Lần chạy đầu: tạo tài khoản quản trị và chuyển dữ liệu của bản một người dùng (nếu có) sang tài khoản đó.
if (!users.length) {
  const legacy = readJson(dataFile('admin.json'), null);
  const password = process.env.ADMIN_PASSWORD || legacy?.password || crypto.randomBytes(9).toString('base64url');
  const admin = {
    id: crypto.randomUUID(), username: 'admin', name: 'Quản trị viên', role: 'admin',
    passHash: hashPassword(password), disabled: false, expiresAt: null, createdAt: Date.now(),
  };
  const dir = path.join(USERS_DIR, admin.id);
  fs.mkdirSync(dir, { recursive: true });
  for (const f of ['settings.json', 'groups.json', 'rides.json', 'credentials.json', 'telegram.json', 'push.json']) {
    if (fs.existsSync(dataFile(f))) fs.renameSync(dataFile(f), path.join(dir, f));
  }
  users = [admin];
  saveUsers();
  fs.rmSync(dataFile('admin.json'), { force: true }); // mật khẩu giờ chỉ lưu dạng băm
  console.log(`Đã tạo tài khoản quản trị — tên đăng nhập: admin, mật khẩu: ${password}`);
  console.log('Hãy đổi mật khẩu sau khi đăng nhập (tab Tài khoản).');
}

// Quên mật khẩu quản trị: chạy một lần với RESET_ADMIN_PASSWORD=<mật khẩu mới>.
if (process.env.RESET_ADMIN_PASSWORD) {
  const admin = users.find((u) => u.role === 'admin');
  if (!validPassword(process.env.RESET_ADMIN_PASSWORD)) {
    console.error('RESET_ADMIN_PASSWORD phải dài ít nhất 8 ký tự; bỏ qua.');
  } else if (admin) {
    admin.passHash = hashPassword(process.env.RESET_ADMIN_PASSWORD);
    admin.disabled = false;
    saveUsers();
    console.log(`Đã đặt lại mật khẩu cho tài khoản quản trị "${admin.username}". Hãy bỏ biến RESET_ADMIN_PASSWORD ở lần chạy sau.`);
  }
}

// ---------------------------------------------------------------- PHIÊN ĐĂNG NHẬP
// Lưu xuống đĩa (dạng băm) để nút bấm trên thông báo đẩy vẫn dùng được sau khi khởi động lại máy chủ.
const tokenHash = (token) => crypto.createHash('sha256').update(token).digest('hex');
/** @type {Map<string, {userId: string, exp: number}>} */
const sessions = new Map(Object.entries(readJson(dataFile('sessions.json'), {})));
let sessionsTimer = null;

function saveSessionsSoon() {
  if (sessionsTimer) return;
  sessionsTimer = setTimeout(() => {
    sessionsTimer = null;
    writeJson(dataFile('sessions.json'), Object.fromEntries(sessions));
  }, 300);
}

function dropSessions(userId, exceptHash) {
  for (const [hash, s] of sessions) if (s.userId === userId && hash !== exceptHash) sessions.delete(hash);
  saveSessionsSoon();
}

function parseCookies(header = '') {
  return Object.fromEntries(
    header.split(';').map((p) => p.trim().split('=')).filter((p) => p.length === 2)
  );
}

const WS_PROTOCOL = 'mtbatcuoc';

/**
 * Mã phiên của yêu cầu: app điện thoại gửi "Authorization: Bearer <mã>" (HTTP) hoặc
 * subprotocol "mtbatcuoc, <mã>" (WebSocket); trình duyệt dùng cookie sid.
 * @returns {{token: string, viaCookie: boolean} | null}
 */
function tokenOf(req) {
  const bearer = /^Bearer ([\w-]{20,})$/.exec(req.headers.authorization || '');
  if (bearer) return { token: bearer[1], viaCookie: false };
  const protos = String(req.headers['sec-websocket-protocol'] || '').split(',').map((p) => p.trim());
  if (protos[0] === WS_PROTOCOL && /^[\w-]{20,}$/.test(protos[1] || '')) return { token: protos[1], viaCookie: false };
  const sid = parseCookies(req.headers.cookie).sid;
  return sid ? { token: sid, viaCookie: true } : null;
}

/** @returns {{user: User, hash: string, viaCookie: boolean} | null} */
function authOf(req) {
  const t = tokenOf(req);
  if (!t) return null;
  const sid = t.token;
  const hash = tokenHash(sid);
  const s = sessions.get(hash);
  if (!s) return null;
  const user = users.find((u) => u.id === s.userId);
  if (s.exp < Date.now() || !user || !isActive(user)) {
    sessions.delete(hash);
    saveSessionsSoon();
    return null;
  }
  return { user, hash, viaCookie: t.viaCookie };
}

// ---------------------------------------------------------------- TENANT (phần bắt cuốc của từng người dùng)
let vapid = readJson(dataFile('vapid.json'), null);
if (!vapid?.publicKey || !vapid?.privateKey) {
  vapid = webpush.generateVAPIDKeys();
  writeJson(dataFile('vapid.json'), vapid);
}
// "Subject" là địa chỉ liên hệ gửi kèm mỗi thông báo đẩy. Apple (iPhone) từ chối địa chỉ không có thật
// (lỗi 403 BadJwtToken), nên nếu không đặt VAPID_SUBJECT thì dùng chính địa chỉ HTTPS của trang,
// ghi nhận ở lần đầu có trình duyệt đăng ký qua HTTPS.
function applyVapid() {
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || vapid.subject || 'mailto:admin@mt-batcuoc.invalid', vapid.publicKey, vapid.privateKey);
}
applyVapid();

function learnVapidSubject(origin) {
  if (process.env.VAPID_SUBJECT || vapid.subject || typeof origin !== 'string') return;
  let url;
  try {
    url = new URL(origin);
  } catch {
    return;
  }
  if (url.protocol !== 'https:' || url.hostname === 'localhost' || /^[\d.]+$/.test(url.hostname)) return;
  vapid.subject = url.origin;
  writeJson(dataFile('vapid.json'), vapid);
  applyVapid();
}

/** @type {Map<string, Tenant>} */
const tenants = new Map();

function tenantOf(user) {
  let t = tenants.get(user.id);
  if (!t) {
    t = new Tenant(user.id, path.join(USERS_DIR, user.id), user.username);
    tenants.set(user.id, t);
  }
  return t;
}

function inactiveReason(user) {
  return user.disabled ? 'Tài khoản đã bị khóa. Liên hệ quản trị viên.' : 'Tài khoản đã hết hạn sử dụng. Liên hệ quản trị viên để gia hạn.';
}

/** Đưa trạng thái chạy của tenant về đúng với trạng thái tài khoản (bật khi hoạt động, dừng khi khóa/hết hạn). */
function syncTenant(user) {
  const t = tenantOf(user);
  if (isActive(user)) {
    t.start();
  } else {
    if (t.running) t.stop(inactiveReason(user));
    dropSessions(user.id);
    t.closeSockets();
  }
}

function sendMe(user) {
  tenants.get(user.id)?.broadcast({ type: 'me', me: publicUser(user) });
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

const attempts = new Map(); // ip -> { count, reset }

app.post('/api/login', (req, res) => {
  const now = Date.now();
  const a = attempts.get(req.ip);
  if (a && a.reset > now && a.count >= 5) {
    return res.status(429).json({ error: 'Thử sai quá nhiều lần. Đợi một phút rồi thử lại.' });
  }
  const username = String(req.body?.username ?? '').trim().toLowerCase();
  const user = users.find((u) => u.username === username);
  const ok = checkPassword(req.body?.password ?? '', user ? user.passHash : DUMMY_HASH) && !!user;
  if (!ok) {
    attempts.set(req.ip, a && a.reset > now ? { ...a, count: a.count + 1 } : { count: 1, reset: now + 60_000 });
    return res.status(401).json({ error: 'Sai tên đăng nhập hoặc mật khẩu.' });
  }
  attempts.delete(req.ip);
  if (!isActive(user)) return res.status(403).json({ error: inactiveReason(user) });

  // App điện thoại: trả mã phiên trong JSON (app tự lưu vào Keychain), không dùng cookie.
  if (req.body?.client === 'app') {
    const token = crypto.randomBytes(32).toString('base64url');
    sessions.set(tokenHash(token), { userId: user.id, exp: now + REMEMBER_MS });
    saveSessionsSoon();
    return res.json({ ok: true, token, me: publicUser(user) });
  }

  // "Ghi nhớ đăng nhập": cookie lưu lâu dài trên thiết bị. Không chọn thì cookie mất khi đóng trình duyệt.
  const remember = req.body?.remember === true;
  const ttl = remember ? REMEMBER_MS : SESSION_MS;
  const sid = crypto.randomBytes(32).toString('base64url');
  sessions.set(tokenHash(sid), { userId: user.id, exp: now + ttl });
  saveSessionsSoon();
  res.cookie('sid', sid, {
    httpOnly: true, sameSite: 'strict', secure: req.secure, path: '/',
    ...(remember ? { maxAge: ttl } : {}),
  });
  res.json({ ok: true });
});

app.post('/api/logout', (req, res) => {
  const t = tokenOf(req);
  if (t) {
    sessions.delete(tokenHash(t.token));
    saveSessionsSoon();
  }
  // App gửi kèm mã thông báo để thiết bị không còn nhận cuốc của tài khoản này.
  const expoToken = req.body?.expoToken;
  if (t && typeof expoToken === 'string') for (const tn of tenants.values()) tn.expoRemove(expoToken);
  res.clearCookie('sid', { path: '/' });
  res.json({ ok: true });
});

app.use('/api', (req, res, next) => {
  const auth = authOf(req);
  if (!auth) return res.status(401).json({ error: 'Chưa đăng nhập.' });
  req.user = auth.user;
  req.sessionHash = auth.hash;
  req.tenant = tenantOf(auth.user);
  next();
});

// ------------------------------------------------------------ tài khoản của chính mình
app.get('/api/me', (req, res) => res.json({ me: publicUser(req.user) }));

app.post('/api/me/password', (req, res) => {
  const { current, next } = req.body || {};
  if (!checkPassword(current ?? '', req.user.passHash)) return res.status(400).json({ error: 'Mật khẩu hiện tại không đúng.' });
  if (!validPassword(next)) return res.status(400).json({ error: 'Mật khẩu mới phải dài ít nhất 8 ký tự.' });
  req.user.passHash = hashPassword(next);
  saveUsers();
  dropSessions(req.user.id, req.sessionHash); // đăng xuất các thiết bị khác
  res.json({ ok: true });
});

// ------------------------------------------------------------ bắt cuốc (theo người dùng đang đăng nhập)
app.get('/api/state', (req, res) => res.json({ ...req.tenant.snapshot(), me: publicUser(req.user) }));

const BOOL_KEYS = ['enabled', 'autoMode', 'quote', 'newGroupsEnabled'];
const RULE_KEYS = ['accept', 'scheduled', 'exclude'];
const REPLY_KEYS = ['replyText', 'scheduledReplyText'];

app.put('/api/settings', (req, res) => {
  const body = req.body || {};
  const next = { ...req.tenant.settings };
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
  req.tenant.setSettings(next);
  res.json({ ok: true });
});

app.put('/api/groups', (req, res) => {
  const { id, enabled } = req.body || {};
  if (typeof enabled !== 'boolean') return res.status(400).json({ error: 'Thiếu trạng thái bật/tắt.' });
  if (id !== undefined && typeof id !== 'string') return res.status(400).json({ error: 'Mã nhóm không hợp lệ.' });
  if (!req.tenant.setGroupEnabled(id, enabled)) return res.status(404).json({ error: 'Không tìm thấy nhóm.' });
  res.json({ ok: true });
});

app.post('/api/groups/refresh', async (req, res) => {
  if (!req.tenant.api) return res.status(409).json({ error: 'Chưa kết nối Zalo.' });
  try {
    await req.tenant.refreshGroups();
    res.json({ ok: true });
  } catch (e) {
    res.status(502).json({ error: `Không tải được danh sách nhóm: ${errText(e)}` });
  }
});

app.post('/api/rides/:id/accept', async (req, res) => {
  const r = await req.tenant.acceptRide(req.params.id);
  if (r.gone) return res.status(409).json({ error: r.text });
  res.json({ ok: r.ok, statusText: r.text });
});

app.post('/api/rides/:id/skip', (req, res) => {
  const r = req.tenant.skipRide(req.params.id);
  if (!r.ok) return res.status(409).json({ error: r.text });
  res.json({ ok: true });
});

app.delete('/api/rides', (req, res) => {
  req.tenant.clearRides();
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
  learnVapidSubject(req.headers.origin);
  // Một trình duyệt chỉ nhận thông báo của một tài khoản: gỡ khỏi các tài khoản khác trước.
  for (const t of tenants.values()) if (t !== req.tenant) t.pushRemove(sub.endpoint);
  req.tenant.pushAdd({ endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } });
  res.json({ ok: true });
});

app.post('/api/push/expo', (req, res) => {
  const token = req.body?.token;
  if (typeof token !== 'string' || !/^Expo(nent)?PushToken\[[\w-]{10,100}\]$/.test(token)) {
    return res.status(400).json({ error: 'Mã thông báo của app không hợp lệ.' });
  }
  // Một điện thoại chỉ nhận thông báo của một tài khoản.
  for (const t of tenants.values()) if (t !== req.tenant) t.expoRemove(token);
  req.tenant.expoAdd(token);
  res.json({ ok: true });
});

app.post('/api/push/unsubscribe', (req, res) => {
  if (typeof req.body?.endpoint === 'string') req.tenant.pushRemove(req.body.endpoint);
  res.json({ ok: true });
});

app.post('/api/push/test', async (req, res) => {
  if (!req.tenant.pushCount()) return res.status(409).json({ error: 'Chưa có thiết bị nào bật thông báo đẩy.' });
  const total = req.tenant.pushCount();
  const sent = await req.tenant.pushSend({ id: 'test', title: 'MT BắtCuốc', body: 'Tin thử: thông báo đẩy đang hoạt động.' });
  if (!sent) return res.status(502).json({ error: 'Không gửi được tới thiết bị nào. Hãy tắt rồi bật lại công tắc Thông báo đẩy trên thiết bị này.' });
  res.json({ ok: true, sent, total });
});

app.put('/api/telegram', async (req, res) => {
  const token = String(req.body?.token ?? '').trim();
  if (!/^\d{5,}:[\w-]{30,}$/.test(token)) return res.status(400).json({ error: 'Mã bot không đúng dạng. Hãy dán nguyên mã BotFather gửi cho bạn.' });
  try {
    await req.tenant.tgSetToken(token);
    res.json({ ok: true });
  } catch (e) {
    res.status(400).json({ error: `Telegram không chấp nhận mã bot này: ${errText(e)}` });
  }
});

app.delete('/api/telegram', (req, res) => {
  req.tenant.tgClear();
  res.json({ ok: true });
});

app.post('/api/telegram/test', async (req, res) => {
  const t = req.tenant;
  if (!t.tg.token || !t.tg.chatId) return res.status(409).json({ error: 'Chưa liên kết Telegram.' });
  try {
    await t.tgCall('sendMessage', { chat_id: t.tg.chatId, text: '🔔 Tin thử từ MT BắtCuốc. Thông báo đang hoạt động.' });
    res.json({ ok: true });
  } catch (e) {
    res.status(502).json({ error: `Gửi thử thất bại: ${errText(e)}` });
  }
});

app.post('/api/zalo/login', (req, res) => {
  req.tenant.loginQr();
  res.json({ ok: true });
});

app.post('/api/zalo/reconnect', async (req, res) => {
  if (['qr', 'scanned', 'connecting'].includes(req.tenant.status.state)) return res.json({ ok: true });
  res.json({ ok: await req.tenant.loginSaved() });
});

app.post('/api/zalo/logout', (req, res) => {
  req.tenant.logoutZalo();
  res.json({ ok: true });
});

// ------------------------------------------------------------ quản trị
app.use('/api/admin', (req, res, next) =>
  req.user.role === 'admin' ? next() : res.status(403).json({ error: 'Chỉ quản trị viên mới dùng được chức năng này.' })
);

function adminView(u) {
  const t = tenants.get(u.id);
  return {
    ...publicUser(u),
    expired: isExpired(u),
    zalo: t ? { state: t.status.state, account: t.status.account?.name || '' } : { state: 'logged_out', account: '' },
    enabled: !!t?.settings.enabled,
    autoMode: !!t?.settings.autoMode,
    groupsOn: t ? Object.values(t.groups).filter((g) => g.enabled).length : 0,
    rides: t ? t.rides.length : 0,
    lastRide: t?.rides[0]?.time || null,
  };
}

/** Số quản trị viên còn đăng nhập được, không tính tài khoản exceptId. */
const adminCount = (exceptId) => users.filter((u) => u.role === 'admin' && isActive(u) && u.id !== exceptId).length;

app.get('/api/admin/users', (req, res) => res.json({ users: users.map(adminView) }));

app.post('/api/admin/users', (req, res) => {
  const body = req.body || {};
  const username = String(body.username ?? '').trim().toLowerCase();
  const name = String(body.name ?? '').trim().slice(0, 80);
  const role = body.role === 'admin' ? 'admin' : 'user';
  const expiresAt = parseExpiry(body.expiresAt);
  if (!validUsername(username)) return res.status(400).json({ error: 'Tên đăng nhập gồm 3–32 ký tự: chữ thường không dấu, số, dấu chấm, gạch dưới, gạch ngang.' });
  if (users.some((u) => u.username === username)) return res.status(409).json({ error: 'Tên đăng nhập đã tồn tại.' });
  if (!validPassword(body.password)) return res.status(400).json({ error: 'Mật khẩu phải dài ít nhất 8 ký tự.' });
  if (expiresAt === undefined) return res.status(400).json({ error: 'Hạn dùng không hợp lệ.' });
  if (users.length >= MAX_USERS) return res.status(409).json({ error: `Đã đạt giới hạn ${MAX_USERS} tài khoản.` });

  const user = {
    id: crypto.randomUUID(), username, name: name || username, role,
    passHash: hashPassword(body.password), disabled: false, expiresAt, createdAt: Date.now(),
  };
  users.push(user);
  saveUsers();
  syncTenant(user);
  res.json({ ok: true, user: adminView(user) });
});

app.patch('/api/admin/users/:id', (req, res) => {
  const user = users.find((u) => u.id === req.params.id);
  if (!user) return res.status(404).json({ error: 'Không tìm thấy tài khoản.' });
  const body = req.body || {};
  const next = { ...user };

  if (body.name !== undefined) next.name = String(body.name).trim().slice(0, 80) || user.username;
  if (body.role !== undefined) next.role = body.role === 'admin' ? 'admin' : 'user';
  if (body.disabled !== undefined) next.disabled = !!body.disabled;
  if (body.expiresAt !== undefined) {
    const e = parseExpiry(body.expiresAt);
    if (e === undefined) return res.status(400).json({ error: 'Hạn dùng không hợp lệ.' });
    next.expiresAt = e;
  }
  if (body.password !== undefined && body.password !== '') {
    if (!validPassword(body.password)) return res.status(400).json({ error: 'Mật khẩu phải dài ít nhất 8 ký tự.' });
    next.passHash = hashPassword(body.password);
  }

  // Không để hệ thống rơi vào tình trạng không còn quản trị viên nào đăng nhập được.
  const stillAdmin = next.role === 'admin' && isActive(next);
  if (!stillAdmin && adminCount(user.id) === 0) {
    return res.status(409).json({ error: 'Đây là quản trị viên duy nhất còn hoạt động; không thể khóa, đặt hết hạn hoặc hạ quyền.' });
  }

  const passwordChanged = next.passHash !== user.passHash;
  Object.assign(user, next);
  saveUsers();
  if (passwordChanged) {
    dropSessions(user.id, user.id === req.user.id ? req.sessionHash : undefined);
    if (user.id !== req.user.id) tenants.get(user.id)?.closeSockets();
  }
  syncTenant(user);
  sendMe(user);
  res.json({ ok: true, user: adminView(user) });
});

app.delete('/api/admin/users/:id', (req, res) => {
  const user = users.find((u) => u.id === req.params.id);
  if (!user) return res.status(404).json({ error: 'Không tìm thấy tài khoản.' });
  if (user.id === req.user.id) return res.status(409).json({ error: 'Không thể tự xóa tài khoản đang đăng nhập.' });
  if (user.role === 'admin' && isActive(user) && adminCount(user.id) === 0) {
    return res.status(409).json({ error: 'Không thể xóa quản trị viên duy nhất còn hoạt động.' });
  }
  dropSessions(user.id);
  tenantOf(user).destroy();
  tenants.delete(user.id);
  users = users.filter((u) => u.id !== user.id);
  saveUsers();
  res.json({ ok: true });
});

app.get('/keyword.js', (req, res) => res.sendFile(path.join(ROOT, 'lib', 'keyword.js')));
app.use(express.static(path.join(ROOT, 'public')));
// Đường dẫn lạ (ví dụ /login do trình duyệt nhớ từ ứng dụng khác) thì đưa về trang chính.
app.use((req, res) => (req.method === 'GET' ? res.redirect('/') : res.status(404).json({ error: 'Không tìm thấy.' })));

// ---------------------------------------------------------------- WEBSOCKET
// App điện thoại gửi mã phiên qua subprotocol; máy chủ phải chọn lại đúng tên subprotocol.
const wss = new WebSocketServer({
  noServer: true,
  handleProtocols: (protocols) => (protocols.has(WS_PROTOCOL) ? WS_PROTOCOL : false),
});
const server = http.createServer(app);

server.on('upgrade', (req, socket, head) => {
  // Chỉ nhận kết nối WebSocket từ chính trang này và đã đăng nhập.
  const origin = req.headers.origin;
  let sameOrigin = false;
  try {
    sameOrigin = !origin || new URL(origin).host === req.headers.host;
  } catch { /* origin không hợp lệ */ }
  let auth = req.url === '/ws' ? authOf(req) : null;
  // Đăng nhập bằng cookie thì phải mở từ chính trang này (chống trang lạ mượn cookie).
  if (auth?.viaCookie && !sameOrigin) auth = null;
  if (!auth) {
    socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
    socket.destroy();
    return;
  }
  const tenant = tenantOf(auth.user);
  wss.handleUpgrade(req, socket, head, (ws) => {
    tenant.sockets.add(ws);
    ws.on('close', () => tenant.sockets.delete(ws));
    ws.send(JSON.stringify({ type: 'state', ...tenant.snapshot(), me: publicUser(auth.user) }));
  });
});

// ---------------------------------------------------------------- KHỞI ĐỘNG
server.listen(PORT, HOST, () => {
  console.log(`MT BắtCuốc đang chạy tại http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`);
  for (const user of users) if (isActive(user)) tenantOf(user).start();
});

// Mỗi phút: dừng các tài khoản vừa hết hạn và dọn phiên đăng nhập cũ.
setInterval(() => {
  for (const user of users) {
    const t = tenants.get(user.id);
    if (t?.running && !isActive(user)) syncTenant(user);
  }
  const now = Date.now();
  for (const [hash, s] of sessions) {
    if (s.exp < now) {
      sessions.delete(hash);
      saveSessionsSoon();
    }
  }
}, 60_000).unref();

function shutdown() {
  for (const t of tenants.values()) {
    t.flush();
    t.detach();
    t.tgStop();
  }
  if (sessionsTimer) writeJson(dataFile('sessions.json'), Object.fromEntries(sessions));
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
