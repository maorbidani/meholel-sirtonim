import React from 'react';
import { FileText, Mic, Music, Palette, Smartphone, Square, Sparkles } from 'lucide-react';
import type { AspectRatio, MusicStyle, VisualStyle, VoiceStyle } from '../types';

const SAMPLE_ARTICLE = `המהפכה השקטה של ערי המדבר החכמות: איך אדריכלות קדומה מלמדת את ההייטק המודרני לקרר את העולם

בעשורים האחרונים, ערים ברחבי העולם מתמודדות עם גלי חום קיצוניים שמכפילים את צריכת החשמל למזגנים. אבל מתברר שהפתרון היעיל ביותר לא נמצא רק במעבדות קירור עתידניות, אלא דווקא בשיטות בנייה מדבריות בנות אלפי שנים.

בעיר העתיקה יזד שבלב איראן, ובכפרים מסורתיים בנגב ובמרוקו, האדריכלים הקדומים השתמשו ב"לוכדי רוח" – מגדלים אווירודינמיים שלוכדים בריזה גבוהה וקרירה ומזרימים אותה פנימה אל מרתפי מים תת-קרקעיים. התוצאה: ירידה של עד 12 מעלות צלזיוס בתוך המבנה, בלי טיפת חשמל אחת.

כיום, חוקרים וסטארט-אפים בתחום האקלים משלבים את העקרונות הללו עם חיישנים חכמים וחומרים מבוססי חימר וסיד נושם. במקום קירות זכוכית הלוכדים חום כמו חממה, מגדלים חדשים באירופה ובמזרח התיכון נבנים עם מעטפת כפולה שמחקה טבעית את תנועת האוויר של לוכדי הרוח.

השילוב בין חוכמה מקומית עתיקה לטכנולוגיית סימולציה מתקדמת מוכיח שחדשנות אמיתית לא תמיד דורשת להמציא את הגלגל – לפעמים מספיק להקשיב לרוח שכבר נושבת במדבר.`;

interface InputPanelProps {
  article: string;
  aspectRatio: AspectRatio;
  voiceStyle: VoiceStyle;
  visualStyle: VisualStyle;
  musicStyle: MusicStyle;
  errorMessage: string | null;
  onChangeArticle: (value: string) => void;
  onChangeAspectRatio: (value: AspectRatio) => void;
  onChangeVoiceStyle: (value: VoiceStyle) => void;
  onChangeVisualStyle: (value: VisualStyle) => void;
  onChangeMusicStyle: (value: MusicStyle) => void;
  onGenerate: () => void;
}

const VOICE_OPTIONS: Array<{ id: VoiceStyle; label: string; detail: string }> = [
  { id: 'dramatic_deep', label: 'גבר סמכותי, דרמטי ועמוק', detail: 'קול עבה, חזק ומלא נוכחות לסיפור דרמטי (Fenrir)' },
  { id: 'calm_male', label: 'גבר רגוע ודוקומנטרי', detail: 'טון סמכותי, שקול ומדויק (Charon)' },
  { id: 'warm_female', label: 'אישה חמה ורהוטה', detail: 'קריינות עיתונאית טבעית ונעימה (Kore)' },
  { id: 'energetic_narrator', label: 'קריינות אנרגטית', detail: 'קצב מהיר וסוחף לרשתות חברתיות (Puck)' },
];

const VISUAL_OPTIONS: Array<{ id: VisualStyle; label: string; detail: string }> = [
  { id: 'cinematic_realism', label: 'ריאליזם קולנועי', detail: 'דמויות וסצנות חיות עם תאורה דרמטית ואווירה דוקומנטרית' },
  { id: 'minimalist_editorial', label: 'איור עיתונאי סיפורי', detail: 'דמויות וסביבות ברורות בסגנון איור מגזין' },
  { id: 'warm_watercolor', label: 'צבעי מים חמים', detail: 'שכבות צבע רכות ואורגניות של דמויות ונופים' },
  { id: 'modern_3d', label: 'תלת-ממד סיפורי', detail: 'דמויות וסצנות מפוסלות בתאורת סטודיו עשירה' },
];

const MUSIC_OPTIONS: Array<{ id: MusicStyle; label: string }> = [
  { id: 'auto', label: 'התאמה אוטומטית למאמר' },
  { id: 'cinematic_drama', label: 'דרמה קולנועית (צ׳לו ופסנתר)' },
  { id: 'warm_inspiration', label: 'השראה חמה ומרגשת' },
  { id: 'calm_documentary', label: 'דוקומנטרי רגוע ועמוק' },
  { id: 'energetic_pulse', label: 'קצבי ומודרני' },
  { id: 'none', label: 'ללא מנגינת רקע' },
];

export const InputPanel: React.FC<InputPanelProps> = ({
  article,
  aspectRatio,
  voiceStyle,
  visualStyle,
  musicStyle,
  errorMessage,
  onChangeArticle,
  onChangeAspectRatio,
  onChangeVoiceStyle,
  onChangeVisualStyle,
  onChangeMusicStyle,
  onGenerate,
}) => {
  const wordCount = article.trim() ? article.trim().split(/\s+/).length : 0;
  const charCount = article.length;
  const canGenerate = article.trim().length >= 40;

  return (
    <main className="max-w-[1440px] mx-auto px-6 py-8">
      {/* Page Header */}
      <div className="mb-8 flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-slate-200 pb-6">
        <div className="max-w-2xl">
          <h1
            className="text-2xl md:text-3xl font-extrabold text-slate-900 tracking-tight"
            style={{ textWrap: 'balance' }}
          >
            הפכו כל מאמר בעברית לסרטון וואטסאפ מלוטש באנגלית עם כתוביות מסונכרנות
          </h1>
          <p className="mt-2 text-sm md:text-base text-slate-600 leading-relaxed">
            הדביקו מאמר בעברית, בחרו יחס תצוגה וסגנון קריינות — והמערכת תפיק תסריט אנגלי עד 3 דקות, 10–16 סצנות הממחישות את הסיפור בתנועת Ken Burns וכתוביות עבריות נקיות ומסונכרנות לשמע.
          </p>
        </div>

        <button
          type="button"
          onClick={() => onChangeArticle(SAMPLE_ARTICLE)}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer self-start md:self-auto"
        >
          <FileText className="w-4 h-4 text-emerald-600" />
          <span>טען מאמר לדוגמה</span>
        </button>
      </div>

      {errorMessage && (
        <div className="mb-6 p-4 rounded-xl border border-red-200 bg-red-50 text-red-800 text-sm font-medium">
          {errorMessage}
        </div>
      )}

      {/* 2-Column Studio Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
        {/* Right Column (RTL Primary): Article Input */}
        <section className="lg:col-span-7 flex flex-col bg-white border border-slate-200 rounded-xl p-6">
          <div className="flex items-center justify-between gap-4 mb-3">
            <label htmlFor="article-input" className="text-base font-bold text-slate-900">
              תוכן המאמר בעברית
            </label>
            <div className="flex items-center gap-2 text-xs text-slate-500 tabular-nums">
              <span>{wordCount.toLocaleString('he-IL')} מילים</span>
              <span aria-hidden="true">·</span>
              <span>{charCount.toLocaleString('he-IL')} תווים</span>
            </div>
          </div>

          <textarea
            id="article-input"
            dir="rtl"
            value={article}
            onChange={(e) => onChangeArticle(e.target.value)}
            placeholder="הדביקו כאן את המאמר בעברית (מינימום 40 תווים). המערכת תתאים אותו לתסריט קריינות באנגלית באורך של עד 3 דקות ותשמור על המסרים המרכזיים..."
            className="flex-1 min-h-[380px] lg:min-h-[480px] w-full resize-y rounded-lg border border-slate-200 bg-slate-50/60 p-4 text-base text-slate-900 placeholder:text-slate-400 leading-relaxed focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 transition-colors"
          />

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
            <span>מגבלת יעד אוטומטית: 350–400 מילים באנגלית (עד 3:00 דקות לוואטסאפ)</span>
            {article.length > 0 && (
              <button
                type="button"
                onClick={() => onChangeArticle('')}
                className="text-slate-500 hover:text-slate-900 underline cursor-pointer"
              >
                נקה טקסט
              </button>
            )}
          </div>
        </section>

        {/* Left Column (RTL Secondary): Production Controls */}
        <aside className="lg:col-span-5 flex flex-col justify-between bg-white border border-slate-200 rounded-xl p-6 space-y-6">
          <div className="space-y-6">
            {/* Aspect Ratio Selector */}
            <div>
              <div className="flex items-center gap-2 mb-3">
                <Smartphone className="w-4 h-4 text-slate-600" />
                <h2 className="text-sm font-bold text-slate-900">יחס תצוגה לוואטסאפ</h2>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => onChangeAspectRatio('9:16')}
                  className={`flex flex-col items-start gap-1 p-3.5 rounded-lg border text-right transition-colors cursor-pointer ${
                    aspectRatio === '9:16'
                      ? 'border-emerald-600 bg-emerald-50/60 text-slate-900'
                      : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between w-full">
                    <span className="text-sm font-bold">9:16 אנכי</span>
                    <span className="w-3.5 h-6 rounded-xs border-2 border-current opacity-75" />
                  </div>
                  <span className="text-xs text-slate-500">סטטוס / רילס (ברירת מחדל)</span>
                </button>

                <button
                  type="button"
                  onClick={() => onChangeAspectRatio('1:1')}
                  className={`flex flex-col items-start gap-1 p-3.5 rounded-lg border text-right transition-colors cursor-pointer ${
                    aspectRatio === '1:1'
                      ? 'border-emerald-600 bg-emerald-50/60 text-slate-900'
                      : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between w-full">
                    <span className="text-sm font-bold">1:1 ריבועי</span>
                    <Square className="w-4 h-4 opacity-75" />
                  </div>
                  <span className="text-xs text-slate-500">פיד וואטסאפ וקבוצות</span>
                </button>
              </div>
            </div>

            <hr className="border-slate-100" />

            {/* Voice Style Selector */}
            <div>
              <div className="flex items-center gap-2 mb-3">
                <Mic className="w-4 h-4 text-slate-600" />
                <h2 className="text-sm font-bold text-slate-900">סגנון קריינות באנגלית</h2>
              </div>
              <div className="space-y-2">
                {VOICE_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onChangeVoiceStyle(opt.id)}
                    className={`w-full flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg border text-right transition-colors cursor-pointer ${
                      voiceStyle === opt.id
                        ? 'border-emerald-600 bg-emerald-50/60'
                        : 'border-slate-200 bg-white hover:bg-slate-50'
                    }`}
                  >
                    <div>
                      <div className="text-sm font-semibold text-slate-900">{opt.label}</div>
                      <div className="text-xs text-slate-500">{opt.detail}</div>
                    </div>
                    <span
                      className={`w-4 h-4 rounded-full border-2 shrink-0 flex items-center justify-center ${
                        voiceStyle === opt.id ? 'border-emerald-600' : 'border-slate-300'
                      }`}
                    >
                      {voiceStyle === opt.id && (
                        <span className="w-2 h-2 rounded-full bg-emerald-600" />
                      )}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            <hr className="border-slate-100" />

            {/* Visual Style Selector */}
            <div>
              <div className="flex items-center gap-2 mb-3">
                <Palette className="w-4 h-4 text-slate-600" />
                <h2 className="text-sm font-bold text-slate-900">סגנון ויזואלי לסצנות</h2>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {VISUAL_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onChangeVisualStyle(opt.id)}
                    className={`p-3 rounded-lg border text-right transition-colors cursor-pointer ${
                      visualStyle === opt.id
                        ? 'border-emerald-600 bg-emerald-50/60'
                        : 'border-slate-200 bg-white hover:bg-slate-50'
                    }`}
                  >
                    <div className="text-sm font-semibold text-slate-900">{opt.label}</div>
                    <div className="text-xs text-slate-500 mt-0.5 leading-snug">{opt.detail}</div>
                  </button>
                ))}
              </div>
            </div>
            <hr className="border-slate-100" />

            {/* Background Music Selector */}
            <div>
              <div className="flex items-center justify-between gap-2 mb-2.5">
                <div className="flex items-center gap-2">
                  <Music className="w-4 h-4 text-slate-600" />
                  <h2 className="text-sm font-bold text-slate-900">מנגינת רקע לדיבור</h2>
                </div>
                <span className="text-[11px] text-slate-500">מונמכת אוטומטית בזמן דיבור</span>
              </div>
              <select
                value={musicStyle}
                onChange={(e) => onChangeMusicStyle(e.target.value as MusicStyle)}
                aria-label="בחירת מנגינת רקע"
                className="w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-sm font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 cursor-pointer"
              >
                {MUSIC_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Primary Action Footer */}
          <div className="pt-4 border-t border-slate-100">
            <button
              type="button"
              disabled={!canGenerate}
              onClick={onGenerate}
              className="w-full py-3.5 px-5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-200 disabled:text-slate-400 text-white font-bold text-base inline-flex items-center justify-center gap-2.5 transition-colors cursor-pointer disabled:cursor-not-allowed"
            >
              <Sparkles className="w-5 h-5" />
              <span>צור סרטון מהמאמר</span>
            </button>
            <p className="mt-2.5 text-center text-xs text-slate-500">
              8–12 סצנות מונפשות · מנגינת רקע מותאמת · ייצוא MP4 מתחת ל-25MB
            </p>
          </div>
        </aside>
      </div>
    </main>
  );
};
