/**
 * Security Rules Specification Verification Matrix (Phase 0 TDD)
 * Documents the 12 adversarial payloads ("Dirty Dozen") enforced by firestore.rules.
 */
export interface AdversarialTestCase {
  id: number;
  name: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  path: string;
  auth: { uid: string; email?: string; email_verified?: boolean } | null;
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_CASES: AdversarialTestCase[] = [
  {
    id: 1,
    name: 'Unauthenticated read on medications',
    operation: 'list',
    path: 'careCircles/circle1/medications',
    auth: null,
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Non-member snooping another family circle',
    operation: 'get',
    path: 'careCircles/circle1/medications/med1',
    auth: { uid: 'outsider_uid', email: 'outsider@example.com', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'Unverified email creating a Care Circle',
    operation: 'create',
    path: 'careCircles/circle2',
    auth: { uid: 'u1', email: 'u1@example.com', email_verified: false },
    payload: { name: "Mom's Care", patientName: 'Mom', ownerId: 'u1' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'Shadow field injection on Medication create',
    operation: 'create',
    path: 'careCircles/circle1/medications/med2',
    auth: { uid: 'caregiver_uid', email: 'caregiver@example.com', email_verified: true },
    payload: {
      name: 'Lisinopril',
      dosage: '10 mg',
      frequency: 'Daily',
      scheduleTimes: ['Morning'],
      pillCount: 30,
      refillThreshold: 7,
      status: 'active',
      createdBy: 'caregiver_uid',
      ghostField: 'exploit',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'Viewer self-escalating role to admin',
    operation: 'update',
    path: 'careCircles/circle1/members/viewer_uid',
    auth: { uid: 'viewer_uid', email: 'viewer@example.com', email_verified: true },
    payload: { role: 'admin' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'Attacker joining circle without invite',
    operation: 'create',
    path: 'careCircles/circle1/members/attacker_uid',
    auth: { uid: 'attacker_uid', email: 'attacker@example.com', email_verified: true },
    payload: { uid: 'attacker_uid', displayName: 'Attacker', role: 'caregiver', addedBy: 'attacker_uid' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'Accepting invite addressed to a different email',
    operation: 'update',
    path: 'invites/inv1',
    auth: { uid: 'wrong_uid', email: 'wrong@example.com', email_verified: true },
    payload: { status: 'accepted', acceptedBy: 'wrong_uid' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'Viewer attempting to modify medical history',
    operation: 'create',
    path: 'careCircles/circle1/medicalEvents/ev1',
    auth: { uid: 'viewer_uid', email: 'viewer@example.com', email_verified: true },
    payload: { category: 'allergy', title: 'Penicillin', severityOrStatus: 'Severe', createdBy: 'viewer_uid' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'ID poisoning exceeding 128 chars or invalid characters',
    operation: 'create',
    path: `careCircles/circle1/medications/${'x'.repeat(200)}`,
    auth: { uid: 'admin_uid', email: 'admin@example.com', email_verified: true },
    payload: { name: 'Test' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'Member reading another member private PII doc',
    operation: 'get',
    path: 'users/admin_uid/private/info',
    auth: { uid: 'caregiver_uid', email: 'caregiver@example.com', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'VitalReading author spoofing',
    operation: 'create',
    path: 'careCircles/circle1/vitals/v1',
    auth: { uid: 'caregiver_uid', email: 'caregiver@example.com', email_verified: true },
    payload: {
      type: 'blood_pressure',
      value: '120/80',
      unit: 'mmHg',
      recordedDate: '2026-12-16T09:30',
      recordedByUid: 'admin_uid',
      recordedByName: 'Admin',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'Blanket list query on invites collection',
    operation: 'list',
    path: 'invites',
    auth: { uid: 'outsider_uid', email: 'outsider@example.com', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
];
