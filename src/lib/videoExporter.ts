import { Muxer, ArrayBufferTarget } from 'mp4-muxer';
import type { AspectRatio, MusicStyle, SceneItem } from '../types';
import { concatenateAudioBuffers } from './audioTiming';
import { mixSpeechWithMusic } from './backgroundMusic';
import {
  type BitmapCache,
  getCanvasDimensions,
  renderVideoFrame,
} from './canvasRenderer';

export interface ExportResult {
  blob: Blob;
  filename: string;
  mimeType: string;
  sizeBytes: number;
}

async function canUseWebCodecsMp4(
  width: number,
  height: number,
  videoBitrate: number,
  audioBitrate: number
): Promise<{ supported: boolean; avcCodec: string }> {
  if (
    typeof VideoEncoder === 'undefined' ||
    typeof AudioEncoder === 'undefined' ||
    typeof VideoFrame === 'undefined' ||
    typeof AudioData === 'undefined'
  ) {
    return { supported: false, avcCodec: '' };
  }

  const candidateCodecs = ['avc1.4d002a', 'avc1.42001f', 'avc1.42E01E'];
  let workingAvc = '';

  for (const codec of candidateCodecs) {
    try {
      const vCheck = await VideoEncoder.isConfigSupported({
        codec,
        width,
        height,
        bitrate: videoBitrate,
        framerate: 30,
      });
      if (vCheck.supported) {
        workingAvc = codec;
        break;
      }
    } catch {
      // try next profile
    }
  }

  if (!workingAvc) {
    return { supported: false, avcCodec: '' };
  }

  try {
    const aCheck = await AudioEncoder.isConfigSupported({
      codec: 'mp4a.40.2',
      numberOfChannels: 1,
      sampleRate: 48000,
      bitrate: audioBitrate,
    });
    if (!aCheck.supported) {
      return { supported: false, avcCodec: '' };
    }
  } catch {
    return { supported: false, avcCodec: '' };
  }

  return { supported: true, avcCodec: workingAvc };
}

export async function exportWhatsAppVideo(params: {
  scenes: SceneItem[];
  totalDurationSec: number;
  aspectRatio: AspectRatio;
  bitmaps: BitmapCache;
  title: string;
  showEnglishHint: boolean;
  highlightActiveWord?: boolean;
  musicMood?: Exclude<MusicStyle, 'auto'>;
  musicVolume?: number;
  onProgress: (pct: number, stageLabel: string) => void;
}): Promise<ExportResult> {
  const {
    scenes,
    totalDurationSec,
    aspectRatio,
    bitmaps,
    title,
    showEnglishHint,
    highlightActiveWord = false,
    musicMood = 'cinematic_drama',
    musicVolume = 0.28,
    onProgress,
  } = params;

  const { width, height } = getCanvasDimensions(aspectRatio);
  const fps = 30;
  const safeDuration = Math.max(1, totalDurationSec);

  // Target <= 21MB to comfortably fit WhatsApp's 25MB cap
  const maxTotalBits = 20 * 1024 * 1024 * 8;
  const audioBitrate = 96_000;
  const maxVideoBitrate = Math.floor(maxTotalBits / safeDuration - audioBitrate);
  const videoBitrate = Math.max(550_000, Math.min(1_800_000, maxVideoBitrate));

  onProgress(3, 'מאחד פסקול ומשלב מנגינת רקע...');
  const speechAudio = await concatenateAudioBuffers(scenes, 48000);
  const combinedAudio = await mixSpeechWithMusic(speechAudio, musicMood, musicVolume);

  const safeSlug =
    title
      .replace(/[^\w\u0590-\u05FF-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 36) || 'whatsapp-video';

  const probe = await canUseWebCodecsMp4(width, height, videoBitrate, audioBitrate);

  if (probe.supported) {
    return await exportWithWebCodecs({
      width,
      height,
      fps,
      videoBitrate,
      audioBitrate,
      avcCodec: probe.avcCodec,
      combinedAudio,
      scenes,
      totalDurationSec: safeDuration,
      aspectRatio,
      bitmaps,
      showEnglishHint,
      highlightActiveWord,
      filename: `${safeSlug}.mp4`,
      onProgress,
    });
  }

  return await exportWithMediaRecorder({
    width,
    height,
    fps,
    videoBitrate,
    combinedAudio,
    scenes,
    totalDurationSec: safeDuration,
    aspectRatio,
    bitmaps,
    showEnglishHint,
    highlightActiveWord,
    safeSlug,
    onProgress,
  });
}

async function exportWithWebCodecs(params: {
  width: number;
  height: number;
  fps: number;
  videoBitrate: number;
  audioBitrate: number;
  avcCodec: string;
  combinedAudio: AudioBuffer;
  scenes: SceneItem[];
  totalDurationSec: number;
  aspectRatio: AspectRatio;
  bitmaps: BitmapCache;
  showEnglishHint: boolean;
  highlightActiveWord: boolean;
  filename: string;
  onProgress: (pct: number, stageLabel: string) => void;
}): Promise<ExportResult> {
  const {
    width,
    height,
    fps,
    videoBitrate,
    audioBitrate,
    avcCodec,
    combinedAudio,
    scenes,
    totalDurationSec,
    aspectRatio,
    bitmaps,
    showEnglishHint,
    highlightActiveWord,
    filename,
    onProgress,
  } = params;

  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    video: {
      codec: 'avc',
      width,
      height,
      frameRate: fps,
    },
    audio: {
      codec: 'aac',
      numberOfChannels: 1,
      sampleRate: 48000,
    },
    fastStart: 'in-memory',
  });

  let encoderError: Error | null = null;

  const videoEncoder = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: (err) => {
      encoderError = err instanceof Error ? err : new Error(String(err));
    },
  });

  videoEncoder.configure({
    codec: avcCodec,
    width,
    height,
    bitrate: videoBitrate,
    framerate: fps,
  });

  const audioEncoder = new AudioEncoder({
    output: (chunk, meta) => muxer.addAudioChunk(chunk, meta),
    error: (err) => {
      encoderError = err instanceof Error ? err : new Error(String(err));
    },
  });

  audioEncoder.configure({
    codec: 'mp4a.40.2',
    numberOfChannels: 1,
    sampleRate: 48000,
    bitrate: audioBitrate,
  });

  // 1. Encode audio track in 1024-sample chunks
  onProgress(10, 'מקודד אודיו AAC...');
  const pcm = combinedAudio.getChannelData(0);
  const sampleRate = combinedAudio.sampleRate;
  const chunkSamples = 1024;

  for (let offset = 0; offset < pcm.length; offset += chunkSamples) {
    if (encoderError) throw encoderError;
    const length = Math.min(chunkSamples, pcm.length - offset);
    const slice = pcm.subarray(offset, offset + length);
    const audioData = new AudioData({
      format: 'f32-planar',
      sampleRate,
      numberOfFrames: length,
      numberOfChannels: 1,
      timestamp: Math.round((offset / sampleRate) * 1_000_000),
      data: slice,
    });
    audioEncoder.encode(audioData);
    audioData.close();

    if (audioEncoder.encodeQueueSize > 20) {
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  // 2. Render & encode video frames at 30fps
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not acquire 2D context for export');

  const totalFrames = Math.ceil(totalDurationSec * fps);
  const frameDurationUs = Math.round(1_000_000 / fps);

  for (let frameIdx = 0; frameIdx < totalFrames; frameIdx++) {
    if (encoderError) throw encoderError;
    const t = frameIdx / fps;
    renderVideoFrame(
      ctx,
      width,
      height,
      aspectRatio,
      scenes,
      totalDurationSec,
      t,
      bitmaps,
      showEnglishHint,
      highlightActiveWord
    );

    const timestampUs = Math.round(t * 1_000_000);
    const frame = new VideoFrame(canvas, {
      timestamp: timestampUs,
      duration: frameDurationUs,
    });
    const isKeyFrame = frameIdx % (fps * 2) === 0;
    videoEncoder.encode(frame, { keyFrame: isKeyFrame });
    frame.close();

    if (videoEncoder.encodeQueueSize > 12 || frameIdx % 5 === 0) {
      const pct = 15 + Math.round(((frameIdx + 1) / totalFrames) * 80);
      onProgress(pct, `מרנדר פריים ${frameIdx + 1} מתוך ${totalFrames}...`);
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  onProgress(96, 'מסיים אריזת MP4...');
  await videoEncoder.flush();
  await audioEncoder.flush();
  videoEncoder.close();
  audioEncoder.close();
  muxer.finalize();

  const blob = new Blob([target.buffer], { type: 'video/mp4' });
  onProgress(100, 'הסרטון מוכן להורדה!');
  return {
    blob,
    filename,
    mimeType: 'video/mp4',
    sizeBytes: blob.size,
  };
}

async function exportWithMediaRecorder(params: {
  width: number;
  height: number;
  fps: number;
  videoBitrate: number;
  combinedAudio: AudioBuffer;
  scenes: SceneItem[];
  totalDurationSec: number;
  aspectRatio: AspectRatio;
  bitmaps: BitmapCache;
  showEnglishHint: boolean;
  highlightActiveWord: boolean;
  safeSlug: string;
  onProgress: (pct: number, stageLabel: string) => void;
}): Promise<ExportResult> {
  const {
    width,
    height,
    fps,
    videoBitrate,
    combinedAudio,
    scenes,
    totalDurationSec,
    aspectRatio,
    bitmaps,
    showEnglishHint,
    highlightActiveWord,
    safeSlug,
    onProgress,
  } = params;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not initialize export canvas');

  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const audioCtx = new AudioCtx({ sampleRate: 48000 });
  const dest = audioCtx.createMediaStreamDestination();
  const source = audioCtx.createBufferSource();
  source.buffer = combinedAudio;
  source.connect(dest);

  const canvasStream = canvas.captureStream(fps);
  const combinedStream = new MediaStream([
    ...canvasStream.getVideoTracks(),
    ...dest.stream.getAudioTracks(),
  ]);

  const mimeCandidates = [
    'video/mp4;codecs=avc1,mp4a.40.2',
    'video/mp4',
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm',
  ];
  const chosenMime =
    mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || 'video/webm';
  const ext = chosenMime.includes('mp4') ? 'mp4' : 'webm';

  const recorder = new MediaRecorder(combinedStream, {
    mimeType: chosenMime,
    videoBitsPerSecond: videoBitrate,
    audioBitsPerSecond: 96_000,
  });

  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data.size > 0) chunks.push(e.data);
  };

  const stoppedPromise = new Promise<Blob>((resolve) => {
    recorder.onstop = () => {
      resolve(new Blob(chunks, { type: chosenMime }));
    };
  });

  recorder.start(250);
  source.start(0);
  const startWall = performance.now();

  await new Promise<void>((resolve) => {
    const tick = () => {
      const elapsed = (performance.now() - startWall) / 1000;
      renderVideoFrame(
        ctx,
        width,
        height,
        aspectRatio,
        scenes,
        totalDurationSec,
        Math.min(elapsed, totalDurationSec),
        bitmaps,
        showEnglishHint,
        highlightActiveWord
      );
      const pct = Math.min(98, 10 + Math.round((elapsed / totalDurationSec) * 88));
      onProgress(pct, `מקליט וידאו בזמן אמת (${Math.min(Math.floor(elapsed), Math.ceil(totalDurationSec))}ש / ${Math.ceil(totalDurationSec)}ש)...`);

      if (elapsed < totalDurationSec) {
        requestAnimationFrame(tick);
      } else {
        resolve();
      }
    };
    requestAnimationFrame(tick);
  });

  recorder.stop();
  source.stop();
  await audioCtx.close();

  const blob = await stoppedPromise;
  onProgress(100, 'הסרטון מוכן להורדה!');
  return {
    blob,
    filename: `${safeSlug}.${ext}`,
    mimeType: chosenMime,
    sizeBytes: blob.size,
  };
}
