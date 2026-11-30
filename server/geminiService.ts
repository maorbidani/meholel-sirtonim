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
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function isRetryableOverloadOrQuota(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return (
    msg.includes('503') ||
    msg.includes('UNAVAILABLE') ||
    msg.includes('high demand') ||
    msg.includes('429') ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('DEADLINE_EXCEEDED') ||
    msg.includes('404') ||
    msg.includes('NOT_FOUND')
  );
}

/**
 * Retries a model call up to 3 times with increasing backoff on 503/UNAVAILABLE/429.
 * If all attempts on the primary model fail, automatically cascades through fallback models.
 */
async function callWithRetryAndFallback<T>(
  models: string[],
  invoke: (model: string) => Promise<T>
): Promise<{ result: T; modelUsed: string; fallbackUsed: boolean }> {
  let lastError: unknown;

  for (let mIdx = 0; mIdx < models.length; mIdx++) {
    const model = models[mIdx];
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const result = await invoke(model);
        return {
          result,
          modelUsed: model,
          fallbackUsed: mIdx > 0,
        };
      } catch (err: unknown) {
        lastError = err;
        const msg = err instanceof Error ? err.message : String(err);
        console.warn(
          `[Gemini] model=${model} attempt=${attempt}/3 failed: ${msg.slice(0, 180)}`
        );

        const retryable = isRetryableOverloadOrQuota(err);
        if (!retryable) {
          // Non-transient error (e.g. invalid API key 403/400) -> stop immediately
          if (msg.includes('API_KEY_INVALID') || msg.includes('PERMISSION_DENIED')) {
            throw err;
          }
          // Otherwise break to next fallback model
          break;
        }

        // Wait with increasing delay before next retry (650ms, 1300ms)
        if (attempt < 3) {
          const delayMs = 650 * Math.pow(2, attempt - 1);
          await new Promise((r) => setTimeout(r, delayMs));
        }
      }
    }
  }

  throw lastError;
}

const VOICE_MAP: Record<
  string,
  { voiceName: 'Charon' | 'Kore' | 'Puck'; style: string }
> = {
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
    'Cinematic Realism — dramatic chiaroscuro lighting, rich atmospheric depth, filmic silhouettes, layered horizon haze, architectural framing, subtle warm-to-deep shadows',
  minimalist_editorial:
    'Minimalist Editorial Illustration — bold clean geometric shapes, refined New Yorker / Monocle magazine vector composition, crisp negative space, flat tonal planes with subtle grain',
  warm_watercolor:
    'Warm Watercolor — soft organic layered washes, translucent pigment overlaps, delicate botanical/organic edges, warm sunlit paper tone, gentle artistic diffusion',
  modern_3d:
    'Modern 3D — clean isometric and sculptural geometric forms, soft studio rim lighting, smooth matte-satin gradients, subtle ambient occlusion shadows, sleek contemporary composition',
};

function sanitizeSvg(rawSvg: string, width: number, height: number): string {
  let svg = rawSvg.trim();
  const startIdx = svg.indexOf('<svg');
  const endIdx = svg.lastIndexOf('</svg>');
  if (startIdx === -1 || endIdx === -1) {
    throw new Error('SVG markup missing root <svg> tags');
  }
  svg = svg.slice(startIdx, endIdx + 6);

  svg = svg.replace(/<script[\s\S]*?<\/script>/gi, '');
  svg = svg.replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '');
  svg = svg.replace(/\son[a-z]+\s*=\s*(['"])[\s\S]*?\1/gi, '');
  svg = svg.replace(/\son[a-z]+\s*=\s*[^\s>]+/gi, '');
  svg = svg.replace(/javascript:/gi, '');
  svg = svg.replace(/<image[^>]*>/gi, '');
  svg = svg.replace(/https?:\/\/[^"'\s)]+/gi, '');

  if (!svg.includes('xmlns=')) {
    svg = svg.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"');
  }
  if (!svg.includes('viewBox=')) {
    svg = svg.replace('<svg', `<svg viewBox="0 0 ${width} ${height}"`);
  }
  svg = svg.replace(/width="[^"]*"/i, `width="${width}"`);
  svg = svg.replace(/height="[^"]*"/i, `height="${height}"`);
  if (!/width=/.test(svg.slice(0, 140))) {
    svg = svg.replace('<svg', `<svg width="${width}" height="${height}"`);
  }

  return svg;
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
  const cx = Math.round(width * (0.3 + ((seed * 17) % 40) / 100));
  const cy = Math.round(height * (0.28 + ((seed * 23) % 30) / 100));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">
    <defs>
      <linearGradient id="bg${seed}" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="${c1}" />
        <stop offset="55%" stop-color="${c2}" />
        <stop offset="100%" stop-color="#090D16" />
      </linearGradient>
      <radialGradient id="glow${seed}" cx="50%" cy="45%" r="55%">
        <stop offset="0%" stop-color="${c3}" stop-opacity="0.45" />
        <stop offset="100%" stop-color="${c3}" stop-opacity="0" />
      </radialGradient>
    </defs>
    <rect width="${width}" height="${height}" fill="url(#bg${seed})" />
    <circle cx="${cx}" cy="${cy}" r="${Math.round(width * 0.48)}" fill="url(#glow${seed})" />
    <path d="M0 ${Math.round(height * 0.68)} Q ${Math.round(width * 0.5)} ${Math.round(height * 0.54)} ${width} ${Math.round(height * 0.64)} L ${width} ${height} L 0 ${height} Z" fill="${c1}" opacity="0.65" />
    <path d="M0 ${Math.round(height * 0.78)} Q ${Math.round(width * 0.42)} ${Math.round(height * 0.7)} ${width} ${Math.round(height * 0.8)} L ${width} ${height} L 0 ${height} Z" fill="#060911" opacity="0.85" />
  </svg>`;
}

export async function generateScriptFromArticle(body: Record<string, unknown>) {
  const { article, aspectRatio, voiceStyle, visualStyle } = body;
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
  const chosenVoice = String(voiceStyle || 'warm_female');
  const chosenRatio = aspectRatio === '1:1' ? '1:1' : '9:16';

  const ai = getAiClient();

  const systemInstruction = `You are a senior documentary scriptwriter and bilingual Hebrew-English localization editor for short-form social video.
Your job is to transform a Hebrew article into an engaging, natural-sounding English video narration script optimized for WhatsApp sharing (under 3 minutes total audio).

CRITICAL CONSTRAINTS:
1. Total English word count across ALL scenes MUST be between 220 and 390 words (strictly capped at 400 words max so narration stays under 3 minutes).
2. Break the narration into 10 to 16 sequential scenes (aim for 10-12 scenes for shorter articles, 12-15 for rich articles). Each scene should have 18 to 35 spoken English words.
3. For each scene, craft a detailed 'image_prompt' in English matching the chosen visual style (${chosenVisual}) and suited for ${chosenRatio} framing. Maintain a consistent, cohesive color palette and mood across every scene. Do not ask for text or words inside the image.
4. For each scene, provide 'word_pairs': an ordered array of { "en": string, "he": string } objects covering EVERY spoken word in 'english_narration' in exact English spoken order!
   - Each item's 'en' should be 1 English word (or a tight 2-word functional phrase like "of the", "in a" only when Hebrew uses a single prefix/word).
   - Each item's 'he' MUST be the natural contextual Hebrew translation of that word/phrase in context, so that reading the sequence of 'he' items in RTL order forms smooth, natural, idiomatic Hebrew subtitles! Include natural punctuation (like commas or periods) attached cleanly to the corresponding Hebrew word where appropriate.
   - Never skip words from 'english_narration'.
5. Provide 'video_title_he': a crisp 3-7 word Hebrew title summarizing the video.
6. Provide 'color_palette': an array of 3 cohesive hex color codes (e.g. ["#0F172A", "#1E3A5F", "#EAB308"]) unifying the scenes visually.`;

  const textModels = ['gemini-4-hydrogen', 'gemini-3.1-flash-lite', 'gemini-2.5-flash'];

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
            ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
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

  // Attempt 1: Try native image generation model (gemini-2.5-flash-image) with 3x retry
  try {
    const imagePromptText = `${imagePrompt}. Visual style: ${styleDesc}. Cohesive color palette: ${palette.join(', ')}. Leave the lower 20% slightly calmer/darker for crisp subtitle readability. No text, letters, or watermarks inside the image.`;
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
        })
    );

    for (const part of imgRes.candidates?.[0]?.content?.parts ?? []) {
      if (part.inlineData?.data) {
        const mime = part.inlineData.mimeType ?? 'image/png';
        return {
          visualUrl: `data:${mime};base64,${part.inlineData.data}`,
          modelUsed,
        };
      }
    }
  } catch (imgErr) {
    console.warn(
      `Raster image generation unavailable for scene ${sceneId}, falling back to art-directed SVG:`,
      imgErr instanceof Error ? imgErr.message.slice(0, 160) : imgErr
    );
  }

  // Fallback chain: art-directed multi-layered SVG across text models
  const svgPrompt = `Create a rich, museum-grade, multi-layered SVG artwork illustration for Scene ${Number(sceneIndex ?? 0) + 1} of ${Number(totalScenes ?? 12)}.

Canvas dimensions: viewBox="0 0 ${width} ${height}" width="${width}" height="${height}".
Visual Style: ${styleDesc}.
Cohesive Color Palette to anchor the artwork: ${palette.join(', ')}.
Scene Description: ${imagePrompt}

ART DIRECTION & TECHNICAL REQUIREMENTS:
1. Build genuine visual depth with at least 4 distinct layers:
   - Layer 1: Atmospheric sky/background gradient (<linearGradient> / <radialGradient>).
   - Layer 2: Far environment (horizon, skyline, mountains, or architecture).
   - Layer 3: Midground environmental framing and atmospheric lighting.
   - Layer 4: Detailed focal subject(s) in the upper 65% of the frame (keep bottom 25% calmer for subtitles).
2. NO <text>, NO <tspan>, NO <image>, NO external URLs, NO <script>.
3. Use unique IDs prefixed with "s${Number(sceneId || 1)}_".
4. Return JSON with field "svg_markup".`;

  try {
    const { result: svgRes, modelUsed } = await callWithRetryAndFallback(
      ['gemini-4-hydrogen', 'gemini-3.1-flash-lite', 'gemini-2.5-flash'],
      (model) => {
        const supportsThinkingLevel =
          model.startsWith('gemini-4') || model.startsWith('gemini-3');
        return ai.models.generateContent({
          model,
          contents: svgPrompt,
          config: {
            ...(supportsThinkingLevel
              ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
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
    };
  } catch (innerErr) {
    console.warn(`Scene ${sceneId} SVG generation fell back to procedural:`, innerErr);
    const fallbackSvg = buildFallbackSvg(width, height, palette, Number(sceneId || 1));
    return {
      visualUrl: `data:image/svg+xml;base64,${Buffer.from(fallbackSvg, 'utf8').toString('base64')}`,
      modelUsed: 'procedural-fallback-svg',
    };
  }
}

export async function generateSceneAudio(body: Record<string, unknown>) {
  const { text, voiceStyle } = body;
  if (typeof text !== 'string' || !text.trim()) {
    const err = new Error('Missing narration text') as Error & { statusCode?: number };
    err.statusCode = 400;
    throw err;
  }

  const voiceConfig = VOICE_MAP[String(voiceStyle)] ?? VOICE_MAP.warm_female;
  const ai = getAiClient();

  const { result: response, modelUsed } = await callWithRetryAndFallback(
    ['gemini-3.8-flash-lite-tts', 'gemini-3.8-flash-tts'],
    (model) =>
      ai.models.generateContent({
        model,
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: text.trim(),
                speechMetadata: {
                  style: voiceConfig.style,
                },
              },
            ],
          },
        ],
        config: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: voiceConfig.voiceName },
            },
          },
        },
      })
  );

  const parts = response.candidates?.[0]?.content?.parts ?? [];
  const audioPart = parts.find((p) => p.inlineData?.data);
  const base64Audio = audioPart?.inlineData?.data;
  const mimeType = audioPart?.inlineData?.mimeType || 'audio/wav';

  if (!base64Audio) {
    throw new Error('מודל הקריינות לא החזיר אודיו עבור הסצנה.');
  }

  return {
    audioBase64: base64Audio,
    mimeType,
    modelUsed,
  };
}
