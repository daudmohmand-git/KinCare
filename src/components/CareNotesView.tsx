import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  Edit3,
  FileText,
  Globe,
  ImagePlus,
  Lock,
  Mic,
  NotebookPen,
  Pin,
  Plus,
  Search,
  Share2,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import {
  collection,
  deleteField,
  doc,
  serverTimestamp,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { getAuthHeaders } from '../lib/allowlist';
import {
  blobToDataUrl,
  captureVideoFrameToDataUrl,
  compressImageFileToDataUrl,
  formatDurationSec,
  pickSupportedAudioMimeType,
} from '../lib/noteMedia';
import { fetchNoteAttachment, NoteAttachmentViewer } from './NoteAttachmentViewer';
import {
  FIELD_LIMITS,
  trimTo,
  type CareNote,
  type NoteCategory,
  type PrivateCareNote,
} from '../types/care';

interface CareNotesViewProps {
  circleId: string;
  currentUid: string;
  currentDisplayName: string;
  canEditShared: boolean;
  isAdmin: boolean;
  sharedNotes: CareNote[];
  privateNotes: PrivateCareNote[];
  embedded?: boolean;
  openNewRequest?: { scope: 'shared' | 'private'; nonce: number } | null;
}

interface PendingMediaDraft {
  dataUrl: string;
  mimeType: string;
  durationSec?: number;
}

const CATEGORY_LABELS: Record<NoteCategory, string> = {
  general: 'General Note',
  handoff: 'Care Handoff',
  symptom: 'Observation / Symptom',
  doctor_question: 'Question for Doctor',
};

function formatNoteDate(note: { updatedAt?: { toDate?: () => Date }; createdAt?: { toDate?: () => Date } }): string {
  const ts = note.updatedAt || note.createdAt;
  if (!ts || typeof ts.toDate !== 'function') return 'Just now';
  return ts.toDate().toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

const MAX_AUDIO_SECONDS = 60;

export const CareNotesView: React.FC<CareNotesViewProps> = ({
  circleId,
  currentUid,
  currentDisplayName,
  canEditShared,
  isAdmin,
  sharedNotes,
  privateNotes,
  embedded = false,
  openNewRequest = null,
}) => {
  const [scope, setScope] = useState<'shared' | 'private'>('shared');
  const [categoryFilter, setCategoryFilter] = useState<'all' | NoteCategory>('all');
  const [search, setSearch] = useState('');

  const [modalOpen, setModalOpen] = useState(false);
  const [editingNoteScope, setEditingNoteScope] = useState<'shared' | 'private'>('shared');
  const [editingSharedNote, setEditingSharedNote] = useState<CareNote | null>(null);
  const [editingPrivateNote, setEditingPrivateNote] = useState<PrivateCareNote | null>(null);

  const [noteVisibility, setNoteVisibility] = useState<'shared' | 'private'>('shared');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [category, setCategory] = useState<NoteCategory>('general');
  const [pinned, setPinned] = useState(false);

  // Media attachment state for modal
  const [existingPhotoId, setExistingPhotoId] = useState<string | undefined>(undefined);
  const [existingAudioId, setExistingAudioId] = useState<string | undefined>(undefined);
  const [existingAudioDurationSec, setExistingAudioDurationSec] = useState<number | undefined>(undefined);
  const [pendingPhoto, setPendingPhoto] = useState<PendingMediaDraft | null>(null);
  const [pendingAudio, setPendingAudio] = useState<PendingMediaDraft | null>(null);
  const [existingPhotoPreview, setExistingPhotoPreview] = useState<string | null>(null);
  const [existingAudioPreview, setExistingAudioPreview] = useState<PendingMediaDraft | null>(null);

  // Camera viewfinder & voice recording state
  const [cameraOpen, setCameraOpen] = useState(false);
  const [recordingAudio, setRecordingAudio] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [transcribing, setTranscribing] = useState(false);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const cameraVideoRef = useRef<HTMLVideoElement | null>(null);
  const cameraStreamRef = useRef<MediaStream | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const recordingTimerRef = useRef<number | null>(null);
  const recordingStartedAtRef = useRef<number>(0);

  const stopCameraStream = useCallback(() => {
    if (cameraStreamRef.current) {
      cameraStreamRef.current.getTracks().forEach((t) => t.stop());
      cameraStreamRef.current = null;
    }
    setCameraOpen(false);
  }, []);

  const stopAudioStream = useCallback(() => {
    if (recordingTimerRef.current !== null) {
      window.clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        // Ignore stop errors on teardown
      }
    }
    if (audioStreamRef.current) {
      audioStreamRef.current.getTracks().forEach((t) => t.stop());
      audioStreamRef.current = null;
    }
    setRecordingAudio(false);
  }, []);

  useEffect(() => {
    return () => {
      stopCameraStream();
      stopAudioStream();
    };
  }, [stopCameraStream, stopAudioStream]);

  useEffect(() => {
    if (cameraOpen && cameraVideoRef.current && cameraStreamRef.current) {
      cameraVideoRef.current.srcObject = cameraStreamRef.current;
    }
  }, [cameraOpen]);

  const resetMediaDrafts = useCallback(() => {
    stopCameraStream();
    stopAudioStream();
    setExistingPhotoId(undefined);
    setExistingAudioId(undefined);
    setExistingAudioDurationSec(undefined);
    setPendingPhoto(null);
    setPendingAudio(null);
    setExistingPhotoPreview(null);
    setExistingAudioPreview(null);
    setRecordingSeconds(0);
    setTranscribing(false);
  }, [stopCameraStream, stopAudioStream]);

  const sortedShared = useMemo(() => {
    return [...sharedNotes].sort((a, b) => {
      if (a.pinned !== b.pinned) return Number(b.pinned) - Number(a.pinned);
      const bMs = b.updatedAt?.toMillis?.() || b.createdAt?.toMillis?.() || 0;
      const aMs = a.updatedAt?.toMillis?.() || a.createdAt?.toMillis?.() || 0;
      return bMs - aMs;
    });
  }, [sharedNotes]);

  const sortedPrivate = useMemo(() => {
    return [...privateNotes].sort((a, b) => {
      if (a.pinned !== b.pinned) return Number(b.pinned) - Number(a.pinned);
      const bMs = b.updatedAt?.toMillis?.() || b.createdAt?.toMillis?.() || 0;
      const aMs = a.updatedAt?.toMillis?.() || a.createdAt?.toMillis?.() || 0;
      return bMs - aMs;
    });
  }, [privateNotes]);

  const filteredShared = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sortedShared.filter((n) => {
      if (categoryFilter !== 'all' && n.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        (n.title || '').toLowerCase().includes(q) ||
        n.body.toLowerCase().includes(q) ||
        n.authorName.toLowerCase().includes(q)
      );
    });
  }, [sortedShared, categoryFilter, search]);

  const filteredPrivate = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sortedPrivate.filter((n) => {
      if (categoryFilter !== 'all' && n.category !== categoryFilter) return false;
      if (!q) return true;
      return (n.title || '').toLowerCase().includes(q) || n.body.toLowerCase().includes(q);
    });
  }, [sortedPrivate, categoryFilter, search]);

  const openNewModal = (defaultScope: 'shared' | 'private') => {
    const allowedScope =
      defaultScope === 'shared' && !canEditShared ? 'private' : defaultScope;
    resetMediaDrafts();
    setEditingSharedNote(null);
    setEditingPrivateNote(null);
    setEditingNoteScope(allowedScope);
    setNoteVisibility(allowedScope);
    setTitle('');
    setBody('');
    setCategory('general');
    setPinned(false);
    setError(null);
    setModalOpen(true);
  };

  useEffect(() => {
    if (!openNewRequest) return;
    const allowedScope =
      openNewRequest.scope === 'shared' && !canEditShared ? 'private' : openNewRequest.scope;
    resetMediaDrafts();
    setEditingSharedNote(null);
    setEditingPrivateNote(null);
    setEditingNoteScope(allowedScope);
    setNoteVisibility(allowedScope);
    setTitle('');
    setBody('');
    setCategory('general');
    setPinned(false);
    setError(null);
    setModalOpen(true);
  }, [openNewRequest, canEditShared, resetMediaDrafts]);

  const loadExistingMediaPreviews = (
    noteScope: 'shared' | 'private',
    photoId?: string,
    audioId?: string
  ) => {
    if (photoId) {
      fetchNoteAttachment(noteScope, circleId, currentUid, photoId)
        .then((att) => setExistingPhotoPreview(att?.dataUrl || null))
        .catch(() => setExistingPhotoPreview(null));
    }
    if (audioId) {
      fetchNoteAttachment(noteScope, circleId, currentUid, audioId)
        .then((att) =>
          setExistingAudioPreview(
            att
              ? {
                  dataUrl: att.dataUrl,
                  mimeType: att.mimeType,
                  durationSec: att.durationSec,
                }
              : null
          )
        )
        .catch(() => setExistingAudioPreview(null));
    }
  };

  const openEditShared = (note: CareNote) => {
    resetMediaDrafts();
    setEditingSharedNote(note);
    setEditingPrivateNote(null);
    setEditingNoteScope('shared');
    setNoteVisibility('shared');
    setTitle(note.title || '');
    setBody(note.body);
    setCategory(note.category);
    setPinned(note.pinned);
    setExistingPhotoId(note.photoAttachmentId);
    setExistingAudioId(note.audioAttachmentId);
    setExistingAudioDurationSec(note.audioDurationSec);
    setError(null);
    setModalOpen(true);
    loadExistingMediaPreviews('shared', note.photoAttachmentId, note.audioAttachmentId);
  };

  const openEditPrivate = (note: PrivateCareNote) => {
    resetMediaDrafts();
    setEditingPrivateNote(note);
    setEditingSharedNote(null);
    setEditingNoteScope('private');
    setNoteVisibility('private');
    setTitle(note.title || '');
    setBody(note.body);
    setCategory(note.category);
    setPinned(note.pinned);
    setExistingPhotoId(note.photoAttachmentId);
    setExistingAudioId(note.audioAttachmentId);
    setExistingAudioDurationSec(note.audioDurationSec);
    setError(null);
    setModalOpen(true);
    loadExistingMediaPreviews('private', note.photoAttachmentId, note.audioAttachmentId);
  };

  const closeModal = () => {
    resetMediaDrafts();
    setModalOpen(false);
  };

  const handleOpenCamera = async () => {
    setError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      cameraInputRef.current?.click();
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false,
      });
      cameraStreamRef.current = stream;
      setCameraOpen(true);
    } catch {
      // Fallback to native file/camera input if camera permission or hardware stream is blocked
      cameraInputRef.current?.click();
    }
  };

  const handleCaptureCameraFrame = () => {
    if (!cameraVideoRef.current) return;
    try {
      const captured = captureVideoFrameToDataUrl(cameraVideoRef.current);
      setPendingPhoto(captured);
      setExistingPhotoId(undefined);
      setExistingPhotoPreview(null);
      stopCameraStream();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not capture photo.');
    }
  };

  const handlePhotoFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    try {
      const compressed = await compressImageFileToDataUrl(file);
      setPendingPhoto(compressed);
      setExistingPhotoId(undefined);
      setExistingPhotoPreview(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not attach selected photo.');
    }
  };

  const handleStartVoiceRecording = async () => {
    setError(null);
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setError('Voice recording is not supported in this browser.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      audioStreamRef.current = stream;
      const preferredMime = pickSupportedAudioMimeType();
      const options: MediaRecorderOptions = { audioBitsPerSecond: 16000 };
      if (preferredMime) options.mimeType = preferredMime;

      const recorder = new MediaRecorder(stream, options);
      mediaRecorderRef.current = recorder;
      audioChunksRef.current = [];
      recordingStartedAtRef.current = Date.now();
      setRecordingSeconds(0);
      setRecordingAudio(true);

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          audioChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = async () => {
        if (recordingTimerRef.current !== null) {
          window.clearInterval(recordingTimerRef.current);
          recordingTimerRef.current = null;
        }
        if (audioStreamRef.current) {
          audioStreamRef.current.getTracks().forEach((t) => t.stop());
          audioStreamRef.current = null;
        }
        setRecordingAudio(false);

        const elapsedSec = Math.max(
          1,
          Math.round((Date.now() - recordingStartedAtRef.current) / 1000)
        );
        const rawMime = recorder.mimeType || preferredMime || 'audio/webm';
        const cleanMime = rawMime.split(';')[0].trim() || 'audio/webm';
        const blob = new Blob(audioChunksRef.current, { type: cleanMime });
        if (blob.size === 0) return;

        try {
          const dataUrl = await blobToDataUrl(blob);
          if (dataUrl.length > FIELD_LIMITS.noteDataUrlMax - 10_000) {
            setError('Recording is too long to save. Please keep voice notes under 45 seconds.');
            return;
          }
          setPendingAudio({
            dataUrl,
            mimeType: cleanMime,
            durationSec: elapsedSec,
          });
          setExistingAudioId(undefined);
          setExistingAudioPreview(null);
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Failed to process voice recording.');
        }
      };

      recorder.start(250);
      recordingTimerRef.current = window.setInterval(() => {
        const secs = Math.floor((Date.now() - recordingStartedAtRef.current) / 1000);
        setRecordingSeconds(secs);
        if (secs >= MAX_AUDIO_SECONDS && mediaRecorderRef.current?.state === 'recording') {
          mediaRecorderRef.current.stop();
        }
      }, 250);
    } catch {
      setError('Microphone permission was denied or no microphone was detected.');
    }
  };

  const handleStopVoiceRecording = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
      mediaRecorderRef.current.stop();
    }
  };

  const handleTranscribeAudio = async () => {
    const targetAudio = pendingAudio || existingAudioPreview;
    if (!targetAudio || transcribing) return;

    setTranscribing(true);
    setError(null);
    try {
      const headers = await getAuthHeaders();
      const response = await fetch('/api/transcribe-note', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          audioBase64: targetAudio.dataUrl,
          mimeType: targetAudio.mimeType,
        }),
      });
      const json = await response.json();
      if (!response.ok || !json.transcript) {
        throw new Error(json.error || 'Could not transcribe voice note.');
      }

      setBody((prev) => {
        const trimmed = prev.trim();
        const combined = trimmed ? `${trimmed}\n${json.transcript}` : json.transcript;
        return combined.slice(0, FIELD_LIMITS.noteBody);
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Voice transcription failed.');
    } finally {
      setTranscribing(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanBody = trimTo(body, FIELD_LIMITS.noteBody);
    const cleanTitle = trimTo(title, FIELD_LIMITS.noteTitle);

    const hasPhoto = Boolean(pendingPhoto || existingPhotoId);
    const hasAudio = Boolean(pendingAudio || existingAudioId);

    if (!cleanBody && !hasPhoto && !hasAudio) {
      setError('Write a note, take a photo, or record a voice message before saving.');
      return;
    }

    const isEditing = Boolean(editingSharedNote || editingPrivateNote);
    const targetScope = isEditing ? editingNoteScope : noteVisibility;
    if (targetScope === 'shared' && !canEditShared) {
      setError('Viewers can only create private personal notes.');
      return;
    }

    setSaving(true);
    setError(null);

    try {
      const batch = writeBatch(db);
      const attachmentCollection =
        targetScope === 'shared'
          ? collection(db, 'careCircles', circleId, 'noteAttachments')
          : collection(db, 'users', currentUid, 'privateNoteAttachments');

      let nextPhotoId = existingPhotoId;
      if (pendingPhoto) {
        const photoRef = doc(attachmentCollection);
        batch.set(photoRef, {
          circleId,
          kind: 'photo',
          mimeType: trimTo(pendingPhoto.mimeType, 80),
          dataUrl: pendingPhoto.dataUrl,
          authorUid: currentUid,
          createdAt: serverTimestamp(),
        });
        nextPhotoId = photoRef.id;
      }

      let nextAudioId = existingAudioId;
      let nextAudioDuration = existingAudioDurationSec;
      if (pendingAudio) {
        const audioRef = doc(attachmentCollection);
        batch.set(audioRef, {
          circleId,
          kind: 'audio',
          mimeType: trimTo(pendingAudio.mimeType, 80),
          dataUrl: pendingAudio.dataUrl,
          durationSec: Math.min(300, Math.max(0, Math.round(pendingAudio.durationSec || 0))),
          authorUid: currentUid,
          createdAt: serverTimestamp(),
        });
        nextAudioId = audioRef.id;
        nextAudioDuration = pendingAudio.durationSec;
      }

      if (targetScope === 'shared') {
        if (editingSharedNote) {
          if (
            editingSharedNote.photoAttachmentId &&
            editingSharedNote.photoAttachmentId !== nextPhotoId
          ) {
            batch.delete(
              doc(db, 'careCircles', circleId, 'noteAttachments', editingSharedNote.photoAttachmentId)
            );
          }
          if (
            editingSharedNote.audioAttachmentId &&
            editingSharedNote.audioAttachmentId !== nextAudioId
          ) {
            batch.delete(
              doc(db, 'careCircles', circleId, 'noteAttachments', editingSharedNote.audioAttachmentId)
            );
          }

          const updatePayload: Record<string, unknown> = {
            title: cleanTitle,
            body: cleanBody,
            category,
            pinned,
            photoAttachmentId: nextPhotoId ? nextPhotoId : deleteField(),
            audioAttachmentId: nextAudioId ? nextAudioId : deleteField(),
            audioDurationSec:
              nextAudioId && typeof nextAudioDuration === 'number'
                ? Math.min(300, Math.max(0, Math.round(nextAudioDuration)))
                : deleteField(),
            updatedAt: serverTimestamp(),
          };
          batch.update(
            doc(db, 'careCircles', circleId, 'careNotes', editingSharedNote.id),
            updatePayload
          );
        } else {
          const ref = doc(collection(db, 'careCircles', circleId, 'careNotes'));
          const createPayload: Record<string, unknown> = {
            title: cleanTitle,
            body: cleanBody,
            category,
            pinned,
            authorUid: currentUid,
            authorName: trimTo(currentDisplayName || 'Caregiver', FIELD_LIMITS.displayName),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          };
          if (nextPhotoId) createPayload.photoAttachmentId = nextPhotoId;
          if (nextAudioId) {
            createPayload.audioAttachmentId = nextAudioId;
            if (typeof nextAudioDuration === 'number') {
              createPayload.audioDurationSec = Math.min(
                300,
                Math.max(0, Math.round(nextAudioDuration))
              );
            }
          }
          batch.set(ref, createPayload);
        }
        await batch.commit();
        setScope('shared');
      } else {
        if (editingPrivateNote) {
          if (
            editingPrivateNote.photoAttachmentId &&
            editingPrivateNote.photoAttachmentId !== nextPhotoId
          ) {
            batch.delete(
              doc(
                db,
                'users',
                currentUid,
                'privateNoteAttachments',
                editingPrivateNote.photoAttachmentId
              )
            );
          }
          if (
            editingPrivateNote.audioAttachmentId &&
            editingPrivateNote.audioAttachmentId !== nextAudioId
          ) {
            batch.delete(
              doc(
                db,
                'users',
                currentUid,
                'privateNoteAttachments',
                editingPrivateNote.audioAttachmentId
              )
            );
          }

          const updatePayload: Record<string, unknown> = {
            title: cleanTitle,
            body: cleanBody,
            category,
            pinned,
            photoAttachmentId: nextPhotoId ? nextPhotoId : deleteField(),
            audioAttachmentId: nextAudioId ? nextAudioId : deleteField(),
            audioDurationSec:
              nextAudioId && typeof nextAudioDuration === 'number'
                ? Math.min(300, Math.max(0, Math.round(nextAudioDuration)))
                : deleteField(),
            updatedAt: serverTimestamp(),
          };
          batch.update(
            doc(db, 'users', currentUid, 'privateNotes', editingPrivateNote.id),
            updatePayload
          );
        } else {
          const ref = doc(collection(db, 'users', currentUid, 'privateNotes'));
          const createPayload: Record<string, unknown> = {
            circleId,
            title: cleanTitle,
            body: cleanBody,
            category,
            pinned,
            authorUid: currentUid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          };
          if (nextPhotoId) createPayload.photoAttachmentId = nextPhotoId;
          if (nextAudioId) {
            createPayload.audioAttachmentId = nextAudioId;
            if (typeof nextAudioDuration === 'number') {
              createPayload.audioDurationSec = Math.min(
                300,
                Math.max(0, Math.round(nextAudioDuration))
              );
            }
          }
          batch.set(ref, createPayload);
        }
        await batch.commit();
        setScope('private');
      }
      resetMediaDrafts();
      setModalOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save note.');
      handleFirestoreError(
        err,
        isEditing ? OperationType.UPDATE : OperationType.CREATE,
        targetScope === 'shared'
          ? `careCircles/${circleId}/careNotes`
          : `users/${currentUid}/privateNotes`
      );
    } finally {
      setSaving(false);
    }
  };

  const handleTogglePinShared = async (note: CareNote) => {
    if (!canEditShared) return;
    const path = `careCircles/${circleId}/careNotes/${note.id}`;
    try {
      await updateDoc(doc(db, 'careCircles', circleId, 'careNotes', note.id), {
        pinned: !note.pinned,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  };

  const handleTogglePinPrivate = async (note: PrivateCareNote) => {
    const path = `users/${currentUid}/privateNotes/${note.id}`;
    try {
      await updateDoc(doc(db, 'users', currentUid, 'privateNotes', note.id), {
        pinned: !note.pinned,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  };

  const handleSharePrivateNote = async (note: PrivateCareNote) => {
    if (!canEditShared) return;
    try {
      const batch = writeBatch(db);
      const sharedRef = doc(collection(db, 'careCircles', circleId, 'careNotes'));

      let sharedPhotoId: string | undefined;
      if (note.photoAttachmentId) {
        const photoAtt = await fetchNoteAttachment(
          'private',
          circleId,
          currentUid,
          note.photoAttachmentId
        );
        if (photoAtt) {
          const newPhotoRef = doc(collection(db, 'careCircles', circleId, 'noteAttachments'));
          batch.set(newPhotoRef, {
            circleId,
            kind: 'photo',
            mimeType: photoAtt.mimeType,
            dataUrl: photoAtt.dataUrl,
            authorUid: currentUid,
            createdAt: serverTimestamp(),
          });
          sharedPhotoId = newPhotoRef.id;
        }
        batch.delete(
          doc(db, 'users', currentUid, 'privateNoteAttachments', note.photoAttachmentId)
        );
      }

      let sharedAudioId: string | undefined;
      if (note.audioAttachmentId) {
        const audioAtt = await fetchNoteAttachment(
          'private',
          circleId,
          currentUid,
          note.audioAttachmentId
        );
        if (audioAtt) {
          const newAudioRef = doc(collection(db, 'careCircles', circleId, 'noteAttachments'));
          batch.set(newAudioRef, {
            circleId,
            kind: 'audio',
            mimeType: audioAtt.mimeType,
            dataUrl: audioAtt.dataUrl,
            durationSec: audioAtt.durationSec ?? note.audioDurationSec ?? 0,
            authorUid: currentUid,
            createdAt: serverTimestamp(),
          });
          sharedAudioId = newAudioRef.id;
        }
        batch.delete(
          doc(db, 'users', currentUid, 'privateNoteAttachments', note.audioAttachmentId)
        );
      }

      const payload: Record<string, unknown> = {
        title: trimTo(note.title || '', FIELD_LIMITS.noteTitle),
        body: trimTo(note.body, FIELD_LIMITS.noteBody),
        category: note.category,
        pinned: note.pinned,
        authorUid: currentUid,
        authorName: trimTo(currentDisplayName || 'Caregiver', FIELD_LIMITS.displayName),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (sharedPhotoId) payload.photoAttachmentId = sharedPhotoId;
      if (sharedAudioId) {
        payload.audioAttachmentId = sharedAudioId;
        if (typeof note.audioDurationSec === 'number') {
          payload.audioDurationSec = note.audioDurationSec;
        }
      }

      batch.set(sharedRef, payload);
      batch.delete(doc(db, 'users', currentUid, 'privateNotes', note.id));
      await batch.commit();
      setScope('shared');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `careCircles/${circleId}/careNotes`);
    }
  };

  const handleDeleteShared = async (note: CareNote) => {
    if (!isAdmin && note.authorUid !== currentUid) return;
    const path = `careCircles/${circleId}/careNotes/${note.id}`;
    try {
      const batch = writeBatch(db);
      batch.delete(doc(db, 'careCircles', circleId, 'careNotes', note.id));
      if (note.photoAttachmentId) {
        batch.delete(doc(db, 'careCircles', circleId, 'noteAttachments', note.photoAttachmentId));
      }
      if (note.audioAttachmentId) {
        batch.delete(doc(db, 'careCircles', circleId, 'noteAttachments', note.audioAttachmentId));
      }
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, path);
    }
  };

  const handleDeletePrivate = async (note: PrivateCareNote) => {
    const path = `users/${currentUid}/privateNotes/${note.id}`;
    try {
      const batch = writeBatch(db);
      batch.delete(doc(db, 'users', currentUid, 'privateNotes', note.id));
      if (note.photoAttachmentId) {
        batch.delete(
          doc(db, 'users', currentUid, 'privateNoteAttachments', note.photoAttachmentId)
        );
      }
      if (note.audioAttachmentId) {
        batch.delete(
          doc(db, 'users', currentUid, 'privateNoteAttachments', note.audioAttachmentId)
        );
      }
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, path);
    }
  };

  const isEditing = Boolean(editingSharedNote || editingPrivateNote);
  const activePhotoPreview = pendingPhoto?.dataUrl || existingPhotoPreview;
  const activeAudioPreview = pendingAudio || existingAudioPreview;

  return (
    <div className="space-y-6">
      {!embedded && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">
              Caregiver Notes
            </h1>
            <p className="text-sm text-slate-600 mt-0.5">
              Share updates and handoff notes with everyone in Mom&apos;s Care Circle, or keep
              personal notes private to just you.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => openNewModal('private')}
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-800 hover:bg-slate-50 transition-colors whitespace-nowrap min-h-[44px]"
            >
              <Lock className="w-4 h-4 text-slate-600 shrink-0" />
              New Private Note
            </button>
            {canEditShared && (
              <button
                type="button"
                onClick={() => openNewModal('shared')}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 transition-colors whitespace-nowrap min-h-[44px]"
              >
                <Plus className="w-4 h-4 shrink-0" />
                Add Shared Note
              </button>
            )}
          </div>
        </div>
      )}

      {/* Visibility Switcher */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-xl w-full sm:w-fit max-w-full">
          <button
            type="button"
            onClick={() => setScope('shared')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg whitespace-nowrap min-h-[36px] ${
              scope === 'shared' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            <Globe className="w-3.5 h-3.5 text-teal-700" />
            <span>Shared with Family ({sharedNotes.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setScope('private')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg whitespace-nowrap min-h-[36px] ${
              scope === 'private' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            <Lock className="w-3.5 h-3.5 text-slate-600" />
            <span>My Private Notes ({privateNotes.length})</span>
          </button>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search notes..."
              className="w-full sm:w-56 rounded-xl border border-slate-200 bg-white pl-9 pr-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none min-h-[40px]"
            />
          </div>
          <select
            aria-label="Filter note category"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value as 'all' | NoteCategory)}
            className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 focus:border-teal-600 focus:outline-none min-h-[40px]"
          >
            <option value="all">All Categories</option>
            <option value="general">General Note</option>
            <option value="handoff">Care Handoff</option>
            <option value="symptom">Observation / Symptom</option>
            <option value="doctor_question">Question for Doctor</option>
          </select>
        </div>
      </div>

      {/* Scope Explanation */}
      <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs text-slate-600 flex items-center gap-2">
        {scope === 'shared' ? (
          <>
            <Globe className="w-4 h-4 text-teal-700 shrink-0" />
            <span>
              <strong className="font-semibold text-slate-900">Shared Family Notes</strong> are
              visible to everyone in this Care Circle, including photos and voice memos.
            </span>
          </>
        ) : (
          <>
            <Lock className="w-4 h-4 text-slate-600 shrink-0" />
            <span>
              <strong className="font-semibold text-slate-900">My Private Notes</strong> are stored
              strictly in your personal account—other family members cannot see them unless you
              choose to share one.
            </span>
          </>
        )}
      </div>

      {scope === 'shared' ? (
        filteredShared.length === 0 ? (
          <div className="rounded-2xl bg-white border border-slate-200 p-10 text-center space-y-4">
            <NotebookPen className="w-10 h-10 text-teal-700 mx-auto" />
            <div className="space-y-1">
              <h2 className="text-base font-semibold text-slate-900">
                {sharedNotes.length === 0
                  ? 'No shared family notes yet'
                  : 'No shared notes match this filter'}
              </h2>
              <p className="text-sm text-slate-600 max-w-md mx-auto">
                Post handoff updates, voice memos, or photos of discharge papers so the whole
                family stays aligned.
              </p>
            </div>
            {canEditShared && sharedNotes.length === 0 && (
              <button
                type="button"
                onClick={() => openNewModal('shared')}
                className="inline-flex items-center gap-2 rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 min-h-[44px]"
              >
                <Plus className="w-4 h-4" />
                Write First Shared Note
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {filteredShared.map((note) => {
              const canEditThisNote = isAdmin || (canEditShared && note.authorUid === currentUid);
              return (
                <article
                  key={note.id}
                  className={`rounded-2xl bg-white border p-5 flex flex-col justify-between gap-4 min-w-0 ${
                    note.pinned ? 'border-teal-300' : 'border-slate-200'
                  }`}
                >
                  <div className="space-y-2.5 min-w-0">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs min-w-0">
                        <span className="font-semibold text-teal-800">
                          {CATEGORY_LABELS[note.category]}
                        </span>
                        <span aria-hidden="true" className="text-slate-300">
                          ·
                        </span>
                        <span className="text-slate-600">{note.authorName}</span>
                        <span aria-hidden="true" className="text-slate-300">
                          ·
                        </span>
                        <span className="font-mono text-slate-500">{formatNoteDate(note)}</span>
                        {note.pinned && (
                          <>
                            <span aria-hidden="true" className="text-slate-300">
                              ·
                            </span>
                            <span className="font-semibold text-teal-800">Pinned</span>
                          </>
                        )}
                      </div>

                      {canEditShared && (
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleTogglePinShared(note)}
                            aria-label={note.pinned ? 'Unpin note' : 'Pin note'}
                            className={`min-h-[36px] min-w-[36px] flex items-center justify-center rounded-xl transition-colors ${
                              note.pinned
                                ? 'text-teal-700 bg-teal-50'
                                : 'text-slate-400 hover:bg-slate-100 hover:text-slate-700'
                            }`}
                          >
                            <Pin className="w-4 h-4" />
                          </button>
                          {canEditThisNote && (
                            <>
                              <button
                                type="button"
                                onClick={() => openEditShared(note)}
                                aria-label="Edit shared note"
                                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
                              >
                                <Edit3 className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteShared(note)}
                                aria-label="Delete shared note"
                                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-xl text-slate-400 hover:text-rose-700 hover:bg-rose-50"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </>
                          )}
                        </div>
                      )}
                    </div>

                    {note.title && (
                      <h3 className="text-base font-semibold text-slate-900 break-words">{note.title}</h3>
                    )}

                    {note.body && (
                      <p className="text-sm text-slate-700 leading-relaxed whitespace-pre-line break-words">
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
                    />
                  </div>
                </article>
              );
            })}
          </div>
        )
      ) : filteredPrivate.length === 0 ? (
        <div className="rounded-2xl bg-white border border-slate-200 p-10 text-center space-y-4">
          <Lock className="w-10 h-10 text-slate-500 mx-auto" />
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-slate-900">
              {privateNotes.length === 0
                ? 'No private notes yet'
                : 'No private notes match this filter'}
            </h2>
            <p className="text-sm text-slate-600 max-w-md mx-auto">
              Record private voice reminders, snap photos, or jot down questions that only your
              account can access.
            </p>
          </div>
          {privateNotes.length === 0 && (
            <button
              type="button"
              onClick={() => openNewModal('private')}
              className="inline-flex items-center gap-2 rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 min-h-[44px]"
            >
              <Plus className="w-4 h-4" />
              Write Private Note
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filteredPrivate.map((note) => (
            <article
              key={note.id}
              className={`rounded-2xl bg-white border p-5 flex flex-col justify-between gap-4 min-w-0 ${
                note.pinned ? 'border-teal-300' : 'border-slate-200'
              }`}
            >
              <div className="space-y-2.5 min-w-0">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs min-w-0">
                    <span className="font-semibold text-slate-700">
                      {CATEGORY_LABELS[note.category]}
                    </span>
                    <span aria-hidden="true" className="text-slate-300">
                      ·
                    </span>
                    <span className="text-slate-500">Private to you</span>
                    <span aria-hidden="true" className="text-slate-300">
                      ·
                    </span>
                    <span className="font-mono text-slate-500">{formatNoteDate(note)}</span>
                    {note.pinned && (
                      <>
                        <span aria-hidden="true" className="text-slate-300">
                          ·
                        </span>
                        <span className="font-semibold text-teal-800">Pinned</span>
                      </>
                    )}
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleTogglePinPrivate(note)}
                      aria-label={note.pinned ? 'Unpin private note' : 'Pin private note'}
                      className={`min-h-[36px] min-w-[36px] flex items-center justify-center rounded-xl transition-colors ${
                        note.pinned
                          ? 'text-teal-700 bg-teal-50'
                          : 'text-slate-400 hover:bg-slate-100 hover:text-slate-700'
                      }`}
                    >
                      <Pin className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditPrivate(note)}
                      aria-label="Edit private note"
                      className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
                    >
                      <Edit3 className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeletePrivate(note)}
                      aria-label="Delete private note"
                      className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-xl text-slate-400 hover:text-rose-700 hover:bg-rose-50"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {note.title && (
                  <h3 className="text-base font-semibold text-slate-900 break-words">{note.title}</h3>
                )}

                {note.body && (
                  <p className="text-sm text-slate-700 leading-relaxed whitespace-pre-line break-words">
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
                />
              </div>

              {canEditShared && (
                <div className="border-t border-slate-100 pt-3 flex items-center justify-end">
                  <button
                    type="button"
                    onClick={() => handleSharePrivateNote(note)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 min-h-[36px]"
                  >
                    <Share2 className="w-3.5 h-3.5 text-teal-700" />
                    Share with Family
                  </button>
                </div>
              )}
            </article>
          ))}
        </div>
      )}

      {/* Hidden inputs for camera capture fallback & photo upload */}
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={handlePhotoFileChange}
        className="hidden"
      />
      <input
        ref={galleryInputRef}
        type="file"
        accept="image/*"
        onChange={handlePhotoFileChange}
        className="hidden"
      />

      {/* Add / Edit Note Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/50 backdrop-blur-xs p-0 sm:p-4">
          <div className="w-full max-w-lg rounded-t-3xl sm:rounded-2xl bg-white border border-slate-200 p-5 sm:p-6 space-y-5 max-h-[92vh] overflow-y-auto overflow-x-hidden">
            <div className="w-10 h-1.5 bg-slate-200 rounded-full mx-auto sm:hidden" />

            <div className="flex items-center justify-between gap-4">
              <h2 className="text-lg font-semibold text-slate-900">
                {isEditing ? 'Edit Note' : 'Write Caregiver Note'}
              </h2>
              <button
                type="button"
                onClick={closeModal}
                aria-label="Close note form"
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
              {!isEditing && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Who can see this note?
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    {canEditShared && (
                      <button
                        type="button"
                        onClick={() => setNoteVisibility('shared')}
                        className={`flex items-center justify-center gap-2 rounded-xl border px-3 py-2.5 text-xs font-semibold transition-colors min-h-[44px] ${
                          noteVisibility === 'shared'
                            ? 'border-teal-700 bg-teal-50 text-teal-900'
                            : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <Globe className="w-4 h-4" />
                        Shared with Family
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setNoteVisibility('private')}
                      className={`flex items-center justify-center gap-2 rounded-xl border px-3 py-2.5 text-xs font-semibold transition-colors min-h-[44px] ${
                        noteVisibility === 'private'
                          ? 'border-teal-700 bg-teal-50 text-teal-900'
                          : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                      } ${!canEditShared ? 'col-span-2' : ''}`}
                    >
                      <Lock className="w-4 h-4" />
                      Only Me (Private)
                    </button>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="min-w-0">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Category
                  </label>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value as NoteCategory)}
                    className="w-full min-w-0 max-w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none min-h-[44px]"
                  >
                    <option value="general">General Note</option>
                    <option value="handoff">Care Handoff</option>
                    <option value="symptom">Observation / Symptom</option>
                    <option value="doctor_question">Question for Doctor</option>
                  </select>
                </div>

                <div className="min-w-0">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Title (Optional)
                  </label>
                  <input
                    type="text"
                    maxLength={FIELD_LIMITS.noteTitle}
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="e.g. Evening update"
                    className="w-full min-w-0 rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none min-h-[44px]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Note Text
                </label>
                <textarea
                  rows={4}
                  maxLength={FIELD_LIMITS.noteBody}
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  placeholder="Write care updates, record a voice memo, or attach a photo..."
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                />
              </div>

              {/* Voice Recording & Camera Attachment Controls */}
              <div className="space-y-3 border-t border-slate-100 pt-3">
                <p className="text-xs font-medium text-slate-700">
                  Voice Memo &amp; Photo Attachments
                </p>

                <div className="flex flex-wrap gap-2">
                  {!recordingAudio ? (
                    <button
                      type="button"
                      onClick={handleStartVoiceRecording}
                      className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 min-h-[42px]"
                    >
                      <Mic className="w-4 h-4 text-teal-700" />
                      {activeAudioPreview ? 'Re-record Voice' : 'Record Voice'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleStopVoiceRecording}
                      className="inline-flex items-center gap-2 rounded-xl bg-rose-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-rose-700 min-h-[42px]"
                    >
                      <Square className="w-3.5 h-3.5 fill-current" />
                      <span className="font-mono tabular-nums">
                        Stop ({formatDurationSec(recordingSeconds)} / 1:00)
                      </span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={handleOpenCamera}
                    className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 min-h-[42px]"
                  >
                    <Camera className="w-4 h-4 text-teal-700" />
                    Take Picture
                  </button>

                  <button
                    type="button"
                    onClick={() => galleryInputRef.current?.click()}
                    className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 min-h-[42px]"
                  >
                    <ImagePlus className="w-4 h-4 text-slate-600" />
                    Upload Photo
                  </button>
                </div>

                {/* Live Camera Viewfinder */}
                {cameraOpen && (
                  <div className="rounded-2xl border border-slate-300 bg-slate-950 overflow-hidden space-y-2 p-2">
                    <video
                      ref={cameraVideoRef}
                      autoPlay
                      playsInline
                      muted
                      className="w-full max-h-60 object-cover rounded-xl bg-slate-900"
                    />
                    <div className="flex items-center justify-end gap-2 px-1 pb-1">
                      <button
                        type="button"
                        onClick={stopCameraStream}
                        className="rounded-xl border border-slate-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 min-h-[36px]"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={handleCaptureCameraFrame}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-teal-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-teal-500 min-h-[36px]"
                      >
                        <Camera className="w-3.5 h-3.5" />
                        Capture Photo
                      </button>
                    </div>
                  </div>
                )}

                {/* Audio Preview + Gemini Transcription */}
                {activeAudioPreview && !recordingAudio && (
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="inline-flex items-center gap-1.5 font-semibold text-slate-800">
                        <Mic className="w-3.5 h-3.5 text-teal-700" />
                        Voice Clip{' '}
                        <span className="font-mono tabular-nums text-slate-500 font-normal">
                          ({formatDurationSec(activeAudioPreview.durationSec)})
                        </span>
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={handleTranscribeAudio}
                          disabled={transcribing}
                          className="inline-flex items-center gap-1 rounded-lg border border-teal-200 bg-teal-50 px-2.5 py-1 text-xs font-semibold text-teal-800 hover:bg-teal-100 disabled:opacity-60 min-h-[32px]"
                        >
                          <FileText className="w-3.5 h-3.5" />
                          {transcribing ? 'Transcribing...' : 'Transcribe to Text'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setPendingAudio(null);
                            setExistingAudioId(undefined);
                            setExistingAudioDurationSec(undefined);
                            setExistingAudioPreview(null);
                          }}
                          aria-label="Remove voice recording"
                          className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded-lg text-slate-400 hover:text-rose-700 hover:bg-rose-50"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                    <audio controls src={activeAudioPreview.dataUrl} className="w-full h-9" />
                  </div>
                )}

                {/* Photo Preview */}
                {activePhotoPreview && (
                  <div className="relative rounded-xl border border-slate-200 overflow-hidden bg-slate-50">
                    <img
                      src={activePhotoPreview}
                      alt="Attached note photo preview"
                      referrerPolicy="no-referrer"
                      className="w-full max-h-48 object-cover"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        setPendingPhoto(null);
                        setExistingPhotoId(undefined);
                        setExistingPhotoPreview(null);
                      }}
                      aria-label="Remove photo"
                      className="absolute top-2 right-2 min-h-[36px] min-w-[36px] flex items-center justify-center rounded-xl bg-slate-900/75 text-white hover:bg-slate-900"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                )}
              </div>

              <label className="flex items-center gap-2.5 text-sm text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={pinned}
                  onChange={(e) => setPinned(e.target.checked)}
                  className="w-4 h-4 rounded border-slate-300 text-teal-700"
                />
                <span>Pin this note to the top</span>
              </label>

              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={closeModal}
                  className="rounded-xl border border-slate-300 px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 min-h-[44px]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving || recordingAudio}
                  className="rounded-xl bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60 min-h-[44px]"
                >
                  {saving ? 'Saving...' : isEditing ? 'Save Changes' : 'Save Note'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
