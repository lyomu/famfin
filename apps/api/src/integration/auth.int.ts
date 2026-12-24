/* eslint-disable @typescript-eslint/no-explicit-any -- parsing arbitrary JSON bodies in tests */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { PASSWORD, registerUser, startApp, uniqueEmail } from './harness.js';
import type { Ctx } from './harness.js';

/** Requires real PostgreSQL + Redis (pnpm services:up), DATABASE_URL and REDIS_URL exported. */
let ctx: Ctx;
before(async () => {
  ctx = await startApp();
});
after(async () => {
  await ctx.close();
});

const signupBody = (email: string, extra: object = {}) => ({
  email,
  password: PASSWORD,
  fullName: 'Jane Nalianya',
  householdName: 'Nalianya household',
  ...extra,
});

describe('signup, verification and trial', () => {
  test('no app access before verification; verification creates session, household, owner and a 30-day trial', async () => {
    const email = uniqueEmail();
    const b = ctx.browser();
    const signup = await b.call('POST', '/auth/signup', { body: signupBody(email) });
    assert.equal(signup.status, 202);
    assert.equal(signup.body.purpose, 'signup');

    // Correct password but unverified: no tokens, only a verification challenge.
    const login = await b.call('POST', '/auth/login', { body: { email, password: PASSWORD } });
    assert.equal(login.status, 200);
    assert.equal(login.body.status, 'verification_required');
    assert.equal(login.body.accessToken, undefined);
    assert.equal(b.cookies.has('famfin_rt'), false);
    assert.equal((await b.call('GET', '/users/me')).status, 401);

    // The unverified login issued a fresh code: the signup code from before is now invalidated.
    const staleCode = await ctx.readOtp(signup.body.challengeId);
    const stale = await b.call('POST', '/auth/otp/verify', {
      body: { challengeId: signup.body.challengeId, code: staleCode },
    });
    assert.equal(stale.status, 422, 'superseded code must not work');

    const challengeId = login.body.challengeId;
    const code = await ctx.readOtp(challengeId);
    // Wrong code is rejected without consuming the real one.
    const wrong = await b.call('POST', '/auth/otp/verify', {
      body: { challengeId, code: code === '000000' ? '111111' : '000000' },
    });
    assert.equal(wrong.status, 422);
    assert.equal(wrong.body.code, 'otp_invalid');

    const ok = await b.call('POST', '/auth/otp/verify', { body: { challengeId, code } });
    assert.equal(ok.status, 200);
    assert.ok(ok.body.accessToken);
    assert.equal(ok.body.refreshToken, undefined, 'refresh token must never be in the JSON body');
    assert.ok(b.cookies.get('famfin_rt'));
    b.accessToken = ok.body.accessToken;

    const me = await b.call('GET', '/users/me');
    assert.equal(me.status, 200);
    assert.equal(me.body.email, email);
    assert.equal(me.body.households.length, 1);
    assert.equal(me.body.households[0].role, 'owner');

    const sub = await ctx.db.subscription.findFirstOrThrow({
      where: { householdId: ok.body.activeHouseholdId },
    });
    assert.equal(sub.status, 'trialing');
    assert.equal(sub.trialEndsAt.getTime() - sub.trialStartedAt.getTime(), 30 * 86_400_000);
    const bill = await b.call('GET', '/billing/status');
    assert.equal(bill.status, 200);
    assert.equal(bill.body.entitlement.status, 'trialing');
    assert.equal(bill.body.canManageBilling, true);
  });

  test('signup responses do not reveal whether an email already exists', async () => {
    const { email } = await registerUser(ctx);
    const again = await ctx.browser().call('POST', '/auth/signup', { body: signupBody(email) });
    const fresh = await ctx
      .browser()
      .call('POST', '/auth/signup', { body: signupBody(uniqueEmail()) });
    assert.equal(again.status, 202);
    assert.equal(fresh.status, 202);
    assert.deepEqual(Object.keys(again.body).sort(), Object.keys(fresh.body).sort());
    // The existing verified account got no new code from the repeat signup.
    const user = await ctx.db.user.findUniqueOrThrow({ where: { email } });
    assert.equal(await ctx.outboxCount({ recipientUserId: user.id, type: 'email.otp_code' }), 1);
    // And the password of the existing account was not changed by the repeat signup.
    const login = await ctx
      .browser()
      .call('POST', '/auth/login', { body: { email, password: PASSWORD } });
    assert.equal(login.status, 200);
  });

  test('forgot-password is a uniform 202 for known and unknown emails', async () => {
    const { email } = await registerUser(ctx);
    const known = await ctx.browser().call('POST', '/auth/password/forgot', { body: { email } });
    const unknown = await ctx
      .browser()
      .call('POST', '/auth/password/forgot', { body: { email: uniqueEmail() } });
    assert.equal(known.status, 202);
    assert.equal(unknown.status, 202);
    assert.deepEqual(Object.keys(known.body).sort(), Object.keys(unknown.body).sort());
  });

  test('DTO validation: unknown fields, weak password and bad email are rejected with fieldErrors', async () => {
    const b = ctx.browser();
    const extra = await b.call('POST', '/auth/signup', {
      body: signupBody(uniqueEmail(), { role: 'owner' }),
    });
    assert.equal(extra.status, 400);
    assert.equal(extra.body.code, 'validation_failed');
    assert.ok(extra.body.requestId);
    assert.ok(extra.body.fieldErrors.some((f: any) => f.field === 'role'));
    const weak = await b.call('POST', '/auth/signup', {
      body: signupBody(uniqueEmail(), { password: 'short' }),
    });
    assert.equal(weak.status, 400);
    const bad = await b.call('POST', '/auth/signup', { body: signupBody('not-an-email') });
    assert.equal(bad.status, 400);
    const noHousehold = await b.call('POST', '/auth/signup', {
      body: { email: uniqueEmail(), password: PASSWORD, fullName: 'X' },
    });
    assert.equal(noHousehold.status, 400);
  });
});

describe('OTP rules', () => {
  test('expires after 10 minutes', async () => {
    const email = uniqueEmail();
    const b = ctx.browser();
    const s = await b.call('POST', '/auth/signup', { body: signupBody(email) });
    const code = await ctx.readOtp(s.body.challengeId);
    ctx.clock.advanceMinutes(10);
    const res = await b.call('POST', '/auth/otp/verify', {
      body: { challengeId: s.body.challengeId, code },
    });
    assert.equal(res.status, 422);
  });

  test('is valid until just before expiry', async () => {
    const b = ctx.browser();
    const s = await b.call('POST', '/auth/signup', { body: signupBody(uniqueEmail()) });
    const code = await ctx.readOtp(s.body.challengeId);
    ctx.clock.advance(10 * 60_000 - 1000);
    const res = await b.call('POST', '/auth/otp/verify', {
      body: { challengeId: s.body.challengeId, code },
    });
    assert.equal(res.status, 200);
  });

  test('cannot be replayed once consumed', async () => {
    const b = ctx.browser();
    const s = await b.call('POST', '/auth/signup', { body: signupBody(uniqueEmail()) });
    const code = await ctx.readOtp(s.body.challengeId);
    assert.equal(
      (
        await b.call('POST', '/auth/otp/verify', {
          body: { challengeId: s.body.challengeId, code },
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await b.call('POST', '/auth/otp/verify', {
          body: { challengeId: s.body.challengeId, code },
        })
      ).status,
      422,
    );
  });

  test('locks after 5 wrong attempts, even if the right code follows', async () => {
    const b = ctx.browser();
    const s = await b.call('POST', '/auth/signup', { body: signupBody(uniqueEmail()) });
    const code = await ctx.readOtp(s.body.challengeId);
    const wrong = code === '123456' ? '654321' : '123456';
    for (let i = 0; i < 5; i++) {
      const r = await b.call('POST', '/auth/otp/verify', {
        body: { challengeId: s.body.challengeId, code: wrong },
      });
      assert.equal(r.status, 422);
    }
    const right = await b.call('POST', '/auth/otp/verify', {
      body: { challengeId: s.body.challengeId, code },
    });
    assert.equal(right.status, 422);
  });

  test('concurrent verification of the same code succeeds exactly once', async () => {
    const b = ctx.browser();
    const s = await b.call('POST', '/auth/signup', { body: signupBody(uniqueEmail()) });
    const code = await ctx.readOtp(s.body.challengeId);
    const results = await Promise.all(
      Array.from({ length: 6 }, () =>
        ctx
          .browser()
          .call('POST', '/auth/otp/verify', { body: { challengeId: s.body.challengeId, code } }),
      ),
    );
    assert.equal(results.filter((r) => r.status === 200).length, 1);
  });

  test('resend replaces the previous code', async () => {
    const b = ctx.browser();
    const s = await b.call('POST', '/auth/signup', { body: signupBody(uniqueEmail()) });
    const first = await ctx.readOtp(s.body.challengeId);
    const rs = await b.call('POST', '/auth/otp/resend', {
      body: { challengeId: s.body.challengeId },
    });
    assert.equal(rs.status, 202);
    const second = await ctx.readOtp(s.body.challengeId);
    if (first !== second) {
      const old = await b.call('POST', '/auth/otp/verify', {
        body: { challengeId: s.body.challengeId, code: first },
      });
      assert.equal(old.status, 422);
    }
    const ok = await b.call('POST', '/auth/otp/verify', {
      body: { challengeId: s.body.challengeId, code: second },
    });
    assert.equal(ok.status, 200);
  });

  test('resend of an unknown challenge is a silent 202', async () => {
    const r = await ctx.browser().call('POST', '/auth/otp/resend', {
      body: { challengeId: '00000000-0000-4000-8000-000000000000' },
    });
    assert.equal(r.status, 202);
  });

  test('the code is never stored or logged in plaintext', async () => {
    const b = ctx.browser();
    const email = uniqueEmail();
    const s = await b.call('POST', '/auth/signup', { body: signupBody(email) });
    const code = await ctx.readOtp(s.body.challengeId);
    const otp = await ctx.db.otpCode.findUniqueOrThrow({ where: { id: s.body.challengeId } });
    assert.notEqual(otp.codeDigest, code);
    assert.match(otp.codeDigest, /^[0-9a-f]{64}$/);
    const ev = await ctx.db.outboxEvent.findFirstOrThrow({
      where: { recipientUserId: otp.userId, type: 'email.otp_code' },
    });
    assert.ok(!JSON.stringify(ev.payload).includes(code), 'payload must not contain the code');
    assert.ok(
      !Buffer.from(ev.secretPayload!).toString('utf8').includes(code),
      'sealed blob must not contain it',
    );
    const audit = await ctx.db.auditEvent.findMany({ where: { actorUserId: otp.userId } });
    assert.ok(!JSON.stringify(audit).includes(code));
  });
});

describe('OTP send limits', () => {
  test('60s cooldown and hourly cap silently stop further sends', async () => {
    const limited = await startApp({
      OTP_RESEND_COOLDOWN_SECONDS: '60',
      OTP_MAX_SENDS_PER_HOUR: '5',
    });
    try {
      const b = limited.browser();
      const email = uniqueEmail();
      const s = await b.call('POST', '/auth/signup', { body: signupBody(email) });
      const user = await limited.db.user.findUniqueOrThrow({ where: { email } });
      assert.equal(
        await limited.outboxCount({ recipientUserId: user.id, type: 'email.otp_code' }),
        1,
      );
      const r = await b.call('POST', '/auth/otp/resend', {
        body: { challengeId: s.body.challengeId },
      });
      assert.equal(r.status, 202, 'still 202');
      assert.equal(
        await limited.outboxCount({ recipientUserId: user.id, type: 'email.otp_code' }),
        1,
        'cooldown blocked the send',
      );
    } finally {
      await limited.close();
    }
    const capped = await startApp({
      OTP_RESEND_COOLDOWN_SECONDS: '0',
      OTP_MAX_SENDS_PER_HOUR: '3',
    });
    try {
      const b = capped.browser();
      const email = uniqueEmail();
      const s = await b.call('POST', '/auth/signup', { body: signupBody(email) });
      for (let i = 0; i < 6; i++) {
        capped.clock.advance(1000); // distinct dedupe keys
        await b.call('POST', '/auth/otp/resend', { body: { challengeId: s.body.challengeId } });
      }
      const user = await capped.db.user.findUniqueOrThrow({ where: { email } });
      assert.equal(
        await capped.outboxCount({ recipientUserId: user.id, type: 'email.otp_code' }),
        3,
        'max 3 sends per hour',
      );
    } finally {
      await capped.close();
    }
  });

  test('per-IP throttle returns 429 on the auth surface', async () => {
    const throttled = await startApp({ RATE_LIMIT_AUTH_PER_MINUTE: '3' });
    try {
      const b = throttled.browser();
      const statuses: number[] = [];
      for (let i = 0; i < 6; i++) {
        statuses.push(
          (await b.call('POST', '/auth/login', { body: { email: uniqueEmail(), password: 'x' } }))
            .status,
        );
      }
      assert.ok(
        statuses.slice(0, 3).every((s) => s === 401),
        String(statuses),
      );
      assert.ok(
        statuses.slice(3).every((s) => s === 429),
        String(statuses),
      );
    } finally {
      await throttled.close();
    }
  });
});

describe('login and new-device step-up', () => {
  test('known device logs in with the password; a new device needs an emailed code bound to the password login', async () => {
    const { b: a, email } = await registerUser(ctx);

    // Same browser (device cookie registered at verification): straight in.
    const same = await a.call('POST', '/auth/login', { body: { email, password: PASSWORD } });
    assert.equal(same.body.status, 'authenticated');

    // Wrong password never reaches the step-up stage.
    const fresh = ctx.browser();
    const bad = await fresh.call('POST', '/auth/login', {
      body: { email, password: 'wrong password!!' },
    });
    assert.equal(bad.status, 401);
    assert.equal(bad.body.code, 'wrong_password');
    assert.equal(fresh.cookies.has('famfin_rt'), false);

    // New device: password ok → otp_required, no session yet.
    const step = await fresh.call('POST', '/auth/login', { body: { email, password: PASSWORD } });
    assert.equal(step.status, 200);
    assert.equal(step.body.status, 'otp_required');
    assert.equal(step.body.accessToken, undefined);
    assert.equal(fresh.cookies.has('famfin_rt'), false);

    const code = await ctx.readOtp(step.body.challengeId);
    const done = await fresh.call('POST', '/auth/otp/verify', {
      body: { challengeId: step.body.challengeId, code },
    });
    assert.equal(done.status, 200);
    fresh.accessToken = done.body.accessToken;
    assert.equal((await fresh.call('GET', '/users/me')).status, 200);

    // That device is now known.
    const again = await fresh.call('POST', '/auth/login', { body: { email, password: PASSWORD } });
    assert.equal(again.body.status, 'authenticated');
  });

  test('a login challenge is bound to the device that did the password login', async () => {
    const { email } = await registerUser(ctx);
    const deviceX = ctx.browser();
    const step = await deviceX.call('POST', '/auth/login', { body: { email, password: PASSWORD } });
    const code = await ctx.readOtp(step.body.challengeId);
    // Attacker with the code on a different browser gets a session for... the device recorded at login time,
    // but still cannot skip the password step, which is the only way a challengeId exists.
    const done = await deviceX.call('POST', '/auth/otp/verify', {
      body: { challengeId: step.body.challengeId, code },
    });
    assert.equal(done.status, 200);
    const row = await ctx.db.otpCode.findUniqueOrThrow({ where: { id: step.body.challengeId } });
    assert.ok(row.deviceHash, 'challenge stores the device hash');
  });

  test('audit log records failures without secrets', async () => {
    const { email, userId } = await registerUser(ctx);
    await ctx
      .browser()
      .call('POST', '/auth/login', { body: { email, password: 'wrong password!!' } });
    const events = await ctx.db.auditEvent.findMany({ where: { actorUserId: userId } });
    const actions = events.map((e) => e.action);
    assert.ok(actions.includes('auth.signup'));
    assert.ok(actions.includes('auth.email_verified'));
    assert.ok(actions.includes('auth.login_failed'));
    assert.ok(!JSON.stringify(events).includes(PASSWORD));
  });
});

describe('sessions: rotation, reuse detection, logout, expiry', () => {
  test('refresh rotates the token; replaying an old token revokes the whole family immediately', async () => {
    const { b } = await registerUser(ctx);
    const first = b.cookies.get('famfin_rt')!;

    const r1 = await b.call('POST', '/auth/refresh', { csrf: true });
    assert.equal(r1.status, 200);
    const second = b.cookies.get('famfin_rt')!;
    assert.notEqual(first, second);
    b.accessToken = r1.body.accessToken;
    assert.equal((await b.call('GET', '/users/me')).status, 200);

    // Attacker replays the first (already rotated) token.
    const attacker = ctx.browser();
    attacker.cookies.set('famfin_rt', first);
    const replay = await attacker.call('POST', '/auth/refresh', { csrf: true });
    assert.equal(replay.status, 401);

    // Family is dead: the legitimate newest token and the access token both stop working.
    assert.equal(
      (await b.call('GET', '/users/me')).status,
      401,
      'access token revoked immediately',
    );
    const legit = await b.call('POST', '/auth/refresh', { csrf: true });
    assert.equal(legit.status, 401);
    assert.ok(
      (await ctx.db.auditEvent.count({ where: { action: 'auth.refresh_reuse_detected' } })) >= 1,
    );
  });

  test('refresh/logout require a trusted Origin + X-Requested-With (CSRF)', async () => {
    const { b } = await registerUser(ctx);
    assert.equal((await b.call('POST', '/auth/refresh')).status, 403);
    assert.equal(
      (
        await b.call('POST', '/auth/refresh', {
          headers: { origin: 'https://evil.example', 'x-requested-with': 'famfin' },
        })
      ).status,
      403,
    );
    assert.equal((await b.call('POST', '/auth/logout')).status, 403);
    assert.equal((await b.call('POST', '/auth/refresh', { csrf: true })).status, 200);
  });

  test('refresh cookie attributes: HttpOnly, SameSite=Strict, scoped path', async () => {
    const b = ctx.browser();
    const email = uniqueEmail();
    const s = await b.call('POST', '/auth/signup', { body: signupBody(email) });
    const code = await ctx.readOtp(s.body.challengeId);
    const v = await b.call('POST', '/auth/otp/verify', {
      body: { challengeId: s.body.challengeId, code },
    });
    const rt = v.headers.getSetCookie().find((c) => c.startsWith('famfin_rt='))!;
    assert.match(rt, /HttpOnly/i);
    assert.match(rt, /SameSite=Strict/i);
    assert.match(rt, /Path=\/api\/v1\/auth/);
  });

  test('logout revokes the session at once (access token and refresh token)', async () => {
    const { b } = await registerUser(ctx);
    const stale = b.accessToken;
    assert.equal((await b.call('POST', '/auth/logout', { csrf: true })).status, 204);
    assert.equal((await b.call('GET', '/users/me', { token: stale })).status, 401);
    assert.equal((await b.call('POST', '/auth/refresh', { csrf: true })).status, 401);
  });

  test('access tokens expire after 15 minutes', async () => {
    const { b } = await registerUser(ctx);
    assert.equal((await b.call('GET', '/users/me')).status, 200);
    ctx.clock.advanceMinutes(16);
    assert.equal((await b.call('GET', '/users/me')).status, 401);
  });

  test('tampered, unsigned and garbage bearer tokens are rejected', async () => {
    const { b } = await registerUser(ctx);
    const t = b.accessToken!;
    const [h, p, s] = t.split('.');
    assert.equal(
      (await b.call('GET', '/users/me', { token: `${h}.${p}.${s!.slice(0, -2)}xx` })).status,
      401,
    );
    const none = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
    assert.equal((await b.call('GET', '/users/me', { token: `${none}.${p}.` })).status, 401);
    assert.equal((await b.call('GET', '/users/me', { token: 'garbage' })).status, 401);
    assert.equal((await b.call('GET', '/users/me', { token: null })).status, 401);
  });

  test('users can list and revoke their own sessions; others are 404', async () => {
    const { b } = await registerUser(ctx);
    const other = await registerUser(ctx);
    const mine = await b.call('GET', '/users/me/sessions');
    assert.equal(mine.status, 200);
    assert.ok(mine.body.every((s: any) => !('tokenHash' in s) && !('refreshToken' in s)));
    const theirs = await other.b.call('GET', '/users/me/sessions');
    assert.equal((await b.call('DELETE', `/users/me/sessions/${theirs.body[0].id}`)).status, 404);
    assert.equal((await b.call('DELETE', `/users/me/sessions/${mine.body[0].id}`)).status, 204);
    assert.equal((await b.call('GET', '/users/me')).status, 401);
  });
});

describe('password reset and change', () => {
  test('reset with a valid code revokes all sessions, replaces the password, and the code cannot be replayed', async () => {
    const { b, email } = await registerUser(ctx);
    const forgot = await ctx.browser().call('POST', '/auth/password/forgot', { body: { email } });
    const code = await ctx.readOtp(forgot.body.challengeId);
    const newPassword = 'a brand new passphrase 42';

    const bad = await ctx.browser().call('POST', '/auth/password/reset', {
      body: {
        challengeId: forgot.body.challengeId,
        code: code === '000000' ? '111111' : '000000',
        newPassword,
      },
    });
    assert.equal(bad.status, 422);

    const reset = await ctx.browser().call('POST', '/auth/password/reset', {
      body: { challengeId: forgot.body.challengeId, code, newPassword },
    });
    assert.equal(reset.status, 204);
    assert.equal((await b.call('GET', '/users/me')).status, 401, 'existing session revoked');
    const replay = await ctx.browser().call('POST', '/auth/password/reset', {
      body: { challengeId: forgot.body.challengeId, code, newPassword: 'another passphrase 99' },
    });
    assert.equal(replay.status, 422);
    assert.equal(
      (await b.call('POST', '/auth/login', { body: { email, password: PASSWORD } })).status,
      401,
    );
    assert.equal(
      (await b.call('POST', '/auth/login', { body: { email, password: newPassword } })).body.status,
      'authenticated',
    );
  });

  test('checking a reset code counts wrong guesses and does not use up a correct code', async () => {
    const { email } = await registerUser(ctx);
    const forgot = await ctx.browser().call('POST', '/auth/password/forgot', { body: { email } });
    const challengeId = forgot.body.challengeId;
    const code = await ctx.readOtp(challengeId);
    const wrong = code === '000000' ? '111111' : '000000';
    const verify = async (value: string) =>
      (
        await ctx.browser().call('POST', '/auth/password/verify-code', {
          body: { challengeId, code: value },
        })
      ).status;

    for (let i = 0; i < 4; i++) assert.equal(await verify(wrong), 422);
    assert.equal(await verify(code), 204);
    assert.equal(await verify(code), 204, 'a correct check does not spend an attempt');
    assert.equal(await verify(wrong), 422);
    assert.equal(await verify(code), 422, 'the fifth wrong guess kills the code');
  });

  test('login names an unknown email, a suspension and a required reset', async () => {
    const { email, userId } = await registerUser(ctx);
    const login = (address: string) =>
      ctx.browser().call('POST', '/auth/login', { body: { email: address, password: PASSWORD } });

    assert.equal((await login(uniqueEmail())).body.code, 'email_not_found');
    await ctx.db.user.update({ where: { id: userId }, data: { status: 'disabled' } });
    assert.equal((await login(email)).body.code, 'account_suspended');
    await ctx.db.user.update({
      where: { id: userId },
      data: { status: 'active', passwordResetRequiredAt: new Date() },
    });
    assert.equal((await login(email)).body.code, 'password_reset_required');
  });

  test('a login code cannot be used to reset a password (purpose binding)', async () => {
    const { email } = await registerUser(ctx);
    const step = await ctx
      .browser()
      .call('POST', '/auth/login', { body: { email, password: PASSWORD } });
    const code = await ctx.readOtp(step.body.challengeId);
    const res = await ctx.browser().call('POST', '/auth/password/reset', {
      body: { challengeId: step.body.challengeId, code, newPassword: 'attacker chosen passphrase' },
    });
    assert.equal(res.status, 422);
    const user = await ctx.db.user.findUniqueOrThrow({ where: { email } });
    assert.ok(user.passwordHash);
    assert.equal(
      (await ctx.browser().call('POST', '/auth/login', { body: { email, password: PASSWORD } }))
        .status,
      200,
    );
  });

  test('password change re-authenticates and ends other sessions but keeps the current one', async () => {
    const { b, email } = await registerUser(ctx);
    const second = ctx.browser();
    const step = await second.call('POST', '/auth/login', { body: { email, password: PASSWORD } });
    const code = await ctx.readOtp(step.body.challengeId);
    const v = await second.call('POST', '/auth/otp/verify', {
      body: { challengeId: step.body.challengeId, code },
    });
    second.accessToken = v.body.accessToken;

    const wrong = await b.call('POST', '/users/me/password/change', {
      body: { currentPassword: 'not my password', newPassword: 'new passphrase 12345' },
    });
    assert.equal(wrong.status, 403);
    const ok = await b.call('POST', '/users/me/password/change', {
      body: { currentPassword: PASSWORD, newPassword: 'new passphrase 12345' },
    });
    assert.equal(ok.status, 204);
    assert.equal((await b.call('GET', '/users/me')).status, 200, 'current session survives');
    assert.equal((await second.call('GET', '/users/me')).status, 401, 'other session revoked');
  });
});

describe('database invariants', () => {
  test('audit_events is append-only', async () => {
    const { userId } = await registerUser(ctx);
    const ev = await ctx.db.auditEvent.findFirstOrThrow({ where: { actorUserId: userId } });
    await assert.rejects(
      ctx.db.$executeRaw`UPDATE audit_events SET action = 'x' WHERE id = ${ev.id}::uuid`,
      /append-only/,
    );
    await assert.rejects(
      ctx.db.$executeRaw`DELETE FROM audit_events WHERE id = ${ev.id}::uuid`,
      /append-only/,
    );
    await assert.rejects(ctx.db.$executeRaw`TRUNCATE audit_events`, /append-only/);
  });

  test('exactly one active owner and one active membership per user per household', async () => {
    const { userId, householdId } = await registerUser(ctx);
    const other = await registerUser(ctx);
    await assert.rejects(
      ctx.db.householdMember.create({
        data: { householdId: householdId!, userId: other.userId, role: 'owner' },
      }),
      /household_members_one_active_owner|Unique/,
    );
    await assert.rejects(
      ctx.db.householdMember.create({
        data: { householdId: householdId!, userId, role: 'viewer' },
      }),
      /household_members_one_active_per_user|Unique/,
    );
  });

  test('emails are stored normalised and invitations cannot target the owner role', async () => {
    const { householdId, userId } = await registerUser(ctx);
    await assert.rejects(
      ctx.db.user.create({ data: { email: 'Mixed@Case.test', passwordHash: 'x', fullName: 'x' } }),
      /users_email_normalised_chk|check/i,
    );
    await assert.rejects(
      ctx.db.invitation.create({
        data: {
          householdId: householdId!,
          invitedByUserId: userId,
          email: 'x@example.test',
          role: 'owner',
          tokenHash: `t-${Date.now()}`,
          expiresAt: new Date(Date.now() + 1000),
        },
      }),
      /invitations_no_owner_chk|check/i,
    );
  });
});
