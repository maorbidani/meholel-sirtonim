import type { IncomingMessage, ServerResponse } from 'http';
import { GoogleGenAI, Type, ThinkingLevel } from '@google/genai';

type JsonCapableRequest = IncomingMessage & {
  body?: unknown;
  method?: string;
};

type JsonCapableResponse = ServerResponse & {
  status?: (code: number) => JsonCapableResponse;
  json?: (data: unknown) => void;
};

async function readJsonBody(req: JsonCapableRequest): Promise<Record<string, unknown>> {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    return req.body as Record<string, unknown>;
  }
  if (typeof req.body === 'string' && req.body.trim()) {
    return JSON.parse(req.body) as Record<string, unknown>;
  }
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  return JSON.parse(raw) as Record<string, unknown>;
}

function sendJson(res: JsonCapableResponse, statusCode: number, payload: unknown) {
  if (typeof res.status === 'function' && typeof res.json === 'function') {
    const target = res.status(statusCode);
    if (typeof target.json === 'function') {
      target.json(payload);
      return;
    }
  }
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

export function createApiHandler(
  fn: (body: Record<string, unknown>) => Promise<unknown>
) {
  return async (req: JsonCapableRequest, res: JsonCapableResponse) => {
    if (req.method !== 'POST') {
      sendJson(res, 405, { error: 'Method Not Allowed' });
      return;
    }
    try {
      const body = await readJsonBody(req);
      const result = await fn(body);
      sendJson(res, 200, result);
    } catch (err: unknown) {
      console.error('API Error:', err);
      const typedErr = err as Error & { statusCode?: number };
      const statusCode =
        typeof typedErr?.statusCode === 'number' ? typedErr.statusCode : 500;
      const message =
        err instanceof Error ? err.message : 'שגיאה בעיבוד הבקשה בשרת';
      sendJson(res, statusCode, { error: message });
    }
  };
}

function getAiClient(): GoogleGenAI {
  const rawKey =
    process.env.GEMINI_API_KEY ||
    process.env.GOOGLE_API_KEY ||
    process.env.GOOGLE_GENERATIVE_AI_API_KEY ||
    '';
  const apiKey = rawKey.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('מפתח GEMINI_API_KEY חסר או לא הוגדר במשתני הסביבה בשרת.');
  }
  return new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function isHardQuotaError(msg: string): boolean {
  const lower = msg.toLowerCase();
  return (
    lower.includes('limit: 0') ||
    lower.includes('quota exceeded') ||
    lower.includes('billing') ||
    lower.includes('api_key_invalid') ||
    lower.includes('permission_denied')
  );
}

function isSameModelRetryable(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  if (isHardQuotaError(msg) || msg.includes('TIMEOUT')) {
    return false;
  }
  return (
    msg.includes('503') ||
    msg.includes('UNAVAILABLE') ||
    msg.includes('high demand') ||
    msg.includes('429') ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('DEADLINE_EXCEEDED')
  );
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  if (!timeoutMs || timeoutMs <= 0) return promise;
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`TIMEOUT: ${label} exceeded ${timeoutMs}ms`));
    }, timeoutMs);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

interface RetryFallbackOptions {
  maxRetriesPerModel?: number;
  primaryAttemptTimeoutMs?: number;
  perAttemptTimeoutMs?: number;
  maxTotalMs?: number;
  baseBackoffMs?: number;
}

/**
 * Retries a model call up to 3 times with increasing backoff on fast 503/UNAVAILABLE errors.
 * Immediately cascades to the next fallback model on hard quota limits, 404/400, or slow timeouts
 * so serverless platforms (e.g. Vercel) do not hit 504 Gateway Timeout.
 */
async function callWithRetryAndFallback<T>(
  models: string[],
  invoke: (model: string) => Promise<T>,
  options: RetryFallbackOptions = {}
): Promise<{ result: T; modelUsed: string; fallbackUsed: boolean }> {
  const maxRetries = options.maxRetriesPerModel ?? 3;
  const perAttemptTimeoutMs = options.perAttemptTimeoutMs ?? 8000;
  const maxTotalMs = options.maxTotalMs ?? 24000;
  const baseBackoffMs = options.baseBackoffMs ?? 300;

  const startedAt = Date.now();
  const errorSummaries: string[] = [];
  let lastError: unknown;

  for (let mIdx = 0; mIdx < models.length; mIdx++) {
    const model = models[mIdx];
    const hasFallback = mIdx < models.length - 1;

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      const elapsedTotal = Date.now() - startedAt;
      if (hasFallback && elapsedTotal > maxTotalMs * 0.72 && attempt > 1) {
        errorSummaries.push(`${model}: skipped remaining retries to preserve fallback budget`);
        break;
      }

      const attemptStarted = Date.now();
      try {
        const isPrimary = mIdx === 0 && hasFallback;
        const remainingBudget = Math.max(4000, maxTotalMs - elapsedTotal);
        const primaryCap = options.primaryAttemptTimeoutMs ?? 4500;
        const attemptLimit = isPrimary
          ? Math.min(primaryCap, Math.max(3000, remainingBudget - 4000))
          : Math.min(perAttemptTimeoutMs, remainingBudget);

        const result = await withTimeout(invoke(model), attemptLimit, model);
        return {
          result,
          modelUsed: model,
          fallbackUsed: mIdx > 0,
        };
      } catch (err: unknown) {
        lastError = err;
        const msg = err instanceof Error ? err.message : String(err);
        const attemptMs = Date.now() - attemptStarted;
        console.warn(
          `[Gemini] model=${model} attempt=${attempt}/${maxRetries} (${attemptMs}ms) failed: ${msg.slice(0, 200)}`
        );

        if (msg.includes('API_KEY_INVALID') || msg.includes('PERMISSION_DENIED')) {
          throw err;
        }

        // If a slow attempt took >3.5s and a fallback exists, cascade immediately instead of timing out Vercel
        if (hasFallback && attemptMs > 3500) {
          errorSummaries.push(`${model}: ${msg.slice(0, 120)}`);
          break;
        }

        if (!isSameModelRetryable(err)) {
          errorSummaries.push(`${model}: ${msg.slice(0, 140)}`);
          break;
        }

        if (attempt < maxRetries) {
          const delayMs = baseBackoffMs * Math.pow(2, attempt - 1);
          await new Promise((r) => setTimeout(r, delayMs));
        } else {
          errorSummaries.push(`${model} (after ${maxRetries} retries): ${msg.slice(0, 140)}`);
        }
      }
    }
  }

  if (errorSummaries.length > 0) {
    throw new Error(errorSummaries.join(' || '));
  }
  throw lastError;
}

const VOICE_MAP: Record<
  string,
  { voiceName: 'Charon' | 'Kore' | 'Puck' | 'Fenrir'; style: string }
> = {
  dramatic_deep: {
    voiceName: 'Fenrir',
    style: 'Deep, resonant, very authoritative, bold dramatic documentary trailer baritone voice',
  },
  calm_male: {
    voiceName: 'Charon',
    style: 'Calm, authoritative, warm documentary male narrator with measured clear pacing',
  },
  warm_female: {
    voiceName: 'Kore',
    style: 'Warm, articulate, engaging editorial female narrator with crisp natural rhythm',
  },
  energetic_narrator: {
    voiceName: 'Puck',
    style: 'Dynamic, energetic, upbeat social-video storyteller with engaging momentum',
  },
};

const VISUAL_STYLE_DESCRIPTIONS: Record<string, string> = {
  cinematic_realism:
    'Cinematic Realism — dramatic chiaroscuro lighting, rich atmospheric depth, expressive human characters and historical or modern real-world settings, layered horizon haze, warm-to-deep shadows',
  minimalist_editorial:
    'Figurative Editorial Illustration — expressive stylized human figures, recognizable narrative environments, bold New Yorker / Monocle magazine illustration style, crisp negative space, rich storytelling silhouettes',
  warm_watercolor:
    'Warm Watercolor — soft organic layered washes, recognizable characters, landscapes, animals, and sunlit scenes with translucent pigment overlaps and warm paper tone',
  modern_3d:
    'Stylized 3D Story Art — clean sculpted figurative characters, expressive silhouettes, architectural and natural environments with soft studio rim lighting and ambient occlusion — strictly narrative scenes, never abstract geometric shapes',
};

function sanitizeSvg(rawSvg: string, width: number, height: number): string {
  let svg = rawSvg.trim();
  const startIdx = svg.indexOf('<svg');
  const endIdx = svg.lastIndexOf('</svg>');
  if (startIdx === -1 || endIdx === -1) {
    throw new Error('SVG markup missing root <svg> tags');
  }
  svg = svg.slice(startIdx, endIdx + 6);

  // Remove unsafe or non-XML content
  svg = svg.replace(/<!--[\s\S]*?-->/g, '');
  svg = svg.replace(/<script[\s\S]*?<\/script>/gi, '');
  svg = svg.replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '');
  svg = svg.replace(/\son[a-z]+\s*=\s*(['"])[\s\S]*?\1/gi, '');
  svg = svg.replace(/\son[a-z]+\s*=\s*[^\s>]+/gi, '');
  svg = svg.replace(/javascript:/gi, '');
  svg = svg.replace(/<image[^>]*>/gi, '');
  // Strip external URLs EXCEPT standard W3C SVG/XLink namespace URIs
  svg = svg.replace(
    /https?:\/\/(?!www\.w3\.org\/2000\/svg|www\.w3\.org\/1999\/xlink)[^"'\s)]+/gi,
    ''
  );

  // Escape any unescaped bare ampersands for strict XML SVG image loading
  svg = svg.replace(
    /&(?!amp;|lt;|gt;|quot;|apos;|#\d+;|#x[0-9a-fA-F]+;)/g,
    '&amp;'
  );

  const openTagEnd = svg.indexOf('>');
  if (openTagEnd === -1) {
    throw new Error('Malformed <svg> opening tag');
  }
  let openTag = svg.slice(0, openTagEnd + 1);
  const rest = svg.slice(openTagEnd + 1);

  if (/\bxmlns="[^"]*"/i.test(openTag)) {
    openTag = openTag.replace(/\bxmlns="[^"]*"/i, 'xmlns="http://www.w3.org/2000/svg"');
  } else {
    openTag = openTag.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"');
  }
  if (!/\bviewBox=/.test(openTag)) {
    openTag = openTag.replace('<svg', `<svg viewBox="0 0 ${width} ${height}"`);
  }
  if (/\bwidth=/.test(openTag)) {
    openTag = openTag.replace(/\bwidth="[^"]*"/i, `width="${width}"`);
  } else {
    openTag = openTag.replace('<svg', `<svg width="${width}"`);
  }
  if (/\bheight=/.test(openTag)) {
    openTag = openTag.replace(/\bheight="[^"]*"/i, `height="${height}"`);
  } else {
    openTag = openTag.replace('<svg', `<svg height="${height}"`);
  }

  return openTag + rest;
}

function buildFallbackSvg(
  width: number,
  height: number,
  palette: string[],
  seed: number
): string {
  const c1 = palette[0] || '#0F172A';
  const c2 = palette[1] || '#1E3A5F';
  const c3 = palette[2] || '#059669';
  const cx = Math.round(width * (0.28 + ((seed * 19) % 44) / 100));
  const cy = Math.round(height * (0.24 + ((seed * 23) % 28) / 100));
  const sunR = Math.round(width * 0.14);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">
    <defs>
      <linearGradient id="bg${seed}" x1="0" y1="0" x2="0.2" y2="1">
        <stop offset="0%" stop-color="${c1}" />
        <stop offset="55%" stop-color="${c2}" />
        <stop offset="100%" stop-color="#070B14" />
      </linearGradient>
      <radialGradient id="glow${seed}" cx="50%" cy="45%" r="55%">
        <stop offset="0%" stop-color="${c3}" stop-opacity="0.52" />
        <stop offset="100%" stop-color="${c3}" stop-opacity="0" />
      </radialGradient>
    </defs>
    <rect width="${width}" height="${height}" fill="url(#bg${seed})" />
    <circle cx="${cx}" cy="${cy}" r="${Math.round(width * 0.5)}" fill="url(#glow${seed})" />
    <circle cx="${cx}" cy="${cy}" r="${sunR}" fill="${c3}" opacity="0.28" />
    <path d="M0 ${Math.round(height * 0.58)} Q ${Math.round(width * 0.35)} ${Math.round(height * 0.48)} ${width} ${Math.round(height * 0.56)} L ${width} ${height} L 0 ${height} Z" fill="${c2}" opacity="0.45" />
    <path d="M0 ${Math.round(height * 0.68)} Q ${Math.round(width * 0.6)} ${Math.round(height * 0.56)} ${width} ${Math.round(height * 0.66)} L ${width} ${height} L 0 ${height} Z" fill="${c1}" opacity="0.72" />
    <path d="M0 ${Math.round(height * 0.78)} Q ${Math.round(width * 0.42)} ${Math.round(height * 0.71)} ${width} ${Math.round(height * 0.81)} L ${width} ${height} L 0 ${height} Z" fill="#050811" opacity="0.9" />
  </svg>`;
}

/**
 * Ensures raw L16 PCM (from Gemini 2.5 preview TTS) has a valid 44-byte WAV RIFF header.
 */
function ensureWavFormat(audioBuffer: Buffer, mimeType: string): { buffer: Buffer; mimeType: string } {
  const isAlreadyWav =
    audioBuffer.length >= 12 &&
    audioBuffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    audioBuffer.subarray(8, 12).toString('ascii') === 'WAVE';

  if (isAlreadyWav) {
    return { buffer: audioBuffer, mimeType: 'audio/wav' };
  }

  // Extract sample rate if specified in e.g. "audio/L16;codec=pcm;rate=24000"
  const rateMatch = /rate=(\d+)/i.exec(mimeType);
  const sampleRate = rateMatch ? Number(rateMatch[1]) : 24000;
  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = (sampleRate * numChannels * bitsPerSample) / 8;
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const dataSize = audioBuffer.length;

  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + dataSize, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16); // PCM chunk size
  header.writeUInt16LE(1, 20); // PCM format
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36);
  header.writeUInt32LE(dataSize, 40);

  return {
    buffer: Buffer.concat([header, audioBuffer]),
    mimeType: 'audio/wav',
  };
}

export async function generateScriptFromArticle(body: Record<string, unknown>) {
  const { article, aspectRatio, voiceStyle, visualStyle, fastMode } = body;
  if (typeof article !== 'string' || article.trim().length < 40) {
    const err = new Error(
      'אנא הזינו מאמר בעברית באורך של לפחות 40 תווים כדי ליצור תסריט איכותי.'
    ) as Error & { statusCode?: number };
    err.statusCode = 400;
    throw err;
  }

  const boundedArticle = article.trim().slice(0, 25000);
  const chosenVisual =
    VISUAL_STYLE_DESCRIPTIONS[String(visualStyle)] ??
    VISUAL_STYLE_DESCRIPTIONS.cinematic_realism;
  const chosenVoice = String(voiceStyle || 'dramatic_deep');
  const chosenRatio = aspectRatio === '1:1' ? '1:1' : '9:16';

  const ai = getAiClient();

  const voiceGuidance =
    chosenVoice === 'dramatic_deep'
      ? 'Use short, bold, cinematic documentary sentences with commanding dramatic cadence and impactful pauses suited for a deep, authoritative baritone narrator.'
      : 'Use crisp, natural, engaging spoken English suited for editorial video narration.';

  const systemInstruction = `You are a senior documentary scriptwriter, visual director, and bilingual Hebrew-English localization editor for short-form social video.
Your job is to transform a Hebrew article into an engaging, natural-sounding English video narration script optimized for WhatsApp sharing (under 3 minutes total audio).

CRITICAL CONSTRAINTS:
1. Total English word count across ALL scenes MUST be between 170 and 300 words (strictly capped at 350 words max so narration stays crisp and under 2.5 minutes). ${voiceGuidance}
2. Break the narration into 8 to 12 sequential scenes (aim for 8-10 scenes for shorter articles, 10-12 for longer articles). Each scene should have 16 to 28 spoken English words.
3. For each scene, craft a concrete, FIGURATIVE, LITERAL 'image_prompt' in English matching the chosen visual style (${chosenVisual}) and suited for ${chosenRatio} framing:
   - Depict the EXACT people, historical/biblical figures, animals, objects, and physical places mentioned or implied in that scene (for example: if the scene mentions Jacob sending angels/messengers to meet Esau, describe Jacob as a bearded traveler in ancient robes standing on a sunlit desert ridge sending luminous winged messengers toward a distant canyon where Esau and his riders wait; if it mentions letting go of heavy thoughts or fear, show a person walking down a mountain path opening their hands as dark storm clouds part into golden dawn light).
   - STRICTLY FORBIDDEN in 'image_prompt': abstract geometric shapes, floating cubes, hexagons, polyhedra, generic icons, glowing orbs alone, or conceptual diagrams. Every scene MUST show recognizable figurative subjects and real environments.
   - Maintain a cohesive color palette and mood across every scene. Do not ask for text or words inside the image.
4. For each scene, provide 'word_pairs': an ordered array of { "en": string, "he": string } objects covering EVERY spoken word in 'english_narration' in exact English spoken order!
   - Keep 'word_pairs' compact (pair 1-2 short English function words together naturally like "in the", "of our", "to let go" when Hebrew uses one word/prefix) while covering 100% of 'english_narration' in exact order.
   - Each item's 'he' MUST be the natural contextual Hebrew translation of that phrase in context, so reading the sequence of 'he' items in RTL order forms smooth, natural, idiomatic Hebrew subtitles! Include natural punctuation attached cleanly to the corresponding Hebrew word.
5. Provide 'video_title_he': a crisp 3-7 word Hebrew title summarizing the video.
6. Provide 'color_palette': an array of 3 cohesive hex color codes (e.g. ["#0F172A", "#1E3A5F", "#EAB308"]) unifying the scenes visually.`;

  const textModels = fastMode
    ? ['gemini-3.1-flash-lite', 'gemini-2.5-flash']
    : ['gemini-4-hydrogen', 'gemini-3.1-flash-lite', 'gemini-2.5-flash'];

  const { result: response, modelUsed, fallbackUsed } = await callWithRetryAndFallback(
    textModels,
    (model) => {
      const supportsThinkingLevel =
        model.startsWith('gemini-4') || model.startsWith('gemini-3');
      return ai.models.generateContent({
        model,
        contents: `Please adapt the following Hebrew article into a ${chosenRatio} video script narrated in English (${chosenVoice} voice style) with ${chosenVisual} visuals:\n\n${boundedArticle}`,
        config: {
          systemInstruction,
          ...(supportsThinkingLevel
            ? { thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL } }
            : {}),
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              video_title_he: {
                type: Type.STRING,
                description: 'Short Hebrew title for the video.',
              },
              color_palette: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: '3 cohesive hex colors for the visual series.',
              },
              scenes: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    scene_id: { type: Type.INTEGER },
                    english_narration: { type: Type.STRING },
                    image_prompt: { type: Type.STRING },
                    word_pairs: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          en: { type: Type.STRING },
                          he: { type: Type.STRING },
                        },
                        required: ['en', 'he'],
                      },
                    },
                  },
                  required: ['scene_id', 'english_narration', 'image_prompt', 'word_pairs'],
                },
              },
            },
            required: ['video_title_he', 'color_palette', 'scenes'],
          },
        },
      });
    },
    {
      maxRetriesPerModel: fastMode ? 2 : 3,
      primaryAttemptTimeoutMs: fastMode ? 8500 : 4500,
      perAttemptTimeoutMs: 14000,
      maxTotalMs: 25000,
    }
  );

  const parsed = JSON.parse((response.text ?? '{}').trim());
  if (!Array.isArray(parsed.scenes) || parsed.scenes.length === 0) {
    throw new Error('המודל לא החזיר סצנות תקינות.');
  }

  const totalWords = parsed.scenes.reduce((acc: number, s: { english_narration?: string }) => {
    const count = (s.english_narration || '').trim().split(/\s+/).filter(Boolean).length;
    return acc + count;
  }, 0);

  return {
    video_title_he: parsed.video_title_he || 'סרטון מאמר לוואטסאפ',
    color_palette:
      Array.isArray(parsed.color_palette) && parsed.color_palette.length >= 3
        ? parsed.color_palette.slice(0, 3)
        : ['#0F172A', '#1E3A5F', '#10B981'],
    total_english_words: totalWords,
    model_used: modelUsed,
    fallback_used: fallbackUsed,
    scenes: parsed.scenes,
  };
}

export async function generateSceneVisual(body: Record<string, unknown>) {
  const {
    sceneId,
    imagePrompt,
    visualStyle,
    aspectRatio,
    colorPalette,
    sceneIndex,
    totalScenes,
    skipRaster,
    fastMode,
  } = body;

  if (typeof imagePrompt !== 'string' || !imagePrompt.trim()) {
    const err = new Error('Missing imagePrompt') as Error & { statusCode?: number };
    err.statusCode = 400;
    throw err;
  }

  const chosenRatio = aspectRatio === '1:1' ? '1:1' : '9:16';
  const width = 1080;
  const height = chosenRatio === '1:1' ? 1080 : 1920;
  const styleDesc =
    VISUAL_STYLE_DESCRIPTIONS[String(visualStyle)] ??
    VISUAL_STYLE_DESCRIPTIONS.cinematic_realism;
  const palette =
    Array.isArray(colorPalette) && colorPalette.length >= 3
      ? colorPalette.slice(0, 3).map(String)
      : ['#0F172A', '#1E3A5F', '#059669'];

  const ai = getAiClient();
  let rasterUnavailable = Boolean(skipRaster || fastMode);

  // Attempt 1: Native image generation (gemini-2.5-flash-image)
  if (!rasterUnavailable) {
    try {
      const imagePromptText = `Figurative, literal narrative scene depicting real recognizable characters and setting: ${imagePrompt}. Visual style: ${styleDesc}. Cohesive color palette: ${palette.join(', ')}. Never use abstract geometric shapes, hexagons, or floating cubes. Leave the lower 20% slightly calmer/darker for crisp subtitle readability. No text, letters, or watermarks inside the image.`;
      const { result: imgRes, modelUsed } = await callWithRetryAndFallback(
        ['gemini-2.5-flash-image'],
        (model) =>
          ai.models.generateContent({
            model,
            contents: { parts: [{ text: imagePromptText }] },
            config: {
              imageConfig: {
                aspectRatio: chosenRatio,
              },
            },
          }),
        {
          maxRetriesPerModel: 1,
          perAttemptTimeoutMs: 5000,
          maxTotalMs: 5500,
        }
      );

      for (const part of imgRes.candidates?.[0]?.content?.parts ?? []) {
        if (part.inlineData?.data) {
          const mime = part.inlineData.mimeType ?? 'image/png';
          return {
            visualUrl: `data:${mime};base64,${part.inlineData.data}`,
            modelUsed,
            rasterUnavailable: false,
          };
        }
      }
    } catch (imgErr) {
      rasterUnavailable = true;
      console.warn(
        `Raster image generation unavailable for scene ${sceneId}, falling back to SVG:`,
        imgErr instanceof Error ? imgErr.message.slice(0, 160) : imgErr
      );
    }
  }

  // Fallback chain: rich, detailed figurative multi-layered SVG across text models
  const sid = Number(sceneId || 1);
  const svgPrompt = `Create a vivid, figurative narrative SVG editorial illustration for Scene ${Number(sceneIndex ?? 0) + 1} of ${Number(totalScenes ?? 12)}.

Canvas: viewBox="0 0 ${width} ${height}" width="${width}" height="${height}".
Style: ${styleDesc}.
Palette (add warm highlights, skin/cloth tones, golden rim light, deep shadows): ${palette.join(', ')}.
Scene to Illustrate FIGURATIVELY: ${imagePrompt}

CRITICAL LAYERED ANIMATION STRUCTURE:
Group ALL visual elements inside 4 exact top-level <g> layers (after <defs>) so each layer can animate independently in 2.5D parallax:
1. <g id="s${sid}_bg">: Atmospheric sky gradient, sun/moon radial glow, stars, and distant mountains/horizon.
2. <g id="s${sid}_mid">: Midground environment (rolling dunes, trees, tents, stone paths, buildings, clouds, diagonal translucent light rays).
3. <g id="s${sid}_subject">: Main storytelling characters, people, travelers, angels, animals, or focal props clearly framed in y = 180 to ${Math.round(height * 0.72)} with layered robes/cloaks, heads, arms, staffs/wings, and expressive rim highlights.
4. <g id="s${sid}_fx">: Foreground floating elements (birds/butterflies/angels in sky, drifting dust/wind lines, foreground silhouette branches) keeping bottom 24% dark/calm for subtitles.

STRICT RULES:
- FIGURATIVE CHARACTERS & REAL SETTING ONLY: NO abstract hexagons, cubes, diamonds, or generic geometric shapes!
- Include 16 to 24 clean, bold SVG shapes total with concise integer coordinates.
- VALID XML: close every tag, no unescaped &, NO <text>, <tspan>, <image>, external URLs, or <script>. Prefix all IDs with "s${sid}_".
- Return JSON with field "svg_markup".`;

  try {
    const svgModels = fastMode
      ? ['gemini-3.1-flash-lite', 'gemini-2.5-flash']
      : ['gemini-4-hydrogen', 'gemini-3.1-flash-lite', 'gemini-2.5-flash'];

    const { result: svgRes, modelUsed } = await callWithRetryAndFallback(
      svgModels,
      (model) => {
        const supportsThinkingLevel =
          model.startsWith('gemini-4') || model.startsWith('gemini-3');
        return ai.models.generateContent({
          model,
          contents: svgPrompt,
          config: {
            ...(supportsThinkingLevel
              ? { thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL } }
              : {}),
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                svg_markup: { type: Type.STRING },
              },
              required: ['svg_markup'],
            },
          },
        });
      },
      {
        maxRetriesPerModel: fastMode ? 2 : 3,
        primaryAttemptTimeoutMs: fastMode ? 8000 : 4500,
        perAttemptTimeoutMs: 11000,
        maxTotalMs: 22000,
      }
    );

    const rawText = (svgRes.text ?? '').trim();
    let candidateSvg = '';
    try {
      const parsed = JSON.parse(rawText);
      candidateSvg = parsed.svg_markup || '';
    } catch {
      candidateSvg = rawText;
    }
    const cleanSvg = sanitizeSvg(candidateSvg, width, height);
    return {
      visualUrl: `data:image/svg+xml;base64,${Buffer.from(cleanSvg, 'utf8').toString('base64')}`,
      modelUsed: `${modelUsed} (SVG)`,
      rasterUnavailable,
    };
  } catch (innerErr) {
    const errMsg = innerErr instanceof Error ? innerErr.message : String(innerErr);
    console.warn(`Scene ${sceneId} SVG generation fell back to procedural:`, errMsg);
    const fallbackSvg = buildFallbackSvg(width, height, palette, Number(sceneId || 1));
    return {
      visualUrl: `data:image/svg+xml;base64,${Buffer.from(fallbackSvg, 'utf8').toString('base64')}`,
      modelUsed: 'procedural-fallback-svg',
      rasterUnavailable,
      fallbackReason: errMsg.slice(0, 200),
    };
  }
}

export async function generateSceneAudio(body: Record<string, unknown>) {
  const { text, voiceStyle, fastMode } = body;
  if (typeof text !== 'string' || !text.trim()) {
    const err = new Error('Missing narration text') as Error & { statusCode?: number };
    err.statusCode = 400;
    throw err;
  }

  const voiceConfig = VOICE_MAP[String(voiceStyle)] ?? VOICE_MAP.dramatic_deep;
  const ai = getAiClient();

  const ttsAttempts: Array<{ model: string; useSpeechConfig: boolean }> = fastMode
    ? [
        { model: 'gemini-2.5-flash-preview-tts', useSpeechConfig: true },
        { model: 'gemini-3.8-flash-lite-tts', useSpeechConfig: true },
        { model: 'gemini-2.5-flash-preview-tts', useSpeechConfig: false },
      ]
    : [
        { model: 'gemini-3.8-flash-lite-tts', useSpeechConfig: true },
        { model: 'gemini-3.8-flash-tts', useSpeechConfig: true },
        { model: 'gemini-2.5-flash-preview-tts', useSpeechConfig: true },
        { model: 'gemini-3.8-flash-lite-tts', useSpeechConfig: false },
        { model: 'gemini-2.5-flash-preview-tts', useSpeechConfig: false },
      ];

  const attemptKeys = ttsAttempts.map(
    (a) => `${a.model}${a.useSpeechConfig ? '' : ' (basic)'}`
  );

  const { result: response, modelUsed } = await callWithRetryAndFallback(
    attemptKeys,
    (key) => {
      const idx = attemptKeys.indexOf(key);
      const spec = ttsAttempts[Math.max(0, idx)];
      return ai.models.generateContent({
        model: spec.model,
        contents: [
          {
            role: 'user',
            parts: [
              {
                // Send ONLY the narration text so TTS never reads prompt instructions out loud
                text: text.trim(),
              },
            ],
          },
        ],
        config: {
          responseModalities: ['AUDIO'],
          ...(spec.useSpeechConfig
            ? {
                speechConfig: {
                  voiceConfig: {
                    prebuiltVoiceConfig: { voiceName: voiceConfig.voiceName },
                  },
                },
              }
            : {}),
        },
      });
    },
    {
      maxRetriesPerModel: fastMode ? 2 : 3,
      primaryAttemptTimeoutMs: fastMode ? 8000 : 5000,
      perAttemptTimeoutMs: 12000,
      maxTotalMs: 24000,
    }
  );

  const parts = response.candidates?.[0]?.content?.parts ?? [];
  const audioPart = parts.find((p) => p.inlineData?.data);
  const rawBase64 = audioPart?.inlineData?.data;
  const rawMime = audioPart?.inlineData?.mimeType || 'audio/wav';

  if (!rawBase64) {
    throw new Error('מודל הקריינות לא החזיר אודיו עבור הסצנה.');
  }

  // Ensure WAV header is present (gemini-2.5-flash-preview-tts returns raw L16 PCM)
  const rawBytes = Buffer.from(rawBase64, 'base64');
  const wav = ensureWavFormat(rawBytes, rawMime);

  return {
    audioBase64: wav.buffer.toString('base64'),
    mimeType: wav.mimeType,
    modelUsed,
  };
}
