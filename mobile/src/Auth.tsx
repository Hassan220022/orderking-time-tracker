import { useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { api, messageOf, type AuthResult, type Session } from './api';
import { parseSession } from './auth-shared';
import {
  Button,
  Chip,
  Field,
  Heading,
  Icon,
  Notice,
  Small,
  styles,
  usePalette,
} from './ui';

type Mode = 'login' | 'register' | 'forgot' | 'reset';
const labels: Record<
  Mode,
  { title: string; subtitle: string; action: string }
> = {
  login: {
    title: 'Welcome back.',
    subtitle: 'Sign in to manage your shifts and time.',
    action: 'Sign in',
  },
  register: {
    title: 'Create your account.',
    subtitle:
      'Start as an employee. Your manager can schedule your first shift.',
    action: 'Create account',
  },
  forgot: {
    title: 'Reset your password.',
    subtitle: 'Request a one-time code for your work email.',
    action: 'Send recovery code',
  },
  reset: {
    title: 'Set a new password.',
    subtitle: 'Enter the one-time code and choose a new password.',
    action: 'Save new password',
  },
};

export function AuthScreen({
  onLogin,
  sessionNotice,
}: {
  onLogin: (session: Session) => Promise<void>;
  sessionNotice: string | null;
}) {
  const p = usePalette();
  const [mode, setMode] = useState<Mode>('login');
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const running = useRef(false);
  const move = (next: Mode) => {
    setMode(next);
    setPassword('');
    setCode('');
    setError('');
    setSuccess('');
  };
  async function submit() {
    if (running.current) return;
    setError('');
    setSuccess('');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setError('Enter a valid email address.');
      return;
    }
    if (mode === 'login' && !password) {
      setError('Enter your password.');
      return;
    }
    if ((mode === 'reset' || mode === 'register') && password.length < 8) {
      setError('Use at least 8 characters for your password.');
      return;
    }
    if (mode === 'reset' && !/^\d{6,10}$/.test(code.trim())) {
      setError('Enter the code from your recovery email.');
      return;
    }
    if (mode === 'register' && !name.trim()) {
      setError('Enter your full name.');
      return;
    }
    running.current = true;
    setBusy(true);
    try {
      if (mode === 'forgot') {
        await api('/auth/forgot-password', {
          method: 'POST',
          body: { email: email.trim().toLowerCase() },
        });
        move('reset');
        setSuccess(
          'If the account exists, check your email for a recovery code.',
        );
      } else if (mode === 'reset') {
        await api('/auth/reset-password', {
          method: 'POST',
          body: {
            email: email.trim().toLowerCase(),
            code: code.trim(),
            password,
          },
        });
        move('login');
        setSuccess('Password saved. Sign in with your new password.');
      } else {
        const result = await api<AuthResult>(`/auth/${mode}`, {
          method: 'POST',
          body: {
            email: email.trim().toLowerCase(),
            password,
            ...(mode === 'register' ? { name: name.trim() } : {}),
          },
        });
        const session = parseSession(result);
        if (session) {
          await onLogin(session);
        } else if (mode === 'register' && !result?.access_token) {
          move('login');
          setSuccess(
            'If you can register with that email, follow the confirmation instructions if prompted, then sign in.',
          );
        } else
          throw new Error(
            'The server did not return a valid session. Please try again.',
          );
      }
    } catch (err) {
      setError(messageOf(err));
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  return (
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          flexGrow: 1,
          justifyContent: 'center',
          alignItems: 'center',
          padding: 20,
        }}
      >
        <View style={{ width: '100%', maxWidth: 440, gap: 20 }}>
          <View
            style={[
              styles.card,
              {
                backgroundColor: p.moss,
                borderColor: p.moss,
                padding: 21,
                gap: 16,
              },
            ]}
          >
            <View style={styles.between}>
              <View style={[styles.iconCircle, { backgroundColor: p.mint }]}>
                <Icon name="time-outline" color={p.moss} size={25} />
              </View>
              <Text style={[styles.eyebrow, { color: p.mint }]}>ORDERKING</Text>
            </View>
            <View style={{ gap: 3 }}>
              <Text
                style={{
                  color: '#FFFFFF',
                  fontSize: 28,
                  fontWeight: '800',
                  letterSpacing: -0.9,
                }}
              >
                Time Tracker
              </Text>
              <Text style={{ color: '#C1D8C8', fontSize: 14 }}>
                Clock in, take a break, and keep a clear record.
              </Text>
            </View>
          </View>
          <Heading
            headline={labels[mode].title}
            subtitle={labels[mode].subtitle}
          />
          {sessionNotice && !error && !success ? (
            <Notice message={sessionNotice} tone="info" />
          ) : null}
          {error ? <Notice message={error} /> : null}
          {success ? <Notice message={success} tone="info" /> : null}
          {mode === 'register' ? (
            <Field
              label="Full name"
              testID="auth-name"
              autoComplete="name"
              maxLength={100}
              value={name}
              onChangeText={setName}
              editable={!busy}
              placeholder="Your full name"
            />
          ) : null}
          {
            <Field
              label="Email address"
              testID="auth-email"
              autoComplete="email"
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="email-address"
              maxLength={254}
              value={email}
              onChangeText={setEmail}
              editable={!busy}
              placeholder="you@example.com"
            />
          }
          {mode === 'reset' ? (
            <Field
              label="Recovery code"
              testID="auth-reset-code"
              autoComplete="one-time-code"
              keyboardType="number-pad"
              maxLength={10}
              value={code}
              onChangeText={setCode}
              editable={!busy}
              placeholder="Code from your email"
            />
          ) : null}
          {mode !== 'forgot' ? (
            <Field
              label={mode === 'reset' ? 'New password' : 'Password'}
              testID="auth-password"
              secureTextEntry
              autoComplete={
                mode === 'login' ? 'current-password' : 'new-password'
              }
              autoCapitalize="none"
              maxLength={72}
              value={password}
              onChangeText={setPassword}
              editable={!busy}
              placeholder="Enter password"
              onSubmitEditing={() => void submit()}
            />
          ) : null}
          <View style={{ gap: 5 }}>
            <Button
              label={labels[mode].action}
              icon={
                mode === 'forgot' ? 'mail-outline' : 'arrow-forward-outline'
              }
              busy={busy}
              onPress={() => void submit()}
              testID="auth-submit"
            />
            {mode === 'login' ? (
              <>
                <Button
                  label="Forgot password?"
                  variant="ghost"
                  disabled={busy}
                  onPress={() => move('forgot')}
                />
                <Button
                  label="Create an employee account"
                  variant="line"
                  disabled={busy}
                  onPress={() => move('register')}
                />
              </>
            ) : (
              <>
                {mode === 'reset' ? (
                  <Button
                    label="Request another code"
                    variant="line"
                    disabled={busy}
                    onPress={() => move('forgot')}
                  />
                ) : null}
                <Button
                  label="Back to sign in"
                  variant="ghost"
                  disabled={busy}
                  onPress={() => move('login')}
                />
              </>
            )}
          </View>
          <View style={[styles.between, { flexWrap: 'wrap' }]}>
            <Small>
              <Text>Employee workspace</Text>
            </Small>
            <Chip label="Africa / Cairo" />
          </View>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
