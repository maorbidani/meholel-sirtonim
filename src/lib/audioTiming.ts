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

function countSyllables(word: string): number {
  const clean = word.toLowerCase().replace(/[^a-z]/g, '');
  if (!clean) return 1;
  if (clean.length <= 3) return 1;
  const matches = clean.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, '').match(/[aeiouy]{1,2}/g);
  return Math.max(1, matches ? matches.length : 1);
}

function getWordWeight(enWord: string): number {
  const trimmed = enWord.trim();
  const words = trimmed.split(/\s+/).filter(Boolean);
  const syllables = words.reduce((sum, w) => sum + countSyllables(w), 0);
  let weight = Math.max(1.2, syllables * 1.15 + 0.5);
  if (/[.!?]$/.test(trimmed)) {
    weight += 2.2;
  } else if (/[,;:]$/.test(trimmed)) {
    weight += 1.1;
  }
  return weight;
}

function detectInternalPauses(
  buffer: AudioBuffer,
  speechStart: number,
  speechEnd: number
): Array<{ midSec: number; durSec: number }> {
  const data = buffer.getChannelData(0);
  const sr = buffer.sampleRate;
  const winSamples = Math.max(1, Math.floor(sr * 0.02)); // 20ms frames
  const startWin = Math.floor((speechStart * sr) / winSamples);
  const endWin = Math.min(Math.floor(data.length / winSamples), Math.ceil((speechEnd * sr) / winSamples));
  const pauses: Array<{ midSec: number; durSec: number }> = [];

  let silentRun = 0;
  let silentStartWin = 0;
  for (let w = startWin; w < endWin; w++) {
    let sumSq = 0;
    const base = w * winSamples;
    for (let j = 0; j < winSamples; j++) {
      const v = data[base + j] || 0;
      sumSq += v * v;
    }
    const rms = Math.sqrt(sumSq / winSamples);
    if (rms < 0.012) {
      if (silentRun === 0) silentStartWin = w;
      silentRun++;
    } else {
      if (silentRun >= 6) {
        // >= 120ms pause inside speech
        const durSec = (silentRun * winSamples) / sr;
        const midSec = ((silentStartWin + silentRun / 2) * winSamples) / sr;
        pauses.push({ midSec, durSec });
      }
      silentRun = 0;
    }
  }
  return pauses;
}

export function computeWordTimings(
  rawPairs: Array<{ en: string; he: string }>,
  sceneId: number,
  buffer: AudioBuffer
): WordPair[] {
  if (!rawPairs.length) return [];
  const { start, end } = detectSpeechBounds(buffer);
  const activeSpan = Math.max(0.3, end - start);

  // Split words into clauses at strong punctuation to align with real acoustic pauses
  const clauseBreaks: number[] = [];
  rawPairs.forEach((p, idx) => {
    if (idx < rawPairs.length - 1 && /[.!?,;:]$/.test(p.en.trim())) {
      clauseBreaks.push(idx);
    }
  });

  const pauses = detectInternalPauses(buffer, start, end);

  // If clause breaks and detected acoustic pauses match cleanly, distribute within each clause
  if (clauseBreaks.length > 0 && clauseBreaks.length === pauses.length) {
    const result: WordPair[] = [];
    let wordStartIdx = 0;
    let timeStart = start;

    for (let c = 0; c <= clauseBreaks.length; c++) {
      const wordEndIdx = c < clauseBreaks.length ? clauseBreaks[c] : rawPairs.length - 1;
      const timeEnd = c < pauses.length ? pauses[c].midSec : end;
      const slicePairs = rawPairs.slice(wordStartIdx, wordEndIdx + 1);
      const weights = slicePairs.map((p) => getWordWeight(p.en));
      const totalWeight = weights.reduce((a, b) => a + b, 0) || 1;
      const span = Math.max(0.15, timeEnd - timeStart);

      let cursor = timeStart;
      slicePairs.forEach((pair, localIdx) => {
        const globalIdx = wordStartIdx + localIdx;
        const dur = (weights[localIdx] / totalWeight) * span;
        const startOffset = cursor;
        const endOffset =
          globalIdx === rawPairs.length - 1 ? buffer.duration : cursor + dur;
        cursor += dur;
        result.push({
          id: `s${sceneId}_w${globalIdx}`,
          en: pair.en,
          he: pair.he,
          startOffset,
          endOffset,
        });
      });

      wordStartIdx = wordEndIdx + 1;
      timeStart = timeEnd;
    }
    return result;
  }

  // Fallback: syllable-weighted distribution inside exact [speechStart, speechEnd]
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
