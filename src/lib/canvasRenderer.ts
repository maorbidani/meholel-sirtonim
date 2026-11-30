import type { AspectRatio, SceneItem, WordPair } from '../types';

export type BitmapCache = Map<string, HTMLCanvasElement>;

export function getCanvasDimensions(aspectRatio: AspectRatio): { width: number; height: number } {
  return aspectRatio === '1:1'
    ? { width: 960, height: 960 }
    : { width: 720, height: 1280 };
}

export function buildFallbackCanvas(
  targetWidth: number,
  targetHeight: number,
  seed = 1
): HTMLCanvasElement {
  const offscreen = document.createElement('canvas');
  offscreen.width = targetWidth;
  offscreen.height = targetHeight;
  const ctx = offscreen.getContext('2d');
  if (ctx) {
    const grad = ctx.createLinearGradient(0, 0, targetWidth * 0.25, targetHeight);
    grad.addColorStop(0, '#0F172A');
    grad.addColorStop(0.55, '#1E3A5F');
    grad.addColorStop(1, '#050811');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, targetWidth, targetHeight);

    const cx = targetWidth * (0.3 + ((seed * 19) % 40) / 100);
    const cy = targetHeight * (0.28 + ((seed * 23) % 26) / 100);
    const rad = ctx.createRadialGradient(cx, cy, 10, cx, cy, targetWidth * 0.55);
    rad.addColorStop(0, 'rgba(16, 185, 129, 0.42)');
    rad.addColorStop(1, 'rgba(16, 185, 129, 0)');
    ctx.fillStyle = rad;
    ctx.fillRect(0, 0, targetWidth, targetHeight);
  }
  return offscreen;
}

export function isValidSvgDataUrl(url: string): boolean {
  if (!url.startsWith('data:image/svg+xml;base64,')) return true;
  try {
    const b64 = url.slice('data:image/svg+xml;base64,'.length);
    const bin = atob(b64);
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    const xml = new TextDecoder('utf-8').decode(bytes);
    const doc = new DOMParser().parseFromString(xml, 'image/svg+xml');
    return !doc.querySelector('parsererror');
  } catch {
    return false;
  }
}

export async function preloadSceneBitmap(
  visualUrl: string,
  targetWidth: number,
  targetHeight: number,
  seed = 1
): Promise<HTMLCanvasElement> {
  if (!isValidSvgDataUrl(visualUrl)) {
    return buildFallbackCanvas(targetWidth, targetHeight, seed);
  }
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const offscreen = document.createElement('canvas');
      offscreen.width = targetWidth;
      offscreen.height = targetHeight;
      const ctx = offscreen.getContext('2d');
      if (!ctx) {
        resolve(buildFallbackCanvas(targetWidth, targetHeight, seed));
        return;
      }
      const srcAspect = img.naturalWidth / Math.max(1, img.naturalHeight);
      const dstAspect = targetWidth / targetHeight;
      let sx = 0;
      let sy = 0;
      let sw = img.naturalWidth;
      let sh = img.naturalHeight;
      if (srcAspect > dstAspect) {
        sw = img.naturalHeight * dstAspect;
        sx = (img.naturalWidth - sw) / 2;
      } else if (srcAspect < dstAspect) {
        sh = img.naturalWidth / dstAspect;
        sy = (img.naturalHeight - sh) / 2;
      }
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, targetWidth, targetHeight);
      resolve(offscreen);
    };
    img.onerror = () => {
      resolve(buildFallbackCanvas(targetWidth, targetHeight, seed));
    };
    img.src = visualUrl;
  });
}

function easeInOutSine(t: number): number {
  const clamped = Math.max(0, Math.min(1, t));
  return 0.5 - 0.5 * Math.cos(Math.PI * clamped);
}

function drawKenBurnsImage(
  ctx: CanvasRenderingContext2D,
  bitmap: HTMLCanvasElement,
  width: number,
  height: number,
  progress: number,
  sceneIndex: number,
  alpha: number
) {
  const eased = easeInOutSine(progress);
  const mode = sceneIndex % 4;

  let scale = 1.0;
  let panX = 0;
  let panY = 0;

  if (mode === 0) {
    // Slow zoom in + gentle upward drift
    scale = 1.02 + eased * 0.11;
    panX = (eased - 0.5) * width * 0.025;
    panY = (0.5 - eased) * height * 0.03;
  } else if (mode === 1) {
    // Slow zoom out + right-to-left pan
    scale = 1.13 - eased * 0.1;
    panX = (0.5 - eased) * width * 0.04;
    panY = (eased - 0.5) * height * 0.02;
  } else if (mode === 2) {
    // Diagonal zoom in
    scale = 1.0 + eased * 0.12;
    panX = (eased - 0.5) * -width * 0.035;
    panY = (eased - 0.5) * -height * 0.025;
  } else {
    // Subtle zoom out centered
    scale = 1.12 - eased * 0.09;
    panX = (eased - 0.5) * width * 0.02;
    panY = (0.5 - eased) * height * 0.025;
  }

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(width / 2 + panX, height / 2 + panY);
  ctx.scale(scale, scale);
  ctx.drawImage(bitmap, -width / 2, -height / 2, width, height);
  ctx.restore();
}

interface SubtitleChunk {
  words: WordPair[];
}

function buildSubtitleChunks(wordPairs: WordPair[]): SubtitleChunk[] {
  const chunks: SubtitleChunk[] = [];
  let current: WordPair[] = [];
  let charCount = 0;

  for (const pair of wordPairs) {
    const cleanHe = pair.he.trim();
    if (!cleanHe) continue;

    const nextLen = charCount + cleanHe.length + (current.length > 0 ? 1 : 0);
    if (current.length >= 6 || (current.length >= 3 && nextLen > 34)) {
      chunks.push({ words: current });
      current = [pair];
      charCount = cleanHe.length;
    } else {
      current.push(pair);
      charCount = nextLen;
      if (/[.!?]$/.test(cleanHe) && current.length >= 2) {
        chunks.push({ words: current });
        current = [];
        charCount = 0;
      }
    }
  }
  if (current.length > 0) {
    chunks.push({ words: current });
  }
  return chunks;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function renderSubtitles(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  aspectRatio: AspectRatio,
  scene: SceneItem,
  localTime: number,
  showEnglishHint: boolean,
  highlightActiveWord = false
) {
  const chunks = buildSubtitleChunks(scene.word_pairs);
  if (!chunks.length) return;

  // Find active word index across all pairs
  let activeWordId: string | null = null;
  let activeWordIndex = -1;
  for (let i = 0; i < scene.word_pairs.length; i++) {
    const wp = scene.word_pairs[i];
    if (localTime >= wp.startOffset && localTime <= wp.endOffset) {
      activeWordId = wp.id;
      activeWordIndex = i;
      break;
    }
  }
  if (activeWordId === null && scene.word_pairs.length > 0) {
    if (localTime < scene.word_pairs[0].startOffset) {
      activeWordId = scene.word_pairs[0].id;
      activeWordIndex = 0;
    } else {
      const last = scene.word_pairs[scene.word_pairs.length - 1];
      activeWordId = last.id;
      activeWordIndex = scene.word_pairs.length - 1;
    }
  }

  let activeChunk = chunks[0];
  for (const ch of chunks) {
    if (ch.words.some((w) => w.id === activeWordId)) {
      activeChunk = ch;
      break;
    }
  }

  const fontSize = aspectRatio === '9:16' ? 38 : 42;
  const lineHeight = fontSize * 1.42;
  const maxBoxWidth = width * 0.86;
  const spaceWidth = fontSize * 0.34;
  const horizontalPad = 28;
  const verticalPad = 18;

  ctx.save();
  ctx.font = `700 ${fontSize}px Heebo, system-ui, sans-serif`;
  ctx.textBaseline = 'middle';

  // Wrap chunk words into 1 or 2 RTL lines
  const lines: Array<Array<{ pair: WordPair; text: string; width: number; globalIdx: number }>> = [[]];
  let currentLineWidth = 0;

  for (const wp of activeChunk.words) {
    const text = wp.he.trim();
    if (!text) continue;
    const wWidth = ctx.measureText(text).width;
    const gIdx = scene.word_pairs.findIndex((p) => p.id === wp.id);
    const needed = currentLineWidth === 0 ? wWidth : currentLineWidth + spaceWidth + wWidth;
    if (needed > maxBoxWidth - horizontalPad * 2 && lines[lines.length - 1].length > 0) {
      lines.push([{ pair: wp, text, width: wWidth, globalIdx: gIdx }]);
      currentLineWidth = wWidth;
    } else {
      lines[lines.length - 1].push({ pair: wp, text, width: wWidth, globalIdx: gIdx });
      currentLineWidth = needed;
    }
  }

  const lineWidths = lines.map(
    (line) =>
      line.reduce((sum, item) => sum + item.width, 0) +
      Math.max(0, line.length - 1) * spaceWidth
  );
  const widestLine = Math.max(...lineWidths, 120);
  const boxWidth = Math.min(maxBoxWidth, widestLine + horizontalPad * 2);
  const boxHeight = lines.length * lineHeight + verticalPad * 2;
  const boxX = (width - boxWidth) / 2;
  const boxBottomY = aspectRatio === '9:16' ? height * 0.86 : height * 0.89;
  const boxY = boxBottomY - boxHeight;

  // High-contrast rounded subtitle box
  ctx.fillStyle = 'rgba(9, 13, 24, 0.84)';
  drawRoundedRect(ctx, boxX, boxY, boxWidth, boxHeight, 20);
  ctx.fill();

  ctx.lineWidth = 1.5;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
  ctx.stroke();

  // Render each line RTL (word 0 at the right edge of the centered line, moving leftward)
  lines.forEach((line, lineIdx) => {
    const totalLineW = lineWidths[lineIdx];
    let rightCursor = width / 2 + totalLineW / 2;
    const centerY = boxY + verticalPad + lineHeight * (lineIdx + 0.5);

    for (const item of line) {
      const isActive = highlightActiveWord && item.pair.id === activeWordId;
      const isSpoken = item.globalIdx <= activeWordIndex;

      if (isActive) {
        // Optional subtle highlight capsule behind active word
        ctx.fillStyle = 'rgba(250, 204, 21, 0.22)';
        drawRoundedRect(
          ctx,
          rightCursor - item.width - 7,
          centerY - fontSize * 0.62,
          item.width + 14,
          fontSize * 1.24,
          10
        );
        ctx.fill();
      }

      ctx.font = `${isActive ? '800' : '700'} ${fontSize}px Heebo, system-ui, sans-serif`;
      ctx.fillStyle = highlightActiveWord
        ? isActive
          ? '#FACC15'
          : isSpoken
            ? '#FFFFFF'
            : 'rgba(255, 255, 255, 0.72)'
        : '#FFFFFF';

      // Draw Hebrew word right-aligned at rightCursor
      ctx.direction = 'rtl';
      ctx.textAlign = 'right';
      ctx.fillText(item.text, rightCursor, centerY);

      rightCursor -= item.width + spaceWidth;
    }
  });

  if (showEnglishHint) {
    const activePair = scene.word_pairs[activeWordIndex];
    if (activePair) {
      ctx.direction = 'ltr';
      ctx.textAlign = 'center';
      ctx.font = `500 18px "Plus Jakarta Sans", system-ui, sans-serif`;
      ctx.fillStyle = 'rgba(226, 232, 240, 0.85)';
      ctx.fillText(activePair.en, width / 2, boxY - 18);
    }
  }

  ctx.restore();
}

export function renderVideoFrame(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  aspectRatio: AspectRatio,
  scenes: SceneItem[],
  totalDurationSec: number,
  currentTimeSec: number,
  bitmaps: BitmapCache,
  showEnglishHint = false,
  highlightActiveWord = false
) {
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = '#090D16';
  ctx.fillRect(0, 0, width, height);

  if (!scenes.length) return;

  const clampedTime = Math.max(0, Math.min(totalDurationSec, currentTimeSec));
  let activeIdx = scenes.findIndex(
    (s) => clampedTime >= s.globalStartSec && clampedTime < s.globalEndSec
  );
  if (activeIdx === -1) activeIdx = scenes.length - 1;

  const scene = scenes[activeIdx];
  const sceneDur = Math.max(0.2, scene.globalEndSec - scene.globalStartSec);
  const localTime = Math.max(0, clampedTime - scene.globalStartSec);
  const progress = Math.min(1, localTime / sceneDur);

  const bitmap = scene.visualUrl ? bitmaps.get(scene.visualUrl) : undefined;
  const crossfadeDur = 0.35;

  if (bitmap) {
    drawKenBurnsImage(ctx, bitmap, width, height, progress, activeIdx, 1);
  }

  // Smooth cross-fade from previous scene at the start of the new scene
  if (activeIdx > 0 && localTime < crossfadeDur) {
    const prevScene = scenes[activeIdx - 1];
    const prevBitmap = prevScene.visualUrl ? bitmaps.get(prevScene.visualUrl) : undefined;
    if (prevBitmap) {
      const fadeAlpha = 1 - localTime / crossfadeDur;
      drawKenBurnsImage(ctx, prevBitmap, width, height, 1, activeIdx - 1, fadeAlpha);
    }
  }

  // Deterministic ambient floating motes / atmospheric depth motion
  ctx.save();
  for (let i = 0; i < 14; i++) {
    const seed = (activeIdx + 1) * 31 + i * 17;
    const baseX = ((seed * 73) % 100) / 100;
    const baseY = ((seed * 41) % 78) / 100;
    const speed = 0.025 + ((seed % 5) * 0.008);
    const x = ((baseX + Math.sin(clampedTime * 0.6 + seed) * 0.035) * width + width) % width;
    const y = ((baseY - (localTime * speed)) % 0.8 + 0.8) % 0.8 * height;
    const r = 1.6 + (seed % 3) * 1.1;
    const alpha = 0.14 + 0.14 * Math.sin(clampedTime * 1.5 + seed);
    ctx.fillStyle = `rgba(255, 255, 255, ${alpha.toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  // Contrast scrim in the lower third for crisp subtitle legibility
  const scrim = ctx.createLinearGradient(0, height * 0.56, 0, height);
  scrim.addColorStop(0, 'rgba(2, 6, 23, 0)');
  scrim.addColorStop(0.55, 'rgba(2, 6, 23, 0.45)');
  scrim.addColorStop(1, 'rgba(2, 6, 23, 0.85)');
  ctx.fillStyle = scrim;
  ctx.fillRect(0, height * 0.56, width, height * 0.44);

  // Render clean RTL Hebrew subtitles synchronized to audio chunks
  renderSubtitles(
    ctx,
    width,
    height,
    aspectRatio,
    scene,
    localTime,
    showEnglishHint,
    highlightActiveWord
  );

  // Subtle timeline progress bar at bottom edge
  if (totalDurationSec > 0) {
    const pct = Math.min(1, clampedTime / totalDurationSec);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.fillRect(0, height - 4, width, 4);
    ctx.fillStyle = '#10B981';
    ctx.fillRect(0, height - 4, width * pct, 4);
  }
}
