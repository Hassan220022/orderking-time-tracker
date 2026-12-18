import { useCallback, useEffect, useRef, useState } from 'react';
import { Image, Platform, Switch, Text, View } from 'react-native';
import { businessZone, isSessionError, messageOf, type Profile } from '../api';
import { useLoad } from '../load';
import { supportsReminders, type setRemindersEnabled } from '../reminders';
import {
  Button,
  Card,
  Heading,
  Icon,
  LabelValue,
  Notice,
  Pill,
  ScreenBody,
  SectionTitle,
  Skeleton,
  Small,
  styles,
  usePalette,
} from '../ui';
import type { ScreenProps } from './types';

export function ProfileScreen({
  client,
  onExpired,
  active,
  offline,
  profile,
  onProfile,
  onSignOut,
  theme,
  onTheme,
  reminders,
  onReminders,
  reminderError,
}: ScreenProps & {
  profile: Profile;
  onProfile: (updated: Profile) => void;
  onSignOut: () => void;
  theme: 'system' | 'light' | 'dark';
  onTheme: (t: 'system' | 'light' | 'dark') => void;
  reminders: boolean;
  onReminders: (enabled: boolean) => ReturnType<typeof setRemindersEnabled>;
  reminderError: string;
}) {
  const p = usePalette();
  const [busy, setBusy] = useState(false);
  const [savingReminders, setSavingReminders] = useState(false);
  const [message, setMessage] = useState('');
  const [avatarError, setAvatarError] = useState('');
  const [failedAvatarUrl, setFailedAvatarUrl] = useState<string | null>(null);
  const pickingAvatar = useRef(false);
  const [confirmSignOut, setConfirmSignOut] = useState(false);
  const avatarFailed = failedAvatarUrl === (profile.avatar_url ?? null);
  const load = useCallback(() => client.request<Profile>('/auth/me'), [client]);
  const state = useLoad(load, onExpired, active && !offline);
  useEffect(() => {
    if (state.data) onProfile(state.data);
  }, [state.data, onProfile]);
  useEffect(() => {
    if (!active) setConfirmSignOut(false);
  }, [active]);
  async function pickAvatar() {
    if (busy || offline || pickingAvatar.current) return;
    pickingAvatar.current = true;
    setAvatarError('');
    setMessage('');
    try {
      // The web picker must be called directly in the button's click event. It is not part of the demo.
      const picker = await import('expo-image-picker');
      const result = await picker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.9,
      });
      if (result.canceled || !result.assets[0]) return;
      setBusy(true);
      const { ImageManipulator, SaveFormat } = await import(
        'expo-image-manipulator'
      );
      const context = ImageManipulator.manipulate(result.assets[0].uri);
      const img = await context.resize({ width: 384 }).renderAsync();
      const saved = await img.saveAsync({
        compress: 0.85,
        format: SaveFormat.JPEG,
        base64: true,
      });
      if (!saved.base64) throw new Error('Could not prepare this image.');
      const updated = await client.request<Profile>('/auth/avatar', {
        method: 'PATCH',
        body: { content_type: 'image/jpeg', data_base64: saved.base64 },
      });
      onProfile(updated);
      setMessage('Profile photo updated.');
    } catch (err) {
      if (isSessionError(err)) onExpired();
      else setAvatarError(messageOf(err));
    } finally {
      pickingAvatar.current = false;
      setBusy(false);
    }
  }
  async function toggleReminders(enabled: boolean) {
    if (savingReminders) return;
    setSavingReminders(true);
    try {
      await onReminders(enabled);
    } finally {
      setSavingReminders(false);
    }
  }
  return (
    <ScreenBody
      refresh={() => void state.refresh()}
      refreshing={state.refreshing}
    >
      <Heading
        headline="Your profile"
        eyebrow="ACCOUNT SETTINGS"
        subtitle="Manage your preferences and work profile."
      />
      {state.error ? (
        <Notice message={state.error} onRetry={() => void state.refresh()} />
      ) : null}
      {avatarError ? <Notice message={avatarError} /> : null}
      {message ? <Notice message={message} tone="info" /> : null}
      {state.initial ? (
        <Skeleton label="Loading profile" count={1} />
      ) : (
        <Card>
          <View style={[styles.row, { gap: 12 }]}>
            {profile.avatar_url && !avatarFailed ? (
              <Image
                accessibilityLabel="Profile photo"
                source={{ uri: profile.avatar_url }}
                onError={() => setFailedAvatarUrl(profile.avatar_url ?? null)}
                style={{
                  width: 52,
                  height: 52,
                  borderRadius: 16,
                  backgroundColor: p.soft,
                }}
              />
            ) : (
              <View
                style={[
                  styles.iconCircle,
                  { width: 52, height: 52, backgroundColor: p.soft },
                ]}
              >
                <Icon name="person-outline" color={p.forest} size={23} />
              </View>
            )}
            <View style={{ flex: 1, gap: 3 }}>
              <Text style={{ color: p.text, fontSize: 18, fontWeight: '800' }}>
                {profile.name}
              </Text>
              <Small>
                {profile.role.charAt(0).toUpperCase() + profile.role.slice(1)}
              </Small>
            </View>
          </View>
          <LabelValue
            label="Weekly target"
            value={`${profile.weekly_target_hours} hours`}
            icon="speedometer-outline"
          />
          {Platform.OS !== 'web' ? (
            <Button
              label="Change profile photo"
              icon="image-outline"
              variant="line"
              busy={busy}
              disabled={offline}
              onPress={() => void pickAvatar()}
            />
          ) : null}
        </Card>
      )}
      <Card>
        <SectionTitle>
          <Text>Appearance</Text>
        </SectionTitle>
        <View style={styles.row}>
          {(['system', 'light', 'dark'] as const).map((value) => (
            <Pill
              key={value}
              label={value.charAt(0).toUpperCase() + value.slice(1)}
              active={theme === value}
              onPress={() => onTheme(value)}
            />
          ))}
        </View>
      </Card>
      {supportsReminders ? (
        <Card>
          <SectionTitle>
            <Text>Shift and break reminders</Text>
          </SectionTitle>
          <View style={styles.between}>
            <View style={{ flex: 1 }}>
              <Small>
                <Text>
                  Get a reminder 15 minutes before an upcoming shift or when
                  your next break is due.
                </Text>
              </Small>
            </View>
            <Switch
              accessibilityLabel="Shift and break reminders"
              disabled={savingReminders}
              onValueChange={(value) => void toggleReminders(value)}
              value={reminders}
            />
          </View>
          {reminderError ? (
            <Notice message={reminderError} tone="warn" />
          ) : null}
        </Card>
      ) : null}
      <Card>
        <SectionTitle>
          <Text>Work time zone</Text>
        </SectionTitle>
        <Small>
          <Text>
            Shifts and history use {businessZone.replaceAll('_', ' ')}.
          </Text>
        </Small>
      </Card>
      {confirmSignOut ? (
        <Card>
          <Small>
            <Text>
              Sign out on this device? This won’t change a running shift.
            </Text>
          </Small>
          <Button
            label="Confirm sign out"
            variant="danger"
            onPress={onSignOut}
            testID="confirm-sign-out"
          />
          <Button
            label="Stay signed in"
            variant="line"
            onPress={() => setConfirmSignOut(false)}
          />
        </Card>
      ) : (
        <Button
          label="Sign out"
          variant="danger"
          icon="log-out-outline"
          onPress={() => setConfirmSignOut(true)}
          testID="auth-sign-out"
        />
      )}
    </ScreenBody>
  );
}
