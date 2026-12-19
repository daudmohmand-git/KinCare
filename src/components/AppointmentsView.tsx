import React, { useEffect, useMemo, useState } from 'react';
import {
  Bell,
  BellRing,
  CalendarPlus,
  Camera,
  CheckCircle2,
  Edit3,
  FileText,
  MapPin,
  Phone,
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
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { downloadAppointmentIcs } from '../lib/ics';
import type { NotificationSupportState } from '../hooks/useAppointmentReminders';
import {
  FIELD_LIMITS,
  isDoctorContact,
  trimTo,
  type Appointment,
  type AppointmentStatus,
  type CareContact,
  type ScannedAppointmentCardResult,
} from '../types/care';
import { AppointmentCardScannerModal } from './AppointmentCardScannerModal';

interface AppointmentsViewProps {
  circleId: string;
  patientName: string;
  primaryPhysician?: string;
  primaryPhysicianPhone?: string;
  currentUid: string;
  canEdit: boolean;
  isAdmin: boolean;
  appointments: Appointment[];
  careContacts: CareContact[];
  prefillDoctor?: CareContact | null;
  onClearPrefillDoctor?: () => void;
  onOpenDoctors: () => void;
  notificationPermission: NotificationSupportState;
  onRequestNotifications: () => Promise<NotificationSupportState>;
  onSendTestNotification: () => Promise<boolean>;
}

interface DoctorOption {
  id: string;
  name: string;
  specialty: string;
  phone: string;
  address: string;
  notes: string;
}

const REMINDER_OPTIONS = [
  { label: 'At time of visit', minutes: 0 },
  { label: '30 minutes before', minutes: 30 },
  { label: '2 hours before', minutes: 120 },
  { label: '1 day before', minutes: 1440 },
  { label: '2 days before', minutes: 2880 },
];

function defaultAppointmentDateTime(): string {
  const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
  tomorrow.setHours(10, 0, 0, 0);
  const offset = tomorrow.getTimezoneOffset();
  const local = new Date(tomorrow.getTime() - offset * 60_000);
  return local.toISOString().slice(0, 16);
}

export const AppointmentsView: React.FC<AppointmentsViewProps> = ({
  circleId,
  patientName,
  primaryPhysician,
  primaryPhysicianPhone,
  currentUid,
  canEdit,
  isAdmin,
  appointments,
  careContacts,
  prefillDoctor,
  onClearPrefillDoctor,
  onOpenDoctors,
  notificationPermission,
  onRequestNotifications,
  onSendTestNotification,
}) => {
  const [filter, setFilter] = useState<'upcoming' | 'past'>('upcoming');
  const [modalOpen, setModalOpen] = useState(false);
  const [notesModalAppt, setNotesModalAppt] = useState<Appointment | null>(null);
  const [visitNotesDraft, setVisitNotesDraft] = useState('');
  const [editingAppt, setEditingAppt] = useState<Appointment | null>(null);

  const [selectedDoctorId, setSelectedDoctorId] = useState('');
  const [title, setTitle] = useState('');
  const [doctorName, setDoctorName] = useState('');
  const [specialty, setSpecialty] = useState('');
  const [doctorPhone, setDoctorPhone] = useState('');
  const [location, setLocation] = useState('');
  const [dateTimeIso, setDateTimeIso] = useState(defaultAppointmentDateTime);
  const [reminderMinutesBefore, setReminderMinutesBefore] = useState(1440);
  const [notes, setNotes] = useState('');
  const [visitNotes, setVisitNotes] = useState('');
  const [status, setStatus] = useState<AppointmentStatus>('scheduled');
  const [saveDoctorToDirectory, setSaveDoctorToDirectory] = useState(false);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [testAlertStatus, setTestAlertStatus] = useState<string | null>(null);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [scanNote, setScanNote] = useState<string | null>(null);

  const savedDoctors = useMemo(() => {
    return [...careContacts]
      .filter(isDoctorContact)
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [careContacts]);

  const doctorPickerOptions = useMemo<DoctorOption[]>(() => {
    const list: DoctorOption[] = savedDoctors.map((d) => ({
      id: d.id,
      name: d.name,
      specialty: d.role,
      phone: d.phone || '',
      address: d.addressOrClinic || '',
      notes: d.notes || '',
    }));

    const pcpName = primaryPhysician?.trim();
    if (
      pcpName &&
      !list.some((d) => d.name.trim().toLowerCase() === pcpName.toLowerCase())
    ) {
      list.unshift({
        id: '__primary_physician__',
        name: pcpName,
        specialty: 'Primary Care Physician',
        phone: primaryPhysicianPhone?.trim() || '',
        address: '',
        notes: 'Saved on Emergency Card',
      });
    }
    return list;
  }, [savedDoctors, primaryPhysician, primaryPhysicianPhone]);

  const sortedAppointments = useMemo(() => {
    return [...appointments].sort((a, b) => a.dateTimeIso.localeCompare(b.dateTimeIso));
  }, [appointments]);

  const displayedAppointments = useMemo(() => {
    if (filter === 'upcoming') {
      return sortedAppointments.filter((a) => a.status === 'scheduled');
    }
    return [...sortedAppointments]
      .filter((a) => a.status !== 'scheduled')
      .reverse();
  }, [sortedAppointments, filter]);

  const applyDoctorToVisitForm = (docOption: DoctorOption) => {
    setSelectedDoctorId(docOption.id);
    setDoctorName(docOption.name);
    setSpecialty(docOption.specialty);
    setDoctorPhone(docOption.phone);
    setLocation(docOption.address);
    setSaveDoctorToDirectory(false);
  };

  useEffect(() => {
    if (prefillDoctor && canEdit) {
      setEditingAppt(null);
      setTitle('');
      setDateTimeIso(defaultAppointmentDateTime());
      setReminderMinutesBefore(1440);
      setNotes('');
      setVisitNotes('');
      setStatus('scheduled');
      setError(null);
      applyDoctorToVisitForm({
        id: prefillDoctor.id,
        name: prefillDoctor.name,
        specialty: prefillDoctor.role,
        phone: prefillDoctor.phone || '',
        address: prefillDoctor.addressOrClinic || '',
        notes: prefillDoctor.notes || '',
      });
      setModalOpen(true);
      onClearPrefillDoctor?.();
    }
  }, [prefillDoctor, canEdit, onClearPrefillDoctor]);

  const openAddModal = () => {
    setEditingAppt(null);
    setTitle('');
    setSelectedDoctorId('');
    setDoctorName('');
    setSpecialty('');
    setDoctorPhone('');
    setLocation('');
    setDateTimeIso(defaultAppointmentDateTime());
    setReminderMinutesBefore(1440);
    setNotes('');
    setVisitNotes('');
    setStatus('scheduled');
    setSaveDoctorToDirectory(false);
    setScanNote(null);
    setError(null);
    setModalOpen(true);
  };

  const openEditModal = (appt: Appointment) => {
    setEditingAppt(appt);
    const matchingDoctor = doctorPickerOptions.find(
      (d) => d.name.trim().toLowerCase() === appt.doctorName.trim().toLowerCase()
    );
    setSelectedDoctorId(matchingDoctor ? matchingDoctor.id : '__custom__');
    setTitle(appt.title);
    setDoctorName(appt.doctorName);
    setSpecialty(appt.specialty || '');
    setDoctorPhone(appt.doctorPhone || '');
    setLocation(appt.location || '');
    setDateTimeIso(appt.dateTimeIso.slice(0, 16));
    setReminderMinutesBefore(appt.reminderMinutesBefore);
    setNotes(appt.notes || '');
    setVisitNotes(appt.visitNotes || '');
    setStatus(appt.status);
    setSaveDoctorToDirectory(false);
    setScanNote(null);
    setError(null);
    setModalOpen(true);
  };

  const handleCardExtracted = (result: ScannedAppointmentCardResult) => {
    setScannerOpen(false);
    setEditingAppt(null);

    const extractedDoctor = (result.doctorName || '').trim();
    const matchingDoctor = extractedDoctor
      ? doctorPickerOptions.find(
          (d) => d.name.trim().toLowerCase() === extractedDoctor.toLowerCase()
        )
      : undefined;

    setSelectedDoctorId(matchingDoctor ? matchingDoctor.id : extractedDoctor ? '__custom__' : '');
    setTitle(result.title || '');
    setDoctorName(matchingDoctor ? matchingDoctor.name : extractedDoctor);
    setSpecialty(result.specialty || matchingDoctor?.specialty || '');
    setDoctorPhone(result.doctorPhone || matchingDoctor?.phone || '');
    setLocation(result.location || matchingDoctor?.address || '');
    setDateTimeIso(
      result.dateTimeIso && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(result.dateTimeIso)
        ? result.dateTimeIso.slice(0, 16)
        : ''
    );
    setReminderMinutesBefore(1440);
    setNotes(result.notes || '');
    setVisitNotes('');
    setStatus('scheduled');
    setSaveDoctorToDirectory(false);
    setScanNote(result.confidenceNote || null);
    setError(null);
    setModalOpen(true);
  };

  const handleDoctorPickerChange = (value: string) => {
    setSelectedDoctorId(value);
    if (!value || value === '__custom__') {
      return;
    }
    const found = doctorPickerOptions.find((d) => d.id === value);
    if (found) {
      applyDoctorToVisitForm(found);
    }
  };

  const openVisitNotesModal = (appt: Appointment) => {
    setNotesModalAppt(appt);
    setVisitNotesDraft(appt.visitNotes || '');
    setError(null);
  };

  const matchesSavedDoctor = useMemo(() => {
    const clean = doctorName.trim().toLowerCase();
    if (!clean) return true;
    return savedDoctors.some((d) => d.name.trim().toLowerCase() === clean);
  }, [doctorName, savedDoctors]);

  const selectedDoctorRecord = useMemo(
    () => doctorPickerOptions.find((d) => d.id === selectedDoctorId) || null,
    [doctorPickerOptions, selectedDoctorId]
  );

  const hasDoctorOverrides = useMemo(() => {
    if (!selectedDoctorRecord) return false;
    return (
      doctorName.trim() !== selectedDoctorRecord.name.trim() ||
      specialty.trim() !== selectedDoctorRecord.specialty.trim() ||
      doctorPhone.trim() !== selectedDoctorRecord.phone.trim() ||
      location.trim() !== selectedDoctorRecord.address.trim()
    );
  }, [selectedDoctorRecord, doctorName, specialty, doctorPhone, location]);

  const handleSaveAppointment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit) return;
    const cleanTitle = trimTo(title, FIELD_LIMITS.apptTitle);
    const cleanDoctor = trimTo(doctorName, FIELD_LIMITS.doctorName);
    if (!cleanTitle || !cleanDoctor || !dateTimeIso) {
      setError('Visit title, doctor name, and date/time are required.');
      return;
    }

    setSaving(true);
    setError(null);

    const cleanSpecialty = trimTo(specialty, FIELD_LIMITS.specialty);
    const cleanPhone = trimTo(doctorPhone, FIELD_LIMITS.phone);
    const cleanLocation = trimTo(location, FIELD_LIMITS.location);

    const payload: Record<string, unknown> = {
      title: cleanTitle,
      doctorName: cleanDoctor,
      specialty: cleanSpecialty,
      doctorPhone: cleanPhone,
      location: cleanLocation,
      dateTimeIso: trimTo(dateTimeIso, 40),
      reminderMinutesBefore: Math.min(10080, Math.max(0, Number(reminderMinutesBefore) || 0)),
      notes: trimTo(notes, FIELD_LIMITS.apptNotes),
      visitNotes: trimTo(visitNotes, FIELD_LIMITS.visitNotes),
      status,
      updatedAt: serverTimestamp(),
    };

    try {
      if (editingAppt) {
        await updateDoc(
          doc(db, 'careCircles', circleId, 'appointments', editingAppt.id),
          payload
        );
      } else if (saveDoctorToDirectory && !matchesSavedDoctor) {
        const batch = writeBatch(db);
        const apptRef = doc(collection(db, 'careCircles', circleId, 'appointments'));
        batch.set(apptRef, {
          ...payload,
          createdBy: currentUid,
          createdAt: serverTimestamp(),
        });

        const doctorRef = doc(collection(db, 'careCircles', circleId, 'careContacts'));
        batch.set(doctorRef, {
          name: trimTo(cleanDoctor, FIELD_LIMITS.contactName),
          role: trimTo(cleanSpecialty || 'Physician', FIELD_LIMITS.contactRole),
          phone: cleanPhone,
          addressOrClinic: trimTo(cleanLocation, FIELD_LIMITS.contactAddress),
          notes: '',
          isEmergency: false,
          isDoctor: true,
          createdBy: currentUid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        await batch.commit();
      } else {
        const ref = doc(collection(db, 'careCircles', circleId, 'appointments'));
        await setDoc(ref, {
          ...payload,
          createdBy: currentUid,
          createdAt: serverTimestamp(),
        });
      }
      setModalOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save appointment.');
      handleFirestoreError(
        err,
        editingAppt ? OperationType.UPDATE : OperationType.CREATE,
        `careCircles/${circleId}/appointments`
      );
    } finally {
      setSaving(false);
    }
  };

  const handleSaveVisitNotes = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!notesModalAppt || !canEdit) return;
    setSaving(true);
    setError(null);

    try {
      await updateDoc(
        doc(db, 'careCircles', circleId, 'appointments', notesModalAppt.id),
        {
          status: 'completed',
          visitNotes: trimTo(visitNotesDraft, FIELD_LIMITS.visitNotes),
          updatedAt: serverTimestamp(),
        }
      );
      setNotesModalAppt(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save visit notes.');
      handleFirestoreError(
        err,
        OperationType.UPDATE,
        `careCircles/${circleId}/appointments/${notesModalAppt.id}`
      );
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (appt: Appointment) => {
    if (!canEdit) return;
    const path = `careCircles/${circleId}/appointments/${appt.id}`;
    try {
      await deleteDoc(doc(db, 'careCircles', circleId, 'appointments', appt.id));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, path);
    }
  };

  const handleTestReminder = async () => {
    const sent = await onSendTestNotification();
    if (sent) {
      setTestAlertStatus('Test reminder sent to this device.');
    } else {
      setTestAlertStatus(
        'Browser notifications are blocked or unsupported here. Use "Add to Calendar" on any visit for guaranteed phone alarms.'
      );
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Appointments &amp; Visit Notes
          </h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Schedule doctor visits from your saved Doctors list with built-in phone pop-up
            reminders, calendar alarms, and post-visit notes.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onOpenDoctors}
            className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-800 hover:bg-slate-50 transition-colors whitespace-nowrap min-h-[44px]"
          >
            <Stethoscope className="w-4 h-4 text-teal-700 shrink-0" />
            Manage Doctors ({savedDoctors.length})
          </button>
          {canEdit && (
            <>
              <button
                type="button"
                onClick={() => setScannerOpen(true)}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-800 transition-colors whitespace-nowrap min-h-[44px]"
              >
                <Camera className="w-4 h-4 shrink-0" />
                Scan Card
              </button>
              <button
                type="button"
                onClick={openAddModal}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 transition-colors whitespace-nowrap min-h-[44px]"
              >
                <Plus className="w-4 h-4 shrink-0" />
                Schedule Visit
              </button>
            </>
          )}
        </div>
      </div>

      {/* Phone Pop-up Reminder Control Card */}
      <section className="rounded-2xl bg-white border border-slate-200 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          {notificationPermission === 'granted' ? (
            <BellRing className="w-5 h-5 text-teal-700 shrink-0 mt-0.5" />
          ) : (
            <Bell className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
          )}
          <div className="space-y-0.5">
            <p className="text-sm font-semibold text-slate-900">
              {notificationPermission === 'granted'
                ? 'Phone & Browser Reminders Active'
                : notificationPermission === 'denied'
                ? 'Browser Notifications Blocked'
                : notificationPermission === 'unsupported'
                ? 'Use Calendar Alarms on This Device'
                : 'Enable Phone Pop-Up Reminders'}
            </p>
            <p className="text-xs text-slate-600 leading-relaxed">
              {notificationPermission === 'granted'
                ? 'KinCare will alert this device before each scheduled doctor visit. On iPhone, open KinCare from your Home Screen for iOS alerts.'
                : 'Allow notifications for pop-up reminders on your phone, or tap Add to Calendar (.ics) on any visit for native OS alarms.'}
            </p>
            {testAlertStatus && (
              <p className="text-xs font-medium text-teal-800 pt-1">{testAlertStatus}</p>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {notificationPermission === 'default' && (
            <button
              type="button"
              onClick={onRequestNotifications}
              className="rounded-xl bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800 min-h-[40px] whitespace-nowrap"
            >
              Enable Alerts
            </button>
          )}
          {notificationPermission !== 'unsupported' && (
            <button
              type="button"
              onClick={handleTestReminder}
              className="rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 min-h-[40px] whitespace-nowrap"
            >
              Test Pop-Up
            </button>
          )}
        </div>
      </section>

      {/* Filter Tabs */}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-xl w-full sm:w-fit max-w-full">
        <button
          type="button"
          onClick={() => setFilter('upcoming')}
          className={`px-3.5 py-1.5 text-xs font-medium rounded-lg whitespace-nowrap min-h-[36px] ${
            filter === 'upcoming' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
          }`}
        >
          Upcoming ({appointments.filter((a) => a.status === 'scheduled').length})
        </button>
        <button
          type="button"
          onClick={() => setFilter('past')}
          className={`px-3.5 py-1.5 text-xs font-medium rounded-lg whitespace-nowrap min-h-[36px] ${
            filter === 'past' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
          }`}
        >
          Completed &amp; Past ({appointments.filter((a) => a.status !== 'scheduled').length})
        </button>
      </div>

      {displayedAppointments.length === 0 ? (
        <div className="rounded-2xl bg-white border border-slate-200 p-10 text-center space-y-3">
          <CalendarPlus className="w-10 h-10 text-teal-700 mx-auto" />
          <h2 className="text-base font-semibold text-slate-900">
            {filter === 'upcoming' ? 'No upcoming appointments' : 'No past visit records yet'}
          </h2>
          <p className="text-sm text-slate-600 max-w-md mx-auto">
            Add Mom&apos;s next doctor appointment or scan a doctor&apos;s appointment card to
            sync reminders across family phones and store visit notes.
          </p>
          {canEdit && filter === 'upcoming' && (
            <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setScannerOpen(true)}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-800 min-h-[44px]"
              >
                <Camera className="w-4 h-4 shrink-0" />
                Scan Appointment Card
              </button>
              <button
                type="button"
                onClick={openAddModal}
                className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 min-h-[44px]"
              >
                <Plus className="w-4 h-4 shrink-0" />
                Add Manually
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {displayedAppointments.map((appt) => {
            const parsedDate = new Date(appt.dateTimeIso);
            const formattedDate = Number.isNaN(parsedDate.getTime())
              ? appt.dateTimeIso
              : parsedDate.toLocaleString([], {
                  weekday: 'short',
                  month: 'short',
                  day: 'numeric',
                  year: 'numeric',
                  hour: 'numeric',
                  minute: '2-digit',
                });
            const reminderLabel =
              REMINDER_OPTIONS.find((r) => r.minutes === appt.reminderMinutesBefore)?.label ||
              `${appt.reminderMinutesBefore} min before`;

            const canFullEdit = canEdit && (isAdmin || appt.status === 'scheduled');
            const canAddNotesOnly = canEdit && appt.status === 'completed';

            return (
              <article
                key={appt.id}
                className="rounded-2xl bg-white border border-slate-200 p-5 space-y-4"
              >
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                      <span className="font-mono font-semibold text-teal-800 tabular-nums">
                        {formattedDate}
                      </span>
                      <span aria-hidden="true" className="text-slate-300">
                        ·
                      </span>
                      <span className="capitalize font-medium text-slate-700">{appt.status}</span>
                      {appt.status === 'scheduled' && (
                        <>
                          <span aria-hidden="true" className="text-slate-300">
                            ·
                          </span>
                          <span className="text-slate-500">Reminder: {reminderLabel}</span>
                        </>
                      )}
                    </div>
                    <h3 className="text-base font-semibold text-slate-900 break-words">{appt.title}</h3>
                    <p className="text-sm text-slate-700 break-words">
                      {appt.doctorName}
                      {appt.specialty ? ` · ${appt.specialty}` : ''}
                    </p>
                    {(appt.doctorPhone || appt.location) && (
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-0.5 text-xs text-slate-500">
                        {appt.doctorPhone && (
                          <a
                            href={`tel:${appt.doctorPhone}`}
                            className="inline-flex items-center gap-1.5 font-mono font-medium text-teal-800 hover:underline"
                          >
                            <Phone className="w-3.5 h-3.5 shrink-0" />
                            <span>{appt.doctorPhone}</span>
                          </a>
                        )}
                        {appt.location && (
                          <span className="inline-flex items-start gap-1.5 min-w-0">
                            <MapPin className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                            <span className="break-words">{appt.location}</span>
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => downloadAppointmentIcs(appt, patientName)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 min-h-[38px] whitespace-nowrap"
                    >
                      <CalendarPlus className="w-3.5 h-3.5" />
                      Add to Calendar
                    </button>
                    {canFullEdit && (
                      <button
                        type="button"
                        onClick={() => openEditModal(appt)}
                        aria-label={`Edit ${appt.title}`}
                        className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
                      >
                        <Edit3 className="w-4 h-4" />
                      </button>
                    )}
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => handleDelete(appt)}
                        aria-label={`Delete ${appt.title}`}
                        className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl text-slate-400 hover:text-rose-700 hover:bg-rose-50"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>

                {(appt.notes || appt.visitNotes) && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 border-t border-slate-100 pt-3">
                    {appt.notes && (
                      <div className="rounded-xl bg-slate-50 p-3 space-y-1">
                        <p className="text-xs font-semibold text-slate-700">
                          Prep / Questions to Ask
                        </p>
                        <p className="text-xs text-slate-600 leading-relaxed whitespace-pre-line">
                          {appt.notes}
                        </p>
                      </div>
                    )}
                    {appt.visitNotes && (
                      <div className="rounded-xl bg-teal-50/70 border border-teal-100 p-3 space-y-1">
                        <p className="text-xs font-semibold text-teal-900">
                          Doctor Visit Notes
                        </p>
                        <p className="text-xs text-slate-700 leading-relaxed whitespace-pre-line">
                          {appt.visitNotes}
                        </p>
                      </div>
                    )}
                  </div>
                )}

                {(canFullEdit || canAddNotesOnly) && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => openVisitNotesModal(appt)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-teal-200 bg-teal-50 px-3.5 py-2 text-xs font-semibold text-teal-800 hover:bg-teal-100 min-h-[38px]"
                    >
                      {appt.status === 'completed' ? (
                        <FileText className="w-3.5 h-3.5" />
                      ) : (
                        <CheckCircle2 className="w-3.5 h-3.5" />
                      )}
                      {appt.status === 'completed'
                        ? 'Update Visit Notes'
                        : 'Mark Completed & Add Visit Notes'}
                    </button>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      {/* Schedule / Edit Appointment Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/50 backdrop-blur-xs p-0 sm:p-4">
          <div className="w-full max-w-lg rounded-t-3xl sm:rounded-2xl bg-white border border-slate-200 p-5 sm:p-6 space-y-5 max-h-[92vh] overflow-y-auto overflow-x-hidden">
            <div className="w-10 h-1.5 bg-slate-200 rounded-full mx-auto sm:hidden" />

            <div className="flex items-center justify-between gap-4">
              <h2 className="text-lg font-semibold text-slate-900">
                {editingAppt ? 'Edit Appointment' : 'Schedule Doctor Visit'}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="Close appointment form"
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {scanNote && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900 break-words">
                <strong className="font-semibold">Scanner Note:</strong> {scanNote}
              </div>
            )}

            {error && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
                {error}
              </div>
            )}

            <form onSubmit={handleSaveAppointment} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {/* Saved Doctor Auto-Fill Selector */}
                <div className="sm:col-span-2 rounded-xl border border-slate-200 bg-slate-50/80 p-3.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="saved-doctor-select"
                      className="block text-xs font-semibold text-slate-800"
                    >
                      Select Saved Doctor (Auto-Fills Details)
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setModalOpen(false);
                        onOpenDoctors();
                      }}
                      className="text-xs font-semibold text-teal-800 hover:text-teal-900 hover:underline whitespace-nowrap"
                    >
                      Manage Doctors
                    </button>
                  </div>
                  <select
                    id="saved-doctor-select"
                    value={selectedDoctorId}
                    onChange={(e) => handleDoctorPickerChange(e.target.value)}
                    className="w-full min-w-0 max-w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none min-h-[44px]"
                  >
                    <option value="">
                      {doctorPickerOptions.length > 0
                        ? 'Choose a doctor to auto-fill...'
                        : 'No saved doctors yet — enter manually below'}
                    </option>
                    {doctorPickerOptions.map((docOpt) => (
                      <option key={docOpt.id} value={docOpt.id}>
                        {docOpt.name} — {docOpt.specialty}
                      </option>
                    ))}
                    <option value="__custom__">Enter / overwrite manually</option>
                  </select>
                  {selectedDoctorRecord && (
                    <p className="text-xs text-slate-600">
                      {hasDoctorOverrides
                        ? `Auto-filled from ${selectedDoctorRecord.name} (customized for this visit).`
                        : `Auto-filled from ${selectedDoctorRecord.name}. Edit any field below to override for this visit.`}
                    </p>
                  )}
                </div>

                <div className="sm:col-span-2 min-w-0">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Visit Reason / Title *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={FIELD_LIMITS.apptTitle}
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="e.g. Cardiology 6-Month Follow-up"
                    className="w-full min-w-0 rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none min-h-[44px]"
                  />
                </div>
                <div className="min-w-0">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Doctor Name *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={FIELD_LIMITS.doctorName}
                    value={doctorName}
                    onChange={(e) => setDoctorName(e.target.value)}
                    placeholder="e.g. Dr. Patel"
                    className="w-full min-w-0 rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none min-h-[44px]"
                  />
                </div>
                <div className="min-w-0">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Specialty
                  </label>
                  <input
                    type="text"
                    maxLength={FIELD_LIMITS.specialty}
                    value={specialty}
                    onChange={(e) => setSpecialty(e.target.value)}
                    placeholder="e.g. Cardiology"
                    className="w-full min-w-0 rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none min-h-[44px]"
                  />
                </div>
                <div className="min-w-0">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Office Phone
                  </label>
                  <input
                    type="tel"
                    maxLength={FIELD_LIMITS.phone}
                    value={doctorPhone}
                    onChange={(e) => setDoctorPhone(e.target.value)}
                    placeholder="(555) 392-4410"
                    className="w-full min-w-0 rounded-xl border border-slate-300 px-3.5 py-2 text-sm font-mono text-slate-900 focus:border-teal-600 focus:outline-none min-h-[44px]"
                  />
                </div>
                <div className="min-w-0">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Clinic Address / Suite
                  </label>
                  <input
                    type="text"
                    maxLength={FIELD_LIMITS.location}
                    value={location}
                    onChange={(e) => setLocation(e.target.value)}
                    placeholder="e.g. Heart & Vascular Center, Suite 310"
                    className="w-full min-w-0 rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none min-h-[44px]"
                  />
                </div>
                <div className="min-w-0">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Date &amp; Time *
                  </label>
                  <input
                    type="datetime-local"
                    required
                    value={dateTimeIso}
                    onChange={(e) => setDateTimeIso(e.target.value)}
                    className="w-full min-w-0 max-w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm font-mono text-slate-900 focus:border-teal-600 focus:outline-none min-h-[44px]"
                  />
                </div>
                <div className="min-w-0">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Phone Reminder
                  </label>
                  <select
                    value={reminderMinutesBefore}
                    onChange={(e) => setReminderMinutesBefore(Number(e.target.value))}
                    className="w-full min-w-0 max-w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none min-h-[44px]"
                  >
                    {REMINDER_OPTIONS.map((opt) => (
                      <option key={opt.minutes} value={opt.minutes}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                {!editingAppt && doctorName.trim() && !matchesSavedDoctor && (
                  <div className="sm:col-span-2">
                    <label className="flex items-center gap-2.5 text-xs font-medium text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={saveDoctorToDirectory}
                        onChange={(e) => setSaveDoctorToDirectory(e.target.checked)}
                        className="w-4 h-4 rounded border-slate-300 text-teal-700"
                      />
                      <span>
                        Save {doctorName.trim()} to Mom&apos;s Doctors list for future visits
                      </span>
                    </label>
                  </div>
                )}

                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Questions to Ask / Prep Notes
                  </label>
                  <textarea
                    rows={2}
                    maxLength={FIELD_LIMITS.apptNotes}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="e.g. Ask about morning dizziness and whether potassium lab is needed"
                    className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                  />
                </div>
                {editingAppt && (
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Status
                    </label>
                    <select
                      value={status}
                      onChange={(e) => setStatus(e.target.value as AppointmentStatus)}
                      className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none min-h-[44px]"
                    >
                      <option value="scheduled">Scheduled</option>
                      <option value="completed">Completed</option>
                      <option value="cancelled">Cancelled</option>
                    </select>
                  </div>
                )}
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
                  {saving ? 'Saving...' : editingAppt ? 'Save Changes' : 'Save Visit'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Post-Visit Notes Modal */}
      {notesModalAppt && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/50 backdrop-blur-xs p-0 sm:p-4">
          <div className="w-full max-w-lg rounded-t-3xl sm:rounded-2xl bg-white border border-slate-200 p-5 sm:p-6 space-y-5 max-h-[92vh] overflow-y-auto overflow-x-hidden">
            <div className="w-10 h-1.5 bg-slate-200 rounded-full mx-auto sm:hidden" />

            <div className="flex items-center justify-between gap-4">
              <div>
                <h2 className="text-lg font-semibold text-slate-900">Doctor Visit Notes</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  {notesModalAppt.title} · {notesModalAppt.doctorName}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setNotesModalAppt(null)}
                aria-label="Close visit notes modal"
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

            <form onSubmit={handleSaveVisitNotes} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Summary, Medication Changes &amp; Next Steps
                </label>
                <textarea
                  rows={5}
                  maxLength={FIELD_LIMITS.visitNotes}
                  value={visitNotesDraft}
                  onChange={(e) => setVisitNotesDraft(e.target.value)}
                  placeholder="Record what the doctor recommended, lab tests ordered, or follow-up timing so all family members stay updated..."
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                />
              </div>

              <div className="flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setNotesModalAppt(null)}
                  className="rounded-xl border border-slate-300 px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 min-h-[44px]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-xl bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60 min-h-[44px]"
                >
                  {saving ? 'Saving...' : 'Save Visit Notes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <AppointmentCardScannerModal
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onExtracted={handleCardExtracted}
      />
    </div>
  );
};
