// End-to-end smoke test against RUNNING processes: API + worker + PostgreSQL + Redis + Mailpit.
// Signup -> OTP email delivered by the worker through Mailpit -> verify -> authenticated request.
// Usage: API_URL=http://localhost:3000 node scripts/smoke-auth.mjs
const API = process.env.API_URL ?? 'http://localhost:3000';
const MAILPIT = process.env.MAILPIT_URL ?? 'http://127.0.0.1:8025';
const ORIGIN = process.env.SMOKE_ORIGIN ?? 'http://localhost:5173';

const email = `smoke.${Date.now()}@example.test`;
const password = 'smoke test passphrase 123';
const jar = new Map();

async function call(method, path, body, token) {
  const headers = {
    'content-type': 'application/json',
    origin: ORIGIN,
    'x-requested-with': 'famfin',
  };
  if (token) headers.authorization = `Bearer ${token}`;
  if (jar.size)
    headers.cookie = [...jar].map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('; ');
  const res = await fetch(`${API}/api/v1${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  for (const c of res.headers.getSetCookie()) {
    const [pair] = c.split(';');
    const i = pair.indexOf('=');
    jar.set(pair.slice(0, i), decodeURIComponent(pair.slice(i + 1)));
  }
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

async function waitForMail(to, timeoutMs = 20000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const r = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${to}`)}`);
    const { messages } = await r.json();
    if (messages.length) {
      const m = await (await fetch(`${MAILPIT}/api/v1/message/${messages[0].ID}`)).json();
      return m.Text;
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(
    'OTP email did not arrive: is the worker running with EMAIL_PROVIDER=smtp-local?',
  );
}

function assert(cond, msg) {
  if (!cond) {
    console.error(`FAIL: ${msg}`);
    process.exit(1);
  }
  console.log(`ok   ${msg}`);
}

const signup = await call('POST', '/auth/signup', {
  email,
  password,
  fullName: 'Smoke Tester',
  householdName: 'Smoke household',
});
assert(signup.status === 202, 'signup accepted (202)');
const text = await waitForMail(email);
const code = /\b(\d{6})\b/.exec(text)?.[1];
assert(Boolean(code), 'OTP email delivered via worker + Mailpit');
const verify = await call('POST', '/auth/otp/verify', {
  challengeId: signup.body.challengeId,
  code,
});
assert(verify.status === 200 && verify.body.accessToken, 'OTP verified, session issued');
assert(
  jar.has('famfin_rt') && !('refreshToken' in verify.body),
  'refresh token only in HttpOnly cookie',
);
const me = await call('GET', '/users/me', null, verify.body.accessToken);
assert(me.status === 200 && me.body.email === email, 'authenticated /users/me');
const bill = await call('GET', '/billing/status', null, verify.body.accessToken);
assert(bill.body.entitlement.status === 'trialing', 'household is in a 30-day trial');
const refresh = await call('POST', '/auth/refresh');
assert(refresh.status === 200, 'refresh rotation works');
console.log('smoke ok');
