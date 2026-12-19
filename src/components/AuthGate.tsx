import React, { useState } from 'react';
import type { User } from 'firebase/auth';
import {
  CheckCircle2,
  HeartHandshake,
  Lock,
  Plus,
  ShieldCheck,
  Smartphone,
  UserPlus,
} from 'lucide-react';
import { doc, collection, serverTimestamp, writeBatch } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { seedSampleCircleData } from '../lib/sampleData';
import { FIELD_LIMITS, trimTo, type CircleInvite } from '../types/care';
import { PWAInstallButton } from './PWAControls';

interface AuthScreenProps {
  onSignIn: () => Promise<void>;
  signingIn: boolean;
  authError: string | null;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({
  onSignIn,
  signingIn,
  authError,
}) => {
  const [imgError, setImgError] = useState(false);

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col overflow-x-clip">
      <header className="w-full border-b border-slate-200 bg-white">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3 sm:gap-8">
          <span className="text-xl font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
            KinCare
          </span>
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
            <a href="#features" className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0">
              Medications
            </a>
            <a href="#features" className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0">
              Bottle Scan
            </a>
            <a href="#features" className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0">
              Medical History
            </a>
            <a href="#security" className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0">
              Family Security
            </a>
          </nav>
          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <div className="hidden sm:block">
              <PWAInstallButton compact />
            </div>
            <button
              type="button"
              onClick={onSignIn}
              disabled={signingIn}
              className="rounded-xl bg-teal-700 px-3.5 sm:px-4 py-2 text-xs sm:text-sm font-medium text-white hover:bg-teal-800 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 min-h-[40px] sm:min-h-[44px]"
            >
              {signingIn ? 'Signing in...' : 'Sign in with Google'}
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-10 sm:py-16 space-y-16">
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-stretch">
          <div className="lg:col-span-6 flex flex-col justify-center space-y-6">
            <p className="text-sm font-medium text-teal-800">
              Private family caregiving hub
            </p>
            <h1 className="text-3xl sm:text-5xl font-bold tracking-tight text-slate-900 leading-[1.1]">
              Keep Mom&apos;s care organized, safe, and shared with family.
            </h1>
            <p className="text-base text-slate-600 leading-relaxed max-w-xl">
              Scan prescription bottles straight into an organized medication list, track refill
              alerts, keep allergies and surgeries ready for any doctor visit, and receive phone
              reminders before appointments.
            </p>

            {authError && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
                {authError}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                onClick={onSignIn}
                disabled={signingIn}
                className="inline-flex items-center justify-center gap-2.5 rounded-xl bg-teal-700 px-6 py-3 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60 transition-colors min-h-[48px]"
              >
                <ShieldCheck className="w-4 h-4 shrink-0" />
                {signingIn ? 'Connecting Google Account...' : 'Sign in with Google to Start'}
              </button>
              <PWAInstallButton />
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-slate-500 pt-2">
              <span className="inline-flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5 text-teal-700" />
                Invite-only access
              </span>
              <span aria-hidden="true">·</span>
              <span>Role-based family permissions</span>
              <span aria-hidden="true">·</span>
              <span>Works across phone &amp; desktop</span>
            </div>
          </div>

          <div className="lg:col-span-6">
            <div className="h-full min-h-[280px] rounded-2xl overflow-hidden border border-slate-200 bg-white">
              {!imgError ? (
                <img
                  src="/src/assets/images/welcome_family_care_1797482450468.jpg"
                  alt="Adult daughter and elderly mother reviewing weekly medication bottles together at a bright table"
                  referrerPolicy="no-referrer"
                  onError={() => setImgError(true)}
                  className="w-full h-full object-cover min-h-[280px] lg:max-h-[460px]"
                />
              ) : (
                <div className="w-full h-full min-h-[300px] bg-gradient-to-br from-teal-50 to-slate-100 flex flex-col items-center justify-center p-8 text-center">
                  <HeartHandshake className="w-12 h-12 text-teal-700 mb-3" />
                  <p className="text-base font-semibold text-slate-900">
                    KinCare Family Circle
                  </p>
                  <p className="text-sm text-slate-600 mt-1">
                    Medications, vitals, medical history, and appointment alerts in one secure place.
                  </p>
                </div>
              )}
            </div>
          </div>
        </section>

        <section id="features" className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <div className="rounded-2xl bg-white border border-slate-200 p-6 space-y-2.5">
            <p className="text-sm font-semibold text-slate-900">
              Bottle Scan &amp; Refill Alerts
            </p>
            <p className="text-sm text-slate-600 leading-relaxed">
              Snap a photo of any prescription bottle to auto-fill dosage, prescriber, Rx number,
              pill count, and clinical purpose—plus low-pill alerts before refills run out.
            </p>
          </div>
          <div className="rounded-2xl bg-white border border-slate-200 p-6 space-y-2.5">
            <p className="text-sm font-semibold text-slate-900">
              Emergency Card &amp; Medical History
            </p>
            <p className="text-sm text-slate-600 leading-relaxed">
              Keep severe allergies, past surgeries, chronic conditions, vitals, care contacts, and
              insurance summary printable and one tap away in urgent moments.
            </p>
          </div>
          <div id="security" className="rounded-2xl bg-white border border-slate-200 p-6 space-y-2.5">
            <p className="text-sm font-semibold text-slate-900">
              Appointment Alerts &amp; Family Security
            </p>
            <p className="text-sm text-slate-600 leading-relaxed">
              Schedule visits with pop-up phone reminders, calendar exports, and post-visit doctor
              notes—protected by verified Google accounts and invite-only family roles.
            </p>
          </div>
        </section>
      </main>
    </div>
  );
};

interface CircleOnboardingProps {
  user: User;
  pendingInvites: CircleInvite[];
  onSignOut: () => Promise<void>;
  onCircleReady: (circleId: string) => void;
}

export const CircleOnboarding: React.FC<CircleOnboardingProps> = ({
  user,
  pendingInvites,
  onSignOut,
  onCircleReady,
}) => {
  const [circleName, setCircleName] = useState("Mom's Care Circle");
  const [patientName, setPatientName] = useState('Mom');
  const [primaryPhysician, setPrimaryPhysician] = useState('');
  const [preferredPharmacy, setPreferredPharmacy] = useState('');
  const [includeSampleData, setIncludeSampleData] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [acceptingId, setAcceptingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleCreateCircle = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanCircle = trimTo(circleName, FIELD_LIMITS.circleName);
    const cleanPatient = trimTo(patientName, FIELD_LIMITS.patientName);
    if (!cleanCircle || !cleanPatient) {
      setError('Please enter both a care circle name and patient name.');
      return;
    }

    setSubmitting(true);
    setError(null);
    const circleId = doc(collection(db, 'careCircles')).id;
    const displayName = trimTo(
      user.displayName || user.email?.split('@')[0] || 'Family Caregiver',
      FIELD_LIMITS.displayName
    );

    try {
      const batch = writeBatch(db);
      const circlePayload: Record<string, unknown> = {
        name: cleanCircle,
        patientName: cleanPatient,
        ownerId: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (primaryPhysician.trim()) {
        circlePayload.primaryPhysician = trimTo(primaryPhysician, FIELD_LIMITS.physician);
      } else if (includeSampleData) {
        circlePayload.primaryPhysician = 'Dr. Eleanor Vance';
        circlePayload.primaryPhysicianPhone = '(555) 234-8910';
      }
      if (preferredPharmacy.trim()) {
        circlePayload.preferredPharmacy = trimTo(preferredPharmacy, FIELD_LIMITS.pharmacy);
      } else if (includeSampleData) {
        circlePayload.preferredPharmacy = 'Oakwood Pharmacy';
        circlePayload.pharmacyPhone = '(555) 123-4567';
      }
      if (includeSampleData) {
        circlePayload.dateOfBirth = '1952-04-18';
        circlePayload.bloodType = 'O+';
        circlePayload.emergencyContactName = displayName;
        circlePayload.emergencyContactPhone = '(555) 890-1234';
        circlePayload.insuranceSummary = 'Medicare Part A/B + BlueCross Medigap';
      }

      batch.set(doc(db, 'careCircles', circleId), circlePayload);
      batch.set(doc(db, 'careCircles', circleId, 'members', user.uid), {
        uid: user.uid,
        displayName,
        role: 'admin',
        addedBy: user.uid,
        joinedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'users', user.uid, 'memberships', circleId), {
        circleId,
        circleName: cleanCircle,
        patientName: cleanPatient,
        role: 'admin',
        joinedAt: serverTimestamp(),
      });

      await batch.commit();
      if (includeSampleData) {
        await seedSampleCircleData(circleId, user.uid, displayName);
      }
      onCircleReady(circleId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create Care Circle.');
      handleFirestoreError(err, OperationType.WRITE, `careCircles/${circleId}`);
    } finally {
      setSubmitting(false);
    }
  };

  const handleAcceptInvite = async (invite: CircleInvite) => {
    setAcceptingId(invite.id);
    setError(null);
    const displayName = trimTo(
      user.displayName || user.email?.split('@')[0] || 'Family Member',
      FIELD_LIMITS.displayName
    );

    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'invites', invite.id), {
        status: 'accepted',
        acceptedBy: user.uid,
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'careCircles', invite.circleId, 'members', user.uid), {
        uid: user.uid,
        displayName,
        role: invite.role,
        addedBy: invite.createdBy,
        inviteId: invite.id,
        joinedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'users', user.uid, 'memberships', invite.circleId), {
        circleId: invite.circleId,
        circleName: invite.circleName,
        patientName: invite.patientName,
        role: invite.role,
        joinedAt: serverTimestamp(),
      });

      await batch.commit();
      onCircleReady(invite.circleId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not accept invitation.');
      handleFirestoreError(err, OperationType.WRITE, `invites/${invite.id}`);
    } finally {
      setAcceptingId(null);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col overflow-x-clip">
      <header className="w-full border-b border-slate-200 bg-white">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <span className="text-xl font-bold tracking-tight text-slate-900">KinCare</span>
          <div className="flex items-center gap-3 text-sm">
            <span className="text-slate-600 hidden sm:inline truncate max-w-[220px]">
              {user.email}
            </span>
            <button
              type="button"
              onClick={onSignOut}
              className="rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 min-h-[44px]"
            >
              Sign out
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-3xl w-full mx-auto px-4 sm:px-6 py-10 space-y-8">
        <div className="space-y-2">
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
            Welcome, {user.displayName?.split(' ')[0] || 'there'}
          </h1>
          <p className="text-sm text-slate-600">
            Join an existing family Care Circle invitation or create a private Care Circle for Mom.
          </p>
        </div>

        {error && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
            {error}
          </div>
        )}

        {pendingInvites.length > 0 && (
          <section className="rounded-2xl bg-white border border-teal-200 p-6 space-y-4">
            <div className="flex items-center gap-2 text-teal-800">
              <UserPlus className="w-5 h-5" />
              <h2 className="text-base font-semibold text-slate-900">
                Pending Family Invitations
              </h2>
            </div>
            <div className="divide-y divide-slate-100">
              {pendingInvites.map((invite) => (
                <div
                  key={invite.id}
                  className="py-3 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div>
                    <p className="text-sm font-semibold text-slate-900">
                      {invite.circleName}
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Patient: {invite.patientName} · Access role:{' '}
                      <span className="capitalize font-medium text-slate-700">{invite.role}</span>
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleAcceptInvite(invite)}
                    disabled={acceptingId === invite.id}
                    className="inline-flex items-center justify-center gap-2 rounded-xl bg-teal-700 px-4 py-2 text-sm font-medium text-white hover:bg-teal-800 disabled:opacity-60 min-h-[44px]"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    {acceptingId === invite.id ? 'Joining...' : 'Join Care Circle'}
                  </button>
                </div>
              ))}
            </div>
          </section>
        )}

        <section className="rounded-2xl bg-white border border-slate-200 p-6 sm:p-8 space-y-6">
          <div className="space-y-1">
            <h2 className="text-lg font-semibold text-slate-900">
              Create a New Care Circle
            </h2>
            <p className="text-sm text-slate-600">
              You will be the primary Admin and can invite siblings or caregivers by their Google
              email anytime.
            </p>
          </div>

          <form onSubmit={handleCreateCircle} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="min-w-0">
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Care Circle Name *
                </label>
                <input
                  type="text"
                  required
                  maxLength={FIELD_LIMITS.circleName}
                  value={circleName}
                  onChange={(e) => setCircleName(e.target.value)}
                  placeholder="e.g. Mom's Care Circle"
                  className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none min-h-[44px]"
                />
              </div>
              <div className="min-w-0">
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Patient / Loved One Name *
                </label>
                <input
                  type="text"
                  required
                  maxLength={FIELD_LIMITS.patientName}
                  value={patientName}
                  onChange={(e) => setPatientName(e.target.value)}
                  placeholder="e.g. Mom (Margaret)"
                  className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none min-h-[44px]"
                />
              </div>
              <div className="min-w-0">
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Primary Physician (Optional)
                </label>
                <input
                  type="text"
                  maxLength={FIELD_LIMITS.physician}
                  value={primaryPhysician}
                  onChange={(e) => setPrimaryPhysician(e.target.value)}
                  placeholder="e.g. Dr. Eleanor Vance"
                  className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none min-h-[44px]"
                />
              </div>
              <div className="min-w-0">
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Preferred Pharmacy (Optional)
                </label>
                <input
                  type="text"
                  maxLength={FIELD_LIMITS.pharmacy}
                  value={preferredPharmacy}
                  onChange={(e) => setPreferredPharmacy(e.target.value)}
                  placeholder="e.g. Oakwood Pharmacy"
                  className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none min-h-[44px]"
                />
              </div>
            </div>

            <label className="flex items-start gap-2.5 text-sm text-slate-700 pt-1 cursor-pointer">
              <input
                type="checkbox"
                checked={includeSampleData}
                onChange={(e) => setIncludeSampleData(e.target.checked)}
                className="w-4 h-4 mt-0.5 rounded border-slate-300 text-teal-700"
              />
              <span>
                Include sample testing data (3 prescriptions with a refill alert, allergy, surgery,
                vitals, care contact, and doctor visit)
              </span>
            </label>

            <div className="pt-2 flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-2 text-xs text-slate-500">
                <Smartphone className="w-4 h-4 text-teal-700" />
                <span>Syncs live across all invited family devices</span>
              </div>
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60 transition-colors min-h-[44px]"
              >
                <Plus className="w-4 h-4" />
                {submitting ? 'Creating Circle...' : 'Create Care Circle'}
              </button>
            </div>
          </form>
        </section>
      </main>
    </div>
  );
};
