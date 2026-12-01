import type { MusicStyle, VoiceStyle } from '../types';

export type ResolvedMusicMood = Exclude<MusicStyle, 'auto' | 'none'>;

export function resolveMusicMood(
  musicStyle: MusicStyle,
  voiceStyle: VoiceStyle,
  articleText: string
): Exclude<MusicStyle, 'auto'> {
  if (musicStyle !== 'auto') return musicStyle;

  const lower = articleText.toLowerCase();
  if (
    voiceStyle === 'dramatic_deep' ||
    /פרשת|יעקב|עשיו|פחד|מלחמה|כוח|אתגר|היסטוריה|משבר|דרמה|גורל|נפש/.test(lower)
  ) {
    return 'cinematic_drama';
  }
  if (
    voiceStyle === 'energetic_narrator' ||
    /הייטק|חדשנות|טכנולוגיה|בינה|עתיד|הצלחה|מחקר|סטארט/.test(lower)
  ) {
    return 'energetic_pulse';
  }
  if (/תקווה|התחלה|שמחה|שבת|אור|משפחה|אהבה|שלווה|השראה/.test(lower)) {
    return 'warm_inspiration';
  }
  return 'calm_documentary';
}

interface ChordDef {
  bass: number;
  pad: number[];
  arp: number[];
}

const PROGRESSIONS: Record<
  ResolvedMusicMood,
  { bpm: number; chords: ChordDef[]; filterCutoff: number; rhythmStyle: 'ballad' | 'pulse' | 'ambient' }
> = {
  // D minor cinematic progression: Dm - Bb - F - C
  cinematic_drama: {
    bpm: 76,
    filterCutoff: 780,
    rhythmStyle: 'ballad',
    chords: [
      { bass: 73.42, pad: [146.83, 220.0, 261.63, 349.23], arp: [293.66, 349.23, 440.0, 523.25] },
      { bass: 58.27, pad: [116.54, 174.61, 233.08, 293.66], arp: [233.08, 293.66, 349.23, 466.16] },
      { bass: 87.31, pad: [174.61, 220.0, 261.63, 349.23], arp: [261.63, 349.23, 440.0, 523.25] },
      { bass: 65.41, pad: [130.81, 196.0, 261.63, 329.63], arp: [261.63, 329.63, 392.0, 523.25] },
    ],
  },
  // G major uplifting: G - D/F# - Em - Cmaj7
  warm_inspiration: {
    bpm: 84,
    filterCutoff: 1150,
    rhythmStyle: 'ballad',
    chords: [
      { bass: 98.0, pad: [196.0, 246.94, 293.66, 392.0], arp: [293.66, 392.0, 493.88, 587.33] },
      { bass: 92.5, pad: [146.83, 220.0, 293.66, 369.99], arp: [293.66, 369.99, 440.0, 587.33] },
      { bass: 82.41, pad: [164.81, 246.94, 293.66, 392.0], arp: [246.94, 329.63, 392.0, 493.88] },
      { bass: 65.41, pad: [130.81, 196.0, 246.94, 329.63], arp: [261.63, 329.63, 392.0, 493.88] },
    ],
  },
  // Fmaj7 - Dm7 - Am7 - C calm documentary
  calm_documentary: {
    bpm: 72,
    filterCutoff: 900,
    rhythmStyle: 'ambient',
    chords: [
      { bass: 87.31, pad: [174.61, 220.0, 261.63, 329.63], arp: [261.63, 329.63, 440.0, 523.25] },
      { bass: 73.42, pad: [146.83, 220.0, 261.63, 349.23], arp: [261.63, 349.23, 440.0, 523.25] },
      { bass: 110.0, pad: [164.81, 220.0, 261.63, 392.0], arp: [261.63, 329.63, 392.0, 523.25] },
      { bass: 65.41, pad: [130.81, 196.0, 261.63, 329.63], arp: [261.63, 329.63, 392.0, 493.88] },
    ],
  },
  // E minor rhythmic modern pulse: Em - C - G - D
  energetic_pulse: {
    bpm: 102,
    filterCutoff: 1350,
    rhythmStyle: 'pulse',
    chords: [
      { bass: 82.41, pad: [164.81, 246.94, 329.63, 392.0], arp: [329.63, 392.0, 493.88, 659.25] },
      { bass: 65.41, pad: [130.81, 196.0, 261.63, 329.63], arp: [261.63, 329.63, 392.0, 523.25] },
      { bass: 98.0, pad: [196.0, 246.94, 293.66, 392.0], arp: [293.66, 392.0, 493.88, 587.33] },
      { bass: 73.42, pad: [146.83, 220.0, 293.66, 369.99], arp: [293.66, 369.99, 440.0, 587.33] },
    ],
  },
};

function scheduleWarmPadVoice(
  ctx: OfflineAudioContext,
  dest: AudioNode,
  freq: number,
  startSec: number,
  durSec: number,
  gainAmount: number
) {
  const oscA = ctx.createOscillator();
  const oscB = ctx.createOscillator();
  oscA.type = 'sawtooth';
  oscB.type = 'triangle';
  oscA.frequency.setValueAtTime(freq, startSec);
  oscB.frequency.setValueAtTime(freq * 1.0035, startSec);

  const voiceGain = ctx.createGain();
  const attack = Math.min(0.85, durSec * 0.28);
  const release = Math.min(1.1, durSec * 0.35);
  voiceGain.gain.setValueAtTime(0.0001, startSec);
  voiceGain.gain.linearRampToValueAtTime(gainAmount, startSec + attack);
  voiceGain.gain.setValueAtTime(gainAmount, Math.max(startSec + attack, startSec + durSec - release));
  voiceGain.gain.exponentialRampToValueAtTime(0.0001, startSec + durSec);

  oscA.connect(voiceGain);
  oscB.connect(voiceGain);
  voiceGain.connect(dest);

  oscA.start(startSec);
  oscB.start(startSec);
  oscA.stop(startSec + durSec + 0.05);
  oscB.stop(startSec + durSec + 0.05);
}

function scheduleFeltPianoNote(
  ctx: OfflineAudioContext,
  dest: AudioNode,
  freq: number,
  startSec: number,
  durSec: number,
  velocity: number
) {
  const oscMain = ctx.createOscillator();
  const oscHarmonic = ctx.createOscillator();
  oscMain.type = 'triangle';
  oscHarmonic.type = 'sine';
  oscMain.frequency.setValueAtTime(freq, startSec);
  oscHarmonic.frequency.setValueAtTime(freq * 2, startSec);

  const harmGain = ctx.createGain();
  harmGain.gain.setValueAtTime(0.24, startSec);
  harmGain.gain.exponentialRampToValueAtTime(0.01, startSec + Math.min(0.4, durSec * 0.5));

  const env = ctx.createGain();
  env.gain.setValueAtTime(0.0001, startSec);
  env.gain.linearRampToValueAtTime(velocity, startSec + 0.018);
  env.gain.exponentialRampToValueAtTime(velocity * 0.35, startSec + Math.min(0.38, durSec * 0.45));
  env.gain.exponentialRampToValueAtTime(0.0001, startSec + durSec);

  oscMain.connect(env);
  oscHarmonic.connect(harmGain);
  harmGain.connect(env);
  env.connect(dest);

  oscMain.start(startSec);
  oscHarmonic.start(startSec);
  oscMain.stop(startSec + durSec + 0.05);
  oscHarmonic.stop(startSec + durSec + 0.05);
}

function scheduleBassPulse(
  ctx: OfflineAudioContext,
  dest: AudioNode,
  freq: number,
  startSec: number,
  durSec: number,
  gainAmount: number
) {
  const osc = ctx.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(freq, startSec);

  const env = ctx.createGain();
  env.gain.setValueAtTime(0.0001, startSec);
  env.gain.linearRampToValueAtTime(gainAmount, startSec + 0.09);
  env.gain.exponentialRampToValueAtTime(0.0001, startSec + durSec);

  osc.connect(env);
  env.connect(dest);
  osc.start(startSec);
  osc.stop(startSec + durSec + 0.05);
}

/**
 * Synthesizes an original cinematic background music track matching duration & mood.
 */
export async function synthesizeBackgroundMusic(
  durationSec: number,
  mood: ResolvedMusicMood,
  sampleRate = 48000
): Promise<AudioBuffer> {
  const safeDur = Math.max(1, durationSec);
  const totalSamples = Math.ceil(safeDur * sampleRate);
  const offline = new OfflineAudioContext(1, totalSamples, sampleRate);

  const spec = PROGRESSIONS[mood];
  const beatSec = 60 / spec.bpm;
  const barSec = beatSec * 4;

  // Warm master bus with lowpass + subtle room delay echo
  const masterFilter = offline.createBiquadFilter();
  masterFilter.type = 'lowpass';
  masterFilter.frequency.setValueAtTime(spec.filterCutoff, 0);
  masterFilter.Q.setValueAtTime(0.7, 0);

  const pianoBus = offline.createBiquadFilter();
  pianoBus.type = 'lowpass';
  pianoBus.frequency.setValueAtTime(spec.filterCutoff * 1.9, 0);

  const delayA = offline.createDelay(1.0);
  delayA.delayTime.setValueAtTime(beatSec * 0.75, 0);
  const delayGainA = offline.createGain();
  delayGainA.gain.setValueAtTime(0.24, 0);

  const masterGain = offline.createGain();
  masterGain.gain.setValueAtTime(0.0001, 0);
  masterGain.gain.linearRampToValueAtTime(0.9, Math.min(1.4, safeDur * 0.15));
  const fadeOutStart = Math.max(0.5, safeDur - 2.2);
  masterGain.gain.setValueAtTime(0.9, fadeOutStart);
  masterGain.gain.linearRampToValueAtTime(0.0001, safeDur);

  masterFilter.connect(masterGain);
  pianoBus.connect(masterGain);
  pianoBus.connect(delayA);
  delayA.connect(delayGainA);
  delayGainA.connect(masterGain);
  masterGain.connect(offline.destination);

  let barIdx = 0;
  for (let barStart = 0; barStart < safeDur; barStart += barSec) {
    const chord = spec.chords[barIdx % spec.chords.length];
    const barDur = Math.min(barSec, safeDur - barStart);
    if (barDur < 0.25) break;

    // 1. Lush warm strings/cello pad per bar
    chord.pad.forEach((freq, i) => {
      scheduleWarmPadVoice(
        offline,
        masterFilter,
        freq,
        barStart,
        barDur + 0.35,
        i === 0 ? 0.085 : 0.055
      );
    });

    // 2. Deep warm bass root pulse
    if (spec.rhythmStyle === 'pulse') {
      for (let b = 0; b < 4; b++) {
        const t = barStart + b * beatSec;
        if (t >= safeDur - 0.1) break;
        scheduleBassPulse(offline, masterGain, chord.bass, t, beatSec * 0.85, b === 0 ? 0.19 : 0.12);
      }
    } else {
      scheduleBassPulse(offline, masterGain, chord.bass, barStart, barDur, 0.18);
      if (barDur > beatSec * 2.4) {
        scheduleBassPulse(
          offline,
          masterGain,
          chord.bass,
          barStart + beatSec * 2,
          barDur - beatSec * 2,
          0.12
        );
      }
    }

    // 3. Expressive felt-piano / pluck arpeggio motif
    const stepsPerBar = spec.rhythmStyle === 'ambient' ? 4 : 8;
    const stepSec = barSec / stepsPerBar;
    const pattern =
      spec.rhythmStyle === 'ambient'
        ? [0, 1, 2, 3]
        : spec.rhythmStyle === 'pulse'
          ? [0, 2, 1, 3, 0, 2, 3, 1]
          : [0, 1, 2, 3, 2, 1, 3, 2];

    for (let s = 0; s < stepsPerBar; s++) {
      const noteTime = barStart + s * stepSec;
      if (noteTime >= safeDur - 0.15) break;
      // Add subtle human phrasing: gently skip or soften occasional notes
      if (spec.rhythmStyle === 'ballad' && barIdx % 2 === 1 && s === 6) continue;
      const noteFreq = chord.arp[pattern[s % pattern.length]];
      const vel = s === 0 ? 0.14 : s % 2 === 0 ? 0.105 : 0.075;
      scheduleFeltPianoNote(
        offline,
        pianoBus,
        noteFreq,
        noteTime,
        Math.min(1.6, stepSec * 2.2),
        vel
      );
    }

    barIdx++;
  }

  return await offline.startRendering();
}

/**
 * Mixes speech track with background music using smooth voice-aware auto-ducking
 * so the music feels warm and present without ever overpowering narration.
 */
export async function mixSpeechWithMusic(
  speechBuffer: AudioBuffer,
  mood: Exclude<MusicStyle, 'auto'>,
  musicLevel = 0.28
): Promise<AudioBuffer> {
  if (mood === 'none' || musicLevel <= 0.005) {
    return speechBuffer;
  }

  const sampleRate = speechBuffer.sampleRate;
  const length = speechBuffer.length;
  const durationSec = speechBuffer.duration;
  const musicBuffer = await synthesizeBackgroundMusic(durationSec, mood, sampleRate);

  const speechData = speechBuffer.getChannelData(0);
  const musicData = musicBuffer.getChannelData(0);

  const mixed = new AudioBuffer({
    numberOfChannels: 1,
    length,
    sampleRate,
  });
  const out = mixed.getChannelData(0);

  // Compute smoothed speech envelope (~60ms window) for natural auto-ducking
  const winSize = Math.max(1, Math.floor(sampleRate * 0.06));
  const duckBase = Math.max(0, Math.min(0.6, musicLevel));
  const duckedLevel = duckBase * 0.52;
  const swellLevel = duckBase * 1.12;

  let smoothedSpeech = 0;
  let smoothedMusicGain = swellLevel;

  for (let i = 0; i < length; i++) {
    const absSpeech = Math.abs(speechData[i] || 0);
    // Fast attack, gentle release envelope follower
    const coef = absSpeech > smoothedSpeech ? 0.004 : 0.00018;
    smoothedSpeech += (absSpeech - smoothedSpeech) * coef;

    const isSpeaking = smoothedSpeech > 0.015;
    const targetMusicGain = isSpeaking ? duckedLevel : swellLevel;
    const gainCoef = 1 / (winSize * 2.5);
    smoothedMusicGain += (targetMusicGain - smoothedMusicGain) * gainCoef;

    const sample = (speechData[i] || 0) + (musicData[i] || 0) * smoothedMusicGain;
    // Gentle soft-clip safety limiter
    out[i] = Math.max(-0.96, Math.min(0.96, sample));
  }

  return mixed;
}
