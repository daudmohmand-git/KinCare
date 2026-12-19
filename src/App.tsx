import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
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
  Camera,
  FileHeart,
  LayoutDashboard,
  LogOut,
  NotebookPen,
  Pill,
  ShieldAlert,
  Stethoscope,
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
  isDoctorContact,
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
import { AuthScreen, CircleOnboarding } from './components/AuthGate';
import { BottleScannerModal } from './components/BottleScannerModal';
import { TodayDashboardView } from './components/TodayDashboardView';
import { MedicationsView } from './components/MedicationsView';
import { MedicalHistoryView } from './components/MedicalHistoryView';
import { JournalVitalsView } from './components/JournalVitalsView';
import { AppointmentsView } from './components/AppointmentsView';
import { DoctorsView } from './components/DoctorsView';
import { EmergencyCardView } from './components/EmergencyCardView';
import { FamilyCircleModal } from './components/FamilyCircleModal';
import { OfflineIndicator, PWAInstallButton } from './components/PWAControls';
import { useAppointmentReminders } from './hooks/useAppointmentReminders';
import { seedSampleCircleData } from './lib/sampleData';

type ActiveTab =
  | 'today'
  | 'meds'
  | 'history'
  | 'journal'
  | 'appointments'
  | 'doctors'
  | 'emergency';

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [memberships, setMemberships] = useState<UserMembership[]>([]);
  const [membershipsLoaded, setMembershipsLoaded] = useState(false);
  const [pendingInvites, setPendingInvites] = useState<CircleInvite[]>([]);
  const [activeCircleId, setActiveCircleId] = useState<string | null>(null);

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
  const [scannedPrefill, setScannedPrefill] = useState<ScannedBottleResult | null>(null);
  const [prefillDoctorForAppt, setPrefillDoctorForAppt] = useState<CareContact | null>(null);
  const [seedingSampleData, setSeedingSampleData] = useState(false);
  const seedingSampleRef = useRef(false);
  const [loadedFlags, setLoadedFlags] = useState({
    meds: false,
    events: false,
    vitals: false,
    appts: false,
  });

  // Sync user profile & PII doc once per sign-in
  const ensureUserProfile = useCallback(async (u: User) => {
    const displayName = trimTo(
      u.displayName || u.email?.split('@')[0] || 'Family Caregiver',
      FIELD_LIMITS.displayName
    );
    const email = trimTo((u.email || '').toLowerCase(), FIELD_LIMITS.email);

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

      if (email) {
        const privateRef = doc(db, 'users', u.uid, 'private', 'info');
        const privateSnap = await getDoc(privateRef);
        if (!privateSnap.exists()) {
          await setDoc(privateRef, {
            uid: u.uid,
            email,
            updatedAt: serverTimestamp(),
          });
        }
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `users/${u.uid}`);
    }
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (nextUser) {
        ensureUserProfile(nextUser);
      } else {
        setMemberships([]);
        setMembershipsLoaded(false);
        setPendingInvites([]);
        setActiveCircleId(null);
        setCircle(null);
        setSharedNotes([]);
        setPrivateNotes([]);
      }
    });
    return unsub;
  }, [ensureUserProfile]);

  // Listen to user's memberships & pending invites
  useEffect(() => {
    if (!authReady || !user) return;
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

    let unsubInvites = () => {};
    if (userEmail && user.emailVerified) {
      const invitesPath = 'invites';
      unsubInvites = onSnapshot(
        query(
          collection(db, 'invites'),
          where('invitedEmail', '==', userEmail),
          limit(20)
        ),
        (snap) => {
          const rows: CircleInvite[] = snap.docs
            .map((d) => ({
              id: d.id,
              ...(d.data() as Omit<CircleInvite, 'id'>),
            }))
            .filter((i) => i.status === 'pending');
          setPendingInvites(rows);
        },
        (err) => handleFirestoreError(err, OperationType.LIST, invitesPath)
      );
    }

    return () => {
      unsubMemberships();
      unsubInvites();
    };
  }, [authReady, user]);

  // Listen to active Care Circle & all care subcollections after verifying server membership
  useEffect(() => {
    if (!authReady || !user || !activeCircleId) return;
    const cid = activeCircleId;
    const uid = user.uid;
    let cancelled = false;
    const unsubscribers: Array<() => void> = [];
    setLoadedFlags({ meds: false, events: false, vitals: false, appts: false });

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
  }, [authReady, user, activeCircleId]);

  const currentRole = useMemo(() => {
    if (!user) return 'viewer' as const;
    const member = members.find((m) => m.uid === user.uid);
    if (member) return member.role;
    const membership = memberships.find((m) => m.circleId === activeCircleId);
    return membership?.role || ('viewer' as const);
  }, [members, memberships, activeCircleId, user]);

  // Listen to circle invites created by this admin
  useEffect(() => {
    if (!authReady || !user || !user.emailVerified || !activeCircleId || currentRole !== 'admin') {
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
  }, [authReady, user, activeCircleId, currentRole]);

  const {
    permission: notificationPermission,
    requestPermission: requestNotificationPermission,
    sendTestNotification,
    activeInAppAlert,
    dismissInAppAlert,
  } = useAppointmentReminders(appointments, circle?.patientName || 'Mom');

  const handleSignIn = async () => {
    setSigningIn(true);
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setAuthError(
        err instanceof Error ? err.message : 'Google Sign-In was cancelled or failed.'
      );
    } finally {
      setSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    await signOut(auth);
  };

  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <p className="text-sm font-medium text-slate-500">Loading KinCare...</p>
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
        />
        <OfflineIndicator />
      </>
    );
  }

  if (!membershipsLoaded) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <p className="text-sm font-medium text-slate-500">Loading family care circles...</p>
      </div>
    );
  }

  if (!activeCircleId || memberships.length === 0) {
    return (
      <>
        <CircleOnboarding
          user={user}
          pendingInvites={pendingInvites}
          onSignOut={handleSignOut}
          onCircleReady={(cid) => setActiveCircleId(cid)}
        />
        <OfflineIndicator />
      </>
    );
  }

  const isAdmin = currentRole === 'admin';
  const canEdit = currentRole === 'admin' || currentRole === 'caregiver';
  const currentDisplayName =
    user.displayName || user.email?.split('@')[0] || 'Family Caregiver';
  const isCircleEmpty =
    loadedFlags.meds &&
    loadedFlags.events &&
    loadedFlags.vitals &&
    loadedFlags.appts &&
    medications.length === 0 &&
    medicalEvents.length === 0 &&
    vitals.length === 0 &&
    appointments.length === 0;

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
      mobileLabel: 'Journal/Vitals',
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
    <div className="min-h-[100dvh] bg-slate-50 pb-[calc(5.5rem+env(safe-area-inset-bottom,0px))] md:pb-12">
      {/* Desktop & Mobile Top Navigation */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur-md">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-14 md:h-16 flex items-center justify-between gap-4 md:gap-8">
          <button
            type="button"
            onClick={() => setActiveTab('today')}
            className="text-lg md:text-xl font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 hover:text-teal-800 transition-colors"
          >
            KinCare
          </button>

          <nav className="hidden md:flex items-center gap-6">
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
                  {item.label}
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            {canEdit ? (
              <button
                type="button"
                onClick={() => {
                  setActiveTab('meds');
                  setScannerOpen(true);
                }}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-teal-700 px-3.5 md:px-4 py-2 text-xs md:text-sm font-semibold text-white hover:bg-teal-800 transition-colors whitespace-nowrap shrink-0 min-h-[40px]"
              >
                <Camera className="w-4 h-4 shrink-0" />
                <span>Scan Bottle</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setFamilyModalOpen(true)}
                className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs md:text-sm font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 min-h-[40px]"
              >
                <Users className="w-4 h-4 shrink-0" />
                <span>Family Circle</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Workspace Context Toolbar */}
      <div className="border-b border-slate-200 bg-white/70 no-print">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
            {memberships.length > 1 ? (
              <select
                aria-label="Switch Care Circle"
                value={activeCircleId}
                onChange={(e) => setActiveCircleId(e.target.value)}
                className="max-w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-900"
              >
                {memberships.map((m) => (
                  <option key={m.circleId} value={m.circleId}>
                    {m.circleName} ({m.patientName})
                  </option>
                ))}
              </select>
            ) : (
              <span className="font-semibold text-slate-900">
                {circle?.name || memberships[0]?.circleName}
              </span>
            )}
            <span aria-hidden="true" className="text-slate-300">
              ·
            </span>
            <span>Patient: {circle?.patientName || memberships[0]?.patientName}</span>
            <span aria-hidden="true" className="text-slate-300">
              ·
            </span>
            <span className="capitalize">Your role: {currentRole}</span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {canEdit && isCircleEmpty && (
              <button
                type="button"
                onClick={handleLoadSampleData}
                disabled={seedingSampleData}
                className="inline-flex items-center gap-1.5 rounded-lg border border-teal-200 bg-teal-50 px-3 py-1.5 text-xs font-semibold text-teal-800 hover:bg-teal-100 disabled:opacity-60 min-h-[36px]"
              >
                {seedingSampleData ? 'Loading Sample Data...' : 'Load Sample Data'}
              </button>
            )}
            <PWAInstallButton compact />
            <button
              type="button"
              onClick={() => setActiveTab('history')}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium min-h-[36px] transition-colors whitespace-nowrap ${
                activeTab === 'history'
                  ? 'border-amber-500 bg-amber-100 text-amber-950 font-semibold'
                  : 'border-amber-200 bg-amber-50 text-amber-900 hover:bg-amber-100'
              }`}
            >
              <FileHeart className="w-3.5 h-3.5 text-amber-700 shrink-0" />
              <span>History ({medicalEvents.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('doctors')}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium min-h-[36px] transition-colors whitespace-nowrap ${
                activeTab === 'doctors'
                  ? 'border-sky-500 bg-sky-100 text-sky-950 font-semibold'
                  : 'border-sky-200 bg-sky-50 text-sky-900 hover:bg-sky-100'
              }`}
            >
              <Stethoscope className="w-3.5 h-3.5 text-sky-700 shrink-0" />
              <span>Doctors ({savedDoctorCount})</span>
            </button>
            <button
              type="button"
              onClick={() => setFamilyModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-medium text-indigo-900 hover:bg-indigo-100 min-h-[36px] transition-colors whitespace-nowrap"
            >
              <Users className="w-3.5 h-3.5 text-indigo-700 shrink-0" />
              <span>Family ({members.length})</span>
            </button>
            <button
              type="button"
              onClick={handleSignOut}
              aria-label="Sign out"
              className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50/70 px-3 py-1.5 text-xs font-medium text-rose-800 hover:bg-rose-100 min-h-[36px] transition-colors whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5 text-rose-600 shrink-0" />
              <span className="hidden sm:inline">Sign out</span>
            </button>
          </div>
        </div>
      </div>

      {/* Pending Invite Banner if signed-in user received a new invite */}
      {pendingInvites.length > 0 && (
        <div className="max-w-6xl mx-auto px-4 sm:px-6 pt-4 no-print">
          <div className="rounded-xl border border-teal-200 bg-teal-50 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-teal-900">
            <span>
              You have {pendingInvites.length} pending family Care Circle invitation(s) for{' '}
              {user.email}.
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
            onLoadSampleData={isCircleEmpty ? handleLoadSampleData : undefined}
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
            onLoadSampleData={isCircleEmpty ? handleLoadSampleData : undefined}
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
              <span className="text-[9.5px] sm:text-[10px] leading-tight tracking-tight mt-0.5 whitespace-nowrap max-w-full truncate">
                {item.mobileLabel}
              </span>
            </button>
          );
        })}
      </nav>

      {/* Bottle Scanner Modal */}
      <BottleScannerModal
        open={scannerOpen}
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
        />
      )}

      <OfflineIndicator />
    </div>
  );
}
