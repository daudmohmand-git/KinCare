import type { Appointment } from '../types/care';

function toIcsUtc(date: Date): string {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
}

export function downloadAppointmentIcs(appointment: Appointment, patientName: string): void {
  const start = new Date(appointment.dateTimeIso);
  if (Number.isNaN(start.getTime())) return;

  const end = new Date(start.getTime() + 60 * 60 * 1000);
  const now = new Date();
  const reminderMinutes = Math.max(0, Math.round(appointment.reminderMinutesBefore || 60));

  const descriptionParts = [
    `Patient: ${patientName}`,
    `Doctor: ${appointment.doctorName}`,
    appointment.specialty ? `Specialty: ${appointment.specialty}` : '',
    appointment.doctorPhone ? `Phone: ${appointment.doctorPhone}` : '',
    appointment.notes ? `Notes: ${appointment.notes}` : '',
  ].filter(Boolean);

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//KinCare//Family Care Hub//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${appointment.id}@kincare.app`,
    `DTSTAMP:${toIcsUtc(now)}`,
    `DTSTART:${toIcsUtc(start)}`,
    `DTEND:${toIcsUtc(end)}`,
    `SUMMARY:${escapeIcsText(`${patientName}: ${appointment.title} (${appointment.doctorName})`)}`,
    `DESCRIPTION:${escapeIcsText(descriptionParts.join('\n'))}`,
    appointment.location ? `LOCATION:${escapeIcsText(appointment.location)}` : '',
    'BEGIN:VALARM',
    `TRIGGER:-PT${reminderMinutes}M`,
    'ACTION:DISPLAY',
    `DESCRIPTION:${escapeIcsText(`Reminder: ${patientName} has ${appointment.title} with ${appointment.doctorName}`)}`,
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ].filter(Boolean);

  const blob = new Blob([lines.join('\r\n')], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `${appointment.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.ics`;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}
