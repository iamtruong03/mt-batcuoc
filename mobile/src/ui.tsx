// Thành phần giao diện dùng chung, cùng màu với bảng điều khiển web.

import React from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
  type StyleProp,
  type TextInputProps,
  type ViewStyle,
} from 'react-native';

export const C = {
  green: '#0b6e4f',
  greenDark: '#084c37',
  greenSoft: '#e6f3ee',
  ink: '#14201b',
  muted: '#5b6b64',
  line: '#dfe7e3',
  bg: '#f4f7f5',
  red: '#b3261e',
  redSoft: '#fdf0ef',
  amber: '#8a5a00',
  amberSoft: '#fff4e5',
  white: '#ffffff',
};

export function Card({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[s.card, style]}>{children}</View>;
}

export function H2({ children }: { children: React.ReactNode }) {
  return <Text style={s.h2}>{children}</Text>;
}

export function Muted({ children, style }: { children: React.ReactNode; style?: object }) {
  return <Text style={[s.muted, style]}>{children}</Text>;
}

export function ErrorText({ children }: { children: React.ReactNode }) {
  if (!children) return null;
  return <Text style={s.error}>{children}</Text>;
}

type BtnKind = 'primary' | 'ghost' | 'danger';

export function Btn({
  title,
  onPress,
  kind = 'primary',
  big,
  disabled,
  busy,
  style,
}: {
  title: string;
  onPress: () => void;
  kind?: BtnKind;
  big?: boolean;
  disabled?: boolean;
  busy?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const off = disabled || busy;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      disabled={off}
      style={({ pressed }) => [
        s.btn,
        kind === 'primary' ? s.btnPrimary : kind === 'danger' ? s.btnDanger : s.btnGhost,
        big && s.btnBig,
        pressed && { opacity: 0.75 },
        off && { opacity: 0.5 },
        style,
      ]}
    >
      {busy ? (
        <ActivityIndicator color={kind === 'primary' ? C.white : C.green} />
      ) : (
        <Text
          style={[
            s.btnText,
            big && s.btnTextBig,
            { color: kind === 'primary' ? C.white : kind === 'danger' ? C.red : C.greenDark },
          ]}
        >
          {title}
        </Text>
      )}
    </Pressable>
  );
}

export function SwitchRow({
  title,
  sub,
  value,
  onChange,
  disabled,
}: {
  title: string;
  sub?: string;
  value: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <View style={s.switchRow}>
      <View style={{ flex: 1, paddingRight: 12 }}>
        <Text style={s.switchTitle}>{title}</Text>
        {sub ? <Text style={s.muted}>{sub}</Text> : null}
      </View>
      <Switch
        value={value}
        onValueChange={onChange}
        disabled={disabled}
        trackColor={{ true: C.green, false: C.line }}
      />
    </View>
  );
}

export function Field({ label, hint, ...props }: TextInputProps & { label: string; hint?: string }) {
  return (
    <View style={{ marginBottom: 14 }}>
      <Text style={s.label}>
        {label}
        {hint ? <Text style={s.hint}> – {hint}</Text> : null}
      </Text>
      <TextInput
        placeholderTextColor="#9aa8a1"
        autoCorrect={false}
        {...props}
        style={[s.input, props.multiline && { minHeight: 90, textAlignVertical: 'top' }, props.style]}
      />
    </View>
  );
}

export function Badge({ text, kind }: { text: string; kind?: 'ok' | 'warn' | 'bad' }) {
  const colors =
    kind === 'ok'
      ? { bg: C.greenSoft, fg: C.greenDark }
      : kind === 'warn'
        ? { bg: C.amberSoft, fg: C.amber }
        : kind === 'bad'
          ? { bg: C.redSoft, fg: C.red }
          : { bg: C.line, fg: C.muted };
  return (
    <View style={[s.badge, { backgroundColor: colors.bg }]}>
      <Text style={[s.badgeText, { color: colors.fg }]}>{text}</Text>
    </View>
  );
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: { value: T; title: string; sub: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <View style={{ gap: 8 }}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable
            key={o.value}
            accessibilityRole="radio"
            accessibilityState={{ selected: on }}
            onPress={() => onChange(o.value)}
            style={[s.option, on && s.optionOn]}
          >
            <View style={[s.radio, on && s.radioOn]}>{on ? <View style={s.radioDot} /> : null}</View>
            <View style={{ flex: 1 }}>
              <Text style={s.switchTitle}>{o.title}</Text>
              <Text style={s.muted}>{o.sub}</Text>
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

export function time(t: number) {
  const d = new Date(t);
  const p = (n: number) => (n < 10 ? '0' : '') + n;
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())} ${p(d.getDate())}/${p(d.getMonth() + 1)}`;
}

export function day(t: number) {
  const d = new Date(t);
  const p = (n: number) => (n < 10 ? '0' : '') + n;
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()}`;
}

export const s = StyleSheet.create({
  screen: { padding: 16, paddingBottom: 40, gap: 14 },
  card: { backgroundColor: C.white, borderRadius: 14, borderWidth: 1, borderColor: C.line, padding: 16 },
  h1: { fontSize: 22, fontWeight: '800', color: C.ink },
  h2: { fontSize: 17, fontWeight: '700', color: C.ink, marginBottom: 8 },
  muted: { color: C.muted, fontSize: 14 },
  error: { color: C.red, fontWeight: '600', marginTop: 6 },
  label: { fontWeight: '700', color: C.ink, marginBottom: 6 },
  hint: { fontWeight: '400', color: C.muted },
  input: {
    borderWidth: 1.5,
    borderColor: C.line,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 16,
    color: C.ink,
    backgroundColor: C.white,
  },
  btn: { borderRadius: 10, borderWidth: 2, paddingVertical: 10, paddingHorizontal: 16, alignItems: 'center', justifyContent: 'center' },
  btnPrimary: { backgroundColor: C.green, borderColor: C.green },
  btnGhost: { backgroundColor: C.white, borderColor: C.green },
  btnDanger: { backgroundColor: C.white, borderColor: C.red },
  btnBig: { paddingVertical: 16 },
  btnText: { fontWeight: '700', fontSize: 15 },
  btnTextBig: { fontSize: 18 },
  switchRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 8 },
  switchTitle: { fontSize: 16, fontWeight: '700', color: C.ink },
  badge: { alignSelf: 'flex-start', borderRadius: 99, paddingHorizontal: 10, paddingVertical: 3 },
  badgeText: { fontSize: 13, fontWeight: '700' },
  option: { flexDirection: 'row', gap: 12, alignItems: 'center', borderWidth: 1.5, borderColor: C.line, borderRadius: 12, padding: 12 },
  optionOn: { borderColor: C.green, backgroundColor: C.greenSoft },
  radio: { width: 22, height: 22, borderRadius: 11, borderWidth: 2, borderColor: C.muted, alignItems: 'center', justifyContent: 'center' },
  radioOn: { borderColor: C.green },
  radioDot: { width: 11, height: 11, borderRadius: 6, backgroundColor: C.green },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'wrap' },
});
