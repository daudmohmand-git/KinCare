import type { User } from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import { auth, db } from './firebase';
import { normalizePhoneToE164 } from '../types/care';

export const APP_OWNER_EMAIL = 'daud@mohmand.com';
export const FAMILY_EMAIL_DOMAIN = '@mohmand.com';

export function isFamilyDomainEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  const clean = email.trim().toLowerCase();
  return /^[^@\s]+@mohmand\.com$/.test(clean);
}

export interface ApprovedFamilyEntry {
  id: string;
  kind: 'email' | 'phone';
  value: string;
  note?: string;
  addedBy: string;
  createdAt?: { seconds?: number; toDate?: () => Date };
}

export function isAppOwnerUser(user: User | null | undefined): boolean {
  if (!user || !user.email || !user.emailVerified) return false;
  return user.email.trim().toLowerCase() === APP_OWNER_EMAIL;
}

async function sha256HexLower(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function getApprovedEntryId(
  kind: 'email' | 'phone',
  normalizedValue: string
): Promise<string> {
  return sha256HexLower(`${kind}:${normalizedValue}`);
}

/**
 * Checks whether the signed-in user is the app owner or listed in /approvedFamily.
 * Rules allow each caller to read ONLY their own hashed allowlist document.
 */
export async function checkIsApprovedFamily(user: User): Promise<boolean> {
  if (isAppOwnerUser(user)) return true;
  if (user.emailVerified && isFamilyDomainEmail(user.email)) return true;

  const checks: Array<{ kind: 'email' | 'phone'; value: string }> = [];
  if (user.emailVerified && user.email) {
    checks.push({ kind: 'email', value: user.email.trim().toLowerCase() });
  }
  if (user.phoneNumber) {
    const e164 = normalizePhoneToE164(user.phoneNumber);
    if (e164) {
      checks.push({ kind: 'phone', value: e164 });
    }
  }

  for (const item of checks) {
    try {
      const entryId = await getApprovedEntryId(item.kind, item.value);
      const snap = await getDoc(doc(db, 'approvedFamily', entryId));
      if (snap.exists()) return true;
    } catch {
      // Missing or denied entry simply means this identifier is not allowlisted
    }
  }

  return false;
}

/**
 * Returns Authorization header with a fresh Firebase ID token for protected /api/* routes.
 */
export async function getAuthHeaders(): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in to use this feature.');
  }
  const token = await user.getIdToken();
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };
}
