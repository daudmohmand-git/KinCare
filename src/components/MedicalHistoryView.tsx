import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Edit3,
  FileHeart,
  Plus,
  Stethoscope,
  Trash2,
  X,
} from 'lucide-react';
import {
  collection,
  deleteDoc,
  doc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  FIELD_LIMITS,
  trimTo,
  type MedicalEvent,
  type MedicalEventCategory,
  type MedicalEventSeverity,
} from '../types/care';

interface MedicalHistoryViewProps {
  circleId: string;
  currentUid: string;
  canEdit: boolean;
  events: MedicalEvent[];
}

const SEVERITY_OPTIONS: Record<MedicalEventCategory, MedicalEventSeverity[]> = {
  allergy: ['Severe', 'Moderate', 'Mild'],
  condition: ['Active', 'Managed', 'Resolved'],
  surgery: ['Completed', 'Resolved', 'Active'],
};

const CATEGORY_LABELS: Record<MedicalEventCategory, string> = {
  allergy: 'Allergy',
  surgery: 'Surgery / Procedure',
  condition: 'Major Health Event',
};

export const MedicalHistoryView: React.FC<MedicalHistoryViewProps> = ({
  circleId,
  currentUid,
  canEdit,
  events,
}) => {
  const [filter, setFilter] = useState<'all' | MedicalEventCategory>('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingEvent, setEditingEvent] = useState<MedicalEvent | null>(null);
  const [category, setCategory] = useState<MedicalEventCategory>('allergy');
  const [title, setTitle] = useState('');
  const [severityOrStatus, setSeverityOrStatus] = useState<MedicalEventSeverity>('Severe');
  const [eventDate, setEventDate] = useState('');
  const [providerOrFacility, setProviderOrFacility] = useState('');
  const [reactionOrDetails, setReactionOrDetails] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const allergies = useMemo(
    () => events.filter((e) => e.category === 'allergy'),
    [events]
  );
  const surgeries = useMemo(
    () => events.filter((e) => e.category === 'surgery'),
    [events]
  );
  const conditions = useMemo(
    () => events.filter((e) => e.category === 'condition'),
    [events]
  );

  const filteredEvents = useMemo(() => {
    if (filter === 'all') return events;
    return events.filter((e) => e.category === filter);
  }, [events, filter]);

  const openNewModal = (presetCategory: MedicalEventCategory) => {
    setEditingEvent(null);
    setCategory(presetCategory);
    setSeverityOrStatus(SEVERITY_OPTIONS[presetCategory][0]);
    setTitle('');
    setEventDate('');
    setProviderOrFacility('');
    setReactionOrDetails('');
    setError(null);
    setModalOpen(true);
  };

  const openEditModal = (ev: MedicalEvent) => {
    setEditingEvent(ev);
    setCategory(ev.category);
    setSeverityOrStatus(ev.severityOrStatus);
    setTitle(ev.title);
    setEventDate(ev.eventDate || '');
    setProviderOrFacility(ev.providerOrFacility || '');
    setReactionOrDetails(ev.reactionOrDetails || '');
    setError(null);
    setModalOpen(true);
  };

  const handleCategoryChange = (next: MedicalEventCategory) => {
    setCategory(next);
    if (!SEVERITY_OPTIONS[next].includes(severityOrStatus)) {
      setSeverityOrStatus(SEVERITY_OPTIONS[next][0]);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit) return;
    const cleanTitle = trimTo(title, FIELD_LIMITS.eventTitle);
    if (!cleanTitle) {
      setError('Please enter a title or allergy name.');
      return;
    }

    setSaving(true);
    setError(null);

    const payload: Record<string, unknown> = {
      category,
      title: cleanTitle,
      severityOrStatus,
      eventDate: trimTo(eventDate, FIELD_LIMITS.eventDate),
      providerOrFacility: trimTo(providerOrFacility, FIELD_LIMITS.providerOrFacility),
      reactionOrDetails: trimTo(reactionOrDetails, FIELD_LIMITS.reactionOrDetails),
      updatedAt: serverTimestamp(),
    };

    try {
      if (editingEvent) {
        await updateDoc(
          doc(db, 'careCircles', circleId, 'medicalEvents', editingEvent.id),
          payload
        );
      } else {
        const ref = doc(collection(db, 'careCircles', circleId, 'medicalEvents'));
        await setDoc(ref, {
          ...payload,
          createdBy: currentUid,
          createdAt: serverTimestamp(),
        });
      }
      setModalOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save medical history record.');
      handleFirestoreError(
        err,
        editingEvent ? OperationType.UPDATE : OperationType.CREATE,
        `careCircles/${circleId}/medicalEvents`
      );
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (ev: MedicalEvent) => {
    if (!canEdit) return;
    const path = `careCircles/${circleId}/medicalEvents/${ev.id}`;
    try {
      await deleteDoc(doc(db, 'careCircles', circleId, 'medicalEvents', ev.id));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, path);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Medical History &amp; Allergies
          </h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Documented allergies, major health events, diagnoses, and past surgeries.
          </p>
        </div>

        {canEdit && (
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => openNewModal('allergy')}
              className="inline-flex items-center gap-2 rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 transition-colors min-h-[44px]"
            >
              <Plus className="w-4 h-4" />
              Add History Record
            </button>
          </div>
        )}
      </div>

      {/* Summary Counts */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 sm:gap-4">
        <div className="rounded-2xl bg-white border border-slate-200 p-4 min-w-0">
          <p className="text-xs font-medium text-slate-500">Allergies</p>
          <p className="text-2xl font-bold text-slate-900 font-mono tabular-nums mt-1">
            {allergies.length}
          </p>
        </div>
        <div className="rounded-2xl bg-white border border-slate-200 p-4 min-w-0">
          <p className="text-xs font-medium text-slate-500">Health Events</p>
          <p className="text-2xl font-bold text-slate-900 font-mono tabular-nums mt-1">
            {conditions.length}
          </p>
        </div>
        <div className="col-span-2 sm:col-span-1 rounded-2xl bg-white border border-slate-200 p-4 min-w-0">
          <p className="text-xs font-medium text-slate-500">Surgeries</p>
          <p className="text-2xl font-bold text-slate-900 font-mono tabular-nums mt-1">
            {surgeries.length}
          </p>
        </div>
      </div>

      {/* Category Filter Tabs */}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-xl w-full sm:w-fit max-w-full">
        {(
          [
            { id: 'all', label: 'All Records' },
            { id: 'allergy', label: 'Allergies' },
            { id: 'condition', label: 'Major Health Events' },
            { id: 'surgery', label: 'Surgeries' },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setFilter(tab.id)}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap min-h-[36px] ${
              filter === tab.id
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {filteredEvents.length === 0 ? (
        <div className="rounded-2xl bg-white border border-slate-200 p-10 text-center space-y-4">
          <FileHeart className="w-10 h-10 text-teal-700 mx-auto" />
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-slate-900">
              No medical history entries here yet
            </h2>
            <p className="text-sm text-slate-600 max-w-md mx-auto">
              Record drug or food allergies, past surgeries, and major health conditions so every
              family member and clinician stays informed.
            </p>
          </div>
          {canEdit && (
            <div className="flex flex-wrap justify-center gap-2.5">
              <button
                type="button"
                onClick={() => openNewModal('allergy')}
                className="rounded-xl bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 min-h-[44px]"
              >
                Add Allergy
              </button>
              <button
                type="button"
                onClick={() => openNewModal('surgery')}
                className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 min-h-[44px]"
              >
                Add Surgery
              </button>
              <button
                type="button"
                onClick={() => openNewModal('condition')}
                className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 min-h-[44px]"
              >
                Add Health Event
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {filteredEvents.map((ev) => {
            const isSevereAllergy =
              ev.category === 'allergy' && ev.severityOrStatus === 'Severe';

            return (
              <article
                key={ev.id}
                className={`rounded-2xl bg-white border p-5 flex flex-col sm:flex-row sm:items-start justify-between gap-4 ${
                  isSevereAllergy ? 'border-rose-300' : 'border-slate-200'
                }`}
              >
                <div className="space-y-1.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                    <span
                      className={`font-semibold inline-flex items-center gap-1 ${
                        isSevereAllergy
                          ? 'text-rose-700'
                          : ev.category === 'allergy'
                          ? 'text-amber-700'
                          : 'text-teal-800'
                      }`}
                    >
                      {ev.category === 'allergy' ? (
                        <AlertTriangle className="w-3.5 h-3.5" />
                      ) : (
                        <Stethoscope className="w-3.5 h-3.5" />
                      )}
                      {CATEGORY_LABELS[ev.category]}
                    </span>
                    <span aria-hidden="true" className="text-slate-300">
                      ·
                    </span>
                    <span
                      className={`font-medium ${
                        isSevereAllergy ? 'text-rose-700' : 'text-slate-700'
                      }`}
                    >
                      {ev.severityOrStatus}
                    </span>
                    {ev.eventDate && (
                      <>
                        <span aria-hidden="true" className="text-slate-300">
                          ·
                        </span>
                        <span className="font-mono text-slate-500">{ev.eventDate}</span>
                      </>
                    )}
                    {ev.providerOrFacility && (
                      <>
                        <span aria-hidden="true" className="text-slate-300">
                          ·
                        </span>
                        <span className="text-slate-600">{ev.providerOrFacility}</span>
                      </>
                    )}
                  </div>

                  <h3 className="text-base font-semibold text-slate-900">{ev.title}</h3>

                  {ev.reactionOrDetails && (
                    <p className="text-sm text-slate-600 leading-relaxed">
                      {ev.reactionOrDetails}
                    </p>
                  )}
                </div>

                {canEdit && (
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => openEditModal(ev)}
                      aria-label={`Edit ${ev.title}`}
                      className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-900 hover:bg-slate-100"
                    >
                      <Edit3 className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(ev)}
                      aria-label={`Delete ${ev.title}`}
                      className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-400 hover:text-rose-700 hover:bg-rose-50"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/50 backdrop-blur-xs p-0 sm:p-4">
          <div className="w-full max-w-lg rounded-t-3xl sm:rounded-2xl bg-white border border-slate-200 p-5 sm:p-6 space-y-5 max-h-[92vh] overflow-y-auto overflow-x-hidden">
            <div className="w-10 h-1.5 bg-slate-200 rounded-full mx-auto sm:hidden" />

            <div className="flex items-center justify-between gap-4">
              <h2 className="text-lg font-semibold text-slate-900">
                {editingEvent ? 'Edit History Record' : 'Add Medical History Record'}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="Close medical history form"
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {error && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
                {error}
              </div>
            )}

            <form onSubmit={handleSave} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="min-w-0">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Record Type *
                  </label>
                  <select
                    value={category}
                    onChange={(e) =>
                      handleCategoryChange(e.target.value as MedicalEventCategory)
                    }
                    className="w-full min-w-0 max-w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none min-h-[44px]"
                  >
                    <option value="allergy">Allergy</option>
                    <option value="condition">Major Health Event / Condition</option>
                    <option value="surgery">Surgery / Procedure</option>
                  </select>
                </div>
                <div className="min-w-0">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    {category === 'allergy' ? 'Severity *' : 'Status *'}
                  </label>
                  <select
                    value={severityOrStatus}
                    onChange={(e) =>
                      setSeverityOrStatus(e.target.value as MedicalEventSeverity)
                    }
                    className="w-full min-w-0 max-w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none min-h-[44px]"
                  >
                    {SEVERITY_OPTIONS[category].map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="sm:col-span-2 min-w-0">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    {category === 'allergy'
                      ? 'Allergen / Medication *'
                      : category === 'surgery'
                      ? 'Surgery or Procedure Name *'
                      : 'Health Event or Condition *'}
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={FIELD_LIMITS.eventTitle}
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder={
                      category === 'allergy'
                        ? 'e.g. Penicillin or Sulfa drugs'
                        : category === 'surgery'
                        ? 'e.g. Right Knee Replacement'
                        : 'e.g. Type 2 Diabetes / Atrial Fibrillation'
                    }
                    className="w-full min-w-0 rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none min-h-[44px]"
                  />
                </div>
                <div className="min-w-0">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Date or Year
                  </label>
                  <input
                    type="text"
                    maxLength={FIELD_LIMITS.eventDate}
                    value={eventDate}
                    onChange={(e) => setEventDate(e.target.value)}
                    placeholder="e.g. 2021-06-14 or 2019"
                    className="w-full min-w-0 rounded-xl border border-slate-300 px-3.5 py-2 text-sm font-mono text-slate-900 focus:border-teal-600 focus:outline-none min-h-[44px]"
                  />
                </div>
                <div className="min-w-0">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Doctor or Hospital
                  </label>
                  <input
                    type="text"
                    maxLength={FIELD_LIMITS.providerOrFacility}
                    value={providerOrFacility}
                    onChange={(e) => setProviderOrFacility(e.target.value)}
                    placeholder="e.g. St. Jude Medical Center"
                    className="w-full min-w-0 rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none min-h-[44px]"
                  />
                </div>
                <div className="sm:col-span-2 min-w-0">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    {category === 'allergy' ? 'Reaction & Emergency Notes' : 'Clinical Details'}
                  </label>
                  <textarea
                    rows={3}
                    maxLength={FIELD_LIMITS.reactionOrDetails}
                    value={reactionOrDetails}
                    onChange={(e) => setReactionOrDetails(e.target.value)}
                    placeholder={
                      category === 'allergy'
                        ? 'e.g. Hives and throat swelling within 20 minutes'
                        : 'e.g. Implant serial number, recovery notes, or ongoing monitoring'
                    }
                    className="w-full min-w-0 rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="rounded-xl border border-slate-300 px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 min-h-[44px]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-xl bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60 min-h-[44px]"
                >
                  {saving ? 'Saving...' : editingEvent ? 'Save Changes' : 'Save Record'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
