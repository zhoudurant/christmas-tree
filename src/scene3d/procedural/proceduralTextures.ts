import * as THREE from 'three';

function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Converts a grayscale height canvas into a tangent-space normal map DataTexture.
 */
function heightCanvasToNormalTexture(
  heightCanvas: HTMLCanvasElement,
  strength: number,
  wrap: THREE.Wrapping = THREE.ClampToEdgeWrapping,
): THREE.DataTexture {
  const w = heightCanvas.width;
  const h = heightCanvas.height;
  const ctx = heightCanvas.getContext('2d');
  const src = ctx ? ctx.getImageData(0, 0, w, h).data : new Uint8ClampedArray(w * h * 4);
  const out = new Uint8Array(w * h * 4);

  const sample = (x: number, y: number): number => {
    const cx = wrap === THREE.RepeatWrapping ? ((x % w) + w) % w : Math.max(0, Math.min(w - 1, x));
    const cy = wrap === THREE.RepeatWrapping ? ((y % h) + h) % h : Math.max(0, Math.min(h - 1, y));
    return (src[(cy * w + cx) * 4] ?? 0) / 255;
  };

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const l = sample(x - 1, y);
      const r = sample(x + 1, y);
      const u = sample(x, y - 1);
      const d = sample(x, y + 1);
      const dx = (l - r) * strength;
      const dy = (u - d) * strength;
      const dz = 1.0;
      const len = Math.hypot(dx, dy, dz) || 1;
      const idx = (y * w + x) * 4;
      out[idx] = Math.round(((dx / len) * 0.5 + 0.5) * 255);
      out[idx + 1] = Math.round(((dy / len) * 0.5 + 0.5) * 255);
      out[idx + 2] = Math.round(((dz / len) * 0.5 + 0.5) * 255);
      out[idx + 3] = 255;
    }
  }

  const tex = new THREE.DataTexture(out, w, h, THREE.RGBAFormat);
  tex.wrapS = wrap;
  tex.wrapT = wrap;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.flipY = true;
  tex.needsUpdate = true;
  return tex;
}

export interface PineNeedleTextureSet {
  readonly colorMap: THREE.CanvasTexture;
  readonly normalMap: THREE.DataTexture;
  dispose(): void;
}

/**
 * Procedurally paints a high-density Nordmann spruce bough sprig (woody twig + forked sub-twigs +
 * hundreds of layered needles with rich color variation & height-derived tangent normals).
 */
export function createPineNeedlesMaps(): PineNeedleTextureSet {
  const size = 512;
  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const cctx = colorCanvas.getContext('2d')!;

  const heightCanvas = document.createElement('canvas');
  heightCanvas.width = size;
  heightCanvas.height = size;
  const hctx = heightCanvas.getContext('2d')!;

  cctx.clearRect(0, 0, size, size);
  hctx.fillStyle = '#000000';
  hctx.fillRect(0, 0, size, size);

  const rng = createRng(20261223);

  const drawSprig = (
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    needleLen: number,
    density: number,
  ): void => {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const segLen = Math.hypot(dx, dy);
    const baseAngle = Math.atan2(dy, dx);

    // Draw dark woody stem core
    cctx.strokeStyle = '#312319';
    cctx.lineWidth = Math.max(2.5, needleLen * 0.09);
    cctx.lineCap = 'round';
    cctx.beginPath();
    cctx.moveTo(x0, y0);
    cctx.lineTo(x1, y1);
    cctx.stroke();

    hctx.strokeStyle = '#909090';
    hctx.lineWidth = Math.max(3, needleLen * 0.11);
    hctx.lineCap = 'round';
    hctx.beginPath();
    hctx.moveTo(x0, y0);
    hctx.lineTo(x1, y1);
    hctx.stroke();

    // Layered lush spruce needles fanning out from both sides + center ridge
    const steps = Math.floor(segLen * density);
    for (let i = 0; i <= steps; i++) {
      const t = i / Math.max(1, steps);
      const px = x0 + dx * t;
      const py = y0 + dy * t;
      const taper = 0.42 + 0.58 * Math.sin(Math.min(1, t * 0.92 + 0.08) * Math.PI * 0.86);

      for (const side of [-1, 1, 0]) {
        const isCenter = side === 0;
        const spread = isCenter
          ? (rng() - 0.5) * 0.42
          : side * (0.48 + rng() * 0.62 - t * 0.22);
        const angle = baseAngle + spread;
        const len = needleLen * taper * (isCenter ? 0.52 + rng() * 0.25 : 0.72 + rng() * 0.42);
        const nx = px + Math.cos(angle) * len;
        const ny = py + Math.sin(angle) * len;

        // Rich Nordmann fir green (bright enough under midnight key light so foliage reads lush emerald, not black)
        const gBase = Math.round(58 + rng() * 34 + (isCenter ? 16 : 0));
        const rBase = Math.round(22 + rng() * 18 + (isCenter ? 8 : 0));
        const bBase = Math.round(32 + rng() * 22 + (isCenter ? 8 : 0));
        const gTip = Math.min(162, gBase + 38 + Math.round(rng() * 18));
        const rTip = Math.min(92, rBase + 22);
        const bTip = Math.min(104, bBase + 22);

        const grad = cctx.createLinearGradient(px, py, nx, ny);
        grad.addColorStop(0, `rgb(${rBase},${gBase},${bBase})`);
        grad.addColorStop(0.68, `rgb(${Math.round((rBase + rTip) * 0.5)},${Math.round((gBase + gTip) * 0.55)},${Math.round((bBase + bTip) * 0.52)})`);
        grad.addColorStop(1, `rgb(${rTip},${gTip},${bTip})`);

        cctx.strokeStyle = grad;
        cctx.lineWidth = isCenter ? 3.2 : 2.6 + rng() * 1.4;
        cctx.lineCap = 'round';
        cctx.beginPath();
        cctx.moveTo(px, py);
        cctx.lineTo(nx, ny);
        cctx.stroke();

        const hVal = Math.round(115 + (isCenter ? 90 : 50) + rng() * 45);
        hctx.strokeStyle = `rgb(${hVal},${hVal},${hVal})`;
        hctx.lineWidth = 3.0;
        hctx.beginPath();
        hctx.moveTo(px, py);
        hctx.lineTo(nx, ny);
        hctx.stroke();
      }
    }
  };

  // Main central bough + 4 symmetric forked side shoots creating a full, organic pine cluster
  drawSprig(256, 488, 256, 48, 86, 0.34);
  drawSprig(256, 405, 118, 256, 68, 0.32);
  drawSprig(256, 405, 394, 256, 68, 0.32);
  drawSprig(256, 285, 142, 138, 56, 0.32);
  drawSprig(256, 285, 370, 138, 56, 0.32);
  drawSprig(256, 178, 188, 76, 42, 0.3);
  drawSprig(256, 178, 324, 76, 42, 0.3);

  const colorMap = new THREE.CanvasTexture(colorCanvas);
  colorMap.colorSpace = THREE.SRGBColorSpace;
  colorMap.generateMipmaps = true;
  colorMap.minFilter = THREE.LinearMipmapLinearFilter;
  colorMap.magFilter = THREE.LinearFilter;
  colorMap.anisotropy = 4;

  const normalMap = heightCanvasToNormalTexture(heightCanvas, 3.2);

  return {
    colorMap,
    normalMap,
    dispose() {
      colorMap.dispose();
      normalMap.dispose();
    },
  };
}

export interface BaroquePlaqueTextureSet {
  readonly colorMap: THREE.CanvasTexture;
  readonly normalMap: THREE.DataTexture;
  readonly roughnessMap: THREE.CanvasTexture;
  readonly metalnessMap: THREE.CanvasTexture;
  dispose(): void;
}

/**
 * Generates high-resolution (1024x512) symmetric baroque gold filigree relief maps over deep
 * burgundy velvet (used by Experiment B2 to compare against pure 3D extruded Bezier scrollwork B1).
 */
export function createBaroqueScrollMaps(): BaroquePlaqueTextureSet {
  const w = 1024;
  const h = 512;

  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = w;
  colorCanvas.height = h;
  const cctx = colorCanvas.getContext('2d')!;

  const heightCanvas = document.createElement('canvas');
  heightCanvas.width = w;
  heightCanvas.height = h;
  const hctx = heightCanvas.getContext('2d')!;

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = w;
  roughCanvas.height = h;
  const rctx = roughCanvas.getContext('2d')!;

  const metalCanvas = document.createElement('canvas');
  metalCanvas.width = w;
  metalCanvas.height = h;
  const mctx = metalCanvas.getContext('2d')!;

  // 1. Deep burgundy velvet base with subtle vertical sheen vignette
  const bgGrad = cctx.createRadialGradient(w * 0.5, h * 0.45, 40, w * 0.5, h * 0.5, w * 0.58);
  bgGrad.addColorStop(0, '#6e101c');
  bgGrad.addColorStop(0.55, '#520a14');
  bgGrad.addColorStop(1, '#31050b');
  cctx.fillStyle = bgGrad;
  cctx.fillRect(0, 0, w, h);

  hctx.fillStyle = '#0c0c0c';
  hctx.fillRect(0, 0, w, h);

  // Velvet is matte (roughness ~0.82 -> 209) & non-metallic (0)
  rctx.fillStyle = 'rgb(210,210,210)';
  rctx.fillRect(0, 0, w, h);
  mctx.fillStyle = 'rgb(0,0,0)';
  mctx.fillRect(0, 0, w, h);

  // Subtle fabric micro-grain
  const rng = createRng(771123);
  for (let i = 0; i < 4000; i++) {
    const x = rng() * w;
    const y = rng() * h;
    const v = rng() > 0.5 ? 'rgba(255,220,220,0.03)' : 'rgba(0,0,0,0.06)';
    cctx.fillStyle = v;
    cctx.fillRect(x, y, 2, 2);
  }

  // Helper to paint mirrored ornate baroque filigree simultaneously into color, height, roughness, metalness
  const paintSymStroke = (
    drawHalf: (ctx: CanvasRenderingContext2D) => void,
    lineWidth: number,
    heightLevel: number,
    goldBright = '#e8c474',
  ): void => {
    const paint = (
      ctx: CanvasRenderingContext2D,
      strokeStyle: string | CanvasGradient,
      lw: number,
      shadowBlur = 0,
      shadowColor = 'transparent',
    ): void => {
      for (const dir of [1, -1]) {
        ctx.save();
        ctx.translate(w * 0.5, h * 0.5);
        ctx.scale(dir, 1);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.lineWidth = lw;
        ctx.strokeStyle = strokeStyle;
        ctx.shadowBlur = shadowBlur;
        ctx.shadowColor = shadowColor;
        ctx.beginPath();
        drawHalf(ctx);
        ctx.stroke();
        ctx.restore();
      }
    };

    // Dark recessed shadow bevel on color map
    paint(cctx, 'rgba(32,12,6,0.65)', lineWidth + 5, 4, 'rgba(0,0,0,0.5)');
    // Warm antique bronze under-bevel
    paint(cctx, '#9f752e', lineWidth + 1.5);
    // Champagne brushed gold ridge highlight
    paint(cctx, goldBright, Math.max(2, lineWidth * 0.62));

    // Rounded height profile for juicy normal bevels
    const hOuter = Math.round(heightLevel * 0.55);
    const hInner = Math.min(255, heightLevel);
    paint(hctx, `rgb(${hOuter},${hOuter},${hOuter})`, lineWidth + 6, 5, `rgb(${hOuter},${hOuter},${hOuter})`);
    paint(hctx, `rgb(${hInner},${hInner},${hInner})`, Math.max(2, lineWidth * 0.58));

    // Gold is glossy (roughness ~0.24 -> 62) & metallic (~0.92 -> 235)
    paint(rctx, 'rgb(62,62,62)', lineWidth + 2);
    paint(mctx, 'rgb(235,235,235)', lineWidth + 2);
  };

  const paintSymDot = (x: number, y: number, r: number): void => {
    for (const dir of [1, -1]) {
      const cx = w * 0.5 + dir * x;
      const cy = h * 0.5 + y;
      cctx.fillStyle = '#efd082';
      cctx.beginPath();
      cctx.arc(cx, cy, r, 0, Math.PI * 2);
      cctx.fill();

      hctx.fillStyle = '#f0f0f0';
      hctx.beginPath();
      hctx.arc(cx, cy, r + 1, 0, Math.PI * 2);
      hctx.fill();

      rctx.fillStyle = 'rgb(56,56,56)';
      rctx.beginPath();
      rctx.arc(cx, cy, r + 1, 0, Math.PI * 2);
      rctx.fill();

      mctx.fillStyle = 'rgb(240,240,240)';
      mctx.beginPath();
      mctx.arc(cx, cy, r + 1, 0, Math.PI * 2);
      mctx.fill();
    }
  };

  // 1. Center crest shell / fleur-de-lis crown
  paintSymStroke((ctx) => {
    ctx.moveTo(0, -118);
    ctx.bezierCurveTo(38, -116, 62, -62, 24, -18);
    ctx.bezierCurveTo(58, 12, 48, 86, 0, 108);
  }, 15, 235);

  paintSymStroke((ctx) => {
    ctx.moveTo(0, -82);
    ctx.bezierCurveTo(22, -68, 22, -24, 0, 0);
    ctx.bezierCurveTo(26, 20, 28, 62, 0, 82);
  }, 10, 215, '#f6db96');

  // 2. Primary sweeping acanthus S-scrolls flanking center
  paintSymStroke((ctx) => {
    ctx.moveTo(34, -22);
    ctx.bezierCurveTo(96, -112, 206, -108, 228, -32);
    ctx.bezierCurveTo(246, 32, 186, 86, 134, 52);
    ctx.bezierCurveTo(104, 30, 124, -12, 158, -4);
  }, 16, 240);

  paintSymStroke((ctx) => {
    ctx.moveTo(42, 42);
    ctx.bezierCurveTo(114, 126, 234, 118, 274, 38);
    ctx.bezierCurveTo(304, -22, 272, -88, 226, -74);
  }, 14, 225);

  // 3. Outer baroque corner flourishes & tendrils
  paintSymStroke((ctx) => {
    ctx.moveTo(256, -14);
    ctx.bezierCurveTo(318, -98, 412, -82, 424, -10);
    ctx.bezierCurveTo(432, 46, 378, 92, 332, 58);
    ctx.bezierCurveTo(308, 40, 324, 8, 354, 14);
  }, 14, 230);

  paintSymStroke((ctx) => {
    ctx.moveTo(286, 56);
    ctx.bezierCurveTo(346, 116, 434, 102, 448, 42);
  }, 11, 205);

  // 4. Delicate upper/lower leaf tendrils & pearl studs
  paintSymStroke((ctx) => {
    ctx.moveTo(76, -86);
    ctx.bezierCurveTo(124, -142, 198, -148, 252, -106);
    ctx.moveTo(86, 94);
    ctx.bezierCurveTo(148, 142, 224, 146, 294, 98);
  }, 9, 190, '#f3d589');

  paintSymDot(0, -134, 10);
  paintSymDot(0, 124, 9);
  paintSymDot(158, -4, 9);
  paintSymDot(354, 14, 9);
  paintSymDot(182, -118, 6);
  paintSymDot(338, -94, 6);
  paintSymDot(220, 118, 6);

  const colorMap = new THREE.CanvasTexture(colorCanvas);
  colorMap.colorSpace = THREE.SRGBColorSpace;
  colorMap.anisotropy = 4;

  const normalMap = heightCanvasToNormalTexture(heightCanvas, 4.5);

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.anisotropy = 4;

  const metalnessMap = new THREE.CanvasTexture(metalCanvas);
  metalnessMap.anisotropy = 4;

  return {
    colorMap,
    normalMap,
    roughnessMap,
    metalnessMap,
    dispose() {
      colorMap.dispose();
      normalMap.dispose();
      roughnessMap.dispose();
      metalnessMap.dispose();
    },
  };
}

export function createCandyCaneTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#f5f1ea';
  ctx.fillRect(0, 0, size, size);

  // Diagonal crimson stripes with thin champagne-gold pinstripe border
  ctx.save();
  ctx.translate(size / 2, size / 2);
  ctx.rotate(Math.PI / 4);
  for (let x = -size * 2; x < size * 2; x += 64) {
    ctx.fillStyle = '#9e1320';
    ctx.fillRect(x, -size * 2, 30, size * 4);
    ctx.fillStyle = '#d7b264';
    ctx.fillRect(x - 3, -size * 2, 3, size * 4);
    ctx.fillRect(x + 30, -size * 2, 3, size * 4);
  }
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  // TubeGeometry maps U along tube length and V around circumference; repeat U=5, V=1 yields classic helical barber stripes
  tex.repeat.set(5, 1);
  tex.anisotropy = 4;
  return tex;
}

export function createCheckeredSkirtTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#efe8de';
  ctx.fillRect(0, 0, size, size);

  // Diamond harlequin crimson checks matching the giant bear gift box
  const cells = 4;
  const step = size / cells;
  ctx.fillStyle = '#7e121e';
  for (let j = -1; j <= cells; j++) {
    for (let i = -1; i <= cells; i++) {
      const cx = (i + 0.5) * step;
      const cy = (j + 0.5) * step;
      ctx.beginPath();
      ctx.moveTo(cx, cy - step * 0.5);
      ctx.lineTo(cx + step * 0.5, cy);
      ctx.lineTo(cx, cy + step * 0.5);
      ctx.lineTo(cx - step * 0.5, cy);
      ctx.closePath();
      ctx.fill();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 1);
  tex.anisotropy = 4;
  return tex;
}

export function createVelvetNormalMap(): THREE.DataTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const rng = createRng(99104);
  for (let i = 0; i < img.data.length; i += 4) {
    const v = Math.round(112 + rng() * 32);
    img.data[i] = v;
    img.data[i + 1] = v;
    img.data[i + 2] = v;
    img.data[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const tex = heightCanvasToNormalTexture(canvas, 1.4, THREE.RepeatWrapping);
  tex.repeat.set(6, 6);
  return tex;
}

export interface ProceduralSignTextures {
  readonly colorMap: THREE.CanvasTexture;
  readonly emissiveMap: THREE.CanvasTexture;
  readonly alphaMap: THREE.CanvasTexture;
  dispose(): void;
}

/**
 * Pure-code high-DPI cursive gold-rimmed "Happy Christmas" luminous signage textures (Experiment T2).
 */
export function createHappyChristmasSignTextures(): ProceduralSignTextures {
  const w = 1024;
  const h = 512;

  const drawText = (
    fill: string,
    stroke: string,
    lineWidth: number,
    bg: string,
    glowBlur = 0,
    glowColor = 'transparent',
  ): HTMLCanvasElement => {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'italic 700 148px "Snell Roundhand", "Brush Script MT", "Georgia", serif';
    ctx.lineJoin = 'round';
    ctx.shadowBlur = glowBlur;
    ctx.shadowColor = glowColor;

    if (lineWidth > 0) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = lineWidth;
      ctx.strokeText('Happy', w * 0.5, h * 0.31);
      ctx.strokeText('Christmas', w * 0.5, h * 0.71);
    }
    ctx.fillStyle = fill;
    ctx.fillText('Happy', w * 0.5, h * 0.31);
    ctx.fillText('Christmas', w * 0.5, h * 0.71);
    return canvas;
  };

  const colorCanvas = drawText('#fff7e2', '#c89b44', 14, 'rgba(0,0,0,0)');
  const emissiveCanvas = drawText('#ffe4a8', '#ffb94d', 10, '#000000', 14, '#ffc65c');
  const alphaCanvas = drawText('#ffffff', '#ffffff', 16, '#000000');

  const colorMap = new THREE.CanvasTexture(colorCanvas);
  colorMap.colorSpace = THREE.SRGBColorSpace;
  colorMap.anisotropy = 4;

  const emissiveMap = new THREE.CanvasTexture(emissiveCanvas);
  emissiveMap.colorSpace = THREE.SRGBColorSpace;
  emissiveMap.anisotropy = 4;

  const alphaMap = new THREE.CanvasTexture(alphaCanvas);
  alphaMap.anisotropy = 4;

  return {
    colorMap,
    emissiveMap,
    alphaMap,
    dispose() {
      colorMap.dispose();
      emissiveMap.dispose();
      alphaMap.dispose();
    },
  };
}
