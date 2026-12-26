import React, { useRef, useState } from 'react';
import { AlertTriangle, Camera, Loader2, Plus, Sparkles, Trash2, Upload, X } from 'lucide-react';
import type { ScannedBottleResult } from '../types/care';
import { getAuthHeaders } from '../lib/allowlist';

interface BottleScannerModalProps {
  open: boolean;
  expectedPatientName?: string;
  onClose: () => void;
  onExtracted: (data: ScannedBottleResult) => void;
}

const NAME_HONORIFICS = new Set(['mr', 'mrs', 'ms', 'miss', 'dr', 'jr', 'sr']);

function normalizeNameTokens(raw: string): string[] {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((tok) => tok.length > 1 && !NAME_HONORIFICS.has(tok));
}

function doesPatientNameMatch(bottleName: string, expectedName: string): boolean {
  const bTokens = normalizeNameTokens(bottleName);
  const eTokens = normalizeNameTokens(expectedName);
  if (bTokens.length === 0 || eTokens.length === 0) return true;
  if (bTokens.join(' ') === eTokens.join(' ')) return true;
  const bSet = new Set(bTokens);
  const eSet = new Set(eTokens);
  const shorter = bSet.size <= eSet.size ? bSet : eSet;
  const longer = bSet.size <= eSet.size ? eSet : bSet;
  for (const token of shorter) {
    if (!longer.has(token)) return false;
  }
  return true;
}

interface CapturedBottlePhoto {
  id: string;
  base64: string;
  previewUrl: string;
  mimeType: string;
}

const MAX_PHOTOS = 4;

async function compressImageToJpegBase64(file: File): Promise<{
  base64: string;
  previewUrl: string;
  mimeType: string;
}> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the selected image file.'));
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      const img = new Image();
      img.onerror = () => reject(new Error('Unsupported image format. Please use JPEG or PNG.'));
      img.onload = () => {
        const maxDim = 1200;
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

export const BottleScannerModal: React.FC<BottleScannerModalProps> = ({
  open,
  expectedPatientName = '',
  onClose,
  onExtracted,
}) => {
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);
  const [photos, setPhotos] = useState<CapturedBottlePhoto[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [processingPhoto, setProcessingPhoto] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [guideImgError, setGuideImgError] = useState(false);
  const [mismatchResult, setMismatchResult] = useState<ScannedBottleResult | null>(null);

  if (!open) return null;

  const activePhoto = photos[activeIndex] || photos[0] || null;
  const remainingSlots = MAX_PHOTOS - photos.length;

  const handleClose = () => {
    if (scanning) return;
    setPhotos([]);
    setActiveIndex(0);
    setError(null);
    setMismatchResult(null);
    onClose();
  };

  const handleFilesSelected = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setError(null);

    const available = MAX_PHOTOS - photos.length;
    if (available <= 0) {
      setError(`You can attach up to ${MAX_PHOTOS} bottle angles per scan.`);
      return;
    }

    const selectedFiles = Array.from(fileList).slice(0, available);
    const truncated = fileList.length > available;

    setProcessingPhoto(true);
    try {
      const processed: CapturedBottlePhoto[] = [];
      for (const file of selectedFiles) {
        const { base64, previewUrl, mimeType } = await compressImageToJpegBase64(file);
        processed.push({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          base64,
          previewUrl,
          mimeType,
        });
      }

      setPhotos((prev) => {
        const next = [...prev, ...processed];
        setActiveIndex(next.length - 1);
        return next;
      });

      if (truncated) {
        setError(`Added ${selectedFiles.length} photo(s). Maximum is ${MAX_PHOTOS} angles per scan.`);
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Could not process the selected photo. Please try JPEG or PNG.'
      );
    } finally {
      setProcessingPhoto(false);
    }
  };

  const handleRemovePhoto = (index: number) => {
    setPhotos((prev) => {
      const next = prev.filter((_, i) => i !== index);
      setActiveIndex((curr) => {
        if (next.length === 0) return 0;
        if (curr >= next.length) return next.length - 1;
        if (curr > index) return curr - 1;
        return curr;
      });
      return next;
    });
    setError(null);
  };

  const handleScanPhotos = async () => {
    if (photos.length === 0 || scanning) return;
    setError(null);
    setScanning(true);

    try {
      const headers = await getAuthHeaders();
      const response = await fetch('/api/scan-bottle', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          images: photos.map((p) => ({
            imageBase64: p.base64,
            mimeType: p.mimeType,
          })),
        }),
      });

      const payload = await response.json();
      if (!response.ok || !payload.result) {
        throw new Error(payload.error || 'Could not read prescription label.');
      }

      const result = payload.result as ScannedBottleResult;
      const bottlePatient = (result.patientName || '').trim();
      const targetPatient = expectedPatientName.trim();

      if (bottlePatient && targetPatient && !doesPatientNameMatch(bottlePatient, targetPatient)) {
        setMismatchResult(result);
        return;
      }

      onExtracted(result);
      setPhotos([]);
      setActiveIndex(0);
      setMismatchResult(null);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Failed to scan bottle photos. Please try clearer lighting.'
      );
    } finally {
      setScanning(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/50 backdrop-blur-xs p-0 sm:p-4">
      <div className="w-full max-w-lg rounded-t-3xl sm:rounded-2xl bg-white border border-slate-200 p-5 sm:p-6 space-y-4 max-h-[92vh] overflow-y-auto overflow-x-hidden">
        <div className="w-10 h-1.5 bg-slate-200 rounded-full mx-auto sm:hidden" />

        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 className="text-lg font-semibold text-slate-900">
              Scan Prescription Bottle
            </h2>
            <p className="text-sm text-slate-600 mt-0.5">
              Snap 1 to {MAX_PHOTOS} angles around the bottle so the drug name, directions, doctor,
              and Rx number are all captured.
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            disabled={scanning}
            aria-label="Close bottle scanner"
            className="min-h-[44px] min-w-[44px] shrink-0 flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 disabled:opacity-50"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {mismatchResult ? (
          <div className="space-y-4">
            <div
              role="alert"
              className="rounded-2xl border border-amber-300 bg-amber-50 p-4 space-y-3"
            >
              <div className="flex items-start gap-3">
                <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
                <div className="space-y-1 min-w-0">
                  <h3 className="text-sm font-semibold text-amber-950">
                    Patient name does not match
                  </h3>
                  <p className="text-xs text-amber-900 leading-relaxed">
                    The name on this prescription bottle does not match the patient in this care
                    circle. Please double-check before adding this medication.
                  </p>
                </div>
              </div>

              <div className="rounded-xl bg-white/80 border border-amber-200 p-3 space-y-2 text-xs">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-slate-600">Name on bottle</span>
                  <span className="font-semibold text-rose-800 text-right">
                    {mismatchResult.patientName}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-3 border-t border-amber-100 pt-2">
                  <span className="text-slate-600">Care circle patient</span>
                  <span className="font-semibold text-slate-900 text-right">
                    {expectedPatientName}
                  </span>
                </div>
                {mismatchResult.name && (
                  <div className="flex items-center justify-between gap-3 border-t border-amber-100 pt-2">
                    <span className="text-slate-600">Medication</span>
                    <span className="font-medium text-slate-800 text-right">
                      {mismatchResult.name}
                      {mismatchResult.dosage ? ` (${mismatchResult.dosage})` : ''}
                    </span>
                  </div>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={handleClose}
                className="inline-flex items-center justify-center rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm font-semibold text-slate-700 hover:bg-slate-50 transition-colors min-h-[48px]"
              >
                Cancel — Don’t Add
              </button>
              <button
                type="button"
                onClick={() => {
                  const confirmed = mismatchResult;
                  setMismatchResult(null);
                  setPhotos([]);
                  setActiveIndex(0);
                  onExtracted(confirmed);
                }}
                className="inline-flex items-center justify-center rounded-xl bg-amber-600 px-4 py-3 text-sm font-semibold text-white hover:bg-amber-700 transition-colors min-h-[48px]"
              >
                Add Anyway
              </button>
            </div>
          </div>
        ) : (
        <>

        {/* Main Viewer */}
        <div className="rounded-xl overflow-hidden border border-slate-200 bg-slate-50 aspect-[4/3] relative flex items-center justify-center">
          {activePhoto ? (
            <>
              <img
                src={activePhoto.previewUrl}
                alt={`Prescription bottle angle ${activeIndex + 1}`}
                className="w-full h-full object-contain bg-slate-950"
              />
              <div className="absolute top-2.5 left-2.5 rounded-lg bg-slate-950/75 px-2.5 py-1 text-xs font-medium text-white tabular-nums">
                Angle {activeIndex + 1} of {photos.length}
              </div>
              {!scanning && (
                <button
                  type="button"
                  onClick={() => handleRemovePhoto(activeIndex)}
                  aria-label={`Remove angle ${activeIndex + 1}`}
                  className="absolute top-2.5 right-2.5 min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg bg-slate-950/75 text-white hover:bg-rose-700 transition-colors"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
            </>
          ) : !guideImgError ? (
            <img
              src="/src/assets/images/scanner_bottle_guide_1797482449773.jpg"
              alt="Example of a well-lit prescription bottle label facing upward"
              referrerPolicy="no-referrer"
              onError={() => setGuideImgError(true)}
              className="w-full h-full object-cover"
            />
          ) : (
            <div className="p-6 text-center space-y-2">
              <Camera className="w-10 h-10 text-teal-700 mx-auto" />
              <p className="text-sm font-medium text-slate-700">
                Center the pharmacy label in bright light
              </p>
            </div>
          )}

          {(scanning || processingPhoto) && (
            <div className="absolute inset-0 bg-slate-950/70 flex flex-col items-center justify-center gap-3 text-white p-6 text-center">
              <Loader2 className="w-8 h-8 animate-spin" />
              <p className="text-sm font-semibold">
                {processingPhoto
                  ? 'Preparing bottle photo...'
                  : `Reading ${photos.length} bottle ${photos.length === 1 ? 'photo' : 'photos'}...`}
              </p>
              <p className="text-xs text-slate-200">
                {processingPhoto
                  ? 'Optimizing image sharpness for label text.'
                  : 'Combining medication name, dosage, prescriber, Rx #, pill count, and directions.'}
              </p>
            </div>
          )}
        </div>

        {/* Multi-angle Thumbnail Grid */}
        {photos.length > 0 && (
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2 text-xs text-slate-600">
              <span className="font-medium">
                Captured angles ({photos.length}/{MAX_PHOTOS})
              </span>
              {!scanning && (
                <button
                  type="button"
                  onClick={() => {
                    setPhotos([]);
                    setActiveIndex(0);
                    setError(null);
                  }}
                  className="text-xs font-medium text-slate-500 hover:text-rose-700"
                >
                  Clear all
                </button>
              )}
            </div>

            <div className="grid grid-cols-4 gap-2">
              {photos.map((photo, idx) => {
                const isSelected = idx === activeIndex;
                return (
                  <div
                    key={photo.id}
                    className={`relative rounded-xl overflow-hidden border-2 aspect-square bg-slate-950 ${
                      isSelected ? 'border-teal-600' : 'border-slate-200'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setActiveIndex(idx)}
                      className="w-full h-full block focus:outline-none"
                      aria-label={`Preview angle ${idx + 1}`}
                    >
                      <img
                        src={photo.previewUrl}
                        alt={`Thumbnail ${idx + 1}`}
                        className="w-full h-full object-cover"
                      />
                    </button>
                    <span className="pointer-events-none absolute bottom-1 left-1 rounded bg-slate-950/75 px-1.5 py-0.5 text-[10px] font-semibold text-white tabular-nums">
                      {idx + 1}
                    </span>
                  </div>
                );
              })}

              {remainingSlots > 0 && (
                <button
                  type="button"
                  disabled={scanning || processingPhoto}
                  onClick={() => cameraInputRef.current?.click()}
                  className="rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 aspect-square flex flex-col items-center justify-center gap-1 text-slate-600 hover:border-teal-600 hover:text-teal-800 hover:bg-teal-50/40 disabled:opacity-50 transition-colors p-1 text-center"
                >
                  <Plus className="w-4 h-4 shrink-0" />
                  <span className="text-[11px] font-medium leading-tight">Add Angle</span>
                </button>
              )}
            </div>
          </div>
        )}

        <div className="text-xs text-slate-500">
          <p>
            Tip: Take one photo of the front name/dosage, then rotate the bottle for the directions
            and Rx number/pharmacy. Photos are processed transiently and not stored.
          </p>
        </div>

        {error && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
            {error}
          </div>
        )}

        <input
          ref={cameraInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={(e) => {
            handleFilesSelected(e.target.files);
            e.target.value = '';
          }}
        />
        <input
          ref={uploadInputRef}
          type="file"
          accept="image/*"
          multiple
          className="hidden"
          onChange={(e) => {
            handleFilesSelected(e.target.files);
            e.target.value = '';
          }}
        />

        {photos.length === 0 ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            <button
              type="button"
              disabled={scanning || processingPhoto}
              onClick={() => cameraInputRef.current?.click()}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-teal-700 px-4 py-3 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60 transition-colors min-h-[48px]"
            >
              <Camera className="w-4 h-4 shrink-0" />
              Take Bottle Photo
            </button>
            <button
              type="button"
              disabled={scanning || processingPhoto}
              onClick={() => uploadInputRef.current?.click()}
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 transition-colors min-h-[48px]"
            >
              <Upload className="w-4 h-4 shrink-0" />
              Choose Photos (1–{MAX_PHOTOS})
            </button>
          </div>
        ) : (
          <div className="space-y-2.5 pt-1">
            <button
              type="button"
              disabled={scanning || processingPhoto}
              onClick={handleScanPhotos}
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-teal-700 px-4 py-3 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60 transition-colors min-h-[48px]"
            >
              <Sparkles className="w-4 h-4 shrink-0" />
              {scanning
                ? 'Reading Bottle Label...'
                : photos.length === 1
                  ? 'Scan Bottle (1 Photo)'
                  : `Scan Bottle (${photos.length} Photos)`}
            </button>

            {remainingSlots > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  disabled={scanning || processingPhoto}
                  onClick={() => cameraInputRef.current?.click()}
                  className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 transition-colors min-h-[44px]"
                >
                  <Camera className="w-4 h-4 shrink-0" />
                  Add Camera Angle
                </button>
                <button
                  type="button"
                  disabled={scanning || processingPhoto}
                  onClick={() => uploadInputRef.current?.click()}
                  className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 transition-colors min-h-[44px]"
                >
                  <Upload className="w-4 h-4 shrink-0" />
                  Add from Library
                </button>
              </div>
            )}
          </div>
        )}
        </>
        )}
      </div>
    </div>
  );
};
