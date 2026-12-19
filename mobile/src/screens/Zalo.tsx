import React from 'react';
import { Alert, Image, ScrollView, Text, View } from 'react-native';
import { request, type ZaloStatus } from '../api';
import { Badge, Btn, C, Card, H2, Muted, s } from '../ui';

const LABEL: Record<ZaloStatus['state'], [string, 'ok' | 'warn' | 'bad' | undefined]> = {
  logged_out: ['Chưa đăng nhập Zalo', 'bad'],
  qr: ['Chờ quét mã QR', 'warn'],
  scanned: ['Chờ xác nhận trên điện thoại', 'warn'],
  connecting: ['Đang kết nối…', 'warn'],
  connected: ['Đã kết nối Zalo', 'ok'],
  disconnected: ['Mất kết nối Zalo', 'bad'],
};

export default function Zalo({ status, onError }: { status: ZaloStatus; onError: (m: string) => void }) {
  const call = (path: string) => request('POST', path).catch((e) => onError(e.message));
  const busy = status.state === 'qr' || status.state === 'scanned' || status.state === 'connecting';
  const [label, kind] = LABEL[status.state] ?? [status.state, undefined];

  function logout() {
    if (status.state !== 'connected') return void call('/api/zalo/logout');
    Alert.alert('Đăng xuất Zalo?', 'Tài khoản Zalo sẽ bị gỡ khỏi hệ thống, việc bắt cuốc dừng lại.', [
      { text: 'Hủy', style: 'cancel' },
      { text: 'Đăng xuất', style: 'destructive', onPress: () => void call('/api/zalo/logout') },
    ]);
  }

  return (
    <ScrollView contentContainerStyle={s.screen}>
      <Card>
        <H2>Tài khoản Zalo</H2>
        <Badge text={label} kind={kind} />
        {status.account?.name ? <Text style={{ fontSize: 17, fontWeight: '700', color: C.ink, marginTop: 10 }}>{status.account.name}</Text> : null}
        {status.state === 'qr' ? (
          status.qr ? (
            <View style={{ marginTop: 12 }}>
              <Muted>Quét mã dưới đây bằng Zalo của tài khoản muốn kết nối. Nếu Zalo nằm trên chính máy này: chụp màn hình, rồi trong Zalo chọn Quét mã QR → chọn ảnh vừa chụp.</Muted>
              <Image source={{ uri: 'data:image/png;base64,' + status.qr }} style={{ width: 260, height: 260, alignSelf: 'center', marginTop: 12 }} />
            </View>
          ) : (
            <Muted style={{ marginTop: 10 }}>Đang tạo mã QR…</Muted>
          )
        ) : null}
        {status.state === 'scanned' ? <Muted style={{ marginTop: 10 }}>Đã quét. Hãy bấm xác nhận đăng nhập trên điện thoại.</Muted> : null}
        {status.message ? <Text style={{ color: C.amber, marginTop: 10 }}>{status.message}</Text> : null}

        <View style={[s.row, { marginTop: 14 }]}>
          {status.state !== 'connected' && !busy ? <Btn title="Đăng nhập bằng mã QR" onPress={() => void call('/api/zalo/login')} /> : null}
          {status.state === 'disconnected' ? <Btn title="Kết nối lại" kind="ghost" onPress={() => void call('/api/zalo/reconnect')} /> : null}
          {status.state !== 'logged_out' ? <Btn title={busy && status.state !== 'connecting' ? 'Hủy' : 'Đăng xuất Zalo'} kind="danger" onPress={logout} /> : null}
        </View>
      </Card>
      <Card>
        <Muted>• Cách dễ nhất để quét: mở trang web điều khiển trên máy tính để hiện mã QR, rồi quét bằng Zalo trên điện thoại.</Muted>
        <Muted style={{ marginTop: 6 }}>• Mỗi tài khoản Zalo chỉ chạy được một phiên Zalo Web. Mở chat.zalo.me trên trình duyệt sẽ làm hệ thống bị ngắt.</Muted>
        <Muted style={{ marginTop: 6 }}>• Đây là kết nối không chính thức; Zalo có thể hạn chế hoặc khóa tài khoản dùng công cụ tự động.</Muted>
      </Card>
    </ScrollView>
  );
}
