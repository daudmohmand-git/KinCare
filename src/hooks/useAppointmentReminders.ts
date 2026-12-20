import { useCallback, useEffect, useState } from 'react';
import type { Appointment } from '../types/care';

const NOTIFIED_STORAGE_KEY = 'kincare_notified_appointments_v1';

export type NotificationSupportState =
  | 'granted'
  | 'default'
  | 'denied'
  | 'unsupported';

function getNotificationPermission(): NotificationSupportState {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  return Notification.permission as NotificationSupportState;
}

async function dispatchDeviceNotification(title: string, body: string, tag: string) {
  if (typeof window === 'undefined' || !('Notification' in window)) return false;
  if (Notification.permission !== 'granted') return false;

  const options: NotificationOptions = {
    body,
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    tag,
  };

  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(title, options);
        return true;
      }
    }
    new Notification(title, options);
    return true;
  } catch {
    try {
      new Notification(title, options);
      return true;
    } catch {
      return false;
    }
  }
}

export function useAppointmentReminders(
  appointments: Appointment[],
  patientName: string,
  options?: { scopeKey?: string | null; enabled?: boolean }
) {
  const scopeKey = options?.scopeKey ?? null;
  const enabled = options?.enabled ?? true;
  const [permission, setPermission] = useState<NotificationSupportState>(
    getNotificationPermission
  );
  const [activeInAppAlert, setActiveInAppAlert] = useState<{
    id: string;
    scopeKey: string | null;
    title: string;
    body: string;
  } | null>(null);

  // Immediately clear any visible alert when switching accounts or care circles
  useEffect(() => {
    setActiveInAppAlert(null);
  }, [scopeKey, enabled]);

  const requestPermission = useCallback(async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      setPermission('unsupported');
      return 'unsupported' as NotificationSupportState;
    }
    const result = await Notification.requestPermission();
    setPermission(result as NotificationSupportState);
    return result as NotificationSupportState;
  }, []);

  const sendTestNotification = useCallback(async () => {
    let current = getNotificationPermission();
    if (current === 'default') {
      current = await requestPermission();
    }
    if (current === 'granted') {
      await dispatchDeviceNotification(
        `KinCare Reminder: ${patientName}`,
        'Appointment reminders are active on this device.',
        'kincare-test-reminder'
      );
      return true;
    }
    return false;
  }, [patientName, requestPermission]);

  useEffect(() => {
    if (!enabled || !scopeKey) return;

    const storageKey = `${NOTIFIED_STORAGE_KEY}:${scopeKey}`;

    const loadScopedNotified = (): Set<string> => {
      try {
        const raw = localStorage.getItem(storageKey);
        if (!raw) return new Set();
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? new Set(parsed) : new Set();
      } catch {
        return new Set();
      }
    };

    const saveScopedNotified = (set: Set<string>): void => {
      try {
        const items = Array.from(set).slice(-100);
        localStorage.setItem(storageKey, JSON.stringify(items));
      } catch {
        // Ignore storage failures
      }
    };

    const checkReminders = async () => {
      const nowMs = Date.now();
      const notified = loadScopedNotified();
      let changed = false;

      for (const appt of appointments) {
        if (appt.status !== 'scheduled') continue;
        const apptMs = new Date(appt.dateTimeIso).getTime();
        if (Number.isNaN(apptMs)) continue;

        const leadMs = Math.max(0, appt.reminderMinutesBefore) * 60 * 1000;
        const triggerMs = apptMs - leadMs;

        // Fire if inside the reminder window and appointment has not passed by more than 2 hours
        if (nowMs >= triggerMs && nowMs <= apptMs + 2 * 60 * 60 * 1000) {
          const key = `${appt.id}:${appt.dateTimeIso}:${appt.reminderMinutesBefore}`;
          if (!notified.has(key)) {
            notified.add(key);
            changed = true;

            const timeLabel = new Date(appt.dateTimeIso).toLocaleString([], {
              month: 'short',
              day: 'numeric',
              hour: 'numeric',
              minute: '2-digit',
            });
            const title = `Upcoming Visit: ${appt.title}`;
            const body = `${patientName} with ${appt.doctorName} · ${timeLabel}${
              appt.location ? ` · ${appt.location}` : ''
            }`;

            setActiveInAppAlert({ id: appt.id, scopeKey, title, body });
            if (getNotificationPermission() === 'granted') {
              await dispatchDeviceNotification(title, body, `appt-${scopeKey}-${appt.id}`);
            }
          }
        }
      }

      if (changed) {
        saveScopedNotified(notified);
      }
    };

    checkReminders();
    const interval = window.setInterval(checkReminders, 30_000);
    return () => window.clearInterval(interval);
  }, [appointments, patientName, scopeKey, enabled]);

  const dismissInAppAlert = useCallback(() => {
    setActiveInAppAlert(null);
  }, []);

  const visibleAlert =
    enabled && activeInAppAlert && activeInAppAlert.scopeKey === scopeKey
      ? activeInAppAlert
      : null;

  return {
    permission,
    requestPermission,
    sendTestNotification,
    activeInAppAlert: visibleAlert,
    dismissInAppAlert,
  };
}

