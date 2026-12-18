import type React from 'react';
import { createContext, useContext, useEffect, useRef } from 'react';
import {
  ActivityIndicator,
  Animated,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputProps,
} from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';

export type IconName = React.ComponentProps<typeof Ionicons>['name'];
const light = {
  dark: false,
  bg: '#F2F6EF',
  surface: '#FFFFFF',
  text: '#172820',
  subtle: '#52685D',
  border: '#D9E4DB',
  moss: '#103B30',
  mint: '#D8F58B',
  forest: '#175644',
  soft: '#EAF2E9',
  blue: '#284F64',
  softBlue: '#E7F0F3',
  amber: '#774113',
  softAmber: '#FFF0D9',
  danger: '#852C26',
  softDanger: '#FBE9E5',
  line: '#51836C',
};
const dark: typeof light = {
  dark: true,
  bg: '#101A16',
  surface: '#1D2A24',
  text: '#EDF4EF',
  subtle: '#A9BFAD',
  border: '#334B3E',
  moss: '#103B30',
  mint: '#D8F58B',
  forest: '#B6EAB7',
  soft: '#2B4032',
  blue: '#B3DCEF',
  softBlue: '#263D47',
  amber: '#F8CB8B',
  softAmber: '#3D3021',
  danger: '#FFB4AC',
  softDanger: '#4D2A26',
  line: '#51836C',
};
export const ThemeContext = createContext(light);
export const themes = { dark, light };
export const usePalette = () => useContext(ThemeContext);

export function Icon({
  name,
  size = 20,
  color,
}: {
  name: IconName;
  size?: number;
  color?: string;
}) {
  const palette = usePalette();
  return (
    <Ionicons
      accessible={false}
      name={name}
      size={size}
      color={color ?? palette.text}
    />
  );
}
export function ScreenBody({
  children,
  refresh,
  refreshing = false,
}: {
  children: React.ReactNode;
  refresh?: () => void;
  refreshing?: boolean;
}) {
  const p = usePalette();
  return (
    <ScrollView
      style={{ flex: 1 }}
      contentContainerStyle={{
        alignItems: 'center',
        paddingHorizontal: 16,
        paddingTop: 18,
        // The iOS 26 tab bar floats over the scroll view; keep the last row
        // scrollable clear of the glass bar and home indicator.
        paddingBottom: Platform.OS === 'ios' ? 101 : 18,
      }}
      refreshControl={
        refresh ? (
          <RefreshControl
            refreshing={refreshing}
            onRefresh={refresh}
            tintColor={p.forest}
            colors={[p.forest]}
          />
        ) : undefined
      }
    >
      <View style={{ width: '100%', maxWidth: 580, gap: 15 }}>{children}</View>
    </ScrollView>
  );
}
export function Small({
  children,
  tone = 'subtle',
}: {
  children: React.ReactNode;
  tone?: 'subtle' | 'forest' | 'amber';
}) {
  const p = usePalette();
  return (
    <Text style={{ color: p[tone], fontSize: 13, lineHeight: 19 }}>
      {children}
    </Text>
  );
}
export function Heading({
  headline,
  subtitle,
  eyebrow,
}: {
  headline: string;
  subtitle?: string;
  eyebrow?: string;
}) {
  const p = usePalette();
  return (
    <View style={{ gap: 6 }}>
      {eyebrow ? (
        <Text style={[styles.eyebrow, { color: p.forest }]}>{eyebrow}</Text>
      ) : null}
      <Text
        accessibilityRole="header"
        style={[styles.heading, { color: p.text }]}
      >
        {headline}
      </Text>
      {subtitle ? <Small>{subtitle}</Small> : null}
    </View>
  );
}
export function SectionTitle({
  children,
  right,
}: {
  children: React.ReactNode;
  right?: React.ReactNode;
}) {
  const p = usePalette();
  return (
    <View style={styles.between}>
      <Text
        accessibilityRole="header"
        style={{
          color: p.text,
          fontSize: 17,
          fontWeight: '800',
          flexShrink: 1,
        }}
      >
        {children}
      </Text>
      {right}
    </View>
  );
}
export function Card({ children }: { children: React.ReactNode }) {
  const p = usePalette();
  return (
    <View
      style={[
        styles.card,
        { backgroundColor: p.surface, borderColor: p.border },
      ]}
    >
      {children}
    </View>
  );
}
export function Chip({
  label,
  tone = 'neutral',
}: {
  label: string;
  tone?: 'neutral' | 'good' | 'warm' | 'blue';
}) {
  const p = usePalette();
  const [bg, fg] =
    tone === 'good'
      ? [p.soft, p.forest]
      : tone === 'warm'
        ? [p.softAmber, p.amber]
        : tone === 'blue'
          ? [p.softBlue, p.blue]
          : [p.bg, p.subtle];
  return (
    <View style={[styles.chip, { backgroundColor: bg }]}>
      <Text style={{ color: fg, fontSize: 11, fontWeight: '800' }}>
        {label}
      </Text>
    </View>
  );
}

export function Button({
  label,
  onPress,
  icon,
  busy = false,
  disabled = false,
  variant = 'solid',
  testID,
}: {
  label: string;
  onPress: () => void;
  icon?: IconName;
  busy?: boolean;
  disabled?: boolean;
  variant?: 'solid' | 'light' | 'line' | 'ghost' | 'danger';
  testID?: string;
}) {
  const p = usePalette();
  const [bg, fg, border] =
    variant === 'light'
      ? [p.mint, p.moss, p.mint]
      : variant === 'line'
        ? [p.surface, p.text, p.border]
        : variant === 'ghost'
          ? ['transparent', p.forest, 'transparent']
          : variant === 'danger'
            ? [p.softDanger, p.danger, p.softDanger]
            : [p.moss, '#FFFFFF', p.moss];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: busy || disabled, busy }}
      disabled={busy || disabled}
      onPress={onPress}
      testID={testID}
      style={({ pressed }) => [
        styles.button,
        {
          backgroundColor: bg,
          borderColor: border,
          opacity: disabled || busy ? 0.64 : pressed ? 0.83 : 1,
        },
      ]}
    >
      {busy ? (
        <ActivityIndicator color={fg} />
      ) : icon ? (
        <Icon name={icon} color={fg} size={19} />
      ) : null}
      <Text
        style={{
          color: fg,
          fontWeight: '800',
          fontSize: 15,
          textAlign: 'center',
          flexShrink: 1,
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
}
export function Field({ label, ...props }: { label: string } & TextInputProps) {
  const p = usePalette();
  return (
    <View style={{ gap: 7 }}>
      <Text style={{ color: p.text, fontWeight: '700', fontSize: 13 }}>
        {label}
      </Text>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor={p.subtle}
        selectionColor={p.forest}
        {...props}
        style={[
          styles.input,
          { borderColor: p.border, backgroundColor: p.bg, color: p.text },
          props.style,
        ]}
      />
    </View>
  );
}
export function Notice({
  message,
  tone = 'error',
  onRetry,
}: {
  message: string;
  tone?: 'error' | 'info' | 'warn';
  onRetry?: () => void;
}) {
  const p = usePalette();
  const [bg, fg] =
    tone === 'error'
      ? [p.softDanger, p.danger]
      : tone === 'warn'
        ? [p.softAmber, p.amber]
        : [p.soft, p.forest];
  return (
    <View
      accessibilityLiveRegion="polite"
      style={[styles.notice, { backgroundColor: bg }]}
    >
      <View style={[styles.row, { alignItems: 'flex-start' }]}>
        <Icon
          name={
            tone === 'info'
              ? 'information-circle-outline'
              : 'alert-circle-outline'
          }
          color={fg}
          size={19}
        />
        <Text style={{ color: fg, fontSize: 14, flex: 1, lineHeight: 20 }}>
          {message}
        </Text>
      </View>
      {onRetry ? (
        <Button variant="line" label="Try again" onPress={onRetry} />
      ) : null}
    </View>
  );
}
export function Empty({
  icon,
  title,
  description,
}: {
  icon: IconName;
  title: string;
  description: string;
}) {
  const p = usePalette();
  return (
    <Card>
      <View style={{ alignItems: 'center', gap: 8, paddingVertical: 20 }}>
        <View style={[styles.iconCircle, { backgroundColor: p.soft }]}>
          <Icon name={icon} color={p.forest} size={23} />
        </View>
        <Text
          style={{
            color: p.text,
            fontSize: 16,
            fontWeight: '800',
            textAlign: 'center',
          }}
        >
          {title}
        </Text>
        <Text
          style={{
            color: p.subtle,
            fontSize: 13,
            lineHeight: 20,
            textAlign: 'center',
            maxWidth: 250,
          }}
        >
          {description}
        </Text>
      </View>
    </Card>
  );
}
export function Skeleton({
  label = 'Loading',
  count = 3,
}: {
  label?: string;
  count?: number;
}) {
  const p = usePalette();
  const fade = useRef(new Animated.Value(0.65)).current;
  useEffect(() => {
    const animation = Animated.loop(
      Animated.sequence([
        Animated.timing(fade, {
          toValue: 1,
          duration: 480,
          useNativeDriver: false,
          isInteraction: false,
        }),
        Animated.timing(fade, {
          toValue: 0.65,
          duration: 480,
          useNativeDriver: false,
          isInteraction: false,
        }),
      ]),
    );
    animation.start();
    return () => animation.stop();
  }, [fade]);
  return (
    <View
      accessible
      accessibilityLabel={label}
      accessibilityState={{ busy: true }}
      style={{ gap: 11 }}
    >
      {Array.from({ length: count }, (_, i) => (
        <Card key={i}>
          <Animated.View style={{ opacity: fade, gap: 12 }}>
            <View
              style={{
                height: 15,
                width: i % 2 ? '66%' : '49%',
                borderRadius: 8,
                backgroundColor: p.soft,
              }}
            />
            <View
              style={{
                height: 12,
                width: i % 2 ? '49%' : '77%',
                borderRadius: 6,
                backgroundColor: p.bg,
              }}
            />
          </Animated.View>
        </Card>
      ))}
    </View>
  );
}
export function Pill({
  label,
  active,
  onPress,
}: {
  label: string;
  active: boolean;
  onPress: () => void;
}) {
  const p = usePalette();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={[
        styles.pill,
        {
          backgroundColor: active ? p.moss : p.bg,
          borderColor: active ? p.moss : p.border,
        },
      ]}
    >
      <Text
        style={{
          fontSize: 13,
          color: active ? '#FFFFFF' : p.text,
          fontWeight: '800',
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
}
export function LabelValue({
  label,
  value,
  icon,
}: {
  label: string;
  value: string;
  icon?: IconName;
}) {
  const p = usePalette();
  return (
    <View style={{ flex: 1, gap: 6, minWidth: 0 }}>
      <View style={styles.row}>
        {icon ? <Icon name={icon} color={p.forest} size={16} /> : null}
        <Text
          style={{
            fontSize: 12,
            color: p.subtle,
            fontWeight: '600',
            flexShrink: 1,
          }}
        >
          {label}
        </Text>
      </View>
      <Text style={{ fontSize: 16, color: p.text, fontWeight: '800' }}>
        {value}
      </Text>
    </View>
  );
}

export const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  between: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  card: { borderWidth: 1, borderRadius: 20, padding: 16, gap: 13 },
  heading: {
    fontWeight: '800',
    fontSize: 29,
    letterSpacing: -0.9,
    lineHeight: 34,
  },
  eyebrow: { fontSize: 11, fontWeight: '800', letterSpacing: 1.65 },
  iconCircle: {
    width: 42,
    height: 42,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chip: {
    alignSelf: 'flex-start',
    paddingVertical: 6,
    paddingHorizontal: 9,
    borderRadius: 20,
  },
  button: {
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 9,
    minHeight: 48,
    paddingHorizontal: 13,
    paddingVertical: 12,
    borderWidth: 1,
    borderRadius: 13,
  },
  input: {
    borderWidth: 1,
    minHeight: 49,
    paddingHorizontal: 13,
    borderRadius: 12,
    fontSize: 16,
  },
  notice: { borderRadius: 13, padding: 13, gap: 12 },
  pill: {
    borderWidth: 1,
    borderRadius: 100,
    minHeight: 48,
    paddingHorizontal: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
