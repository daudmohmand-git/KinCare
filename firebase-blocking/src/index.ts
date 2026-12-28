import { createHash } from 'node:crypto';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { beforeUserCreated, HttpsError } from 'firebase-functions/v2/identity';

const PROJECT_ID = 'gen-lang-client-0426121854';
const DATABASE_ID = 'ai-studio-69fe64b7-91b2-4597-a63c-cc6b97a13f55';
const APP_OWNER_EMAIL = 'daud@mohmand.com';
const FAMILY_EMAIL_DOMAIN_RE = /^[^@\s]+@mohmand\.com$/;

const app = getApps().length ? getApp() : initializeApp({ projectId: PROJECT_ID });
const db = getFirestore(app, DATABASE_ID);

function sha256HexLower(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex').toLowerCase();
}

async function isApprovedEmail(email: string): Promise<boolean> {
  if (email === APP_OWNER_EMAIL || FAMILY_EMAIL_DOMAIN_RE.test(email)) return true;

  const entryId = sha256HexLower(`email:${email}`);
  const approvedSnap = await db.collection('approvedFamily').doc(entryId).get();
  if (approvedSnap.exists) return true;

  const inviteSnap = await db
    .collection('invites')
    .where('invitedEmail', '==', email)
    .limit(20)
    .get();
  return inviteSnap.docs.some((doc) => doc.data().status === 'pending');
}

async function isApprovedPhone(phone: string): Promise<boolean> {
  const entryId = sha256HexLower(`phone:${phone}`);
  const approvedSnap = await db.collection('approvedFamily').doc(entryId).get();
  if (approvedSnap.exists) return true;

  const inviteSnap = await db
    .collection('invites')
    .where('invitedPhone', '==', phone)
    .limit(20)
    .get();
  return inviteSnap.docs.some((doc) => doc.data().status === 'pending');
}

/**
 * Blocks anyone from creating a new Firebase Auth account unless their email
 * or phone number is the owner, listed in /approvedFamily, or has a pending
 * invitation in /invites.
 */
export const blockUninvitedSignups = beforeUserCreated(async (event) => {
  const user = event.data;
  const email = (user?.email || '').trim().toLowerCase();
  const phone = (user?.phoneNumber || '').trim();

  if (!email && !phone) {
    throw new HttpsError(
      'permission-denied',
      'KinCare is invite-only. Please sign up with an invited email address or phone number.'
    );
  }

  let allowed = false;
  if (email && (await isApprovedEmail(email))) {
    allowed = true;
  }
  if (!allowed && phone && (await isApprovedPhone(phone))) {
    allowed = true;
  }

  if (!allowed) {
    throw new HttpsError(
      'permission-denied',
      'KinCare is invite-only for family members. Ask a family admin to approve or invite your email or phone number first.'
    );
  }
});
