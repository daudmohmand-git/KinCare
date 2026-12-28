import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  isSignInWithEmailLink,
  onAuthStateChanged,
  RecaptchaVerifier,
  sendEmailVerification,
  sendPasswordResetEmail,
  sendSignInLinkToEmail,
  signInWithEmailAndPassword,
  signInWithEmailLink,
  signInWithPhoneNumber,
  signInWithPopup,
  signOut,
  updateProfile,
  type ConfirmationResult,
  type User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import {
  BellRing,
  Calendar,
  FileHeart,
  LayoutDashboard,
  LogOut,
  Menu,
  NotebookPen,
  Pill,
  Plus,
  ShieldAlert,
  Stethoscope,
  Type,
  UserCircle2,
  Users,
  X,
} from 'lucide-react';
import {
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
} from './lib/firebase';
import {
  FIELD_LIMITS,
  formatPhoneDisplay,
  isDoctorContact,
  normalizePhoneToE164,
  trimTo,
  type Appointment,
  type CareCircle,
  type CareContact,
  type CareNote,
  type CircleInvite,
  type CircleMember,
  type MedicalEvent,
  type Medication,
  type PrivateCareNote,
  type ScannedBottleResult,
  type UserMembership,
  type VitalReading,
} from './types/care';
import {
  AccessRestrictedScreen,
  AuthScreen,
  CircleOnboarding,
  VerifyEmailScreen,
} from './components/AuthGate';
import { BottleScannerModal } from './components/BottleScannerModal';
import { TodayDashboardView } from './components/TodayDashboardView';
import { MedicationsView } from './components/MedicationsView';
import { MedicalHistoryView } from './components/MedicalHistoryView';
import { JournalVitalsView } from './components/JournalVitalsView';
import { AppointmentsView } from './components/AppointmentsView';
import { DoctorsView } from './components/DoctorsView';
import { EmergencyCardView } from './components/EmergencyCardView';
import { FamilyCircleModal } from './components/FamilyCircleModal';
import { ProfileModal } from './components/ProfileModal';
import { OfflineIndicator, PWAInstallButton } from './components/PWAControls';
import { useAppointmentReminders } from './hooks/useAppointmentReminders';
import { seedSampleCircleData } from './lib/sampleData';
import {
  checkIsApprovedFamily,
  isAppOwnerUser,
  type ApprovedFamilyEntry,
} from './lib/allowlist';
import {
  readDisplayPrefs,
  saveDisplayPrefs,
  type DisplayPrefs,
  type TextSize,
} from './lib/displayPrefs';

type ActiveTab =
  | 'today'
  | 'meds'
  | 'history'
  | 'journal'
  | 'appointments'
  | 'doctors'
  | 'emergency';

const EMAIL_LINK_STORAGE_KEY = 'kincare_email_for_signin';

function formatAuthError(err: unknown, fallback: string): string {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code)
      : '';
  switch (code) {
    case 'auth/operation-not-allowed':
      return 'This sign-in method is not enabled yet. Check Firebase Console → Authentication → Sign-in method.';
    case 'auth/invalid-email':
      return 'Please enter a valid email address.';
    case 'auth/invalid-phone-number':
      return 'Please enter a valid US mobile number (10 digits, e.g. 714-555-1234).';
    case 'auth/invalid-verification-code':
      return 'That 6-digit code does not match. Double-check the text message and try again.';
    case 'auth/code-expired':
      return 'That verification code expired. Tap "Resend code" to get a new one.';
    case 'auth/session-expired':
      return 'That sign-in session expired. Please request a fresh 6-digit code.';
    case 'auth/captcha-check-failed':
      return 'Security verification failed. Refresh the page and try sending the code again.';
    case 'auth/quota-exceeded':
      return 'Too many text codes requested recently. Please wait a bit and try again.';
    case 'auth/missing-phone-number':
      return 'Please enter your mobile phone number.';
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Incorrect email or password. If you previously signed in with an email link, tap "Forgot or set password?" below to create a password.';
    case 'auth/email-already-in-use':
      return 'An account already exists with this email. Switch to Sign in, or tap "Forgot or set password?" to set a password.';
    case 'auth/weak-password':
      return 'Please choose a password with at least 8 characters.';
    case 'auth/invalid-action-code':
    case 'auth/expired-action-code':
      return 'This sign-in link has expired or was already used. Request a new link below.';
    case 'auth/unauthorized-domain':
      return 'This domain is not authorized for Firebase sign-in yet. Add it under Firebase Console → Authentication → Settings → Authorized domains.';
    case 'auth/too-many-requests':
      return 'Too many attempts. Please wait a minute and try again.';
    case 'auth/popup-closed-by-user':
      return 'Google Sign-In was cancelled.';
    case 'auth/blocking-function-error-response': {
      const raw = err instanceof Error ? err.message : '';
      const lower = raw.toLowerCase();
      if (lower.includes('invite-only') || lower.includes('permission-denied')) {
        return 'KinCare is invite-only for family members. Ask a family admin to approve or invite your email or phone number first.';
      }
      if (!raw || raw.includes('<html') || raw.includes('<!DOCTYPE') || raw.includes('403 Forbidden')) {
        return 'Sign-up could not be verified right now. Please try again in a moment or ask a family admin for help.';
      }
      return raw.replace(/^Firebase:\s*/i, '').replace(/\s*\(auth\/[^)]+\)\.?$/i, '').trim() || fallback;
    }
    case 'auth/internal-error': {
      const raw = err instanceof Error ? err.message : '';
      if (raw.toLowerCase().includes('invite-only')) {
        return 'KinCare is invite-only for family members. Ask a family admin to approve or invite your email or phone number first.';
      }
      return 'Sign-up verification is temporarily unavailable. Please try again shortly or ask a family admin for help.';
    }
    default: {
      const raw = err instanceof Error ? err.message : '';
      if (
        !raw ||
        raw.includes('<html') ||
        raw.includes('<!DOCTYPE') ||
        raw.includes('HTTP Cloud Function returned an error')
      ) {
        return fallback;
      }
      return raw;
    }
  }
}

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [linkedPhone, setLinkedPhone] = useState<string | null>(null);
  const [displayNameOverride, setDisplayNameOverride] = useState<string | null>(null);
  const [emailVerified, setEmailVerified] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [passwordSubmitting, setPasswordSubmitting] = useState(false);
  const [sendingEmailLink, setSendingEmailLink] = useState(false);
  const [emailLinkSentTo, setEmailLinkSentTo] = useState<string | null>(null);
  const [needsEmailForLink, setNeedsEmailForLink] = useState(false);
  const [completingEmailLink, setCompletingEmailLink] = useState(false);
  const [sendingPhoneCode, setSendingPhoneCode] = useState(false);
  const [phoneCodeSentTo, setPhoneCodeSentTo] = useState<string | null>(null);
  const [verifyingPhoneCode, setVerifyingPhoneCode] = useState(false);
  const [checkingVerification, setCheckingVerification] = useState(false);
  const [resendingVerification, setResendingVerification] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [displayPrefs, setDisplayPrefs] = useState<DisplayPrefs>(() => readDisplayPrefs());
  const emailLinkCheckedRef = useRef(false);
  const recaptchaRef = useRef<RecaptchaVerifier | null>(null);
  const confirmationResultRef = useRef<ConfirmationResult | null>(null);

  const updateDisplayPrefs = (patch: Partial<DisplayPrefs>) => {
    setDisplayPrefs((prev) => {
      const next: DisplayPrefs = { ...prev, ...patch };
      saveDisplayPrefs(next);
      return next;
    });
  };

  const [memberships, setMemberships] = useState<UserMembership[]>([]);
  const [membershipsLoaded, setMembershipsLoaded] = useState(false);
  const [pendingInvites, setPendingInvites] = useState<CircleInvite[]>([]);
  const [activeCircleId, setActiveCircleId] = useState<string | null>(null);
  const [isApprovedFamily, setIsApprovedFamily] = useState(false);
  const [approvedChecked, setApprovedChecked] = useState(false);
  const [checkingAccess, setCheckingAccess] = useState(false);
  const [approvedFamilyList, setApprovedFamilyList] = useState<ApprovedFamilyEntry[]>([]);
  const [showOnboardingOverlay, setShowOnboardingOverlay] = useState(false);

  const [circle, setCircle] = useState<CareCircle | null>(null);
  const [members, setMembers] = useState<CircleMember[]>([]);
  const [circleInvites, setCircleInvites] = useState<CircleInvite[]>([]);
  const [medications, setMedications] = useState<Medication[]>([]);
  const [medicalEvents, setMedicalEvents] = useState<MedicalEvent[]>([]);
  const [vitals, setVitals] = useState<VitalReading[]>([]);
  const [careContacts, setCareContacts] = useState<CareContact[]>([]);
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [sharedNotes, setSharedNotes] = useState<CareNote[]>([]);
  const [privateNotes, setPrivateNotes] = useState<PrivateCareNote[]>([]);

  const [activeTab, setActiveTab] = useState<ActiveTab>('today');
  const [journalFocusRequest, setJournalFocusRequest] = useState<{
    subTab: 'notes' | 'vitals';
    openModal?: boolean;
    nonce: number;
  } | null>(null);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [familyModalOpen, setFamilyModalOpen] = useState(false);
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmSignOutOpen, setConfirmSignOutOpen] = useState(false);
  const [scannedPrefill, setScannedPrefill] = useState<ScannedBottleResult | null>(null);
  const [prefillDoctorForAppt, setPrefillDoctorForAppt] = useState<CareContact | null>(null);
  const [seedingSampleData, setSeedingSampleData] = useState(false);
  const [samplePromptDismissed, setSamplePromptDismissed] = useState(false);
  const seedingSampleRef = useRef(false);
  const [loadedFlags, setLoadedFlags] = useState({
    meds: false,
    events: false,
    vitals: false,
    appts: false,
  });

  const clearRecaptcha = useCallback(() => {
    if (recaptchaRef.current) {
      try {
        recaptchaRef.current.clear();
      } catch {
        // ignore errors if container already unmounted
      }
      recaptchaRef.current = null;
    }
    const container = document.getElementById('kincare-recaptcha-container');
    if (container) {
      container.replaceChildren();
    }
  }, []);

  useEffect(() => {
    return () => {
      clearRecaptcha();
    };
  }, [clearRecaptcha]);

  // Sync user profile & PII doc once per sign-in
  const ensureUserProfile = useCallback(async (u: User) => {
    const displayName = trimTo(
      u.displayName ||
        u.email?.split('@')[0] ||
        formatPhoneDisplay(u.phoneNumber || '') ||
        'Family Caregiver',
      FIELD_LIMITS.displayName
    );
    const email = trimTo((u.email || '').toLowerCase(), FIELD_LIMITS.email);
    const phoneNumber = u.phoneNumber ? normalizePhoneToE164(u.phoneNumber) : null;

    try {
      const userRef = doc(db, 'users', u.uid);
      const userSnap = await getDoc(userRef);
      if (!userSnap.exists()) {
        await setDoc(userRef, {
          uid: u.uid,
          displayName,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      if (email || phoneNumber) {
        const privateRef = doc(db, 'users', u.uid, 'private', 'info');
        const privateSnap = await getDoc(privateRef);
        if (!privateSnap.exists()) {
          const payload: Record<string, unknown> = {
            uid: u.uid,
            updatedAt: serverTimestamp(),
          };
          if (email) payload.email = email;
          if (phoneNumber) payload.phoneNumber = phoneNumber;
          await setDoc(privateRef, payload);
        }
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `users/${u.uid}`);
    }
  }, []);

  const lastUidRef = useRef<string | null>(null);

  const resetCircleData = useCallback(() => {
    setCircle(null);
    setMembers([]);
    setCircleInvites([]);
    setMedications([]);
    setMedicalEvents([]);
    setVitals([]);
    setCareContacts([]);
    setAppointments([]);
    setSharedNotes([]);
    setPrivateNotes([]);
    setLoadedFlags({ meds: false, events: false, vitals: false, appts: false });
    setScannedPrefill(null);
    setPrefillDoctorForAppt(null);
    setJournalFocusRequest(null);
    setScannerOpen(false);
    setFamilyModalOpen(false);
    setMenuOpen(false);
    setConfirmSignOutOpen(false);
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      const prevUid = lastUidRef.current;
      const nextUid = nextUser?.uid ?? null;
      const accountChanged = prevUid !== nextUid;
      lastUidRef.current = nextUid;

      if (accountChanged) {
        setMemberships([]);
        setMembershipsLoaded(false);
        setPendingInvites([]);
        setActiveCircleId(null);
        setIsApprovedFamily(false);
        setApprovedChecked(false);
        setApprovedFamilyList([]);
        setShowOnboardingOverlay(false);
        setActiveTab('today');
        resetCircleData();
      }

      const isVerified = Boolean(nextUser?.emailVerified || nextUser?.phoneNumber);
      setUser(nextUser);
      setLinkedPhone(nextUser?.phoneNumber || null);
      setDisplayNameOverride(nextUser?.displayName || null);
      setEmailVerified(isVerified);
      setAuthReady(true);

      if (nextUser) {
        confirmationResultRef.current = null;
        setPhoneCodeSentTo(null);
        clearRecaptcha();
      }

      if (!nextUser || !isVerified) {
        if (!accountChanged) {
          setMemberships([]);
          setMembershipsLoaded(false);
          setPendingInvites([]);
          setActiveCircleId(null);
          setIsApprovedFamily(false);
          setApprovedChecked(false);
          setApprovedFamilyList([]);
          setShowOnboardingOverlay(false);
          resetCircleData();
        }
      }
    });
    return unsub;
  }, [resetCircleData, clearRecaptcha]);

  const refreshApprovalStatus = useCallback(async (u: User) => {
    setCheckingAccess(true);
    try {
      const ok = await checkIsApprovedFamily(u);
      setIsApprovedFamily(ok);
    } finally {
      setApprovedChecked(true);
      setCheckingAccess(false);
    }
  }, []);

  // Check whether verified user is owner or in /approvedFamily
  useEffect(() => {
    if (!authReady || !user || !emailVerified) return;
    let cancelled = false;
    setApprovedChecked(false);
    checkIsApprovedFamily(user).then((ok) => {
      if (cancelled) return;
      setIsApprovedFamily(ok);
      setApprovedChecked(true);
    });
    return () => {
      cancelled = true;
    };
  }, [authReady, user, emailVerified]);

  // Only sync user profile/private PII doc for approved family, active members, or invited users
  useEffect(() => {
    if (!authReady || !user || !emailVerified) return;
    if (isApprovedFamily || memberships.length > 0 || pendingInvites.length > 0) {
      ensureUserProfile(user);
    }
  }, [
    authReady,
    user,
    emailVerified,
    isApprovedFamily,
    memberships.length,
    pendingInvites.length,
    ensureUserProfile,
  ]);

  // Owner-only live subscription to /approvedFamily allowlist
  useEffect(() => {
    if (!authReady || !user || !isAppOwnerUser(user)) {
      setApprovedFamilyList([]);
      return;
    }
    const unsub = onSnapshot(
      query(collection(db, 'approvedFamily'), limit(100)),
      (snap) => {
        const rows: ApprovedFamilyEntry[] = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<ApprovedFamilyEntry, 'id'>),
        }));
        rows.sort((a, b) => a.value.localeCompare(b.value));
        setApprovedFamilyList(rows);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'approvedFamily')
    );
    return unsub;
  }, [authReady, user, emailVerified]);

  // Complete passwordless email sign-in link on redirect back into the app
  useEffect(() => {
    if (emailLinkCheckedRef.current) return;
    emailLinkCheckedRef.current = true;
    const href = window.location.href;
    if (!isSignInWithEmailLink(auth, href)) return;

    let savedEmail: string | null = null;
    try {
      savedEmail = window.localStorage.getItem(EMAIL_LINK_STORAGE_KEY);
    } catch {
      savedEmail = null;
    }

    if (!savedEmail) {
      setNeedsEmailForLink(true);
      return;
    }

    setCompletingEmailLink(true);
    setAuthError(null);
    signInWithEmailLink(auth, savedEmail, href)
      .then(() => {
        try {
          window.localStorage.removeItem(EMAIL_LINK_STORAGE_KEY);
        } catch {
          // ignore storage cleanup errors
        }
        window.history.replaceState({}, document.title, window.location.pathname);
      })
      .catch((err) => {
        setAuthError(
          formatAuthError(err, 'Could not complete email sign-in. Request a new link.')
        );
        window.history.replaceState({}, document.title, window.location.pathname);
      })
      .finally(() => {
        setCompletingEmailLink(false);
      });
  }, []);

  useEffect(() => {
    if (!menuOpen && !confirmSignOutOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMenuOpen(false);
        setConfirmSignOutOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [menuOpen, confirmSignOutOpen]);

  // Sync per-user, per-circle dismissal of the sample data prompt
  useEffect(() => {
    if (!user?.uid || !activeCircleId) {
      setSamplePromptDismissed(false);
      return;
    }
    try {
      const key = `kincare_hide_sample_data_${user.uid}_${activeCircleId}`;
      setSamplePromptDismissed(window.localStorage.getItem(key) === '1');
    } catch {
      setSamplePromptDismissed(false);
    }
  }, [user?.uid, activeCircleId]);

  // Listen to user's memberships & pending invites once email is verified
  useEffect(() => {
    if (!authReady || !user || !emailVerified) return;
    const uid = user.uid;
    const userEmail = (user.email || '').toLowerCase();

    const membershipsPath = `users/${uid}/memberships`;
    const unsubMemberships = onSnapshot(
      query(collection(db, 'users', uid, 'memberships'), limit(20)),
      (snap) => {
        if (snap.metadata.hasPendingWrites) return;
        const rows: UserMembership[] = snap.docs.map((d) => ({
          circleId: d.id,
          ...(d.data() as Omit<UserMembership, 'circleId'>),
        }));
        setMemberships(rows);
        setMembershipsLoaded(true);
        setActiveCircleId((prev) => {
          if (prev && rows.some((r) => r.circleId === prev)) return prev;
          return rows[0]?.circleId || null;
        });
      },
      (err) => handleFirestoreError(err, OperationType.LIST, membershipsPath)
    );

    let emailInvites: CircleInvite[] = [];
    let phoneInvites: CircleInvite[] = [];
    const emitMergedInvites = () => {
      const seen = new Set<string>();
      const merged: CircleInvite[] = [];
      for (const inv of [...emailInvites, ...phoneInvites]) {
        if (inv.status === 'pending' && !seen.has(inv.id)) {
          seen.add(inv.id);
          merged.push(inv);
        }
      }
      setPendingInvites(merged);
    };

    let unsubEmailInvites = () => {};
    if (userEmail && user.emailVerified) {
      unsubEmailInvites = onSnapshot(
        query(
          collection(db, 'invites'),
          where('invitedEmail', '==', userEmail),
          limit(20)
        ),
        (snap) => {
          emailInvites = snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<CircleInvite, 'id'>),
          }));
          emitMergedInvites();
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'invites')
      );
    }

    const userPhone = user.phoneNumber ? normalizePhoneToE164(user.phoneNumber) : null;
    let unsubPhoneInvites = () => {};
    if (userPhone) {
      unsubPhoneInvites = onSnapshot(
        query(
          collection(db, 'invites'),
          where('invitedPhone', '==', userPhone),
          limit(20)
        ),
        (snap) => {
          phoneInvites = snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<CircleInvite, 'id'>),
          }));
          emitMergedInvites();
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'invites')
      );
    }

    return () => {
      unsubMemberships();
      unsubEmailInvites();
      unsubPhoneInvites();
    };
  }, [authReady, user, emailVerified]);

  // Listen to active Care Circle & all care subcollections after verifying server membership
  useEffect(() => {
    resetCircleData();
    if (!authReady || !user || !emailVerified || !activeCircleId) return;
    const cid = activeCircleId;
    const uid = user.uid;
    let cancelled = false;
    const unsubscribers: Array<() => void> = [];

    const verifyAndSubscribe = async () => {
      try {
        const memberSnap = await getDoc(doc(db, 'careCircles', cid, 'members', uid));
        if (cancelled) return;

        if (!memberSnap.exists()) {
          await deleteDoc(doc(db, 'users', uid, 'memberships', cid));
          return;
        }
      } catch (err) {
        if (!cancelled) {
          handleFirestoreError(err, OperationType.GET, `careCircles/${cid}/members/${uid}`);
        }
        return;
      }

      if (cancelled) return;

      unsubscribers.push(
        onSnapshot(
          doc(db, 'careCircles', cid),
          (snap) => {
            if (snap.exists()) {
              setCircle({
                id: snap.id,
                ...(snap.data() as Omit<CareCircle, 'id'>),
              });
            } else {
              setCircle(null);
            }
          },
          (err) => handleFirestoreError(err, OperationType.GET, `careCircles/${cid}`)
        )
      );

      unsubscribers.push(
        onSnapshot(
          query(collection(db, 'careCircles', cid, 'members'), limit(50)),
          (snap) => {
            setMembers(
              snap.docs.map((d) => ({
                ...(d.data() as CircleMember),
                uid: d.id,
              }))
            );
          },
          (err) => handleFirestoreError(err, OperationType.LIST, `careCircles/${cid}/members`)
        )
      );

      unsubscribers.push(
        onSnapshot(
          query(collection(db, 'careCircles', cid, 'medications'), limit(100)),
          (snap) => {
            const list = snap.docs.map((d) => ({
              id: d.id,
              ...(d.data() as Omit<Medication, 'id'>),
            }));
            list.sort((a, b) => a.name.localeCompare(b.name));
            setMedications(list);
            setLoadedFlags((prev) => (prev.meds ? prev : { ...prev, meds: true }));
          },
          (err) => handleFirestoreError(err, OperationType.LIST, `careCircles/${cid}/medications`)
        )
      );

      unsubscribers.push(
        onSnapshot(
          query(collection(db, 'careCircles', cid, 'medicalEvents'), limit(100)),
          (snap) => {
            const list = snap.docs.map((d) => ({
              id: d.id,
              ...(d.data() as Omit<MedicalEvent, 'id'>),
            }));
            list.sort((a, b) => (b.eventDate || '').localeCompare(a.eventDate || ''));
            setMedicalEvents(list);
            setLoadedFlags((prev) => (prev.events ? prev : { ...prev, events: true }));
          },
          (err) => handleFirestoreError(err, OperationType.LIST, `careCircles/${cid}/medicalEvents`)
        )
      );

      unsubscribers.push(
        onSnapshot(
          query(collection(db, 'careCircles', cid, 'vitals'), limit(100)),
          (snap) => {
            const list = snap.docs.map((d) => ({
              id: d.id,
              ...(d.data() as Omit<VitalReading, 'id'>),
            }));
            list.sort((a, b) => b.recordedDate.localeCompare(a.recordedDate));
            setVitals(list);
            setLoadedFlags((prev) => (prev.vitals ? prev : { ...prev, vitals: true }));
          },
          (err) => handleFirestoreError(err, OperationType.LIST, `careCircles/${cid}/vitals`)
        )
      );

      unsubscribers.push(
        onSnapshot(
          query(collection(db, 'careCircles', cid, 'careContacts'), limit(100)),
          (snap) => {
            const list = snap.docs.map((d) => ({
              id: d.id,
              ...(d.data() as Omit<CareContact, 'id'>),
            }));
            list.sort((a, b) => Number(b.isEmergency) - Number(a.isEmergency));
            setCareContacts(list);
          },
          (err) => handleFirestoreError(err, OperationType.LIST, `careCircles/${cid}/careContacts`)
        )
      );

      unsubscribers.push(
        onSnapshot(
          query(collection(db, 'careCircles', cid, 'appointments'), limit(100)),
          (snap) => {
            setAppointments(
              snap.docs.map((d) => ({
                id: d.id,
                ...(d.data() as Omit<Appointment, 'id'>),
              }))
            );
            setLoadedFlags((prev) => (prev.appts ? prev : { ...prev, appts: true }));
          },
          (err) => handleFirestoreError(err, OperationType.LIST, `careCircles/${cid}/appointments`)
        )
      );

      unsubscribers.push(
        onSnapshot(
          query(collection(db, 'careCircles', cid, 'careNotes'), limit(100)),
          (snap) => {
            setSharedNotes(
              snap.docs.map((d) => ({
                id: d.id,
                ...(d.data() as Omit<CareNote, 'id'>),
              }))
            );
          },
          (err) => handleFirestoreError(err, OperationType.LIST, `careCircles/${cid}/careNotes`)
        )
      );

      unsubscribers.push(
        onSnapshot(
          query(
            collection(db, 'users', uid, 'privateNotes'),
            where('circleId', '==', cid),
            limit(100)
          ),
          (snap) => {
            setPrivateNotes(
              snap.docs.map((d) => ({
                id: d.id,
                ...(d.data() as Omit<PrivateCareNote, 'id'>),
              }))
            );
          },
          (err) => handleFirestoreError(err, OperationType.LIST, `users/${uid}/privateNotes`)
        )
      );
    };

    verifyAndSubscribe();

    return () => {
      cancelled = true;
      unsubscribers.forEach((unsub) => unsub());
    };
  }, [authReady, user, emailVerified, activeCircleId, resetCircleData]);

  const currentRole = useMemo(() => {
    if (!user) return 'viewer' as const;
    const member = members.find((m) => m.uid === user.uid);
    if (member) return member.role;
    const membership = memberships.find((m) => m.circleId === activeCircleId);
    return membership?.role || ('viewer' as const);
  }, [members, memberships, activeCircleId, user]);

  // Listen to circle invites created by this admin
  useEffect(() => {
    if (!authReady || !user || !emailVerified || !activeCircleId || currentRole !== 'admin') {
      setCircleInvites([]);
      return;
    }

    const unsub = onSnapshot(
      query(collection(db, 'invites'), where('createdBy', '==', user.uid), limit(50)),
      (snap) => {
        setCircleInvites(
          snap.docs
            .map((d) => ({
              id: d.id,
              ...(d.data() as Omit<CircleInvite, 'id'>),
            }))
            .filter((i) => i.circleId === activeCircleId)
        );
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'invites')
    );
    return unsub;
  }, [authReady, user, emailVerified, activeCircleId, currentRole]);

  const reminderScopeKey =
    user && emailVerified && activeCircleId ? `${user.uid}:${activeCircleId}` : null;
  const remindersEnabled = Boolean(
    reminderScopeKey && circle && circle.id === activeCircleId && loadedFlags.appts
  );

  const {
    permission: notificationPermission,
    requestPermission: requestNotificationPermission,
    sendTestNotification,
    activeInAppAlert,
    dismissInAppAlert,
  } = useAppointmentReminders(appointments, circle?.patientName || 'Mom', {
    scopeKey: reminderScopeKey,
    enabled: remindersEnabled,
  });

  const clearAuthMessages = () => {
    setAuthError(null);
    setAuthNotice(null);
  };

  const handleSignIn = async () => {
    setSigningIn(true);
    clearAuthMessages();
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setAuthError(
        formatAuthError(err, 'Google Sign-In was cancelled or failed.')
      );
    } finally {
      setSigningIn(false);
    }
  };

  const handleEmailPasswordSignIn = async (email: string, password: string) => {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      setAuthError('Please enter a valid email address.');
      return;
    }
    if (!password) {
      setAuthError('Please enter your password.');
      return;
    }
    setPasswordSubmitting(true);
    clearAuthMessages();
    try {
      await signInWithEmailAndPassword(auth, cleanEmail, password);
    } catch (err) {
      setAuthError(formatAuthError(err, 'Could not sign in with email and password.'));
    } finally {
      setPasswordSubmitting(false);
    }
  };

  const handleEmailPasswordSignUp = async (
    email: string,
    password: string,
    displayName: string
  ) => {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      setAuthError('Please enter a valid email address.');
      return;
    }
    if (password.length < 8) {
      setAuthError('Please choose a password with at least 8 characters.');
      return;
    }
    setPasswordSubmitting(true);
    clearAuthMessages();
    try {
      const cred = await createUserWithEmailAndPassword(auth, cleanEmail, password);
      const cleanName = trimTo(displayName, FIELD_LIMITS.displayName);
      if (cleanName) {
        await updateProfile(cred.user, { displayName: cleanName });
      }
      await sendEmailVerification(cred.user, {
        url: `${window.location.origin}${window.location.pathname}`,
      });
      setAuthNotice('Verification email sent. Check your inbox to confirm your account.');
    } catch (err) {
      setAuthError(formatAuthError(err, 'Could not create your account.'));
    } finally {
      setPasswordSubmitting(false);
    }
  };

  const handleSendPasswordReset = async (email: string) => {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      setAuthError('Enter your email address above first, then tap "Forgot or set password?".');
      return;
    }
    setPasswordSubmitting(true);
    clearAuthMessages();
    try {
      await sendPasswordResetEmail(auth, cleanEmail, {
        url: `${window.location.origin}${window.location.pathname}`,
      });
      setAuthNotice(
        `If an account exists for ${cleanEmail}, we sent a password reset link. Check your inbox (and spam folder).`
      );
    } catch (err) {
      setAuthError(formatAuthError(err, 'Could not send password reset email.'));
    } finally {
      setPasswordSubmitting(false);
    }
  };

  const handleSendEmailLink = async (email: string): Promise<boolean> => {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      setAuthError('Please enter a valid email address.');
      return false;
    }
    setSendingEmailLink(true);
    setAuthError(null);
    try {
      await sendSignInLinkToEmail(auth, cleanEmail, {
        url: `${window.location.origin}${window.location.pathname}`,
        handleCodeInApp: true,
      });
      try {
        window.localStorage.setItem(EMAIL_LINK_STORAGE_KEY, cleanEmail);
      } catch {
        // ignore storage errors; user can confirm email when opening the link
      }
      setEmailLinkSentTo(cleanEmail);
      return true;
    } catch (err) {
      setAuthError(formatAuthError(err, 'Could not send sign-in link.'));
      return false;
    } finally {
      setSendingEmailLink(false);
    }
  };

  const handleResetEmailLink = () => {
    setEmailLinkSentTo(null);
    setAuthError(null);
  };

  const handleCompleteEmailLink = async (email: string) => {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      setAuthError('Please enter the email address you used to request the link.');
      return;
    }
    setCompletingEmailLink(true);
    setAuthError(null);
    try {
      await signInWithEmailLink(auth, cleanEmail, window.location.href);
      try {
        window.localStorage.removeItem(EMAIL_LINK_STORAGE_KEY);
      } catch {
        // ignore storage cleanup errors
      }
      setNeedsEmailForLink(false);
      window.history.replaceState({}, document.title, window.location.pathname);
    } catch (err) {
      setAuthError(
        formatAuthError(err, 'Could not verify this sign-in link. Request a new link.')
      );
    } finally {
      setCompletingEmailLink(false);
    }
  };

  const handleCancelEmailLinkPrompt = () => {
    setNeedsEmailForLink(false);
    setAuthError(null);
    window.history.replaceState({}, document.title, window.location.pathname);
  };

  const handleCompletePastedEmailLink = async (email: string, pastedUrl: string) => {
    const cleanEmail = email.trim().toLowerCase();
    const cleanUrl = pastedUrl.trim();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      setAuthError('Please enter the email address that received the sign-in link.');
      return;
    }
    let parsed: URL;
    try {
      parsed = new URL(cleanUrl);
    } catch {
      setAuthError('That does not look like a valid sign-in link. Copy the full link from your email.');
      return;
    }
    const isLocalHost = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
    const isAllowedScheme =
      parsed.protocol === 'https:' || (parsed.protocol === 'http:' && isLocalHost);
    const firebaseAuthDomain = auth.app.options.authDomain;
    const isAllowedHost =
      parsed.hostname === window.location.hostname ||
      (Boolean(firebaseAuthDomain) && parsed.hostname === firebaseAuthDomain);

    if (!isAllowedScheme || !isAllowedHost || !isSignInWithEmailLink(auth, cleanUrl)) {
      setAuthError('Please paste the exact KinCare sign-in link from your email.');
      return;
    }

    setCompletingEmailLink(true);
    clearAuthMessages();
    try {
      await signInWithEmailLink(auth, cleanEmail, cleanUrl);
      try {
        window.localStorage.removeItem(EMAIL_LINK_STORAGE_KEY);
      } catch {
        // ignore storage cleanup errors
      }
      setEmailLinkSentTo(null);
    } catch (err) {
      setAuthError(
        formatAuthError(err, 'Could not verify this sign-in link. Request a new link.')
      );
    } finally {
      setCompletingEmailLink(false);
    }
  };

  const handleSendPhoneCode = async (rawPhone: string): Promise<boolean> => {
    const e164 = normalizePhoneToE164(rawPhone);
    if (!e164) {
      setAuthError('Please enter a valid US mobile number (10 digits, e.g. 714-555-1234).');
      return false;
    }

    setSendingPhoneCode(true);
    clearAuthMessages();
    try {
      clearRecaptcha();
      const host = document.getElementById('kincare-recaptcha-container');
      if (!host) {
        setAuthError('Security check is still loading. Please try again.');
        return false;
      }
      // Mount each RecaptchaVerifier on a fresh child element so Google's
      // grecaptcha widget state can never collide across retries or resends.
      const mountEl = document.createElement('div');
      host.appendChild(mountEl);
      const verifier = new RecaptchaVerifier(auth, mountEl, {
        size: 'invisible',
        'expired-callback': () => {
          clearRecaptcha();
        },
      });
      recaptchaRef.current = verifier;
      const result = await signInWithPhoneNumber(auth, e164, verifier);
      confirmationResultRef.current = result;
      setPhoneCodeSentTo(e164);
      setAuthNotice(`We texted a 6-digit code to ${formatPhoneDisplay(e164)}.`);
      return true;
    } catch (err) {
      clearRecaptcha();
      confirmationResultRef.current = null;
      setAuthError(formatAuthError(err, 'Could not send verification text message.'));
      return false;
    } finally {
      setSendingPhoneCode(false);
    }
  };

  const handleVerifyPhoneCode = async (rawCode: string) => {
    const cleanCode = rawCode.replace(/\D/g, '');
    if (cleanCode.length !== 6) {
      setAuthError('Please enter the 6-digit code from your text message.');
      return;
    }
    const confirmation = confirmationResultRef.current;
    if (!confirmation) {
      setPhoneCodeSentTo(null);
      setAuthError('Your code session expired. Please request a new 6-digit code.');
      return;
    }

    setVerifyingPhoneCode(true);
    clearAuthMessages();
    try {
      await confirmation.confirm(cleanCode);
      confirmationResultRef.current = null;
      setPhoneCodeSentTo(null);
      clearRecaptcha();
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code)
          : '';
      if (code === 'auth/code-expired' || code === 'auth/session-expired') {
        confirmationResultRef.current = null;
        clearRecaptcha();
      }
      setAuthError(formatAuthError(err, 'Could not verify that code. Try again or resend.'));
    } finally {
      setVerifyingPhoneCode(false);
    }
  };

  const handleResetPhoneCode = () => {
    confirmationResultRef.current = null;
    setPhoneCodeSentTo(null);
    clearRecaptcha();
    clearAuthMessages();
  };

  const handleCheckEmailVerified = async () => {
    if (!auth.currentUser) return;
    setCheckingVerification(true);
    clearAuthMessages();
    try {
      await auth.currentUser.reload();
      await auth.currentUser.getIdToken(true);
      const refreshedUser = auth.currentUser;
      if (refreshedUser.emailVerified) {
        setUser(refreshedUser);
        setEmailVerified(true);
        await ensureUserProfile(refreshedUser);
      } else {
        setAuthError(
          'Your email is not verified yet. Open the link from your inbox first, then tap this button again.'
        );
      }
    } catch (err) {
      setAuthError(formatAuthError(err, 'Could not refresh your verification status.'));
    } finally {
      setCheckingVerification(false);
    }
  };

  const handleResendVerificationEmail = async () => {
    if (!auth.currentUser) return;
    setResendingVerification(true);
    clearAuthMessages();
    try {
      await sendEmailVerification(auth.currentUser, {
        url: `${window.location.origin}${window.location.pathname}`,
      });
      setAuthNotice('Sent a new verification email. Check your inbox and spam folder.');
    } catch (err) {
      setAuthError(formatAuthError(err, 'Could not resend verification email.'));
    } finally {
      setResendingVerification(false);
    }
  };

  const handleSignOut = async () => {
    clearAuthMessages();
    await signOut(auth);
  };

  if (!authReady || completingEmailLink) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <p className="text-sm font-medium text-slate-500">
          {completingEmailLink ? 'Signing you in...' : 'Loading KinCare...'}
        </p>
      </div>
    );
  }

  if (!user) {
    return (
      <>
        <AuthScreen
          onSignIn={handleSignIn}
          signingIn={signingIn}
          authError={authError}
          authNotice={authNotice}
          onClearMessages={clearAuthMessages}
          onEmailPasswordSignIn={handleEmailPasswordSignIn}
          onEmailPasswordSignUp={handleEmailPasswordSignUp}
          onSendPasswordReset={handleSendPasswordReset}
          passwordSubmitting={passwordSubmitting}
          onSendEmailLink={handleSendEmailLink}
          sendingEmailLink={sendingEmailLink}
          emailLinkSentTo={emailLinkSentTo}
          onResetEmailLink={handleResetEmailLink}
          onCompletePastedEmailLink={handleCompletePastedEmailLink}
          needsEmailForLink={needsEmailForLink}
          onCompleteEmailLink={handleCompleteEmailLink}
          onCancelEmailLink={handleCancelEmailLinkPrompt}
          onSendPhoneCode={handleSendPhoneCode}
          sendingPhoneCode={sendingPhoneCode}
          phoneCodeSentTo={phoneCodeSentTo}
          onVerifyPhoneCode={handleVerifyPhoneCode}
          verifyingPhoneCode={verifyingPhoneCode}
          onResetPhoneCode={handleResetPhoneCode}
        />
        <OfflineIndicator />
      </>
    );
  }

  if (!emailVerified) {
    return (
      <>
        <VerifyEmailScreen
          email={user.email || 'your email'}
          checking={checkingVerification}
          resending={resendingVerification}
          error={authError}
          notice={authNotice}
          onCheckVerified={handleCheckEmailVerified}
          onResendVerification={handleResendVerificationEmail}
          onSignOut={handleSignOut}
        />
        <OfflineIndicator />
      </>
    );
  }

  if (!membershipsLoaded || !approvedChecked) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <p className="text-sm font-medium text-slate-500">Checking family access...</p>
      </div>
    );
  }

  const isAppOwner = isAppOwnerUser(user);

  if (memberships.length === 0 && pendingInvites.length === 0 && !isApprovedFamily) {
    return (
      <>
        <AccessRestrictedScreen
          identityLabel={user.email || formatPhoneDisplay(user.phoneNumber || '') || 'your account'}
          checking={checkingAccess}
          onRecheck={() => refreshApprovalStatus(user)}
          onSignOut={handleSignOut}
        />
        <OfflineIndicator />
      </>
    );
  }

  if (!activeCircleId || memberships.length === 0 || showOnboardingOverlay) {
    return (
      <>
        <CircleOnboarding
          user={user}
          pendingInvites={pendingInvites}
          canCreateCircle={isApprovedFamily}
          onBackToApp={
            memberships.length > 0 && activeCircleId
              ? () => setShowOnboardingOverlay(false)
              : undefined
          }
          onSignOut={handleSignOut}
          onCircleReady={(cid) => {
            setShowOnboardingOverlay(false);
            setActiveCircleId(cid);
          }}
        />
        <OfflineIndicator />
      </>
    );
  }

  const isAdmin = currentRole === 'admin';
  const canEdit = currentRole === 'admin' || currentRole === 'caregiver';
  const currentDisplayName =
    displayNameOverride ||
    user.displayName ||
    user.email?.split('@')[0] ||
    formatPhoneDisplay(linkedPhone || user.phoneNumber || '') ||
    'Family Caregiver';
  const isCircleEmpty =
    loadedFlags.meds &&
    loadedFlags.events &&
    loadedFlags.vitals &&
    loadedFlags.appts &&
    medications.length === 0 &&
    medicalEvents.length === 0 &&
    vitals.length === 0 &&
    appointments.length === 0;

  const showSampleDataAction = canEdit && isCircleEmpty && !samplePromptDismissed;

  const handleLoadSampleData = async () => {
    if (!canEdit || !activeCircleId || seedingSampleRef.current || seedingSampleData) return;
    seedingSampleRef.current = true;
    setSeedingSampleData(true);
    try {
      await seedSampleCircleData(activeCircleId, user.uid, currentDisplayName);
    } finally {
      seedingSampleRef.current = false;
      setSeedingSampleData(false);
    }
  };

  const handleDismissSamplePrompt = () => {
    setSamplePromptDismissed(true);
    try {
      window.localStorage.setItem(`kincare_hide_sample_data_${user.uid}_${activeCircleId}`, '1');
    } catch {
      // ignore storage write errors
    }
  };

  const savedDoctorCount = careContacts.filter(isDoctorContact).length;

  const navItems: {
    id: ActiveTab;
    label: string;
    mobileLabel: string;
    icon: typeof Pill;
    activeClass: string;
    inactiveIconClass: string;
  }[] = [
    {
      id: 'today',
      label: 'Today',
      mobileLabel: 'Today',
      icon: LayoutDashboard,
      activeClass: 'bg-teal-50 text-teal-800',
      inactiveIconClass: 'text-teal-600',
    },
    {
      id: 'meds',
      label: 'Medications',
      mobileLabel: 'Meds',
      icon: Pill,
      activeClass: 'bg-sky-50 text-sky-800',
      inactiveIconClass: 'text-sky-600',
    },
    {
      id: 'appointments',
      label: 'Appointments',
      mobileLabel: 'Appts.',
      icon: Calendar,
      activeClass: 'bg-indigo-50 text-indigo-800',
      inactiveIconClass: 'text-indigo-600',
    },
    {
      id: 'journal',
      label: 'Journal & Vitals',
      mobileLabel: 'Log',
      icon: NotebookPen,
      activeClass: 'bg-emerald-50 text-emerald-800',
      inactiveIconClass: 'text-emerald-600',
    },
    {
      id: 'emergency',
      label: 'Emergency',
      mobileLabel: 'Emergency',
      icon: ShieldAlert,
      activeClass: 'bg-rose-50 text-rose-800',
      inactiveIconClass: 'text-rose-600',
    },
  ];

  return (
    <div
      data-app-shell
      className="min-h-[100dvh] bg-slate-50 pb-[calc(5.75rem+env(safe-area-inset-bottom,0px))] md:pb-12"
    >
      {/* Desktop & Mobile Top Navigation */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur-md">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 min-h-14 md:min-h-16 py-1.5 flex items-center justify-between gap-3 md:gap-4 lg:gap-8">
          <button
            type="button"
            onClick={() => setActiveTab('today')}
            className="text-lg md:text-xl font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 hover:text-teal-800 transition-colors"
          >
            KinCare
          </button>

          <nav data-desktop-nav className="hidden md:flex items-center gap-4 lg:gap-6 min-w-0">
            {navItems.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`text-sm font-medium transition-colors whitespace-nowrap shrink-0 py-1 border-b-2 ${
                    active
                      ? 'text-teal-800 border-teal-700'
                      : 'text-slate-600 border-transparent hover:text-slate-900'
                  }`}
                >
                  <span className="lg:hidden">{item.mobileLabel}</span>
                  <span className="hidden lg:inline">{item.label}</span>
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => setActiveTab('doctors')}
              className={`text-sm font-medium transition-colors whitespace-nowrap shrink-0 py-1 border-b-2 ${
                activeTab === 'doctors'
                  ? 'text-teal-800 border-teal-700'
                  : 'text-slate-600 border-transparent hover:text-slate-900'
              }`}
            >
              Doctors
            </button>
          </nav>

          <div className="relative flex items-center shrink-0">
            <button
              type="button"
              data-menu-trigger
              onClick={() => setMenuOpen((prev) => !prev)}
              aria-label={menuOpen ? 'Close menu' : 'Open menu'}
              aria-expanded={menuOpen}
              aria-haspopup="menu"
              className={`inline-flex items-center justify-center rounded-xl border min-h-[40px] min-w-[40px] transition-colors shrink-0 ${
                menuOpen || activeTab === 'history'
                  ? 'border-teal-300 bg-teal-50 text-teal-800'
                  : activeTab === 'doctors'
                    ? 'border-teal-300 bg-teal-50 text-teal-800 md:border-slate-200 md:bg-white md:text-slate-700 md:hover:bg-slate-50 md:hover:text-slate-900'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 hover:text-slate-900'
              }`}
            >
              {menuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>
      </header>

      {/* Top-Right Hamburger Menu Drawer */}
      {menuOpen && (
        <>
          <div
            aria-hidden="true"
            onClick={() => setMenuOpen(false)}
            className="fixed inset-0 z-40 bg-slate-900/20 backdrop-blur-[1px] no-print"
          />
          <div
            role="menu"
            aria-label="Care Circle Menu"
            className="fixed top-[calc(3.5rem+env(safe-area-inset-top,0px)+0.5rem)] md:top-[4.5rem] right-3 sm:right-6 z-40 w-[min(20rem,calc(100vw-1.5rem))] max-h-[calc(100dvh-5rem-env(safe-area-inset-top,0px))] overflow-y-auto overscroll-contain rounded-2xl border border-slate-200 bg-white shadow-xl shadow-slate-900/10 no-print"
          >
            {/* Care Circle Summary */}
            <div className="px-4 py-3.5 bg-slate-50 border-b border-slate-200 space-y-1.5">
              {memberships.length > 1 ? (
                <select
                  aria-label="Switch Care Circle"
                  value={activeCircleId}
                  onChange={(e) => {
                    setActiveCircleId(e.target.value);
                    setMenuOpen(false);
                  }}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-900"
                >
                  {memberships.map((m) => (
                    <option key={m.circleId} value={m.circleId}>
                      {m.circleName} ({m.patientName})
                    </option>
                  ))}
                </select>
              ) : (
                <p className="text-sm font-semibold text-slate-900 truncate">
                  {circle?.name || memberships[0]?.circleName}
                </p>
              )}
              <div className="flex items-center justify-between gap-2 text-xs text-slate-600">
                <span className="truncate">
                  Patient: <strong className="font-medium text-slate-800">{circle?.patientName || memberships[0]?.patientName}</strong>
                </span>
                <span className="capitalize shrink-0 text-slate-500">
                  {currentRole}
                </span>
              </div>
            </div>

            {/* Menu Links */}
            <div className="p-2 space-y-1">
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  setProfileModalOpen(true);
                }}
                className="w-full flex items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors min-h-[44px]"
              >
                <span className="flex items-center gap-3 min-w-0">
                  <UserCircle2 className="w-4 h-4 text-teal-700 shrink-0" />
                  <span className="truncate">{currentDisplayName}</span>
                </span>
                <span className="text-xs text-slate-500 shrink-0">My Profile</span>
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setActiveTab('history');
                  setMenuOpen(false);
                }}
                className={`w-full flex items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors min-h-[44px] ${
                  activeTab === 'history'
                    ? 'bg-amber-50 text-amber-950 font-semibold'
                    : 'text-slate-700 hover:bg-slate-50'
                }`}
              >
                <span className="flex items-center gap-3">
                  <FileHeart className="w-4 h-4 text-amber-700 shrink-0" />
                  <span>History</span>
                </span>
                <span className="text-xs text-slate-500 tabular-nums">{medicalEvents.length}</span>
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setActiveTab('doctors');
                  setMenuOpen(false);
                }}
                className={`md:hidden w-full flex items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors min-h-[44px] ${
                  activeTab === 'doctors'
                    ? 'bg-sky-50 text-sky-950 font-semibold'
                    : 'text-slate-700 hover:bg-slate-50'
                }`}
              >
                <span className="flex items-center gap-3">
                  <Stethoscope className="w-4 h-4 text-sky-700 shrink-0" />
                  <span>Doctors</span>
                </span>
                <span className="text-xs text-slate-500 tabular-nums">{savedDoctorCount}</span>
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  setFamilyModalOpen(true);
                }}
                className="w-full flex items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors min-h-[44px]"
              >
                <span className="flex items-center gap-3">
                  <Users className="w-4 h-4 text-indigo-700 shrink-0" />
                  <span>Family</span>
                </span>
                <span className="text-xs text-slate-500 tabular-nums">{members.length}</span>
              </button>

              {isApprovedFamily && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    setShowOnboardingOverlay(true);
                  }}
                  className="w-full flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors min-h-[44px]"
                >
                  <Plus className="w-4 h-4 text-teal-700 shrink-0" />
                  <span>New Circle</span>
                </button>
              )}

              {showSampleDataAction && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    handleLoadSampleData();
                  }}
                  disabled={seedingSampleData}
                  className="w-full flex items-center justify-center rounded-xl border border-teal-200 bg-teal-50 px-3 py-2.5 text-xs font-semibold text-teal-800 hover:bg-teal-100 disabled:opacity-60 min-h-[40px]"
                >
                  {seedingSampleData ? 'Loading Sample Data...' : 'Load Sample Data'}
                </button>
              )}

              <div className="px-1 pt-1 empty:hidden">
                <PWAInstallButton compact />
              </div>
            </div>

            {/* Display & Text Size */}
            <div className="px-3.5 py-3 border-t border-slate-200 space-y-2.5 bg-slate-50/60">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-700">
                <Type className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                <span>Text &amp; Button Size</span>
              </div>

              <div
                role="group"
                aria-label="Text size"
                className="grid grid-cols-3 gap-1 rounded-xl bg-slate-200/70 p-1"
              >
                {(
                  [
                    { id: 'standard', symbol: 'A', label: 'Default', symbolClass: 'text-sm' },
                    { id: 'large', symbol: 'A+', label: 'Large', symbolClass: 'text-base' },
                    { id: 'xlarge', symbol: 'A++', label: 'XL', symbolClass: 'text-base' },
                  ] as { id: TextSize; symbol: string; label: string; symbolClass: string }[]
                ).map((opt) => {
                  const selected = displayPrefs.textSize === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      data-size-control
                      aria-pressed={selected}
                      onClick={() => updateDisplayPrefs({ textSize: opt.id })}
                      className={`flex flex-col items-center justify-center rounded-lg py-1.5 px-1 transition-colors min-h-[44px] ${
                        selected
                          ? 'bg-white text-teal-800 shadow-xs font-semibold'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <span className={`${opt.symbolClass} leading-none font-bold`}>
                        {opt.symbol}
                      </span>
                      <span className="text-[11px] leading-tight mt-0.5">{opt.label}</span>
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                role="switch"
                data-size-control
                aria-checked={displayPrefs.largeControls}
                onClick={() =>
                  updateDisplayPrefs({ largeControls: !displayPrefs.largeControls })
                }
                className="w-full flex items-center justify-between gap-3 rounded-xl px-2 py-1.5 text-left hover:bg-slate-100/80 transition-colors min-h-[44px]"
              >
                <span className="min-w-0">
                  <span className="block text-xs font-semibold text-slate-800 leading-tight">
                    Larger buttons &amp; menu
                  </span>
                  <span className="block text-[11px] text-slate-500 leading-tight mt-0.5">
                    Bigger tap targets
                  </span>
                </span>
                <span
                  aria-hidden="true"
                  className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                    displayPrefs.largeControls ? 'bg-teal-700' : 'bg-slate-300'
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 rounded-full bg-white shadow-xs transition-transform ${
                      displayPrefs.largeControls ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </span>
              </button>
            </div>

            {/* Sign Out */}
            <div className="p-2 border-t border-slate-200">
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  setConfirmSignOutOpen(true);
                }}
                className="w-full flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium text-rose-700 hover:bg-rose-50 transition-colors min-h-[44px]"
              >
                <LogOut className="w-4 h-4 text-rose-600 shrink-0" />
                <span>Sign out</span>
              </button>
            </div>
          </div>
        </>
      )}

      {/* Pending Invite Banner if signed-in user received a new invite */}
      {pendingInvites.length > 0 && (
        <div className="max-w-6xl mx-auto px-4 sm:px-6 pt-4 no-print">
          <div className="rounded-xl border border-teal-200 bg-teal-50 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-teal-900">
            <span>
              You have {pendingInvites.length} pending family Care Circle invitation(s) for{' '}
              {user.email || formatPhoneDisplay(user.phoneNumber || '')}.
            </span>
            <button
              type="button"
              onClick={() => setActiveCircleId(null)}
              className="font-semibold underline hover:text-teal-700"
            >
              View Invites
            </button>
          </div>
        </div>
      )}

      {/* Active In-App Appointment Reminder Toast */}
      {activeInAppAlert && (
        <div className="max-w-6xl mx-auto px-4 sm:px-6 pt-4 no-print">
          <div
            role="alert"
            className="rounded-2xl border border-amber-300 bg-amber-50 p-4 flex items-start justify-between gap-4"
          >
            <div className="flex items-start gap-3">
              <BellRing className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
              <div>
                <p className="text-sm font-semibold text-slate-900">
                  {activeInAppAlert.title}
                </p>
                <p className="text-xs text-slate-700 mt-0.5">{activeInAppAlert.body}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={dismissInAppAlert}
              aria-label="Dismiss reminder"
              className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-600 hover:bg-amber-100"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Main Content */}
      <main className="max-w-6xl mx-auto px-4 sm:px-6 py-6 sm:py-8 overflow-x-clip">
        {activeTab === 'today' && (
          <TodayDashboardView
            circleId={activeCircleId}
            patientName={circle?.patientName || 'Mom'}
            currentUid={user.uid}
            canEdit={canEdit}
            medications={medications}
            appointments={appointments}
            medicalEvents={medicalEvents}
            vitals={vitals}
            sharedNotes={sharedNotes}
            privateNotes={privateNotes}
            onNavigateTab={(tab) => setActiveTab(tab)}
            onOpenQuickNote={() => {
              setJournalFocusRequest((prev) => ({
                subTab: 'notes',
                openModal: true,
                nonce: (prev?.nonce || 0) + 1,
              }));
              setActiveTab('journal');
            }}
            onOpenQuickVital={() => {
              setJournalFocusRequest((prev) => ({
                subTab: 'vitals',
                openModal: true,
                nonce: (prev?.nonce || 0) + 1,
              }));
              setActiveTab('journal');
            }}
            onLoadSampleData={showSampleDataAction ? handleLoadSampleData : undefined}
            onDismissSamplePrompt={handleDismissSamplePrompt}
            hideSamplePrompt={samplePromptDismissed}
            seedingSampleData={seedingSampleData}
          />
        )}

        {activeTab === 'meds' && (
          <MedicationsView
            circleId={activeCircleId}
            currentUid={user.uid}
            canEdit={canEdit}
            medications={medications}
            careContacts={careContacts}
            primaryPhysician={circle?.primaryPhysician}
            primaryPhysicianPhone={circle?.primaryPhysicianPhone}
            onOpenScanner={() => setScannerOpen(true)}
            scannedPrefill={scannedPrefill}
            onClearScannedPrefill={() => setScannedPrefill(null)}
            onLoadSampleData={showSampleDataAction ? handleLoadSampleData : undefined}
            seedingSampleData={seedingSampleData}
          />
        )}

        {activeTab === 'history' && (
          <MedicalHistoryView
            circleId={activeCircleId}
            currentUid={user.uid}
            canEdit={canEdit}
            events={medicalEvents}
          />
        )}

        {activeTab === 'journal' && (
          <JournalVitalsView
            circleId={activeCircleId}
            patientName={circle?.patientName || 'Mom'}
            currentUid={user.uid}
            currentDisplayName={currentDisplayName}
            canEdit={canEdit}
            isAdmin={isAdmin}
            vitals={vitals}
            sharedNotes={sharedNotes}
            privateNotes={privateNotes}
            focusRequest={journalFocusRequest}
          />
        )}

        {activeTab === 'appointments' && (
          <AppointmentsView
            circleId={activeCircleId}
            patientName={circle?.patientName || 'Mom'}
            primaryPhysician={circle?.primaryPhysician}
            primaryPhysicianPhone={circle?.primaryPhysicianPhone}
            currentUid={user.uid}
            canEdit={canEdit}
            isAdmin={isAdmin}
            appointments={appointments}
            careContacts={careContacts}
            prefillDoctor={prefillDoctorForAppt}
            onClearPrefillDoctor={() => setPrefillDoctorForAppt(null)}
            onOpenDoctors={() => setActiveTab('doctors')}
            notificationPermission={notificationPermission}
            onRequestNotifications={requestNotificationPermission}
            onSendTestNotification={sendTestNotification}
          />
        )}

        {activeTab === 'doctors' && (
          <DoctorsView
            circleId={activeCircleId}
            currentUid={user.uid}
            canEdit={canEdit}
            careContacts={careContacts}
            primaryPhysician={circle?.primaryPhysician}
            primaryPhysicianPhone={circle?.primaryPhysicianPhone}
            onScheduleWithDoctor={(doctor) => {
              setPrefillDoctorForAppt(doctor);
              setActiveTab('appointments');
            }}
          />
        )}

        {activeTab === 'emergency' && circle && (
          <EmergencyCardView
            circle={circle}
            currentUid={user.uid}
            canEdit={canEdit}
            isAdmin={isAdmin}
            medications={medications}
            medicalEvents={medicalEvents}
            careContacts={careContacts}
            onOpenDoctors={() => setActiveTab('doctors')}
          />
        )}
      </main>

      {/* Mobile Bottom Thumb-Zone Navigation (same in PWA & mobile web browsers) */}
      <nav
        data-mobile-nav
        aria-label="Mobile Navigation"
        className="md:hidden fixed bottom-0 inset-x-0 w-full z-40 bg-white/95 backdrop-blur-md border-t border-slate-200 shadow-[0_-4px_20px_rgba(15,23,42,0.06)] grid grid-cols-5 items-stretch gap-0.5 px-1.5 pt-1.5 pb-[max(0.5rem,env(safe-area-inset-bottom,0px))] no-print"
      >
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`min-w-0 flex flex-col items-center justify-center rounded-xl py-1.5 px-0.5 min-h-[48px] transition-colors ${
                active ? `${item.activeClass} font-semibold` : 'text-slate-600 hover:bg-slate-50'
              }`}
            >
              <Icon className={`w-5 h-5 shrink-0 ${active ? '' : item.inactiveIconClass}`} />
              <span
                data-mobile-nav-label
                className="text-[9.5px] sm:text-[10px] leading-tight tracking-tight mt-0.5 whitespace-nowrap max-w-full truncate"
              >
                {item.mobileLabel}
              </span>
            </button>
          );
        })}
      </nav>

      {/* Bottle Scanner Modal */}
      <BottleScannerModal
        open={scannerOpen}
        expectedPatientName={
          circle?.patientName ||
          memberships.find((m) => m.circleId === activeCircleId)?.patientName ||
          ''
        }
        onClose={() => setScannerOpen(false)}
        onExtracted={(result) => {
          setScannerOpen(false);
          setActiveTab('meds');
          setScannedPrefill(result);
        }}
      />

      {/* Family Access & Invites Modal */}
      {circle && (
        <FamilyCircleModal
          open={familyModalOpen}
          onClose={() => setFamilyModalOpen(false)}
          circle={circle}
          currentUid={user.uid}
          currentDisplayName={currentDisplayName}
          currentRole={currentRole}
          members={members}
          invites={circleInvites}
          isAppOwner={isAppOwner}
          approvedFamily={approvedFamilyList}
        />
      )}

      {/* Personal Profile & Sign-In Credentials Modal */}
      <ProfileModal
        open={profileModalOpen}
        onClose={() => setProfileModalOpen(false)}
        user={user}
        displayName={currentDisplayName}
        linkedPhone={linkedPhone}
        circleId={circle?.id || null}
        circleRole={currentRole}
        onPhoneChanged={setLinkedPhone}
        onDisplayNameChanged={setDisplayNameOverride}
      />

      {/* Confirm Sign Out Modal */}
      {confirmSignOutOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-[1px] no-print"
          role="presentation"
          onClick={() => setConfirmSignOutOpen(false)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setConfirmSignOutOpen(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="confirm-signout-title"
            className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className="rounded-xl bg-rose-50 p-2.5 text-rose-600 shrink-0">
                <LogOut className="w-5 h-5" />
              </div>
              <div className="space-y-1 min-w-0">
                <h2
                  id="confirm-signout-title"
                  className="text-base font-bold text-slate-900"
                >
                  Sign out of KinCare?
                </h2>
                <p className="text-sm text-slate-600 leading-relaxed">
                  You&apos;ll need to sign back in on this device to access{' '}
                  <span className="font-medium text-slate-800">
                    {circle?.patientName || 'this care plan'}
                  </span>
                  .
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setConfirmSignOutOpen(false)}
                className="flex-1 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors min-h-[44px]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmSignOutOpen(false);
                  handleSignOut();
                }}
                className="flex-1 rounded-xl bg-rose-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-rose-700 transition-colors min-h-[44px]"
              >
                Sign out
              </button>
            </div>
          </div>
        </div>
      )}

      <OfflineIndicator />
    </div>
  );
}
