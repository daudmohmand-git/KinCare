import React, { useEffect, useMemo, useState } from 'react';
import { Activity, Plus, Trash2, X } from 'lucide-react';
import {
  collection,
  deleteDoc,
  doc,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  FIELD_LIMITS,
  trimTo,
  VITAL_META,
  type VitalReading,
  type VitalType,
} from '../types/care';

interface VitalsViewProps {
  circleId: string;
  currentUid: string;
  currentDisplayName: string;
  canEdit: boolean;
  isAdmin: boolean;
  vitals: VitalReading[];
  embedded?: boolean;
  openAddNonce?: number;
}

function defaultLocalDateTime(): string {
  const now = new Date();
  const offset = now.getTimezoneOffset();
  const local = new Date(now.getTime() - offset * 60_000);
  return local.toISOString().slice(0, 16);
}

export const VitalsView: React.FC<VitalsViewProps> = ({
  circleId,
  currentUid,
  currentDisplayName,
  canEdit,
  isAdmin,
  vitals,
  embedded = false,
  openAddNonce = 0,
}) => {
  const [filter, setFilter] = useState<'all' | VitalType>('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [type, setType] = useState<VitalType>('blood_pressure');
  const [value, setValue] = useState('');
  const [unit, setUnit] = useState(VITAL_META.blood_pressure.defaultUnit);
  const [recordedDate, setRecordedDate] = useState(defaultLocalDateTime);
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const latestByType = useMemo(() => {
    const map: Partial<Record<VitalType, VitalReading>> = {};
    for (const v of vitals) {
      if (!map[v.type]) {
        map[v.type] = v;
      }
    }
    return map;
  }, [vitals]);

  const filteredVitals = useMemo(() => {
    if (filter === 'all') return vitals;
    return vitals.filter((v) => v.type === filter);
  }, [vitals, filter]);

  const handleTypeChange = (next: VitalType) => {
    setType(next);
    setUnit(VITAL_META[next].defaultUnit);
  };

  const openModal = (preset?: VitalType) => {
    const target = preset || 'blood_pressure';
    setType(target);
    setUnit(VITAL_META[target].defaultUnit);
    setValue('');
    setRecordedDate(defaultLocalDateTime());
    setNotes('');
    setError(null);
    setModalOpen(true);
  };

  useEffect(() => {
    if (!openAddNonce || !canEdit) return;
    setType('blood_pressure');
    setUnit(VITAL_META.blood_pressure.defaultUnit);
    setValue('');
    setRecordedDate(defaultLocalDateTime());
    setNotes('');
    setError(null);
    setModalOpen(true);
  }, [openAddNonce, canEdit]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit) return;
    const cleanValue = trimTo(value, FIELD_LIMITS.vitalValue);
    const cleanUnit = trimTo(unit, FIELD_LIMITS.vitalUnit);
    if (!cleanValue || !cleanUnit || recordedDate.length < 10) {
      setError('Enter a reading value, unit, and date/time.');
      return;
    }

    setSaving(true);
    setError(null);

    const ref = doc(collection(db, 'careCircles', circleId, 'vitals'));
    try {
      const payload: Record<string, unknown> = {
        type,
        value: cleanValue,
        unit: cleanUnit,
        recordedDate: trimTo(recordedDate, 32),
        recordedByUid: currentUid,
        recordedByName: trimTo(currentDisplayName || 'Caregiver', FIELD_LIMITS.displayName),
        createdAt: serverTimestamp(),
      };
      if (notes.trim()) {
        payload.notes = trimTo(notes, FIELD_LIMITS.vitalNotes);
      }

      await setDoc(ref, payload);
      setModalOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to log vital reading.');
      handleFirestoreError(err, OperationType.CREATE, `careCircles/${circleId}/vitals`);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (reading: VitalReading) => {
    if (!isAdmin && reading.recordedByUid !== currentUid) return;
    const path = `careCircles/${circleId}/vitals/${reading.id}`;
    try {
      await deleteDoc(doc(db, 'careCircles', circleId, 'vitals', reading.id));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, path);
    }
  };

  return (
    <div className="space-y-6">
      {!embedded && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">
              Vitals Tracker
            </h1>
            <p className="text-sm text-slate-600 mt-0.5">
              Track blood pressure, blood sugar, heart rate, oxygen saturation, weight, and
              temperature between doctor visits.
            </p>
          </div>

          {canEdit && (
            <button
              type="button"
              onClick={() => openModal()}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 transition-colors whitespace-nowrap min-h-[44px] self-start sm:self-auto"
            >
              <Plus className="w-4 h-4" />
              Log Vital
            </button>
          )}
        </div>
      )}

      {/* Latest Readings Grid */}
      <div className="grid grid-cols-2 md:grid-cols-3 gap-3 sm:gap-4">
        {(Object.keys(VITAL_META) as VitalType[]).map((key) => {
          const meta = VITAL_META[key];
          const latest = latestByType[key];
          return (
            <div
              key={key}
              className="rounded-2xl bg-white border border-slate-200 p-4 flex flex-col justify-between gap-2"
            >
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-medium text-slate-500">{meta.label}</p>
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => openModal(key)}
                    aria-label={`Log ${meta.label}`}
                    className="text-xs font-medium text-teal-700 hover:text-teal-900"
                  >
                    + Log
                  </button>
                )}
              </div>
              {latest ? (
                <div>
                  <p className="text-xl sm:text-2xl font-bold text-slate-900 font-mono tabular-nums">
                    {latest.value}{' '}
                    <span className="text-xs font-normal text-slate-500">{latest.unit}</span>
                  </p>
                  <p className="text-xs text-slate-500 font-mono mt-1">
                    {latest.recordedDate.replace('T', ' ')}
                  </p>
                </div>
              ) : (
                <p className="text-sm text-slate-400 py-1">No reading yet</p>
              )}
            </div>
          );
        })}
      </div>

      {/* Filter Tabs */}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-xl w-full sm:w-fit max-w-full">
        <button
          type="button"
          onClick={() => setFilter('all')}
          className={`px-3 py-1.5 text-xs font-medium rounded-lg whitespace-nowrap min-h-[36px] ${
            filter === 'all' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
          }`}
        >
          All Vitals
        </button>
        {(Object.keys(VITAL_META) as VitalType[]).map((key) => (
          <button
            key={key}
            type="button"
            onClick={() => setFilter(key)}
            className={`px-3 py-1.5 text-xs font-medium rounded-lg whitespace-nowrap min-h-[36px] ${
              filter === key ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            {VITAL_META[key].label}
          </button>
        ))}
      </div>

      {filteredVitals.length === 0 ? (
        <div className="rounded-2xl bg-white border border-slate-200 p-10 text-center space-y-3">
          <Activity className="w-10 h-10 text-teal-700 mx-auto" />
          <h2 className="text-base font-semibold text-slate-900">No vital readings logged</h2>
          <p className="text-sm text-slate-600 max-w-md mx-auto">
            Log Mom&apos;s blood pressure, blood glucose, or weight so her doctors can see clear
            trends at the next visit.
          </p>
        </div>
      ) : (
        <div className="rounded-2xl bg-white border border-slate-200 divide-y divide-slate-100">
          {filteredVitals.map((v) => {
            const canDelete = isAdmin || v.recordedByUid === currentUid;
            return (
              <div
                key={v.id}
                className="p-4 flex items-center justify-between gap-4 hover:bg-slate-50/70 transition-colors"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span className="text-sm font-semibold text-slate-900">
                      {VITAL_META[v.type]?.label || v.type}
                    </span>
                    <span className="font-mono font-bold text-teal-800 tabular-nums text-sm">
                      {v.value} {v.unit}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500">
                    <span className="font-mono">{v.recordedDate.replace('T', ' ')}</span>
                    {' · '}Recorded by {v.recordedByName}
                    {v.notes ? ` · ${v.notes}` : ''}
                  </p>
                </div>

                {canDelete && (
                  <button
                    type="button"
                    onClick={() => handleDelete(v)}
                    aria-label="Delete vital reading"
                    className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-400 hover:text-rose-700 hover:bg-rose-50 shrink-0"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}

      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/50 backdrop-blur-xs p-0 sm:p-4">
          <div className="w-full max-w-md rounded-t-3xl sm:rounded-2xl bg-white border border-slate-200 p-5 sm:p-6 space-y-5 max-h-[92vh] overflow-y-auto overflow-x-hidden">
            <div className="w-10 h-1.5 bg-slate-200 rounded-full mx-auto sm:hidden" />

            <div className="flex items-center justify-between gap-4">
              <h2 className="text-lg font-semibold text-slate-900">Log Vital Reading</h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="Close log vital modal"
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
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Vital Sign *
                </label>
                <select
                  value={type}
                  onChange={(e) => handleTypeChange(e.target.value as VitalType)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none min-h-[44px]"
                >
                  {(Object.keys(VITAL_META) as VitalType[]).map((key) => (
                    <option key={key} value={key}>
                      {VITAL_META[key].label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="min-w-0">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Reading Value *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={FIELD_LIMITS.vitalValue}
                    value={value}
                    onChange={(e) => setValue(e.target.value)}
                    placeholder={VITAL_META[type].placeholder}
                    className="w-full min-w-0 rounded-xl border border-slate-300 px-3.5 py-2 text-sm font-mono text-slate-900 focus:border-teal-600 focus:outline-none min-h-[44px]"
                  />
                </div>
                <div className="min-w-0">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Unit *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={FIELD_LIMITS.vitalUnit}
                    value={unit}
                    onChange={(e) => setUnit(e.target.value)}
                    className="w-full min-w-0 rounded-xl border border-slate-300 px-3.5 py-2 text-sm font-mono text-slate-900 focus:border-teal-600 focus:outline-none min-h-[44px]"
                  />
                </div>
              </div>

              <div className="min-w-0">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Date &amp; Time *
                </label>
                <input
                  type="datetime-local"
                  required
                  value={recordedDate}
                  onChange={(e) => setRecordedDate(e.target.value)}
                  className="w-full min-w-0 max-w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm font-mono text-slate-900 focus:border-teal-600 focus:outline-none min-h-[44px]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Context / Notes
                </label>
                <input
                  type="text"
                  maxLength={FIELD_LIMITS.vitalNotes}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="e.g. Fasting morning reading, seated 5 min"
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none min-h-[44px]"
                />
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
                  {saving ? 'Saving...' : 'Save Reading'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
