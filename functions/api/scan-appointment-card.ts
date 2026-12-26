import { GoogleGenAI } from '@google/genai';
import { verifyApprovedFamilyHeader } from '../_auth';

interface Env {
  GEMINI_API_KEY?: string;
}

interface PagesContext {
  request: Request;
  env: Env;
}

const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
]);

export async function onRequestPost(context: PagesContext): Promise<Response> {
  try {
    const authResult = await verifyApprovedFamilyHeader(
      context.request.headers.get('authorization')
    );
    if (!authResult.ok) {
      return Response.json(
        { error: authResult.error || 'Unauthorized' },
        { status: authResult.status || 401 }
      );
    }

    const apiKey = context.env.GEMINI_API_KEY;
    if (!apiKey) {
      return Response.json(
        { error: 'GEMINI_API_KEY is not configured in Cloudflare Pages environment variables.' },
        { status: 500 }
      );
    }

    const body = (await context.request.json()) as {
      images?: Array<{ side?: unknown; imageBase64?: unknown; mimeType?: unknown }>;
      referenceDate?: unknown;
    };

    const rawImages = Array.isArray(body?.images) ? body.images : [];
    if (rawImages.length === 0) {
      return Response.json(
        { error: 'Please capture or upload at least one side of the appointment card.' },
        { status: 400 }
      );
    }

    if (rawImages.length > 2) {
      return Response.json(
        { error: 'Please provide up to 2 photos (front and back of the card).' },
        { status: 400 }
      );
    }

    const contentBlocks: Array<
      { type: 'text'; text: string } | { type: 'image'; mime_type: string; data: string }
    > = [];
    let totalBase64Length = 0;

    for (const item of rawImages) {
      if (typeof item?.imageBase64 !== 'string' || item.imageBase64.length < 32) {
        return Response.json(
          { error: 'One of the selected appointment card images is invalid.' },
          { status: 400 }
        );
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
        return Response.json(
          { error: 'One of the photos is too large. Please use smaller images.' },
          { status: 413 }
        );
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
      return Response.json(
        { error: 'Combined card photos are too large. Please use smaller images.' },
        { status: 413 }
      );
    }

    const referenceDate =
      typeof body?.referenceDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.referenceDate)
        ? body.referenceDate
        : new Date().toISOString().slice(0, 10);

    const ai = new GoogleGenAI({ apiKey });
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
            title: { type: 'string' },
            doctorName: { type: 'string' },
            specialty: { type: 'string' },
            doctorPhone: { type: 'string' },
            location: { type: 'string' },
            dateTimeIso: { type: 'string' },
            notes: { type: 'string' },
            confidenceNote: { type: 'string' },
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
      return Response.json(
        { error: 'Could not read text from the appointment card. Try clearer, well-lit photos.' },
        { status: 502 }
      );
    }

    return Response.json({ result: JSON.parse(rawText) });
  } catch (error) {
    console.error('Appointment card scan error:', error);
    const message =
      error instanceof Error ? error.message : 'Failed to analyze appointment card image(s).';
    return Response.json({ error: message }, { status: 500 });
  }
}
