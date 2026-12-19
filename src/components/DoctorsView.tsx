import React, { useMemo, useState } from 'react';
import {
  CalendarPlus,
  Edit3,
  MapPin,
  Phone,
  Plus,
  Search,
  Stethoscope,
  Trash2,
  Users,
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
  type CareContact,
} from '../types/care';

interface DoctorsViewProps {
  circleId: string;
  currentUid: string;
  canEdit: boolean;
  careContacts: CareContact[];
  primaryPhysician?: string;
  primaryPhysicianPhone?: string;
  onScheduleWithDoctor: (doctor: CareContact) => void;
}

const SPECIALTY_SUGGESTIONS = [
  'Primary Care Physician',
  'Cardiology',
  'Neurology',
  'Endocrinology',
  'Ophthalmology',
  'Orthopedics',
  'Pulmonology',
  'Dermatology',
  'Dentistry',
  'Podiatry',
];

export const DoctorsView: React.FC<DoctorsViewProps> = ({
  circleId,
  currentUid,
  canEdit,
  careContacts,
  primaryPhysician,
  primaryPhysicianPhone,
  onScheduleWithDoctor,
}) => {
  const [filter, setFilter] = useState<'doctors' | 'all' | 'other'>('doctors');
  const [search, setSearch] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingContact, setEditingContact] = useState<CareContact | null>(null);

  const [name, setName] = useState('');
  const [role, setRole] = useState('');
  const [phone, setPhone] = useState('');
  const [addressOrClinic, setAddressOrClinic] = useState('');
  const [notes, setNotes] = useState('');
  const [isDoctor, setIsDoctor] = useState(true);
  const [isEmergency, setIsEmergency] = useState(false);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const doctors = useMemo(
    () =>
      careContacts
        .filter(isDoctorContact)
        .sort((a, b) => a.name.localeCompare(b.name)),
    [careContacts]
  );

  const otherContacts = useMemo(
    () =>
      careContacts
        .filter((c) => !isDoctorContact(c))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [careContacts]
  );

  const showPcpImport = useMemo(() => {
    const pcp = primaryPhysician?.trim();
    if (!pcp || !canEdit) return false;
    return !doctors.some((d) => d.name.trim().toLowerCase() === pcp.toLowerCase());
  }, [primaryPhysician, doctors, canEdit]);

  const filteredContacts = useMemo(() => {
    const base =
      filter === 'doctors'
        ? doctors
        : filter === 'other'
        ? otherContacts
        : [...careContacts].sort((a, b) => a.name.localeCompare(b.name));

    const q = search.trim().toLowerCase();
    if (!q) return base;
    return base.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.role.toLowerCase().includes(q) ||
        (c.addressOrClinic || '').toLowerCase().includes(q) ||
        (c.phone || '').toLowerCase().includes(q)
    );
  }, [filter, doctors, otherContacts, careContacts, search]);

  const openAddModal = (presetDoctor: boolean, prefillName = '', prefillPhone = '') => {
    setEditingContact(null);
    setName(prefillName);
    setRole(presetDoctor ? '' : 'Pharmacy');
    setPhone(prefillPhone);
    setAddressOrClinic('');
    setNotes('');
    setIsDoctor(presetDoctor);
    setIsEmergency(false);
    setError(null);
    setModalOpen(true);
  };

  const openEditModal = (contact: CareContact) => {
    setEditingContact(contact);
    setName(contact.name);
    setRole(contact.role);
    setPhone(contact.phone || '');
    setAddressOrClinic(contact.addressOrClinic || '');
    setNotes(contact.notes || '');
    setIsDoctor(isDoctorContact(contact));
    setIsEmergency(contact.isEmergency);
    setError(null);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit) return;
    const cleanName = trimTo(name, FIELD_LIMITS.contactName);
    const cleanRole = trimTo(role, FIELD_LIMITS.contactRole);
    if (!cleanName || !cleanRole) {
      setError('Name and specialty/role are required.');
      return;
    }

    setSaving(true);
    setError(null);

    const payload: Record<string, unknown> = {
      name: cleanName,
      role: cleanRole,
      phone: trimTo(phone, FIELD_LIMITS.phone),
      addressOrClinic: trimTo(addressOrClinic, FIELD_LIMITS.contactAddress),
      notes: trimTo(notes, FIELD_LIMITS.contactNotes),
      isEmergency,
      isDoctor,
      updatedAt: serverTimestamp(),
    };

    try {
      if (editingContact) {
        await updateDoc(
          doc(db, 'careCircles', circleId, 'careContacts', editingContact.id),
          payload
        );
      } else {
        const ref = doc(collection(db, 'careCircles', circleId, 'careContacts'));
        await setDoc(ref, {
          ...payload,
          createdBy: currentUid,
          createdAt: serverTimestamp(),
        });
      }
      setModalOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save contact.');
      handleFirestoreError(
        err,
        editingContact ? OperationType.UPDATE : OperationType.CREATE,
        `careCircles/${circleId}/careContacts`
      );
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (contact: CareContact) => {
    if (!canEdit) return;
    const path = `careCircles/${circleId}/careContacts/${contact.id}`;
    try {
      await deleteDoc(doc(db, 'careCircles', circleId, 'careContacts', contact.id));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, path);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Doctors &amp; Care Team
          </h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Keep Mom&apos;s physicians, specialists, and clinics organized—saved doctors auto-fill
            when scheduling visits.
          </p>
        </div>

        {canEdit && (
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => openAddModal(false)}
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-800 hover:bg-slate-50 transition-colors whitespace-nowrap min-h-[44px]"
            >
              <Users className="w-4 h-4 text-slate-600 shrink-0" />
              Add Care Contact
            </button>
            <button
              type="button"
              onClick={() => openAddModal(true)}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 transition-colors whitespace-nowrap min-h-[44px]"
            >
              <Plus className="w-4 h-4 shrink-0" />
              Add Doctor
            </button>
          </div>
        )}
      </div>

      {showPcpImport && (
        <div className="rounded-2xl border border-teal-200 bg-teal-50/70 px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <p className="text-xs text-teal-900">
            Primary physician <strong className="font-semibold">{primaryPhysician}</strong> is on
            Mom&apos;s Emergency Card. Save them to the Doctors directory to include clinic address
            and office notes.
          </p>
          <button
            type="button"
            onClick={() => {
              setEditingContact(null);
              setName(primaryPhysician || '');
              setRole('Primary Care Physician');
              setPhone(primaryPhysicianPhone || '');
              setAddressOrClinic('');
              setNotes('');
              setIsDoctor(true);
              setIsEmergency(false);
              setError(null);
              setModalOpen(true);
            }}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-white border border-teal-200 px-3.5 py-2 text-xs font-semibold text-teal-800 hover:bg-teal-100 whitespace-nowrap min-h-[38px] self-start sm:self-auto"
          >
            <Stethoscope className="w-3.5 h-3.5" />
            Save {primaryPhysician}
          </button>
        </div>
      )}

      {/* Search & Filter Bar */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search doctor, specialty, clinic, or phone..."
            className="w-full rounded-xl border border-slate-200 bg-white pl-10 pr-4 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none min-h-[44px]"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-xl w-full sm:w-fit max-w-full">
          <button
            type="button"
            onClick={() => setFilter('doctors')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-lg whitespace-nowrap min-h-[36px] ${
              filter === 'doctors' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            Doctors ({doctors.length})
          </button>
          <button
            type="button"
            onClick={() => setFilter('other')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-lg whitespace-nowrap min-h-[36px] ${
              filter === 'other' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            Pharmacies &amp; Other ({otherContacts.length})
          </button>
          <button
            type="button"
            onClick={() => setFilter('all')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-lg whitespace-nowrap min-h-[36px] ${
              filter === 'all' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            All ({careContacts.length})
          </button>
        </div>
      </div>

      {filteredContacts.length === 0 ? (
        <div className="rounded-2xl bg-white border border-slate-200 p-10 text-center space-y-4">
          <Stethoscope className="w-10 h-10 text-teal-700 mx-auto" />
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-slate-900">
              {careContacts.length === 0
                ? 'No doctors or contacts saved yet'
                : 'No contacts match this view'}
            </h2>
            <p className="text-sm text-slate-600 max-w-md mx-auto">
              Add Mom&apos;s primary doctor, specialists, and pharmacy once so everyone in the
              family can call in one tap and auto-fill appointment forms.
            </p>
          </div>
          {canEdit && (
            <button
              type="button"
              onClick={() => openAddModal(filter !== 'other')}
              className="inline-flex items-center gap-2 rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 min-h-[44px]"
            >
              <Plus className="w-4 h-4" />
              {filter === 'other' ? 'Add Care Contact' : 'Add First Doctor'}
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filteredContacts.map((contact) => {
            const doctorFlag = isDoctorContact(contact);
            return (
              <article
                key={contact.id}
                className="rounded-2xl bg-white border border-slate-200 p-5 flex flex-col justify-between gap-4 min-w-0"
              >
                <div className="space-y-2 min-w-0">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                        <span className="font-semibold text-teal-800">{contact.role}</span>
                        {doctorFlag && (
                          <>
                            <span aria-hidden="true" className="text-slate-300">
                              ·
                            </span>
                            <span className="text-slate-500">Doctor</span>
                          </>
                        )}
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
                    </div>

                    {canEdit && (
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => openEditModal(contact)}
                          aria-label={`Edit ${contact.name}`}
                          className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(contact)}
                          aria-label={`Delete ${contact.name}`}
                          className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl text-slate-400 hover:text-rose-700 hover:bg-rose-50"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    )}
                  </div>

                  {contact.phone && (
                    <a
                      href={`tel:${contact.phone}`}
                      className="inline-flex items-center gap-1.5 text-sm font-mono font-medium text-teal-800 hover:underline"
                    >
                      <Phone className="w-3.5 h-3.5 shrink-0" />
                      <span>{contact.phone}</span>
                    </a>
                  )}

                  {contact.addressOrClinic && (
                    <p className="text-xs text-slate-600 flex items-start gap-1.5">
                      <MapPin className="w-3.5 h-3.5 shrink-0 mt-0.5 text-slate-400" />
                      <span>{contact.addressOrClinic}</span>
                    </p>
                  )}

                  {contact.notes && (
                    <p className="text-xs text-slate-500 bg-slate-50 rounded-xl px-3 py-2">
                      {contact.notes}
                    </p>
                  )}
                </div>

                {canEdit && doctorFlag && (
                  <div className="border-t border-slate-100 pt-3 flex items-center justify-end">
                    <button
                      type="button"
                      onClick={() => onScheduleWithDoctor(contact)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-teal-200 bg-teal-50 px-3.5 py-2 text-xs font-semibold text-teal-800 hover:bg-teal-100 min-h-[38px] whitespace-nowrap"
                    >
                      <CalendarPlus className="w-3.5 h-3.5" />
                      Schedule Visit
                    </button>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      {/* Add / Edit Doctor or Contact Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/50 backdrop-blur-xs p-0 sm:p-4">
          <div className="w-full max-w-lg rounded-t-3xl sm:rounded-2xl bg-white border border-slate-200 p-5 sm:p-6 space-y-5 max-h-[92vh] overflow-y-auto overflow-x-hidden">
            <div className="w-10 h-1.5 bg-slate-200 rounded-full mx-auto sm:hidden" />

            <div className="flex items-center justify-between gap-4">
              <div>
                <h2 className="text-lg font-semibold text-slate-900">
                  {editingContact
                    ? isDoctor
                      ? 'Edit Doctor'
                      : 'Edit Care Contact'
                    : isDoctor
                    ? 'Add Doctor'
                    : 'Add Care Contact'}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Saved doctors appear in the Visit Scheduler for one-tap auto-fill.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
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

            <form onSubmit={handleSave} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="min-w-0">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    {isDoctor ? 'Doctor Name *' : 'Name / Organization *'}
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={FIELD_LIMITS.contactName}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder={isDoctor ? 'e.g. Dr. Maya Patel' : 'e.g. Oakwood Pharmacy'}
                    className="w-full min-w-0 rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none min-h-[44px]"
                  />
                </div>
                <div className="min-w-0">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    {isDoctor ? 'Specialty *' : 'Role / Type *'}
                  </label>
                  <input
                    type="text"
                    required
                    list={isDoctor ? 'kincare-doctor-specialties' : undefined}
                    maxLength={FIELD_LIMITS.contactRole}
                    value={role}
                    onChange={(e) => setRole(e.target.value)}
                    placeholder={
                      isDoctor ? 'e.g. Cardiology, Primary Care' : 'e.g. Pharmacy, Neighbor'
                    }
                    className="w-full min-w-0 rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none min-h-[44px]"
                  />
                  <datalist id="kincare-doctor-specialties">
                    {SPECIALTY_SUGGESTIONS.map((s) => (
                      <option key={s} value={s} />
                    ))}
                  </datalist>
                </div>
                <div className="min-w-0">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Phone Number
                  </label>
                  <input
                    type="tel"
                    maxLength={FIELD_LIMITS.phone}
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="(555) 392-4410"
                    className="w-full min-w-0 rounded-xl border border-slate-300 px-3.5 py-2 text-sm font-mono text-slate-900 focus:border-teal-600 focus:outline-none min-h-[44px]"
                  />
                </div>
                <div className="min-w-0">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Clinic / Street Address
                  </label>
                  <input
                    type="text"
                    maxLength={FIELD_LIMITS.contactAddress}
                    value={addressOrClinic}
                    onChange={(e) => setAddressOrClinic(e.target.value)}
                    placeholder="e.g. Heart Center, 450 Oak St, Suite 310"
                    className="w-full min-w-0 rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none min-h-[44px]"
                  />
                </div>
                <div className="sm:col-span-2 min-w-0">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Notes (Nurse Line, Hours, Portal, Parking)
                  </label>
                  <textarea
                    rows={2}
                    maxLength={FIELD_LIMITS.contactNotes}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="e.g. Press 2 for nurse triage line"
                    className="w-full min-w-0 rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                  />
                </div>
              </div>

              <div className="space-y-2.5">
                <label className="flex items-center gap-2.5 text-sm text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isDoctor}
                    onChange={(e) => setIsDoctor(e.target.checked)}
                    className="w-4 h-4 rounded border-slate-300 text-teal-700"
                  />
                  <span>Include in Saved Doctors list for visit scheduling</span>
                </label>
                <label className="flex items-center gap-2.5 text-sm text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isEmergency}
                    onChange={(e) => setIsEmergency(e.target.checked)}
                    className="w-4 h-4 rounded border-slate-300 text-teal-700"
                  />
                  <span>Mark as Emergency Contact on Emergency Card</span>
                </label>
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
                  {saving ? 'Saving...' : editingContact ? 'Save Changes' : 'Save Contact'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
