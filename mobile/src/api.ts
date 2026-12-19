// Kết nối tới máy chủ MT BắtCuốc (thư mục webapp). App đăng nhập bằng mã phiên (token),
// lưu trong kho bảo mật của máy (Keychain iOS / Keystore Android), và gửi kèm mỗi yêu cầu.

import * as SecureStore from 'expo-secure-store';

export type RideStatus = 'pending' | 'sending' | 'accepted' | 'failed' | 'skipped' | 'expired';

export interface Ride {
  id: string;
  time: number;
  groupId: string;
  group: string;
  sender: string;
  text: string;
  rule: string;
  scheduled: boolean;
  status: RideStatus;
  statusText: string;
}

export interface Settings {
  enabled: boolean;
  autoMode: boolean;
  quote: boolean;
  newGroupsEnabled: boolean;
  replyText: string;
  scheduledReplyText: string;
  delayMs: number;
  accept: string;
  scheduled: string;
  exclude: string;
}

export type ZaloState = 'logged_out' | 'qr' | 'scanned' | 'connecting' | 'connected' | 'disconnected';

export interface ZaloStatus {
  state: ZaloState;
  qr: string | null;
  account: { name: string; avatar: string } | null;
  message: string;
}

export interface Me {
  id: string;
  username: string;
  name: string;
  role: 'admin' | 'user';
  disabled: boolean;
  expiresAt: number | null;
  createdAt: number;
}

export interface Group {
  name: string;
  enabled: boolean;
}

export interface Snapshot {
  status: ZaloStatus;
  settings: Settings;
  groups: Record<string, Group>;
  rides: Ride[];
  me: Me;
}

const K_SERVER = 'mtbc.server';
const K_TOKEN = 'mtbc.token';
const TIMEOUT_MS = 15_000;
export const WS_PROTOCOL = 'mtbatcuoc';

let server = '';
let token = '';
let onUnauthorized: () => void = () => {};

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export function setUnauthorizedHandler(fn: () => void) {
  onUnauthorized = fn;
}

export function getServer() {
  return server;
}

export function getToken() {
  return token;
}

/** Đọc địa chỉ máy chủ và mã phiên đã lưu. */
export async function loadSession() {
  server = (await SecureStore.getItemAsync(K_SERVER)) ?? '';
  token = (await SecureStore.getItemAsync(K_TOKEN)) ?? '';
  return { server, token };
}

/** "abc.trycloudflare.com/" → "https://abc.trycloudflare.com" */
export function normalizeServer(input: string): string {
  let s = input.trim();
  if (!s) return '';
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
  return s.replace(/\/+$/, '');
}

export async function request<T = Record<string, unknown>>(method: string, path: string, body?: unknown): Promise<T> {
  if (!server) throw new ApiError('Chưa có địa chỉ máy chủ.', 0);
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetch(server + path, {
      method,
      headers: {
        Accept: 'application/json',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: ctl.signal,
    });
  } catch {
    throw new ApiError('Không kết nối được máy chủ. Kiểm tra mạng và địa chỉ máy chủ.', 0);
  } finally {
    clearTimeout(timer);
  }
  let data: { error?: string } & Record<string, unknown> = {};
  try {
    data = await res.json();
  } catch {
    /* máy chủ không trả JSON */
  }
  if (res.status === 401 && path !== '/api/login' && token) onUnauthorized();
  if (!res.ok) throw new ApiError(data.error || `Máy chủ trả về lỗi ${res.status}.`, res.status);
  return data as T;
}

export async function login(serverInput: string, username: string, password: string): Promise<Me> {
  const s = normalizeServer(serverInput);
  if (!s) throw new ApiError('Hãy nhập địa chỉ máy chủ.', 0);
  server = s;
  token = '';
  const r = await request<{ token: string; me: Me }>('POST', '/api/login', {
    username: username.trim(),
    password,
    client: 'app',
  });
  token = r.token;
  await SecureStore.setItemAsync(K_SERVER, s);
  await SecureStore.setItemAsync(K_TOKEN, r.token);
  return r.me;
}

/** Đăng xuất; gửi kèm mã thông báo để điện thoại này thôi nhận cuốc của tài khoản. */
export async function logout(expoToken?: string) {
  try {
    if (token) await request('POST', '/api/logout', { expoToken });
  } catch {
    /* vẫn xóa phiên trên máy dù máy chủ không trả lời */
  }
  await forgetToken();
}

export async function forgetToken() {
  token = '';
  await SecureStore.deleteItemAsync(K_TOKEN);
}

export function wsUrl() {
  return server.replace(/^http/i, 'ws') + '/ws';
}
