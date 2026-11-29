import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

interface FirebaseAppletConfig {
  projectId?: string;
  firestoreDatabaseId?: string;
}

interface JwkCacheEntry {
  keys: Map<string, crypto.KeyObject>;
  expiresAt: number;
}

export interface VerifiedFirebaseSuperAdmin {
  uid: string;
  email: string;
  displayName: string;
  role: 'SUPER_ADMIN';
}

const SECURE_TOKEN_JWKS_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const BOOTSTRAP_SUPER_ADMIN_EMAIL = 'abdulfikri29@gmail.com';
const SAFE_UID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;

let cachedAppletConfig: FirebaseAppletConfig | null = null;
let cachedJwks: JwkCacheEntry | null = null;

function loadFirebaseAppletConfig(): FirebaseAppletConfig {
  if (cachedAppletConfig) return cachedAppletConfig;
  try {
    const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(cfgPath)) {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf-8')) as FirebaseAppletConfig;
      cachedAppletConfig = parsed;
      return parsed;
    }
  } catch {
    // fallback to env vars
  }
  cachedAppletConfig = {};
  return cachedAppletConfig;
}

function getFirebaseProjectId(): string {
  const cfg = loadFirebaseAppletConfig();
  return (process.env.FIREBASE_PROJECT_ID || cfg.projectId || '').trim();
}

function getFirestoreDatabaseId(): string {
  const cfg = loadFirebaseAppletConfig();
  return (process.env.FIREBASE_DATABASE_ID || cfg.firestoreDatabaseId || '(default)').trim();
}

function decodeBase64UrlJson<T>(segment: string): T | null {
  try {
    const raw = Buffer.from(segment, 'base64url').toString('utf-8');
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

async function fetchGoogleSecureTokenKeys(): Promise<Map<string, crypto.KeyObject>> {
  const now = Date.now();
  if (cachedJwks && cachedJwks.expiresAt > now) {
    return cachedJwks.keys;
  }

  const res = await fetch(SECURE_TOKEN_JWKS_URL, {
    method: 'GET',
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) {
    throw new Error(`Gagal memuat JWKS Firebase (${res.status}).`);
  }

  const body = (await res.json()) as { keys?: Array<Record<string, unknown> & { kid?: string }> };
  const keys = new Map<string, crypto.KeyObject>();
  for (const jwk of body.keys || []) {
    if (jwk && typeof jwk.kid === 'string') {
      try {
        const keyObj = crypto.createPublicKey({ key: jwk as crypto.JsonWebKey, format: 'jwk' });
        keys.set(jwk.kid, keyObj);
      } catch {
        // skip invalid JWK entry
      }
    }
  }

  const cacheControl = res.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const ttlMs = maxAgeMatch ? Math.max(60_000, Number(maxAgeMatch[1]) * 1000) : 3600_000;
  cachedJwks = { keys, expiresAt: now + ttlMs };
  return keys;
}

export async function verifyFirebaseIdToken(idToken: string): Promise<{
  uid: string;
  email: string;
  emailVerified: boolean;
  name: string;
} | null> {
  const projectId = getFirebaseProjectId();
  if (!projectId) return null;

  const parts = String(idToken || '').trim().split('.');
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, signatureB64] = parts;

  const header = decodeBase64UrlJson<{ alg?: string; kid?: string }>(headerB64);
  const payload = decodeBase64UrlJson<Record<string, unknown>>(payloadB64);
  if (!header || !payload) return null;
  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
    return null;
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const aud = String(payload.aud || '');
  const iss = String(payload.iss || '');
  const sub = String(payload.sub || '');
  const exp = Number(payload.exp || 0);
  const iat = Number(payload.iat || 0);
  const authTime = Number(payload.auth_time || 0);

  if (aud !== projectId) return null;
  if (iss !== `https://securetoken.google.com/${projectId}`) return null;
  if (!SAFE_UID_REGEX.test(sub)) return null;
  if (!Number.isFinite(exp) || exp <= nowSec) return null;
  if (!Number.isFinite(iat) || iat > nowSec + 300) return null;
  if (authTime && (!Number.isFinite(authTime) || authTime > nowSec + 300)) return null;

  try {
    const keys = await fetchGoogleSecureTokenKeys();
    const keyObj = keys.get(header.kid);
    if (!keyObj) return null;

    const signingInput = Buffer.from(`${headerB64}.${payloadB64}`, 'utf-8');
    const signature = Buffer.from(signatureB64, 'base64url');
    const verified = crypto.verify('RSA-SHA256', signingInput, keyObj, signature);
    if (!verified) return null;

    const email = typeof payload.email === 'string' ? payload.email.trim() : '';
    const emailVerified = payload.email_verified === true;
    const name = typeof payload.name === 'string' && payload.name.trim() ? payload.name.trim() : email;

    return {
      uid: sub,
      email,
      emailVerified,
      name,
    };
  } catch {
    return null;
  }
}

async function hasFirestoreAdminMarker(uid: string, idToken: string): Promise<boolean> {
  const projectId = getFirebaseProjectId();
  const databaseId = getFirestoreDatabaseId();
  if (!projectId || !SAFE_UID_REGEX.test(uid)) return false;

  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    projectId
  )}/databases/${encodeURIComponent(databaseId)}/documents/admins/${encodeURIComponent(uid)}`;

  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${idToken}`,
      },
      signal: AbortSignal.timeout(4000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function verifyFirebaseSuperAdminBearer(
  authHeader: string | undefined
): Promise<VerifiedFirebaseSuperAdmin | null> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  // Local Express tokens are 64-char hex strings without dots; skip JWT parsing for those
  if (!token || !token.includes('.')) return null;

  const claims = await verifyFirebaseIdToken(token);
  if (!claims || !claims.emailVerified || !claims.email) return null;

  const isBootstrapAdmin = claims.email.toLowerCase() === BOOTSTRAP_SUPER_ADMIN_EMAIL;
  const isAdmin = isBootstrapAdmin || (await hasFirestoreAdminMarker(claims.uid, token));
  if (!isAdmin) return null;

  return {
    uid: claims.uid,
    email: claims.email,
    displayName: claims.name || claims.email,
    role: 'SUPER_ADMIN',
  };
}
