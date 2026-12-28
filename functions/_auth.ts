const FIREBASE_PROJECT_ID = 'gen-lang-client-0426121854';
const FIRESTORE_DATABASE_ID = 'ai-studio-69fe64b7-91b2-4597-a63c-cc6b97a13f55';
const APP_OWNER_EMAIL = 'daud@mohmand.com';
const FAMILY_EMAIL_DOMAIN_RE = /^[^@\s]+@mohmand\.com$/;
const JWK_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

interface JwkKey {
  kid: string;
  kty: string;
  alg?: string;
  n?: string;
  e?: string;
}

interface FirebaseTokenPayload {
  iss?: string;
  aud?: string;
  sub?: string;
  exp?: number;
  iat?: number;
  auth_time?: number;
  email?: string;
  email_verified?: boolean;
  phone_number?: string;
}

let cachedJwks: { keys: JwkKey[]; expiresAt: number } | null = null;

function base64UrlToUint8Array(segment: string): Uint8Array {
  const padded = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padLength = (4 - (padded.length % 4)) % 4;
  const binary = atob(padded + '='.repeat(padLength));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function decodeJwtPart<T>(segment: string): T {
  const bytes = base64UrlToUint8Array(segment);
  const text = new TextDecoder().decode(bytes);
  return JSON.parse(text) as T;
}

async function sha256HexLower(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function getGoogleJwks(): Promise<JwkKey[]> {
  const now = Date.now();
  if (cachedJwks && cachedJwks.expiresAt > now) {
    return cachedJwks.keys;
  }
  const resp = await fetch(JWK_URL);
  if (!resp.ok) {
    throw new Error('Failed to fetch Firebase signing keys.');
  }
  const cacheControl = resp.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const ttlMs = maxAgeMatch ? Number(maxAgeMatch[1]) * 1000 : 3600 * 1000;
  const body = (await resp.json()) as { keys?: JwkKey[] };
  const keys = Array.isArray(body.keys) ? body.keys : [];
  cachedJwks = { keys, expiresAt: now + Math.max(60_000, ttlMs) };
  return keys;
}

async function verifyFirebaseIdToken(idToken: string): Promise<FirebaseTokenPayload> {
  const parts = idToken.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed token.');
  }

  const [headerSeg, payloadSeg, sigSeg] = parts;
  const header = decodeJwtPart<{ alg?: string; kid?: string }>(headerSeg);
  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Unsupported token header.');
  }

  const payload = decodeJwtPart<FirebaseTokenPayload>(payloadSeg);
  const nowSec = Math.floor(Date.now() / 1000);
  const expectedIssuer = `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`;

  if (payload.iss !== expectedIssuer) {
    throw new Error('Invalid token issuer.');
  }
  if (payload.aud !== FIREBASE_PROJECT_ID) {
    throw new Error('Invalid token audience.');
  }
  if (!payload.sub || typeof payload.sub !== 'string' || payload.sub.length > 128) {
    throw new Error('Invalid token subject.');
  }
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
    throw new Error('Token expired.');
  }
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 60) {
    throw new Error('Invalid token issued-at time.');
  }

  let keys = await getGoogleJwks();
  let jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) {
    cachedJwks = null;
    keys = await getGoogleJwks();
    jwk = keys.find((k) => k.kid === header.kid);
  }
  if (!jwk || !jwk.n || !jwk.e) {
    throw new Error('Unknown token signing key.');
  }

  const cryptoKey = await crypto.subtle.importKey(
    'jwk',
    { kty: 'RSA', n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify']
  );

  const signingInput = new TextEncoder().encode(`${headerSeg}.${payloadSeg}`);
  const signature = base64UrlToUint8Array(sigSeg);
  const valid = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    cryptoKey,
    signature as BufferSource,
    signingInput
  );
  if (!valid) {
    throw new Error('Invalid token signature.');
  }

  return payload;
}

async function hasApprovedEntry(idToken: string, entryId: string): Promise<boolean> {
  const url =
    `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}` +
    `/databases/${FIRESTORE_DATABASE_ID}/documents/approvedFamily/${entryId}`;
  const resp = await fetch(url, {
    method: 'GET',
    headers: { Authorization: `Bearer ${idToken}` },
  });
  return resp.ok;
}

export interface AuthCheckResult {
  ok: boolean;
  status?: number;
  error?: string;
  uid?: string;
}

/**
 * Verifies the Bearer Firebase ID token cryptographically and confirms the caller
 * is either the app owner or listed in Firestore /approvedFamily.
 */
export async function verifyApprovedFamilyHeader(
  authHeader: string | null | undefined
): Promise<AuthCheckResult> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return { ok: false, status: 401, error: 'Please sign in to use this feature.' };
  }

  const idToken = authHeader.slice(7).trim();
  if (!idToken) {
    return { ok: false, status: 401, error: 'Missing authentication token.' };
  }

  let payload: FirebaseTokenPayload;
  try {
    payload = await verifyFirebaseIdToken(idToken);
  } catch {
    return {
      ok: false,
      status: 401,
      error: 'Your session expired. Please sign in again.',
    };
  }

  const verifiedEmail =
    payload.email_verified === true && typeof payload.email === 'string'
      ? payload.email.trim().toLowerCase()
      : '';
  const verifiedPhone =
    typeof payload.phone_number === 'string' && payload.phone_number.trim().length >= 8
      ? payload.phone_number.trim()
      : '';

  if (!verifiedEmail && !verifiedPhone) {
    return {
      ok: false,
      status: 403,
      error: 'Please verify your email or phone number to use this feature.',
    };
  }

  if (verifiedEmail === APP_OWNER_EMAIL || FAMILY_EMAIL_DOMAIN_RE.test(verifiedEmail)) {
    return { ok: true, uid: payload.sub };
  }

  try {
    if (verifiedEmail) {
      const emailHash = await sha256HexLower(`email:${verifiedEmail}`);
      if (await hasApprovedEntry(idToken, emailHash)) {
        return { ok: true, uid: payload.sub };
      }
    }
    if (verifiedPhone) {
      const phoneHash = await sha256HexLower(`phone:${verifiedPhone}`);
      if (await hasApprovedEntry(idToken, phoneHash)) {
        return { ok: true, uid: payload.sub };
      }
    }
  } catch {
    return {
      ok: false,
      status: 403,
      error: 'Could not verify family access. Please try again.',
    };
  }

  return {
    ok: false,
    status: 403,
    error: 'This app is invite-only for approved family members.',
  };
}
