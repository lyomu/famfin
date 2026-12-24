import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { errorText } from '../api/client';
import { PasswordInput } from '../components/ui';
import { adminRequest, setAdminToken } from './client';

export function Brand() {
  return (
    <div className="brand">
      <span className="logo">F</span>
      <div>
        <strong>FamFin</strong>
        <small>Founder console</small>
      </div>
    </div>
  );
}

export function Login({ ready }: { ready: () => void }) {
  const [email, setEmail] = useState(''),
    [password, setPassword] = useState(''),
    [code, setCode] = useState(''),
    [challenge, setChallenge] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [resendAt, setResendAt] = useState(0),
    [resendInfo, setResendInfo] = useState('');
  const [, tick] = useState(0);
  useEffect(() => {
    if (!resendAt) return;
    const timer = setTimeout(() => tick((v) => v + 1), Math.max(0, resendAt - Date.now()));
    return () => clearTimeout(timer);
  }, [resendAt]);
  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      if (!challenge) {
        const result = await adminRequest<{ challengeId: string } | { accessToken: string }>(
          '/auth/login',
          { email, password },
        );
        setPassword('');
        if ('accessToken' in result) {
          setAdminToken(result.accessToken);
          ready();
          return;
        }
        setChallenge(result.challengeId);
        setResendAt(Date.now() + 60000);
      } else {
        const result = await adminRequest<{ accessToken: string }>('/auth/verify', {
          challengeId: challenge,
          code,
        });
        setAdminToken(result.accessToken);
        ready();
      }
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="main auth-main auth-redesign admin-login">
      <section className="card auth-card">
        <Brand />
        <h1>Founder sign-in</h1>
        <p className="auth-description">
          {challenge
            ? `Enter the verification code sent to ${email}.`
            : 'Manage FamFin’s accounts, subscriptions and operations.'}
        </p>
        <form className="auth-form" aria-label="Founder sign-in" onSubmit={(e) => void submit(e)}>
          {!challenge ? (
            <>
              <div className="field">
                <label htmlFor="admin-email">Email</label>
                <input
                  id="admin-email"
                  type="email"
                  autoComplete="username"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="admin-password">Password</label>
                <PasswordInput
                  id="admin-password"
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </div>
            </>
          ) : (
            <div className="field">
              <label htmlFor="admin-code">6-digit email code</label>
              <input
                id="admin-code"
                inputMode="numeric"
                autoComplete="one-time-code"
                required
                pattern="[0-9]{6}"
                maxLength={6}
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
            </div>
          )}
          {error && (
            <p role="alert" className="negative">
              {error}
            </p>
          )}
          {resendInfo && <p role="status">{resendInfo}</p>}
          <button className="btn" disabled={busy}>
            {busy ? 'Please wait…' : challenge ? 'Verify and sign in' : 'Continue'}
          </button>
        </form>
        {challenge && (
          <div className="admin-login-options">
            <button
              className="text-button"
              disabled={busy || Date.now() < resendAt}
              onClick={() => {
                setBusy(true);
                setError('');
                void adminRequest('/auth/resend', { challengeId: challenge })
                  .then(() => {
                    setResendAt(Date.now() + 60000);
                    setResendInfo('A new code was requested. Check your email.');
                  })
                  .catch((e) => setError(errorText(e)))
                  .finally(() => setBusy(false));
              }}
            >
              Resend code
            </button>
            <button
              className="text-button"
              disabled={busy}
              onClick={() => {
                setChallenge('');
                setCode('');
                setError('');
                setResendInfo('');
              }}
            >
              Use another account
            </button>
          </div>
        )}
        <div className="auth-links">
          <Link to="/">Back to FamFin</Link>
          <span>Provisioned founder access only</span>
        </div>
      </section>
    </main>
  );
}
