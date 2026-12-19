import React, { useState } from 'react';
import { Alert, KeyboardAvoidingView, Platform, ScrollView, Text, View } from 'react-native';
import { getServer, request, type Me } from '../api';
import { Badge, Btn, C, Card, ErrorText, Field, H2, Muted, day, s } from '../ui';

interface Props {
  me: Me;
  push: { token?: string; error?: string; registered: boolean };
  onEnablePush: () => void;
  onLogout: () => void;
}

export default function Account({ me, push, onEnablePush, onLogout }: Props) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [pwNote, setPwNote] = useState('');
  const [pwError, setPwError] = useState('');
  const [testNote, setTestNote] = useState('');

  async function changePassword() {
    setPwNote('');
    setPwError('');
    if (next !== again) return setPwError('Hai lần nhập mật khẩu mới không khớp.');
    try {
      await request('POST', '/api/me/password', { current, next });
      setCurrent('');
      setNext('');
      setAgain('');
      setPwNote('Đã đổi mật khẩu. Các thiết bị khác đã bị đăng xuất.');
    } catch (e) {
      setPwError(e instanceof Error ? e.message : String(e));
    }
  }

  async function testPush() {
    setTestNote('Đang gửi…');
    try {
      const r = await request<{ sent: number; total: number }>('POST', '/api/push/test');
      setTestNote(`Đã gửi tới ${r.sent}/${r.total} thiết bị. Khóa màn hình để xem thông báo.`);
    } catch (e) {
      setTestNote(e instanceof Error ? e.message : String(e));
    }
  }

  function logout() {
    Alert.alert('Đăng xuất?', 'Điện thoại này sẽ thôi nhận thông báo cuốc của tài khoản.', [
      { text: 'Hủy', style: 'cancel' },
      { text: 'Đăng xuất', style: 'destructive', onPress: onLogout },
    ]);
  }

  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }} keyboardVerticalOffset={90}>
      <ScrollView contentContainerStyle={s.screen} keyboardShouldPersistTaps="handled">
        <Card>
          <H2>Tài khoản</H2>
          <Info k="Tên đăng nhập" v={me.username} />
          <Info k="Tên hiển thị" v={me.name} />
          <Info k="Vai trò" v={me.role === 'admin' ? 'Quản trị viên' : 'Người dùng'} />
          <Info k="Hạn dùng" v={me.expiresAt ? 'Đến hết ngày ' + day(me.expiresAt) : 'Không giới hạn'} />
          <Info k="Máy chủ" v={getServer()} />
          {me.role === 'admin' ? <Muted style={{ marginTop: 8 }}>Quản lý tài khoản người dùng: dùng trang web điều khiển, tab Quản trị.</Muted> : null}
        </Card>

        <Card>
          <H2>Thông báo đẩy</H2>
          {push.registered ? <Badge text="Đang nhận thông báo cuốc" kind="ok" /> : <Badge text="Chưa bật" kind="bad" />}
          {push.error ? <Text style={{ color: C.amber, marginTop: 8 }}>{push.error}</Text> : null}
          <View style={[s.row, { marginTop: 12 }]}>
            {!push.registered ? <Btn title="Bật thông báo" onPress={onEnablePush} /> : null}
            <Btn title="Gửi thông báo thử" kind="ghost" onPress={testPush} />
          </View>
          {testNote ? <Muted style={{ marginTop: 8 }}>{testNote}</Muted> : null}
          <Muted style={{ marginTop: 10 }}>
            {Platform.OS === 'android'
              ? 'Mẹo: vào Cài đặt → Ứng dụng → MT BắtCuốc → Pin, chọn “Không hạn chế” để máy không chặn thông báo khi tắt màn hình (Xiaomi, Oppo, Vivo, Samsung hay chặn). Bật thêm “Tự khởi động” nếu máy có mục này.'
              : 'Mẹo: bật Cài đặt → Thông báo → Thông báo bằng giọng nói (Announce Notifications) để Siri đọc cuốc khi đeo AirPods hoặc dùng CarPlay.'}
          </Muted>
        </Card>

        <Card>
          <H2>Đổi mật khẩu</H2>
          <Field label="Mật khẩu hiện tại" value={current} onChangeText={setCurrent} secureTextEntry textContentType="password" />
          <Field label="Mật khẩu mới" hint="ít nhất 8 ký tự" value={next} onChangeText={setNext} secureTextEntry textContentType="newPassword" />
          <Field label="Nhập lại mật khẩu mới" value={again} onChangeText={setAgain} secureTextEntry textContentType="newPassword" />
          <ErrorText>{pwError}</ErrorText>
          {pwNote ? <Muted>{pwNote}</Muted> : null}
          <View style={{ height: 8 }} />
          <Btn title="Đổi mật khẩu" onPress={changePassword} disabled={!current || !next || !again} />
        </Card>

        <Btn title="Đăng xuất" kind="danger" big onPress={logout} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function Info({ k, v }: { k: string; v: string }) {
  return (
    <View style={{ flexDirection: 'row', paddingVertical: 4, gap: 10 }}>
      <Text style={{ color: C.muted, width: 110 }}>{k}</Text>
      <Text style={{ color: C.ink, fontWeight: '600', flex: 1 }} selectable>
        {v}
      </Text>
    </View>
  );
}
