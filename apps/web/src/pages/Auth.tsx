import { useEffect, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { forgot, login, resend, reset, signup, verify, verifyResetCode } from '../api/auth';
import { ApiError, errorText } from '../api/client';
import { PasswordInput } from '../components/ui';
import { formatDate } from '../format';

type Mode = 'login' | 'signup' | 'verify' | 'forgot' | 'code' | 'newPassword' | 'done';
const RESEND_SECONDS = 60;
const titles: Record<Mode, string> = {
  login: 'Welcome back',
  signup: 'Create your household',
  verify: 'Verify your code',
  forgot: 'Forgot password',
  code: 'Check your email',
  newPassword: 'Choose a new password',
  done: 'Password updated',
};
const STEPS: Mode[] = ['forgot', 'code', 'newPassword'];

/** One real input drawn as six boxes, so paste, SMS autofill and screen readers work. */
function CodeInput({
  value,
  onChange,
  invalid,
}: {
  value: string;
  onChange: (code: string) => void;
  invalid: boolean;
}) {
  return (
    <div className="field">
      <label htmlFor="code">6-digit email code</label>
      <div className={`code-input ${invalid ? 'invalid' : ''}`}>
        {Array.from({ length: 6 }, (_, i) => (
          <span key={i} aria-hidden="true" className={i === value.length ? 'current' : ''}>
            {value[i] ?? ''}
          </span>
        ))}
        <input
          id="code"
          autoComplete="one-time-code"
          inputMode="numeric"
          pattern="[0-9]{6}"
          maxLength={6}
          value={value}
          aria-invalid={invalid || undefined}
          onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 6))}
          required
        />
      </div>
    </div>
  );
}

function Rules({ password, email }: { password: string; email: string }) {
  const rules: [string, boolean][] = [
    ['At least 10 characters', password.length >= 10],
    ['Not your email address', !!password && password.toLowerCase() !== email.trim().toLowerCase()],
  ];
  return (
    <ul className="rules" aria-label="Password requirements">
      {rules.map(([rule, met]) => (
        <li key={rule} className={met ? 'met' : ''}>
          {rule}
          <span className="sr-only">{met ? ' (met)' : ' (not met)'}</span>
        </li>
      ))}
    </ul>
  );
}

export function Auth({ onReady }: { onReady: () => void }) {
  const [mode, setMode] = useState<Mode>('login');
  const [email, setEmail] = useState(''),
    [password, setPassword] = useState(''),
    [confirm, setConfirm] = useState(''),
    [fullName, setFullName] = useState(''),
    [householdName, setHouseholdName] = useState(''),
    [code, setCode] = useState(''),
    [challenge, setChallenge] = useState(''),
    [error, setError] = useState<{ field?: 'email' | 'password' | 'code'; text: string } | null>(
      null,
    ),
    [busy, setBusy] = useState(false),
    [resendIn, setResendIn] = useState(0);
  useEffect(() => {
    if (resendIn <= 0) return;
    const timer = setTimeout(() => setResendIn(resendIn - 1), 1000);
    return () => clearTimeout(timer);
  }, [resendIn]);
  const invite = new URLSearchParams(location.search).get('token') ?? undefined;

  function go(next: Mode) {
    setMode(next);
    setError(null);
    setCode('');
    if (next === 'login' || next === 'signup' || next === 'newPassword') {
      setPassword('');
      setConfirm('');
    }
  }
  function sent(challengeId: string, next: Mode) {
    setChallenge(challengeId);
    setResendIn(RESEND_SECONDS);
    go(next);
  }
  function fail(e: unknown) {
    const code = e instanceof ApiError ? e.detail.code : '';
    setError({
      field:
        code === 'email_not_found'
          ? 'email'
          : code === 'wrong_password'
            ? 'password'
            : code === 'otp_invalid'
              ? 'code'
              : undefined,
      // Suspension end times arrive as ISO instants.
      text: errorText(e).replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/, (iso) => formatDate(iso)),
    });
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (mode === 'newPassword' && password !== confirm) {
      setError({ field: 'password', text: 'The two passwords do not match.' });
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (mode === 'signup') {
        const result = await signup({
          email,
          password,
          fullName,
          ...(invite ? { inviteToken: invite } : { householdName }),
        });
        if (result.verificationRequired === false) {
          const session = await login({ email, password });
          if (session.status === 'authenticated') {
            onReady();
            return;
          }
        }
        sent(result.challengeId, 'verify');
      } else if (mode === 'login') {
        const result = await login({ email, password });
        if (result.status === 'authenticated') onReady();
        else sent(result.challengeId, 'verify');
      } else if (mode === 'verify') {
        await verify(challenge, code);
        onReady();
      } else if (mode === 'forgot') {
        sent((await forgot(email)).challengeId, 'code');
      } else if (mode === 'code') {
        await verifyResetCode(challenge, code);
        // Keep the verified code: the reset call consumes it.
        setMode('newPassword');
        setPassword('');
        setConfirm('');
      } else {
        await reset(challenge, code, password);
        go('done');
      }
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  const fieldError = (field: 'email' | 'password' | 'code'): ReactNode =>
    error?.field === field ? (
      <small id={`${field}-error`} className="negative" role="alert">
        {error.text}
      </small>
    ) : null;
  const step = STEPS.indexOf(mode);
  return (
    <main className="main auth-main auth-redesign">
      <section className="card auth-card">
        <div className="brand">
          <span className="logo">F</span>
          <div>
            <strong>FamFin</strong>
            <small>Family finance</small>
          </div>
        </div>
        {step >= 0 && (
          <ol className="steps" aria-label="Password reset progress">
            {['Email', 'Code', 'New password'].map((label, i) => (
              <li
                key={label}
                className={i < step ? 'done' : ''}
                aria-current={i === step ? 'step' : undefined}
              >
                {label}
              </li>
            ))}
          </ol>
        )}
        {mode === 'done' && (
          <span className="success-mark" aria-hidden="true">
            ✓
          </span>
        )}
        <h1 id="auth-heading">{titles[mode]}</h1>
        <p className="auth-description">
          {mode === 'signup'
            ? 'A shared space to plan your household’s finances.'
            : mode === 'verify'
              ? `Enter the verification code sent to ${email}.`
              : mode === 'forgot'
                ? 'Enter your email to request a password reset code.'
                : mode === 'code'
                  ? `If ${email} has an account, we sent it a code. It lasts 15 minutes.`
                  : mode === 'newPassword'
                    ? 'You will be signed out everywhere else.'
                    : mode === 'done'
                      ? 'Log in with your new password.'
                      : 'Log in to your household workspace.'}
        </p>
        {invite && (
          <p className="notice">You have an invitation. Sign up or log in to accept it.</p>
        )}
        {mode === 'done' ? (
          <button className="btn block" onClick={() => go('login')}>
            Back to log in
          </button>
        ) : (
          <form
            onSubmit={(e) => void submit(e)}
            className="auth-form"
            aria-labelledby="auth-heading"
            aria-busy={busy}
          >
            {(mode === 'signup' || mode === 'login' || mode === 'forgot') && (
              <div className="field">
                <label htmlFor="email">Email</label>
                <input
                  id="email"
                  type="email"
                  autoComplete="email"
                  placeholder="you@example.com"
                  value={email}
                  aria-invalid={error?.field === 'email' || undefined}
                  aria-describedby={error?.field === 'email' ? 'email-error' : undefined}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                />
                {fieldError('email')}
              </div>
            )}
            {mode === 'signup' && (
              <>
                <div className="field">
                  <label htmlFor="fullName">Full name</label>
                  <input
                    id="fullName"
                    autoComplete="name"
                    placeholder="Your full name"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    required
                  />
                </div>
                {!invite && (
                  <div className="field">
                    <label htmlFor="householdName">Household name</label>
                    <input
                      id="householdName"
                      placeholder="Your household name"
                      value={householdName}
                      onChange={(e) => setHouseholdName(e.target.value)}
                      required
                    />
                  </div>
                )}
              </>
            )}
            {(mode === 'signup' || mode === 'login' || mode === 'newPassword') && (
              <div className="field">
                <div className="field-row">
                  <label htmlFor="password">
                    {mode === 'newPassword' ? 'New password' : 'Password'}
                  </label>
                  {mode === 'login' && (
                    <button type="button" className="text-button" onClick={() => go('forgot')}>
                      Forgot password?
                    </button>
                  )}
                </div>
                <PasswordInput
                  id="password"
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  placeholder={mode === 'login' ? 'Enter your password' : 'At least 10 characters'}
                  minLength={mode === 'login' ? 1 : 10}
                  value={password}
                  aria-invalid={error?.field === 'password' || undefined}
                  aria-describedby={error?.field === 'password' ? 'password-error' : undefined}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                />
                {fieldError('password')}
              </div>
            )}
            {mode === 'newPassword' && (
              <div className="field">
                <label htmlFor="confirm">Confirm new password</label>
                <PasswordInput
                  id="confirm"
                  autoComplete="new-password"
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  required
                />
              </div>
            )}
            {(mode === 'signup' || mode === 'newPassword') && (
              <Rules password={password} email={email} />
            )}
            {(mode === 'verify' || mode === 'code') && (
              <>
                <CodeInput value={code} onChange={setCode} invalid={error?.field === 'code'} />
                {fieldError('code')}
              </>
            )}
            {error && !error.field && (
              <p role="alert" className="notice danger">
                {error.text}
              </p>
            )}
            <button type="submit" className="btn" disabled={busy}>
              {busy
                ? 'Please wait…'
                : {
                    login: 'Log in',
                    signup: 'Create account',
                    verify: 'Verify',
                    forgot: 'Request code',
                    code: 'Check code',
                    newPassword: 'Reset password',
                    done: '',
                  }[mode]}
            </button>
          </form>
        )}
        <div className="auth-links">
          {(mode === 'verify' || mode === 'code') && (
            <button
              className="text-button"
              disabled={resendIn > 0}
              onClick={() =>
                void resend(challenge)
                  .then(() => setResendIn(RESEND_SECONDS))
                  .catch(fail)
              }
            >
              {resendIn > 0 ? `Resend code in ${resendIn}s` : 'Resend code'}
            </button>
          )}
          {mode === 'login' && (
            <>
              <span>New to FamFin?</span>
              <button className="text-button" onClick={() => go('signup')}>
                Sign up
              </button>
            </>
          )}
          {mode !== 'login' && mode !== 'done' && (
            <button className="text-button" onClick={() => go('login')}>
              Back to log in
            </button>
          )}
        </div>
      </section>
    </main>
  );
}
