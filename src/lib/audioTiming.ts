import type { SceneItem, WordPair } from '../types';

let sharedAudioCtx: AudioContext | null = null;

export function getSharedAudioContext(): AudioContext {
  if (!sharedAudioCtx) {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    sharedAudioCtx = new AudioCtx();
  }
  return sharedAudioCtx;
}

export async function decodeAudioBase64(base64: string, mimeType = 'audio/wav'): Promise<AudioBuffer> {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const ctx = getSharedAudioContext();
  // Copy buffer because decodeAudioData detaches it
  const copy = bytes.buffer.slice(0);
  try {
    return await ctx.decodeAudioData(copy);
  } catch (err) {
    throw new Error(`שגיאה בפענוח האודיו (${mimeType}): ${err instanceof Error ? err.message : String(err)}`);
  }
}

export function detectSpeechBounds(buffer: AudioBuffer): { start: number; end: number } {
  const channel = buffer.getChannelData(0);
  const sampleRate = buffer.sampleRate;
  const threshold = 0.01;
  let firstSample = 0;
  let lastSample = channel.length - 1;

  for (let i = 0; i < channel.length; i++) {
    if (Math.abs(channel[i]) > threshold) {
      firstSample = i;
      break;
    }
  }
  for (let i = channel.length - 1; i >= firstSample; i--) {
    if (Math.abs(channel[i]) > threshold) {
      lastSample = i;
      break;
    }
  }

  const start = Math.max(0, firstSample / sampleRate - 0.04);
  const end = Math.min(buffer.duration, Math.max(start + 0.35, lastSample / sampleRate + 0.06));
  return { start, end };
}

function getWordWeight(enWord: string): number {
  const trimmed = enWord.trim();
  const letters = trimmed.replace(/[^a-zA-Z0-9]/g, '').length;
  let weight = Math.max(1.5, letters * 0.85 + 1.1);
  if (/[.!?]$/.test(trimmed)) {
    weight += 3.2;
  } else if (/[,;:]$/.test(trimmed)) {
    weight += 1.6;
  }
  return weight;
}

export function computeWordTimings(
  rawPairs: Array<{ en: string; he: string }>,
  sceneId: number,
  buffer: AudioBuffer
): WordPair[] {
  if (!rawPairs.length) return [];
  const { start, end } = detectSpeechBounds(buffer);
  const activeSpan = Math.max(0.3, end - start);

  const weights = rawPairs.map((p) => getWordWeight(p.en));
  const totalWeight = weights.reduce((a, b) => a + b, 0) || 1;

  let cursor = start;
  return rawPairs.map((pair, idx) => {
    const slice = (weights[idx] / totalWeight) * activeSpan;
    const startOffset = cursor;
    const endOffset = idx === rawPairs.length - 1 ? buffer.duration : cursor + slice;
    cursor += slice;
    return {
      id: `s${sceneId}_w${idx}`,
      en: pair.en,
      he: pair.he,
      startOffset,
      endOffset,
    };
  });
}

export function recalculateTimeline(scenes: SceneItem[]): {
  scenes: SceneItem[];
  totalDurationSec: number;
} {
  let cursor = 0;
  const updated = scenes.map((s) => {
    const dur = s.durationSec > 0 ? s.durationSec : 4.5;
    const globalStartSec = cursor;
    const globalEndSec = cursor + dur;
    cursor = globalEndSec;
    return {
      ...s,
      globalStartSec,
      globalEndSec,
    };
  });
  return {
    scenes: updated,
    totalDurationSec: cursor,
  };
}

export async function concatenateAudioBuffers(
  scenes: SceneItem[],
  targetSampleRate = 48000
): Promise<AudioBuffer> {
  const totalDuration = scenes.reduce((sum, s) => sum + (s.audioBuffer?.duration || s.durationSec || 0), 0);
  const totalSamples = Math.max(1, Math.ceil(totalDuration * targetSampleRate));
  const offline = new OfflineAudioContext(1, totalSamples, targetSampleRate);

  let offset = 0;
  for (const scene of scenes) {
    if (scene.audioBuffer) {
      const src = offline.createBufferSource();
      src.buffer = scene.audioBuffer;
      src.connect(offline.destination);
      src.start(offset);
      offset += scene.audioBuffer.duration;
    } else {
      offset += scene.durationSec || 4.5;
    }
  }

  return await offline.startRendering();
}

export function formatTimecode(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}
