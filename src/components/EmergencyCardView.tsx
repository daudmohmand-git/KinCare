import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Edit3,
  Phone,
  Plus,
  Printer,
  ShieldAlert,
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
  isDoctorContact,
  trimTo,
  type CareCircle,
  type CareContact,
  type MedicalEvent,
  type Medication,
} from '../types/care';

interface EmergencyCardViewProps {
  circle: CareCircle;
  currentUid: string;
  canEdit: boolean;
  isAdmin: boolean;
  medications: Medication[];
  medicalEvents: MedicalEvent[];
  careContacts: CareContact[];
  onOpenDoctors?: () => void;
}

const MONTH_OPTIONS = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];
const CURRENT_YEAR = new Date().getFullYear();
const YEAR_OPTIONS = Array.from({ length: CURRENT_YEAR - 1900 + 1 }, (_, i) =>
  String(CURRENT_YEAR - i)
);

function getDaysInMonth(year: string, month: string): number {
  const m = Number(month);
  if (!m || m < 1 || m > 12) return 31;
  const y = Number(year) || 2000;
  return new Date(y, m, 0).getDate();
}

function parseDobParts(raw?: string): { month: string; day: string; year: string } {
  const value = (raw || '').trim();
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(value);
  if (iso) {
    return {
      year: iso[1],
      month: String(Number(iso[2])),
      day: String(Number(iso[3])),
    };
  }
  const slash = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value);
  if (slash) {
    return {
      month: String(Number(slash[1])),
      day: String(Number(slash[2])),
      year: slash[3],
    };
  }
  return { month: '', day: '', year: '' };
}

function formatDobDisplay(raw?: string): string {
  const value = (raw || '').trim();
  if (!value) return 'Not set';
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!iso) return value;
  const dt = new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
  if (Number.isNaN(dt.getTime())) return value;
  return dt.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export const EmergencyCardView: React.FC<EmergencyCardViewProps> = ({
  circle,
  currentUid,
  canEdit,
  isAdmin,
  medications,
  medicalEvents,
  careContacts,
  onOpenDoctors,
}) => {
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [contactModalOpen, setContactModalOpen] = useState(false);
  const [editingContact, setEditingContact] = useState<CareContact | null>(null);

  // Patient profile state
  const initialDob = parseDobParts(circle.dateOfBirth);
  const [patientName, setPatientName] = useState(circle.patientName);
  const [dobMonth, setDobMonth] = useState(initialDob.month);
  const [dobDay, setDobDay] = useState(initialDob.day);
  const [dobYear, setDobYear] = useState(initialDob.year);
  const [bloodType, setBloodType] = useState(circle.bloodType || '');
  const [primaryPhysician, setPrimaryPhysician] = useState(circle.primaryPhysician || '');
  const [primaryPhysicianPhone, setPrimaryPhysicianPhone] = useState(
    circle.primaryPhysicianPhone || ''
  );
  const [preferredPharmacy, setPreferredPharmacy] = useState(circle.preferredPharmacy || '');
  const [pharmacyPhone, setPharmacyPhone] = useState(circle.pharmacyPhone || '');
  const [emergencyContactName, setEmergencyContactName] = useState(
    circle.emergencyContactName || ''
  );
  const [emergencyContactPhone, setEmergencyContactPhone] = useState(
    circle.emergencyContactPhone || ''
  );
  const [insuranceSummary, setInsuranceSummary] = useState(circle.insuranceSummary || '');

  // Care contact form state
  const [contactName, setContactName] = useState('');
  const [contactRole, setContactRole] = useState('Specialist');
  const [contactPhone, setContactPhone] = useState('');
  const [contactAddress, setContactAddress] = useState('');
  const [contactNotes, setContactNotes] = useState('');
  const [contactIsEmergency, setContactIsEmergency] = useState(false);
  const [contactIsDoctor, setContactIsDoctor] = useState(false);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const allergies = useMemo(
    () => medicalEvents.filter((e) => e.category === 'allergy'),
    [medicalEvents]
  );

  const activeMeds = useMemo(
    () => medications.filter((m) => m.status === 'active'),
    [medications]
  );

  const openProfileModal = () => {
    const parsedDob = parseDobParts(circle.dateOfBirth);
    setPatientName(circle.patientName);
    setDobMonth(parsedDob.month);
    setDobDay(parsedDob.day);
    setDobYear(parsedDob.year);
    setBloodType(circle.bloodType || '');
    setPrimaryPhysician(circle.primaryPhysician || '');
    setPrimaryPhysicianPhone(circle.primaryPhysicianPhone || '');
    setPreferredPharmacy(circle.preferredPharmacy || '');
    setPharmacyPhone(circle.pharmacyPhone || '');
    setEmergencyContactName(circle.emergencyContactName || '');
    setEmergencyContactPhone(circle.emergencyContactPhone || '');
    setInsuranceSummary(circle.insuranceSummary || '');
    setError(null);
    setProfileModalOpen(true);
  };

  const openNewContactModal = () => {
    setEditingContact(null);
    setContactName('');
    setContactRole('Specialist');
    setContactPhone('');
    setContactAddress('');
    setContactNotes('');
    setContactIsEmergency(false);
    setContactIsDoctor(false);
    setError(null);
    setContactModalOpen(true);
  };

  const openEditContactModal = (c: CareContact) => {
    setEditingContact(c);
    setContactName(c.name);
    setContactRole(c.role);
    setContactPhone(c.phone || '');
    setContactAddress(c.addressOrClinic || '');
    setContactNotes(c.notes || '');
    setContactIsEmergency(c.isEmergency);
    setContactIsDoctor(isDoctorContact(c));
    setError(null);
    setContactModalOpen(true);
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin) return;
    const cleanPatient = trimTo(patientName, FIELD_LIMITS.patientName);
    if (!cleanPatient) {
      setError('Patient name is required.');
      return;
    }

    const hasAnyDob = Boolean(dobMonth || dobDay || dobYear);
    const hasAllDob = Boolean(dobMonth && dobDay && dobYear);
    if (hasAnyDob && !hasAllDob) {
      setError('Please select Month, Day, and Year for Date of Birth (or tap Clear).');
      return;
    }
    const formattedDob = hasAllDob
      ? `${dobYear}-${dobMonth.padStart(2, '0')}-${dobDay.padStart(2, '0')}`
      : '';

    setSaving(true);
    setError(null);
    try {
      await updateDoc(doc(db, 'careCircles', circle.id), {
        patientName: cleanPatient,
        dateOfBirth: trimTo(formattedDob, FIELD_LIMITS.dateOfBirth),
        bloodType: trimTo(bloodType, FIELD_LIMITS.bloodType),
        primaryPhysician: trimTo(primaryPhysician, FIELD_LIMITS.physician),
        primaryPhysicianPhone: trimTo(primaryPhysicianPhone, FIELD_LIMITS.phone),
        preferredPharmacy: trimTo(preferredPharmacy, FIELD_LIMITS.pharmacy),
        pharmacyPhone: trimTo(pharmacyPhone, FIELD_LIMITS.phone),
        emergencyContactName: trimTo(emergencyContactName, FIELD_LIMITS.contactName),
        emergencyContactPhone: trimTo(emergencyContactPhone, FIELD_LIMITS.phone),
        insuranceSummary: trimTo(insuranceSummary, FIELD_LIMITS.insuranceSummary),
        updatedAt: serverTimestamp(),
      });
      setProfileModalOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update Emergency Card.');
      handleFirestoreError(err, OperationType.UPDATE, `careCircles/${circle.id}`);
    } finally {
      setSaving(false);
    }
  };

  const handleSaveContact = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit) return;
    const cleanName = trimTo(contactName, FIELD_LIMITS.contactName);
    const cleanRole = trimTo(contactRole, FIELD_LIMITS.contactRole);
    if (!cleanName || !cleanRole) {
      setError('Contact name and role are required.');
      return;
    }

    setSaving(true);
    setError(null);
    const payload: Record<string, unknown> = {
      name: cleanName,
      role: cleanRole,
      phone: trimTo(contactPhone, FIELD_LIMITS.phone),
      addressOrClinic: trimTo(contactAddress, FIELD_LIMITS.contactAddress),
      notes: trimTo(contactNotes, FIELD_LIMITS.contactNotes),
      isEmergency: contactIsEmergency,
      isDoctor: contactIsDoctor,
      updatedAt: serverTimestamp(),
    };

    try {
      if (editingContact) {
        await updateDoc(
          doc(db, 'careCircles', circle.id, 'careContacts', editingContact.id),
          payload
        );
      } else {
        const ref = doc(collection(db, 'careCircles', circleIdOrDefault(circle.id), 'careContacts'));
        await setDoc(ref, {
          ...payload,
          createdBy: currentUid,
          createdAt: serverTimestamp(),
        });
      }
      setContactModalOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save care contact.');
      handleFirestoreError(
        err,
        editingContact ? OperationType.UPDATE : OperationType.CREATE,
        `careCircles/${circle.id}/careContacts`
      );
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteContact = async (c: CareContact) => {
    if (!canEdit) return;
    const path = `careCircles/${circle.id}/careContacts/${c.id}`;
    try {
      await deleteDoc(doc(db, 'careCircles', circle.id, 'careContacts', c.id));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, path);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 no-print">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Emergency Card &amp; Care Contacts
          </h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Ready-to-show medical summary for EMTs, urgent care, pharmacy calls, and family.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-800 hover:bg-slate-50 min-h-[44px]"
          >
            <Printer className="w-4 h-4" />
            Print Card
          </button>
          {isAdmin && (
            <button
              type="button"
              onClick={openProfileModal}
              className="inline-flex items-center gap-2 rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 min-h-[44px]"
            >
              <Edit3 className="w-4 h-4" />
              Edit Card Info
            </button>
          )}
        </div>
      </div>

      {/* Printable Emergency Summary Card */}
      <section className="print-card rounded-2xl bg-white border border-slate-200 p-5 sm:p-6 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-4">
          <div className="flex items-center gap-3 min-w-0">
            <ShieldAlert className="w-6 h-6 text-rose-700 shrink-0" />
            <div className="min-w-0">
              <h2 className="text-xl font-bold text-slate-900 break-words">{circle.patientName}</h2>
              <p className="text-xs text-slate-600 font-mono mt-0.5 break-words">
                {circle.dateOfBirth ? `DOB: ${formatDobDisplay(circle.dateOfBirth)}` : 'DOB: Not set'}
                {' · '}
                {circle.bloodType ? `Blood Type: ${circle.bloodType}` : 'Blood Type: Not set'}
              </p>
            </div>
          </div>
        </div>

        {/* Critical Allergies */}
        <div className="space-y-2">
          <h3 className="text-xs font-semibold text-rose-800 flex items-center gap-1.5">
            <AlertTriangle className="w-4 h-4" />
            Known Allergies ({allergies.length})
          </h3>
          {allergies.length === 0 ? (
            <p className="text-sm text-slate-500">No allergies recorded.</p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {allergies.map((a) => (
                <div
                  key={a.id}
                  className="rounded-xl border border-rose-200 bg-rose-50/70 px-3.5 py-2.5"
                >
                  <p className="text-sm font-semibold text-slate-900">
                    {a.title}{' '}
                    <span className="text-xs font-medium text-rose-700">
                      · {a.severityOrStatus}
                    </span>
                  </p>
                  {a.reactionOrDetails && (
                    <p className="text-xs text-slate-700 mt-0.5">{a.reactionOrDetails}</p>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Key Primary Contacts */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 border-t border-slate-100 pt-4">
          <div>
            <p className="text-xs font-medium text-slate-500">Emergency Contact</p>
            <p className="text-sm font-semibold text-slate-900 mt-0.5">
              {circle.emergencyContactName || 'Not set'}
            </p>
            {circle.emergencyContactPhone && (
              <a
                href={`tel:${circle.emergencyContactPhone}`}
                className="inline-flex items-center gap-1.5 text-xs font-mono text-teal-800 hover:underline mt-1"
              >
                <Phone className="w-3 h-3" />
                {circle.emergencyContactPhone}
              </a>
            )}
          </div>
          <div>
            <p className="text-xs font-medium text-slate-500">Primary Physician</p>
            <p className="text-sm font-semibold text-slate-900 mt-0.5">
              {circle.primaryPhysician || 'Not set'}
            </p>
            {circle.primaryPhysicianPhone && (
              <a
                href={`tel:${circle.primaryPhysicianPhone}`}
                className="inline-flex items-center gap-1.5 text-xs font-mono text-teal-800 hover:underline mt-1"
              >
                <Phone className="w-3 h-3" />
                {circle.primaryPhysicianPhone}
              </a>
            )}
          </div>
          <div>
            <p className="text-xs font-medium text-slate-500">Preferred Pharmacy</p>
            <p className="text-sm font-semibold text-slate-900 mt-0.5">
              {circle.preferredPharmacy || 'Not set'}
            </p>
            {circle.pharmacyPhone && (
              <a
                href={`tel:${circle.pharmacyPhone}`}
                className="inline-flex items-center gap-1.5 text-xs font-mono text-teal-800 hover:underline mt-1"
              >
                <Phone className="w-3 h-3" />
                {circle.pharmacyPhone}
              </a>
            )}
          </div>
        </div>

        {/* Insurance / Medicare */}
        <div className="border-t border-slate-100 pt-4 flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium text-slate-500">Insurance / Medicare</p>
            <p
              className={`text-sm mt-0.5 break-words ${
                circle.insuranceSummary
                  ? 'font-semibold font-mono text-slate-900'
                  : 'text-slate-500'
              }`}
            >
              {circle.insuranceSummary || 'Not set'}
            </p>
          </div>
          {isAdmin && !circle.insuranceSummary && (
            <button
              type="button"
              onClick={openProfileModal}
              className="no-print text-xs font-semibold text-teal-800 hover:text-teal-900 underline underline-offset-2 min-h-[36px] shrink-0"
            >
              Add insurance
            </button>
          )}
        </div>

        {/* Active Meds Quick Summary */}
        <div className="border-t border-slate-100 pt-4 space-y-2">
          <h3 className="text-xs font-semibold text-slate-700">
            Current Active Medications ({activeMeds.length})
          </h3>
          {activeMeds.length === 0 ? (
            <p className="text-sm text-slate-500">No active medications listed.</p>
          ) : (
            <div className="divide-y divide-slate-100">
              {activeMeds.map((m) => (
                <div
                  key={m.id}
                  className="py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-sm"
                >
                  <div className="min-w-0">
                    <span className="font-semibold text-slate-900">{m.name}</span>{' '}
                    <span className="font-mono text-slate-700">{m.dosage}</span>
                    {m.pillAppearance && (
                      <p className="text-xs text-slate-600 mt-0.5 break-words">
                        Appearance: {m.pillAppearance}
                      </p>
                    )}
                  </div>
                  <span className="text-xs text-slate-600">{m.frequency}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Care Contacts Directory */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <h2 className="text-lg font-semibold text-slate-900">
            Doctors, Pharmacies &amp; Care Contacts ({careContacts.length})
          </h2>
          <div className="flex flex-wrap items-center gap-2 no-print">
            {onOpenDoctors && (
              <button
                type="button"
                onClick={onOpenDoctors}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 min-h-[40px]"
              >
                Open Doctors Directory
              </button>
            )}
            {canEdit && (
              <button
                type="button"
                onClick={openNewContactModal}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 min-h-[40px]"
              >
                <Plus className="w-4 h-4" />
                Add Contact
              </button>
            )}
          </div>
        </div>

        {careContacts.length === 0 ? (
          <div className="rounded-2xl bg-white border border-slate-200 p-8 text-center space-y-2">
            <p className="text-sm font-medium text-slate-900">No additional care contacts yet</p>
            <p className="text-xs text-slate-600">
              Save Mom&apos;s cardiologist, neurologist, pharmacy, or neighbor contacts here for
              one-tap calling.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {careContacts.map((contact) => (
              <article
                key={contact.id}
                className="rounded-2xl bg-white border border-slate-200 p-4 flex items-start justify-between gap-3"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                    <span className="font-semibold text-teal-800">{contact.role}</span>
                    {contact.isEmergency && (
                      <>
                        <span aria-hidden="true" className="text-slate-300">
                          ·
                        </span>
                        <span className="font-semibold text-rose-700">Emergency Contact</span>
                      </>
                    )}
                  </div>
                  <h3 className="text-base font-semibold text-slate-900 truncate">
                    {contact.name}
                  </h3>
                  {contact.phone && (
                    <a
                      href={`tel:${contact.phone}`}
                      className="inline-flex items-center gap-1.5 text-sm font-mono font-medium text-teal-800 hover:underline pt-0.5"
                    >
                      <Phone className="w-3.5 h-3.5" />
                      {contact.phone}
                    </a>
                  )}
                  {contact.addressOrClinic && (
                    <p className="text-xs text-slate-600">{contact.addressOrClinic}</p>
                  )}
                  {contact.notes && (
                    <p className="text-xs text-slate-500 pt-1">{contact.notes}</p>
                  )}
                </div>

                {canEdit && (
                  <div className="flex items-center gap-1 shrink-0 no-print">
                    <button
                      type="button"
                      onClick={() => openEditContactModal(contact)}
                      aria-label={`Edit ${contact.name}`}
                      className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
                    >
                      <Edit3 className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteContact(contact)}
                      aria-label={`Delete ${contact.name}`}
                      className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl text-slate-400 hover:text-rose-700 hover:bg-rose-50"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                )}
              </article>
            ))}
          </div>
        )}
      </section>

      {/* Edit Emergency Card Profile Modal */}
      {profileModalOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/50 backdrop-blur-xs p-0 sm:p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="edit-emergency-card-title"
            className="w-full max-w-xl rounded-t-3xl sm:rounded-2xl bg-white border border-slate-200 max-h-[88dvh] flex flex-col overflow-hidden"
          >
            <div className="shrink-0 px-5 sm:px-6 pt-4 pb-3 border-b border-slate-100 space-y-3">
              <div className="w-10 h-1.5 bg-slate-200 rounded-full mx-auto sm:hidden" />
              <div className="flex items-center justify-between gap-4">
                <h2
                  id="edit-emergency-card-title"
                  className="text-lg font-semibold text-slate-900"
                >
                  Edit Emergency Card Details
                </h2>
                <button
                  type="button"
                  onClick={() => setProfileModalOpen(false)}
                  aria-label="Close emergency card editor"
                  className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <form
              id="kincare-emergency-card-form"
              onSubmit={handleSaveProfile}
              className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-5 sm:px-6 py-4 space-y-4"
            >
              {error && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
                  {error}
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="min-w-0">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Patient Full Name *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={FIELD_LIMITS.patientName}
                    value={patientName}
                    onChange={(e) => setPatientName(e.target.value)}
                    className="w-full min-w-0 rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 min-h-[44px]"
                  />
                </div>
                <div className="min-w-0">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Blood Type
                  </label>
                  <input
                    type="text"
                    maxLength={FIELD_LIMITS.bloodType}
                    value={bloodType}
                    onChange={(e) => setBloodType(e.target.value)}
                    placeholder="O+"
                    className="w-full min-w-0 rounded-xl border border-slate-300 px-3.5 py-2 text-sm font-mono text-slate-900 min-h-[44px]"
                  />
                </div>

                <div className="sm:col-span-2 min-w-0">
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label className="block text-xs font-medium text-slate-700">
                      Date of Birth
                    </label>
                    {(dobMonth || dobDay || dobYear) && (
                      <button
                        type="button"
                        onClick={() => {
                          setDobMonth('');
                          setDobDay('');
                          setDobYear('');
                        }}
                        className="text-xs font-medium text-slate-500 hover:text-slate-800 underline underline-offset-2"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <select
                      aria-label="Birth month"
                      value={dobMonth}
                      onChange={(e) => {
                        const nextMonth = e.target.value;
                        setDobMonth(nextMonth);
                        const maxDay = getDaysInMonth(dobYear, nextMonth);
                        if (dobDay && Number(dobDay) > maxDay) {
                          setDobDay(String(maxDay));
                        }
                      }}
                      className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-2.5 py-2 text-sm text-slate-900 min-h-[44px]"
                    >
                      <option value="">Month</option>
                      {MONTH_OPTIONS.map((label, idx) => (
                        <option key={label} value={String(idx + 1)}>
                          {label}
                        </option>
                      ))}
                    </select>

                    <select
                      aria-label="Birth day"
                      value={dobDay}
                      onChange={(e) => setDobDay(e.target.value)}
                      className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-2.5 py-2 text-sm text-slate-900 min-h-[44px]"
                    >
                      <option value="">Day</option>
                      {Array.from(
                        { length: getDaysInMonth(dobYear, dobMonth) },
                        (_, idx) => String(idx + 1)
                      ).map((d) => (
                        <option key={d} value={d}>
                          {d}
                        </option>
                      ))}
                    </select>

                    <select
                      aria-label="Birth year"
                      value={dobYear}
                      onChange={(e) => {
                        const nextYear = e.target.value;
                        setDobYear(nextYear);
                        const maxDay = getDaysInMonth(nextYear, dobMonth);
                        if (dobDay && Number(dobDay) > maxDay) {
                          setDobDay(String(maxDay));
                        }
                      }}
                      className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-2.5 py-2 text-sm text-slate-900 min-h-[44px]"
                    >
                      <option value="">Year</option>
                      {YEAR_OPTIONS.map((y) => (
                        <option key={y} value={y}>
                          {y}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="min-w-0">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Emergency Contact Name
                  </label>
                  <input
                    type="text"
                    maxLength={FIELD_LIMITS.contactName}
                    value={emergencyContactName}
                    onChange={(e) => setEmergencyContactName(e.target.value)}
                    className="w-full min-w-0 rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 min-h-[44px]"
                  />
                </div>
                <div className="min-w-0">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Emergency Contact Phone
                  </label>
                  <input
                    type="tel"
                    maxLength={FIELD_LIMITS.phone}
                    value={emergencyContactPhone}
                    onChange={(e) => setEmergencyContactPhone(e.target.value)}
                    className="w-full min-w-0 rounded-xl border border-slate-300 px-3.5 py-2 text-sm font-mono text-slate-900 min-h-[44px]"
                  />
                </div>

                <div className="min-w-0">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Primary Physician
                  </label>
                  <input
                    type="text"
                    maxLength={FIELD_LIMITS.physician}
                    value={primaryPhysician}
                    onChange={(e) => setPrimaryPhysician(e.target.value)}
                    className="w-full min-w-0 rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 min-h-[44px]"
                  />
                </div>
                <div className="min-w-0">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Physician Phone
                  </label>
                  <input
                    type="tel"
                    maxLength={FIELD_LIMITS.phone}
                    value={primaryPhysicianPhone}
                    onChange={(e) => setPrimaryPhysicianPhone(e.target.value)}
                    className="w-full min-w-0 rounded-xl border border-slate-300 px-3.5 py-2 text-sm font-mono text-slate-900 min-h-[44px]"
                  />
                </div>

                <div className="min-w-0">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Preferred Pharmacy
                  </label>
                  <input
                    type="text"
                    maxLength={FIELD_LIMITS.pharmacy}
                    value={preferredPharmacy}
                    onChange={(e) => setPreferredPharmacy(e.target.value)}
                    className="w-full min-w-0 rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 min-h-[44px]"
                  />
                </div>
                <div className="min-w-0">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Pharmacy Phone
                  </label>
                  <input
                    type="tel"
                    maxLength={FIELD_LIMITS.phone}
                    value={pharmacyPhone}
                    onChange={(e) => setPharmacyPhone(e.target.value)}
                    className="w-full min-w-0 rounded-xl border border-slate-300 px-3.5 py-2 text-sm font-mono text-slate-900 min-h-[44px]"
                  />
                </div>

                <div className="sm:col-span-2 min-w-0">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Insurance / Medicare Summary
                  </label>
                  <input
                    type="text"
                    maxLength={FIELD_LIMITS.insuranceSummary}
                    value={insuranceSummary}
                    onChange={(e) => setInsuranceSummary(e.target.value)}
                    placeholder="e.g. Medicare Part A/B + BlueCross Medigap #..."
                    className="w-full min-w-0 rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 min-h-[44px]"
                  />
                </div>
              </div>
            </form>

            <div className="shrink-0 flex items-center justify-end gap-3 border-t border-slate-200 bg-white px-5 sm:px-6 pt-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom,0px))]">
              <button
                type="button"
                onClick={() => setProfileModalOpen(false)}
                className="flex-1 sm:flex-none rounded-xl border border-slate-300 px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 min-h-[44px]"
              >
                Cancel
              </button>
              <button
                type="submit"
                form="kincare-emergency-card-form"
                disabled={saving}
                className="flex-1 sm:flex-none rounded-xl bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60 min-h-[44px]"
              >
                {saving ? 'Saving...' : 'Save Card'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add / Edit Care Contact Modal */}
      {contactModalOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/50 backdrop-blur-xs p-0 sm:p-4">
          <div className="w-full max-w-md rounded-t-3xl sm:rounded-2xl bg-white border border-slate-200 p-5 sm:p-6 space-y-5 max-h-[92vh] overflow-y-auto overflow-x-hidden">
            <div className="w-10 h-1.5 bg-slate-200 rounded-full mx-auto sm:hidden" />

            <div className="flex items-center justify-between gap-4">
              <h2 className="text-lg font-semibold text-slate-900">
                {editingContact ? 'Edit Care Contact' : 'Add Care Contact'}
              </h2>
              <button
                type="button"
                onClick={() => setContactModalOpen(false)}
                aria-label="Close contact form"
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

            <form onSubmit={handleSaveContact} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Name / Organization *
                </label>
                <input
                  type="text"
                  required
                  maxLength={FIELD_LIMITS.contactName}
                  value={contactName}
                  onChange={(e) => setContactName(e.target.value)}
                  placeholder="e.g. Dr. Maya Patel"
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 min-h-[44px]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Role / Specialty *
                </label>
                <input
                  type="text"
                  required
                  maxLength={FIELD_LIMITS.contactRole}
                  value={contactRole}
                  onChange={(e) => setContactRole(e.target.value)}
                  placeholder="e.g. Cardiologist, Pharmacy, Neighbor"
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 min-h-[44px]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Phone Number
                </label>
                <input
                  type="tel"
                  maxLength={FIELD_LIMITS.phone}
                  value={contactPhone}
                  onChange={(e) => setContactPhone(e.target.value)}
                  placeholder="(555) 234-5678"
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm font-mono text-slate-900 min-h-[44px]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Clinic / Address
                </label>
                <input
                  type="text"
                  maxLength={FIELD_LIMITS.contactAddress}
                  value={contactAddress}
                  onChange={(e) => setContactAddress(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 min-h-[44px]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Notes
                </label>
                <input
                  type="text"
                  maxLength={FIELD_LIMITS.contactNotes}
                  value={contactNotes}
                  onChange={(e) => setContactNotes(e.target.value)}
                  placeholder="e.g. Ext 402 for nurse line"
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 min-h-[44px]"
                />
              </div>
              <div className="space-y-2.5">
                <label className="flex items-center gap-2.5 text-sm text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={contactIsDoctor}
                    onChange={(e) => setContactIsDoctor(e.target.checked)}
                    className="w-4 h-4 rounded border-slate-300 text-teal-700"
                  />
                  <span>Include in Doctors list for visit scheduling</span>
                </label>
                <label className="flex items-center gap-2.5 text-sm text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={contactIsEmergency}
                    onChange={(e) => setContactIsEmergency(e.target.checked)}
                    className="w-4 h-4 rounded border-slate-300 text-teal-700"
                  />
                  <span>Mark as Emergency Contact</span>
                </label>
              </div>

              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setContactModalOpen(false)}
                  className="rounded-xl border border-slate-300 px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 min-h-[44px]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-xl bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60 min-h-[44px]"
                >
                  {saving ? 'Saving...' : 'Save Contact'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

function circleIdOrDefault(id: string): string {
  return id;
}
