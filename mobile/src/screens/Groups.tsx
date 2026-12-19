import React, { useMemo, useState } from 'react';
import { FlatList, Switch, Text, TextInput, View } from 'react-native';
import { request, type Group, type Settings } from '../api';
import { Btn, C, Muted, SwitchRow, s } from '../ui';

export default function Groups({
  groups,
  settings,
  onError,
}: {
  groups: Record<string, Group>;
  settings: Settings;
  onError: (m: string) => void;
}) {
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);

  const ids = useMemo(
    () => Object.keys(groups).sort((a, b) => groups[a].name.localeCompare(groups[b].name, 'vi')),
    [groups]
  );
  const shown = q.trim() ? ids.filter((id) => groups[id].name.toLowerCase().includes(q.trim().toLowerCase())) : ids;
  const on = ids.filter((id) => groups[id].enabled).length;

  const setAll = (enabled: boolean) => request('PUT', '/api/groups', { enabled }).catch((e) => onError(e.message));

  async function refresh() {
    setBusy(true);
    try {
      await request('POST', '/api/groups/refresh');
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <FlatList
      data={shown}
      keyExtractor={(id) => id}
      contentContainerStyle={[s.screen, { gap: 0 }]}
      keyboardShouldPersistTaps="handled"
      ListHeaderComponent={
        <View style={{ gap: 10, marginBottom: 10 }}>
          <TextInput style={s.input} placeholder="Tìm nhóm…" placeholderTextColor="#9aa8a1" value={q} onChangeText={setQ} autoCorrect={false} />
          <View style={s.row}>
            <Btn title="Bật tất cả" kind="ghost" onPress={() => void setAll(true)} />
            <Btn title="Tắt tất cả" kind="ghost" onPress={() => void setAll(false)} />
            <Btn title="Tải lại từ Zalo" kind="ghost" onPress={refresh} busy={busy} />
          </View>
          <SwitchRow
            title="Tự bật cho nhóm mới"
            value={settings.newGroupsEnabled}
            onChange={(v) => request('PUT', '/api/settings', { newGroupsEnabled: v }).catch((e) => onError(e.message))}
          />
          <Muted>{ids.length ? `Đang bật ${on}/${ids.length} nhóm.` : 'Chưa có nhóm nào. Danh sách sẽ được tải sau khi đăng nhập Zalo.'}</Muted>
        </View>
      }
      renderItem={({ item: id }) => (
        <View style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 10, borderBottomWidth: 1, borderColor: C.line }}>
          <Text style={{ flex: 1, fontSize: 16, color: C.ink, paddingRight: 10 }}>{groups[id].name}</Text>
          <Switch
            value={groups[id].enabled}
            trackColor={{ true: C.green, false: C.line }}
            onValueChange={(enabled) => {
              request('PUT', '/api/groups', { id, enabled }).catch((e) => onError(e.message));
            }}
          />
        </View>
      )}
    />
  );
}
