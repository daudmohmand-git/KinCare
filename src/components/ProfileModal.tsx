import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  linkWithPhoneNumber,
  RecaptchaVerifier,
  sendPasswordResetEmail,
  unlink,
  updateProfile,
  type ConfirmationResult,
  type User,
} from 'firebase/auth';
import {
  CheckCircle2,
  KeyRound,
  Mail,
  ShieldCheck,
  Smartphone,
  User as UserIcon,
  X,
} from 'lucide-react';
import {
  deleteField,
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  FIELD_LIMITS,
  formatPhoneDisplay,
  normalizePhoneToE164,
  trimTo,
  type MemberRole,
} from '../types/care';

interface ProfileModalProps {
  open: boolean;
  onClose: () => void;
  user: User;
  displayName: string;
  linkedPhone: string | null;
  circleId?: string | null;
  circleRole?: MemberRole;
  onPhoneChanged: (phoneE164: string | null) => void;
  onDisplayNameChanged: (newName: string) => void;
}

function formatProfileAuthError(err: unknown, fallback: string): string {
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
      return 'For security, sign out and sign back in, then try again.';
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

export const ProfileModal: React.FC<ProfileModalProps> = ({
  open,
  onClose,
  user,
  displayName,
  linkedPhone,
  circleId = null,
  circleRole = 'viewer',
  onPhoneChanged,
  onDisplayNameChanged,
}) => {
  const [nameInput, setNameInput] = useState(displayName);
  const [savingName, setSavingName] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);
  const [nameSuccess, setNameSuccess] = useState<string | null>(null);

  const [sendingReset, setSendingReset] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordSuccess, setPasswordSuccess] = useState<string | null>(null);

  const [linkPhoneInput, setLinkPhoneInput] = useState('');
  const [linkCodeInput, setLinkCodeInput] = useState('');
  const [linkCodeSentTo, setLinkCodeSentTo] = useState<string | null>(null);
  const [sendingLinkCode, setSendingLinkCode] = useState(false);
  const [verifyingLinkCode, setVerifyingLinkCode] = useState(false);
  const [unlinkingPhone, setUnlinkingPhone] = useState(false);
  const [linkError, setLinkError] = useState<string | null>(null);
  const [linkSuccess, setLinkSuccess] = useState<string | null>(null);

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
    if (open) {
      setNameInput(displayName);
      setNameError(null);
      setNameSuccess(null);
      setPasswordError(null);
      setPasswordSuccess(null);
    } else {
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
  }, [open, displayName, clearLinkRecaptcha]);

  if (!open) return null;

  const hasEmail = Boolean(user.email);
  const providerIds = new Set(user.providerData.map((p) => p.providerId));
  const connectedMethods: string[] = [];
  if (providerIds.has('google.com')) connectedMethods.push('Google');
  if (providerIds.has('password')) connectedMethods.push('Email / Password');
  if (linkedPhone || providerIds.has('phone')) connectedMethods.push('SMS Code');

  const handleSaveName = async (e: React.FormEvent) => {
    e.preventDefault();
    setNameError(null);
    setNameSuccess(null);
    const cleaned = trimTo(nameInput, FIELD_LIMITS.displayName);
    if (!cleaned) {
      setNameError('Enter a display name.');
      return;
    }

    setSavingName(true);
    try {
      await updateProfile(user, { displayName: cleaned });
      const userRef = doc(db, 'users', user.uid);
      const userSnap = await getDoc(userRef);
      if (userSnap.exists()) {
        await updateDoc(userRef, {
          displayName: cleaned,
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(userRef, {
          uid: user.uid,
          displayName: cleaned,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      if (circleId && circleRole === 'admin') {
        const memberRef = doc(db, 'careCircles', circleId, 'members', user.uid);
        const memberSnap = await getDoc(memberRef);
        if (memberSnap.exists()) {
          await updateDoc(memberRef, { displayName: cleaned });
        }
      }

      onDisplayNameChanged(cleaned);
      setNameSuccess('Display name updated.');
    } catch (err) {
      setNameError(formatProfileAuthError(err, 'Could not update your display name.'));
      handleFirestoreError(err, OperationType.UPDATE, `users/${user.uid}`);
    } finally {
      setSavingName(false);
    }
  };

  const handleSendPasswordReset = async () => {
    if (!user.email) return;
    setPasswordError(null);
    setPasswordSuccess(null);
    setSendingReset(true);
    try {
      await sendPasswordResetEmail(auth, user.email);
      setPasswordSuccess(
        `Sent a password link to ${user.email}. Open it to set or update your password.`
      );
    } catch (err) {
      setPasswordError(formatProfileAuthError(err, 'Could not send password email.'));
    } finally {
      setSendingReset(false);
    }
  };

  const syncPrivatePhone = async (phoneE164: string | null) => {
    const privateRef = doc(db, 'users', user.uid, 'private', 'info');
    const privateSnap = await getDoc(privateRef);
    if (privateSnap.exists()) {
      await updateDoc(privateRef, {
        phoneNumber: phoneE164 ? phoneE164 : deleteField(),
        updatedAt: serverTimestamp(),
      });
    } else if (phoneE164 || user.email) {
      const payload: Record<string, unknown> = {
        uid: user.uid,
        updatedAt: serverTimestamp(),
      };
      if (user.email) payload.email = trimTo(user.email.toLowerCase(), FIELD_LIMITS.email);
      if (phoneE164) payload.phoneNumber = phoneE164;
      await setDoc(privateRef, payload);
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
      setLinkError(formatProfileAuthError(err, 'Could not send verification text message.'));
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
      await syncPrivatePhone(linkedE164);
      onPhoneChanged(linkedE164);
      setLinkSuccess(
        `Linked ${formatPhoneDisplay(linkedE164 || '')}. You can now sign in with SMS Code and land in this exact same account.`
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
      setLinkError(formatProfileAuthError(err, 'Could not verify that code. Try again or resend.'));
    } finally {
      setVerifyingLinkCode(false);
    }
  };

  const handleUnlinkPhone = async () => {
    if (!hasEmail || unlinkingPhone) return;
    const currentUser = auth.currentUser;
    if (!currentUser) return;
    setLinkError(null);
    setLinkSuccess(null);
    setUnlinkingPhone(true);
    try {
      await unlink(currentUser, 'phone');
      await syncPrivatePhone(null);
      onPhoneChanged(null);
      setLinkSuccess(
        'Phone number unlinked. You can still sign in with your email or Google account.'
      );
    } catch (err) {
      setLinkError(formatProfileAuthError(err, 'Could not unlink phone number.'));
    } finally {
      setUnlinkingPhone(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/50 backdrop-blur-xs p-0 sm:p-4"
      role="presentation"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="profile-modal-title"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg rounded-t-3xl sm:rounded-2xl bg-white border border-slate-200 p-5 sm:p-6 space-y-6 max-h-[90vh] overflow-y-auto overflow-x-hidden"
      >
        <div className="w-10 h-1.5 bg-slate-200 rounded-full mx-auto sm:hidden" />

        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-2xl bg-teal-50 border border-teal-100 text-teal-700 flex items-center justify-center shrink-0">
              <UserIcon className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 id="profile-modal-title" className="text-lg font-semibold text-slate-900">
                My Profile &amp; Sign-In
              </h2>
              <p className="text-xs text-slate-600 truncate">
                {user.email || formatPhoneDisplay(linkedPhone || '') || 'Personal account settings'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close profile settings"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Display Name */}
        <form onSubmit={handleSaveName} className="space-y-3 border-b border-slate-200 pb-5">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Display Name</h3>
            <p className="text-xs text-slate-600 mt-0.5">
              How your name appears to family members on notes, vitals, and logs.
            </p>
          </div>
          {nameError && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800">
              {nameError}
            </div>
          )}
          {nameSuccess && (
            <div className="rounded-xl border border-teal-200 bg-teal-50 px-3.5 py-2.5 text-xs text-teal-900">
              {nameSuccess}
            </div>
          )}
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              required
              maxLength={FIELD_LIMITS.displayName}
              value={nameInput}
              onChange={(e) => setNameInput(e.target.value)}
              placeholder="Your name"
              aria-label="Display name"
              className="w-full min-w-0 sm:flex-1 rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none min-h-[42px]"
            />
            <button
              type="submit"
              disabled={savingName || trimTo(nameInput, FIELD_LIMITS.displayName) === displayName}
              className="rounded-xl bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-50 whitespace-nowrap min-h-[42px]"
            >
              {savingName ? 'Saving...' : 'Save Name'}
            </button>
          </div>
        </form>

        {/* Email & Sign-In Methods */}
        <div className="space-y-3 border-b border-slate-200 pb-5">
          <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-teal-700" />
            Login &amp; Credentials
          </h3>

          <div className="rounded-xl border border-slate-200 bg-slate-50/70 divide-y divide-slate-200">
            <div className="p-3.5 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <Mail className="w-4 h-4 text-slate-500 shrink-0" />
                <div className="min-w-0">
                  <p className="text-xs font-medium text-slate-500">Email</p>
                  <p className="text-sm font-medium text-slate-900 truncate">
                    {user.email || 'No email linked'}
                  </p>
                </div>
              </div>
              {user.email && user.emailVerified && (
                <span className="text-xs font-medium text-teal-800 shrink-0">Verified</span>
              )}
            </div>

            <div className="p-3.5 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <KeyRound className="w-4 h-4 text-slate-500 shrink-0" />
                <div className="min-w-0">
                  <p className="text-xs font-medium text-slate-500">Password</p>
                  <p className="text-xs text-slate-700">
                    {hasEmail
                      ? 'Set or reset your password by email'
                      : 'Sign in with SMS Code (no password)'}
                  </p>
                </div>
              </div>
              {hasEmail && (
                <button
                  type="button"
                  disabled={sendingReset}
                  onClick={handleSendPasswordReset}
                  className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-60 min-h-[36px] whitespace-nowrap"
                >
                  {sendingReset ? 'Sending...' : 'Set / Reset Password'}
                </button>
              )}
            </div>
          </div>

          {passwordError && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800">
              {passwordError}
            </div>
          )}
          {passwordSuccess && (
            <div className="rounded-xl border border-teal-200 bg-teal-50 px-3.5 py-2.5 text-xs text-teal-900">
              {passwordSuccess}
            </div>
          )}

          {connectedMethods.length > 0 && (
            <p className="text-xs text-slate-500">
              Connected sign-in methods:{' '}
              <span className="font-medium text-slate-700">{connectedMethods.join(' · ')}</span>
            </p>
          )}
        </div>

        {/* Linked Phone Number */}
        <div className="space-y-3">
          <div className="space-y-1">
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <Smartphone className="w-4 h-4 text-teal-700" />
              Linked Mobile Phone
            </h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              Attach a US mobile number to this account so you can sign in with either your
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

          {linkedPhone ? (
            <div className="rounded-xl border border-teal-200 bg-teal-50/60 p-3.5 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <CheckCircle2 className="w-4 h-4 text-teal-700 shrink-0" />
                <div className="min-w-0">
                  <p className="text-sm font-medium text-slate-900 truncate">
                    {formatPhoneDisplay(linkedPhone)}
                  </p>
                  <p className="text-xs text-slate-600">
                    Linked for SMS Code sign-in
                  </p>
                </div>
              </div>
              {hasEmail && (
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
      </div>
    </div>
  );
};
