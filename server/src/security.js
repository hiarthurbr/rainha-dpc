import { createHash, randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCallback);
const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEY_LENGTH = 64;
const SCRYPT_MAXMEM = 64 * 1024 * 1024;

export const MIN_ADMIN_PASSWORD_LENGTH = 12;

export function randomToken(bytes = 32) {
  return randomBytes(bytes).toString('base64url');
}

export function sha256Hex(value) {
  return createHash('sha256').update(value).digest('hex');
}

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await scrypt(password, salt, SCRYPT_KEY_LENGTH, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
    maxmem: SCRYPT_MAXMEM
  });
  return ['scrypt', SCRYPT_N, SCRYPT_R, SCRYPT_P, salt.toString('base64'), key.toString('base64')].join('$');
}

export async function verifyPassword(password, stored) {
  const parts = String(stored).split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, n, r, p, saltB64, keyB64] = parts;
  const expected = Buffer.from(keyB64, 'base64');
  const actual = await scrypt(password, Buffer.from(saltB64, 'base64'), expected.length, {
    N: Number(n),
    r: Number(r),
    p: Number(p),
    maxmem: SCRYPT_MAXMEM
  });
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

/** Sliding-window failure counter used for admin logins. In-memory: a restart clears it. */
export class FailureLimiter {
  constructor({ maxFailures = 5, windowMs = 15 * 60 * 1000, now = () => Date.now() } = {}) {
    this.maxFailures = maxFailures;
    this.windowMs = windowMs;
    this.now = now;
    this.entries = new Map();
  }

  isBlocked(key) {
    const entry = this.#fresh(key);
    return Boolean(entry && entry.count >= this.maxFailures);
  }

  recordFailure(key) {
    const entry = this.#fresh(key) ?? { count: 0, first: this.now() };
    entry.count += 1;
    this.entries.set(key, entry);
  }

  reset(key) {
    this.entries.delete(key);
  }

  #fresh(key) {
    const entry = this.entries.get(key);
    if (!entry) return null;
    if (this.now() - entry.first > this.windowMs) {
      this.entries.delete(key);
      return null;
    }
    return entry;
  }
}
