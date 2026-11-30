import React from 'react';
import { Loader2, Play, RefreshCw } from 'lucide-react';
import type { SceneItem } from '../types';
import { formatTimecode } from '../lib/audioTiming';

interface SceneEditorListProps {
  scenes: SceneItem[];
  currentTimeSec: number;
  regeneratingVisualIds: Set<number>;
  onJumpToScene: (startSec: number) => void;
  onUpdateHebrewWord: (sceneId: number, wordId: string, newHebrew: string) => void;
  onRegenerateVisual: (sceneId: number) => void;
}

export const SceneEditorList: React.FC<SceneEditorListProps> = ({
  scenes,
  currentTimeSec,
  regeneratingVisualIds,
  onJumpToScene,
  onUpdateHebrewWord,
  onRegenerateVisual,
}) => {
  return (
    <div className="bg-white border border-slate-200 rounded-xl flex flex-col max-h-[820px]">
      <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-4 shrink-0">
        <div>
          <h2 className="text-base font-bold text-slate-900">
            עריכת כתוביות מילה-אחר-מילה וויזואל סצנות
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            לחצו על כל מילה בעברית כדי לערוך את התרגום החי, או הפיקו מחדש תמונה לסצנה.
          </p>
        </div>
        <span className="text-xs font-mono-tabular text-slate-500 shrink-0">
          {scenes.length} סצנות
        </span>
      </div>

      <div className="flex-1 overflow-y-auto studio-scroll divide-y divide-slate-100 p-4 space-y-4">
        {scenes.map((scene, idx) => {
          const isActiveScene =
            currentTimeSec >= scene.globalStartSec &&
            currentTimeSec < scene.globalEndSec;
          const localTime = Math.max(0, currentTimeSec - scene.globalStartSec);
          const isRegenerating = regeneratingVisualIds.has(scene.scene_id);

          return (
            <article
              key={scene.scene_id}
              className={`pt-4 first:pt-0 transition-colors ${
                isActiveScene ? 'bg-emerald-50/35 -mx-2 px-2 py-3 rounded-lg' : ''
              }`}
            >
              {/* Scene Header Row */}
              <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => onJumpToScene(scene.globalStartSec)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-bold transition-colors cursor-pointer ${
                      isActiveScene
                        ? 'bg-emerald-600 text-white'
                        : 'bg-slate-100 hover:bg-slate-200 text-slate-800'
                    }`}
                  >
                    <Play className="w-3 h-3" />
                    <span>סצנה {idx + 1}</span>
                  </button>

                  <span className="text-xs font-mono-tabular text-slate-500">
                    {formatTimecode(scene.globalStartSec)} –{' '}
                    {formatTimecode(scene.globalEndSec)} ({scene.durationSec.toFixed(1)}ש)
                    {scene.visualModelUsed ? ` · ${scene.visualModelUsed}` : ''}
                  </span>
                </div>

                <button
                  type="button"
                  disabled={isRegenerating}
                  onClick={() => onRegenerateVisual(scene.scene_id)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-60 text-slate-700 text-xs font-medium transition-colors cursor-pointer disabled:cursor-not-allowed"
                >
                  {isRegenerating ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-600" />
                  ) : (
                    <RefreshCw className="w-3.5 h-3.5 text-slate-500" />
                  )}
                  <span>{isRegenerating ? 'מחדש ויזואל...' : 'צור ויזואל מחדש'}</span>
                </button>
              </div>

              {/* Thumbnail + English Narration */}
              <div className="flex items-start gap-3.5 mb-3">
                <button
                  type="button"
                  onClick={() => onJumpToScene(scene.globalStartSec)}
                  className="w-16 h-20 rounded-md overflow-hidden border border-slate-200 bg-slate-900 shrink-0 cursor-pointer relative group"
                >
                  {scene.visualUrl ? (
                    <img
                      src={scene.visualUrl}
                      alt={`תמונת סצנה ${idx + 1}`}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover object-top"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-[10px] text-slate-400">
                      ללא תמונה
                    </div>
                  )}
                </button>

                <div className="flex-1 min-w-0">
                  <p
                    dir="ltr"
                    className="font-en text-xs text-slate-700 leading-relaxed text-left bg-slate-50 border border-slate-200/80 rounded-lg px-3 py-2"
                  >
                    {scene.english_narration}
                  </p>
                </div>
              </div>

              {/* Word-by-Word Interactive Hebrew Subtitle Editor */}
              <div className="flex flex-wrap gap-1.5" dir="rtl">
                {scene.word_pairs.map((wp) => {
                  const isWordActive =
                    isActiveScene &&
                    localTime >= wp.startOffset &&
                    localTime <= wp.endOffset;

                  return (
                    <div
                      key={wp.id}
                      className={`inline-flex flex-col rounded-md border px-2 py-1 transition-colors ${
                        isWordActive
                          ? 'border-amber-400 bg-amber-50'
                          : 'border-slate-200 bg-white focus-within:border-emerald-600'
                      }`}
                    >
                      <input
                        type="text"
                        dir="rtl"
                        value={wp.he}
                        onChange={(e) =>
                          onUpdateHebrewWord(scene.scene_id, wp.id, e.target.value)
                        }
                        aria-label={`תרגום עברי למילה ${wp.en}`}
                        style={{
                          width: `${Math.max(3.2, wp.he.length * 0.72 + 0.8)}rem`,
                        }}
                        className="text-xs font-bold text-slate-900 bg-transparent focus:outline-none text-center"
                      />
                      <span
                        dir="ltr"
                        className="font-en text-[10px] text-slate-400 text-center leading-tight select-none"
                      >
                        {wp.en}
                      </span>
                    </div>
                  );
                })}
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
};
