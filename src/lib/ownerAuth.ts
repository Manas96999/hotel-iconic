// Owner Authentication Utilities (Edge Runtime Native - Web Crypto API, Zero Node:crypto dependencies)
import { getSupabaseAdmin } from '@/lib/serverSupabase';
import { getTableSecret } from '@/lib/env';
import { readState, updateState } from '@/lib/appState';



// Login brute-force protection. State lives in Supabase (app_state, key "login:<ip>") so the
// lockout holds even though serverless requests land on different instances.
type LoginRecord = { count: number; first: number; lockedUntil?: number };

const MAX_ATTEMPTS = 5;
const ATTEMPT_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
const LOCKOUT_DURATION_MS = 15 * 60 * 1000; // 15 minutes lockout

// In-memory cache for dynamic credentials
let memoryOwnerCredentials: { email: string; password: string } | null = null;
let dynamicCredsCheckedAt = 0;
let memoryStationCredentials: { posEmail?: string; posPassword?: string; captainPassword?: string } | null = null;
let dynamicStationCheckedAt = 0;
const DYNAMIC_CREDS_TTL_MS = 30_000;
// Budget for "re-read credentials because a session cookie failed": max 6 per 10s per instance, and never
// twice in a row for the same cookie. Stops invalid-cookie spam from turning into database load.
const forcedRefreshTimes: number[] = [];
let lastForcedCookie = '';

export async function checkRateLimit(ip: string): Promise<{ allowed: boolean; remainingAttempts: number; retryAfterSeconds?: number }> {
  const now = Date.now();
  try {
    const row = await readState<LoginRecord>(`login:${ip}`);
    const record = row?.value;
    if (!record) return { allowed: true, remainingAttempts: MAX_ATTEMPTS };
    if (record.lockedUntil && record.lockedUntil > now) {
      return { allowed: false, remainingAttempts: 0, retryAfterSeconds: Math.ceil((record.lockedUntil - now) / 1000) };
    }
    if (now - record.first > ATTEMPT_WINDOW_MS) return { allowed: true, remainingAttempts: MAX_ATTEMPTS };
    return { allowed: true, remainingAttempts: Math.max(0, MAX_ATTEMPTS - record.count) };
  } catch {
    return { allowed: true, remainingAttempts: MAX_ATTEMPTS }; // never lock staff out because the limiter store is down
  }
}

export async function recordFailedAttempt(ip: string): Promise<{ remainingAttempts: number; locked: boolean }> {
  const now = Date.now();
  try {
    return await updateState<LoginRecord, { remainingAttempts: number; locked: boolean }>(
      `login:${ip}`,
      () => ({ count: 0, first: now }),
      (rec) => {
        if (now - rec.first > ATTEMPT_WINDOW_MS) { rec.count = 0; rec.first = now; delete rec.lockedUntil; }
        rec.count += 1;
        if (rec.count >= MAX_ATTEMPTS) {
          rec.lockedUntil = now + LOCKOUT_DURATION_MS;
          return { remainingAttempts: 0, locked: true };
        }
        return { remainingAttempts: MAX_ATTEMPTS - rec.count, locked: false };
      }
    );
  } catch {
    return { remainingAttempts: MAX_ATTEMPTS - 1, locked: false };
  }
}

export async function resetLoginAttempts(ip: string): Promise<void> {
  try {
    await updateState<LoginRecord, void>(`login:${ip}`, () => ({ count: 0, first: Date.now() }), (rec) => {
      if (rec.count === 0 && !rec.lockedUntil) return;
      rec.count = 0; rec.first = Date.now(); delete rec.lockedUntil;
    });
  } catch {}
}

// Constant-time string comparison (Edge-runtime resilient, zero Buffer dependency)
export function timingSafeEqualStr(a: string, b: string): boolean {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  if (a.length !== b.length) return false;
  let result = 0;
  for (let i = 0; i < a.length; i++) {
    result |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return result === 0;
}

// Web Crypto API HMAC-SHA256 (Natively supported in Edge, Node 18+, and browsers)
export async function computeHmacSha256(payload: string, secret: string = getTableSecret()): Promise<string> {
  const enc = new TextEncoder();
  const key = await globalThis.crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const signature = await globalThis.crypto.subtle.sign('HMAC', key, enc.encode(payload));
  return Array.from(new Uint8Array(signature)).map(b => b.toString(16).padStart(2, '0')).join('');
}

// Web Crypto PBKDF2-SHA256 (NIST-approved password hashing with 100,000 iterations)
export async function hashPassword(password: string): Promise<string> {
  const enc = new TextEncoder();
  const saltBytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(saltBytes);
  const saltHex = Array.from(saltBytes).map(b => b.toString(16).padStart(2, '0')).join('');

  const keyMaterial = await globalThis.crypto.subtle.importKey(
    'raw',
    enc.encode(password.trim()),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );

  const derivedBits = await globalThis.crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: enc.encode(saltHex),
      iterations: 100000,
      hash: 'SHA-256'
    },
    keyMaterial,
    256
  );

  const hashHex = Array.from(new Uint8Array(derivedBits)).map(b => b.toString(16).padStart(2, '0')).join('');
  return `${saltHex}:${hashHex}`;
}

export async function verifyPassword(passwordInput: string, storedHashOrPlain: string): Promise<boolean> {
  if (!passwordInput || !storedHashOrPlain) return false;
  const cleanInput = passwordInput.trim();

  // If stored as cryptographic salt:hash
  if (storedHashOrPlain.includes(':')) {
    const [saltHex, expectedHash] = storedHashOrPlain.split(':');
    if (!saltHex || !expectedHash) return false;
    try {
      const enc = new TextEncoder();
      const keyMaterial = await globalThis.crypto.subtle.importKey(
        'raw',
        enc.encode(cleanInput),
        { name: 'PBKDF2' },
        false,
        ['deriveBits']
      );

      const derivedBits = await globalThis.crypto.subtle.deriveBits(
        {
          name: 'PBKDF2',
          salt: enc.encode(saltHex),
          iterations: 100000,
          hash: 'SHA-256'
        },
        keyMaterial,
        256
      );

      const actualHash = Array.from(new Uint8Array(derivedBits)).map(b => b.toString(16).padStart(2, '0')).join('');
      return timingSafeEqualStr(actualHash, expectedHash);
    } catch {
      return false;
    }
  }

  // Fallback plaintext check
  return timingSafeEqualStr(cleanInput, storedHashOrPlain.trim());
}

export async function fetchDynamicOwnerCredentials(force = false): Promise<{ email: string; password: string } | null> {
  // Cached (including "no dynamic credentials") so the per-request auth check does not hit the database.
  if (!force && Date.now() - dynamicCredsCheckedAt < DYNAMIC_CREDS_TTL_MS) {
    return memoryOwnerCredentials;
  }

  try {
    const { data, error } = await getSupabaseAdmin()
      .from('hotel_settings')
      .select('value')
      .eq('key', 'owner_auth')
      .maybeSingle();

    if (error) throw new Error(error.message);

    dynamicCredsCheckedAt = Date.now();
    if (data?.value?.email && data?.value?.password) {
      memoryOwnerCredentials = {
        email: String(data.value.email).toLowerCase().trim(),
        password: String(data.value.password).trim()
      };
    } else {
      memoryOwnerCredentials = null;
    }
  } catch {
    // Table missing / DB hiccup: keep whatever we had and retry in 5s
    dynamicCredsCheckedAt = Date.now() - DYNAMIC_CREDS_TTL_MS + 5_000;
  }

  return memoryOwnerCredentials;
}

export async function saveDynamicOwnerCredentials(email: string, password: string): Promise<boolean> {
  const cleanEmail = email.toLowerCase().trim();
  const cleanPassword = password.trim();

  // Salt and hash using cryptographic PBKDF2-SHA256 before persisting
  const saltedHash = await hashPassword(cleanPassword);

  // 1. Update memory
  memoryOwnerCredentials = { email: cleanEmail, password: saltedHash };
  dynamicCredsCheckedAt = Date.now();

  // 2. Update Supabase hotel_settings using privileged server admin client
  try {
    const { error } = await getSupabaseAdmin()
      .from('hotel_settings')
      .upsert({
        key: 'owner_auth',
        value: { email: cleanEmail, password: saltedHash },
        updated_at: new Date().toISOString()
      }, { onConflict: 'key' });

    if (!error) {
      return true;
    }
  } catch {
    // Graceful fallback
  }

  return true;
}

export interface StationAuthCredentials {
  posEmail?: string;
  posPassword?: string;
  captainPassword?: string;
}

export async function fetchDynamicStationCredentials(force = false): Promise<StationAuthCredentials | null> {
  if (!force && Date.now() - dynamicStationCheckedAt < DYNAMIC_CREDS_TTL_MS) {
    return memoryStationCredentials;
  }

  try {
    const { data, error } = await getSupabaseAdmin()
      .from('hotel_settings')
      .select('value')
      .eq('key', 'station_auth')
      .maybeSingle();

    if (error) throw new Error(error.message);

    dynamicStationCheckedAt = Date.now();
    if (data?.value && typeof data.value === 'object') {
      memoryStationCredentials = {
        posEmail: data.value.posEmail ? String(data.value.posEmail).toLowerCase().trim() : undefined,
        posPassword: data.value.posPassword ? String(data.value.posPassword).trim() : undefined,
        captainPassword: data.value.captainPassword ? String(data.value.captainPassword).trim() : undefined,
      };
    } else {
      memoryStationCredentials = null;
    }
  } catch {
    dynamicStationCheckedAt = Date.now() - DYNAMIC_CREDS_TTL_MS + 5_000;
  }

  return memoryStationCredentials;
}

export async function saveDynamicStationCredentials(updates: {
  posEmail?: string | null;
  posPassword?: string | null;
  captainPassword?: string | null;
}): Promise<StationAuthCredentials> {
  const existing = (await fetchDynamicStationCredentials(true)) || {};
  const next: StationAuthCredentials = { ...existing };

  if (updates.posEmail !== undefined) {
    const cleanEmail = String(updates.posEmail || '').toLowerCase().trim();
    if (cleanEmail) next.posEmail = cleanEmail;
    else delete next.posEmail;
  }
  if (updates.posPassword !== undefined) {
    const cleanPwd = String(updates.posPassword || '').trim();
    if (cleanPwd) next.posPassword = await hashPassword(cleanPwd);
    else delete next.posPassword;
  }
  if (updates.captainPassword !== undefined) {
    const cleanCap = String(updates.captainPassword || '').trim();
    if (cleanCap) next.captainPassword = await hashPassword(cleanCap);
    else delete next.captainPassword;
  }

  memoryStationCredentials = next;
  dynamicStationCheckedAt = Date.now();

  const { error } = await getSupabaseAdmin()
    .from('hotel_settings')
    .upsert({
      key: 'station_auth',
      value: next,
      updated_at: new Date().toISOString()
    }, { onConflict: 'key' });

  if (error) throw new Error(error.message);
  return next;
}

export async function verifyPosCredentialsAsync(emailInput: string, passwordInput: string): Promise<boolean> {
  if (!emailInput || !passwordInput) return false;
  const cleanEmail = emailInput.toLowerCase().trim();
  const cleanPassword = passwordInput.trim();

  const station = await fetchDynamicStationCredentials();
  if (station?.posPassword) {
    const ownerDyn = await fetchDynamicOwnerCredentials();
    const { allowedEmails } = getExpectedOwnerCredentials();
    const validEmails = station.posEmail
      ? [station.posEmail]
      : Array.from(new Set([...(ownerDyn?.email ? [ownerDyn.email] : []), ...allowedEmails]));
    if (!validEmails.includes(cleanEmail)) return false;
    return verifyPassword(cleanPassword, station.posPassword);
  }

  return verifyOwnerCredentialsAsync(cleanEmail, cleanPassword);
}

export function getExpectedOwnerCredentials() {
  // No hardcoded fallbacks: if OWNER_EMAIL / OWNER_PASSWORD are unset, env login is disabled (fail closed).
  const primaryEmail = (process.env.OWNER_EMAIL || '').toLowerCase().trim();
  const primaryPassword = (process.env.OWNER_PASSWORD || '').trim();

  const allowedEmails: string[] = primaryEmail ? [primaryEmail] : [];
  const allowedPasswords: string[] = primaryPassword ? [primaryPassword] : [];

  if (memoryOwnerCredentials?.email && !allowedEmails.includes(memoryOwnerCredentials.email)) {
    allowedEmails.unshift(memoryOwnerCredentials.email);
  }
  if (memoryOwnerCredentials?.password && !allowedPasswords.includes(memoryOwnerCredentials.password)) {
    allowedPasswords.unshift(memoryOwnerCredentials.password);
  }

  return { allowedEmails, allowedPasswords, primaryEmail };
}

export async function verifyOwnerCredentialsAsync(emailInput: string, passwordInput: string): Promise<boolean> {
  if (!emailInput || !passwordInput) return false;
  const cleanEmail = emailInput.toLowerCase().trim();
  const cleanPassword = passwordInput.trim();

  // 1. Check dynamic credentials from DB / memory
  const dynamicCreds = await fetchDynamicOwnerCredentials();
  if (dynamicCreds && dynamicCreds.email === cleanEmail) {
    if (await verifyPassword(cleanPassword, dynamicCreds.password)) {
      return true;
    }
  }

  // 2. Check static/environment allowed credentials
  const { allowedEmails, allowedPasswords } = getExpectedOwnerCredentials();
  const emailValid = allowedEmails.includes(cleanEmail);
  let passwordValid = false;
  for (const p of allowedPasswords) {
    if (await verifyPassword(cleanPassword, p) || cleanPassword === p) {
      passwordValid = true;
      break;
    }
  }

  return emailValid && passwordValid;
}

// Owner session token: wbo4.<expiryEpochSeconds>.<hmac>. The HMAC covers the expiry AND the owner's
// current password material, so tokens expire on their own and die when the password changes.
async function ownerSecretFor(email: string): Promise<string | null> {
  const dyn = await fetchDynamicOwnerCredentials();
  if (dyn && dyn.email === email) return dyn.password;
  const envEmail = (process.env.OWNER_EMAIL || '').toLowerCase().trim();
  const envPwd = (process.env.OWNER_PASSWORD || '').trim();
  if (envEmail && envPwd && envEmail === email) return envPwd;
  return null;
}

export async function createOwnerToken(email: string, maxAgeSeconds: number = 12 * 60 * 60): Promise<string> {
  const normalizedEmail = email.toLowerCase().trim();
  const exp = Math.floor(Date.now() / 1000) + maxAgeSeconds;
  const secret = (await ownerSecretFor(normalizedEmail)) || '';
  const sig = await computeHmacSha256(`wb_owner_v4:${normalizedEmail}:${exp}:${secret}`, getTableSecret());
  return `wbo4.${exp}.${sig}`;
}

async function posSecretFor(email: string): Promise<string | null> {
  const station = await fetchDynamicStationCredentials();
  if (station?.posPassword) {
    if (!station.posEmail || station.posEmail === email) {
      return station.posPassword;
    }
  }
  return ownerSecretFor(email);
}

// POS uses dedicated POS credentials when configured (falling back to owner credentials)
// and issues a separate token so signing in at the counter does not create an Admin session.
export async function createPosToken(email: string, maxAgeSeconds: number = 12 * 60 * 60): Promise<string> {
  const normalizedEmail = email.toLowerCase().trim();
  const exp = Math.floor(Date.now() / 1000) + maxAgeSeconds;
  const secret = await posSecretFor(normalizedEmail);
  if (!secret) throw new Error('POS credentials could not be resolved');
  const sig = await computeHmacSha256(`wb_pos_v1:${normalizedEmail}:${exp}:${secret}`, getTableSecret());
  return `wbp1.${exp}.${sig}`;
}

async function verifyOwnerToken(token: string, email: string): Promise<boolean> {
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'wbo4') return false;
  const exp = parseInt(parts[1], 10);
  if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) return false;
  const secret = await ownerSecretFor(email);
  if (!secret) return false;
  const expected = await computeHmacSha256(`wb_owner_v4:${email}:${exp}:${secret}`, getTableSecret());
  return timingSafeEqualStr(parts[2], expected);
}

async function verifyPosToken(token: string, email: string): Promise<boolean> {
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'wbp1') return false;
  const exp = parseInt(parts[1], 10);
  if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) return false;
  const secret = await posSecretFor(email);
  if (!secret) return false;
  const expected = await computeHmacSha256(`wb_pos_v1:${email}:${exp}:${secret}`, getTableSecret());
  return timingSafeEqualStr(parts[2], expected);
}

export async function isPosAuthorized(req: Request | any): Promise<boolean> {
  try {
    let cookieVal = '';
    if (typeof req.cookies?.get === 'function') {
      cookieVal = req.cookies.get('pos_session')?.value || '';
    } else {
      const cookieHeader = typeof req.headers?.get === 'function'
        ? req.headers.get('cookie') || ''
        : String(req.headers?.cookie || '');
      const match = cookieHeader.match(/(?:^|;\s*)pos_session=([^;]+)/);
      if (match) cookieVal = match[1];
    }
    if (!cookieVal) return false;

    const station = await fetchDynamicStationCredentials();
    if (station?.posEmail && await verifyPosToken(cookieVal, station.posEmail)) return true;
    const dynamicCreds = await fetchDynamicOwnerCredentials();
    if (dynamicCreds?.email && await verifyPosToken(cookieVal, dynamicCreds.email)) return true;
    const { allowedEmails } = getExpectedOwnerCredentials();
    for (const email of allowedEmails) {
      if (await verifyPosToken(cookieVal, email)) return true;
    }
    return false;
  } catch {
    return false;
  }
}

export async function isOwnerAuthorized(req: Request | any): Promise<boolean> {
  try {
    let cookieVal = '';

    if (typeof req.cookies?.get === 'function') {
      cookieVal = req.cookies.get('owner_session')?.value || '';
    } else {
      let cookieHeader = '';
      if (typeof req.headers?.get === 'function') {
        cookieHeader = req.headers.get('cookie') || '';
      } else if (req.headers?.cookie) {
        cookieHeader = String(req.headers.cookie);
      }

      if (cookieHeader) {
        const match = cookieHeader.match(/owner_session=([^;]+)/);
        if (match) cookieVal = match[1];
      }
    }

    if (!cookieVal) return false;

    const check = async (): Promise<boolean> => {
      const dynamicCreds = await fetchDynamicOwnerCredentials();
      if (dynamicCreds?.email && (await verifyOwnerToken(cookieVal, dynamicCreds.email))) return true;
      const { allowedEmails } = getExpectedOwnerCredentials();
      for (const email of allowedEmails) {
        if (await verifyOwnerToken(cookieVal, email)) return true;
      }
      return false;
    };

    if (await check()) return true;

    // The owner may have just changed their password on ANOTHER server instance, so our cached copy
    // can be stale. Re-read from the database (budgeted, see above) and try again.
    const now = Date.now();
    while (forcedRefreshTimes.length && now - forcedRefreshTimes[0] > 10_000) forcedRefreshTimes.shift();
    if (forcedRefreshTimes.length < 6 && cookieVal !== lastForcedCookie) {
      forcedRefreshTimes.push(now);
      lastForcedCookie = cookieVal;
      await fetchDynamicOwnerCredentials(true);
      return await check();
    }
    return false;
  } catch {
    return false;
  }
}
