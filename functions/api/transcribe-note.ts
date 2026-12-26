import { GoogleGenAI } from '@google/genai';
import { verifyApprovedFamilyHeader } from '../_auth';

interface Env {
  GEMINI_API_KEY?: string;
}

interface PagesContext {
  request: Request;
  env: Env;
}

const ALLOWED_AUDIO_MIME_TYPES = new Set([
  'audio/webm',
  'audio/mp4',
  'audio/m4a',
  'audio/mpeg',
  'audio/mp3',
  'audio/ogg',
  'audio/wav',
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
      audioBase64?: unknown;
      mimeType?: unknown;
    };

    if (typeof body?.audioBase64 !== 'string' || body.audioBase64.length < 24) {
      return Response.json({ error: 'Please provide a valid audio recording.' }, { status: 400 });
    }

    const rawMime =
      typeof body.mimeType === 'string' ? body.mimeType.split(';')[0].trim().toLowerCase() : '';
    const normalizedMime = ALLOWED_AUDIO_MIME_TYPES.has(rawMime)
      ? rawMime === 'audio/m4a'
        ? 'audio/mp4'
        : rawMime
      : 'audio/webm';

    const cleanBase64 = body.audioBase64.includes(',')
      ? body.audioBase64.split(',').pop() || ''
      : body.audioBase64;

    if (cleanBase64.length > 2_000_000) {
      return Response.json(
        { error: 'Audio recording is too large to transcribe.' },
        { status: 413 }
      );
    }

    const audioAi = new GoogleGenAI({ apiKey, apiVersion: 'v1beta' });
    const interaction = await audioAi.interactions.create({
      model: 'gemini-3.5-transcribe',
      input: [
        { type: 'audio', data: cleanBase64, mime_type: normalizedMime },
        {
          type: 'text',
          text: 'Transcribe this family caregiver voice note accurately into clean, readable text.',
        },
      ],
      store: false,
    });

    const transcript = interaction.output_text?.trim() || '';
    if (!transcript) {
      return Response.json(
        { error: 'No speech was detected in the recording.' },
        { status: 502 }
      );
    }

    return Response.json({ transcript });
  } catch (error) {
    console.error('Voice transcription error:', error);
    const message =
      error instanceof Error ? error.message : 'Failed to transcribe voice recording.';
    return Response.json({ error: message }, { status: 500 });
  }
}
