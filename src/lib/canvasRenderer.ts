import type { AspectRatio, SceneItem, WordPair } from '../types';

export interface SceneVisualLayers {
  bg: HTMLCanvasElement;
  mid: HTMLCanvasElement;
  subject: HTMLCanvasElement;
  fx: HTMLCanvasElement;
}

export interface SceneVisualBitmap {
  composite: HTMLCanvasElement;
  layers?: SceneVisualLayers;
}

export type BitmapCache = Map<string, SceneVisualBitmap>;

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

function decodeSvgMarkup(svgDataUrl: string): string | null {
  try {
    const b64 = svgDataUrl.slice('data:image/svg+xml;base64,'.length);
    const bin = atob(b64);
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    return new TextDecoder('utf-8').decode(bytes);
  } catch {
    return null;
  }
}

function rasterizeImageToCanvas(
  srcUrl: string,
  targetWidth: number,
  targetHeight: number,
  seed: number,
  transparentFallback = false
): Promise<HTMLCanvasElement> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const offscreen = document.createElement('canvas');
      offscreen.width = targetWidth;
      offscreen.height = targetHeight;
      const ctx = offscreen.getContext('2d');
      if (!ctx) {
        resolve(
          transparentFallback
            ? offscreen
            : buildFallbackCanvas(targetWidth, targetHeight, seed)
        );
        return;
      }
      const natW = Math.max(1, img.naturalWidth || targetWidth);
      const natH = Math.max(1, img.naturalHeight || targetHeight);
      const srcAspect = natW / natH;
      const dstAspect = targetWidth / targetHeight;
      let sx = 0;
      let sy = 0;
      let sw = natW;
      let sh = natH;
      if (srcAspect > dstAspect) {
        sw = natH * dstAspect;
        sx = (natW - sw) / 2;
      } else if (srcAspect < dstAspect) {
        sh = natW / dstAspect;
        sy = (natH - sh) / 2;
      }
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, targetWidth, targetHeight);
      resolve(offscreen);
    };
    img.onerror = () => {
      if (transparentFallback) {
        const empty = document.createElement('canvas');
        empty.width = targetWidth;
        empty.height = targetHeight;
        resolve(empty);
      } else {
        resolve(buildFallbackCanvas(targetWidth, targetHeight, seed));
      }
    };
    img.src = srcUrl;
  });
}

function buildLayerSvgDataUrl(
  rootAttrs: { viewBox: string; width: string; height: string },
  defsSerialized: string,
  elementsSerialized: string
): string {
  const svgStr = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${rootAttrs.viewBox}" width="${rootAttrs.width}" height="${rootAttrs.height}">${defsSerialized}${elementsSerialized}</svg>`;
  const bytes = new TextEncoder().encode(svgStr);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return `data:image/svg+xml;base64,${btoa(bin)}`;
}

async function splitSvgIntoAnimatedLayers(
  svgUrl: string,
  targetWidth: number,
  targetHeight: number,
  seed: number
): Promise<SceneVisualLayers | undefined> {
  const xml = decodeSvgMarkup(svgUrl);
  if (!xml) return undefined;

  const doc = new DOMParser().parseFromString(xml, 'image/svg+xml');
  if (doc.querySelector('parsererror')) return undefined;
  const svgEl = doc.documentElement;
  if (!svgEl || svgEl.tagName.toLowerCase() !== 'svg') return undefined;

  const serializer = new XMLSerializer();
  const rootAttrs = {
    viewBox: svgEl.getAttribute('viewBox') || `0 0 ${targetWidth} ${targetHeight}`,
    width: svgEl.getAttribute('width') || String(targetWidth),
    height: svgEl.getAttribute('height') || String(targetHeight),
  };

  const defsNodes: string[] = [];
  const bgNodes: string[] = [];
  const midNodes: string[] = [];
  const subjectNodes: string[] = [];
  const fxNodes: string[] = [];
  const unbucketedNodes: Element[] = [];

  for (const child of Array.from(svgEl.children)) {
    const tag = child.tagName.toLowerCase();
    if (tag === 'defs' || tag === 'style') {
      defsNodes.push(serializer.serializeToString(child));
      continue;
    }
    const id = (child.getAttribute('id') || '').toLowerCase();
    if (tag === 'g' && id.endsWith('_bg')) {
      bgNodes.push(serializer.serializeToString(child));
    } else if (tag === 'g' && id.endsWith('_mid')) {
      midNodes.push(serializer.serializeToString(child));
    } else if (tag === 'g' && id.endsWith('_subject')) {
      subjectNodes.push(serializer.serializeToString(child));
    } else if (tag === 'g' && id.endsWith('_fx')) {
      fxNodes.push(serializer.serializeToString(child));
    } else {
      unbucketedNodes.push(child);
    }
  }

  // If SVG wasn't explicitly grouped into 4 semantic <g> layers, automatically bucket children by depth order
  if (
    bgNodes.length === 0 &&
    midNodes.length === 0 &&
    subjectNodes.length === 0 &&
    unbucketedNodes.length >= 4
  ) {
    const n = unbucketedNodes.length;
    const c1 = Math.max(1, Math.floor(n * 0.28));
    const c2 = Math.max(c1 + 1, Math.floor(n * 0.54));
    const c3 = Math.max(c2 + 1, Math.floor(n * 0.84));
    unbucketedNodes.forEach((el, idx) => {
      const s = serializer.serializeToString(el);
      if (idx < c1) bgNodes.push(s);
      else if (idx < c2) midNodes.push(s);
      else if (idx < c3) subjectNodes.push(s);
      else fxNodes.push(s);
    });
  } else if (unbucketedNodes.length > 0) {
    unbucketedNodes.forEach((el) => midNodes.push(serializer.serializeToString(el)));
  }

  if (bgNodes.length + midNodes.length + subjectNodes.length === 0) {
    return undefined;
  }

  const defsStr = defsNodes.join('');
  const [bg, mid, subject, fx] = await Promise.all([
    rasterizeImageToCanvas(
      buildLayerSvgDataUrl(rootAttrs, defsStr, bgNodes.join('')),
      targetWidth,
      targetHeight,
      seed,
      true
    ),
    rasterizeImageToCanvas(
      buildLayerSvgDataUrl(rootAttrs, defsStr, midNodes.join('')),
      targetWidth,
      targetHeight,
      seed,
      true
    ),
    rasterizeImageToCanvas(
      buildLayerSvgDataUrl(rootAttrs, defsStr, subjectNodes.join('')),
      targetWidth,
      targetHeight,
      seed,
      true
    ),
    rasterizeImageToCanvas(
      buildLayerSvgDataUrl(rootAttrs, defsStr, fxNodes.join('')),
      targetWidth,
      targetHeight,
      seed,
      true
    ),
  ]);

  return { bg, mid, subject, fx };
}

export async function preloadSceneBitmap(
  visualUrl: string,
  targetWidth: number,
  targetHeight: number,
  seed = 1
): Promise<SceneVisualBitmap> {
  if (!isValidSvgDataUrl(visualUrl)) {
    return { composite: buildFallbackCanvas(targetWidth, targetHeight, seed) };
  }

  const compositePromise = rasterizeImageToCanvas(
    visualUrl,
    targetWidth,
    targetHeight,
    seed,
    false
  );
  const layersPromise = visualUrl.startsWith('data:image/svg+xml;base64,')
    ? splitSvgIntoAnimatedLayers(visualUrl, targetWidth, targetHeight, seed)
    : Promise.resolve(undefined);

  const [composite, layers] = await Promise.all([compositePromise, layersPromise]);
  return { composite, layers };
}

function easeInOutSine(t: number): number {
  const clamped = Math.max(0, Math.min(1, t));
  return 0.5 - 0.5 * Math.cos(Math.PI * clamped);
}

function easeOutCubic(t: number): number {
  const clamped = Math.max(0, Math.min(1, t));
  return 1 - Math.pow(1 - clamped, 3);
}

function drawTransformedLayer(
  ctx: CanvasRenderingContext2D,
  layer: HTMLCanvasElement,
  width: number,
  height: number,
  scale: number,
  panX: number,
  panY: number,
  alpha = 1,
  rotationRad = 0
) {
  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
  ctx.translate(width / 2 + panX, height / 2 + panY);
  if (rotationRad !== 0) {
    ctx.rotate(rotationRad);
  }
  ctx.scale(scale, scale);
  ctx.drawImage(layer, -width / 2, -height / 2, width, height);
  ctx.restore();
}

function drawAnimatedScene(
  ctx: CanvasRenderingContext2D,
  visual: SceneVisualBitmap,
  width: number,
  height: number,
  progress: number,
  localTime: number,
  sceneIndex: number,
  alpha: number
) {
  const eased = easeInOutSine(progress);
  const dir = sceneIndex % 2 === 0 ? 1 : -1;
  const enterT = easeOutCubic(Math.min(1, localTime / 0.85));

  if (!visual.layers) {
    // Expressive camera choreography for raster/composite visuals
    const mode = sceneIndex % 4;
    let scale = 1.03;
    let panX = 0;
    let panY = 0;

    if (mode === 0) {
      scale = 1.03 + eased * 0.13;
      panX = (eased - 0.5) * width * 0.04;
      panY = (0.5 - eased) * height * 0.035;
    } else if (mode === 1) {
      scale = 1.15 - eased * 0.11;
      panX = (0.5 - eased) * width * 0.045;
      panY = (eased - 0.5) * height * 0.025;
    } else if (mode === 2) {
      scale = 1.02 + eased * 0.14;
      panX = (eased - 0.5) * -width * 0.04;
      panY = (eased - 0.5) * -height * 0.03;
    } else {
      scale = 1.14 - eased * 0.1;
      panX = (eased - 0.5) * width * 0.03;
      panY = (0.5 - eased) * height * 0.03;
    }

    drawTransformedLayer(ctx, visual.composite, width, height, scale, panX, panY, alpha);
    return;
  }

  const { bg, mid, subject, fx } = visual.layers;

  // Layer 1: Sky / Distant Horizon (slow majestic camera drift)
  const bgScale = 1.02 + eased * 0.06;
  const bgPanX = (eased - 0.5) * width * 0.018 * dir;
  const bgPanY = (0.5 - eased) * height * 0.012;
  drawTransformedLayer(ctx, bg, width, height, bgScale, bgPanX, bgPanY, alpha);

  // Layer 2: Midground scenery (2.4x horizontal parallax separation)
  const midScale = 1.04 + eased * 0.09;
  const midPanX = (eased - 0.5) * width * 0.052 * dir;
  const midPanY = (0.5 - eased) * height * 0.024 + Math.sin(localTime * 0.8) * 3;
  drawTransformedLayer(ctx, mid, width, height, midScale, midPanX, midPanY, alpha);

  // Layer 3: Main Storytelling Characters / Subjects (entrance rise + breathing/walking motion + push-in)
  const subjectEnterY = (1 - enterT) * 26;
  const breatheY = Math.sin(localTime * 1.55 + sceneIndex) * 5.5;
  const walkX = Math.sin(localTime * 0.85 + sceneIndex * 1.3) * 7 * dir;
  const subjectScale = (0.98 + enterT * 0.05) + eased * 0.09;
  const subjectPanX = (eased - 0.5) * width * 0.032 * -dir + walkX;
  const subjectPanY = subjectEnterY + breatheY - eased * height * 0.015;
  const subtleTilt = Math.sin(localTime * 0.9 + sceneIndex) * 0.008;
  drawTransformedLayer(
    ctx,
    subject,
    width,
    height,
    subjectScale,
    subjectPanX,
    subjectPanY,
    alpha,
    subtleTilt
  );

  // Layer 4: Foreground wind/sky elements (strongest parallax sweep)
  const fxScale = 1.06 + eased * 0.1;
  const fxPanX = (eased - 0.5) * width * 0.095 * dir + Math.sin(localTime * 1.1) * 10;
  const fxPanY = Math.cos(localTime * 1.2 + sceneIndex) * 6;
  drawTransformedLayer(ctx, fx, width, height, fxScale, fxPanX, fxPanY, alpha);
}

function drawStoryAtmosphericEffects(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  scene: SceneItem,
  localTime: number,
  clampedTime: number,
  sceneIdx: number
) {
  const hint = `${scene.image_prompt} ${scene.english_narration}`.toLowerCase();
  const hasRain = /rain|storm|tear|flood|thunder|grief|weep/.test(hint);
  const hasWings = /bird|angel|wing|butterfly|fly|dove|sky|messenger|freedom/.test(hint);
  const hasWarmGlow = /sun|dawn|light|hope|fire|candle|lantern|gold|angel|shabbat|morning/.test(
    hint
  );
  const hasWind = /wind|desert|sand|path|travel|journey|road|walk|step|desert/.test(hint);

  ctx.save();

  // 1. Dynamic volumetric light beams sweeping gently from upper sky
  const rayAlpha = hasWarmGlow ? 0.13 : 0.075;
  const rayShift = Math.sin(clampedTime * 0.55 + sceneIdx) * width * 0.12;
  const rayGrad = ctx.createLinearGradient(width * 0.2 + rayShift, 0, width * 0.75, height * 0.65);
  rayGrad.addColorStop(0, `rgba(253, 230, 138, ${rayAlpha.toFixed(3)})`);
  rayGrad.addColorStop(0.55, `rgba(253, 230, 138, ${(rayAlpha * 0.35).toFixed(3)})`);
  rayGrad.addColorStop(1, 'rgba(253, 230, 138, 0)');
  ctx.fillStyle = rayGrad;
  ctx.beginPath();
  ctx.moveTo(width * 0.12 + rayShift, 0);
  ctx.lineTo(width * 0.48 + rayShift, 0);
  ctx.lineTo(width * 0.92 + rayShift * 0.5, height * 0.68);
  ctx.lineTo(width * 0.42 + rayShift * 0.5, height * 0.68);
  ctx.closePath();
  ctx.fill();

  // 2. Animated rain streaks when story evokes rain/storms
  if (hasRain) {
    ctx.strokeStyle = 'rgba(186, 230, 253, 0.28)';
    ctx.lineWidth = 1.4;
    for (let i = 0; i < 26; i++) {
      const rx = ((i * 59 + clampedTime * 190) % (width + 80)) - 40;
      const ry = ((i * 83 + clampedTime * 680) % (height * 0.78));
      ctx.beginPath();
      ctx.moveTo(rx, ry);
      ctx.lineTo(rx - 8, ry + 26);
      ctx.stroke();
    }
  }

  // 3. Animated gliding winged silhouettes (birds / butterflies / distant messengers)
  if (hasWings) {
    for (let b = 0; b < 4; b++) {
      const speed = 0.09 + b * 0.025;
      const bx = (((localTime * speed + b * 0.27) % 1.2) - 0.1) * width;
      const by = height * (0.14 + b * 0.065) + Math.sin(clampedTime * 2.2 + b * 1.7) * 14;
      const flap = Math.sin(clampedTime * 7.5 + b * 2.1) * 7;
      const span = 14 - b * 1.5;

      ctx.strokeStyle = hasWarmGlow
        ? 'rgba(254, 240, 138, 0.55)'
        : 'rgba(226, 232, 240, 0.48)';
      ctx.lineWidth = 2.2;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(bx - span, by - flap);
      ctx.quadraticCurveTo(bx - span * 0.45, by - Math.abs(flap) * 0.6 - 5, bx, by);
      ctx.quadraticCurveTo(bx + span * 0.45, by - Math.abs(flap) * 0.6 - 5, bx + span, by - flap);
      ctx.stroke();
    }
  }

  // 4. Flowing wind/journey ribbons across mid-sky
  if (hasWind) {
    for (let w = 0; w < 3; w++) {
      const yBase = height * (0.24 + w * 0.16);
      const offset = ((clampedTime * (85 + w * 22)) % (width + 260)) - 130;
      ctx.strokeStyle = `rgba(255, 255, 255, ${0.11 - w * 0.02})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(offset - 120, yBase);
      ctx.bezierCurveTo(
        offset - 40,
        yBase - 18,
        offset + 40,
        yBase + 18,
        offset + 120,
        yBase - 4
      );
      ctx.stroke();
    }
  }

  // 5. Rising luminous dust motes / warm sparks
  const moteCount = 18;
  for (let i = 0; i < moteCount; i++) {
    const seed = (sceneIdx + 1) * 37 + i * 19;
    const baseX = ((seed * 73) % 100) / 100;
    const baseY = ((seed * 41) % 76) / 100;
    const speed = 0.032 + (seed % 5) * 0.011;
    const x =
      (((baseX + Math.sin(clampedTime * 0.75 + seed) * 0.045) * width + width) % width);
    const y = (((baseY - localTime * speed) % 0.78 + 0.78) % 0.78) * height;
    const r = 1.6 + (seed % 4) * 1.05;
    const alpha = 0.16 + 0.18 * Math.sin(clampedTime * 1.8 + seed);
    ctx.fillStyle = hasWarmGlow
      ? `rgba(253, 224, 71, ${Math.max(0.05, alpha).toFixed(3)})`
      : `rgba(255, 255, 255, ${Math.max(0.05, alpha).toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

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

  ctx.fillStyle = 'rgba(9, 13, 24, 0.84)';
  drawRoundedRect(ctx, boxX, boxY, boxWidth, boxHeight, 20);
  ctx.fill();

  ctx.lineWidth = 1.5;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
  ctx.stroke();

  lines.forEach((line, lineIdx) => {
    const totalLineW = lineWidths[lineIdx];
    let rightCursor = width / 2 + totalLineW / 2;
    const centerY = boxY + verticalPad + lineHeight * (lineIdx + 0.5);

    for (const item of line) {
      const isActive = highlightActiveWord && item.pair.id === activeWordId;
      const isSpoken = item.globalIdx <= activeWordIndex;

      if (isActive) {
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

  const visual = scene.visualUrl ? bitmaps.get(scene.visualUrl) : undefined;
  const crossfadeDur = 0.45;

  if (visual) {
    drawAnimatedScene(ctx, visual, width, height, progress, localTime, activeIdx, 1);
  }

  // Smooth layered cross-dissolve + warm cinematic transition flash between scenes
  if (activeIdx > 0 && localTime < crossfadeDur) {
    const prevScene = scenes[activeIdx - 1];
    const prevVisual = prevScene.visualUrl ? bitmaps.get(prevScene.visualUrl) : undefined;
    const tNorm = localTime / crossfadeDur;
    if (prevVisual) {
      const fadeAlpha = 1 - easeInOutSine(tNorm);
      drawAnimatedScene(ctx, prevVisual, width, height, 1, sceneDur, activeIdx - 1, fadeAlpha);
    }
    const flashAlpha = Math.sin(tNorm * Math.PI) * 0.14;
    if (flashAlpha > 0.005) {
      ctx.fillStyle = `rgba(255, 248, 225, ${flashAlpha.toFixed(3)})`;
      ctx.fillRect(0, 0, width, height);
    }
  }

  // Story-matched atmospheric motion (volumetric sunbeams, rain, flying wings, wind ribbons, dust motes)
  drawStoryAtmosphericEffects(ctx, width, height, scene, localTime, clampedTime, activeIdx);

  // Subtle cinematic vignette & lower-third contrast scrim for crisp subtitle legibility
  const scrim = ctx.createLinearGradient(0, height * 0.56, 0, height);
  scrim.addColorStop(0, 'rgba(2, 6, 23, 0)');
  scrim.addColorStop(0.55, 'rgba(2, 6, 23, 0.45)');
  scrim.addColorStop(1, 'rgba(2, 6, 23, 0.85)');
  ctx.fillStyle = scrim;
  ctx.fillRect(0, height * 0.56, width, height * 0.44);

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
