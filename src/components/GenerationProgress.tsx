import React from 'react';
import { Check, Loader2, RefreshCw, AlertCircle, ArrowLeft } from 'lucide-react';
import type { SceneItem } from '../types';

interface GenerationProgressProps {
  videoTitleHe: string;
  stageLabel: string;
  overallProgress: number;
  scenes: SceneItem[];
  isRunning: boolean;
  scriptModelUsed?: string;
  scriptFallbackUsed?: boolean;
  onRetryScene: (sceneId: number) => void;
  onContinueToEditor: () => void;
  onBackToInput: () => void;
}

export const GenerationProgress: React.FC<GenerationProgressProps> = ({
  videoTitleHe,
  stageLabel,
  overallProgress,
  scenes,
  isRunning,
  scriptModelUsed,
  scriptFallbackUsed,
  onRetryScene,
  onContinueToEditor,
  onBackToInput,
}) => {
  const readyCount = scenes.filter(
    (s) => s.visualStatus === 'ready' && s.audioStatus === 'ready'
  ).length;
  const allReady = scenes.length > 0 && readyCount === scenes.length && !isRunning;
  const activeVisualModel = scenes.find((s) => s.visualModelUsed)?.visualModelUsed;
  const activeAudioModel = scenes.find((s) => s.audioModelUsed)?.audioModelUsed;

  return (
    <main className="max-w-[1200px] mx-auto px-6 py-10">
      <div className="bg-white border border-slate-200 rounded-xl p-6 md:p-8">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-6 border-b border-slate-100">
          <div>
            <h1 className="text-xl md:text-2xl font-extrabold text-slate-900">
              {videoTitleHe || 'מפיק את הסרטון מהמאמר...'}
            </h1>
            <p className="mt-1 text-sm text-slate-600">{stageLabel}</p>
            {(scriptModelUsed || activeVisualModel || activeAudioModel) && (
              <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-500 font-mono-tabular">
                {scriptModelUsed && (
                  <span>
                    תסריט: {scriptModelUsed}
                    {scriptFallbackUsed ? ' (מודל חלופי)' : ''}
                  </span>
                )}
                {activeVisualModel && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>תמונות: {activeVisualModel}</span>
                  </>
                )}
                {activeAudioModel && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>קריינות: {activeAudioModel}</span>
                  </>
                )}
              </div>
            )}
          </div>

          <div className="flex items-center gap-3">
            <span className="text-2xl font-extrabold text-emerald-700 font-mono-tabular">
              {overallProgress}%
            </span>
            {allReady && (
              <button
                type="button"
                onClick={onContinueToEditor}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold transition-colors cursor-pointer"
              >
                <span>עבור לתצוגה מקדימה ועריכה</span>
                <ArrowLeft className="w-4 h-4" />
              </button>
            )}
            {!isRunning && !allReady && (
              <button
                type="button"
                onClick={onBackToInput}
                className="px-4 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-sm font-medium cursor-pointer"
              >
                חזרה לעריכת המאמר
              </button>
            )}
          </div>
        </div>

        {/* Clean Progress Track */}
        <div className="mt-6">
          <div className="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden">
            <div
              className="h-full bg-emerald-600 transition-all duration-300"
              style={{ width: `${Math.max(2, overallProgress)}%` }}
            />
          </div>
          {scenes.length > 0 && (
            <div className="mt-2.5 flex items-center justify-between text-xs text-slate-500 tabular-nums">
              <span>
                הושלמו {readyCount} מתוך {scenes.length} סצנות (ויזואל + קריינות)
              </span>
              <span>סנכרון כתוביות מופעל אוטומטית</span>
            </div>
          )}
        </div>

        {/* Scene Pipeline Grid */}
        {scenes.length > 0 ? (
          <div className="mt-8 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {scenes.map((scene, idx) => {
              const hasError =
                scene.visualStatus === 'error' || scene.audioStatus === 'error';
              const isSceneReady =
                scene.visualStatus === 'ready' && scene.audioStatus === 'ready';

              return (
                <div
                  key={scene.scene_id}
                  className="border border-slate-200 rounded-lg p-4 bg-slate-50/40 flex flex-col justify-between gap-3"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-2">
                      <span className="text-xs font-bold text-slate-700 tabular-nums">
                        סצנה {idx + 1}
                      </span>
                      <div className="flex items-center gap-2 text-xs">
                        <StatusIndicator
                          label="תמונה"
                          status={scene.visualStatus}
                        />
                        <span className="text-slate-300" aria-hidden="true">
                          ·
                        </span>
                        <StatusIndicator
                          label="קריינות"
                          status={scene.audioStatus}
                        />
                      </div>
                    </div>

                    <p
                      dir="ltr"
                      className="font-en text-xs text-slate-600 line-clamp-2 leading-relaxed text-left"
                    >
                      {scene.english_narration}
                    </p>
                  </div>

                  {scene.visualUrl ? (
                    <div className="h-24 w-full rounded-md overflow-hidden bg-slate-900 border border-slate-200">
                      <img
                        src={scene.visualUrl}
                        alt={`תצוגת סצנה ${idx + 1}`}
                        referrerPolicy="no-referrer"
                        onError={(e) => {
                          (e.currentTarget as HTMLImageElement).style.display = 'none';
                        }}
                        className="w-full h-full object-cover object-top"
                      />
                    </div>
                  ) : (
                    <div className="h-24 w-full rounded-md bg-slate-100 border border-slate-200 flex items-center justify-center text-xs text-slate-400">
                      {scene.visualStatus === 'loading' ? 'מייצר איור סצנה...' : 'בהמתנה'}
                    </div>
                  )}

                  {hasError && (
                    <div className="space-y-2">
                      {scene.errorMessage && (
                        <p className="text-[11px] text-red-700 bg-red-50 border border-red-200 rounded px-2 py-1 leading-snug break-words">
                          {scene.errorMessage}
                        </p>
                      )}
                      <button
                        type="button"
                        onClick={() => onRetryScene(scene.scene_id)}
                        className="w-full inline-flex items-center justify-center gap-1.5 py-1.5 px-3 rounded-md border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 text-xs font-semibold cursor-pointer"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>נסה סצנה זו שוב</span>
                      </button>
                    </div>
                  )}

                  {isSceneReady && scene.durationSec > 0 && (
                    <div className="text-xs text-slate-500 font-mono-tabular">
                      משך סצנה: {scene.durationSec.toFixed(1)} שניות
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="mt-8 py-12 flex flex-col items-center justify-center text-center border border-dashed border-slate-200 rounded-lg bg-slate-50/50">
            <Loader2 className="w-7 h-7 text-emerald-600 animate-spin mb-3" />
            <p className="text-sm font-semibold text-slate-800">
              מעבד את המאמר ובונה תסריט אנגלי + סנכרון מילים בעברית...
            </p>
            <p className="text-xs text-slate-500 mt-1">
              הפעולה אורכת לרוב כ-6 עד 12 שניות
            </p>
          </div>
        )}
      </div>
    </main>
  );
};

function StatusIndicator({
  label,
  status,
}: {
  label: string;
  status: 'idle' | 'loading' | 'ready' | 'error';
}) {
  if (status === 'ready') {
    return (
      <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
        <Check className="w-3 h-3" />
        {label}
      </span>
    );
  }
  if (status === 'loading') {
    return (
      <span className="inline-flex items-center gap-1 text-slate-600 font-medium">
        <Loader2 className="w-3 h-3 animate-spin" />
        {label}
      </span>
    );
  }
  if (status === 'error') {
    return (
      <span className="inline-flex items-center gap-1 text-red-600 font-medium">
        <AlertCircle className="w-3 h-3" />
        {label}
      </span>
    );
  }
  return <span className="text-slate-400">{label}</span>;
}
