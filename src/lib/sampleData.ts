import {
  collection,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import { FIELD_LIMITS, trimTo } from '../types/care';

// Prevent overlapping sample-data writes for the same circle (e.g. double-taps or auth race)
const inFlightSeedCircles = new Set<string>();

function tomorrowAtTenIso(): string {
  const dt = new Date(Date.now() + 24 * 60 * 60 * 1000);
  dt.setHours(10, 0, 0, 0);
  const offset = dt.getTimezoneOffset();
  return new Date(dt.getTime() - offset * 60_000).toISOString().slice(0, 16);
}

function todayAtNineIso(): string {
  const dt = new Date();
  dt.setHours(9, 0, 0, 0);
  const offset = dt.getTimezoneOffset();
  return new Date(dt.getTime() - offset * 60_000).toISOString().slice(0, 16);
}

export async function seedSampleCircleData(
  circleId: string,
  uid: string,
  displayName: string
): Promise<boolean> {
  if (inFlightSeedCircles.has(circleId)) {
    return false;
  }

  inFlightSeedCircles.add(circleId);
  try {
    // Check if the circle already has medications, events, vitals, or appointments
    // so retries or simultaneous triggers never insert a second copy.
    const [existingMeds, existingEvents, existingVitals, existingAppts] = await Promise.all([
      getDocs(query(collection(db, 'careCircles', circleId, 'medications'), limit(1))),
      getDocs(query(collection(db, 'careCircles', circleId, 'medicalEvents'), limit(1))),
      getDocs(query(collection(db, 'careCircles', circleId, 'vitals'), limit(1))),
      getDocs(query(collection(db, 'careCircles', circleId, 'appointments'), limit(1))),
    ]);

    if (
      !existingMeds.empty ||
      !existingEvents.empty ||
      !existingVitals.empty ||
      !existingAppts.empty
    ) {
      return false;
    }

    const cleanName = trimTo(displayName || 'Family Caregiver', FIELD_LIMITS.displayName);
    const batch = writeBatch(db);

    // 3 Medications (deterministic IDs prevent duplicates even on network retries)
    const med1 = doc(db, 'careCircles', circleId, 'medications', 'sample-med-lisinopril');
    batch.set(med1, {
      name: 'Lisinopril',
      dosage: '10 mg tablet',
      frequency: 'Take 1 tablet by mouth once daily in the morning',
      scheduleTimes: ['Morning'],
      prescriber: 'Dr. Eleanor Vance',
      purpose: 'Blood pressure control',
      pillCount: 24,
      refillThreshold: 7,
      pharmacy: 'Oakwood Pharmacy',
      rxNumber: '678910-1',
      instructions: 'Monitor for dizziness when standing up quickly.',
      status: 'active',
      createdBy: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const med2 = doc(db, 'careCircles', circleId, 'medications', 'sample-med-metformin');
    batch.set(med2, {
      name: 'Metformin',
      dosage: '500 mg tablet',
      frequency: 'Take 1 tablet twice daily with breakfast and dinner',
      scheduleTimes: ['Morning', 'Evening'],
      prescriber: 'Dr. Eleanor Vance',
      purpose: 'Blood sugar management (Type 2 Diabetes)',
      pillCount: 5,
      refillThreshold: 10,
      pharmacy: 'Oakwood Pharmacy',
      rxNumber: '678942-3',
      instructions: 'Always take with a meal to prevent stomach upset.',
      status: 'active',
      createdBy: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const med3 = doc(db, 'careCircles', circleId, 'medications', 'sample-med-atorvastatin');
    batch.set(med3, {
      name: 'Atorvastatin',
      dosage: '20 mg tablet',
      frequency: 'Take 1 tablet by mouth once daily at bedtime',
      scheduleTimes: ['Bedtime'],
      prescriber: 'Dr. Maya Patel',
      purpose: 'Cholesterol & heart protection',
      pillCount: 28,
      refillThreshold: 7,
      pharmacy: 'Oakwood Pharmacy',
      rxNumber: '679015-2',
      instructions: 'Avoid large amounts of grapefruit juice.',
      status: 'active',
      createdBy: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    // 3 Medical History Events (Allergy, Surgery, Condition)
    const ev1 = doc(db, 'careCircles', circleId, 'medicalEvents', 'sample-event-penicillin');
    batch.set(ev1, {
      category: 'allergy',
      title: 'Penicillin & Amoxicillin',
      severityOrStatus: 'Severe',
      eventDate: '2014',
      providerOrFacility: 'St. Jude Medical Center',
      reactionOrDetails:
        'Severe hives and throat tightness within 20 minutes. Avoid all beta-lactam antibiotics.',
      createdBy: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const ev2 = doc(db, 'careCircles', circleId, 'medicalEvents', 'sample-event-knee');
    batch.set(ev2, {
      category: 'surgery',
      title: 'Right Knee Replacement',
      severityOrStatus: 'Completed',
      eventDate: '2021-06-14',
      providerOrFacility: 'Dr. Marcus Lin · Orthopedic Institute',
      reactionOrDetails: 'Full recovery after 10 weeks of physical therapy.',
      createdBy: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const ev3 = doc(db, 'careCircles', circleId, 'medicalEvents', 'sample-event-hypertension');
    batch.set(ev3, {
      category: 'condition',
      title: 'Hypertension & Type 2 Diabetes',
      severityOrStatus: 'Managed',
      eventDate: '2018-03-10',
      providerOrFacility: 'Dr. Eleanor Vance',
      reactionOrDetails: 'Controlled with Lisinopril, Metformin, and low-sodium diet.',
      createdBy: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    // 2 Vital Readings
    const vit1 = doc(db, 'careCircles', circleId, 'vitals', 'sample-vital-bp');
    batch.set(vit1, {
      type: 'blood_pressure',
      value: '126/78',
      unit: 'mmHg',
      recordedDate: todayAtNineIso(),
      notes: 'Morning seated reading before breakfast',
      recordedByUid: uid,
      recordedByName: cleanName,
      createdAt: serverTimestamp(),
    });

    const vit2 = doc(db, 'careCircles', circleId, 'vitals', 'sample-vital-bg');
    batch.set(vit2, {
      type: 'blood_sugar',
      value: '108',
      unit: 'mg/dL',
      recordedDate: todayAtNineIso(),
      notes: 'Fasting morning check',
      recordedByUid: uid,
      recordedByName: cleanName,
      createdAt: serverTimestamp(),
    });

    // 1 Doctor Care Contact
    const contact1 = doc(db, 'careCircles', circleId, 'careContacts', 'sample-contact-patel');
    batch.set(contact1, {
      name: 'Dr. Maya Patel',
      role: 'Cardiologist',
      phone: '(555) 392-4410',
      addressOrClinic: 'Heart & Vascular Center, Suite 310',
      notes: 'Nurse triage line: press 2',
      isEmergency: false,
      isDoctor: true,
      createdBy: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    // 1 Upcoming Doctor Appointment
    const appt1 = doc(db, 'careCircles', circleId, 'appointments', 'sample-appt-cardiology');
    batch.set(appt1, {
      title: 'Cardiology 6-Month Follow-Up',
      doctorName: 'Dr. Maya Patel',
      specialty: 'Cardiology',
      doctorPhone: '(555) 392-4410',
      location: 'Heart & Vascular Center, Suite 310',
      dateTimeIso: tomorrowAtTenIso(),
      reminderMinutesBefore: 1440,
      notes: 'Ask about Metformin refill authorization and review morning blood pressure log.',
      visitNotes: '',
      status: 'scheduled',
      createdBy: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await batch.commit();
    return true;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `careCircles/${circleId}`);
    return false;
  } finally {
    inFlightSeedCircles.delete(circleId);
  }
}

const CLEARABLE_SUBCOLLECTIONS = [
  'medications',
  'medicalEvents',
  'vitals',
  'careContacts',
  'appointments',
  'careNotes',
] as const;

export async function resetCircleData(
  circleId: string,
  uid: string,
  displayName: string,
  reloadSample: boolean
): Promise<{ deletedCount: number; reloaded: boolean }> {
  let deletedCount = 0;

  try {
    for (const sub of CLEARABLE_SUBCOLLECTIONS) {
      // Loop in bounded batches so even large circles clear safely under the 500-write batch limit
      while (true) {
        const snap = await getDocs(
          query(collection(db, 'careCircles', circleId, sub), limit(300))
        );
        if (snap.empty) break;

        const batch = writeBatch(db);
        const attachmentIds = new Set<string>();

        for (const docSnap of snap.docs) {
          const data = docSnap.data() as Record<string, unknown>;
          if (sub === 'medications' && typeof data.pillPhotoAttachmentId === 'string') {
            attachmentIds.add(data.pillPhotoAttachmentId);
          }
          if (sub === 'careNotes') {
            if (typeof data.photoAttachmentId === 'string') {
              attachmentIds.add(data.photoAttachmentId);
            }
            if (typeof data.audioAttachmentId === 'string') {
              attachmentIds.add(data.audioAttachmentId);
            }
          }
          batch.delete(docSnap.ref);
          deletedCount += 1;
        }

        await batch.commit();

        if (attachmentIds.size > 0) {
          const attBatch = writeBatch(db);
          for (const attId of attachmentIds) {
            if (attId) {
              attBatch.delete(doc(db, 'careCircles', circleId, 'noteAttachments', attId));
            }
          }
          await attBatch.commit().catch(() => {
            // Best-effort cleanup if an attachment was already removed or unavailable
          });
        }

        if (snap.size < 300) break;
      }
    }

    const reloaded = reloadSample
      ? await seedSampleCircleData(circleId, uid, displayName)
      : false;

    return { deletedCount, reloaded };
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `careCircles/${circleId}`);
    throw err;
  }
}
