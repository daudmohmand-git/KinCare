import React, { useEffect, useState } from 'react';
import { doc, getDoc } from 'firebase/firestore';
import { Mic, X } from 'lucide-react';
import { db } from '../lib/firebase';
import { formatDurationSec } from '../lib/noteMedia';
import type { NoteAttachment } from '../types/care';

// Simple in-memory cache so navigating tabs does not re-fetch immutable note media
const attachmentCache = new Map<string, NoteAttachment>();

export async function fetchNoteAttachment(
  scope: 'shared' | 'private',
  circleId: string,
  userUid: string,
  attachmentId: string
): Promise<NoteAttachment | null> {
  const key =
    scope === 'shared'
      ? `shared:${circleId}:${attachmentId}`
      : `private:${userUid}:${attachmentId}`;

  const cached = attachmentCache.get(key);
  if (cached) return cached;

  const ref =
    scope === 'shared'
      ? doc(db, 'careCircles', circleId, 'noteAttachments', attachmentId)
      : doc(db, 'users', userUid, 'privateNoteAttachments', attachmentId);

  const snap = await getDoc(ref);
  if (!snap.exists()) return null;

  const attachment: NoteAttachment = {
    id: snap.id,
    ...(snap.data() as Omit<NoteAttachment, 'id'>),
  };
  attachmentCache.set(key, attachment);
  return attachment;
}

interface NoteAttachmentViewerProps {
  scope: 'shared' | 'private';
  circleId: string;
  userUid: string;
  photoAttachmentId?: string;
  audioAttachmentId?: string;
  audioDurationSec?: number;
  compact?: boolean;
  photoAlt?: string;
}

export const NoteAttachmentViewer: React.FC<NoteAttachmentViewerProps> = ({
  scope,
  circleId,
  userUid,
  photoAttachmentId,
  audioAttachmentId,
  audioDurationSec,
  compact = false,
  photoAlt = 'Caregiver note photo attachment',
}) => {
  const [photo, setPhoto] = useState<NoteAttachment | null>(null);
  const [audio, setAudio] = useState<NoteAttachment | null>(null);
  const [loadingPhoto, setLoadingPhoto] = useState(Boolean(photoAttachmentId));
  const [loadingAudio, setLoadingAudio] = useState(Boolean(audioAttachmentId));
  const [lightboxOpen, setLightboxOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    if (!photoAttachmentId) {
      setPhoto(null);
      setLoadingPhoto(false);
      return;
    }

    setLoadingPhoto(true);
    fetchNoteAttachment(scope, circleId, userUid, photoAttachmentId)
      .then((res) => {
        if (!cancelled) setPhoto(res);
      })
      .catch(() => {
        if (!cancelled) setPhoto(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingPhoto(false);
      });

    return () => {
      cancelled = true;
    };
  }, [scope, circleId, userUid, photoAttachmentId]);

  useEffect(() => {
    let cancelled = false;
    if (!audioAttachmentId) {
      setAudio(null);
      setLoadingAudio(false);
      return;
    }

    setLoadingAudio(true);
    fetchNoteAttachment(scope, circleId, userUid, audioAttachmentId)
      .then((res) => {
        if (!cancelled) setAudio(res);
      })
      .catch(() => {
        if (!cancelled) setAudio(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingAudio(false);
      });

    return () => {
      cancelled = true;
    };
  }, [scope, circleId, userUid, audioAttachmentId]);

  if (!photoAttachmentId && !audioAttachmentId) return null;

  return (
    <div className="space-y-2.5 pt-1">
      {photoAttachmentId && (
        <div>
          {loadingPhoto ? (
            <div className="h-32 rounded-xl bg-slate-100 animate-pulse" />
          ) : photo ? (
            <button
              type="button"
              onClick={() => setLightboxOpen(true)}
              className="block w-full overflow-hidden rounded-xl border border-slate-200 bg-slate-50 focus-visible:outline-2 focus-visible:outline-teal-700"
            >
              <img
                src={photo.dataUrl}
                alt={photoAlt}
                referrerPolicy="no-referrer"
                className={`w-full object-cover ${compact ? 'max-h-40' : 'max-h-64'}`}
              />
            </button>
          ) : null}
        </div>
      )}

      {audioAttachmentId && (
        <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 space-y-1.5">
          <div className="flex items-center justify-between text-xs text-slate-600">
            <span className="inline-flex items-center gap-1.5 font-medium text-slate-700">
              <Mic className="w-3.5 h-3.5 text-teal-700 shrink-0" />
              Voice Recording
            </span>
            {typeof (audio?.durationSec ?? audioDurationSec) === 'number' && (
              <span className="font-mono tabular-nums text-slate-500">
                {formatDurationSec(audio?.durationSec ?? audioDurationSec)}
              </span>
            )}
          </div>
          {loadingAudio ? (
            <div className="h-8 rounded-lg bg-slate-200/70 animate-pulse" />
          ) : audio ? (
            <audio controls src={audio.dataUrl} className="w-full h-9" preload="metadata" />
          ) : (
            <p className="text-xs text-slate-500">Audio clip unavailable.</p>
          )}
        </div>
      )}

      {lightboxOpen && photo && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-xs p-4"
          onClick={() => setLightboxOpen(false)}
        >
          <div
            className="relative max-w-3xl w-full"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setLightboxOpen(false)}
              aria-label="Close photo preview"
              className="absolute -top-12 right-0 min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl bg-white/90 text-slate-900 hover:bg-white"
            >
              <X className="w-5 h-5" />
            </button>
            <img
              src={photo.dataUrl}
              alt={photoAlt}
              referrerPolicy="no-referrer"
              className="w-full max-h-[82vh] object-contain rounded-2xl bg-slate-900"
            />
          </div>
        </div>
      )}
    </div>
  );
};
