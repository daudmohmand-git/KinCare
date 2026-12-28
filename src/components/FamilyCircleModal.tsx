import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  linkWithPhoneNumber,
  RecaptchaVerifier,
  unlink,
  type ConfirmationResult,
} from 'firebase/auth';
import {
  CheckCircle2,
  Lock,
  MailPlus,
  MessageSquare,
  RotateCcw,
  Shield,
  ShieldCheck,
  Smartphone,
  Trash2,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import {
  collection,
  deleteDoc,
  doc,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import { getApprovedEntryId, type ApprovedFamilyEntry } from '../lib/allowlist';
import { resetCircleData } from '../lib/sampleData';
import {
  FIELD_LIMITS,
  formatPhoneDisplay,
  normalizePhoneToE164,
  trimTo,
  type CareCircle,
  type CircleInvite,
  type CircleMember,
  type MemberRole,
} from '../types/care';

interface FamilyCircleModalProps {
  open: boolean;
  onClose: () => void;
  circle: CareCircle;
  currentUid: string;
  currentDisplayName: string;
  currentRole: MemberRole;
  members: CircleMember[];
  invites: CircleInvite[];
  isAppOwner?: boolean;
  approvedFamily?: ApprovedFamilyEntry[];
  currentUserPhone?: string | null;
  hasEmailProvider?: boolean;
  onPhoneLinked?: (phoneE164: string | null) => Promise<void> | void;
}

function formatLinkPhoneError(err: unknown, fallback: string): string {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code)
      : '';
  switch (code) {
    case 'auth/credential-already-in-use':
    case 'auth/account-exists-with-different-credential':
      return 'That phone number is already linked to another KinCare account.';
    case 'auth/provider-already-linked':
      return 'A phone number is already linked to this account. Unlink it first to switch numbers.';
    case 'auth/invalid-phone-number':
      return 'Enter a valid US mobile number (10 digits, e.g. 714-555-1234).';
    case 'auth/invalid-verification-code':
      return 'That 6-digit code does not match. Double-check the text message and try again.';
    case 'auth/code-expired':
      return 'That verification code expired. Tap "Resend code" to get a new one.';
    case 'auth/session-expired':
      return 'That verification session expired. Please request a fresh 6-digit code.';
    case 'auth/requires-recent-login':
      return 'For security, sign out and sign back in, then link your phone number.';
    case 'auth/captcha-check-failed':
      return 'Security verification failed. Refresh the page and try again.';
    case 'auth/quota-exceeded':
      return 'Too many text codes requested recently. Please wait a bit and try again.';
    case 'auth/too-many-requests':
      return 'Too many attempts. Please wait a minute and try again.';
    default: {
      const msg = err instanceof Error ? err.message : '';
      return msg && !msg.includes('<html') ? msg : fallback;
    }
  }
}

export const FamilyCircleModal: React.FC<FamilyCircleModalProps> = ({
  open,
  onClose,
  circle,
  currentUid,
  currentDisplayName,
  currentRole,
  members,
  invites,
  isAppOwner = false,
  approvedFamily = [],
  currentUserPhone = null,
  hasEmailProvider = false,
  onPhoneLinked,
}) => {
  const [inviteMethod, setInviteMethod] = useState<'email' | 'phone'>('email');
  const [inviteEmail, setInviteEmail] = useState('');
  const [invitePhone, setInvitePhone] = useState('');
  const [inviteRole, setInviteRole] = useState<'caregiver' | 'viewer'>('caregiver');
  const [sending, setSending] = useState(false);
  const [approveMethod, setApproveMethod] = useState<'email' | 'phone'>('email');
  const [approveValue, setApproveValue] = useState('');
  const [approveNote, setApproveNote] = useState('');
  const [approving, setApproving] = useState(false);
  const [linkPhoneInput, setLinkPhoneInput] = useState('');
  const [linkCodeInput, setLinkCodeInput] = useState('');
  const [linkCodeSentTo, setLinkCodeSentTo] = useState<string | null>(null);
  const [sendingLinkCode, setSendingLinkCode] = useState(false);
  const [verifyingLinkCode, setVerifyingLinkCode] = useState(false);
  const [unlinkingPhone, setUnlinkingPhone] = useState(false);
  const [linkError, setLinkError] = useState<string | null>(null);
  const [linkSuccess, setLinkSuccess] = useState<string | null>(null);
  const [confirmingReset, setConfirmingReset] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const linkRecaptchaHostRef = useRef<HTMLDivElement | null>(null);
  const linkRecaptchaRef = useRef<RecaptchaVerifier | null>(null);
  const linkConfirmationRef = useRef<ConfirmationResult | null>(null);

  const clearLinkRecaptcha = useCallback(() => {
    if (linkRecaptchaRef.current) {
      try {
        linkRecaptchaRef.current.clear();
      } catch {
        // ignore if already unmounted
      }
      linkRecaptchaRef.current = null;
    }
    if (linkRecaptchaHostRef.current) {
      linkRecaptchaHostRef.current.replaceChildren();
    }
  }, []);

  useEffect(() => {
    if (!open) {
      clearLinkRecaptcha();
      linkConfirmationRef.current = null;
      setLinkCodeSentTo(null);
      setLinkCodeInput('');
      setLinkError(null);
      setLinkSuccess(null);
    }
    return () => {
      clearLinkRecaptcha();
    };
  }, [open, clearLinkRecaptcha]);

  if (!open) return null;

  const isAdmin = currentRole === 'admin';
  const pendingInvites = invites.filter((i) => i.status === 'pending');

  const handleSendInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin) return;

    setError(null);
    setSuccess(null);

    const payload: Record<string, unknown> = {
      circleId: circle.id,
      circleName: circle.name,
      patientName: circle.patientName,
      role: inviteRole,
      status: 'pending',
      createdBy: currentUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    let targetLabel = '';
    let approvedKind: 'email' | 'phone' = 'email';
    let approvedNormalized = '';
    if (inviteMethod === 'email') {
      const cleanEmail = trimTo(inviteEmail, FIELD_LIMITS.email).toLowerCase();
      if (!cleanEmail || !cleanEmail.includes('@')) {
        setError('Enter a valid email address.');
        return;
      }
      payload.invitedEmail = cleanEmail;
      targetLabel = cleanEmail;
      approvedKind = 'email';
      approvedNormalized = cleanEmail;
    } else {
      const e164 = normalizePhoneToE164(invitePhone);
      if (!e164) {
        setError('Enter a valid US mobile number (10 digits, e.g. 714-555-1234).');
        return;
      }
      payload.invitedPhone = e164;
      targetLabel = formatPhoneDisplay(e164);
      approvedKind = 'phone';
      approvedNormalized = e164;
    }

    setSending(true);

    const inviteRef = doc(collection(db, 'invites'));
    try {
      if (isAppOwner) {
        const entryId = await getApprovedEntryId(approvedKind, approvedNormalized);
        const alreadyApproved = approvedFamily.some((entry) => entry.id === entryId);
        if (!alreadyApproved) {
          const batch = writeBatch(db);
          batch.set(inviteRef, payload);
          batch.set(doc(db, 'approvedFamily', entryId), {
            kind: approvedKind,
            value: approvedNormalized,
            addedBy: currentUid,
            createdAt: serverTimestamp(),
          });
          await batch.commit();
        } else {
          await setDoc(inviteRef, payload);
        }
      } else {
        await setDoc(inviteRef, payload);
      }
      if (inviteMethod === 'email') {
        setInviteEmail('');
        setSuccess(
          `Invite created${isAppOwner ? ' & approved for app access' : ''} for ${targetLabel}. When they sign in to KinCare with that verified email, the invitation appears automatically.`
        );
      } else {
        setInvitePhone('');
        setSuccess(
          `Invite created${isAppOwner ? ' & approved for app access' : ''} for ${targetLabel}. Let them know to sign in to KinCare using "SMS Code" with that phone number—the invitation will appear automatically.`
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create invite.');
      handleFirestoreError(err, OperationType.CREATE, `invites/${inviteRef.id}`);
    } finally {
      setSending(false);
    }
  };

  const handleAddApprovedFamily = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAppOwner) return;
    setError(null);
    setSuccess(null);

    let normalized = '';
    if (approveMethod === 'email') {
      const cleanEmail = trimTo(approveValue, FIELD_LIMITS.email).toLowerCase();
      if (!cleanEmail || !cleanEmail.includes('@')) {
        setError('Enter a valid email address to approve.');
        return;
      }
      normalized = cleanEmail;
    } else {
      const e164 = normalizePhoneToE164(approveValue);
      if (!e164) {
        setError('Enter a valid US mobile number (10 digits, e.g. 714-555-1234).');
        return;
      }
      normalized = e164;
    }

    setApproving(true);
    try {
      const entryId = await getApprovedEntryId(approveMethod, normalized);
      if (approvedFamily.some((entry) => entry.id === entryId)) {
        const displayVal = approveMethod === 'email' ? normalized : formatPhoneDisplay(normalized);
        setSuccess(`${displayVal} is already on the approved family list.`);
        setApproveValue('');
        setApproveNote('');
        return;
      }
      const docPayload: Record<string, unknown> = {
        kind: approveMethod,
        value: normalized,
        addedBy: currentUid,
        createdAt: serverTimestamp(),
      };
      const cleanNote = trimTo(approveNote, 80);
      if (cleanNote) {
        docPayload.note = cleanNote;
      }
      await setDoc(doc(db, 'approvedFamily', entryId), docPayload);
      setApproveValue('');
      setApproveNote('');
      const displayVal = approveMethod === 'email' ? normalized : formatPhoneDisplay(normalized);
      setSuccess(
        `Approved ${displayVal}. They can now sign in to KinCare, join invites, or create their own Care Circle.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not approve family member.');
      handleFirestoreError(err, OperationType.CREATE, 'approvedFamily');
    } finally {
      setApproving(false);
    }
  };

  const handleRemoveApprovedFamily = async (entry: ApprovedFamilyEntry) => {
    if (!isAppOwner) return;
    setError(null);
    setSuccess(null);
    try {
      await deleteDoc(doc(db, 'approvedFamily', entry.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not remove approved access.');
      handleFirestoreError(err, OperationType.DELETE, `approvedFamily/${entry.id}`);
    }
  };

  const handleRoleChange = async (member: CircleMember, newRole: MemberRole) => {
    if (!isAdmin || member.uid === circle.ownerId) return;
    const path = `careCircles/${circle.id}/members/${member.uid}`;
    try {
      await updateDoc(doc(db, 'careCircles', circle.id, 'members', member.uid), {
        role: newRole,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update role.');
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  };

  const handleRemoveMember = async (member: CircleMember) => {
    if (!isAdmin || member.uid === circle.ownerId) return;
    const path = `careCircles/${circle.id}/members/${member.uid}`;
    try {
      await deleteDoc(doc(db, 'careCircles', circle.id, 'members', member.uid));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not remove member.');
      handleFirestoreError(err, OperationType.DELETE, path);
    }
  };

  const handleRevokeInvite = async (inviteId: string) => {
    if (!isAdmin) return;
    try {
      await updateDoc(doc(db, 'invites', inviteId), {
        status: 'revoked',
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not revoke invitation.');
      handleFirestoreError(err, OperationType.UPDATE, `invites/${inviteId}`);
    }
  };

  const handleSendLinkCode = async (rawPhone: string) => {
    setLinkError(null);
    setLinkSuccess(null);
    const e164 = normalizePhoneToE164(rawPhone);
    if (!e164) {
      setLinkError('Enter a valid US mobile number (10 digits, e.g. 714-555-1234).');
      return;
    }
    const currentUser = auth.currentUser;
    if (!currentUser) {
      setLinkError('Please sign in again before linking a phone number.');
      return;
    }
    const host = linkRecaptchaHostRef.current;
    if (!host) {
      setLinkError('Security check is still loading. Please try again.');
      return;
    }

    setSendingLinkCode(true);
    try {
      clearLinkRecaptcha();
      const mountEl = document.createElement('div');
      host.appendChild(mountEl);
      const verifier = new RecaptchaVerifier(auth, mountEl, {
        size: 'invisible',
        'expired-callback': () => {
          clearLinkRecaptcha();
        },
      });
      linkRecaptchaRef.current = verifier;
      const result = await linkWithPhoneNumber(currentUser, e164, verifier);
      linkConfirmationRef.current = result;
      setLinkCodeSentTo(e164);
      setLinkCodeInput('');
      setLinkSuccess(`We texted a 6-digit code to ${formatPhoneDisplay(e164)}.`);
    } catch (err) {
      clearLinkRecaptcha();
      linkConfirmationRef.current = null;
      setLinkError(formatLinkPhoneError(err, 'Could not send verification text message.'));
    } finally {
      setSendingLinkCode(false);
    }
  };

  const handleVerifyLinkCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setLinkError(null);
    setLinkSuccess(null);
    const cleanCode = linkCodeInput.replace(/\D/g, '');
    if (cleanCode.length !== 6) {
      setLinkError('Enter the 6-digit code from your text message.');
      return;
    }
    const confirmation = linkConfirmationRef.current;
    if (!confirmation) {
      setLinkCodeSentTo(null);
      setLinkError('That verification session expired. Please request a fresh 6-digit code.');
      return;
    }

    setVerifyingLinkCode(true);
    try {
      const cred = await confirmation.confirm(cleanCode);
      const linkedE164 =
        normalizePhoneToE164(cred.user.phoneNumber || linkCodeSentTo || '') || linkCodeSentTo;
      linkConfirmationRef.current = null;
      setLinkCodeSentTo(null);
      setLinkCodeInput('');
      setLinkPhoneInput('');
      clearLinkRecaptcha();
      if (onPhoneLinked) {
        await onPhoneLinked(linkedE164);
      }
      setLinkSuccess(
        `Linked ${formatPhoneDisplay(linkedE164 || '')} to your account. You can now sign in with SMS Code and land in this exact same account.`
      );
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code)
          : '';
      if (code === 'auth/code-expired' || code === 'auth/session-expired') {
        linkConfirmationRef.current = null;
        clearLinkRecaptcha();
      }
      setLinkError(formatLinkPhoneError(err, 'Could not verify that code. Try again or resend.'));
    } finally {
      setVerifyingLinkCode(false);
    }
  };

  const handleUnlinkPhone = async () => {
    if (!hasEmailProvider || unlinkingPhone) return;
    const currentUser = auth.currentUser;
    if (!currentUser) return;
    setLinkError(null);
    setLinkSuccess(null);
    setUnlinkingPhone(true);
    try {
      await unlink(currentUser, 'phone');
      if (onPhoneLinked) {
        await onPhoneLinked(null);
      }
      setLinkSuccess('Phone number unlinked. You can still sign in with your email or Google account.');
    } catch (err) {
      setLinkError(formatLinkPhoneError(err, 'Could not unlink phone number.'));
    } finally {
      setUnlinkingPhone(false);
    }
  };

  const handleResetData = async (reloadSample: boolean) => {
    if (!isAdmin || resetting) return;
    setResetting(true);
    setError(null);
    setSuccess(null);
    try {
      const { deletedCount, reloaded } = await resetCircleData(
        circle.id,
        currentUid,
        currentDisplayName,
        reloadSample
      );
      setConfirmingReset(false);
      setSuccess(
        reloaded
          ? `Cleared ${deletedCount} old record(s) and loaded a fresh, clean set of sample data.`
          : `Cleared ${deletedCount} record(s). This care circle is now empty and ready for fresh entries.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not reset circle records.');
    } finally {
      setResetting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/50 backdrop-blur-xs p-0 sm:p-4">
      <div className="w-full max-w-xl rounded-t-3xl sm:rounded-2xl bg-white border border-slate-200 p-5 sm:p-6 space-y-6 max-h-[90vh] overflow-y-auto overflow-x-hidden">
        <div className="w-10 h-1.5 bg-slate-200 rounded-full mx-auto sm:hidden" />

        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">
              Family Access &amp; Security
            </h2>
            <p className="text-sm text-slate-600 mt-0.5">
              {circle.name} · Patient: {circle.patientName}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close family access settings"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 flex items-start gap-3">
          <Lock className="w-4 h-4 text-teal-700 shrink-0 mt-0.5" />
          <div className="text-xs text-slate-600 leading-relaxed">
            <span className="font-semibold text-slate-900">Verified Invite-Only Privacy:</span>{' '}
            Only verified accounts explicitly invited by an Admin can access Mom&apos;s
            medications, medical history, vitals, or appointments. Revoking a member removes access
            immediately.
          </div>
        </div>

        {error && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
            {error}
          </div>
        )}
        {success && (
          <div className="rounded-xl border border-teal-200 bg-teal-50 px-4 py-3 text-sm text-teal-900">
            {success}
          </div>
        )}

        {isAdmin && (
          <form onSubmit={handleSendInvite} className="space-y-3 border-b border-slate-200 pb-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                {inviteMethod === 'email' ? (
                  <MailPlus className="w-4 h-4 text-teal-700" />
                ) : (
                  <MessageSquare className="w-4 h-4 text-teal-700" />
                )}
                Invite a Family Member
              </h3>
              <div className="inline-grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1">
                <button
                  type="button"
                  onClick={() => {
                    setInviteMethod('email');
                    setError(null);
                    setSuccess(null);
                  }}
                  className={`rounded-lg px-2.5 py-1 text-xs font-medium transition-colors min-h-[32px] ${
                    inviteMethod === 'email'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  By Email
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setInviteMethod('phone');
                    setError(null);
                    setSuccess(null);
                  }}
                  className={`rounded-lg px-2.5 py-1 text-xs font-medium transition-colors min-h-[32px] ${
                    inviteMethod === 'phone'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  By Phone (SMS)
                </button>
              </div>
            </div>
            <div className="flex flex-col sm:flex-row gap-2.5">
              {inviteMethod === 'email' ? (
                <input
                  type="email"
                  required
                  maxLength={FIELD_LIMITS.email}
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                  placeholder="sibling@example.com"
                  className="w-full min-w-0 sm:flex-1 rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none min-h-[44px]"
                />
              ) : (
                <input
                  type="tel"
                  inputMode="tel"
                  required
                  maxLength={FIELD_LIMITS.phoneNumber}
                  value={invitePhone}
                  onChange={(e) => setInvitePhone(e.target.value)}
                  placeholder="(714) 555-1234"
                  aria-label="Family member mobile phone number"
                  className="w-full min-w-0 sm:flex-1 rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none min-h-[44px]"
                />
              )}
              <select
                value={inviteRole}
                onChange={(e) => setInviteRole(e.target.value as 'caregiver' | 'viewer')}
                className="w-full sm:w-auto min-w-0 max-w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none min-h-[44px]"
              >
                <option value="caregiver">Caregiver (Can edit)</option>
                <option value="viewer">Viewer (Read-only)</option>
              </select>
              <button
                type="submit"
                disabled={sending}
                className="rounded-xl bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60 whitespace-nowrap min-h-[44px]"
              >
                {sending ? 'Inviting...' : 'Send Invite'}
              </button>
            </div>
            {inviteMethod === 'phone' && (
              <p className="text-[11px] text-slate-500 leading-relaxed">
                This adds their US mobile number to the invite list—no text is sent automatically,
                so let them know to sign in with <strong className="font-medium text-slate-700">SMS Code</strong>.
              </p>
            )}
          </form>
        )}

        <div className="space-y-3">
          <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
            <Users className="w-4 h-4 text-teal-700" />
            Active Circle Members ({members.length})
          </h3>
          <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl">
            {members.map((member) => {
              const isCircleOwner = member.uid === circle.ownerId;
              const isSelf = member.uid === currentUid;
              return (
                <div
                  key={member.uid}
                  className="p-3.5 flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-slate-900 truncate">
                      {member.displayName} {isSelf ? '(You)' : ''}
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {isCircleOwner ? 'Primary Owner' : 'Family Member'} ·{' '}
                      <span className="capitalize font-medium text-slate-700">{member.role}</span>
                    </p>
                  </div>

                  {isAdmin && !isCircleOwner && (
                    <div className="flex items-center gap-2">
                      <select
                        aria-label={`Role for ${member.displayName}`}
                        value={member.role}
                        onChange={(e) => handleRoleChange(member, e.target.value as MemberRole)}
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800 min-h-[38px]"
                      >
                        <option value="caregiver">Caregiver</option>
                        <option value="viewer">Viewer</option>
                        <option value="admin">Admin</option>
                      </select>
                      <button
                        type="button"
                        onClick={() => handleRemoveMember(member)}
                        aria-label={`Remove ${member.displayName}`}
                        className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-rose-700 hover:bg-rose-50"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {isAdmin && pendingInvites.length > 0 && (
          <div className="space-y-3">
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <Shield className="w-4 h-4 text-amber-600" />
              Pending Invitations ({pendingInvites.length})
            </h3>
            <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl">
              {pendingInvites.map((invite) => (
                <div
                  key={invite.id}
                  className="p-3.5 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-slate-900 truncate">
                      {invite.invitedEmail || formatPhoneDisplay(invite.invitedPhone)}
                    </p>
                    <p className="text-xs text-slate-500 capitalize">
                      {invite.role} · {invite.invitedPhone ? 'SMS Code' : 'Email'} · Waiting for sign-in
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleRevokeInvite(invite.id)}
                    className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-50 min-h-[38px]"
                  >
                    Revoke
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="space-y-3 border-t border-slate-200 pt-5">
          <div className="space-y-1">
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <Smartphone className="w-4 h-4 text-teal-700" />
              My Sign-In Phone Number
            </h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              Link a US mobile number to this exact account so you can sign in with either your
              email/Google account or <strong className="font-medium text-slate-800">SMS Code</strong>.
            </p>
          </div>

          {linkError && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800">
              {linkError}
            </div>
          )}
          {linkSuccess && (
            <div className="rounded-xl border border-teal-200 bg-teal-50 px-3.5 py-2.5 text-xs text-teal-900">
              {linkSuccess}
            </div>
          )}

          {currentUserPhone ? (
            <div className="rounded-xl border border-teal-200 bg-teal-50/60 p-3.5 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <CheckCircle2 className="w-4 h-4 text-teal-700 shrink-0" />
                <div className="min-w-0">
                  <p className="text-sm font-medium text-slate-900 truncate">
                    {formatPhoneDisplay(currentUserPhone)}
                  </p>
                  <p className="text-xs text-slate-600">
                    Linked to your account for SMS Code sign-in
                  </p>
                </div>
              </div>
              {hasEmailProvider && (
                <button
                  type="button"
                  disabled={unlinkingPhone}
                  onClick={handleUnlinkPhone}
                  className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-50 disabled:opacity-60 min-h-[36px]"
                >
                  {unlinkingPhone ? 'Removing...' : 'Unlink'}
                </button>
              )}
            </div>
          ) : linkCodeSentTo ? (
            <form onSubmit={handleVerifyLinkCode} className="space-y-2.5">
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  required
                  value={linkCodeInput}
                  onChange={(e) => setLinkCodeInput(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="6-digit code"
                  aria-label="6-digit verification code to link phone"
                  className="w-full min-w-0 sm:flex-1 rounded-xl border border-slate-300 px-3.5 py-2 text-center sm:text-left text-sm font-semibold tracking-[0.25em] text-slate-900 focus:border-teal-600 focus:outline-none min-h-[42px]"
                />
                <button
                  type="submit"
                  disabled={verifyingLinkCode || linkCodeInput.length !== 6}
                  className="rounded-xl bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-60 whitespace-nowrap min-h-[42px]"
                >
                  {verifyingLinkCode ? 'Linking...' : 'Verify & Link'}
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-3 text-xs">
                <button
                  type="button"
                  disabled={sendingLinkCode || verifyingLinkCode}
                  onClick={() => handleSendLinkCode(linkCodeSentTo)}
                  className="font-semibold text-teal-800 hover:text-teal-900 underline underline-offset-2 disabled:opacity-60"
                >
                  {sendingLinkCode ? 'Resending...' : 'Resend code'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    clearLinkRecaptcha();
                    linkConfirmationRef.current = null;
                    setLinkCodeSentTo(null);
                    setLinkCodeInput('');
                    setLinkError(null);
                    setLinkSuccess(null);
                  }}
                  className="font-medium text-slate-600 hover:text-slate-900"
                >
                  Cancel
                </button>
              </div>
            </form>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleSendLinkCode(linkPhoneInput);
              }}
              className="flex flex-col sm:flex-row gap-2"
            >
              <input
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                required
                maxLength={FIELD_LIMITS.phoneNumber}
                value={linkPhoneInput}
                onChange={(e) => setLinkPhoneInput(e.target.value)}
                placeholder="(714) 555-1234"
                aria-label="Mobile phone number to link to your account"
                className="w-full min-w-0 sm:flex-1 rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none min-h-[42px]"
              />
              <button
                type="submit"
                disabled={sendingLinkCode}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60 whitespace-nowrap min-h-[42px]"
              >
                <Smartphone className="w-3.5 h-3.5 shrink-0" />
                {sendingLinkCode ? 'Sending...' : 'Send Code & Link'}
              </button>
            </form>
          )}
          <div ref={linkRecaptchaHostRef} />
        </div>

        {isAppOwner && (
          <div className="space-y-3 border-t border-slate-200 pt-5">
            <div className="space-y-1">
              <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-teal-700" />
                Approved Family Access ({approvedFamily.length})
              </h3>
              <p className="text-xs text-slate-600 leading-relaxed">
                Only people on this list (plus any verified{' '}
                <strong className="font-medium text-slate-800">@mohmand.com</strong> email) can
                access KinCare, scan bottles, or create their own Care Circle. Anyone you invite
                above is automatically added here.
              </p>
            </div>

            <form onSubmit={handleAddApprovedFamily} className="space-y-2.5">
              <div className="inline-grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1">
                <button
                  type="button"
                  onClick={() => {
                    setApproveMethod('email');
                    setApproveValue('');
                    setError(null);
                  }}
                  className={`rounded-lg px-2.5 py-1 text-xs font-medium transition-colors min-h-[32px] ${
                    approveMethod === 'email'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Email
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setApproveMethod('phone');
                    setApproveValue('');
                    setError(null);
                  }}
                  className={`rounded-lg px-2.5 py-1 text-xs font-medium transition-colors min-h-[32px] ${
                    approveMethod === 'phone'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Phone (US)
                </button>
              </div>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type={approveMethod === 'email' ? 'email' : 'tel'}
                  inputMode={approveMethod === 'email' ? 'email' : 'tel'}
                  required
                  maxLength={approveMethod === 'email' ? FIELD_LIMITS.email : FIELD_LIMITS.phoneNumber}
                  value={approveValue}
                  onChange={(e) => setApproveValue(e.target.value)}
                  placeholder={approveMethod === 'email' ? 'family@example.com' : '(714) 555-1234'}
                  aria-label="Family email or phone to approve"
                  className="w-full min-w-0 sm:flex-1 rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none min-h-[42px]"
                />
                <input
                  type="text"
                  maxLength={80}
                  value={approveNote}
                  onChange={(e) => setApproveNote(e.target.value)}
                  placeholder="Label (optional)"
                  aria-label="Label for approved family member"
                  className="w-full sm:w-36 rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none min-h-[42px]"
                />
                <button
                  type="submit"
                  disabled={approving}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60 whitespace-nowrap min-h-[42px]"
                >
                  <UserCheck className="w-3.5 h-3.5 shrink-0" />
                  {approving ? 'Adding...' : 'Approve'}
                </button>
              </div>
            </form>

            {approvedFamily.length === 0 ? (
              <p className="rounded-xl border border-dashed border-slate-200 px-3.5 py-3 text-xs text-slate-500">
                No extra family members approved yet. Add any already-joined family member&apos;s
                email or phone so they keep full access to scanning and creating their own circle.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl">
                {approvedFamily.map((entry) => (
                  <div
                    key={entry.id}
                    className="p-3 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900 truncate">
                        {entry.kind === 'phone' ? formatPhoneDisplay(entry.value) : entry.value}
                      </p>
                      <p className="text-xs text-slate-500">
                        {entry.kind === 'phone' ? 'SMS Phone' : 'Email'}
                        {entry.note ? ` · ${entry.note}` : ''}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRemoveApprovedFamily(entry)}
                      aria-label={`Remove app access for ${entry.value}`}
                      className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-50 min-h-[36px] shrink-0"
                    >
                      Remove
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {isAdmin && (
          <div className="space-y-3 border-t border-slate-200 pt-5">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                <RotateCcw className="w-4 h-4 text-rose-700" />
                Clean Up &amp; Reset Care Data
              </h3>
              <p className="text-xs text-slate-600 mt-0.5">
                Clear all medications, history events, vitals, doctors, appointments, and shared
                notes in this circle. Family members and profile info remain intact.
              </p>
            </div>

            {!confirmingReset ? (
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setSuccess(null);
                  setConfirmingReset(true);
                }}
                className="inline-flex items-center justify-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2 text-xs font-semibold text-rose-800 hover:bg-rose-100 transition-colors min-h-[42px]"
              >
                <Trash2 className="w-3.5 h-3.5 shrink-0" />
                Reset Circle Data...
              </button>
            ) : (
              <div className="rounded-xl border border-rose-200 bg-rose-50/70 p-4 space-y-3">
                <p className="text-xs font-medium text-rose-900">
                  Are you sure? This permanently removes all existing care records in{' '}
                  <strong>{circle.name}</strong>.
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={resetting}
                    onClick={() => handleResetData(true)}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-rose-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-rose-800 disabled:opacity-60 min-h-[42px]"
                  >
                    <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                    {resetting ? 'Cleaning...' : 'Reset & Reload Sample Data'}
                  </button>
                  <button
                    type="button"
                    disabled={resetting}
                    onClick={() => handleResetData(false)}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-rose-300 bg-white px-3.5 py-2 text-xs font-semibold text-rose-800 hover:bg-rose-50 disabled:opacity-60 min-h-[42px]"
                  >
                    Clear All (Leave Empty)
                  </button>
                  <button
                    type="button"
                    disabled={resetting}
                    onClick={() => setConfirmingReset(false)}
                    className="rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 min-h-[42px]"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
