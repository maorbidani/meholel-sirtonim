import React from 'react';
import { Download, Sparkles } from 'lucide-react';
import type { StudioStep } from '../types';

interface TopBarProps {
  activeStep: StudioStep;
  canAccessEditor: boolean;
  isGenerating: boolean;
  isExporting: boolean;
  onSelectStep: (step: StudioStep) => void;
  onPrimaryAction: () => void;
  canSubmitArticle: boolean;
}

export const TopBar: React.FC<TopBarProps> = ({
  activeStep,
  canAccessEditor,
  isGenerating,
  isExporting,
  onSelectStep,
  onPrimaryAction,
  canSubmitArticle,
}) => {
  return (
    <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-sm border-b border-slate-200">
      <div className="max-w-[1440px] mx-auto px-6 h-16 flex items-center justify-between gap-8">
        {/* Zone 1: Brand Wordmark */}
        <button
          type="button"
          onClick={() => onSelectStep('input')}
          className="text-lg font-extrabold tracking-tight text-slate-900 whitespace-nowrap shrink-0 hover:text-emerald-700 transition-colors cursor-pointer"
        >
          סטודיו מאמר לוואטסאפ
        </button>

        {/* Zone 2: Clean Single-Line Navigation Links */}
        <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-500">
          <button
            type="button"
            onClick={() => onSelectStep('input')}
            className={`py-5 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeStep === 'input'
                ? 'border-emerald-600 text-slate-900 font-semibold'
                : 'border-transparent hover:text-slate-800'
            }`}
          >
            1. מאמר והגדרות
          </button>

          <button
            type="button"
            disabled={!isGenerating && !canAccessEditor}
            onClick={() => (isGenerating || canAccessEditor) && onSelectStep('generating')}
            className={`py-5 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
              activeStep === 'generating'
                ? 'border-emerald-600 text-slate-900 font-semibold cursor-pointer'
                : isGenerating || canAccessEditor
                  ? 'border-transparent hover:text-slate-800 cursor-pointer'
                  : 'border-transparent text-slate-300 cursor-not-allowed'
            }`}
          >
            2. הפקת תסריט ומדיה
          </button>

          <button
            type="button"
            disabled={!canAccessEditor}
            onClick={() => canAccessEditor && onSelectStep('editor')}
            className={`py-5 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
              activeStep === 'editor'
                ? 'border-emerald-600 text-slate-900 font-semibold cursor-pointer'
                : canAccessEditor
                  ? 'border-transparent hover:text-slate-800 cursor-pointer'
                  : 'border-transparent text-slate-300 cursor-not-allowed'
            }`}
          >
            3. תצוגה מקדימה וייצוא
          </button>
        </nav>

        {/* Zone 3: Single Primary Action */}
        <div className="flex items-center shrink-0">
          {activeStep === 'editor' ? (
            <button
              type="button"
              disabled={isExporting}
              onClick={onPrimaryAction}
              className="inline-flex items-center gap-2 px-3.5 sm:px-5 py-2 sm:py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 text-white text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-not-allowed"
            >
              <Download className="w-4 h-4 shrink-0" />
              <span className="sm:hidden">
                {isExporting ? 'מייצא...' : 'הורד MP4'}
              </span>
              <span className="hidden sm:inline">
                {isExporting ? 'מייצא סרטון...' : 'הורד סרטון לוואטסאפ (MP4)'}
              </span>
            </button>
          ) : (
            <button
              type="button"
              disabled={isGenerating || !canSubmitArticle}
              onClick={onPrimaryAction}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-200 disabled:text-slate-400 text-white text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-not-allowed"
            >
              <Sparkles className="w-4 h-4 shrink-0" />
              <span>{isGenerating ? 'מפיק סרטון...' : 'צור סרטון מהמאמר'}</span>
            </button>
          )}
        </div>
      </div>
    </header>
  );
};
