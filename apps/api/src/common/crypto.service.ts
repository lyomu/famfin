import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { Algorithm, hash, verify } from '@node-rs/argon2';
import type { Env } from '@famfin/config';
import { ENV } from '../config/env.token.js';

// Argon2id, OWASP-aligned: 19 MiB, t=2, p=1.
const ARGON = { algorithm: Algorithm.Argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 };

@Injectable()
export class CryptoService {
  private dummyHash?: Promise<string>;
  constructor(@Inject(ENV) private readonly env: Env) {}

  hashPassword(password: string): Promise<string> {
    return hash(password, ARGON);
  }
  async verifyPassword(passwordHash: string, password: string): Promise<boolean> {
    try {
      return await verify(passwordHash, password);
    } catch {
      return false;
    }
  }
  /** Burns equivalent time for unknown accounts so login timing does not reveal existence. */
  async verifyAgainstDummy(password: string): Promise<void> {
    this.dummyHash ??= hash('famfin-dummy-password', ARGON);
    await this.verifyPassword(await this.dummyHash, password);
  }

  randomToken(bytes = 32): string {
    return randomBytes(bytes).toString('base64url');
  }
  /** Uniform six-digit code from the CSPRNG (leading zeros kept). */
  randomOtp(): string {
    return String(randomInt(0, 1_000_000)).padStart(6, '0');
  }
  sha256(value: string): string {
    return createHash('sha256').update(value).digest('hex');
  }
  /** Keyed digest for high-entropy tokens (refresh tokens, device ids, invitation tokens). */
  tokenDigest(label: string, value: string): string {
    return createHmac('sha256', this.env.REFRESH_TOKEN_PEPPER)
      .update(`${label}|${value}`)
      .digest('hex');
  }
  otpDigest(challengeId: string, purpose: string, destination: string, code: string): string {
    return createHmac('sha256', this.env.OTP_HMAC_SECRET)
      .update(`${challengeId}|${purpose}|${destination}|${code}`)
      .digest('hex');
  }
  safeEqual(a: string, b: string): boolean {
    const ab = Buffer.from(a);
    const bb = Buffer.from(b);
    return ab.length === bb.length && timingSafeEqual(ab, bb);
  }
}
