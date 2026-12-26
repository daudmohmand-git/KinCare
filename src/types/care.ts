import type { Timestamp } from 'firebase/firestore';

export type MemberRole = 'admin' | 'caregiver' | 'viewer';

export type ScheduleSlot = 'Morning' | 'Midday' | 'Evening' | 'Bedtime';

export type MedicationStatus = 'active' | 'paused' | 'completed';

export type MedicalEventCategory = 'allergy' | 'surgery' | 'condition';

export type MedicalEventSeverity =
  | 'Severe'
  | 'Moderate'
  | 'Mild'
  | 'Active'
  | 'Managed'
  | 'Resolved'
  | 'Completed';

export type VitalType =
  | 'blood_pressure'
  | 'blood_sugar'
  | 'heart_rate'
  | 'weight'
  | 'spo2'
  | 'temperature';

export type AppointmentStatus = 'scheduled' | 'completed' | 'cancelled';

export type NoteCategory = 'general' | 'handoff' | 'symptom' | 'doctor_question';

export interface UserMembership {
  circleId: string;
  circleName: string;
  patientName: string;
  role: MemberRole;
  joinedAt?: Timestamp;
}

export interface CareCircle {
  id: string;
  name: string;
  patientName: string;
  dateOfBirth?: string;
  bloodType?: string;
  primaryPhysician?: string;
  primaryPhysicianPhone?: string;
  preferredPharmacy?: string;
  pharmacyPhone?: string;
  emergencyContactName?: string;
  emergencyContactPhone?: string;
  insuranceSummary?: string;
  ownerId: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface CircleMember {
  uid: string;
  displayName: string;
  role: MemberRole;
  addedBy: string;
  inviteId?: string;
  joinedAt?: Timestamp;
}

export interface CircleInvite {
  id: string;
  circleId: string;
  circleName: string;
  patientName: string;
  invitedEmail?: string;
  invitedPhone?: string;
  role: 'caregiver' | 'viewer';
  status: 'pending' | 'accepted' | 'revoked';
  createdBy: string;
  acceptedBy?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface Medication {
  id: string;
  name: string;
  dosage: string;
  frequency: string;
  scheduleTimes: ScheduleSlot[];
  prescriber?: string;
  purpose?: string;
  pillCount: number;
  refillThreshold: number;
  pharmacy?: string;
  rxNumber?: string;
  instructions?: string;
  pillAppearance?: string;
  pillPhotoAttachmentId?: string;
  status: MedicationStatus;
  startDate?: string;
  endDate?: string;
  createdBy: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface MedicalEvent {
  id: string;
  category: MedicalEventCategory;
  title: string;
  severityOrStatus: MedicalEventSeverity;
  eventDate?: string;
  providerOrFacility?: string;
  reactionOrDetails?: string;
  createdBy: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface VitalReading {
  id: string;
  type: VitalType;
  value: string;
  unit: string;
  recordedDate: string;
  notes?: string;
  recordedByUid: string;
  recordedByName: string;
  createdAt?: Timestamp;
}

export interface CareContact {
  id: string;
  name: string;
  role: string;
  phone?: string;
  addressOrClinic?: string;
  notes?: string;
  isEmergency: boolean;
  isDoctor?: boolean;
  createdBy: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface Appointment {
  id: string;
  title: string;
  doctorName: string;
  specialty?: string;
  doctorPhone?: string;
  location?: string;
  dateTimeIso: string;
  reminderMinutesBefore: number;
  notes?: string;
  visitNotes?: string;
  status: AppointmentStatus;
  createdBy: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface CareNote {
  id: string;
  title?: string;
  body: string;
  category: NoteCategory;
  pinned: boolean;
  photoAttachmentId?: string;
  audioAttachmentId?: string;
  audioDurationSec?: number;
  authorUid: string;
  authorName: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface PrivateCareNote {
  id: string;
  circleId: string;
  title?: string;
  body: string;
  category: NoteCategory;
  pinned: boolean;
  photoAttachmentId?: string;
  audioAttachmentId?: string;
  audioDurationSec?: number;
  authorUid: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface NoteAttachment {
  id: string;
  circleId: string;
  kind: 'photo' | 'audio';
  mimeType: string;
  dataUrl: string;
  durationSec?: number;
  authorUid: string;
  createdAt?: Timestamp;
}

export interface ScannedBottleResult {
  patientName?: string;
  name: string;
  dosage: string;
  frequency: string;
  scheduleTimes: ScheduleSlot[];
  prescriber: string;
  pillCount: number;
  purpose: string;
  pharmacy: string;
  rxNumber: string;
  instructions: string;
  pillAppearance?: string;
  confidenceNote: string;
}

export interface ScannedAppointmentCardResult {
  title: string;
  doctorName: string;
  specialty: string;
  doctorPhone: string;
  location: string;
  dateTimeIso: string;
  notes: string;
  confidenceNote: string;
}

// Validation limits synced verbatim with firebase-blueprint.json & firestore.rules
export const FIELD_LIMITS = {
  circleName: 100,
  patientName: 100,
  dateOfBirth: 32,
  bloodType: 16,
  physician: 140,
  phone: 40,
  pharmacy: 120,
  insuranceSummary: 200,
  medName: 120,
  dosage: 80,
  frequency: 120,
  prescriber: 120,
  purpose: 200,
  rxNumber: 60,
  instructions: 600,
  pillAppearance: 160,
  medDate: 32,
  maxPillCount: 5000,
  maxRefillThreshold: 500,
  eventTitle: 140,
  eventDate: 32,
  providerOrFacility: 140,
  reactionOrDetails: 600,
  vitalValue: 40,
  vitalUnit: 20,
  vitalNotes: 300,
  contactName: 120,
  contactRole: 80,
  contactAddress: 200,
  contactNotes: 300,
  apptTitle: 140,
  doctorName: 120,
  specialty: 100,
  location: 200,
  apptNotes: 600,
  visitNotes: 1500,
  noteTitle: 140,
  noteBody: 2000,
  noteDataUrlMax: 400000,
  email: 200,
  phoneNumber: 32,
  displayName: 120,
} as const;

export const VITAL_META: Record<
  VitalType,
  { label: string; defaultUnit: string; placeholder: string }
> = {
  blood_pressure: { label: 'Blood Pressure', defaultUnit: 'mmHg', placeholder: '124/78' },
  blood_sugar: { label: 'Blood Sugar', defaultUnit: 'mg/dL', placeholder: '106' },
  heart_rate: { label: 'Heart Rate', defaultUnit: 'bpm', placeholder: '72' },
  spo2: { label: 'Oxygen (SpO2)', defaultUnit: '%', placeholder: '98' },
  weight: { label: 'Weight', defaultUnit: 'lbs', placeholder: '142' },
  temperature: { label: 'Temperature', defaultUnit: '°F', placeholder: '98.4' },
};

export function trimTo(value: string, max: number): string {
  return value.trim().slice(0, max);
}

const DOCTOR_ROLE_PATTERN =
  /\b(doctor|dr\.?|physician|pcp|primary care|cardiolog|neurolog|oncolog|dermatolog|ophthalmolog|optometr|orthoped|endocrinolog|pulmonolog|gastroenterolog|urolog|nephrolog|rheumatolog|psychiatr|geriatr|podiatr|dentist|surgeon|specialist|ent|obgyn|gynecolog|internist|clinic)\w*/i;

export function isDoctorContact(contact: CareContact): boolean {
  if (typeof contact.isDoctor === 'boolean') {
    return contact.isDoctor;
  }
  return /^\s*dr\.?\s/i.test(contact.name) || DOCTOR_ROLE_PATTERN.test(contact.role);
}

/**
 * Normalize a US or international phone number to E.164 format (e.g. +17145555555).
 * Defaults bare 10-digit numbers and 11-digit numbers starting with 1 to +1.
 * Returns null if the input does not contain a valid phone number.
 */
export function normalizePhoneToE164(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const digits = trimmed.replace(/\D/g, '');
  if (trimmed.startsWith('+')) {
    if (digits.length >= 7 && digits.length <= 15) {
      return `+${digits}`;
    }
    return null;
  }
  if (digits.length === 10) {
    return `+1${digits}`;
  }
  if (digits.length === 11 && digits.startsWith('1')) {
    return `+${digits}`;
  }
  return null;
}

/**
 * Format an E.164 phone number for readable display (e.g. +17145555555 -> (714) 555-5555).
 */
export function formatPhoneDisplay(e164?: string): string {
  if (!e164) return '';
  const digits = e164.replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('1')) {
    const area = digits.slice(1, 4);
    const mid = digits.slice(4, 7);
    const last = digits.slice(7);
    return `(${area}) ${mid}-${last}`;
  }
  if (digits.length === 10) {
    return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
  }
  return e164;
}
