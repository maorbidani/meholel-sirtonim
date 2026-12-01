import { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import type {
  AspectRatio,
  GeneratedScriptResponse,
  MusicStyle,
  SceneItem,
  StudioStep,
  VisualStyle,
  VoiceStyle,
} from './types';
import {
  computeWordTimings,
  concatenateAudioBuffers,
  decodeAudioBase64,
  getSharedAudioContext,
  recalculateTimeline,
} from './lib/audioTiming';
import { mixSpeechWithMusic, resolveMusicMood } from './lib/backgroundMusic';
import {
  type BitmapCache,
  buildFallbackCanvas,
  getCanvasDimensions,
  isValidSvgDataUrl,
  preloadSceneBitmap,
} from './lib/canvasRenderer';
import { exportWhatsAppVideo } from './lib/videoExporter';
import { TopBar } from './components/TopBar';
import { InputPanel } from './components/InputPanel';
import { GenerationProgress } from './components/GenerationProgress';
import { VideoPreviewPlayer } from './components/VideoPreviewPlayer';
import { SceneEditorList } from './components/SceneEditorList';

class ApiHttpError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

function isGatewayTimeoutStatus(status: number): boolean {
  return status === 504 || status === 502 || status === 503 || status === 408;
}

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const rawText = await res.text();
  let parsed: unknown = null;
  try {
    parsed = rawText ? JSON.parse(rawText) : {};
  } catch {
    throw new ApiHttpError(
      `שגיאת תקשורת מול השרת (${res.status}): השרת התעכב בעיבוד הבקשה. אנא נסו שוב בעוד מספר שניות.`,
      res.status
    );
  }
  const obj = parsed as { error?: string } & T;
  if (!res.ok) {
    throw new ApiHttpError(obj?.error || `שגיאת שרת (${res.status})`, res.status);
  }
  return obj;
}

async function postJsonWithGatewayRetry<T>(
  url: string,
  body: Record<string, unknown>,
  onFastFallback?: () => void
): Promise<T> {
  try {
    return await postJson<T>(url, body);
  } catch (err) {
    const isTransientGateway =
      err instanceof ApiHttpError && isGatewayTimeoutStatus(err.status);
    if (!isTransientGateway) {
      throw err;
    }
    onFastFallback?.();
    await new Promise((r) => setTimeout(r, 350));
    return await postJson<T>(url, { ...body, fastMode: true });
  }
}

export default function App() {
  const [activeStep, setActiveStep] = useState<StudioStep>('input');
  const [article, setArticle] = useState('');
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>('9:16');
  const [voiceStyle, setVoiceStyle] = useState<VoiceStyle>('dramatic_deep');
  const [visualStyle, setVisualStyle] = useState<VisualStyle>('cinematic_realism');
  const [musicStyle, setMusicStyle] = useState<MusicStyle>('auto');
  const [musicVolume, setMusicVolume] = useState<number>(0.28);

  const [videoTitleHe, setVideoTitleHe] = useState('');
  const [scriptModelUsed, setScriptModelUsed] = useState<string>('');
  const [scriptFallbackUsed, setScriptFallbackUsed] = useState(false);
  const [colorPalette, setColorPalette] = useState<string[]>([
    '#0F172A',
    '#1E3A5F',
    '#059669',
  ]);
  const [scenes, setScenes] = useState<SceneItem[]>([]);
  const [totalDurationSec, setTotalDurationSec] = useState(0);
  const [bitmaps, setBitmaps] = useState<BitmapCache>(() => new Map());

  const [isGenerating, setIsGenerating] = useState(false);
  const [generationStage, setGenerationStage] = useState('');
  const [generationProgress, setGenerationProgress] = useState(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [regeneratingVisualIds, setRegeneratingVisualIds] = useState<Set<number>>(
    () => new Set()
  );

  // Playback state
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTimeSec, setCurrentTimeSec] = useState(0);
  const [showEnglishHint, setShowEnglishHint] = useState(false);
  const [highlightActiveWord] = useState(false);
  const speechOnlyAudioRef = useRef<AudioBuffer | null>(null);
  const combinedAudioRef = useRef<AudioBuffer | null>(null);
  const audioSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const playStartWallRef = useRef<number>(0);
  const playStartOffsetRef = useRef<number>(0);
  const rafRef = useRef<number | null>(null);
  const skipRasterRef = useRef<boolean>(false);

  // Export state
  const [isExporting, setIsExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState(0);
  const [exportStageLabel, setExportStageLabel] = useState('');
  const [exportSuccessNotice, setExportSuccessNotice] = useState<string | null>(null);

  const stopPlayback = useCallback(() => {
    if (audioSourceRef.current) {
      try {
        audioSourceRef.current.stop();
        audioSourceRef.current.disconnect();
      } catch {
        // already stopped
      }
      audioSourceRef.current = null;
    }
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    setIsPlaying(false);
  }, []);

  useEffect(() => {
    return () => {
      stopPlayback();
    };
  }, [stopPlayback]);

  // Helper: produce visual + audio for a single scene
  const processSingleScene = useCallback(
    async (
      scene: SceneItem,
      index: number,
      total: number,
      palette: string[],
      chosenRatio: AspectRatio,
      chosenVoice: VoiceStyle,
      chosenVisual: VisualStyle
    ): Promise<SceneItem> => {
      const { width, height } = getCanvasDimensions(chosenRatio);

      setScenes((prev) =>
        prev.map((s) =>
          s.scene_id === scene.scene_id
            ? { ...s, visualStatus: 'loading', audioStatus: 'loading', errorMessage: undefined }
            : s
        )
      );

      const [visualOutcome, audioOutcome] = await Promise.allSettled([
        postJsonWithGatewayRetry<{
          visualUrl: string;
          modelUsed?: string;
          rasterUnavailable?: boolean;
        }>('/api/scene-visual', {
          sceneId: scene.scene_id,
          imagePrompt: scene.image_prompt,
          visualStyle: chosenVisual,
          aspectRatio: chosenRatio,
          colorPalette: palette,
          sceneIndex: index,
          totalScenes: total,
          skipRaster: skipRasterRef.current,
        }),
        postJsonWithGatewayRetry<{ audioBase64: string; mimeType: string; modelUsed?: string }>(
          '/api/scene-audio',
          {
            text: scene.english_narration,
            voiceStyle: chosenVoice,
          }
        ),
      ]);

      let visualUrl: string | null = scene.visualUrl;
      let visualModelUsed = scene.visualModelUsed;
      let visualStatus: SceneItem['visualStatus'] = 'error';
      const sceneErrors: string[] = [];

      if (visualOutcome.status === 'fulfilled') {
        if (visualOutcome.value.rasterUnavailable) {
          skipRasterRef.current = true;
        }
        let candidateUrl = visualOutcome.value.visualUrl;
        visualModelUsed = visualOutcome.value.modelUsed;
        if (!isValidSvgDataUrl(candidateUrl)) {
          const fallbackCanvas = buildFallbackCanvas(width, height, scene.scene_id);
          candidateUrl = fallbackCanvas.toDataURL('image/png');
          visualModelUsed = 'canvas-fallback';
        }
        visualUrl = candidateUrl;
        visualStatus = 'ready';
        const bmp = await preloadSceneBitmap(visualUrl, width, height, scene.scene_id);
        setBitmaps((prev) => {
          const next = new Map(prev);
          next.set(visualUrl!, bmp);
          return next;
        });
      } else {
        const reason =
          visualOutcome.reason instanceof Error
            ? visualOutcome.reason.message
            : String(visualOutcome.reason);
        sceneErrors.push(`תמונה: ${reason}`);
      }

      let audioBase64: string | null = scene.audioBase64;
      let audioMimeType = scene.audioMimeType;
      let audioModelUsed = scene.audioModelUsed;
      let audioBuffer: AudioBuffer | null = scene.audioBuffer ?? null;
      let durationSec = scene.durationSec;
      let wordPairs = scene.word_pairs;
      let audioStatus: SceneItem['audioStatus'] = 'error';

      if (audioOutcome.status === 'fulfilled') {
        try {
          audioBase64 = audioOutcome.value.audioBase64;
          audioMimeType = audioOutcome.value.mimeType;
          audioModelUsed = audioOutcome.value.modelUsed;
          audioBuffer = await decodeAudioBase64(audioBase64, audioMimeType);
          durationSec = audioBuffer.duration;
          wordPairs = computeWordTimings(
            scene.word_pairs.map((wp) => ({ en: wp.en, he: wp.he })),
            scene.scene_id,
            audioBuffer
          );
          audioStatus = 'ready';
        } catch (decodeErr) {
          const msg = decodeErr instanceof Error ? decodeErr.message : String(decodeErr);
          sceneErrors.push(`פענוח שמע: ${msg}`);
        }
      } else {
        const reason =
          audioOutcome.reason instanceof Error
            ? audioOutcome.reason.message
            : String(audioOutcome.reason);
        sceneErrors.push(`קריינות: ${reason}`);
      }

      const updatedScene: SceneItem = {
        ...scene,
        visualUrl,
        visualModelUsed,
        visualStatus,
        audioBase64,
        audioMimeType,
        audioModelUsed,
        audioBuffer,
        durationSec,
        word_pairs: wordPairs,
        audioStatus,
        errorMessage: sceneErrors.length ? sceneErrors.join(' | ') : undefined,
      };

      setScenes((prev) =>
        prev.map((s) => (s.scene_id === scene.scene_id ? updatedScene : s))
      );

      return updatedScene;
    },
    []
  );

  const resolvedMusicMood = resolveMusicMood(musicStyle, voiceStyle, article);

  const finalizeAudioTimeline = useCallback(
    async (currentScenes: SceneItem[]) => {
      const { scenes: timedScenes, totalDurationSec: total } =
        recalculateTimeline(currentScenes);
      setScenes(timedScenes);
      setTotalDurationSec(total);
      try {
        const speechOnly = await concatenateAudioBuffers(timedScenes, 48000);
        speechOnlyAudioRef.current = speechOnly;
        combinedAudioRef.current = await mixSpeechWithMusic(
          speechOnly,
          resolvedMusicMood,
          musicVolume
        );
      } catch (err) {
        console.warn('Audio concatenation warning:', err);
      }
      return { timedScenes, total };
    },
    [resolvedMusicMood, musicVolume]
  );

  // Re-mix preview audio smoothly whenever the user switches background music style or volume
  useEffect(() => {
    const speechOnly = speechOnlyAudioRef.current;
    if (!speechOnly) return;
    let cancelled = false;
    (async () => {
      try {
        const remixed = await mixSpeechWithMusic(
          speechOnly,
          resolvedMusicMood,
          musicVolume
        );
        if (!cancelled) {
          combinedAudioRef.current = remixed;
        }
      } catch (err) {
        console.warn('Music remix warning:', err);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [resolvedMusicMood, musicVolume]);

  const handleStartGeneration = async () => {
    if (article.trim().length < 40) return;
    stopPlayback();
    skipRasterRef.current = false;
    setErrorMessage(null);
    setExportSuccessNotice(null);
    setScriptModelUsed('');
    setScriptFallbackUsed(false);
    setIsGenerating(true);
    setActiveStep('generating');
    setScenes([]);
    setBitmaps(new Map());
    setCurrentTimeSec(0);
    setGenerationProgress(5);
    setGenerationStage('שלב 1 מתוך 2: מעבד את המאמר לתסריט אנגלי ומיישר כתוביות בעברית...');

    try {
      const scriptData = await postJsonWithGatewayRetry<GeneratedScriptResponse>(
        '/api/script',
        {
          article,
          aspectRatio,
          voiceStyle,
          visualStyle,
        },
        () => {
          setGenerationStage(
            'שרת הענן התעכב (504) — עובר למסלול מהיר וממשיך ביצירת התסריט...'
          );
        }
      );

      setVideoTitleHe(scriptData.video_title_he);
      setColorPalette(scriptData.color_palette);
      setScriptModelUsed(scriptData.model_used || 'gemini-4-hydrogen');
      setScriptFallbackUsed(Boolean(scriptData.fallback_used));

      const initialScenes: SceneItem[] = scriptData.scenes.map((s) => ({
        scene_id: s.scene_id,
        english_narration: s.english_narration,
        image_prompt: s.image_prompt,
        word_pairs: s.word_pairs.map((wp, idx) => ({
          id: `s${s.scene_id}_w${idx}`,
          en: wp.en,
          he: wp.he,
          startOffset: 0,
          endOffset: 0.4,
        })),
        visualUrl: null,
        audioBase64: null,
        audioMimeType: 'audio/wav',
        audioBuffer: null,
        durationSec: 4.5,
        globalStartSec: 0,
        globalEndSec: 4.5,
        visualStatus: 'idle',
        audioStatus: 'idle',
      }));

      setScenes(initialScenes);
      setGenerationProgress(18);
      setGenerationStage(
        `שלב 2 מתוך 2: מפיק תמונות וקריינות באנגלית עבור ${initialScenes.length} סצנות...`
      );

      const results: SceneItem[] = [...initialScenes];
      let completed = 0;
      const batchSize = 2;

      for (let i = 0; i < initialScenes.length; i += batchSize) {
        const batch = initialScenes.slice(i, i + batchSize);
        const batchResults = await Promise.all(
          batch.map((scene, offset) =>
            processSingleScene(
              scene,
              i + offset,
              initialScenes.length,
              scriptData.color_palette,
              aspectRatio,
              voiceStyle,
              visualStyle
            ).then((resScene) => {
              completed += 1;
              const pct = 18 + Math.round((completed / initialScenes.length) * 78);
              setGenerationProgress(pct);
              return resScene;
            })
          )
        );
        batchResults.forEach((resScene, offset) => {
          results[i + offset] = resScene;
        });
      }

      setGenerationStage('מאחד פסקול ומסנכרן כתוביות...');
      await finalizeAudioTimeline(results);
      setGenerationProgress(100);
      setIsGenerating(false);

      const allReady = results.every(
        (s) => s.visualStatus === 'ready' && s.audioStatus === 'ready'
      );
      if (allReady) {
        setActiveStep('editor');
      } else {
        setGenerationStage(
          'חלק מהסצנות נתקלו בשגיאה בהפקה — בדקו את פירוט השגיאה בכל כרטיס ולחצו "נסה סצנה זו שוב".'
        );
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'שגיאה בלתי צפויה בהפקה';
      setErrorMessage(msg);
      setIsGenerating(false);
      setActiveStep('input');
    }
  };

  const handleRetryScene = async (sceneId: number) => {
    const idx = scenes.findIndex((s) => s.scene_id === sceneId);
    if (idx === -1) return;
    const updated = await processSingleScene(
      scenes[idx],
      idx,
      scenes.length,
      colorPalette,
      aspectRatio,
      voiceStyle,
      visualStyle
    );
    const nextScenes = scenes.map((s) => (s.scene_id === sceneId ? updated : s));
    await finalizeAudioTimeline(nextScenes);
  };

  const handleRegenerateVisual = async (sceneId: number) => {
    const idx = scenes.findIndex((s) => s.scene_id === sceneId);
    if (idx === -1) return;
    const scene = scenes[idx];
    setRegeneratingVisualIds((prev) => new Set(prev).add(sceneId));
    try {
      const data = await postJsonWithGatewayRetry<{
        visualUrl: string;
        modelUsed?: string;
        rasterUnavailable?: boolean;
      }>('/api/scene-visual', {
        sceneId: scene.scene_id,
        imagePrompt: scene.image_prompt,
        visualStyle,
        aspectRatio,
        colorPalette,
        sceneIndex: idx,
        totalScenes: scenes.length,
        skipRaster: skipRasterRef.current,
      });

      const { width, height } = getCanvasDimensions(aspectRatio);
      const bmp = await preloadSceneBitmap(data.visualUrl, width, height);
      setBitmaps((prev) => {
        const next = new Map(prev);
        next.set(data.visualUrl, bmp);
        return next;
      });
      setScenes((prev) =>
        prev.map((s) =>
          s.scene_id === sceneId
            ? {
                ...s,
                visualUrl: data.visualUrl,
                visualModelUsed: data.modelUsed,
                visualStatus: 'ready',
              }
            : s
        )
      );
    } catch (err) {
      console.error(err);
    } finally {
      setRegeneratingVisualIds((prev) => {
        const next = new Set(prev);
        next.delete(sceneId);
        return next;
      });
    }
  };

  const handleUpdateHebrewWord = (
    sceneId: number,
    wordId: string,
    newHebrew: string
  ) => {
    setScenes((prev) =>
      prev.map((s) =>
        s.scene_id === sceneId
          ? {
              ...s,
              word_pairs: s.word_pairs.map((wp) =>
                wp.id === wordId ? { ...wp, he: newHebrew } : wp
              ),
            }
          : s
      )
    );
  };

  const startPlaybackFrom = useCallback(
    async (startOffsetSec: number) => {
      stopPlayback();
      const buffer = combinedAudioRef.current;
      const safeStart = Math.max(
        0,
        startOffsetSec >= totalDurationSec - 0.05 ? 0 : startOffsetSec
      );
      setCurrentTimeSec(safeStart);

      const ctx = getSharedAudioContext();
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }

      if (buffer) {
        const source = ctx.createBufferSource();
        source.buffer = buffer;
        source.connect(ctx.destination);
        source.start(0, safeStart);
        audioSourceRef.current = source;
      }

      playStartWallRef.current = ctx.currentTime;
      playStartOffsetRef.current = safeStart;
      setIsPlaying(true);

      const tick = () => {
        const elapsed = ctx.currentTime - playStartWallRef.current;
        const pos = playStartOffsetRef.current + elapsed;
        if (pos >= totalDurationSec) {
          setCurrentTimeSec(totalDurationSec);
          stopPlayback();
          return;
        }
        setCurrentTimeSec(pos);
        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);
    },
    [stopPlayback, totalDurationSec]
  );

  const handleTogglePlay = () => {
    if (isPlaying) {
      stopPlayback();
    } else {
      startPlaybackFrom(currentTimeSec);
    }
  };

  const handleSeek = (timeSec: number) => {
    const clamped = Math.max(0, Math.min(totalDurationSec, timeSec));
    if (isPlaying) {
      startPlaybackFrom(clamped);
    } else {
      setCurrentTimeSec(clamped);
    }
  };

  const handleExportMp4 = async () => {
    if (isExporting || !scenes.length) return;
    stopPlayback();
    setExportSuccessNotice(null);
    setIsExporting(true);
    setExportProgress(1);
    setExportStageLabel('מכין משאבי וידאו...');

    try {
      const result = await exportWhatsAppVideo({
        scenes,
        totalDurationSec,
        aspectRatio,
        bitmaps,
        title: videoTitleHe || 'whatsapp-video',
        showEnglishHint,
        highlightActiveWord,
        musicMood: resolvedMusicMood,
        musicVolume,
        onProgress: (pct, label) => {
          setExportProgress(pct);
          setExportStageLabel(label);
        },
      });

      const url = URL.createObjectURL(result.blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = result.filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);

      const sizeMb = (result.sizeBytes / (1024 * 1024)).toFixed(1);
      setExportSuccessNotice(
        `הקובץ ${result.filename} (${sizeMb} MB) ירד למחשב ומוכן לשיתוף ישיר בוואטסאפ.`
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'שגיאה בייצוא הסרטון';
      setErrorMessage(msg);
    } finally {
      setIsExporting(false);
    }
  };

  const canAccessEditor =
    scenes.length > 0 &&
    scenes.every((s) => s.visualStatus === 'ready' && s.audioStatus === 'ready');

  const activeVisualModels = Array.from(
    new Set(scenes.map((s) => s.visualModelUsed).filter(Boolean))
  ).join(', ');
  const activeAudioModels = Array.from(
    new Set(scenes.map((s) => s.audioModelUsed).filter(Boolean))
  ).join(', ');

  const handleTopBarPrimaryAction = () => {
    if (activeStep === 'editor') {
      handleExportMp4();
    } else {
      handleStartGeneration();
    }
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A] flex flex-col">
      <TopBar
        activeStep={activeStep}
        canAccessEditor={canAccessEditor}
        isGenerating={isGenerating}
        isExporting={isExporting}
        canSubmitArticle={article.trim().length >= 40}
        onSelectStep={(step) => {
          if (step !== 'editor') stopPlayback();
          setActiveStep(step);
        }}
        onPrimaryAction={handleTopBarPrimaryAction}
      />

      {activeStep === 'input' && (
        <InputPanel
          article={article}
          aspectRatio={aspectRatio}
          voiceStyle={voiceStyle}
          visualStyle={visualStyle}
          musicStyle={musicStyle}
          errorMessage={errorMessage}
          onChangeArticle={setArticle}
          onChangeAspectRatio={setAspectRatio}
          onChangeVoiceStyle={setVoiceStyle}
          onChangeVisualStyle={setVisualStyle}
          onChangeMusicStyle={setMusicStyle}
          onGenerate={handleStartGeneration}
        />
      )}

      {activeStep === 'generating' && (
        <GenerationProgress
          videoTitleHe={videoTitleHe}
          stageLabel={generationStage}
          overallProgress={generationProgress}
          scenes={scenes}
          isRunning={isGenerating}
          scriptModelUsed={scriptModelUsed}
          scriptFallbackUsed={scriptFallbackUsed}
          onRetryScene={handleRetryScene}
          onContinueToEditor={() => setActiveStep('editor')}
          onBackToInput={() => setActiveStep('input')}
        />
      )}

      {activeStep === 'editor' && (
        <main className="max-w-[1440px] w-full mx-auto px-6 py-6 flex-1">
          <div className="mb-6 flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-200 pb-4">
            <div>
              <h1 className="text-xl md:text-2xl font-extrabold text-slate-900">
                {videoTitleHe || 'תצוגה מקדימה ועריכת סרטון'}
              </h1>
              <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500 tabular-nums">
                <span>{scenes.length} סצנות</span>
                <span aria-hidden="true">·</span>
                <span>משך כולל: {Math.round(totalDurationSec)} שניות</span>
                <span aria-hidden="true">·</span>
                <span>פורמט {aspectRatio}</span>
                {scriptModelUsed && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono-tabular">תסריט: {scriptModelUsed}</span>
                  </>
                )}
                {activeVisualModels && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono-tabular">תמונות: {activeVisualModels}</span>
                  </>
                )}
                {activeAudioModels && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono-tabular">קריינות: {activeAudioModels}</span>
                  </>
                )}
              </div>
            </div>

            <button
              type="button"
              onClick={() => {
                stopPlayback();
                setActiveStep('input');
              }}
              className="px-4 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition-colors self-start md:self-auto cursor-pointer"
            >
              חזרה לעריכת המאמר
            </button>
          </div>

          {exportSuccessNotice && (
            <div className="mb-5 p-3.5 rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-900 text-sm font-medium flex items-center gap-2.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>{exportSuccessNotice}</span>
            </div>
          )}

          {errorMessage && (
            <div className="mb-5 p-3.5 rounded-xl border border-red-200 bg-red-50 text-red-800 text-sm font-medium">
              {errorMessage}
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            <div className="lg:col-span-5">
              <VideoPreviewPlayer
                scenes={scenes}
                totalDurationSec={totalDurationSec}
                aspectRatio={aspectRatio}
                bitmaps={bitmaps}
                currentTimeSec={currentTimeSec}
                isPlaying={isPlaying}
                showEnglishHint={showEnglishHint}
                highlightActiveWord={highlightActiveWord}
                musicStyle={musicStyle}
                musicVolume={musicVolume}
                isExporting={isExporting}
                exportProgress={exportProgress}
                exportStageLabel={exportStageLabel}
                onTogglePlay={handleTogglePlay}
                onSeek={handleSeek}
                onToggleEnglishHint={() => setShowEnglishHint((v) => !v)}
                onChangeMusicStyle={(style) => {
                  stopPlayback();
                  setMusicStyle(style);
                }}
                onChangeMusicVolume={(vol) => {
                  stopPlayback();
                  setMusicVolume(vol);
                }}
                onExportMp4={handleExportMp4}
              />
            </div>

            <div className="lg:col-span-7">
              <SceneEditorList
                scenes={scenes}
                currentTimeSec={currentTimeSec}
                regeneratingVisualIds={regeneratingVisualIds}
                onJumpToScene={(sec) => startPlaybackFrom(sec)}
                onUpdateHebrewWord={handleUpdateHebrewWord}
                onRegenerateVisual={handleRegenerateVisual}
              />
            </div>
          </div>
        </main>
      )}
    </div>
  );
}
