import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

/**
 * Sealed (AES-256-GCM) outbox payloads. Used only where a delivery needs a secret (the OTP code),
 * so the code is never stored in plaintext. Key is derived from OTP_HMAC_SECRET with a distinct
 * HKDF label so the HMAC key and the sealing key are cryptographically separated.
 * Layout: version(1) | iv(12) | tag(16) | ciphertext.
 */
const VERSION = 1;

function key(secret: string): Buffer {
  return Buffer.from(hkdfSync('sha256', secret, 'famfin', 'famfin/outbox-seal/v1', 32));
}

export function seal(secret: string, value: unknown, aad: string): Buffer {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(secret), iv);
  cipher.setAAD(Buffer.from(aad));
  const ct = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
  return Buffer.concat([Buffer.from([VERSION]), iv, cipher.getAuthTag(), ct]);
}

export function unseal<T>(secret: string, blob: Uint8Array, aad: string): T {
  const b = Buffer.from(blob);
  if (b.length < 30 || b[0] !== VERSION) throw new Error('invalid sealed payload');
  const decipher = createDecipheriv('aes-256-gcm', key(secret), b.subarray(1, 13));
  decipher.setAAD(Buffer.from(aad));
  decipher.setAuthTag(b.subarray(13, 29));
  const pt = Buffer.concat([decipher.update(b.subarray(29)), decipher.final()]);
  return JSON.parse(pt.toString('utf8')) as T;
}
