import React, { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  Edit3,
  PackagePlus,
  Pill,
  Plus,
  RotateCcw,
  Search,
  Stethoscope,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { compressImageFileToDataUrl } from '../lib/noteMedia';
import {
  FIELD_LIMITS,
  isDoctorContact,
  trimTo,
  type CareContact,
  type Medication,
  type MedicationStatus,
  type ScannedBottleResult,
  type ScheduleSlot,
} from '../types/care';
import { fetchNoteAttachment, NoteAttachmentViewer } from './NoteAttachmentViewer';

interface MedicationsViewProps {
  circleId: string;
  currentUid: string;
  canEdit: boolean;
  medications: Medication[];
  careContacts: CareContact[];
  primaryPhysician?: string;
  primaryPhysicianPhone?: string;
  onOpenScanner: () => void;
  scannedPrefill: ScannedBottleResult | null;
  onClearScannedPrefill: () => void;
  onLoadSampleData?: () => Promise<void>;
  seedingSampleData?: boolean;
}

const ALL_SLOTS: ScheduleSlot[] = ['Morning', 'Midday', 'Evening', 'Bedtime'];

const DOCTOR_SPECIALTY_SUGGESTIONS = [
  'Primary Care Physician',
  'Cardiology',
  'Neurology',
  'Endocrinology',
  'Ophthalmology',
  'Orthopedics',
  'Pulmonology',
  'Dermatology',
];

interface DoctorChoice {
  id: string;
  name: string;
  specialty: string;
}

interface MedFormState {
  name: string;
  dosage: string;
  frequency: string;
  scheduleTimes: ScheduleSlot[];
  prescriber: string;
  purpose: string;
  pillCount: string;
  refillThreshold: string;
  pharmacy: string;
  rxNumber: string;
  instructions: string;
  pillAppearance: string;
  status: MedicationStatus;
  startDate: string;
  endDate: string;
}

interface NewDoctorPromptState {
  name: string;
  specialty: string;
  phone: string;
  addressOrClinic: string;
}

const EMPTY_FORM: MedFormState = {
  name: '',
  dosage: '',
  frequency: '',
  scheduleTimes: ['Morning'],
  prescriber: '',
  purpose: '',
  pillCount: '30',
  refillThreshold: '7',
  pharmacy: '',
  rxNumber: '',
  instructions: '',
  pillAppearance: '',
  status: 'active',
  startDate: '',
  endDate: '',
};

function formatMedDate(value?: string): string {
  if (!value) return '';
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) return value.trim();
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const dt = new Date(year, month - 1, day);
  if (Number.isNaN(dt.getTime())) return value.trim();
  return dt.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export const MedicationsView: React.FC<MedicationsViewProps> = ({
  circleId,
  currentUid,
  canEdit,
  medications,
  careContacts,
  primaryPhysician,
  primaryPhysicianPhone,
  onOpenScanner,
  scannedPrefill,
  onClearScannedPrefill,
  onLoadSampleData,
  seedingSampleData = false,
}) => {
  const [filter, setFilter] = useState<'all' | 'active' | 'low' | 'paused'>('all');
  const [search, setSearch] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingMed, setEditingMed] = useState<Medication | null>(null);
  const [form, setForm] = useState<MedFormState>(EMPTY_FORM);
  const [prescriberSelect, setPrescriberSelect] = useState<string>('');
  const [scanNote, setScanNote] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [newDoctorPrompt, setNewDoctorPrompt] = useState<NewDoctorPromptState | null>(null);
  const [savingNewDoctor, setSavingNewDoctor] = useState(false);
  const [newDoctorError, setNewDoctorError] = useState<string | null>(null);

  const pillCameraInputRef = useRef<HTMLInputElement | null>(null);
  const pillLibraryInputRef = useRef<HTMLInputElement | null>(null);
  const [existingPhotoId, setExistingPhotoId] = useState<string | null>(null);
  const [existingPhotoUrl, setExistingPhotoUrl] = useState<string | null>(null);
  const [loadingExistingPhoto, setLoadingExistingPhoto] = useState(false);
  const [pendingPhoto, setPendingPhoto] = useState<{ dataUrl: string; mimeType: string } | null>(
    null
  );
  const [photoRemoved, setPhotoRemoved] = useState(false);
  const [processingPhoto, setProcessingPhoto] = useState(false);

  const [refillTarget, setRefillTarget] = useState<Medication | null>(null);
  const [refillAmount, setRefillAmount] = useState('30');
  const [savingRefill, setSavingRefill] = useState(false);
  const [refillError, setRefillError] = useState<string | null>(null);
  const [refillNotice, setRefillNotice] = useState<{
    medId: string;
    medName: string;
    prevCount: number;
    nextCount: number;
    added: number;
  } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Medication | null>(null);
  const [deletingMed, setDeletingMed] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const savedDoctors = useMemo(
    () =>
      careContacts
        .filter(isDoctorContact)
        .sort((a, b) => a.name.localeCompare(b.name)),
    [careContacts]
  );

  const doctorOptions = useMemo<DoctorChoice[]>(() => {
    const list: DoctorChoice[] = savedDoctors.map((d) => ({
      id: d.id,
      name: d.name,
      specialty: d.role,
    }));

    const pcp = primaryPhysician?.trim();
    if (pcp && !list.some((d) => d.name.trim().toLowerCase() === pcp.toLowerCase())) {
      list.unshift({
        id: '__primary_physician__',
        name: pcp,
        specialty: 'Primary Care Physician',
      });
    }
    return list;
  }, [savedDoctors, primaryPhysician]);

  const resolvePrescriberSelectValue = React.useCallback(
    (doctorName: string): string => {
      const clean = doctorName.trim();
      if (!clean) return '';
      const matched = doctorOptions.find(
        (d) => d.name.trim().toLowerCase() === clean.toLowerCase()
      );
      return matched ? matched.name : '__custom__';
    },
    [doctorOptions]
  );

  // Open prefilled modal automatically when Bottle Scanner returns extracted fields
  React.useEffect(() => {
    if (scannedPrefill) {
      const nextPrescriber = scannedPrefill.prescriber || '';
      setEditingMed(null);
      setForm({
        name: scannedPrefill.name || '',
        dosage: scannedPrefill.dosage || '',
        frequency: scannedPrefill.frequency || '',
        scheduleTimes:
          scannedPrefill.scheduleTimes && scannedPrefill.scheduleTimes.length > 0
            ? scannedPrefill.scheduleTimes.filter((s): s is ScheduleSlot =>
                ALL_SLOTS.includes(s)
              )
            : ['Morning'],
        prescriber: nextPrescriber,
        purpose: scannedPrefill.purpose || '',
        pillCount: String(Math.max(0, scannedPrefill.pillCount || 0)),
        refillThreshold: '7',
        pharmacy: scannedPrefill.pharmacy || '',
        rxNumber: scannedPrefill.rxNumber || '',
        instructions: scannedPrefill.instructions || '',
        pillAppearance: scannedPrefill.pillAppearance || '',
        status: 'active',
        startDate: '',
        endDate: '',
      });
      setExistingPhotoId(null);
      setExistingPhotoUrl(null);
      setPendingPhoto(null);
      setPhotoRemoved(false);
      setPrescriberSelect(resolvePrescriberSelectValue(nextPrescriber));
      setScanNote(scannedPrefill.confidenceNote || null);
      setError(null);
      setModalOpen(true);
      onClearScannedPrefill();
    }
  }, [scannedPrefill, onClearScannedPrefill, resolvePrescriberSelectValue]);

  React.useEffect(() => {
    let cancelled = false;
    if (!modalOpen || !existingPhotoId) {
      setExistingPhotoUrl(null);
      setLoadingExistingPhoto(false);
      return;
    }

    setLoadingExistingPhoto(true);
    fetchNoteAttachment('shared', circleId, currentUid, existingPhotoId)
      .then((res) => {
        if (!cancelled) setExistingPhotoUrl(res?.dataUrl || null);
      })
      .catch(() => {
        if (!cancelled) setExistingPhotoUrl(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingExistingPhoto(false);
      });

    return () => {
      cancelled = true;
    };
  }, [modalOpen, existingPhotoId, circleId, currentUid]);

  const activeMeds = useMemo(
    () => medications.filter((m) => m.status === 'active'),
    [medications]
  );

  const lowSupplyMeds = useMemo(
    () =>
      activeMeds.filter(
        (m) => m.refillThreshold > 0 && m.pillCount <= m.refillThreshold
      ),
    [activeMeds]
  );

  const uniquePrescribers = useMemo(() => {
    const set = new Set(
      activeMeds.map((m) => m.prescriber?.trim()).filter(Boolean)
    );
    return set.size;
  }, [activeMeds]);

  const filteredMeds = useMemo(() => {
    const q = search.trim().toLowerCase();
    return medications.filter((med) => {
      if (filter === 'active' && med.status !== 'active') return false;
      if (
        filter === 'low' &&
        !(med.status === 'active' && med.refillThreshold > 0 && med.pillCount <= med.refillThreshold)
      ) {
        return false;
      }
      if (filter === 'paused' && med.status === 'active') return false;
      if (!q) return true;
      return (
        med.name.toLowerCase().includes(q) ||
        med.dosage.toLowerCase().includes(q) ||
        (med.prescriber || '').toLowerCase().includes(q) ||
        (med.purpose || '').toLowerCase().includes(q) ||
        (med.pillAppearance || '').toLowerCase().includes(q)
      );
    });
  }, [medications, filter, search]);

  const openAddModal = () => {
    setEditingMed(null);
    setForm(EMPTY_FORM);
    setExistingPhotoId(null);
    setExistingPhotoUrl(null);
    setPendingPhoto(null);
    setPhotoRemoved(false);
    setPrescriberSelect('');
    setScanNote(null);
    setError(null);
    setModalOpen(true);
  };

  const openEditModal = (med: Medication) => {
    const nextPrescriber = med.prescriber || '';
    setEditingMed(med);
    setForm({
      name: med.name,
      dosage: med.dosage,
      frequency: med.frequency,
      scheduleTimes: med.scheduleTimes.length > 0 ? med.scheduleTimes : ['Morning'],
      prescriber: nextPrescriber,
      purpose: med.purpose || '',
      pillCount: String(med.pillCount),
      refillThreshold: String(med.refillThreshold),
      pharmacy: med.pharmacy || '',
      rxNumber: med.rxNumber || '',
      instructions: med.instructions || '',
      pillAppearance: med.pillAppearance || '',
      status: med.status,
      startDate: med.startDate || '',
      endDate: med.endDate || '',
    });
    setExistingPhotoId(med.pillPhotoAttachmentId || null);
    setExistingPhotoUrl(null);
    setPendingPhoto(null);
    setPhotoRemoved(false);
    setPrescriberSelect(resolvePrescriberSelectValue(nextPrescriber));
    setScanNote(null);
    setError(null);
    setModalOpen(true);
  };

  const handlePillPhotoSelected = async (fileList: FileList | null) => {
    const file = fileList?.[0];
    if (!file) return;
    setProcessingPhoto(true);
    setError(null);
    try {
      const compressed = await compressImageFileToDataUrl(file);
      setPendingPhoto(compressed);
      setPhotoRemoved(false);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Could not process the selected pill photo. Please try a JPEG or PNG image.'
      );
    } finally {
      setProcessingPhoto(false);
    }
  };

  const handlePrescriberDropdownChange = (value: string) => {
    setPrescriberSelect(value);
    if (value === '') {
      setForm((prev) => ({ ...prev, prescriber: '' }));
    } else if (value === '__custom__') {
      const wasExistingOption = doctorOptions.some(
        (d) => d.name.trim().toLowerCase() === form.prescriber.trim().toLowerCase()
      );
      if (wasExistingOption) {
        setForm((prev) => ({ ...prev, prescriber: '' }));
      }
    } else {
      setForm((prev) => ({ ...prev, prescriber: value }));
    }
  };

  const toggleSlot = (slot: ScheduleSlot) => {
    setForm((prev) => {
      const exists = prev.scheduleTimes.includes(slot);
      const next = exists
        ? prev.scheduleTimes.filter((s) => s !== slot)
        : [...prev.scheduleTimes, slot];
      return { ...prev, scheduleTimes: next };
    });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit) return;

    const cleanName = trimTo(form.name, FIELD_LIMITS.medName);
    const cleanDosage = trimTo(form.dosage, FIELD_LIMITS.dosage);
    const cleanFreq = trimTo(form.frequency, FIELD_LIMITS.frequency);

    if (!cleanName || !cleanDosage || !cleanFreq) {
      setError('Medication name, dosage, and frequency are required.');
      return;
    }

    const parsedCount = Math.min(
      FIELD_LIMITS.maxPillCount,
      Math.max(0, Math.round(Number(form.pillCount) || 0))
    );
    const parsedThreshold = Math.min(
      FIELD_LIMITS.maxRefillThreshold,
      Math.max(0, Math.round(Number(form.refillThreshold) || 0))
    );

    const cleanPrescriber = trimTo(form.prescriber, FIELD_LIMITS.prescriber);
    const cleanAppearance = trimTo(form.pillAppearance, FIELD_LIMITS.pillAppearance);
    const cleanStartDate = trimTo(form.startDate, FIELD_LIMITS.medDate);
    const cleanEndDate = trimTo(form.endDate, FIELD_LIMITS.medDate);

    if (cleanStartDate && cleanEndDate && cleanEndDate < cleanStartDate) {
      setError('End date cannot be before start date.');
      return;
    }

    setSaving(true);
    setError(null);

    const payload: Record<string, unknown> = {
      name: cleanName,
      dosage: cleanDosage,
      frequency: cleanFreq,
      scheduleTimes: form.scheduleTimes.slice(0, 8),
      pillCount: parsedCount,
      refillThreshold: parsedThreshold,
      status: form.status,
      updatedAt: serverTimestamp(),
    };

    if (cleanPrescriber) payload.prescriber = cleanPrescriber;
    if (form.purpose.trim()) payload.purpose = trimTo(form.purpose, FIELD_LIMITS.purpose);
    if (form.pharmacy.trim()) payload.pharmacy = trimTo(form.pharmacy, FIELD_LIMITS.pharmacy);
    if (form.rxNumber.trim()) payload.rxNumber = trimTo(form.rxNumber, FIELD_LIMITS.rxNumber);
    if (form.instructions.trim()) payload.instructions = trimTo(form.instructions, FIELD_LIMITS.instructions);
    if (cleanAppearance) payload.pillAppearance = cleanAppearance;
    if (cleanStartDate) payload.startDate = cleanStartDate;
    if (cleanEndDate) payload.endDate = cleanEndDate;

    try {
      const batch = writeBatch(db);
      let oldPhotoIdToDelete: string | null = null;

      if (pendingPhoto) {
        const attachmentRef = doc(collection(db, 'careCircles', circleId, 'noteAttachments'));
        batch.set(attachmentRef, {
          circleId,
          kind: 'photo',
          mimeType: pendingPhoto.mimeType,
          dataUrl: pendingPhoto.dataUrl,
          authorUid: currentUid,
          createdAt: serverTimestamp(),
        });
        payload.pillPhotoAttachmentId = attachmentRef.id;
        if (editingMed?.pillPhotoAttachmentId) {
          oldPhotoIdToDelete = editingMed.pillPhotoAttachmentId;
        }
      } else if (editingMed && photoRemoved && editingMed.pillPhotoAttachmentId) {
        payload.pillPhotoAttachmentId = deleteField();
        oldPhotoIdToDelete = editingMed.pillPhotoAttachmentId;
      }

      if (editingMed) {
        batch.update(doc(db, 'careCircles', circleId, 'medications', editingMed.id), {
          ...payload,
          prescriber: cleanPrescriber,
          purpose: trimTo(form.purpose, FIELD_LIMITS.purpose),
          pharmacy: trimTo(form.pharmacy, FIELD_LIMITS.pharmacy),
          rxNumber: trimTo(form.rxNumber, FIELD_LIMITS.rxNumber),
          instructions: trimTo(form.instructions, FIELD_LIMITS.instructions),
          pillAppearance: cleanAppearance,
          startDate: cleanStartDate,
          endDate: cleanEndDate,
        });
      } else {
        const ref = doc(collection(db, 'careCircles', circleId, 'medications'));
        batch.set(ref, {
          ...payload,
          createdBy: currentUid,
          createdAt: serverTimestamp(),
        });
      }

      await batch.commit();

      if (oldPhotoIdToDelete) {
        deleteDoc(doc(db, 'careCircles', circleId, 'noteAttachments', oldPhotoIdToDelete)).catch(
          () => {
            // Attachment may have been uploaded by another caregiver; medication update still succeeded.
          }
        );
      }

      setPendingPhoto(null);
      setExistingPhotoId(null);
      setExistingPhotoUrl(null);
      setPhotoRemoved(false);
      setModalOpen(false);

      // If the prescriber is new (not already in saved Doctors / Primary Physician),
      // prompt the user right after saving whether they'd like to add them to Doctors.
      if (cleanPrescriber) {
        const alreadyKnown = doctorOptions.some(
          (d) => d.name.trim().toLowerCase() === cleanPrescriber.toLowerCase()
        );
        if (!alreadyKnown) {
          setNewDoctorError(null);
          setNewDoctorPrompt({
            name: cleanPrescriber,
            specialty: '',
            phone:
              primaryPhysician &&
              cleanPrescriber.toLowerCase() === primaryPhysician.trim().toLowerCase()
                ? primaryPhysicianPhone || ''
                : '',
            addressOrClinic: '',
          });
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save medication.');
      handleFirestoreError(
        err,
        editingMed ? OperationType.UPDATE : OperationType.CREATE,
        editingMed
          ? `careCircles/${circleId}/medications/${editingMed.id}`
          : `careCircles/${circleId}/medications`
      );
    } finally {
      setSaving(false);
    }
  };

  const handleSaveNewDoctorFromPrompt = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit || !newDoctorPrompt) return;

    const cleanName = trimTo(newDoctorPrompt.name, FIELD_LIMITS.contactName);
    if (!cleanName) {
      setNewDoctorError('Doctor name is required.');
      return;
    }

    const cleanRole = trimTo(
      newDoctorPrompt.specialty.trim() || 'Physician',
      FIELD_LIMITS.contactRole
    );

    setSavingNewDoctor(true);
    setNewDoctorError(null);

    try {
      const ref = doc(collection(db, 'careCircles', circleId, 'careContacts'));
      await setDoc(ref, {
        name: cleanName,
        role: cleanRole,
        phone: trimTo(newDoctorPrompt.phone, FIELD_LIMITS.phone),
        addressOrClinic: trimTo(newDoctorPrompt.addressOrClinic, FIELD_LIMITS.contactAddress),
        notes: '',
        isEmergency: false,
        isDoctor: true,
        createdBy: currentUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setNewDoctorPrompt(null);
    } catch (err) {
      setNewDoctorError(err instanceof Error ? err.message : 'Could not save doctor.');
      handleFirestoreError(err, OperationType.CREATE, `careCircles/${circleId}/careContacts`);
    } finally {
      setSavingNewDoctor(false);
    }
  };

  const handleAdjustPillCount = async (med: Medication, delta: number) => {
    if (!canEdit) return;
    const nextCount = Math.min(FIELD_LIMITS.maxPillCount, Math.max(0, med.pillCount + delta));
    const path = `careCircles/${circleId}/medications/${med.id}`;
    try {
      await updateDoc(doc(db, 'careCircles', circleId, 'medications', med.id), {
        pillCount: nextCount,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  };

  const openRefillConfirm = (med: Medication) => {
    if (!canEdit) return;
    setRefillTarget(med);
    setRefillAmount('30');
    setRefillError(null);
  };

  const handleConfirmRefill = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit || !refillTarget || savingRefill) return;

    const parsed = Math.round(Number(refillAmount));
    if (!Number.isFinite(parsed) || parsed < 1) {
      setRefillError('Enter at least 1 pill to add.');
      return;
    }

    const prevCount = refillTarget.pillCount;
    const nextCount = Math.min(FIELD_LIMITS.maxPillCount, prevCount + parsed);
    const added = nextCount - prevCount;
    const targetMed = refillTarget;
    const path = `careCircles/${circleId}/medications/${targetMed.id}`;

    setSavingRefill(true);
    setRefillError(null);
    try {
      await updateDoc(doc(db, 'careCircles', circleId, 'medications', targetMed.id), {
        pillCount: nextCount,
        updatedAt: serverTimestamp(),
      });
      setRefillNotice({
        medId: targetMed.id,
        medName: targetMed.name,
        prevCount,
        nextCount,
        added,
      });
      setRefillTarget(null);
    } catch (err) {
      setRefillError(err instanceof Error ? err.message : 'Could not update pill count.');
      handleFirestoreError(err, OperationType.UPDATE, path);
    } finally {
      setSavingRefill(false);
    }
  };

  const handleUndoRefill = async () => {
    if (!canEdit || !refillNotice) return;
    const { medId, prevCount } = refillNotice;
    const path = `careCircles/${circleId}/medications/${medId}`;
    try {
      await updateDoc(doc(db, 'careCircles', circleId, 'medications', medId), {
        pillCount: prevCount,
        updatedAt: serverTimestamp(),
      });
      setRefillNotice(null);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  };

  const handleConfirmDelete = async () => {
    if (!canEdit || !deleteTarget || deletingMed) return;
    const med = deleteTarget;
    const path = `careCircles/${circleId}/medications/${med.id}`;
    setDeletingMed(true);
    setDeleteError(null);
    try {
      await deleteDoc(doc(db, 'careCircles', circleId, 'medications', med.id));
      if (med.pillPhotoAttachmentId) {
        deleteDoc(
          doc(db, 'careCircles', circleId, 'noteAttachments', med.pillPhotoAttachmentId)
        ).catch(() => {});
      }
      setDeleteTarget(null);
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : 'Could not delete medication.');
      handleFirestoreError(err, OperationType.DELETE, path);
    } finally {
      setDeletingMed(false);
    }
  };

  return (
    <div className="space-y-6 min-w-0">
      {/* Header & Primary Actions */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Medications &amp; Refills
          </h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Organized prescriptions, dosages, prescribers, remaining pill counts, and what each
            medication treats.
          </p>
        </div>

        {canEdit && (
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={onOpenScanner}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 transition-colors whitespace-nowrap min-h-[44px]"
            >
              <Camera className="w-4 h-4 shrink-0" />
              Scan Bottle
            </button>
            <button
              type="button"
              onClick={openAddModal}
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-800 hover:bg-slate-50 transition-colors whitespace-nowrap min-h-[44px]"
            >
              <Plus className="w-4 h-4 shrink-0" />
              Add Manually
            </button>
          </div>
        )}
      </div>

      {/* Refill Confirmation / Undo Banner */}
      {refillNotice && (
        <div
          role="status"
          className="rounded-2xl border border-teal-200 bg-teal-50 px-4 py-3 flex flex-wrap items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2.5 min-w-0 text-sm text-teal-900">
            <CheckCircle2 className="w-5 h-5 text-teal-700 shrink-0" />
            <p className="min-w-0 break-words">
              Refill recorded for <strong className="font-semibold">{refillNotice.medName}</strong>{' '}
              (<span className="font-mono">+{refillNotice.added}</span>):{' '}
              <span className="font-mono tabular-nums">
                {refillNotice.prevCount} → {refillNotice.nextCount}
              </span>{' '}
              pills.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {canEdit && (
              <button
                type="button"
                onClick={handleUndoRefill}
                className="inline-flex items-center gap-1.5 rounded-xl border border-teal-300 bg-white px-3 py-1.5 text-xs font-semibold text-teal-900 hover:bg-teal-100 min-h-[36px]"
              >
                <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                Undo
              </button>
            )}
            <button
              type="button"
              onClick={() => setRefillNotice(null)}
              aria-label="Dismiss refill confirmation"
              className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-xl text-teal-700 hover:bg-teal-100"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 sm:gap-4">
        <div className="rounded-2xl bg-white border border-slate-200 p-4 min-w-0">
          <p className="text-xs font-medium text-slate-500">Active Prescriptions</p>
          <p className="text-2xl font-bold text-slate-900 font-mono tabular-nums mt-1">
            {activeMeds.length}
          </p>
        </div>
        <div
          className={`rounded-2xl border p-4 min-w-0 ${
            lowSupplyMeds.length > 0
              ? 'bg-rose-50 border-rose-200'
              : 'bg-white border-slate-200'
          }`}
        >
          <p
            className={`text-xs font-medium ${
              lowSupplyMeds.length > 0 ? 'text-rose-800' : 'text-slate-500'
            }`}
          >
            Refill Alerts
          </p>
          <p
            className={`text-2xl font-bold font-mono tabular-nums mt-1 ${
              lowSupplyMeds.length > 0 ? 'text-rose-700' : 'text-slate-900'
            }`}
          >
            {lowSupplyMeds.length}
          </p>
        </div>
        <div className="col-span-2 sm:col-span-1 rounded-2xl bg-white border border-slate-200 p-4 min-w-0">
          <p className="text-xs font-medium text-slate-500">Prescribers</p>
          <p className="text-2xl font-bold text-slate-900 font-mono tabular-nums mt-1">
            {uniquePrescribers}
          </p>
        </div>
      </div>

      {/* Refill Alert Banner */}
      {lowSupplyMeds.length > 0 && (
        <section className="rounded-2xl border border-rose-200 bg-rose-50/70 p-4 sm:p-5 space-y-3">
          <div className="flex items-center gap-2 text-rose-800">
            <AlertCircle className="w-5 h-5 shrink-0" />
            <h2 className="text-sm font-semibold">
              Refill Needed Soon ({lowSupplyMeds.length})
            </h2>
          </div>
          <div className="divide-y divide-rose-200/70">
            {lowSupplyMeds.map((med) => (
              <div
                key={med.id}
                className="py-2.5 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
              >
                <div className="text-sm min-w-0 break-words">
                  <span className="font-semibold text-slate-900">{med.name}</span>{' '}
                  <span className="font-mono text-slate-700">{med.dosage}</span>
                  <span className="text-slate-600">
                    {' '}
                    · <strong className="text-rose-700 font-mono tabular-nums">{med.pillCount}</strong>{' '}
                    pills left (alert at ≤ {med.refillThreshold})
                    {med.pharmacy ? ` · ${med.pharmacy}` : ''}
                  </span>
                </div>
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => openRefillConfirm(med)}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-white border border-rose-200 px-3 py-1.5 text-xs font-semibold text-rose-800 hover:bg-rose-100 transition-colors whitespace-nowrap min-h-[38px] self-start sm:self-auto shrink-0"
                  >
                    <PackagePlus className="w-3.5 h-3.5" />
                    Refill
                  </button>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Search & Filter Bar */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md min-w-0">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search medication, prescriber, or what it's for..."
            className="w-full min-w-0 rounded-xl border border-slate-200 bg-white pl-10 pr-4 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none min-h-[44px]"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-xl w-full sm:w-fit max-w-full">
          {(
            [
              { id: 'all', label: 'All' },
              { id: 'active', label: 'Active' },
              { id: 'low', label: 'Refill Due' },
              { id: 'paused', label: 'Paused / Past' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap min-h-[36px] ${
                filter === tab.id
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Medications List */}
      {filteredMeds.length === 0 ? (
        <div className="rounded-2xl bg-white border border-slate-200 p-8 sm:p-10 text-center space-y-4">
          <Pill className="w-10 h-10 text-teal-700 mx-auto" />
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-slate-900">
              {medications.length === 0
                ? 'No medications recorded yet'
                : 'No medications match this filter'}
            </h2>
            <p className="text-sm text-slate-600 max-w-md mx-auto">
              {medications.length === 0
                ? 'Scan a prescription bottle with your camera or enter details manually to build Mom’s organized medication list.'
                : 'Try clearing the search box or switching filter tabs.'}
            </p>
          </div>
          {canEdit && medications.length === 0 && (
            <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
              <button
                type="button"
                onClick={onOpenScanner}
                className="inline-flex items-center gap-2 rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 min-h-[44px]"
              >
                <Camera className="w-4 h-4" />
                Scan First Bottle
              </button>
              <button
                type="button"
                onClick={openAddModal}
                className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 min-h-[44px]"
              >
                <Plus className="w-4 h-4" />
                Add Manually
              </button>
              {onLoadSampleData && (
                <button
                  type="button"
                  onClick={onLoadSampleData}
                  disabled={seedingSampleData}
                  className="inline-flex items-center gap-2 rounded-xl border border-teal-200 bg-teal-50 px-4 py-2.5 text-sm font-semibold text-teal-800 hover:bg-teal-100 disabled:opacity-60 min-h-[44px]"
                >
                  {seedingSampleData ? 'Loading Sample Data...' : 'Load Sample Data'}
                </button>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filteredMeds.map((med) => {
            const isLow =
              med.status === 'active' &&
              med.refillThreshold > 0 &&
              med.pillCount <= med.refillThreshold;

            return (
              <article
                key={med.id}
                className={`rounded-2xl bg-white border p-5 flex flex-col justify-between gap-4 min-w-0 ${
                  isLow ? 'border-rose-300' : 'border-slate-200'
                }`}
              >
                <div className="space-y-3 min-w-0">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="text-base font-semibold text-slate-900 truncate">
                        {med.name}
                      </h3>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-600 mt-1">
                        <span className="font-mono font-medium text-slate-900">
                          {med.dosage}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="capitalize">{med.status}</span>
                        {med.scheduleTimes.length > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{med.scheduleTimes.join(', ')}</span>
                          </>
                        )}
                      </div>
                    </div>

                    {canEdit && (
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => openEditModal(med)}
                          aria-label={`Edit ${med.name}`}
                          className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-900 hover:bg-slate-100"
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setDeleteError(null);
                            setDeleteTarget(med);
                          }}
                          aria-label={`Delete ${med.name}`}
                          className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-400 hover:text-rose-700 hover:bg-rose-50"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    )}
                  </div>

                  <p className="text-sm text-slate-800 break-words">{med.frequency}</p>

                  {med.pillPhotoAttachmentId && (
                    <div className="max-w-xs">
                      <NoteAttachmentViewer
                        scope="shared"
                        circleId={circleId}
                        userUid={currentUid}
                        photoAttachmentId={med.pillPhotoAttachmentId}
                        compact
                        photoAlt={`Photo of ${med.name} pill`}
                      />
                    </div>
                  )}

                  <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2 text-xs border-t border-slate-100 pt-3">
                    <div className="min-w-0">
                      <dt className="text-slate-500">What it&apos;s for</dt>
                      <dd className="text-slate-900 font-medium mt-0.5 break-words">
                        {med.purpose || 'Not specified'}
                      </dd>
                    </div>
                    <div className="min-w-0">
                      <dt className="text-slate-500">Prescribed by</dt>
                      <dd className="text-slate-900 font-medium mt-0.5 break-words">
                        {med.prescriber || 'Not specified'}
                      </dd>
                    </div>
                    {med.pillAppearance && (
                      <div className="sm:col-span-2 min-w-0">
                        <dt className="text-slate-500">Pill appearance</dt>
                        <dd className="text-slate-900 font-medium mt-0.5 break-words">
                          {med.pillAppearance}
                        </dd>
                      </div>
                    )}
                    {(med.startDate || med.endDate) && (
                      <div className="sm:col-span-2 min-w-0">
                        <dt className="text-slate-500">Dates</dt>
                        <dd className="text-slate-700 mt-0.5 tabular-nums break-words">
                          {[
                            med.startDate ? `Started ${formatMedDate(med.startDate)}` : '',
                            med.endDate ? `Ends ${formatMedDate(med.endDate)}` : '',
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </dd>
                      </div>
                    )}
                    {(med.pharmacy || med.rxNumber) && (
                      <div className="sm:col-span-2 min-w-0">
                        <dt className="text-slate-500">Pharmacy / Rx</dt>
                        <dd className="text-slate-700 mt-0.5 font-mono break-words">
                          {[med.pharmacy, med.rxNumber ? `Rx #${med.rxNumber}` : '']
                            .filter(Boolean)
                            .join(' · ')}
                        </dd>
                      </div>
                    )}
                  </dl>

                  {med.instructions && (
                    <p className="text-xs text-slate-600 bg-slate-50 rounded-xl px-3 py-2 break-words">
                      {med.instructions}
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3">
                  <div className="text-xs">
                    <span className="text-slate-500">Pills remaining: </span>
                    <span
                      className={`font-mono tabular-nums font-semibold ${
                        isLow ? 'text-rose-700' : 'text-slate-900'
                      }`}
                    >
                      {med.pillCount}
                    </span>
                    {isLow && (
                      <span className="text-rose-700 font-semibold"> · Low Supply Alert</span>
                    )}
                  </div>

                  {canEdit && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleAdjustPillCount(med, -1)}
                        disabled={med.pillCount <= 0}
                        className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-mono font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 min-h-[36px]"
                      >
                        -1
                      </button>
                      <button
                        type="button"
                        onClick={() => openRefillConfirm(med)}
                        className="inline-flex items-center gap-1 rounded-lg border border-teal-200 bg-teal-50 px-2.5 py-1 text-xs font-semibold text-teal-800 hover:bg-teal-100 min-h-[36px]"
                      >
                        <PackagePlus className="w-3.5 h-3.5 shrink-0" />
                        Refill
                      </button>
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Add / Edit Medication Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/50 backdrop-blur-xs p-0 sm:p-4">
          <div className="w-full max-w-xl rounded-t-3xl sm:rounded-2xl bg-white border border-slate-200 max-h-[88dvh] flex flex-col overflow-hidden">
            <div className="shrink-0 px-5 pt-3 pb-3 sm:px-6 sm:pt-5 sm:pb-4 border-b border-slate-100 space-y-3">
              <div className="w-10 h-1.5 bg-slate-200 rounded-full mx-auto sm:hidden" />

              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="text-lg font-semibold text-slate-900">
                    {editingMed ? 'Edit Medication' : 'Save Medication'}
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Review all prescription details before saving to Mom&apos;s care list.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  aria-label="Close medication form"
                  className="min-h-[44px] min-w-[44px] shrink-0 flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <form
              id="kincare-med-form"
              onSubmit={handleSave}
              className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-5 py-4 sm:px-6 space-y-4"
            >
              {scanNote && (
                <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900 break-words">
                  <strong className="font-semibold">Scanner Note:</strong> {scanNote}
                </div>
              )}

              {error && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 break-words">
                  {error}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="min-w-0">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Medication Name *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={FIELD_LIMITS.medName}
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    placeholder="e.g. Lisinopril"
                    className="w-full min-w-0 rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none min-h-[44px]"
                  />
                </div>
                <div className="min-w-0">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Dosage / Strength *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={FIELD_LIMITS.dosage}
                    value={form.dosage}
                    onChange={(e) => setForm({ ...form, dosage: e.target.value })}
                    placeholder="e.g. 10 mg tablet"
                    className="w-full min-w-0 rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none min-h-[44px]"
                  />
                </div>
                <div className="sm:col-span-2 min-w-0">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    How to Take (Frequency) *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={FIELD_LIMITS.frequency}
                    value={form.frequency}
                    onChange={(e) => setForm({ ...form, frequency: e.target.value })}
                    placeholder="e.g. Take 1 tablet by mouth once daily in the morning"
                    className="w-full min-w-0 rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none min-h-[44px]"
                  />
                </div>
                <div className="sm:col-span-2 min-w-0">
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Time of Day
                  </label>
                  <div className="flex flex-wrap gap-2">
                    {ALL_SLOTS.map((slot) => {
                      const active = form.scheduleTimes.includes(slot);
                      return (
                        <button
                          key={slot}
                          type="button"
                          onClick={() => toggleSlot(slot)}
                          className={`rounded-xl px-3.5 py-2 text-xs font-medium border transition-colors min-h-[40px] ${
                            active
                              ? 'bg-teal-700 text-white border-teal-700'
                              : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                          }`}
                        >
                          {slot}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div className="min-w-0">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    What It&apos;s For (Condition)
                  </label>
                  <input
                    type="text"
                    maxLength={FIELD_LIMITS.purpose}
                    value={form.purpose}
                    onChange={(e) => setForm({ ...form, purpose: e.target.value })}
                    placeholder="e.g. Blood pressure control"
                    className="w-full min-w-0 rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none min-h-[44px]"
                  />
                </div>
                <div className="min-w-0">
                  <label
                    htmlFor="med-prescriber-select"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Prescribed By (Doctor)
                  </label>
                  <select
                    id="med-prescriber-select"
                    value={prescriberSelect}
                    onChange={(e) => handlePrescriberDropdownChange(e.target.value)}
                    className="w-full min-w-0 max-w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none min-h-[44px]"
                  >
                    <option value="">
                      {doctorOptions.length > 0
                        ? 'Select saved doctor (optional)...'
                        : 'Not specified'}
                    </option>
                    {doctorOptions.map((d) => (
                      <option key={d.id} value={d.name}>
                        {d.name} — {d.specialty}
                      </option>
                    ))}
                    <option value="__custom__">Other / New Doctor...</option>
                  </select>

                  {prescriberSelect === '__custom__' && (
                    <input
                      type="text"
                      maxLength={FIELD_LIMITS.prescriber}
                      value={form.prescriber}
                      onChange={(e) => setForm({ ...form, prescriber: e.target.value })}
                      placeholder="Enter new doctor's name (e.g. Dr. Patel)"
                      className="mt-2 w-full min-w-0 rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none min-h-[44px]"
                    />
                  )}
                </div>
                <div className="min-w-0">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Pills in Bottle
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={FIELD_LIMITS.maxPillCount}
                    value={form.pillCount}
                    onChange={(e) => setForm({ ...form, pillCount: e.target.value })}
                    className="w-full min-w-0 rounded-xl border border-slate-300 px-3.5 py-2 text-sm font-mono text-slate-900 focus:border-teal-600 focus:outline-none min-h-[44px]"
                  />
                </div>
                <div className="min-w-0">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Refill Alert At (Pills Left)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={FIELD_LIMITS.maxRefillThreshold}
                    value={form.refillThreshold}
                    onChange={(e) => setForm({ ...form, refillThreshold: e.target.value })}
                    className="w-full min-w-0 rounded-xl border border-slate-300 px-3.5 py-2 text-sm font-mono text-slate-900 focus:border-teal-600 focus:outline-none min-h-[44px]"
                  />
                </div>
                <div className="min-w-0">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Pharmacy
                  </label>
                  <input
                    type="text"
                    maxLength={FIELD_LIMITS.pharmacy}
                    value={form.pharmacy}
                    onChange={(e) => setForm({ ...form, pharmacy: e.target.value })}
                    placeholder="e.g. Oakwood Pharmacy"
                    className="w-full min-w-0 rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none min-h-[44px]"
                  />
                </div>
                <div className="min-w-0">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Rx Number
                  </label>
                  <input
                    type="text"
                    maxLength={FIELD_LIMITS.rxNumber}
                    value={form.rxNumber}
                    onChange={(e) => setForm({ ...form, rxNumber: e.target.value })}
                    placeholder="Optional Rx #"
                    className="w-full min-w-0 rounded-xl border border-slate-300 px-3.5 py-2 text-sm font-mono text-slate-900 focus:border-teal-600 focus:outline-none min-h-[44px]"
                  />
                </div>
                <div className="sm:col-span-2 min-w-0">
                  <label
                    htmlFor="med-status-select"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Prescription Status
                  </label>
                  <select
                    id="med-status-select"
                    value={form.status}
                    onChange={(e) =>
                      setForm({ ...form, status: e.target.value as MedicationStatus })
                    }
                    className="w-full min-w-0 max-w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none min-h-[44px]"
                  >
                    <option value="active">Active</option>
                    <option value="paused">Paused</option>
                    <option value="completed">Completed</option>
                  </select>
                </div>
                <div className="min-w-0">
                  <label
                    htmlFor="med-start-date"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Start Date (Optional)
                  </label>
                  <input
                    id="med-start-date"
                    type="date"
                    value={form.startDate}
                    onChange={(e) => setForm({ ...form, startDate: e.target.value })}
                    className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none min-h-[44px]"
                  />
                </div>
                <div className="min-w-0">
                  <label
                    htmlFor="med-end-date"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    End Date (Optional)
                  </label>
                  <input
                    id="med-end-date"
                    type="date"
                    value={form.endDate}
                    min={form.startDate || undefined}
                    onChange={(e) => setForm({ ...form, endDate: e.target.value })}
                    className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none min-h-[44px]"
                  />
                </div>
                <div className="sm:col-span-2 min-w-0">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Pill Appearance (Color, Shape, Imprint — Optional)
                  </label>
                  <input
                    type="text"
                    maxLength={FIELD_LIMITS.pillAppearance}
                    value={form.pillAppearance}
                    onChange={(e) => setForm({ ...form, pillAppearance: e.target.value })}
                    placeholder="e.g. White oblong tablet, scored, imprint L10"
                    className="w-full min-w-0 rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none min-h-[44px]"
                  />
                </div>
                <div className="sm:col-span-2 min-w-0 space-y-2.5 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-slate-800">
                      Pill Photo (Optional)
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Optional — snap or upload a photo of the actual pill for easy identification.
                    </p>
                  </div>

                  <input
                    ref={pillCameraInputRef}
                    type="file"
                    accept="image/*"
                    capture="environment"
                    className="hidden"
                    onChange={(e) => {
                      handlePillPhotoSelected(e.target.files);
                      e.target.value = '';
                    }}
                  />
                  <input
                    ref={pillLibraryInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      handlePillPhotoSelected(e.target.files);
                      e.target.value = '';
                    }}
                  />

                  {(() => {
                    const previewUrl =
                      pendingPhoto?.dataUrl || (!photoRemoved ? existingPhotoUrl : null);

                    if (processingPhoto || (loadingExistingPhoto && !pendingPhoto && !photoRemoved)) {
                      return (
                        <div className="h-28 rounded-xl bg-slate-200/70 animate-pulse flex items-center justify-center text-xs text-slate-500">
                          {processingPhoto ? 'Preparing photo...' : 'Loading saved photo...'}
                        </div>
                      );
                    }

                    if (previewUrl) {
                      return (
                        <div className="flex flex-col sm:flex-row sm:items-start gap-3">
                          <img
                            src={previewUrl}
                            alt="Selected pill preview"
                            referrerPolicy="no-referrer"
                            className="h-28 w-28 rounded-xl object-cover border border-slate-200 bg-white shrink-0"
                          />
                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              onClick={() => pillCameraInputRef.current?.click()}
                              disabled={saving || processingPhoto}
                              className="inline-flex items-center gap-1.5 rounded-xl border border-teal-200 bg-teal-50 px-3 py-2 text-xs font-semibold text-teal-800 hover:bg-teal-100 disabled:opacity-60 min-h-[40px]"
                            >
                              <Camera className="w-3.5 h-3.5 shrink-0" />
                              Retake
                            </button>
                            <button
                              type="button"
                              onClick={() => pillLibraryInputRef.current?.click()}
                              disabled={saving || processingPhoto}
                              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 min-h-[40px]"
                            >
                              <Upload className="w-3.5 h-3.5 shrink-0" />
                              Replace
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setPendingPhoto(null);
                                setPhotoRemoved(true);
                              }}
                              disabled={saving || processingPhoto}
                              className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-white px-3 py-2 text-xs font-medium text-rose-700 hover:bg-rose-50 disabled:opacity-60 min-h-[40px]"
                            >
                              <Trash2 className="w-3.5 h-3.5 shrink-0" />
                              Remove Photo
                            </button>
                          </div>
                        </div>
                      );
                    }

                    return (
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => pillCameraInputRef.current?.click()}
                          disabled={saving || processingPhoto}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-60 min-h-[44px]"
                        >
                          <Camera className="w-4 h-4 shrink-0" />
                          Take Photo
                        </button>
                        <button
                          type="button"
                          onClick={() => pillLibraryInputRef.current?.click()}
                          disabled={saving || processingPhoto}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 min-h-[44px]"
                        >
                          <Upload className="w-4 h-4 shrink-0" />
                          Upload Photo
                        </button>
                      </div>
                    );
                  })()}
                </div>
                <div className="sm:col-span-2 min-w-0">
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label className="block text-xs font-medium text-slate-700">
                      Special Instructions / Warnings
                    </label>
                    <span className="text-[11px] font-mono tabular-nums text-slate-500">
                      {form.instructions.length}/{FIELD_LIMITS.instructions}
                    </span>
                  </div>
                  <textarea
                    rows={3}
                    maxLength={FIELD_LIMITS.instructions}
                    value={form.instructions}
                    onChange={(e) => setForm({ ...form, instructions: e.target.value })}
                    placeholder="e.g. Take with food. Avoid grapefruit juice."
                    className="w-full min-w-0 rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                  />
                </div>
              </div>
            </form>

            <div className="shrink-0 border-t border-slate-200 bg-white px-5 pt-3 pb-[max(0.875rem,env(safe-area-inset-bottom,0px))] sm:px-6 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="flex-1 sm:flex-none rounded-xl border border-slate-300 px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 min-h-[44px]"
              >
                Cancel
              </button>
              <button
                type="submit"
                form="kincare-med-form"
                disabled={saving || processingPhoto}
                className="flex-1 sm:flex-none rounded-xl bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60 min-h-[44px] whitespace-nowrap"
              >
                {saving ? 'Saving...' : editingMed ? 'Save Changes' : 'Add Medication'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Prompt to Save New Doctor After Adding/Saving Medication */}
      {newDoctorPrompt && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/50 backdrop-blur-xs p-0 sm:p-4">
          <div className="w-full max-w-md rounded-t-3xl sm:rounded-2xl bg-white border border-slate-200 max-h-[88dvh] flex flex-col overflow-hidden">
            <div className="shrink-0 px-5 pt-3 pb-3 sm:px-6 sm:pt-5 sm:pb-4 border-b border-slate-100 space-y-3">
              <div className="w-10 h-1.5 bg-slate-200 rounded-full mx-auto sm:hidden" />

              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-teal-50 border border-teal-200 flex items-center justify-center shrink-0">
                    <Stethoscope className="w-5 h-5 text-teal-700" />
                  </div>
                  <div className="min-w-0">
                    <h2 className="text-lg font-semibold text-slate-900">
                      Add New Doctor to Doctors?
                    </h2>
                    <p className="text-xs text-slate-600 mt-0.5 break-words">
                      <strong className="font-semibold text-slate-900">
                        {newDoctorPrompt.name}
                      </strong>{' '}
                      is not in Mom&apos;s Doctors directory yet. Would you like to save them for
                      future prescriptions and appointments?
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setNewDoctorPrompt(null)}
                  aria-label="Skip adding doctor"
                  className="min-h-[40px] min-w-[40px] shrink-0 flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <form
              id="kincare-new-doctor-form"
              onSubmit={handleSaveNewDoctorFromPrompt}
              className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-5 py-4 sm:px-6 space-y-4"
            >
              {newDoctorError && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
                  {newDoctorError}
                </div>
              )}

              <div className="space-y-3">
                <div className="min-w-0">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Doctor Name *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={FIELD_LIMITS.contactName}
                    value={newDoctorPrompt.name}
                    onChange={(e) =>
                      setNewDoctorPrompt({ ...newDoctorPrompt, name: e.target.value })
                    }
                    className="w-full min-w-0 rounded-xl border border-slate-300 px-3.5 py-2 text-base sm:text-sm text-slate-900 focus:border-teal-600 focus:outline-none min-h-[44px]"
                  />
                </div>
                <div className="min-w-0">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Specialty (Optional)
                  </label>
                  <input
                    type="text"
                    list="kincare-med-doctor-specialties"
                    maxLength={FIELD_LIMITS.contactRole}
                    value={newDoctorPrompt.specialty}
                    onChange={(e) =>
                      setNewDoctorPrompt({ ...newDoctorPrompt, specialty: e.target.value })
                    }
                    placeholder="e.g. Primary Care, Cardiology (defaults to Physician)"
                    className="w-full min-w-0 rounded-xl border border-slate-300 px-3.5 py-2 text-base sm:text-sm text-slate-900 focus:border-teal-600 focus:outline-none min-h-[44px]"
                  />
                  <datalist id="kincare-med-doctor-specialties">
                    {DOCTOR_SPECIALTY_SUGGESTIONS.map((s) => (
                      <option key={s} value={s} />
                    ))}
                  </datalist>
                </div>
                <div className="min-w-0">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Office Phone (Optional)
                  </label>
                  <input
                    type="tel"
                    maxLength={FIELD_LIMITS.phone}
                    value={newDoctorPrompt.phone}
                    onChange={(e) =>
                      setNewDoctorPrompt({ ...newDoctorPrompt, phone: e.target.value })
                    }
                    placeholder="(555) 392-4410"
                    className="w-full min-w-0 rounded-xl border border-slate-300 px-3.5 py-2 text-base sm:text-sm font-mono text-slate-900 focus:border-teal-600 focus:outline-none min-h-[44px]"
                  />
                </div>
                <div className="min-w-0">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Clinic / Address (Optional)
                  </label>
                  <input
                    type="text"
                    maxLength={FIELD_LIMITS.contactAddress}
                    value={newDoctorPrompt.addressOrClinic}
                    onChange={(e) =>
                      setNewDoctorPrompt({
                        ...newDoctorPrompt,
                        addressOrClinic: e.target.value,
                      })
                    }
                    placeholder="e.g. Heart Center, Suite 310"
                    className="w-full min-w-0 rounded-xl border border-slate-300 px-3.5 py-2 text-base sm:text-sm text-slate-900 focus:border-teal-600 focus:outline-none min-h-[44px]"
                  />
                </div>
              </div>
            </form>

            <div className="shrink-0 border-t border-slate-200 bg-white px-5 pt-3 pb-[max(0.875rem,env(safe-area-inset-bottom,0px))] sm:px-6 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setNewDoctorPrompt(null)}
                className="flex-1 sm:flex-none rounded-xl border border-slate-300 px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 min-h-[44px]"
              >
                No, Skip
              </button>
              <button
                type="submit"
                form="kincare-new-doctor-form"
                disabled={savingNewDoctor}
                className="flex-1 sm:flex-none rounded-xl bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60 min-h-[44px] whitespace-nowrap"
              >
                {savingNewDoctor ? 'Saving...' : 'Save Doctor'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Medication Delete Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/50 backdrop-blur-xs p-0 sm:p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-med-title"
            className="w-full max-w-md rounded-t-3xl sm:rounded-2xl bg-white border border-slate-200 p-5 sm:p-6 pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] space-y-4"
          >
            <div className="w-10 h-1.5 bg-slate-200 rounded-full mx-auto sm:hidden" />

            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-rose-50 border border-rose-200 flex items-center justify-center shrink-0">
                  <Trash2 className="w-5 h-5 text-rose-700" />
                </div>
                <div className="min-w-0">
                  <h2 id="delete-med-title" className="text-lg font-semibold text-slate-900">
                    Delete {deleteTarget.name}?
                  </h2>
                  <p className="text-sm text-slate-600 mt-1 break-words">
                    {deleteTarget.dosage ? `${deleteTarget.dosage} · ` : ''}
                    This permanently removes this medication from the care list.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  if (!deletingMed) setDeleteTarget(null);
                }}
                aria-label="Cancel delete"
                className="min-h-[40px] min-w-[40px] shrink-0 flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {deleteError && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 break-words">
                {deleteError}
              </div>
            )}

            <div className="flex items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                disabled={deletingMed}
                className="flex-1 sm:flex-none rounded-xl border border-slate-300 px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 min-h-[44px]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                disabled={deletingMed}
                className="flex-1 sm:flex-none rounded-xl bg-rose-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-rose-800 disabled:opacity-60 min-h-[44px] whitespace-nowrap"
              >
                {deletingMed ? 'Deleting...' : 'Delete Medication'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Medication Refill Modal */}
      {refillTarget && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/50 backdrop-blur-xs p-0 sm:p-4">
          <div className="w-full max-w-md rounded-t-3xl sm:rounded-2xl bg-white border border-slate-200 p-5 sm:p-6 space-y-5 max-h-[92vh] overflow-y-auto overflow-x-hidden">
            <div className="w-10 h-1.5 bg-slate-200 rounded-full mx-auto sm:hidden" />

            <div className="flex items-start justify-between gap-4">
              <div className="flex items-start gap-3 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-teal-50 border border-teal-200 flex items-center justify-center shrink-0">
                  <PackagePlus className="w-5 h-5 text-teal-700" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-lg font-semibold text-slate-900">Confirm Refill</h2>
                  <p className="text-xs text-slate-600 mt-0.5 break-words">
                    <strong className="font-semibold text-slate-900">{refillTarget.name}</strong>{' '}
                    <span className="font-mono">{refillTarget.dosage}</span>
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={savingRefill}
                onClick={() => setRefillTarget(null)}
                aria-label="Close refill confirmation"
                className="min-h-[40px] min-w-[40px] shrink-0 flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 disabled:opacity-50"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {refillError && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
                {refillError}
              </div>
            )}

            <form onSubmit={handleConfirmRefill} className="space-y-4">
              <div className="space-y-2">
                <label className="block text-xs font-medium text-slate-700">
                  How many pills did you add?
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {[30, 60, 90].map((preset) => {
                    const selected = Number(refillAmount) === preset;
                    return (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => {
                          setRefillAmount(String(preset));
                          setRefillError(null);
                        }}
                        className={`rounded-xl px-3 py-2 text-sm font-mono font-semibold border transition-colors min-h-[42px] ${
                          selected
                            ? 'bg-teal-700 text-white border-teal-700'
                            : 'bg-white text-slate-800 border-slate-300 hover:bg-slate-50'
                        }`}
                      >
                        +{preset}
                      </button>
                    );
                  })}
                </div>
                <input
                  type="number"
                  min={1}
                  max={FIELD_LIMITS.maxPillCount}
                  required
                  value={refillAmount}
                  onChange={(e) => {
                    setRefillAmount(e.target.value);
                    setRefillError(null);
                  }}
                  aria-label="Custom refill pill quantity"
                  className="w-full min-w-0 rounded-xl border border-slate-300 px-3.5 py-2 text-sm font-mono text-slate-900 focus:border-teal-600 focus:outline-none min-h-[44px]"
                />
              </div>

              {(() => {
                const parsed = Math.max(0, Math.round(Number(refillAmount) || 0));
                const nextCount = Math.min(FIELD_LIMITS.maxPillCount, refillTarget.pillCount + parsed);
                return (
                  <div className="rounded-xl bg-slate-50 border border-slate-200 px-4 py-3 flex items-center justify-between gap-3 text-sm">
                    <span className="text-slate-600">Updated pill count</span>
                    <span className="font-mono tabular-nums font-semibold text-slate-900">
                      {refillTarget.pillCount} → <span className="text-teal-800">{nextCount}</span>{' '}
                      pills
                    </span>
                  </div>
                );
              })()}

              <div className="flex flex-wrap justify-end gap-3 pt-1">
                <button
                  type="button"
                  disabled={savingRefill}
                  onClick={() => setRefillTarget(null)}
                  className="rounded-xl border border-slate-300 px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 min-h-[44px]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingRefill}
                  className="rounded-xl bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60 min-h-[44px]"
                >
                  {savingRefill
                    ? 'Saving...'
                    : `Confirm Refill (+${Math.max(0, Math.round(Number(refillAmount) || 0))})`}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
