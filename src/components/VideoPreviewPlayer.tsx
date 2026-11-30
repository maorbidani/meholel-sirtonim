import React, { useEffect, useRef } from 'react';
import { Download, Eye, Pause, Play, RotateCcw } from 'lucide-react';
import type { AspectRatio, SceneItem } from '../types';
import { formatTimecode } from '../lib/audioTiming';
import {
  type BitmapCache,
  getCanvasDimensions,
  renderVideoFrame,
} from '../lib/canvasRenderer';

interface VideoPreviewPlayerProps {
  scenes: SceneItem[];
  totalDurationSec: number;
  aspectRatio: AspectRatio;
  bitmaps: BitmapCache;
  currentTimeSec: number;
  isPlaying: boolean;
  showEnglishHint: boolean;
  highlightActiveWord?: boolean;
  isExporting: boolean;
  exportProgress: number;
  exportStageLabel: string;
  onTogglePlay: () => void;
  onSeek: (timeSec: number) => void;
  onToggleEnglishHint: () => void;
  onExportMp4: () => void;
}

export const VideoPreviewPlayer: React.FC<VideoPreviewPlayerProps> = ({
  scenes,
  totalDurationSec,
  aspectRatio,
  bitmaps,
  currentTimeSec,
  isPlaying,
  showEnglishHint,
  highlightActiveWord = false,
  isExporting,
  exportProgress,
  exportStageLabel,
  onTogglePlay,
  onSeek,
  onToggleEnglishHint,
  onExportMp4,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const { width, height } = getCanvasDimensions(aspectRatio);

  // Redraw canvas whenever time, scenes (e.g., edited Hebrew subtitle words), or bitmaps update
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    renderVideoFrame(
      ctx,
      width,
      height,
      aspectRatio,
      scenes,
      totalDurationSec,
      currentTimeSec,
      bitmaps,
      showEnglishHint,
      highlightActiveWord
    );
  }, [
    width,
    height,
    aspectRatio,
    scenes,
    totalDurationSec,
    currentTimeSec,
    bitmaps,
    showEnglishHint,
    highlightActiveWord,
  ]);

  const activeSceneIdx = Math.max(
    0,
    scenes.findIndex(
      (s) =>
        currentTimeSec >= s.globalStartSec && currentTimeSec < s.globalEndSec
    )
  );
  const displaySceneNum =
    currentTimeSec >= totalDurationSec && scenes.length > 0
      ? scenes.length
      : activeSceneIdx + 1;

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col gap-4">
      {/* Frame Container */}
      <div className="w-full flex justify-center bg-slate-950 rounded-xl py-4 px-3 border border-slate-900">
        <div
          className="relative overflow-hidden rounded-lg bg-slate-900 shadow-lg"
          style={{
            aspectRatio: aspectRatio === '9:16' ? '9 / 16' : '1 / 1',
            width: aspectRatio === '9:16' ? 'min(100%, 340px)' : 'min(100%, 440px)',
          }}
        >
          <canvas
            ref={canvasRef}
            width={width}
            height={height}
            onClick={onTogglePlay}
            className="w-full h-full block cursor-pointer"
          />
        </div>
      </div>

      {/* Transport Controls */}
      <div className="space-y-3">
        <div className="flex items-center gap-3" dir="ltr">
          <button
            type="button"
            onClick={onTogglePlay}
            aria-label={isPlaying ? 'השהה סרטון' : 'נגן סרטון'}
            className="w-10 h-10 rounded-lg bg-slate-900 hover:bg-slate-800 text-white flex items-center justify-center shrink-0 transition-colors cursor-pointer"
          >
            {isPlaying ? (
              <Pause className="w-4 h-4" />
            ) : (
              <Play className="w-4 h-4 translate-x-0.5" />
            )}
          </button>

          <button
            type="button"
            onClick={() => onSeek(0)}
            aria-label="התחל מחדש"
            className="w-9 h-9 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-600 flex items-center justify-center shrink-0 transition-colors cursor-pointer"
          >
            <RotateCcw className="w-4 h-4" />
          </button>

          <input
            type="range"
            min={0}
            max={Math.max(0.1, totalDurationSec)}
            step={0.05}
            value={Math.min(currentTimeSec, totalDurationSec)}
            onChange={(e) => onSeek(Number(e.target.value))}
            aria-label="סרגל זמן וידאו"
            className="flex-1 accent-emerald-600 cursor-pointer h-1.5 bg-slate-200 rounded-lg"
          />

          <span className="text-xs font-mono-tabular text-slate-600 shrink-0 min-w-[92px] text-right">
            {formatTimecode(currentTimeSec)} / {formatTimecode(totalDurationSec)}
          </span>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 pt-1">
          <span className="tabular-nums">
            סצנה {displaySceneNum} מתוך {scenes.length} · {aspectRatio} · 30fps
          </span>

          <button
            type="button"
            onClick={onToggleEnglishHint}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-xs font-medium transition-colors cursor-pointer ${
              showEnglishHint
                ? 'border-emerald-600 bg-emerald-50 text-emerald-800'
                : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
            }`}
          >
            <Eye className="w-3.5 h-3.5" />
            <span>{showEnglishHint ? 'מילה באנגלית: מוצגת' : 'הצג מילה באנגלית מעל הכתובית'}</span>
          </button>
        </div>
      </div>

      {/* Prominent WhatsApp Export CTA + Progress */}
      <div className="pt-3 border-t border-slate-100 space-y-3">
        <button
          type="button"
          disabled={isExporting}
          onClick={onExportMp4}
          className="w-full py-3.5 px-5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-200 disabled:text-slate-500 text-white font-bold text-base inline-flex items-center justify-center gap-2.5 transition-colors cursor-pointer disabled:cursor-not-allowed"
        >
          <Download className="w-5 h-5" />
          <span>
            {isExporting ? 'מייצא סרטון לוואטסאפ...' : 'הורד סרטון לוואטסאפ (MP4)'}
          </span>
        </button>

        {isExporting && (
          <div className="space-y-1.5">
            <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
              <div
                className="h-full bg-emerald-600 transition-all duration-150"
                style={{ width: `${Math.max(2, exportProgress)}%` }}
              />
            </div>
            <div className="flex items-center justify-between text-xs text-slate-600">
              <span>{exportStageLabel}</span>
              <span className="font-mono-tabular font-semibold">{exportProgress}%</span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
