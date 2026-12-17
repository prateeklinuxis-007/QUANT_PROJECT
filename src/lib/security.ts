import crypto from 'crypto';
import type { Request, Response } from 'express';

export const ADMIN_EMAIL = 'prateeklinuxis@gmail.com';
export const SESSION_COOKIE_NAME = 'syantex_session';

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function isAdminEmail(email?: string | null): boolean {
  if (!email) return false;
  return normalizeEmail(email) === ADMIN_EMAIL;
}

export function resolveRoleForEmail(email?: string | null): 'admin' | 'user' {
  return isAdminEmail(email) ? 'admin' : 'user';
}

// Ephemeral fallback if SESSION_SECRET is unset (never hardcoded literal secret)
let ephemeralSecret: Buffer | null = null;

function getSessionSecretBytes(): Buffer {
  const envSecret = process.env.SESSION_SECRET?.trim();
  if (envSecret && envSecret.length >= 16) {
    return crypto.createHash('sha256').update(envSecret).digest();
  }
  if (!ephemeralSecret) {
    ephemeralSecret = crypto.randomBytes(32);
  }
  return ephemeralSecret;
}

function getBrokerCipherKeyBytes(): Buffer {
  const envCipher = process.env.BROKER_ENCRYPTION_KEY?.trim() || process.env.SESSION_SECRET?.trim();
  if (envCipher && envCipher.length >= 16) {
    return crypto.createHash('sha256').update(`broker:${envCipher}`).digest();
  }
  return crypto.createHash('sha256').update(Buffer.concat([Buffer.from('broker:'), getSessionSecretBytes()])).digest();
}

export function hasPersistentEncryptionSecret(): boolean {
  const s = (process.env.BROKER_ENCRYPTION_KEY || process.env.SESSION_SECRET || '').trim();
  return s.length >= 16;
}

// ---------- Password Hashing (crypto.scryptSync) ----------
export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string | null | undefined): boolean {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, keyHex] = storedHash.split(':');
  if (!salt || !keyHex) return false;
  const keyBuf = Buffer.from(keyHex, 'hex');
  const derivedBuf = crypto.scryptSync(password, salt, 64);
  if (keyBuf.length !== derivedBuf.length) return false;
  return crypto.timingSafeEqual(keyBuf, derivedBuf);
}

// ---------- HMAC-SHA256 Session Tokens ----------
export interface SessionPayload {
  uid: string;
  email: string;
  role: 'admin' | 'user';
  iat: number;
  exp: number;
}

export function signSessionToken(payload: { uid: string; email: string; role: 'admin' | 'user' }, ttlSeconds = 60 * 60 * 24 * 7): string {
  const now = Math.floor(Date.now() / 1000);
  const fullPayload: SessionPayload = {
    uid: payload.uid,
    email: normalizeEmail(payload.email),
    role: resolveRoleForEmail(payload.email),
    iat: now,
    exp: now + ttlSeconds,
  };
  const encoded = Buffer.from(JSON.stringify(fullPayload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', getSessionSecretBytes()).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifySessionToken(token: string): SessionPayload | null {
  if (!token || !token.includes('.')) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  const expectedSig = crypto.createHmac('sha256', getSessionSecretBytes()).update(encoded).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SessionPayload;
    if (!parsed?.uid || !parsed?.email || typeof parsed.exp !== 'number') return null;
    if (parsed.exp < Math.floor(Date.now() / 1000)) return null;
    return {
      ...parsed,
      role: resolveRoleForEmail(parsed.email),
    };
  } catch {
    return null;
  }
}

export function parseCookies(req: Request): Record<string, string> {
  const header = req.headers.cookie;
  if (!header) return {};
  const out: Record<string, string> = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    try {
      out[k] = decodeURIComponent(v);
    } catch {
      out[k] = v;
    }
  }
  return out;
}

export function setSessionCookie(req: Request, res: Response, token: string): void {
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim();
  const isHttps = proto === 'https' || req.secure;
  const attrs = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${60 * 60 * 24 * 7}`,
    isHttps ? 'SameSite=None' : 'SameSite=Lax',
  ];
  if (isHttps) {
    attrs.push('Secure', 'Partitioned');
  }
  res.setHeader('Set-Cookie', attrs.join('; '));
}

export function clearSessionCookie(req: Request, res: Response): void {
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim();
  const isHttps = proto === 'https' || req.secure;
  const attrs = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'Max-Age=0',
    isHttps ? 'SameSite=None' : 'SameSite=Lax',
  ];
  if (isHttps) {
    attrs.push('Secure', 'Partitioned');
  }
  res.setHeader('Set-Cookie', attrs.join('; '));
}

// ---------- AES-256-GCM Encryption for Per-User Broker API Credentials ----------
export function encryptSecretJson(data: Record<string, string>): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getBrokerCipherKeyBytes(), iv);
  const plaintext = JSON.stringify(data);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64')}.${tag.toString('base64')}.${encrypted.toString('base64')}`;
}

export function decryptSecretJson(cipherText: string): Record<string, string> {
  const parts = cipherText.split('.');
  if (parts.length !== 3) {
    throw new Error('Stored broker credential payload is corrupted or uses an incompatible key.');
  }
  const [ivB64, tagB64, encB64] = parts;
  const iv = Buffer.from(ivB64, 'base64');
  const tag = Buffer.from(tagB64, 'base64');
  const enc = Buffer.from(encB64, 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', getBrokerCipherKeyBytes(), iv);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
  return JSON.parse(decrypted) as Record<string, string>;
}

export function maskSecretValue(val?: string | null): string {
  if (!val) return '';
  const clean = val.trim();
  if (clean.length <= 4) return '••••';
  if (clean.length <= 8) return `${clean.slice(0, 2)}••••${clean.slice(-2)}`;
  return `${clean.slice(0, 4)}••••${clean.slice(-4)}`;
}
