import React, { useState } from 'react';
import { Image, KeyboardAvoidingView, Platform, ScrollView, Text, View } from 'react-native';
import { login, getServer, type Me } from '../api';
import { Btn, C, Card, ErrorText, Field, Muted, s } from '../ui';

export default function Login({ onDone }: { onDone: (me: Me) => void }) {
  const [server, setServer] = useState(getServer());
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit() {
    setError('');
    setBusy(true);
    try {
      onDone(await login(server, username, password));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, backgroundColor: C.bg }}>
      <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', padding: 20 }} keyboardShouldPersistTaps="handled">
        <Card>
          <Image source={require('../../assets/icon.png')} style={{ width: 64, height: 64, borderRadius: 14, marginBottom: 12 }} />
          <Text style={[s.h1, { marginBottom: 4 }]}>MT BắtCuốc</Text>
          <Muted style={{ marginBottom: 18 }}>Đăng nhập bằng tài khoản quản trị viên cấp cho bạn.</Muted>
          <Field
            label="Địa chỉ máy chủ"
            hint="bắt đầu bằng https://"
            value={server}
            onChangeText={setServer}
            placeholder="https://ten-may-chu.trycloudflare.com"
            autoCapitalize="none"
            keyboardType="url"
            textContentType="URL"
          />
          <Field
            label="Tên đăng nhập"
            value={username}
            onChangeText={setUsername}
            autoCapitalize="none"
            textContentType="username"
            autoComplete="username"
          />
          <Field
            label="Mật khẩu"
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            textContentType="password"
            autoComplete="password"
            onSubmitEditing={submit}
            returnKeyType="go"
          />
          <ErrorText>{error}</ErrorText>
          <View style={{ height: 12 }} />
          <Btn title="Đăng nhập" big onPress={submit} busy={busy} disabled={!server || !username || !password} />
          <Muted style={{ marginTop: 14 }}>
            App ghi nhớ đăng nhập 30 ngày. Mật khẩu có thể lưu vào iCloud Keychain để tự điền lần sau.
          </Muted>
        </Card>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
