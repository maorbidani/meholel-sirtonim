export type AspectRatio = '9:16' | '1:1';

export type VoiceStyle =
  | 'dramatic_deep'
  | 'calm_male'
  | 'warm_female'
  | 'energetic_narrator';

export type VisualStyle =
  | 'cinematic_realism'
  | 'minimalist_editorial'
  | 'warm_watercolor'
  | 'modern_3d';

export type MusicStyle =
  | 'auto'
  | 'cinematic_drama'
  | 'warm_inspiration'
  | 'calm_documentary'
  | 'energetic_pulse'
  | 'none';

export interface WordPair {
  id: string;
  en: string;
  he: string;
  /** Start time relative to scene start (seconds) */
  startOffset: number;
  /** End time relative to scene start (seconds) */
  endOffset: number;
}

export interface SceneItem {
  scene_id: number;
  english_narration: string;
  image_prompt: string;
  word_pairs: WordPair[];
  /** Data URL of generated scene visual (SVG data URI or raster) */
  visualUrl: string | null;
  /** Base64 WAV audio returned by TTS */
  audioBase64: string | null;
  audioMimeType: string;
  /** Decoded AudioBuffer in browser */
  audioBuffer?: AudioBuffer | null;
  /** Exact duration of audio in seconds */
  durationSec: number;
  /** Global timeline start (seconds) */
  globalStartSec: number;
  /** Global timeline end (seconds) */
  globalEndSec: number;
  /** Status flags for progressive UI */
  visualStatus: 'idle' | 'loading' | 'ready' | 'error';
  audioStatus: 'idle' | 'loading' | 'ready' | 'error';
  visualModelUsed?: string;
  audioModelUsed?: string;
  errorMessage?: string;
}

export interface GeneratedScriptResponse {
  video_title_he: string;
  color_palette: string[];
  total_english_words: number;
  model_used: string;
  fallback_used?: boolean;
  scenes: Array<{
    scene_id: number;
    english_narration: string;
    image_prompt: string;
    word_pairs: Array<{ en: string; he: string }>;
  }>;
}

export type StudioStep = 'input' | 'generating' | 'editor';
