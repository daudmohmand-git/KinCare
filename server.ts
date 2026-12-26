import 'dotenv/config';
import express from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import { verifyApprovedFamilyHeader } from './functions/_auth';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
]);

const ALLOWED_AUDIO_MIME_TYPES = new Set([
  'audio/webm',
  'audio/mp4',
  'audio/m4a',
  'audio/mpeg',
  'audio/mp3',
  'audio/ogg',
  'audio/wav',
]);

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function getAudioGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }
  return new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '16mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.get('/api/download-guide', (_req, res) => {
    const filePath = path.resolve(__dirname, 'docs', 'KinCare_Beginner_Deploy_Guide.docx');
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    );
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="KinCare_Beginner_Deploy_Guide.docx"'
    );
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(filePath, (err) => {
      if (err && !res.headersSent) {
        res.status(404).json({ error: 'Guide file not found.' });
      }
    });
  });

  app.post('/api/scan-bottle', async (req, res) => {
    try {
      const authResult = await verifyApprovedFamilyHeader(req.headers.authorization);
      if (!authResult.ok) {
        res.status(authResult.status || 401).json({ error: authResult.error || 'Unauthorized' });
        return;
      }

      const body = req.body ?? {};
      const rawImages: Array<{ imageBase64?: unknown; mimeType?: unknown }> = Array.isArray(
        body.images
      )
        ? body.images
        : typeof body.imageBase64 === 'string'
          ? [{ imageBase64: body.imageBase64, mimeType: body.mimeType }]
          : [];

      if (rawImages.length === 0) {
        res.status(400).json({ error: 'Please provide at least one prescription bottle photo.' });
        return;
      }

      if (rawImages.length > 4) {
        res.status(400).json({ error: 'Please upload up to 4 photos per bottle scan.' });
        return;
      }

      const imageBlocks: Array<{ type: 'image'; mime_type: string; data: string }> = [];
      let totalBase64Length = 0;

      for (const item of rawImages) {
        if (typeof item?.imageBase64 !== 'string' || item.imageBase64.length < 32) {
          res.status(400).json({ error: 'One of the selected prescription bottle images is invalid.' });
          return;
        }

        const normalizedMime =
          typeof item.mimeType === 'string' && ALLOWED_MIME_TYPES.has(item.mimeType.toLowerCase())
            ? item.mimeType.toLowerCase() === 'image/jpg'
              ? 'image/jpeg'
              : item.mimeType.toLowerCase()
            : 'image/jpeg';

        const cleanBase64 = item.imageBase64.includes(',')
          ? item.imageBase64.split(',').pop() || ''
          : item.imageBase64;

        if (cleanBase64.length > 6_000_000) {
          res.status(413).json({ error: 'One of the photos is too large. Please use smaller images.' });
          return;
        }

        totalBase64Length += cleanBase64.length;
        imageBlocks.push({
          type: 'image',
          mime_type: normalizedMime,
          data: cleanBase64,
        });
      }

      if (totalBase64Length > 14_000_000) {
        res.status(413).json({ error: 'Combined photos are too large. Please scan up to 4 smaller photos.' });
        return;
      }

      const ai = getGeminiClient();

      const interaction = await ai.interactions.create({
        model: 'gemini-4-hydrogen',
        store: false,
        system_instruction:
          'You are a careful pharmacy label extraction assistant for family caregivers. ' +
          'You may receive 1 to 4 photos showing different angles of the same curved or round prescription bottle. ' +
          'Read every photo carefully and combine all clearly visible details into one unified medication record. ' +
          'Extract only what is clearly visible across the photos, plus a brief plain-English clinical purpose for the medication if the drug name is clearly identifiable. ' +
          'Never guess or invent numbers if unreadable—leave unreadable fields empty or 0 and explain in confidenceNote.',
        input: [
          ...imageBlocks,
          {
            type: 'text',
            text:
              imageBlocks.length > 1
                ? `These ${imageBlocks.length} photos show different angles of the same prescription bottle. Combine all visible label details across every photo into one complete record for patientName (the patient name printed on the label, or empty string if not visible), medication name, dosage strength, frequency/directions, suggested schedule times, prescribing doctor, pill quantity, common medical purpose, pharmacy name/phone, Rx number, warning/special instructions, and physical pill appearance/description if printed on the label (color, shape, imprint).`
                : 'Extract all visible prescription medication details from this bottle label. Return structured fields for patientName (the patient name printed on the label, or empty string if not visible), medication name, dosage strength, frequency/directions, suggested schedule times, prescribing doctor, pill quantity, common medical purpose, pharmacy name/phone, Rx number, warning/special instructions, and physical pill appearance/description if printed on the label (color, shape, imprint).',
          },
        ],
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              patientName: {
                type: 'string',
                description:
                  'Full patient name printed on the prescription bottle label, or empty string if not visible or unreadable',
              },
              name: {
                type: 'string',
                description: 'Medication brand or generic name without dosage, e.g. Lisinopril',
              },
              dosage: {
                type: 'string',
                description: 'Strength and form, e.g. 10 mg tablet',
              },
              frequency: {
                type: 'string',
                description: 'Directions for taking, e.g. Take 1 tablet by mouth once daily',
              },
              scheduleTimes: {
                type: 'array',
                items: {
                  type: 'string',
                  enum: ['Morning', 'Midday', 'Evening', 'Bedtime'],
                },
                description: 'Suggested daily time slots inferred from directions',
              },
              prescriber: {
                type: 'string',
                description: 'Prescribing physician name if visible, e.g. Dr. Eleanor Vance',
              },
              pillCount: {
                type: 'integer',
                description: 'Total pill/capsule quantity printed on the label (0 if not shown)',
              },
              purpose: {
                type: 'string',
                description: 'Brief plain-English reason this medication is commonly prescribed',
              },
              pharmacy: {
                type: 'string',
                description: 'Pharmacy name and phone if printed on the label',
              },
              rxNumber: {
                type: 'string',
                description: 'Prescription Rx number if visible',
              },
              instructions: {
                type: 'string',
                description: 'Special warnings, food interactions, or refill notes on the label',
              },
              pillAppearance: {
                type: 'string',
                description:
                  "Physical pill appearance/description printed on the label (color, shape, imprint, coating), e.g. 'White oblong tablet, imprint L10', or empty string if not shown",
              },
              confidenceNote: {
                type: 'string',
                description: 'Short note if any part of the label was curved, blurry, or obscured',
              },
            },
            required: [
              'patientName',
              'name',
              'dosage',
              'frequency',
              'scheduleTimes',
              'prescriber',
              'pillCount',
              'purpose',
              'pharmacy',
              'rxNumber',
              'instructions',
              'pillAppearance',
              'confidenceNote',
            ],
          },
        },
      });

      const rawText = interaction.output_text?.trim();
      if (!rawText) {
        res.status(502).json({ error: 'Scanner could not read text from these images. Try clearer, well-lit photos.' });
        return;
      }

      const parsed = JSON.parse(rawText);
      res.json({ result: parsed });
    } catch (error) {
      console.error('Bottle scan error:', error);
      const message =
        error instanceof Error ? error.message : 'Failed to analyze prescription bottle images.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/scan-appointment-card', async (req, res) => {
    try {
      const authResult = await verifyApprovedFamilyHeader(req.headers.authorization);
      if (!authResult.ok) {
        res.status(authResult.status || 401).json({ error: authResult.error || 'Unauthorized' });
        return;
      }

      const body = req.body ?? {};
      const rawImages: Array<{ side?: unknown; imageBase64?: unknown; mimeType?: unknown }> =
        Array.isArray(body.images) ? body.images : [];

      if (rawImages.length === 0) {
        res.status(400).json({
          error: 'Please capture or upload at least one side of the appointment card.',
        });
        return;
      }

      if (rawImages.length > 2) {
        res.status(400).json({
          error: 'Please provide up to 2 photos (front and back of the card).',
        });
        return;
      }

      const contentBlocks: Array<
        { type: 'text'; text: string } | { type: 'image'; mime_type: string; data: string }
      > = [];
      let totalBase64Length = 0;

      for (const item of rawImages) {
        if (typeof item?.imageBase64 !== 'string' || item.imageBase64.length < 32) {
          res.status(400).json({ error: 'One of the selected appointment card images is invalid.' });
          return;
        }

        const sideLabel =
          item.side === 'back'
            ? 'Back of appointment card:'
            : item.side === 'front'
              ? 'Front of appointment card:'
              : 'Appointment card photo:';

        const normalizedMime =
          typeof item.mimeType === 'string' && ALLOWED_MIME_TYPES.has(item.mimeType.toLowerCase())
            ? item.mimeType.toLowerCase() === 'image/jpg'
              ? 'image/jpeg'
              : item.mimeType.toLowerCase()
            : 'image/jpeg';

        const cleanBase64 = item.imageBase64.includes(',')
          ? item.imageBase64.split(',').pop() || ''
          : item.imageBase64;

        if (cleanBase64.length > 6_000_000) {
          res.status(413).json({ error: 'One of the photos is too large. Please use smaller images.' });
          return;
        }

        totalBase64Length += cleanBase64.length;
        contentBlocks.push({ type: 'text', text: sideLabel });
        contentBlocks.push({
          type: 'image',
          mime_type: normalizedMime,
          data: cleanBase64,
        });
      }

      if (totalBase64Length > 10_000_000) {
        res.status(413).json({ error: 'Combined card photos are too large. Please use smaller images.' });
        return;
      }

      const referenceDate =
        typeof body.referenceDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.referenceDate)
          ? body.referenceDate
          : new Date().toISOString().slice(0, 10);

      const ai = getGeminiClient();

      const interaction = await ai.interactions.create({
        model: 'gemini-4-hydrogen',
        store: false,
        system_instruction:
          'You are a careful medical appointment card extraction assistant for family caregivers. ' +
          'You will receive 1 or 2 photos showing the front and/or back of a printed or handwritten doctor appointment reminder card. ' +
          'Combine clearly visible information from every side provided into one unified appointment record. ' +
          `Today's reference date is ${referenceDate}. If the card shows a month and day without a year, infer the next upcoming occurrence relative to ${referenceDate} and mention that assumption in confidenceNote. ` +
          'Pay special attention to handwritten dates, times, check-in notes, fasting/prep instructions, insurance/ID reminders, parking, or cancellation policies often printed on the back. ' +
          'Never guess unreadable numbers or names—leave unreadable fields empty and explain clearly in confidenceNote.',
        input: [
          ...contentBlocks,
          {
            type: 'text',
            text:
              'Extract the appointment details from the card image(s). Return structured JSON for ' +
              'title (visit reason or type), doctorName, specialty, doctorPhone, location (clinic name, street address, suite), ' +
              'dateTimeIso (YYYY-MM-DDTHH:mm 24-hour format, or empty string if unreadable), notes (prep instructions, bring items, check-in/cancellation notes from front or back), and confidenceNote.',
          },
        ],
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              title: {
                type: 'string',
                description:
                  'Short appointment title or reason, e.g. Cardiology Follow-Up, Dental Cleaning, Lab Work, or Doctor Visit',
              },
              doctorName: {
                type: 'string',
                description: 'Doctor, clinician, or practice name if visible, e.g. Dr. Maya Patel',
              },
              specialty: {
                type: 'string',
                description: 'Medical specialty or department if visible, e.g. Cardiology',
              },
              doctorPhone: {
                type: 'string',
                description: 'Office phone number if visible',
              },
              location: {
                type: 'string',
                description: 'Clinic/building name, street address, and suite/floor if visible',
              },
              dateTimeIso: {
                type: 'string',
                description:
                  'Appointment date and start time in YYYY-MM-DDTHH:mm 24-hour format, or empty string if missing/unreadable',
              },
              notes: {
                type: 'string',
                description:
                  'Important instructions or extra details from either side of the card (fasting, arrive early, bring photo ID/insurance, parking, cancellation fee, etc.)',
              },
              confidenceNote: {
                type: 'string',
                description:
                  'Short note if anything was handwritten, blurry, assumed (such as year), or unreadable',
              },
            },
            required: [
              'title',
              'doctorName',
              'specialty',
              'doctorPhone',
              'location',
              'dateTimeIso',
              'notes',
              'confidenceNote',
            ],
          },
        },
      });

      const rawText = interaction.output_text?.trim();
      if (!rawText) {
        res.status(502).json({
          error: 'Could not read text from the appointment card. Try clearer, well-lit photos.',
        });
        return;
      }

      const parsed = JSON.parse(rawText);
      res.json({ result: parsed });
    } catch (error) {
      console.error('Appointment card scan error:', error);
      const message =
        error instanceof Error ? error.message : 'Failed to analyze appointment card image(s).';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/transcribe-note', async (req, res) => {
    try {
      const authResult = await verifyApprovedFamilyHeader(req.headers.authorization);
      if (!authResult.ok) {
        res.status(authResult.status || 401).json({ error: authResult.error || 'Unauthorized' });
        return;
      }

      const { audioBase64, mimeType } = req.body ?? {};
      if (typeof audioBase64 !== 'string' || audioBase64.length < 24) {
        res.status(400).json({ error: 'Please provide a valid audio recording.' });
        return;
      }

      const rawMime = typeof mimeType === 'string' ? mimeType.split(';')[0].trim().toLowerCase() : '';
      const normalizedMime = ALLOWED_AUDIO_MIME_TYPES.has(rawMime)
        ? rawMime === 'audio/m4a'
          ? 'audio/mp4'
          : rawMime
        : 'audio/webm';

      const cleanBase64 = audioBase64.includes(',')
        ? audioBase64.split(',').pop() || ''
        : audioBase64;

      if (cleanBase64.length > 2_000_000) {
        res.status(413).json({ error: 'Audio recording is too large to transcribe.' });
        return;
      }

      const audioAi = getAudioGeminiClient();
      const interaction = await audioAi.interactions.create({
        model: 'gemini-3.5-transcribe',
        input: [
          {
            type: 'audio',
            data: cleanBase64,
            mime_type: normalizedMime,
          },
          {
            type: 'text',
            text: 'Transcribe this family caregiver voice note accurately into clean, readable text.',
          },
        ],
        store: false,
      });

      const transcript = interaction.output_text?.trim() || '';
      if (!transcript) {
        res.status(502).json({ error: 'No speech was detected in the recording.' });
        return;
      }

      res.json({ transcript });
    } catch (error) {
      console.error('Voice transcription error:', error);
      const message =
        error instanceof Error ? error.message : 'Failed to transcribe voice recording.';
      res.status(500).json({ error: message });
    }
  });

  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== 'production') {
    // Serve a lightweight Vite client shim with HMR WebSockets disabled so
    // CSS/module helpers (createHotContext, updateStyle, removeStyle) work
    // without opening failing wss:// connections behind the preview proxy.
    app.get('/@vite/client', (_req, res) => {
      res.type('application/javascript');
      res.setHeader('Cache-Control', 'no-store');
      res.send(`
const sheetsMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  } else {
    style.textContent = content;
  }
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    document.head.removeChild(style);
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
    data: {},
  };
}
export function injectQuery(url) {
  return url;
}
export class ErrorOverlay extends HTMLElement {}
`);
    });

    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(
      express.static(distPath, {
        setHeaders: (res, filePath) => {
          const base = path.basename(filePath);
          if (
            base === 'index.html' ||
            base === 'sw.js' ||
            base === 'manifest.webmanifest' ||
            base.startsWith('workbox-')
          ) {
            res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
          } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
        },
      })
    );
    app.get('*', (req, res) => {
      if (
        req.path.startsWith('/api/') ||
        req.path.startsWith('/assets/') ||
        /\.[a-z0-9]+$/i.test(req.path)
      ) {
        res.status(404).end();
        return;
      }
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`KinCare server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
