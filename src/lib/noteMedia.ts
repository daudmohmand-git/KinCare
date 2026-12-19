import { FIELD_LIMITS } from '../types/care';

const MAX_ATTACHMENT_CHARS = FIELD_LIMITS.noteDataUrlMax - 20_000; // safe margin under 400k

function loadImageFromUrl(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not decode selected image.'));
    img.src = url;
  });
}

function renderCanvasJpeg(
  source: HTMLImageElement | HTMLVideoElement,
  srcWidth: number,
  srcHeight: number,
  maxDim: number,
  quality: number
): string {
  const scale = Math.min(1, maxDim / Math.max(srcWidth, srcHeight));
  const targetW = Math.max(1, Math.round(srcWidth * scale));
  const targetH = Math.max(1, Math.round(srcHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Image processing is not supported in this browser.');
  }
  ctx.drawImage(source, 0, 0, targetW, targetH);
  return canvas.toDataURL('image/jpeg', quality);
}

export async function compressImageFileToDataUrl(
  file: File
): Promise<{ dataUrl: string; mimeType: string }> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await loadImageFromUrl(objectUrl);
    const width = img.naturalWidth || img.width;
    const height = img.naturalHeight || img.height;

    const attempts: Array<[number, number]> = [
      [1024, 0.74],
      [800, 0.65],
      [640, 0.55],
    ];

    for (const [maxDim, quality] of attempts) {
      const dataUrl = renderCanvasJpeg(img, width, height, maxDim, quality);
      if (dataUrl.length <= MAX_ATTACHMENT_CHARS) {
        return { dataUrl, mimeType: 'image/jpeg' };
      }
    }

    throw new Error('Photo is too large even after compression. Try a simpler photo.');
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function captureVideoFrameToDataUrl(
  video: HTMLVideoElement
): { dataUrl: string; mimeType: string } {
  const width = video.videoWidth || 1280;
  const height = video.videoHeight || 720;

  const attempts: Array<[number, number]> = [
    [1024, 0.75],
    [800, 0.65],
    [640, 0.55],
  ];

  for (const [maxDim, quality] of attempts) {
    const dataUrl = renderCanvasJpeg(video, width, height, maxDim, quality);
    if (dataUrl.length <= MAX_ATTACHMENT_CHARS) {
      return { dataUrl, mimeType: 'image/jpeg' };
    }
  }

  throw new Error('Captured photo exceeded size limits. Please try again.');
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Failed to encode audio recording.'));
      }
    };
    reader.onerror = () => reject(new Error('Failed to read audio recording.'));
    reader.readAsDataURL(blob);
  });
}

export function pickSupportedAudioMimeType(): string {
  if (typeof MediaRecorder === 'undefined') return 'audio/webm';
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
  ];
  for (const candidate of candidates) {
    if (MediaRecorder.isTypeSupported(candidate)) {
      return candidate;
    }
  }
  return '';
}

export function formatDurationSec(seconds?: number): string {
  if (!seconds || seconds <= 0) return '0:00';
  const whole = Math.round(seconds);
  const mins = Math.floor(whole / 60);
  const secs = whole % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}
