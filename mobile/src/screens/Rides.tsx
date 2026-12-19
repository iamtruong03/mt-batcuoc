import React from 'react';
import { Alert, ScrollView, Text, View } from 'react-native';
import { request, type Ride, type Settings } from '../api';
import type { Prefs } from '../sound';
import { Badge, Btn, C, Card, H2, Muted, Segmented, SwitchRow, s, time } from '../ui';

interface Props {
  settings: Settings;
  rides: Ride[];
  prefs: Prefs;
  setPrefs: (p: Prefs) => void;
  onError: (msg: string) => void;
  onTest: () => void;
}

const STATUS_KIND: Record<string, 'ok' | 'warn' | 'bad' | undefined> = {
  accepted: 'ok',
  pending: 'warn',
  sending: 'warn',
  failed: 'bad',
  expired: 'bad',
};

export default function Rides({ settings, rides, prefs, setPrefs, onError, onTest }: Props) {
  const save = (patch: Partial<Settings>) => request('PUT', '/api/settings', patch).catch((e) => onError(e.message));

  function setMode(mode: 'ask' | 'auto') {
    if (mode === 'ask') return void save({ autoMode: false });
    Alert.alert('Bật tự động nhận?', 'Hệ thống sẽ tự trả lời trong nhóm mỗi khi có tin khớp từ khóa.', [
      { text: 'Hủy', style: 'cancel' },
      { text: 'Bật', onPress: () => void save({ autoMode: true }) },
    ]);
  }

  function clear() {
    Alert.alert('Xóa lịch sử cuốc?', 'Toàn bộ danh sách cuốc đã bắt sẽ bị xóa.', [
      { text: 'Hủy', style: 'cancel' },
      { text: 'Xóa', style: 'destructive', onPress: () => void request('DELETE', '/api/rides').catch((e) => onError(e.message)) },
    ]);
  }

  return (
    <ScrollView contentContainerStyle={s.screen}>
      <Card>
        <SwitchRow
          title="Bật bắt cuốc"
          sub="Quét tin nhắn mới trong các nhóm đã bật"
          value={settings.enabled}
          onChange={(v) => void save({ enabled: v })}
        />
      </Card>

      <Card>
        <H2>Khi có cuốc khớp từ khóa</H2>
        <Segmented
          value={settings.autoMode ? 'auto' : 'ask'}
          onChange={setMode}
          options={[
            { value: 'ask', title: 'Hỏi tôi: Nhận cuốc hoặc Không nhận', sub: 'Thông báo kèm nút; bạn bấm NHẬN CUỐC thì mới trả lời trong nhóm' },
            { value: 'auto', title: 'Tự động nhận', sub: 'Trả lời ngay trong nhóm; thông báo chỉ để bạn biết' },
          ]}
        />
      </Card>

      <Card>
        <SwitchRow title="Chuông báo" sub="Kêu khi có cuốc mới lúc app đang mở" value={prefs.sound} onChange={(v) => setPrefs({ ...prefs, sound: v })} />
        <SwitchRow title="Đọc cuốc bằng giọng nói" sub="Đọc to cuốc mới lúc app đang mở" value={prefs.voice} onChange={(v) => setPrefs({ ...prefs, voice: v })} />
        <SwitchRow title="Giữ màn hình sáng" sub="Máy không tự khóa khi app đang mở" value={prefs.awake} onChange={(v) => setPrefs({ ...prefs, awake: v })} />
        <View style={[s.row, { marginTop: 8 }]}>
          <Btn title="Thử chuông và giọng đọc" kind="ghost" onPress={onTest} />
        </View>
      </Card>

      <View style={[s.row, { justifyContent: 'space-between' }]}>
        <Text style={[s.h2, { marginBottom: 0 }]}>Cuốc đã bắt</Text>
        {rides.length ? <Btn title="Xóa lịch sử" kind="ghost" onPress={clear} /> : null}
      </View>
      {rides.length === 0 ? <Muted>Chưa bắt được cuốc nào.</Muted> : null}
      {rides.map((r) => (
        <RideCard key={r.id} ride={r} onError={onError} />
      ))}
    </ScrollView>
  );
}

function RideCard({ ride, onError }: { ride: Ride; onError: (m: string) => void }) {
  const pending = ride.status === 'pending';
  const act = (a: 'accept' | 'skip') => request('POST', `/api/rides/${ride.id}/${a}`).catch((e) => onError(e.message));
  return (
    <Card style={pending ? { borderColor: C.green, borderWidth: 2 } : undefined}>
      <Muted>
        {time(ride.time)} • {ride.group}
        {ride.scheduled ? ' • hẹn giờ' : ''}
      </Muted>
      <Text style={{ fontSize: 17, color: C.ink, marginVertical: 6 }}>
        {ride.sender ? ride.sender + ': ' : ''}
        {ride.text}
      </Text>
      <Muted>Luật: {ride.rule}</Muted>
      <View style={{ marginTop: 8 }}>
        <Badge text={ride.statusText} kind={STATUS_KIND[ride.status]} />
      </View>
      {pending ? (
        <View style={{ flexDirection: 'row', gap: 10, marginTop: 12 }}>
          <Btn title="NHẬN CUỐC" big style={{ flex: 2 }} onPress={() => void act('accept')} />
          <Btn title="Không nhận" kind="ghost" big style={{ flex: 1 }} onPress={() => void act('skip')} />
        </View>
      ) : null}
    </Card>
  );
}
