import React, { useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Clock,
  LayoutList,
  List,
  Lock,
  MapPin,
  NotebookPen,
  Phone,
  Pill,
  Pin,
  Plus,
  ShieldAlert,
  X,
} from 'lucide-react';
import {
  VITAL_META,
  type Appointment,
  type CareNote,
  type MedicalEvent,
  type Medication,
  type PrivateCareNote,
  type ScheduleSlot,
  type VitalReading,
} from '../types/care';
import { NoteAttachmentViewer } from './NoteAttachmentViewer';

interface TodayDashboardViewProps {
  circleId: string;
  patientName: string;
  currentUid: string;
  canEdit: boolean;
  medications: Medication[];
  appointments: Appointment[];
  medicalEvents: MedicalEvent[];
  vitals: VitalReading[];
  sharedNotes: CareNote[];
  privateNotes: PrivateCareNote[];
  onNavigateTab: (
    tab: 'meds' | 'history' | 'journal' | 'appointments' | 'doctors' | 'emergency'
  ) => void;
  onOpenQuickNote: () => void;
  onOpenQuickVital: () => void;
  onLoadSampleData?: () => void;
  onDismissSamplePrompt?: () => void;
  hideSamplePrompt?: boolean;
  seedingSampleData?: boolean;
}

const SCHEDULE_SLOTS: ScheduleSlot[] = ['Morning', 'Midday', 'Evening', 'Bedtime'];

function toLocalYmd(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function addDaysYmd(ymd: string, deltaDays: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1);
  dt.setDate(dt.getDate() + deltaDays);
  return toLocalYmd(dt);
}

function formatDayHeading(ymd: string, todayYmd: string): { title: string; relative: string | null } {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1);
  const title = dt.toLocaleDateString([], {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
  });

  if (ymd === todayYmd) return { title, relative: 'Today' };
  if (ymd === addDaysYmd(todayYmd, 1)) return { title, relative: 'Tomorrow' };
  if (ymd === addDaysYmd(todayYmd, -1)) return { title, relative: 'Yesterday' };
  return { title, relative: null };
}

function formatApptTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

function formatFullApptDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString([], {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function timestampToLocalYmd(ts?: { toDate?: () => Date }): string | null {
  if (!ts || typeof ts.toDate !== 'function') return null;
  return toLocalYmd(ts.toDate());
}

function formatNoteTime(ts?: { toDate?: () => Date }): string {
  if (!ts || typeof ts.toDate !== 'function') return 'Just now';
  return ts.toDate().toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export const TodayDashboardView: React.FC<TodayDashboardViewProps> = ({
  circleId,
  patientName,
  currentUid,
  canEdit,
  medications,
  appointments,
  medicalEvents,
  vitals,
  sharedNotes,
  privateNotes,
  onNavigateTab,
  onOpenQuickNote,
  onOpenQuickVital,
  onLoadSampleData,
  onDismissSamplePrompt,
  hideSamplePrompt = false,
  seedingSampleData = false,
}) => {
  const todayYmd = useMemo(() => toLocalYmd(new Date()), []);
  const [selectedDate, setSelectedDate] = useState<string>(todayYmd);
  const [confirmDismissSample, setConfirmDismissSample] = useState(false);
  const [medScheduleView, setMedScheduleView] = useState<'detail' | 'list'>(() => {
    if (typeof window !== 'undefined' && window.innerWidth < 768) {
      return 'list';
    }
    return 'detail';
  });
  const [mobileApptIndex, setMobileApptIndex] = useState<number>(0);
  const [swipeOffsetX, setSwipeOffsetX] = useState<number>(0);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);

  const dayHeading = useMemo(
    () => formatDayHeading(selectedDate, todayYmd),
    [selectedDate, todayYmd]
  );

  // Active medications & refill alerts
  const activeMeds = useMemo(
    () => medications.filter((m) => m.status === 'active'),
    [medications]
  );

  const refillAlertMeds = useMemo(
    () =>
      activeMeds
        .filter((m) => m.pillCount <= m.refillThreshold)
        .sort((a, b) => a.pillCount - b.pillCount),
    [activeMeds]
  );

  const medsBySlot = useMemo(() => {
    const groups: Record<ScheduleSlot | 'As Needed', Medication[]> = {
      Morning: [],
      Midday: [],
      Evening: [],
      Bedtime: [],
      'As Needed': [],
    };
    for (const med of activeMeds) {
      if (!med.scheduleTimes || med.scheduleTimes.length === 0) {
        groups['As Needed'].push(med);
      } else {
        for (const slot of med.scheduleTimes) {
          if (groups[slot]) groups[slot].push(med);
        }
      }
    }
    return groups;
  }, [activeMeds]);

  // Appointments on selected day (for summary count) + upcoming scheduled appointments
  const dayAppointments = useMemo(() => {
    return appointments
      .filter((a) => a.status !== 'cancelled' && a.dateTimeIso.slice(0, 10) === selectedDate)
      .sort((a, b) => a.dateTimeIso.localeCompare(b.dateTimeIso));
  }, [appointments, selectedDate]);

  const upcomingAppointments = useMemo(() => {
    return appointments
      .filter((a) => a.status === 'scheduled' && a.dateTimeIso.slice(0, 10) >= todayYmd)
      .sort((a, b) => a.dateTimeIso.localeCompare(b.dateTimeIso));
  }, [appointments, todayYmd]);

  const desktopUpcomingAppointments = useMemo(
    () => upcomingAppointments.slice(0, 3),
    [upcomingAppointments]
  );

  const safeMobileApptIndex =
    upcomingAppointments.length === 0
      ? 0
      : Math.min(mobileApptIndex, upcomingAppointments.length - 1);
  const activeMobileAppointment = upcomingAppointments[safeMobileApptIndex] || null;
  const activeMobileApptYmd = activeMobileAppointment
    ? activeMobileAppointment.dateTimeIso.slice(0, 10)
    : null;
  const activeMobileApptIsToday = activeMobileApptYmd === todayYmd;

  const handleApptTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    const touch = e.touches[0];
    if (!touch) return;
    touchStartRef.current = { x: touch.clientX, y: touch.clientY };
    setSwipeOffsetX(0);
  };

  const handleApptTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (!touchStartRef.current || upcomingAppointments.length <= 1) return;
    const touch = e.touches[0];
    if (!touch) return;
    const dx = touch.clientX - touchStartRef.current.x;
    const dy = touch.clientY - touchStartRef.current.y;
    if (Math.abs(dx) > Math.abs(dy) && Math.abs(dx) > 6) {
      setSwipeOffsetX(Math.max(-90, Math.min(90, dx * 0.55)));
    }
  };

  const handleApptTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    const start = touchStartRef.current;
    touchStartRef.current = null;
    setSwipeOffsetX(0);
    if (!start || upcomingAppointments.length <= 1) return;
    const touch = e.changedTouches[0];
    if (!touch) return;
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    if (Math.abs(dx) < 45 || Math.abs(dx) <= Math.abs(dy)) return;
    // Swipe right -> next appointment; swipe left -> previous appointment
    if (dx > 0) {
      setMobileApptIndex((prev) =>
        Math.min(upcomingAppointments.length - 1, Math.min(prev, upcomingAppointments.length - 1) + 1)
      );
    } else {
      setMobileApptIndex((prev) =>
        Math.max(0, Math.min(prev, upcomingAppointments.length - 1) - 1)
      );
    }
  };

  // Severe allergies for safety awareness
  const severeAllergies = useMemo(
    () =>
      medicalEvents.filter(
        (ev) => ev.category === 'allergy' && ev.severityOrStatus === 'Severe'
      ),
    [medicalEvents]
  );

  // Notes: prioritize notes from selectedDate or pinned/recent notes
  const { daySharedNotes, recentSharedNotes, pinnedNotes } = useMemo(() => {
    const sorted = [...sharedNotes].sort((a, b) => {
      const bMs = b.updatedAt?.toMillis?.() || b.createdAt?.toMillis?.() || 0;
      const aMs = a.updatedAt?.toMillis?.() || a.createdAt?.toMillis?.() || 0;
      return bMs - aMs;
    });
    const onDay = sorted.filter((n) => {
      const d = timestampToLocalYmd(n.updatedAt || n.createdAt);
      return d === selectedDate;
    });
    return {
      daySharedNotes: onDay,
      recentSharedNotes: sorted.slice(0, 4),
      pinnedNotes: sorted.filter((n) => n.pinned),
    };
  }, [sharedNotes, selectedDate]);

  const dayPrivateNotes = useMemo(() => {
    return privateNotes
      .filter((n) => timestampToLocalYmd(n.updatedAt || n.createdAt) === selectedDate)
      .sort((a, b) => {
        const bMs = b.updatedAt?.toMillis?.() || b.createdAt?.toMillis?.() || 0;
        const aMs = a.updatedAt?.toMillis?.() || a.createdAt?.toMillis?.() || 0;
        return bMs - aMs;
      });
  }, [privateNotes, selectedDate]);

  // Vitals recorded on selected day
  const dayVitals = useMemo(
    () => vitals.filter((v) => v.recordedDate.slice(0, 10) === selectedDate),
    [vitals, selectedDate]
  );

  const isCircleEmpty =
    medications.length === 0 &&
    appointments.length === 0 &&
    vitals.length === 0 &&
    sharedNotes.length === 0 &&
    medicalEvents.length === 0;

  const alertCount = refillAlertMeds.length + pinnedNotes.length;
  const visibleSharedNotes = daySharedNotes.length > 0 ? daySharedNotes : recentSharedNotes;

  return (
    <div className="space-y-6">
      {/* Day Selector & Overview Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">
              {dayHeading.title}
            </h1>
            {dayHeading.relative && (
              <>
                <span aria-hidden="true" className="text-slate-300">
                  ·
                </span>
                <span className="text-sm font-semibold text-teal-800">
                  {dayHeading.relative}
                </span>
              </>
            )}
          </div>
          <p className="text-sm text-slate-600 mt-0.5 tabular-nums">
            {patientName}&apos;s daily care plan · {dayAppointments.length} appointment
            {dayAppointments.length === 1 ? '' : 's'} · {activeMeds.length} active medication
            {activeMeds.length === 1 ? '' : 's'} · {alertCount} alert{alertCount === 1 ? '' : 's'}
          </p>
        </div>

        {/* Date Controls */}
        <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto shrink-0">
          <div className="inline-flex items-center rounded-xl border border-slate-200 bg-white p-1 max-w-full">
            <button
              type="button"
              onClick={() => setSelectedDate((d) => addDaysYmd(d, -1))}
              aria-label="Previous day"
              className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setSelectedDate(todayYmd)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg min-h-[38px] whitespace-nowrap ${
                selectedDate === todayYmd
                  ? 'bg-teal-700 text-white'
                  : 'text-slate-700 hover:bg-slate-100'
              }`}
            >
              Today
            </button>
            <button
              type="button"
              onClick={() => setSelectedDate(addDaysYmd(todayYmd, 1))}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg min-h-[38px] whitespace-nowrap ${
                selectedDate === addDaysYmd(todayYmd, 1)
                  ? 'bg-teal-700 text-white'
                  : 'text-slate-700 hover:bg-slate-100'
              }`}
            >
              Tomorrow
            </button>
            <button
              type="button"
              onClick={() => setSelectedDate((d) => addDaysYmd(d, 1))}
              aria-label="Next day"
              className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          <input
            type="date"
            aria-label="Pick a specific date"
            value={selectedDate}
            onChange={(e) => {
              if (e.target.value) setSelectedDate(e.target.value);
            }}
            className="min-w-0 max-w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-mono text-slate-800 focus:border-teal-600 focus:outline-none min-h-[46px]"
          />
        </div>
      </div>

      {/* Empty Circle Onboarding Prompt */}
      {isCircleEmpty && !hideSamplePrompt && (
        <section className="relative rounded-2xl bg-white border border-slate-200 p-6 sm:p-8">
          {onDismissSamplePrompt && !confirmDismissSample && (
            <button
              type="button"
              onClick={() => setConfirmDismissSample(true)}
              aria-label="Dismiss sample data card"
              className="absolute top-3 right-3 inline-flex items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 transition-colors min-h-[36px] min-w-[36px]"
            >
              <X className="w-4 h-4" />
            </button>
          )}

          {confirmDismissSample ? (
            <div className="space-y-4">
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-slate-900">
                  Do not show sample data again?
                </h2>
                <p className="text-sm text-slate-600">
                  This removes the Load Sample Data option from this screen and from the menu.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setConfirmDismissSample(false);
                    onDismissSamplePrompt?.();
                  }}
                  className="inline-flex items-center justify-center rounded-xl bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 transition-colors min-h-[42px]"
                >
                  Do not show again
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDismissSample(false)}
                  className="inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors min-h-[42px]"
                >
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pr-8 sm:pr-10">
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-slate-900">
                  Start building {patientName}&apos;s daily care plan
                </h2>
                <p className="text-sm text-slate-600 max-w-xl">
                  Add medications, doctor visits, vitals, or caregiver notes—or load realistic sample
                  data to explore the full daily dashboard immediately.
                </p>
              </div>
              {canEdit && onLoadSampleData && (
                <button
                  type="button"
                  onClick={onLoadSampleData}
                  disabled={seedingSampleData}
                  className="inline-flex items-center justify-center gap-2 rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60 whitespace-nowrap min-h-[44px] shrink-0"
                >
                  {seedingSampleData ? 'Loading Sample Data...' : 'Load Sample Data'}
                </button>
              )}
            </div>
          )}
        </section>
      )}

      {/* Alerts & Priority Handoffs */}
      {(refillAlertMeds.length > 0 || pinnedNotes.length > 0 || severeAllergies.length > 0) && (
        <section className="rounded-2xl bg-white border border-slate-200 p-5 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              <span>Alerts &amp; Care Reminders</span>
            </h2>
            <button
              type="button"
              onClick={() => onNavigateTab('meds')}
              className="inline-flex items-center gap-1 rounded-lg bg-sky-50 border border-sky-200 px-2.5 py-1 text-xs font-semibold text-sky-900 hover:bg-sky-100 whitespace-nowrap transition-colors"
            >
              <span>Manage Meds</span>
              <ArrowRight className="w-3.5 h-3.5 text-sky-700" />
            </button>
          </div>

          <div className="divide-y divide-slate-100">
            {refillAlertMeds.map((med) => {
              const outOfStock = med.pillCount <= 0;
              return (
                <div
                  key={med.id}
                  className="py-2.5 first:pt-0 last:pb-0 flex flex-wrap items-center justify-between gap-2 text-sm"
                >
                  <div className="min-w-0">
                    <span className="font-semibold text-slate-900">{med.name}</span>{' '}
                    <span className="text-slate-600">({med.dosage})</span>
                    <span aria-hidden="true" className="mx-2 text-slate-300">
                      ·
                    </span>
                    <span
                      className={`font-semibold ${
                        outOfStock ? 'text-rose-700' : 'text-amber-700'
                      }`}
                    >
                      {outOfStock
                        ? 'Out of pills (0 remaining)'
                        : `Refill needed (${med.pillCount} left)`}
                    </span>
                    {med.pharmacy && (
                      <span className="text-xs text-slate-500 ml-2">· {med.pharmacy}</span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigateTab('meds')}
                    className="text-xs font-semibold text-teal-700 hover:text-teal-900 whitespace-nowrap"
                  >
                    Update count
                  </button>
                </div>
              );
            })}

            {pinnedNotes.slice(0, 2).map((note) => (
              <div
                key={note.id}
                className="py-2.5 first:pt-0 last:pb-0 flex flex-wrap items-center justify-between gap-2 text-sm"
              >
                <div className="min-w-0 flex items-start gap-2">
                  <Pin className="w-3.5 h-3.5 text-teal-700 shrink-0 mt-1" />
                  <p className="text-slate-700">
                    <span className="font-semibold text-slate-900">
                      {note.title || 'Pinned Family Note'}:
                    </span>{' '}
                    {note.body || 'Voice or photo note attached'}
                    <span className="text-xs text-slate-500 ml-1.5">· {note.authorName}</span>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigateTab('journal')}
                  className="text-xs font-semibold text-teal-700 hover:text-teal-900 whitespace-nowrap"
                >
                  View note
                </button>
              </div>
            ))}

            {severeAllergies.length > 0 && (
              <div className="py-2.5 first:pt-0 last:pb-0 flex flex-wrap items-center justify-between gap-2 text-sm">
                <div className="flex items-center gap-2 text-rose-800">
                  <ShieldAlert className="w-4 h-4 shrink-0" />
                  <span>
                    <strong className="font-semibold">Severe Allergies:</strong>{' '}
                    {severeAllergies.map((a) => a.title).join(', ')}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigateTab('emergency')}
                  className="text-xs font-semibold text-rose-800 hover:text-rose-950 whitespace-nowrap"
                >
                  Emergency Card
                </button>
              </div>
            )}
          </div>
        </section>
      )}

      {/* Main 2-Column Daily Activity Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Column: Appointments & Daily Medication Schedule */}
        <div className="lg:col-span-7 space-y-6 min-w-0">
          {/* Appointments: Swipeable single card on phone, upcoming 3 list on desktop */}
          <section className="rounded-2xl bg-white border border-slate-200 p-5 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                <Calendar className="w-4 h-4 text-teal-700 shrink-0" />
                <h2 className="text-base font-semibold text-slate-900 truncate md:hidden">
                  {activeMobileAppointment
                    ? activeMobileApptIsToday
                      ? "Today's Appointment"
                      : 'Upcoming Appointment'
                    : "Today's Appointment"}
                </h2>
                <h2 className="text-base font-semibold text-slate-900 hidden md:block">
                  Upcoming Appointments
                </h2>
              </div>
              <button
                type="button"
                onClick={() => onNavigateTab('appointments')}
                className="inline-flex items-center gap-1 rounded-lg bg-indigo-50 border border-indigo-200 px-2.5 py-1 text-xs font-semibold text-indigo-900 hover:bg-indigo-100 whitespace-nowrap shrink-0 transition-colors"
              >
                <span>All Appts.</span>
                <ArrowRight className="w-3.5 h-3.5 text-indigo-700" />
              </button>
            </div>

            {upcomingAppointments.length === 0 ? (
              <div className="rounded-xl bg-slate-50 border border-slate-200/70 p-4">
                <p className="text-sm text-slate-700 font-medium">
                  No upcoming appointments scheduled.
                </p>
              </div>
            ) : (
              <>
                {/* Phone: Swipeable Appointment Card (swipe right = next, swipe left = previous) */}
                <div className="md:hidden space-y-3 overflow-hidden">
                  {activeMobileAppointment && (
                    <div
                      onTouchStart={handleApptTouchStart}
                      onTouchMove={handleApptTouchMove}
                      onTouchEnd={handleApptTouchEnd}
                      style={{
                        transform: swipeOffsetX ? `translateX(${swipeOffsetX}px)` : undefined,
                      }}
                      className={`rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-2 touch-pan-y select-none ${
                        swipeOffsetX === 0 ? 'transition-transform duration-200' : ''
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 font-mono tabular-nums text-xs font-bold text-teal-800">
                          <Clock className="w-3.5 h-3.5 shrink-0" />
                          {activeMobileApptIsToday
                            ? `Today · ${formatApptTime(activeMobileAppointment.dateTimeIso)}`
                            : formatFullApptDate(activeMobileAppointment.dateTimeIso)}
                        </span>
                        <span className="text-xs font-medium text-slate-500 capitalize">
                          {activeMobileAppointment.status}
                        </span>
                      </div>

                      <h3 className="text-sm font-semibold text-slate-900">
                        {activeMobileAppointment.title}
                      </h3>

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
                        <span>
                          {activeMobileAppointment.doctorName}
                          {activeMobileAppointment.specialty
                            ? ` (${activeMobileAppointment.specialty})`
                            : ''}
                        </span>
                        {activeMobileAppointment.doctorPhone && (
                          <a
                            href={`tel:${activeMobileAppointment.doctorPhone.replace(/[^+\d]/g, '')}`}
                            className="inline-flex items-center gap-1 font-mono text-teal-700 hover:text-teal-900"
                          >
                            <Phone className="w-3 h-3" />
                            {activeMobileAppointment.doctorPhone}
                          </a>
                        )}
                        {activeMobileAppointment.location && (
                          <span className="inline-flex items-center gap-1 text-slate-500">
                            <MapPin className="w-3 h-3" />
                            {activeMobileAppointment.location}
                          </span>
                        )}
                      </div>

                      {activeMobileAppointment.notes && (
                        <p className="text-xs text-slate-600 bg-white border border-slate-200/70 rounded-lg px-3 py-2">
                          Prep: {activeMobileAppointment.notes}
                        </p>
                      )}
                    </div>
                  )}

                  {upcomingAppointments.length > 1 && (
                    <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                      <button
                        type="button"
                        onClick={() =>
                          setMobileApptIndex((prev) => Math.max(0, prev - 1))
                        }
                        disabled={safeMobileApptIndex === 0}
                        aria-label="Previous appointment"
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 min-h-[36px]"
                      >
                        <ChevronLeft className="w-3.5 h-3.5" />
                        <span>Prev</span>
                      </button>

                      <span className="tabular-nums text-[11px] font-medium text-slate-500 text-center">
                        {safeMobileApptIndex + 1} of {upcomingAppointments.length}
                      </span>

                      <button
                        type="button"
                        onClick={() =>
                          setMobileApptIndex((prev) =>
                            Math.min(upcomingAppointments.length - 1, prev + 1)
                          )
                        }
                        disabled={safeMobileApptIndex >= upcomingAppointments.length - 1}
                        aria-label="Next appointment"
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 min-h-[36px]"
                      >
                        <span>Next</span>
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>

                {/* Desktop: Next 3 Upcoming Appointments List */}
                <div className="hidden md:block divide-y divide-slate-100">
                  {desktopUpcomingAppointments.map((appt) => {
                    const isToday = appt.dateTimeIso.slice(0, 10) === todayYmd;
                    return (
                      <div key={appt.id} className="py-3 first:pt-0 last:pb-0 space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span className="inline-flex items-center gap-1 font-mono tabular-nums text-xs font-bold text-teal-800 shrink-0">
                              <Clock className="w-3.5 h-3.5 shrink-0" />
                              {isToday
                                ? `Today · ${formatApptTime(appt.dateTimeIso)}`
                                : formatFullApptDate(appt.dateTimeIso)}
                            </span>
                            <h3 className="text-sm font-semibold text-slate-900 truncate">
                              {appt.title}
                            </h3>
                          </div>
                          <span className="text-xs font-medium text-slate-500 capitalize shrink-0">
                            {appt.status}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
                          <span>
                            {appt.doctorName}
                            {appt.specialty ? ` (${appt.specialty})` : ''}
                          </span>
                          {appt.doctorPhone && (
                            <a
                              href={`tel:${appt.doctorPhone.replace(/[^+\d]/g, '')}`}
                              className="inline-flex items-center gap-1 font-mono text-teal-700 hover:text-teal-900"
                            >
                              <Phone className="w-3 h-3" />
                              {appt.doctorPhone}
                            </a>
                          )}
                          {appt.location && (
                            <span className="inline-flex items-center gap-1 text-slate-500">
                              <MapPin className="w-3 h-3" />
                              {appt.location}
                            </span>
                          )}
                        </div>

                        {appt.notes && (
                          <p className="text-xs text-slate-600 bg-slate-50 rounded-lg px-3 py-2">
                            Prep: {appt.notes}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </section>

          {/* Daily Medication Schedule (Read-only schedule by time of day, with compact List vs Detail toggle) */}
          <section className="rounded-2xl bg-white border border-slate-200 p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex items-center gap-2 min-w-0">
                <Pill className="w-4 h-4 text-teal-700 shrink-0" />
                <h2 className="text-base font-semibold text-slate-900 truncate">
                  Daily Med Schedule
                </h2>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {activeMeds.length > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      setMedScheduleView((prev) => (prev === 'detail' ? 'list' : 'detail'))
                    }
                    aria-label={
                      medScheduleView === 'detail'
                        ? 'Switch to compact medication list'
                        : 'Switch to detailed medication view'
                    }
                    className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-semibold whitespace-nowrap transition-colors ${
                      medScheduleView === 'list'
                        ? 'border-teal-300 bg-teal-50 text-teal-900 hover:bg-teal-100'
                        : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {medScheduleView === 'detail' ? (
                      <>
                        <List className="w-3.5 h-3.5 shrink-0" />
                        <span>List</span>
                      </>
                    ) : (
                      <>
                        <LayoutList className="w-3.5 h-3.5 shrink-0" />
                        <span>Detail</span>
                      </>
                    )}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onNavigateTab('meds')}
                  className="inline-flex items-center gap-1 rounded-lg bg-sky-50 border border-sky-200 px-2.5 py-1 text-xs font-semibold text-sky-900 hover:bg-sky-100 whitespace-nowrap transition-colors"
                >
                  <span>Full Med List</span>
                  <ArrowRight className="w-3.5 h-3.5 text-sky-700" />
                </button>
              </div>
            </div>

            {activeMeds.length === 0 ? (
              <p className="text-sm text-slate-500">
                No active medications listed yet. Add prescriptions or scan a pill bottle to see
                the daily routine here.
              </p>
            ) : (
              <div className="space-y-4">
                {[...SCHEDULE_SLOTS, 'As Needed' as const].map((slot) => {
                  const list = medsBySlot[slot];
                  if (!list || list.length === 0) return null;
                  return (
                    <div key={slot} className={medScheduleView === 'list' ? 'space-y-1' : 'space-y-2'}>
                      <h3 className="text-xs font-semibold text-slate-500 border-b border-slate-100 pb-1">
                        {slot}
                      </h3>
                      <div className="divide-y divide-slate-100">
                        {list.map((med) => {
                          const lowRefill = med.pillCount <= med.refillThreshold;
                          if (medScheduleView === 'list') {
                            return (
                              <div
                                key={`${slot}-${med.id}`}
                                className="py-1.5 flex items-center justify-between gap-3 text-sm"
                              >
                                <p className="min-w-0 truncate text-slate-900">
                                  <span className="font-semibold">{med.name}</span>{' '}
                                  <span className="text-xs text-slate-500">{med.dosage}</span>
                                </p>
                                <span
                                  className={`font-mono tabular-nums text-[11px] font-semibold shrink-0 ${
                                    med.pillCount <= 0
                                      ? 'text-rose-700'
                                      : lowRefill
                                        ? 'text-amber-700'
                                        : 'text-slate-500'
                                  }`}
                                >
                                  {med.pillCount} left
                                </span>
                              </div>
                            );
                          }
                          return (
                            <div
                              key={`${slot}-${med.id}`}
                              className="py-2 flex items-start justify-between gap-3 text-sm"
                            >
                              <div className="min-w-0">
                                <p className="font-semibold text-slate-900">
                                  {med.name}{' '}
                                  <span className="font-normal text-slate-600">{med.dosage}</span>
                                </p>
                                <p className="text-xs text-slate-500 mt-0.5">
                                  {med.frequency}
                                  {med.instructions ? ` · ${med.instructions}` : ''}
                                </p>
                                {med.pillAppearance && (
                                  <p className="text-xs text-teal-800 mt-0.5">
                                    Pill: {med.pillAppearance}
                                  </p>
                                )}
                              </div>
                              <div className="text-right shrink-0">
                                <span
                                  className={`font-mono tabular-nums text-xs font-semibold ${
                                    med.pillCount <= 0
                                      ? 'text-rose-700'
                                      : lowRefill
                                        ? 'text-amber-700'
                                        : 'text-slate-600'
                                  }`}
                                >
                                  {med.pillCount} left
                                </span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>

        {/* Right Column: New Notes & Vitals for Selected Day */}
        <div className="lg:col-span-5 space-y-6 min-w-0">
          {/* New & Recent Notes */}
          <section className="rounded-2xl bg-white border border-slate-200 p-5 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <NotebookPen className="w-4 h-4 text-teal-700 shrink-0" />
                <h2 className="text-base font-semibold text-slate-900">
                  {daySharedNotes.length > 0 ? 'Notes From This Day' : 'Recent Family Notes'}
                </h2>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onOpenQuickNote}
                  className="inline-flex items-center gap-1 rounded-lg bg-teal-700 px-2.5 py-1 text-xs font-semibold text-white hover:bg-teal-800 whitespace-nowrap transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Note</span>
                </button>
                <button
                  type="button"
                  onClick={() => onNavigateTab('journal')}
                  className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap transition-colors"
                >
                  All Notes
                </button>
              </div>
            </div>

            {visibleSharedNotes.length === 0 && dayPrivateNotes.length === 0 ? (
              <div className="rounded-xl bg-slate-50 border border-slate-200/70 p-4 space-y-2">
                <p className="text-sm text-slate-600">
                  No caregiver notes yet. Record a voice memo, snap a photo, or leave a quick
                  handoff update for the family.
                </p>
                <button
                  type="button"
                  onClick={onOpenQuickNote}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-700 hover:text-teal-900"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Write First Note
                </button>
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {visibleSharedNotes.map((note) => (
                  <div key={note.id} className="py-3 first:pt-0 last:pb-0 space-y-2">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500">
                      <span className="font-semibold text-slate-800">{note.authorName}</span>
                      <span aria-hidden="true" className="text-slate-300">
                        ·
                      </span>
                      <span className="font-mono">
                        {formatNoteTime(note.updatedAt || note.createdAt)}
                      </span>
                      {note.pinned && (
                        <>
                          <span aria-hidden="true" className="text-slate-300">
                            ·
                          </span>
                          <span className="font-semibold text-teal-800">Pinned</span>
                        </>
                      )}
                    </div>
                    {note.title && (
                      <p className="text-sm font-semibold text-slate-900">{note.title}</p>
                    )}
                    {note.body && (
                      <p className="text-sm text-slate-700 line-clamp-3 whitespace-pre-line">
                        {note.body}
                      </p>
                    )}
                    <NoteAttachmentViewer
                      scope="shared"
                      circleId={circleId}
                      userUid={currentUid}
                      photoAttachmentId={note.photoAttachmentId}
                      audioAttachmentId={note.audioAttachmentId}
                      audioDurationSec={note.audioDurationSec}
                      compact
                    />
                  </div>
                ))}

                {dayPrivateNotes.map((note) => (
                  <div key={note.id} className="py-3 first:pt-0 last:pb-0 space-y-2">
                    <div className="flex items-center gap-1.5 text-xs text-slate-500">
                      <Lock className="w-3 h-3 shrink-0" />
                      <span className="font-semibold text-slate-700">Private to you</span>
                      <span aria-hidden="true" className="text-slate-300">
                        ·
                      </span>
                      <span className="font-mono">
                        {formatNoteTime(note.updatedAt || note.createdAt)}
                      </span>
                    </div>
                    {note.title && (
                      <p className="text-sm font-semibold text-slate-900">{note.title}</p>
                    )}
                    {note.body && (
                      <p className="text-sm text-slate-700 line-clamp-3 whitespace-pre-line">
                        {note.body}
                      </p>
                    )}
                    <NoteAttachmentViewer
                      scope="private"
                      circleId={circleId}
                      userUid={currentUid}
                      photoAttachmentId={note.photoAttachmentId}
                      audioAttachmentId={note.audioAttachmentId}
                      audioDurationSec={note.audioDurationSec}
                      compact
                    />
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Vitals Recorded on Selected Day */}
          <section className="rounded-2xl bg-white border border-slate-200 p-5 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Activity className="w-4 h-4 text-teal-700 shrink-0" />
                <h2 className="text-base font-semibold text-slate-900">
                  {dayHeading.relative ? `${dayHeading.relative}'s Vitals` : 'Vitals on This Day'}
                </h2>
              </div>
              {canEdit && (
                <button
                  type="button"
                  onClick={onOpenQuickVital}
                  className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-800 whitespace-nowrap transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Log Vital</span>
                </button>
              )}
            </div>

            {dayVitals.length === 0 ? (
              <div className="rounded-xl bg-slate-50 border border-slate-200/70 p-4 space-y-1.5">
                <p className="text-sm text-slate-600">
                  No vitals recorded on {dayHeading.relative?.toLowerCase() || dayHeading.title}.
                </p>
                {vitals[0] && (
                  <p className="text-xs text-slate-500">
                    Latest reading:{' '}
                    <strong className="text-slate-800">
                      {VITAL_META[vitals[0].type]?.label || vitals[0].type}
                    </strong>{' '}
                    <span className="font-mono tabular-nums font-semibold text-slate-900">
                      {vitals[0].value} {vitals[0].unit}
                    </span>{' '}
                    ({vitals[0].recordedDate.replace('T', ' ')})
                  </p>
                )}
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {dayVitals.map((v) => (
                  <div key={v.id} className="py-2.5 first:pt-0 last:pb-0 flex items-center justify-between gap-3">
                    <div>
                      <p className="text-sm font-semibold text-slate-900">
                        {VITAL_META[v.type]?.label || v.type}
                      </p>
                      <p className="text-xs text-slate-500">
                        <span className="font-mono">{v.recordedDate.slice(11, 16) || v.recordedDate}</span>
                        {' · '}
                        {v.recordedByName}
                      </p>
                    </div>
                    <span className="font-mono tabular-nums text-sm font-bold text-teal-800">
                      {v.value} {v.unit}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
