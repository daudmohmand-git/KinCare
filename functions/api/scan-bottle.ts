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
      images?: Array<{ imageBase64?: unknown; mimeType?: unknown }>;
      imageBase64?: unknown;
      mimeType?: unknown;
    };

    const rawImages = Array.isArray(body?.images)
      ? body.images
      : typeof body?.imageBase64 === 'string'
        ? [{ imageBase64: body.imageBase64, mimeType: body.mimeType }]
        : [];

    if (rawImages.length === 0) {
      return Response.json(
        { error: 'Please provide at least one prescription bottle photo.' },
        { status: 400 }
      );
    }

    if (rawImages.length > 4) {
      return Response.json(
        { error: 'Please upload up to 4 photos per bottle scan.' },
        { status: 400 }
      );
    }

    const imageBlocks: Array<{ type: 'image'; mime_type: string; data: string }> = [];
    let totalBase64Length = 0;

    for (const item of rawImages) {
      if (typeof item?.imageBase64 !== 'string' || item.imageBase64.length < 32) {
        return Response.json(
          { error: 'One of the selected prescription bottle images is invalid.' },
          { status: 400 }
        );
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
        return Response.json(
          { error: 'One of the photos is too large. Please use smaller images.' },
          { status: 413 }
        );
      }

      totalBase64Length += cleanBase64.length;
      imageBlocks.push({
        type: 'image',
        mime_type: normalizedMime,
        data: cleanBase64,
      });
    }

    if (totalBase64Length > 14_000_000) {
      return Response.json(
        { error: 'Combined photos are too large. Please scan up to 4 smaller photos.' },
        { status: 413 }
      );
    }

    const ai = new GoogleGenAI({ apiKey });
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
            name: { type: 'string', description: 'Medication brand or generic name without dosage' },
            dosage: { type: 'string', description: 'Strength and form, e.g. 10 mg tablet' },
            frequency: { type: 'string', description: 'Directions for taking' },
            scheduleTimes: {
              type: 'array',
              items: { type: 'string', enum: ['Morning', 'Midday', 'Evening', 'Bedtime'] },
              description: 'Suggested daily time slots inferred from directions',
            },
            prescriber: { type: 'string', description: 'Prescribing physician name if visible' },
            pillCount: { type: 'integer', description: 'Total pill quantity (0 if not shown)' },
            purpose: { type: 'string', description: 'Brief plain-English medical purpose' },
            pharmacy: { type: 'string', description: 'Pharmacy name and phone if printed' },
            rxNumber: { type: 'string', description: 'Prescription Rx number if visible' },
            instructions: { type: 'string', description: 'Special warnings or instructions' },
            pillAppearance: {
              type: 'string',
              description: 'Physical pill description printed on label, or empty string',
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
      return Response.json(
        { error: 'Scanner could not read text from these images. Try clearer, well-lit photos.' },
        { status: 502 }
      );
    }

    return Response.json({ result: JSON.parse(rawText) });
  } catch (error) {
    console.error('Bottle scan error:', error);
    const message =
      error instanceof Error ? error.message : 'Failed to analyze prescription bottle images.';
    return Response.json({ error: message }, { status: 500 });
  }
}
