import React, { useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, Text, View } from 'react-native';
import { request, type Settings } from '../api';
import { evaluate } from '../keyword';
import { Btn, C, Card, ErrorText, Field, H2, Muted, SwitchRow, s } from '../ui';

type Draft = Pick<Settings, 'accept' | 'scheduled' | 'exclude' | 'replyText' | 'scheduledReplyText'> & { delayMs: string };

function draftOf(st: Settings): Draft {
  return {
    accept: st.accept,
    scheduled: st.scheduled,
    exclude: st.exclude,
    replyText: st.replyText,
    scheduledReplyText: st.scheduledReplyText,
    delayMs: st.delayMs ? String(st.delayMs) : '',
  };
}

const VERDICT = {
  ACCEPT: { color: C.greenDark, bg: C.greenSoft, text: (r: string) => 'NHẬN — khớp luật: ' + r },
  SCHEDULED: { color: C.greenDark, bg: C.greenSoft, text: (r: string) => 'NHẬN (kèo hẹn giờ) — khớp luật: ' + r },
  EXCLUDED: { color: C.red, bg: C.redSoft, text: (r: string) => 'BỎ QUA — dính từ loại trừ: ' + r },
  NONE: { color: C.muted, bg: C.white, text: () => 'BỎ QUA — không khớp từ khóa nào' },
};

export default function Keywords({ settings, onError }: { settings: Settings; onError: (m: string) => void }) {
  const [draft, setDraft] = useState<Draft>(() => draftOf(settings));
  const [dirty, setDirty] = useState(false);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [sample, setSample] = useState('');
  const dirtyRef = useRef(false);
  useEffect(() => {
    dirtyRef.current = dirty;
  }, [dirty]);

  // Cập nhật theo máy chủ (thiết bị khác vừa sửa), trừ khi đang gõ dở.
  useEffect(() => {
    if (!dirtyRef.current) setDraft(draftOf(settings));
  }, [settings]);

  const set = (k: keyof Draft) => (v: string) => {
    setDraft((d) => ({ ...d, [k]: v }));
    setDirty(true);
    setNote('');
  };

  async function save() {
    setError('');
    try {
      await request('PUT', '/api/settings', { ...draft, delayMs: Number(draft.delayMs || 0) });
      setDirty(false);
      setNote('Đã lưu');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  const lines = sample.split('\n').map((l) => l.trim()).filter(Boolean);

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }} keyboardVerticalOffset={90}>
      <ScrollView contentContainerStyle={s.screen} keyboardShouldPersistTaps="handled">
        <Card style={{ backgroundColor: C.amberSoft, borderColor: '#f3d19c' }}>
          <Text style={{ color: C.ink }}>
            Mỗi dòng là một luật. Dùng dấu + để bắt buộc nhiều cụm cùng có mặt, ví dụ “san bay + 7 cho”. Gõ không dấu sẽ khớp cả tin có
            dấu. Khớp nguyên từ: “sb” không khớp “usb”.
          </Text>
        </Card>

        <Card>
          <Field label="Từ khóa nhận" multiline value={draft.accept} onChangeText={set('accept')} autoCapitalize="none" placeholder={'ha noi + bac giang\nhn + bg'} />
          <Field label="Từ khóa nhận (kèo hẹn giờ)" multiline value={draft.scheduled} onChangeText={set('scheduled')} autoCapitalize="none" placeholder={'sang mai\nhen gio'} />
          <Field label="Loại trừ các từ khóa" multiline value={draft.exclude} onChangeText={set('exclude')} autoCapitalize="none" placeholder={'da co xe\nhuy'} />
          <Field label="Nội dung trả lời khi nhận cuốc" value={draft.replyText} onChangeText={set('replyText')} maxLength={200} />
          <Field label="Nội dung trả lời cho kèo hẹn giờ" value={draft.scheduledReplyText} onChangeText={set('scheduledReplyText')} maxLength={200} />
          <Field
            label="Độ trễ khi tự động nhận"
            hint="mili giây"
            value={draft.delayMs}
            onChangeText={(v) => set('delayMs')(v.replace(/\D/g, '').slice(0, 5))}
            keyboardType="number-pad"
            placeholder="0"
          />
          <SwitchRow
            title="Trả lời kèm trích dẫn tin gốc"
            value={settings.quote}
            onChange={(v) => request('PUT', '/api/settings', { quote: v }).catch((e) => onError(e.message))}
          />
          <ErrorText>{error}</ErrorText>
          <View style={[s.row, { marginTop: 10 }]}>
            <Btn title="Lưu" onPress={save} disabled={!dirty} />
            <Muted>{dirty ? 'Có thay đổi chưa lưu' : note}</Muted>
          </View>
        </Card>

        <Card>
          <H2>Kiểm thử từ khóa</H2>
          <Field label="Tin nhắn mẫu" hint="mỗi dòng một tin" multiline value={sample} onChangeText={setSample} placeholder="7 chỗ Mỹ Đình đi sân bay, đón ngay" />
          {lines.map((line, i) => {
            const r = evaluate(line, draft.accept, draft.scheduled, draft.exclude);
            const v = VERDICT[r.kind];
            return (
              <View key={i} style={{ borderWidth: 1.5, borderColor: v.color === C.muted ? C.line : v.color, backgroundColor: v.bg, borderRadius: 10, padding: 10, marginTop: 8 }}>
                <Text style={{ color: C.ink }}>{line}</Text>
                <Text style={{ color: v.color, fontWeight: '700', marginTop: 2 }}>{v.text(r.rule)}</Text>
              </View>
            );
          })}
        </Card>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
