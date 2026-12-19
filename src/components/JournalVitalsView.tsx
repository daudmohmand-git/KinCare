import React, { useEffect, useMemo, useState } from 'react';
import { Activity, ArrowRight, NotebookPen, Pin, Plus } from 'lucide-react';
import {
  VITAL_META,
  type CareNote,
  type PrivateCareNote,
  type VitalReading,
  type VitalType,
} from '../types/care';
import { CareNotesView } from './CareNotesView';
import { VitalsView } from './VitalsView';

interface JournalVitalsViewProps {
  circleId: string;
  patientName: string;
  currentUid: string;
  currentDisplayName: string;
  canEdit: boolean;
  isAdmin: boolean;
  vitals: VitalReading[];
  sharedNotes: CareNote[];
  privateNotes: PrivateCareNote[];
  focusRequest?: { subTab: 'notes' | 'vitals'; openModal?: boolean; nonce: number } | null;
}

export const JournalVitalsView: React.FC<JournalVitalsViewProps> = ({
  circleId,
  patientName,
  currentUid,
  currentDisplayName,
  canEdit,
  isAdmin,
  vitals,
  sharedNotes,
  privateNotes,
  focusRequest = null,
}) => {
  const [subTab, setSubTab] = useState<'notes' | 'vitals'>('notes');
  const [vitalModalNonce, setVitalModalNonce] = useState(0);
  const [noteModalRequest, setNoteModalRequest] = useState<{
    scope: 'shared' | 'private';
    nonce: number;
  } | null>(null);

  useEffect(() => {
    if (!focusRequest) return;
    setSubTab(focusRequest.subTab);
    if (focusRequest.openModal) {
      if (focusRequest.subTab === 'notes') {
        setNoteModalRequest({
          scope: canEdit ? 'shared' : 'private',
          nonce: focusRequest.nonce,
        });
      } else if (canEdit) {
        setVitalModalNonce(focusRequest.nonce);
      }
    }
  }, [focusRequest, canEdit]);

  const latestVitalsSummary = useMemo(() => {
    const seen = new Set<VitalType>();
    const latest: VitalReading[] = [];
    for (const v of vitals) {
      if (!seen.has(v.type)) {
        seen.add(v.type);
        latest.push(v);
      }
      if (latest.length >= 3) break;
    }
    return latest;
  }, [vitals]);

  const pinnedSharedNote = useMemo(() => {
    return sharedNotes.find((n) => n.pinned) || null;
  }, [sharedNotes]);

  const triggerNewNote = (scope: 'shared' | 'private') => {
    setSubTab('notes');
    setNoteModalRequest((prev) => ({
      scope,
      nonce: (prev?.nonce || 0) + 1,
    }));
  };

  const triggerLogVital = () => {
    if (!canEdit) return;
    setSubTab('vitals');
    setVitalModalNonce((n) => n + 1);
  };

  const totalNotesCount = sharedNotes.length + privateNotes.length;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Journal &amp; Vitals
          </h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Track {patientName}&apos;s vital readings alongside shared family handoff notes and your
            private caregiver notes.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {subTab === 'notes' ? (
            <>
              {canEdit && (
                <button
                  type="button"
                  onClick={triggerLogVital}
                  className="inline-flex items-center justify-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm font-semibold text-emerald-900 hover:bg-emerald-100 transition-colors whitespace-nowrap min-h-[44px]"
                >
                  <Activity className="w-4 h-4 text-emerald-700 shrink-0" />
                  Log Vital
                </button>
              )}
              <button
                type="button"
                onClick={() => triggerNewNote(canEdit ? 'shared' : 'private')}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 transition-colors whitespace-nowrap min-h-[44px]"
              >
                <Plus className="w-4 h-4 shrink-0" />
                Write Note
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => triggerNewNote(canEdit ? 'shared' : 'private')}
                className="inline-flex items-center justify-center gap-2 rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-2.5 text-sm font-semibold text-indigo-900 hover:bg-indigo-100 transition-colors whitespace-nowrap min-h-[44px]"
              >
                <NotebookPen className="w-4 h-4 text-indigo-700 shrink-0" />
                Write Note
              </button>
              {canEdit && (
                <button
                  type="button"
                  onClick={triggerLogVital}
                  className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800 transition-colors whitespace-nowrap min-h-[44px]"
                >
                  <Plus className="w-4 h-4 shrink-0" />
                  Log Vital
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {/* Primary Section Switcher */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-xl w-full sm:w-fit max-w-full">
          <button
            type="button"
            onClick={() => setSubTab('notes')}
            className={`inline-flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-medium rounded-lg whitespace-nowrap min-h-[40px] transition-colors ${
              subTab === 'notes'
                ? 'bg-white text-slate-900 shadow-xs font-semibold'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <NotebookPen className="w-4 h-4 text-teal-700 shrink-0" />
            <span>Care Notes ({totalNotesCount})</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('vitals')}
            className={`inline-flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-medium rounded-lg whitespace-nowrap min-h-[40px] transition-colors ${
              subTab === 'vitals'
                ? 'bg-white text-slate-900 shadow-xs font-semibold'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Activity className="w-4 h-4 text-teal-700 shrink-0" />
            <span>Vitals ({vitals.length})</span>
          </button>
        </div>

        {/* Cross-context glance bar */}
        {subTab === 'notes' && latestVitalsSummary.length > 0 && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600 min-w-0">
            <span className="font-medium text-slate-700">Latest vitals:</span>
            {latestVitalsSummary.map((v, idx) => (
              <React.Fragment key={v.id}>
                {idx > 0 && (
                  <span aria-hidden="true" className="text-slate-300">
                    ·
                  </span>
                )}
                <span>
                  {VITAL_META[v.type]?.label || v.type}{' '}
                  <strong className="font-mono tabular-nums text-slate-900">
                    {v.value} {v.unit}
                  </strong>
                </span>
              </React.Fragment>
            ))}
            <button
              type="button"
              onClick={() => setSubTab('vitals')}
              className="inline-flex items-center gap-1 font-semibold text-teal-700 hover:text-teal-900 whitespace-nowrap"
            >
              <span>All vitals</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {subTab === 'vitals' && pinnedSharedNote && (
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 min-w-0 max-w-full">
            <Pin className="w-3.5 h-3.5 text-teal-700 shrink-0" />
            <span className="truncate max-w-full sm:max-w-sm min-w-0">
              <strong className="font-medium text-slate-900">
                {pinnedSharedNote.title || 'Pinned note'}:
              </strong>{' '}
              {pinnedSharedNote.body}
            </span>
            <button
              type="button"
              onClick={() => setSubTab('notes')}
              className="inline-flex items-center gap-1 font-semibold text-teal-700 hover:text-teal-900 whitespace-nowrap shrink-0"
            >
              <span>Open notes</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {subTab === 'notes' ? (
        <CareNotesView
          circleId={circleId}
          currentUid={currentUid}
          currentDisplayName={currentDisplayName}
          canEditShared={canEdit}
          isAdmin={isAdmin}
          sharedNotes={sharedNotes}
          privateNotes={privateNotes}
          embedded
          openNewRequest={noteModalRequest}
        />
      ) : (
        <VitalsView
          circleId={circleId}
          currentUid={currentUid}
          currentDisplayName={currentDisplayName}
          canEdit={canEdit}
          isAdmin={isAdmin}
          vitals={vitals}
          embedded
          openAddNonce={vitalModalNonce}
        />
      )}
    </div>
  );
};
