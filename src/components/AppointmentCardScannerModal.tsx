import React, { useRef, useState } from 'react';
import { Camera, Loader2, Sparkles, Trash2, Upload, X } from 'lucide-react';
import type { ScannedAppointmentCardResult } from '../types/care';
import { getAuthHeaders } from '../lib/allowlist';

interface AppointmentCardScannerModalProps {
  open: boolean;
  onClose: () => void;
  onExtracted: (data: ScannedAppointmentCardResult) => void;
}

interface CardSidePhoto {
  base64: string;
  previewUrl: string;
  mimeType: string;
}

async function compressCardImageToJpegBase64(file: File): Promise<CardSidePhoto> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the selected image file.'));
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      const img = new Image();
      img.onerror = () => reject(new Error('Unsupported image format. Please use JPEG or PNG.'));
      img.onload = () => {
        const maxDim = 1400;
        let width = img.naturalWidth;
        let height = img.naturalHeight;
        if (width > maxDim || height > maxDim) {
          if (width >= height) {
            height = Math.round((height * maxDim) / width);
            width = maxDim;
          } else {
            width = Math.round((width * maxDim) / height);
            height = maxDim;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas context unavailable.'));
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        const jpegUrl = canvas.toDataURL('image/jpeg', 0.82);
        const base64 = jpegUrl.split(',')[1] || '';
        resolve({ base64, previewUrl: jpegUrl, mimeType: 'image/jpeg' });
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  });
}

function localTodayYmd(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export const AppointmentCardScannerModal: React.FC<AppointmentCardScannerModalProps> = ({
  open,
  onClose,
  onExtracted,
}) => {
  const frontCameraRef = useRef<HTMLInputElement | null>(null);
  const frontUploadRef = useRef<HTMLInputElement | null>(null);
  const backCameraRef = useRef<HTMLInputElement | null>(null);
  const backUploadRef = useRef<HTMLInputElement | null>(null);

  const [frontPhoto, setFrontPhoto] = useState<CardSidePhoto | null>(null);
  const [backPhoto, setBackPhoto] = useState<CardSidePhoto | null>(null);
  const [processingSide, setProcessingSide] = useState<'front' | 'back' | null>(null);
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const sideCount = (frontPhoto ? 1 : 0) + (backPhoto ? 1 : 0);

  const handleClose = () => {
    if (scanning) return;
    setFrontPhoto(null);
    setBackPhoto(null);
    setError(null);
    onClose();
  };

  const handleSelectFile = async (side: 'front' | 'back', fileList: FileList | null) => {
    const file = fileList?.[0];
    if (!file) return;
    setError(null);
    setProcessingSide(side);
    try {
      const processed = await compressCardImageToJpegBase64(file);
      if (side === 'front') {
        setFrontPhoto(processed);
      } else {
        setBackPhoto(processed);
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Could not process that photo. Please try a JPEG or PNG image.'
      );
    } finally {
      setProcessingSide(null);
    }
  };

  const handleScan = async () => {
    if (sideCount === 0 || scanning) return;
    setError(null);
    setScanning(true);

    const images: Array<{ side: 'front' | 'back'; imageBase64: string; mimeType: string }> = [];
    if (frontPhoto) {
      images.push({
        side: 'front',
        imageBase64: frontPhoto.base64,
        mimeType: frontPhoto.mimeType,
      });
    }
    if (backPhoto) {
      images.push({
        side: 'back',
        imageBase64: backPhoto.base64,
        mimeType: backPhoto.mimeType,
      });
    }

    try {
      const headers = await getAuthHeaders();
      const response = await fetch('/api/scan-appointment-card', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          images,
          referenceDate: localTodayYmd(),
        }),
      });

      const payload = await response.json();
      if (!response.ok || !payload.result) {
        throw new Error(payload.error || 'Could not read the appointment card.');
      }

      onExtracted(payload.result as ScannedAppointmentCardResult);
      setFrontPhoto(null);
      setBackPhoto(null);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Failed to read appointment card. Try clearer lighting.'
      );
    } finally {
      setScanning(false);
    }
  };

  const scanButtonLabel = (() => {
    if (scanning) return 'Reading Card...';
    if (frontPhoto && backPhoto) return 'Scan Both Sides';
    if (frontPhoto) return 'Scan Front of Card';
    if (backPhoto) return 'Scan Back of Card';
    return 'Scan Card';
  })();

  const renderSideSlot = (
    side: 'front' | 'back',
    label: string,
    hint: string,
    photo: CardSidePhoto | null,
    cameraRef: React.RefObject<HTMLInputElement | null>,
    uploadRef: React.RefObject<HTMLInputElement | null>,
    clearPhoto: () => void
  ) => {
    const busy = processingSide === side;
    return (
      <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-2.5 min-w-0">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-slate-900">
              {label} <span className="text-xs font-normal text-slate-500">(Optional)</span>
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">{hint}</p>
          </div>
          {photo && !scanning && (
            <button
              type="button"
              onClick={clearPhoto}
              aria-label={`Remove ${label.toLowerCase()}`}
              className="min-h-[36px] min-w-[36px] shrink-0 flex items-center justify-center rounded-lg text-slate-500 hover:text-rose-700 hover:bg-rose-50"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          )}
        </div>

        <input
          ref={cameraRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={(e) => {
            handleSelectFile(side, e.target.files);
            e.target.value = '';
          }}
        />
        <input
          ref={uploadRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            handleSelectFile(side, e.target.files);
            e.target.value = '';
          }}
        />

        {photo ? (
          <div className="space-y-2.5">
            <div className="rounded-lg overflow-hidden border border-slate-200 bg-slate-950 aspect-[16/10]">
              <img
                src={photo.previewUrl}
                alt={`${label} preview`}
                className="w-full h-full object-contain"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={scanning || busy}
                onClick={() => cameraRef.current?.click()}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs font-semibold text-indigo-800 hover:bg-indigo-100 disabled:opacity-60 min-h-[40px]"
              >
                <Camera className="w-3.5 h-3.5 shrink-0" />
                Retake
              </button>
              <button
                type="button"
                disabled={scanning || busy}
                onClick={() => uploadRef.current?.click()}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 min-h-[40px]"
              >
                <Upload className="w-3.5 h-3.5 shrink-0" />
                Replace
              </button>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={scanning || busy}
              onClick={() => cameraRef.current?.click()}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-indigo-700 px-3 py-2.5 text-xs font-semibold text-white hover:bg-indigo-800 disabled:opacity-60 min-h-[44px]"
            >
              {busy ? (
                <Loader2 className="w-4 h-4 animate-spin shrink-0" />
              ) : (
                <Camera className="w-4 h-4 shrink-0" />
              )}
              Take Photo
            </button>
            <button
              type="button"
              disabled={scanning || busy}
              onClick={() => uploadRef.current?.click()}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 min-h-[44px]"
            >
              <Upload className="w-4 h-4 shrink-0" />
              Upload
            </button>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/50 backdrop-blur-xs p-0 sm:p-4">
      <div className="w-full max-w-lg rounded-t-3xl sm:rounded-2xl bg-white border border-slate-200 p-5 sm:p-6 space-y-4 max-h-[92vh] overflow-y-auto overflow-x-hidden">
        <div className="w-10 h-1.5 bg-slate-200 rounded-full mx-auto sm:hidden" />

        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 className="text-lg font-semibold text-slate-900">Scan Appointment Card</h2>
            <p className="text-sm text-slate-600 mt-0.5">
              Snap just one side or both the front and back of the doctor&apos;s reminder card.
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            disabled={scanning}
            aria-label="Close appointment card scanner"
            className="min-h-[44px] min-w-[44px] shrink-0 flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 disabled:opacity-50"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="space-y-3 relative">
          {renderSideSlot(
            'front',
            'Front of Card',
            'Doctor name, clinic address, phone, or date/time.',
            frontPhoto,
            frontCameraRef,
            frontUploadRef,
            () => setFrontPhoto(null)
          )}

          {renderSideSlot(
            'back',
            'Back of Card',
            'Appointment slot, prep/fasting rules, or cancellation policy.',
            backPhoto,
            backCameraRef,
            backUploadRef,
            () => setBackPhoto(null)
          )}

          {scanning && (
            <div className="absolute inset-0 rounded-xl bg-slate-950/75 flex flex-col items-center justify-center gap-3 text-white p-6 text-center">
              <Loader2 className="w-8 h-8 animate-spin" />
              <p className="text-sm font-semibold">
                Reading {sideCount === 2 ? 'front and back of card' : 'appointment card'}...
              </p>
              <p className="text-xs text-slate-200">
                Extracting date, time, doctor, address, phone, and prep notes.
              </p>
            </div>
          )}
        </div>

        <p className="text-xs text-slate-500">
          Only one side is required. Photos are processed transiently to prefill the appointment
          form and are not stored.
        </p>

        {error && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 break-words">
            {error}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-end gap-2.5 pt-1">
          <button
            type="button"
            onClick={handleClose}
            disabled={scanning}
            className="rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 min-h-[44px]"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={sideCount === 0 || scanning || processingSide !== null}
            onClick={handleScan}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-800 disabled:opacity-50 transition-colors min-h-[44px]"
          >
            <Sparkles className="w-4 h-4 shrink-0" />
            {scanButtonLabel}
          </button>
        </div>
      </div>
    </div>
  );
};
