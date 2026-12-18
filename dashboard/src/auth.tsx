import { useState, type FormEvent } from 'react';
import {
  ArrowRight,
  Eye,
  EyeOff,
  LockKeyhole,
  Mail,
  ShieldCheck,
  Timer,
} from 'lucide-react';
import { request, type Profile, type Session } from './api';
import { Busy } from './ui';

export function Logo() {
  return (
    <div className="branding">
      <span className="brand-icon">
        <Timer size={22} />
      </span>
      <div>
        <strong>Time Tracker</strong>
        <small>ORDERKING</small>
      </div>
    </div>
  );
}
export function SignIn({
  onSignIn,
  notice,
}: {
  onSignIn: (session: Session, profile: Profile) => void;
  notice?: string;
}) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const session = await request<Session>('/auth/login', {
        method: 'POST',
        body: { email: email.trim(), password },
      });
      if (!session.access_token)
        throw new Error('A valid session was not returned.');
      const profile = await request<Profile>('/auth/me', { session });
      if (profile.role !== 'admin' && profile.role !== 'manager')
        throw new Error(
          'This workspace is for managers and admins only. Use the mobile app to clock in.',
        );
      onSignIn(
        {
          access_token: session.access_token,
          refresh_token: session.refresh_token,
          expires_at: session.expires_at,
        },
        profile,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="login">
      <div className="login-art">
        <Logo />
        <div className="login-orbits" aria-hidden="true">
          <i />
          <i />
          <i />
          <i />
        </div>
        <div className="login-story">
          <div className="eyebrow">
            <span className="live-dot" /> WORKFORCE OPERATIONS
          </div>
          <h1>
            Every shift.
            <br />
            In sight.
          </h1>
          <p>
            Manage schedules, review time entries, and see who’s on the clock
            from one workspace.
          </p>
        </div>
        <div className="login-bottom">
          <span>01 / MANAGER WORKSPACE</span>
          <span>CAIRO, EGYPT</span>
        </div>
      </div>
      <div className="login-form-wrap">
        <div className="login-form">
          <div className="mobile-logo">
            <Logo />
          </div>
          <span className="login-lock">
            <LockKeyhole size={20} />
          </span>
          <h2>Sign in to your workspace</h2>
          <p className="subtle">Use your OrderKing manager or admin account.</p>
          <form className="mt-8 grid gap-4" onSubmit={submit}>
            <label className="field">
              Work email
              <span className="auth-input">
                <Mail size={18} />
                <input
                  name="email"
                  type="email"
                  autoComplete="username"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                />
              </span>
            </label>
            <label className="field">
              Password
              <span className="auth-input">
                <LockKeyhole size={18} />
                <input
                  name="password"
                  type={visible ? 'text' : 'password'}
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter your password"
                />
                <button
                  className="icon-btn"
                  type="button"
                  aria-label={visible ? 'Hide password' : 'Show password'}
                  onClick={() => setVisible((x) => !x)}
                >
                  {visible ? <EyeOff size={17} /> : <Eye size={17} />}
                </button>
              </span>
            </label>
            {(error || notice) && (
              <p className="form-error" role="alert">
                {error || notice}
              </p>
            )}
            <button
              className="btn btn-primary login-submit"
              type="submit"
              disabled={busy}
            >
              {busy ? (
                <Busy>Signing in</Busy>
              ) : (
                <>
                  Sign in <ArrowRight size={18} />
                </>
              )}
            </button>
          </form>
          <div className="secure-note">
            <ShieldCheck size={16} /> Access restricted to authorized staff
          </div>
        </div>
      </div>
    </main>
  );
}
