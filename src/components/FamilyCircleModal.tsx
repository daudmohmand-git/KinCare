import React, { useState } from 'react';
import { Lock, MailPlus, RotateCcw, Shield, Trash2, Users, X } from 'lucide-react';
import {
  collection,
  deleteDoc,
  doc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { resetCircleData } from '../lib/sampleData';
import {
  FIELD_LIMITS,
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
}) => {
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<'caregiver' | 'viewer'>('caregiver');
  const [sending, setSending] = useState(false);
  const [confirmingReset, setConfirmingReset] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  if (!open) return null;

  const isAdmin = currentRole === 'admin';
  const pendingInvites = invites.filter((i) => i.status === 'pending');

  const handleSendInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin) return;
    const cleanEmail = trimTo(inviteEmail, FIELD_LIMITS.email).toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      setError('Enter a valid Google account email address.');
      return;
    }

    setSending(true);
    setError(null);
    setSuccess(null);

    const inviteRef = doc(collection(db, 'invites'));
    try {
      await setDoc(inviteRef, {
        circleId: circle.id,
        circleName: circle.name,
        patientName: circle.patientName,
        invitedEmail: cleanEmail,
        role: inviteRole,
        status: 'pending',
        createdBy: currentUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setInviteEmail('');
      setSuccess(
        `Invite created for ${cleanEmail}. When they sign in to KinCare with that Google email, the invitation appears automatically.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create invite.');
      handleFirestoreError(err, OperationType.CREATE, `invites/${inviteRef.id}`);
    } finally {
      setSending(false);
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
            Only verified Google accounts explicitly invited by an Admin can access Mom&apos;s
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
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <MailPlus className="w-4 h-4 text-teal-700" />
              Invite a Family Member
            </h3>
            <div className="flex flex-col sm:flex-row gap-2.5">
              <input
                type="email"
                required
                maxLength={FIELD_LIMITS.email}
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                placeholder="sibling@gmail.com"
                className="w-full min-w-0 sm:flex-1 rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none min-h-[44px]"
              />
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
                      {invite.invitedEmail}
                    </p>
                    <p className="text-xs text-slate-500 capitalize">
                      {invite.role} · Waiting for sign-in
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
