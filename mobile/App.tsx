// MT BắtCuốc – app iOS và Android. App là "bảng điều khiển" của máy chủ webapp: máy chủ nghe Zalo và
// bắt cuốc; app hiện cuốc theo thời gian thực, báo bằng chuông/giọng đọc/thông báo đẩy và
// gửi lệnh Nhận cuốc / Không nhận.

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, AppState, BackHandler, Modal, Pressable, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Notifications from 'expo-notifications';

import {
  WS_PROTOCOL,
  forgetToken,
  getToken,
  loadSession,
  logout as apiLogout,
  request,
  setUnauthorizedHandler,
  wsUrl,
  type Me,
  type Ride,
  type Snapshot,
} from './src/api';
import { getPushToken, parseResponse, setLiveInForeground, setupCategories, type RideResponse } from './src/notify';
import { DEFAULT_PREFS, chime, initAudio, loadPrefs, savePrefs, setKeepAwake, speak, type Prefs } from './src/sound';
import { Btn, C, Muted } from './src/ui';
import Login from './src/screens/Login';
import Rides from './src/screens/Rides';
import Keywords from './src/screens/Keywords';
import Groups from './src/screens/Groups';
import Zalo from './src/screens/Zalo';
import Account from './src/screens/Account';

type Tab = 'rides' | 'keywords' | 'groups' | 'zalo' | 'account';
const TABS: { key: Tab; title: string }[] = [
  { key: 'rides', title: 'Cuốc' },
  { key: 'keywords', title: 'Từ khóa' },
  { key: 'groups', title: 'Nhóm' },
  { key: 'zalo', title: 'Zalo' },
  { key: 'account', title: 'Tài khoản' },
];

export default function App() {
  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      <Root />
    </SafeAreaProvider>
  );
}

function Root() {
  const [phase, setPhase] = useState<'boot' | 'login' | 'app'>('boot');

  useEffect(() => {
    setUnauthorizedHandler(() => {
      void forgetToken().then(() => setPhase('login'));
    });
    void setupCategories().catch(() => {});
    void initAudio();
    void loadSession().then(({ server, token }) => setPhase(server && token ? 'app' : 'login'));
  }, []);

  if (phase === 'boot') {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: C.bg }}>
        <ActivityIndicator color={C.green} />
      </View>
    );
  }
  if (phase === 'login') return <Login onDone={(_me: Me) => setPhase('app')} />;
  return <Main onLoggedOut={() => setPhase('login')} />;
}

function Main({ onLoggedOut }: { onLoggedOut: () => void }) {
  const insets = useSafeAreaInsets();
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [live, setLive] = useState(false);
  const [banner, setBanner] = useState('');
  const [tab, setTab] = useState<Tab>('rides');
  const [prefs, setPrefsState] = useState<Prefs>(DEFAULT_PREFS);
  const [asking, setAsking] = useState<string | null>(null);
  const [askBusy, setAskBusy] = useState(false);
  const [askError, setAskError] = useState('');
  const [push, setPush] = useState<{ token?: string; error?: string; registered: boolean }>({ registered: false });

  const snapRef = useRef<Snapshot | null>(null);
  const prefsRef = useRef(prefs);
  useEffect(() => {
    snapRef.current = snap;
  }, [snap]);
  useEffect(() => {
    prefsRef.current = prefs;
  }, [prefs]);
  const foreground = useRef(AppState.currentState === 'active');
  const handled = useRef(new Set<string>());
  const queued = useRef<RideResponse[]>([]);

  const showError = useCallback((m: string) => {
    setBanner(m);
    setTimeout(() => setBanner((b) => (b === m ? '' : b)), 5000);
  }, []);

  // ------------------------------------------------------------ nút Quay lại (Android)
  useEffect(() => {
    if (tab === 'rides') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      setTab('rides');
      return true;
    });
    return () => sub.remove();
  }, [tab]);

  // ------------------------------------------------------------ tùy chọn trên máy
  useEffect(() => {
    void loadPrefs().then(setPrefsState);
  }, []);
  const setPrefs = (p: Prefs) => {
    setPrefsState(p);
    void savePrefs(p);
  };
  useEffect(() => {
    void setKeepAwake(prefs.awake);
  }, [prefs.awake]);

  // ------------------------------------------------------------ thông báo đẩy
  const registerPush = useCallback(async (ask: boolean) => {
    const r = await getPushToken(ask);
    if (!r.token) return setPush({ error: r.error, registered: false });
    try {
      await request('POST', '/api/push/expo', { token: r.token });
      setPush({ token: r.token, registered: true });
    } catch (e) {
      setPush({ token: r.token, error: e instanceof Error ? e.message : String(e), registered: false });
    }
  }, []);
  useEffect(() => {
    void registerPush(true);
  }, [registerPush]);

  // ------------------------------------------------------------ cuốc mới
  const alertRide = useCallback((ride: Ride) => {
    if (!foreground.current) return; // app ở nền: thông báo đẩy của hệ thống lo phần báo
    if (prefsRef.current.sound) chime();
    if (prefsRef.current.voice) void speak(`Cuốc mới, ${ride.group}. ${ride.text}`);
    if (ride.status === 'pending') {
      setAskError('');
      setAsking(ride.id);
    }
  }, []);

  // ------------------------------------------------------------ kết nối trực tiếp tới máy chủ
  useEffect(() => {
    let ws: WebSocket | null = null;
    let stopped = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let attempt = 0;

    function connect() {
      if (stopped || ws) return;
      // Mã phiên đi kèm qua "subprotocol" của WebSocket.
      ws = new WebSocket(wsUrl(), [WS_PROTOCOL, getToken()]);
      ws.onopen = () => {
        attempt = 0;
        setLive(true);
        setLiveInForeground(foreground.current);
      };
      ws.onmessage = (ev) => {
        let msg: { type: string; [k: string]: unknown };
        try {
          msg = JSON.parse(String(ev.data));
        } catch {
          return;
        }
        handleMessage(msg);
      };
      ws.onclose = () => {
        ws = null;
        setLive(false);
        setLiveInForeground(false);
        if (stopped) return;
        // Có thể do phiên hết hạn: hỏi máy chủ, nếu 401 thì quay về màn hình đăng nhập.
        void request('GET', '/api/me').catch(() => {});
        attempt++;
        retry = setTimeout(connect, Math.min(30_000, 1000 * 2 ** Math.min(attempt, 5)));
      };
      ws.onerror = () => {
        /* onclose sẽ chạy tiếp theo */
      };
    }

    function handleMessage(msg: { type: string; [k: string]: unknown }) {
      switch (msg.type) {
        case 'state':
          setSnap(msg as unknown as Snapshot);
          break;
        case 'status':
        case 'settings':
        case 'groups':
        case 'rides':
        case 'me': {
          const key = msg.type as 'status' | 'settings' | 'groups' | 'rides' | 'me';
          setSnap((p) => (p ? { ...p, [key]: msg[key] } : p));
          break;
        }
        case 'ride': {
          const ride = msg.ride as Ride;
          setSnap((p) => {
            if (!p) return p;
            const i = p.rides.findIndex((r) => r.id === ride.id);
            const rides = i >= 0 ? p.rides.map((r) => (r.id === ride.id ? ride : r)) : [ride, ...p.rides];
            return { ...p, rides };
          });
          if (msg.isNew) alertRide(ride);
          break;
        }
      }
    }

    connect();
    const sub = AppState.addEventListener('change', (st) => {
      foreground.current = st === 'active';
      setLiveInForeground(foreground.current && !!ws && ws.readyState === WebSocket.OPEN);
      if (st === 'active' && !ws) {
        clearTimeout(retry);
        attempt = 0;
        connect();
      }
    });
    return () => {
      stopped = true;
      clearTimeout(retry);
      sub.remove();
      ws?.close();
      setLiveInForeground(false);
    };
  }, [alertRide]);

  // ------------------------------------------------------------ bấm vào thông báo / nút trên thông báo
  const handleResponse = useCallback(
    async (r: RideResponse) => {
      if (handled.current.has(r.key)) return;
      handled.current.add(r.key);
      void Notifications.clearLastNotificationResponseAsync().catch(() => {});
      if (!r.rideId) return;
      if (r.action === 'accept' || r.action === 'skip') {
        try {
          const res = await request<{ ok?: boolean; statusText?: string }>('POST', `/api/rides/${r.rideId}/${r.action}`);
          if (r.action === 'accept') showError(res.ok ? 'Đã nhận cuốc.' : res.statusText || 'Chưa nhận được cuốc.');
        } catch (e) {
          showError(e instanceof Error ? e.message : String(e));
        }
        setTab('rides');
        return;
      }
      setTab('rides');
      if (r.pending) {
        const ride = snapRef.current?.rides.find((x) => x.id === r.rideId);
        if (!snapRef.current) queued.current.push(r); // chưa có dữ liệu: hỏi khi tải xong
        else if (ride?.status === 'pending') setAsking(ride.id);
      }
    },
    [showError]
  );

  useEffect(() => {
    const sub = Notifications.addNotificationResponseReceivedListener((resp) => void handleResponse(parseResponse(resp)));
    // App được mở từ thông báo khi đang tắt hẳn.
    void Notifications.getLastNotificationResponseAsync().then((resp) => {
      if (resp) void handleResponse(parseResponse(resp));
    });
    return () => sub.remove();
  }, [handleResponse]);

  useEffect(() => {
    if (!snap || !queued.current.length) return;
    const waiting = queued.current.splice(0);
    for (const r of waiting) {
      const ride = snap.rides.find((x) => x.id === r.rideId);
      if (ride?.status === 'pending') setAsking(ride.id);
    }
  }, [snap]);

  // ------------------------------------------------------------ hộp hỏi Nhận cuốc / Không nhận
  const askRide = snap?.rides.find((r) => r.id === asking);
  useEffect(() => {
    if (asking && askRide && askRide.status !== 'pending' && !askBusy) setAsking(null); // đã xử lý ở nơi khác
  }, [asking, askRide, askBusy]);

  async function answer(action: 'accept' | 'skip') {
    if (!asking) return;
    setAskBusy(true);
    setAskError('');
    try {
      const r = await request<{ ok?: boolean; statusText?: string }>('POST', `/api/rides/${asking}/${action}`);
      if (action === 'accept' && !r.ok) setAskError(r.statusText || 'Chưa nhận được cuốc.');
      else setAsking(null);
    } catch (e) {
      setAskError(e instanceof Error ? e.message : String(e));
    } finally {
      setAskBusy(false);
    }
  }

  async function logout() {
    await apiLogout(push.token);
    onLoggedOut();
  }

  function testSound() {
    chime();
    void speak('Cuốc mới, nhóm thử. Bảy chỗ Hà Nội đi Bắc Giang, đón ngay.');
  }

  // ------------------------------------------------------------ giao diện
  const pendingCount = snap?.rides.filter((r) => r.status === 'pending').length ?? 0;
  const zalo = snap?.status.state;
  const pill =
    !live
      ? { text: 'Mất kết nối máy chủ', bg: C.redSoft, fg: C.red }
      : zalo !== 'connected'
        ? { text: 'Zalo chưa kết nối', bg: C.redSoft, fg: C.red }
        : snap?.settings.enabled
          ? { text: 'Đang bắt cuốc', bg: C.greenSoft, fg: C.greenDark }
          : { text: 'Đã kết nối – đang tắt', bg: C.amberSoft, fg: C.amber };

  return (
    <View style={{ flex: 1, backgroundColor: C.bg, paddingTop: insets.top }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 10, gap: 10, backgroundColor: C.white, borderBottomWidth: 1, borderColor: C.line }}>
        <Text style={{ fontSize: 18, fontWeight: '800', color: C.ink, flex: 1 }}>MT BắtCuốc</Text>
        <View style={{ backgroundColor: pill.bg, borderRadius: 99, paddingHorizontal: 12, paddingVertical: 4 }}>
          <Text style={{ color: pill.fg, fontWeight: '700', fontSize: 13 }}>{pill.text}</Text>
        </View>
      </View>
      {banner ? (
        <Pressable onPress={() => setBanner('')} style={{ backgroundColor: C.amberSoft, padding: 12 }}>
          <Text style={{ color: C.ink }}>{banner}</Text>
        </Pressable>
      ) : null}

      <View style={{ flex: 1 }}>
        {!snap ? (
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10 }}>
            <ActivityIndicator color={C.green} />
            <Muted>Đang kết nối máy chủ…</Muted>
          </View>
        ) : tab === 'rides' ? (
          <Rides settings={snap.settings} rides={snap.rides} prefs={prefs} setPrefs={setPrefs} onError={showError} onTest={testSound} />
        ) : tab === 'keywords' ? (
          <Keywords settings={snap.settings} onError={showError} />
        ) : tab === 'groups' ? (
          <Groups groups={snap.groups} settings={snap.settings} onError={showError} />
        ) : tab === 'zalo' ? (
          <Zalo status={snap.status} onError={showError} />
        ) : (
          <Account me={snap.me} push={push} onEnablePush={() => void registerPush(true)} onLogout={() => void logout()} />
        )}
      </View>

      <View style={{ flexDirection: 'row', backgroundColor: C.white, borderTopWidth: 1, borderColor: C.line, paddingBottom: insets.bottom }}>
        {TABS.map((t) => {
          const on = t.key === tab;
          return (
            <Pressable key={t.key} accessibilityRole="tab" accessibilityState={{ selected: on }} onPress={() => setTab(t.key)} style={{ flex: 1, alignItems: 'center', paddingVertical: 12 }}>
              <Text style={{ fontWeight: on ? '800' : '600', color: on ? C.greenDark : C.muted, fontSize: 13 }}>{t.title}</Text>
              {t.key === 'rides' && pendingCount ? (
                <View style={{ position: 'absolute', top: 4, right: 14, backgroundColor: C.red, borderRadius: 9, minWidth: 18, paddingHorizontal: 5 }}>
                  <Text style={{ color: C.white, fontSize: 11, fontWeight: '700', textAlign: 'center' }}>{pendingCount}</Text>
                </View>
              ) : null}
              {on ? <View style={{ position: 'absolute', top: 0, left: '20%', right: '20%', height: 3, backgroundColor: C.green }} /> : null}
            </Pressable>
          );
        })}
      </View>

      <Modal visible={!!askRide && askRide.status === 'pending'} transparent animationType="fade" onRequestClose={() => setAsking(null)}>
        <View style={{ flex: 1, backgroundColor: 'rgba(20,32,27,0.55)', justifyContent: 'center', padding: 20 }}>
          <View style={{ backgroundColor: C.white, borderRadius: 18, padding: 20 }}>
            {askRide ? (
              <>
                <Muted>
                  Cuốc mới • {askRide.group}
                  {askRide.scheduled ? ' • hẹn giờ' : ''}
                </Muted>
                <Text style={{ fontSize: 20, fontWeight: '700', color: C.ink, marginVertical: 12 }}>
                  {askRide.sender ? askRide.sender + ': ' : ''}
                  {askRide.text}
                </Text>
                {askError ? <Text style={{ color: C.red, fontWeight: '600', marginBottom: 10 }}>{askError}</Text> : null}
                <View style={{ gap: 10 }}>
                  <Btn title="NHẬN CUỐC" big busy={askBusy} onPress={() => void answer('accept')} />
                  <Btn title="Không nhận" kind="ghost" big disabled={askBusy} onPress={() => void answer('skip')} />
                </View>
              </>
            ) : null}
          </View>
        </View>
      </Modal>
    </View>
  );
}
