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

export interface PillarFabricTextureSet {
  readonly colorMap: THREE.CanvasTexture;
  readonly normalMap: THREE.DataTexture;
  readonly roughnessMap: THREE.CanvasTexture;
  dispose(): void;
}

/**
 * Generates seamless 512x512 heavy upholstered burgundy woven fabric PBR maps
 * (herringbone/twill warp-weft yarns + soft vertical drapery folds + subtle damask diamond weave)
 * so the central pavilion pillar reads as tactile luxury fabric rather than flat painted plastic.
 */
export function createPillarFabricMaps(): PillarFabricTextureSet {
  const size = 512;
  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const cctx = colorCanvas.getContext('2d')!;

  const heightCanvas = document.createElement('canvas');
  heightCanvas.width = size;
  heightCanvas.height = size;
  const hctx = heightCanvas.getContext('2d')!;

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rctx = roughCanvas.getContext('2d')!;

  const cImg = cctx.createImageData(size, size);
  const hImg = hctx.createImageData(size, size);
  const rImg = rctx.createImageData(size, size);
  const cData = cImg.data;
  const hData = hImg.data;
  const rData = rImg.data;

  // Deterministic tileable 2D value noise for soft velvet nap & linen slub variation
  const hash2 = (ix: number, iy: number): number => {
    let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263);
    n = (n ^ (n >>> 13)) >>> 0;
    n = Math.imul(n, 1274126177) >>> 0;
    return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
  };
  const periodicNoise = (x: number, y: number, period: number): number => {
    const px = ((x % period) + period) % period;
    const py = ((y % period) + period) % period;
    const ix = Math.floor(px);
    const iy = Math.floor(py);
    const fx = px - ix;
    const fy = py - iy;
    const ux = fx * fx * (3 - 2 * fx);
    const uy = fy * fy * (3 - 2 * fy);
    const ix1 = (ix + 1) % period;
    const iy1 = (iy + 1) % period;
    const a = hash2(ix, iy);
    const b = hash2(ix1, iy);
    const c = hash2(ix, iy1);
    const d = hash2(ix1, iy1);
    return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
  };

  for (let y = 0; y < size; y++) {
    const v = y / size;
    // Slight horizontal weft slub thickness variation per thread row
    const weftSlub = (periodicNoise(0.5, v * 64, 64) - 0.5) * 0.16;

    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = (y * size + x) * 4;

      // 1. Crisp woven warp & weft fabric threads with subtle herringbone/twill diagonal cadence
      const warpPhase = u * 128 * Math.PI * 2;
      const weftPhase = v * 128 * Math.PI * 2;
      const herringDir = ((x >> 4) & 1) === 0 ? 1 : -1;
      const twillPhase = ((x * herringDir + y) / 4.0) * Math.PI * 2;
      const warpThread = 0.5 + 0.5 * Math.sin(warpPhase);
      const weftThread = 0.5 + 0.5 * Math.sin(weftPhase);
      const twill = 0.5 + 0.5 * Math.sin(twillPhase);
      const weave = 0.42 * warpThread + 0.36 * weftThread + 0.22 * twill + weftSlub;

      // 2. Soft vertical drapery / pleated upholstery folds (2 pleats per tile => 8 pleats around pillar)
      const pleatAngle = u * Math.PI * 4.0;
      const pleatWave = 0.5 + 0.5 * Math.cos(pleatAngle);
      const secondaryFold = 0.5 + 0.5 * Math.cos(u * Math.PI * 8.0 + 0.6) * 0.35;

      // 3. Subtle tone-on-tone diamond jacquard upholstery motif (classy holiday damask feel)
      const du = ((u * 4.0) % 1 + 1) % 1 - 0.5;
      const dv = ((v * 4.0) % 1 + 1) % 1 - 0.5;
      const diamondDist = Math.abs(du) + Math.abs(dv);
      const diamondBorder = Math.exp(-Math.pow((diamondDist - 0.44) * 28, 2));
      const innerMotif = Math.exp(-Math.pow((diamondDist - 0.16) * 26, 2)) * 0.65;
      const jacquard = Math.min(1, diamondBorder + innerMotif);

      // 4. Organic velvet nap & brushed wool mottling
      const nap =
        0.55 * periodicNoise(u * 6, v * 6, 6) +
        0.30 * periodicNoise(u * 14 + 3.1, v * 14 + 1.7, 14) +
        0.15 * periodicNoise(u * 32 + 5.7, v * 32 + 4.2, 32);
      const microFuzz = hash2(x, y) - 0.5;

      // Rich deep burgundy upholstery palette (with warm plum-wine highlight on woven ridges & jacquard threads)
      const shade = 0.72 + pleatWave * 0.24 + (secondaryFold - 0.5) * 0.08 + (nap - 0.5) * 0.14;
      const threadLift = (weave - 0.5) * 22 + jacquard * 16 + microFuzz * 8;
      const r = Math.max(34, Math.min(168, Math.round(108 * shade + threadLift + jacquard * 10)));
      const g = Math.max(9, Math.min(62, Math.round(21 * shade + threadLift * 0.38 + jacquard * 6)));
      const b = Math.max(15, Math.min(72, Math.round(30 * shade + threadLift * 0.44 + jacquard * 3)));

      cData[idx] = r;
      cData[idx + 1] = g;
      cData[idx + 2] = b;
      cData[idx + 3] = 255;

      // Combined heightfield: strong weave texture + vertical soft upholstery folds + subtle jacquard embroidery
      const hVal = Math.max(
        0,
        Math.min(
          255,
          Math.round(
            116 +
              (weave - 0.5) * 78 +
              (pleatWave - 0.5) * 58 +
              jacquard * 26 +
              (nap - 0.5) * 22 +
              microFuzz * 10,
          ),
        ),
      );
      hData[idx] = hVal;
      hData[idx + 1] = hVal;
      hData[idx + 2] = hVal;
      hData[idx + 3] = 255;

      // Matte woven textile roughness (0.94 in thread recesses, 0.74 along satin jacquard accents)
      const roughVal = Math.max(
        175,
        Math.min(248, Math.round(234 - jacquard * 42 - (weave - 0.5) * 18 + (nap - 0.5) * 14)),
      );
      rData[idx] = roughVal;
      rData[idx + 1] = roughVal;
      rData[idx + 2] = roughVal;
      rData[idx + 3] = 255;
    }
  }

  cctx.putImageData(cImg, 0, 0);
  hctx.putImageData(hImg, 0, 0);
  rctx.putImageData(rImg, 0, 0);

  const colorMap = new THREE.CanvasTexture(colorCanvas);
  colorMap.colorSpace = THREE.SRGBColorSpace;
  colorMap.wrapS = THREE.RepeatWrapping;
  colorMap.wrapT = THREE.RepeatWrapping;
  colorMap.repeat.set(4, 2);
  colorMap.anisotropy = 4;

  const normalMap = heightCanvasToNormalTexture(heightCanvas, 3.6, THREE.RepeatWrapping);
  normalMap.repeat.set(4, 2);

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.set(4, 2);
  roughnessMap.anisotropy = 4;

  return {
    colorMap,
    normalMap,
    roughnessMap,
    dispose() {
      colorMap.dispose();
      normalMap.dispose();
      roughnessMap.dispose();
    },
  };
}

export type VintageGiftVariant =
  | 'harlequin'
  | 'crimson'
  | 'kraftGold'
  | 'pineTartan'
  | 'creamSnowflake'
  | 'navyStar'
  | 'vintageBotanical';

export interface PavilionCarpetTextureSet {
  readonly colorMap: THREE.CanvasTexture;
  readonly normalMap: THREE.DataTexture;
  readonly roughnessMap: THREE.CanvasTexture;
  dispose(): void;
}

/**
 * Generates seamless 512x512 plush tufted burgundy woven carpet PBR maps
 * (dense woven loop yarns + subtle tone-on-tone vintage European damask weave + fine muted gold fleck)
 * so the pavilion floor and curved welcome apron feel like rich tactile textile rather than flat plastic.
 */
export function createPavilionCarpetMaps(): PavilionCarpetTextureSet {
  const size = 512;
  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const cctx = colorCanvas.getContext('2d')!;

  const heightCanvas = document.createElement('canvas');
  heightCanvas.width = size;
  heightCanvas.height = size;
  const hctx = heightCanvas.getContext('2d')!;

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rctx = roughCanvas.getContext('2d')!;

  const cImg = cctx.createImageData(size, size);
  const hImg = hctx.createImageData(size, size);
  const rImg = rctx.createImageData(size, size);
  const cData = cImg.data;
  const hData = hImg.data;
  const rData = rImg.data;

  const hash2 = (ix: number, iy: number): number => {
    let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + 61907;
    n = (n ^ (n >>> 13)) >>> 0;
    n = Math.imul(n, 1274126177) >>> 0;
    return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
  };
  const periodicNoise = (x: number, y: number, period: number): number => {
    const px = ((x % period) + period) % period;
    const py = ((y % period) + period) % period;
    const ix = Math.floor(px);
    const iy = Math.floor(py);
    const fx = px - ix;
    const fy = py - iy;
    const ux = fx * fx * (3 - 2 * fx);
    const uy = fy * fy * (3 - 2 * fy);
    const ix1 = (ix + 1) % period;
    const iy1 = (iy + 1) % period;
    const a = hash2(ix, iy);
    const b = hash2(ix1, iy);
    const c = hash2(ix, iy1);
    const d = hash2(ix1, iy1);
    return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
  };

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = (y * size + x) * 4;

      // 1. Dense tufted woven carpet loops (coarser & softer than pillar fabric)
      const knotU = u * 96 * Math.PI * 2;
      const knotV = v * 96 * Math.PI * 2;
      const basket = 0.5 + 0.5 * Math.sin(knotU) * Math.sin(knotV);
      const loopPile =
        0.52 * periodicNoise(u * 64, v * 64, 64) +
        0.30 * periodicNoise(u * 128 + 2.7, v * 128 + 5.1, 128) +
        0.18 * hash2(x, y);

      // 2. Soft brushed pile directionality (subtle realistic foot-traffic sheen mottling)
      const pileBrush =
        0.60 * periodicNoise(u * 5, v * 5, 5) +
        0.40 * periodicNoise(u * 11 + 4.3, v * 11 + 1.2, 11);

      // 3. Restrained tone-on-tone European carpet medallion trellis
      const tileU = ((u * 2.0) % 1 + 1) % 1 - 0.5;
      const tileV = ((v * 2.0) % 1 + 1) % 1 - 0.5;
      const rTile = Math.hypot(tileU, tileV);
      const ang = Math.atan2(tileV, tileU);
      const petalR = 0.28 + 0.055 * Math.cos(ang * 8);
      const medallionRing = Math.exp(-Math.pow((rTile - petalR) * 26, 2));
      const innerStar = Math.exp(-Math.pow((rTile - (0.11 + 0.03 * Math.cos(ang * 4))) * 30, 2));
      const cornerLattice = Math.exp(-Math.pow((Math.abs(tileU) + Math.abs(tileV) - 0.66) * 24, 2));
      const motif = Math.min(1, medallionRing * 0.85 + innerStar * 0.7 + cornerLattice * 0.75);
      // Tiny muted antique-gold woven highlights on the motif peaks
      const goldThread = Math.max(0, medallionRing - 0.55) * 1.4;

      const shade = 0.78 + (pileBrush - 0.5) * 0.22 + (basket - 0.5) * 0.14;
      const tuftLift = (loopPile - 0.5) * 24 + motif * 16;

      const r = Math.max(36, Math.min(168, Math.round(98 * shade + tuftLift + goldThread * 38)));
      const g = Math.max(10, Math.min(72, Math.round(18 * shade + tuftLift * 0.34 + goldThread * 28)));
      const b = Math.max(15, Math.min(68, Math.round(25 * shade + tuftLift * 0.38 + goldThread * 8)));

      cData[idx] = r;
      cData[idx + 1] = g;
      cData[idx + 2] = b;
      cData[idx + 3] = 255;

      const hVal = Math.max(
        0,
        Math.min(
          255,
          Math.round(122 + (loopPile - 0.5) * 98 + (basket - 0.5) * 44 + motif * 28 + (pileBrush - 0.5) * 18),
        ),
      );
      hData[idx] = hVal;
      hData[idx + 1] = hVal;
      hData[idx + 2] = hVal;
      hData[idx + 3] = 255;

      // Plush ultra-matte woven wool carpet roughness (0.90..0.97)
      const rVal = Math.max(210, Math.min(252, Math.round(240 - goldThread * 36 - (loopPile - 0.5) * 16)));
      rData[idx] = rVal;
      rData[idx + 1] = rVal;
      rData[idx + 2] = rVal;
      rData[idx + 3] = 255;
    }
  }

  cctx.putImageData(cImg, 0, 0);
  hctx.putImageData(hImg, 0, 0);
  rctx.putImageData(rImg, 0, 0);

  const colorMap = new THREE.CanvasTexture(colorCanvas);
  colorMap.colorSpace = THREE.SRGBColorSpace;
  colorMap.wrapS = THREE.RepeatWrapping;
  colorMap.wrapT = THREE.RepeatWrapping;
  colorMap.repeat.set(5, 5);
  colorMap.anisotropy = 4;

  const normalMap = heightCanvasToNormalTexture(heightCanvas, 3.8, THREE.RepeatWrapping);
  normalMap.repeat.set(5, 5);

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.set(5, 5);
  roughnessMap.anisotropy = 4;

  return {
    colorMap,
    normalMap,
    roughnessMap,
    dispose() {
      colorMap.dispose();
      normalMap.dispose();
      roughnessMap.dispose();
    },
  };
}

export interface VintageGiftWrapTextureSet {
  readonly colorMap: THREE.CanvasTexture;
  readonly normalMap: THREE.DataTexture;
  readonly roughnessMap: THREE.CanvasTexture;
  dispose(): void;
}

/**
 * Generates 512x512 distressed / vintage artisanal holiday gift-wrap PBR maps (color + paper fiber/crease normal +
 * matte-paper/worn-foil roughness) mapped 1:1 per box face so every box edge has authentic scuffing & aged patina.
 */
export function createVintageGiftWrapMaps(variant: VintageGiftVariant): VintageGiftWrapTextureSet {
  const size = 512;
  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const cctx = colorCanvas.getContext('2d')!;

  const heightCanvas = document.createElement('canvas');
  heightCanvas.width = size;
  heightCanvas.height = size;
  const hctx = heightCanvas.getContext('2d')!;

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rctx = roughCanvas.getContext('2d')!;

  const seedMap: Record<VintageGiftVariant, number> = {
    harlequin: 30491,
    crimson: 50773,
    kraftGold: 81209,
    pineTartan: 61823,
    creamSnowflake: 72911,
    navyStar: 93407,
    vintageBotanical: 45197,
  };
  const seed = seedMap[variant];
  const rng = createRng(seed);

  // 1. Base antique paper pattern painted in 2D canvas
  if (variant === 'harlequin') {
    // Aged parchment cream paper with properly proportioned 4x4 vintage crimson harlequin diamonds
    cctx.fillStyle = '#dfd0b6';
    cctx.fillRect(0, 0, size, size);
    rctx.fillStyle = 'rgb(224,224,224)';
    rctx.fillRect(0, 0, size, size);
    hctx.fillStyle = 'rgb(128,128,128)';
    hctx.fillRect(0, 0, size, size);

    const cells = 4;
    const step = size / cells;
    for (let j = -1; j <= cells; j++) {
      for (let i = -1; i <= cells; i++) {
        const cx = (i + 0.5) * step;
        const cy = (j + 0.5) * step;
        // Slight letterpress ink variation per diamond
        const shade = Math.round((rng() - 0.5) * 14);
        cctx.fillStyle = `rgb(${124 + shade}, ${28 + Math.round(shade * 0.4)}, ${35 + Math.round(shade * 0.4)})`;
        cctx.beginPath();
        cctx.moveTo(cx, cy - step * 0.48);
        cctx.lineTo(cx + step * 0.48, cy);
        cctx.lineTo(cx, cy + step * 0.48);
        cctx.lineTo(cx - step * 0.48, cy);
        cctx.closePath();
        cctx.fill();

        // Faded antique gold hairline diamond lattice
        cctx.strokeStyle = 'rgba(186, 150, 88, 0.34)';
        cctx.lineWidth = 2;
        cctx.stroke();
      }
    }
  } else if (variant === 'crimson') {
    // Vintage distressed burgundy cotton wrapping paper with faded antique-gold pinstripes & tiny stars
    const grad = cctx.createLinearGradient(0, 0, size, size);
    grad.addColorStop(0, '#781e27');
    grad.addColorStop(0.5, '#63151e');
    grad.addColorStop(1, '#521018');
    cctx.fillStyle = grad;
    cctx.fillRect(0, 0, size, size);

    rctx.fillStyle = 'rgb(226,226,226)';
    rctx.fillRect(0, 0, size, size);
    hctx.fillStyle = 'rgb(126,126,126)';
    hctx.fillRect(0, 0, size, size);

    // Subtle vintage double pinstripes
    for (let x = 24; x < size; x += 64) {
      cctx.fillStyle = 'rgba(202, 166, 102, 0.24)';
      cctx.fillRect(x, 0, 2, size);
      cctx.fillStyle = 'rgba(202, 166, 102, 0.14)';
      cctx.fillRect(x + 6, 0, 1.5, size);
      rctx.fillStyle = 'rgb(152,152,152)';
      rctx.fillRect(x, 0, 3, size);
      hctx.fillStyle = 'rgb(142,142,142)';
      hctx.fillRect(x, 0, 3, size);
    }

    // Scattered faded vintage gold foil star flecks
    for (let s = 0; s < 26; s++) {
      const sx = 32 + rng() * (size - 64);
      const sy = 32 + rng() * (size - 64);
      const sr = 5 + rng() * 6;
      const alpha = 0.22 + rng() * 0.28;
      cctx.strokeStyle = `rgba(214, 180, 114, ${alpha.toFixed(2)})`;
      cctx.lineWidth = 1.6;
      cctx.beginPath();
      cctx.moveTo(sx - sr, sy);
      cctx.lineTo(sx + sr, sy);
      cctx.moveTo(sx, sy - sr);
      cctx.lineTo(sx, sy + sr);
      cctx.moveTo(sx - sr * 0.65, sy - sr * 0.65);
      cctx.lineTo(sx + sr * 0.65, sy + sr * 0.65);
      cctx.moveTo(sx + sr * 0.65, sy - sr * 0.65);
      cctx.lineTo(sx - sr * 0.65, sy + sr * 0.65);
      cctx.stroke();

      rctx.fillStyle = 'rgb(138,138,138)';
      rctx.beginPath();
      rctx.arc(sx, sy, sr * 0.7, 0, Math.PI * 2);
      rctx.fill();
    }
  } else if (variant === 'kraftGold') {
    // Vintage aged kraft-gold heritage paper with muted antique bronze broad stripes & worn gilt dust
    const grad = cctx.createLinearGradient(0, 0, size, size);
    grad.addColorStop(0, '#b3905e');
    grad.addColorStop(0.5, '#9f7c4c');
    grad.addColorStop(1, '#8c6a3e');
    cctx.fillStyle = grad;
    cctx.fillRect(0, 0, size, size);

    rctx.fillStyle = 'rgb(218,218,218)';
    rctx.fillRect(0, 0, size, size);
    hctx.fillStyle = 'rgb(126,126,126)';
    hctx.fillRect(0, 0, size, size);

    // Classic vintage broad tonal stripes + subtle crosshatch linen embossing
    for (let x = 0; x < size; x += 64) {
      cctx.fillStyle = 'rgba(72, 48, 24, 0.20)';
      cctx.fillRect(x, 0, 26, size);
      cctx.fillStyle = 'rgba(232, 206, 150, 0.18)';
      cctx.fillRect(x + 26, 0, 3, size);
      rctx.fillStyle = 'rgb(164,164,164)';
      rctx.fillRect(x + 26, 0, 4, size);
      hctx.fillStyle = 'rgb(144,144,144)';
      hctx.fillRect(x + 26, 0, 4, size);
    }
    // Delicate tarnished gold damask dots
    for (let y = 32; y < size; y += 64) {
      for (let x = 45; x < size; x += 64) {
        cctx.fillStyle = 'rgba(232, 202, 134, 0.34)';
        cctx.beginPath();
        cctx.arc(x, y, 5, 0, Math.PI * 2);
        cctx.fill();
        rctx.fillStyle = 'rgb(124,124,124)';
        rctx.beginPath();
        rctx.arc(x, y, 5.5, 0, Math.PI * 2);
        rctx.fill();
      }
    }
  } else if (variant === 'pineTartan') {
    // Classic heritage Christmas Scottish Tartan plaid (deep forest spruce + muted crimson + antique gold overchecks)
    cctx.fillStyle = '#203f2d';
    cctx.fillRect(0, 0, size, size);
    rctx.fillStyle = 'rgb(228,228,228)';
    rctx.fillRect(0, 0, size, size);
    hctx.fillStyle = 'rgb(126,126,126)';
    hctx.fillRect(0, 0, size, size);

    const step = 128;
    for (let p = 0; p < size; p += step) {
      // Broad muted navy/forest twill bands
      cctx.fillStyle = 'rgba(14, 26, 22, 0.38)';
      cctx.fillRect(p + 14, 0, 36, size);
      cctx.fillRect(0, p + 14, size, 36);

      // Heritage burgundy tartan stripes
      cctx.fillStyle = 'rgba(136, 28, 36, 0.56)';
      cctx.fillRect(p + 64, 0, 28, size);
      cctx.fillRect(0, p + 64, size, 28);

      cctx.fillStyle = 'rgba(136, 28, 36, 0.36)';
      cctx.fillRect(p + 98, 0, 8, size);
      cctx.fillRect(0, p + 98, size, 8);

      // Aged champagne-gold thin overcheck threads
      cctx.fillStyle = 'rgba(206, 172, 102, 0.55)';
      cctx.fillRect(p + 76, 0, 3, size);
      cctx.fillRect(0, p + 76, size, 3);
      cctx.fillStyle = 'rgba(220, 206, 174, 0.30)';
      cctx.fillRect(p + 30, 0, 2, size);
      cctx.fillRect(0, p + 30, size, 2);

      // Subtle fabric-plaid ridge embossing
      hctx.fillStyle = 'rgb(142,142,142)';
      hctx.fillRect(p + 76, 0, 3, size);
      hctx.fillRect(0, p + 76, size, 3);
    }
  } else if (variant === 'creamSnowflake') {
    // Aged cream parchment paper block-printed with vintage spruce-green & crimson snowflakes + holly dots
    const grad = cctx.createLinearGradient(0, 0, size, size);
    grad.addColorStop(0, '#e6dac4');
    grad.addColorStop(0.5, '#dcd0b8');
    grad.addColorStop(1, '#cfc0a3');
    cctx.fillStyle = grad;
    cctx.fillRect(0, 0, size, size);
    rctx.fillStyle = 'rgb(228,228,228)';
    rctx.fillRect(0, 0, size, size);
    hctx.fillStyle = 'rgb(128,128,128)';
    hctx.fillRect(0, 0, size, size);

    const drawVintageFlake = (cx: number, cy: number, rad: number, color: string): void => {
      cctx.save();
      cctx.translate(cx, cy);
      cctx.strokeStyle = color;
      cctx.lineCap = 'round';
      cctx.lineWidth = 2.6;
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        const ex = Math.cos(a) * rad;
        const ey = Math.sin(a) * rad;
        cctx.beginPath();
        cctx.moveTo(0, 0);
        cctx.lineTo(ex, ey);
        const mx = Math.cos(a) * rad * 0.58;
        const my = Math.sin(a) * rad * 0.58;
        const bLen = rad * 0.34;
        cctx.moveTo(mx, my);
        cctx.lineTo(mx + Math.cos(a + 0.65) * bLen, my + Math.sin(a + 0.65) * bLen);
        cctx.moveTo(mx, my);
        cctx.lineTo(mx + Math.cos(a - 0.65) * bLen, my + Math.sin(a - 0.65) * bLen);
        cctx.stroke();
      }
      cctx.restore();

      hctx.fillStyle = 'rgb(144,144,144)';
      hctx.beginPath();
      hctx.arc(cx, cy, rad * 0.4, 0, Math.PI * 2);
      hctx.fill();
    };

    const grid = 4;
    const step = size / grid;
    for (let gy = 0; gy < grid; gy++) {
      for (let gx = 0; gx < grid; gx++) {
        const cx = (gx + 0.5) * step + (gy % 2 === 0 ? -8 : 8);
        const cy = (gy + 0.5) * step;
        const isRed = (gx + gy) % 2 === 0;
        drawVintageFlake(cx, cy, 24 + (rng() - 0.5) * 6, isRed ? 'rgba(136, 32, 38, 0.78)' : 'rgba(34, 72, 50, 0.78)');

        // Tiny antique gold berry dots between snowflakes
        cctx.fillStyle = 'rgba(176, 138, 72, 0.65)';
        cctx.beginPath();
        cctx.arc(gx * step + 16, gy * step + 16, 3.6, 0, Math.PI * 2);
        cctx.fill();
      }
    }
  } else if (variant === 'navyStar') {
    // Vintage midnight-blue celestial Christmas wrap with tarnished gold 4-point compass stars & moons
    const grad = cctx.createLinearGradient(0, 0, size, size);
    grad.addColorStop(0, '#223350');
    grad.addColorStop(0.55, '#19273f');
    grad.addColorStop(1, '#131e32');
    cctx.fillStyle = grad;
    cctx.fillRect(0, 0, size, size);
    rctx.fillStyle = 'rgb(224,224,224)';
    rctx.fillRect(0, 0, size, size);
    hctx.fillStyle = 'rgb(126,126,126)';
    hctx.fillRect(0, 0, size, size);

    const drawCompassStar = (cx: number, cy: number, rOut: number, rIn: number): void => {
      cctx.fillStyle = 'rgba(218, 184, 114, 0.80)';
      cctx.beginPath();
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        const r = i % 2 === 0 ? rOut : rIn;
        const px = cx + Math.cos(a) * r;
        const py = cy + Math.sin(a) * r;
        if (i === 0) cctx.moveTo(px, py);
        else cctx.lineTo(px, py);
      }
      cctx.closePath();
      cctx.fill();

      rctx.fillStyle = 'rgb(112,112,112)';
      rctx.beginPath();
      rctx.arc(cx, cy, rOut * 0.65, 0, Math.PI * 2);
      rctx.fill();
      hctx.fillStyle = 'rgb(154,154,154)';
      hctx.beginPath();
      hctx.arc(cx, cy, rOut * 0.5, 0, Math.PI * 2);
      hctx.fill();
    };

    const step = 128;
    for (let gy = 0; gy < 4; gy++) {
      for (let gx = 0; gx < 4; gx++) {
        const cx = (gx + 0.5) * step + (gy % 2 === 0 ? -12 : 12);
        const cy = (gy + 0.5) * step;
        drawCompassStar(cx, cy, 20 + (rng() - 0.5) * 6, 4.5);
        // Scattered smaller celestial specks
        for (let k = 0; k < 4; k++) {
          const dx = cx + (rng() - 0.5) * 84;
          const dy = cy + (rng() - 0.5) * 84;
          cctx.fillStyle = `rgba(224, 196, 134, ${(0.28 + rng() * 0.42).toFixed(2)})`;
          cctx.beginPath();
          cctx.arc(dx, dy, 1.8 + rng() * 2.4, 0, Math.PI * 2);
          cctx.fill();
        }
      }
    }
  } else {
    // vintageBotanical: warm antique brick-brown/terracotta paper with hand-printed holly leaves & berries
    const grad = cctx.createLinearGradient(0, 0, size, size);
    grad.addColorStop(0, '#7c3428');
    grad.addColorStop(0.5, '#68281f');
    grad.addColorStop(1, '#541e18');
    cctx.fillStyle = grad;
    cctx.fillRect(0, 0, size, size);
    rctx.fillStyle = 'rgb(226,226,226)';
    rctx.fillRect(0, 0, size, size);
    hctx.fillStyle = 'rgb(126,126,126)';
    hctx.fillRect(0, 0, size, size);

    // Subtle vintage diagonal diamond filigree backdrop
    cctx.strokeStyle = 'rgba(210, 176, 120, 0.16)';
    cctx.lineWidth = 1.8;
    for (let k = -size; k < size * 2; k += 64) {
      cctx.beginPath();
      cctx.moveTo(k, 0);
      cctx.lineTo(k + size, size);
      cctx.moveTo(k, size);
      cctx.lineTo(k + size, 0);
      cctx.stroke();
    }

    // Hand-stamped holly leaf sprigs + 3 vintage cream-red berries
    const step = 128;
    for (let gy = 0; gy < 4; gy++) {
      for (let gx = 0; gx < 4; gx++) {
        const cx = (gx + 0.5) * step + (gy % 2 === 0 ? -10 : 10);
        const cy = (gy + 0.5) * step;
        const rot = (rng() - 0.5) * 0.8 + (gx + gy) * 0.55;
        cctx.save();
        cctx.translate(cx, cy);
        cctx.rotate(rot);

        for (const leafAng of [-0.65, 0.65, Math.PI]) {
          cctx.save();
          cctx.rotate(leafAng);
          cctx.fillStyle = 'rgba(34, 72, 46, 0.86)';
          cctx.beginPath();
          cctx.moveTo(0, 0);
          cctx.quadraticCurveTo(16, -12, 32, 0);
          cctx.quadraticCurveTo(16, 12, 0, 0);
          cctx.fill();
          cctx.strokeStyle = 'rgba(184, 158, 102, 0.45)';
          cctx.lineWidth = 1.2;
          cctx.beginPath();
          cctx.moveTo(2, 0);
          cctx.lineTo(27, 0);
          cctx.stroke();
          cctx.restore();
        }
        // 3 cluster berries
        for (const [bx, by] of [
          [-4, -3],
          [4, -3],
          [0, 4],
        ] as const) {
          cctx.fillStyle = '#c43b3b';
          cctx.beginPath();
          cctx.arc(bx, by, 4.4, 0, Math.PI * 2);
          cctx.fill();
          cctx.fillStyle = 'rgba(244, 224, 194, 0.55)';
          cctx.beginPath();
          cctx.arc(bx - 1.2, by - 1.2, 1.4, 0, Math.PI * 2);
          cctx.fill();
        }
        cctx.restore();

        hctx.fillStyle = 'rgb(144,144,144)';
        hctx.beginPath();
        hctx.arc(cx, cy, 18, 0, Math.PI * 2);
        hctx.fill();
      }
    }
  }

  // 2. Authentic wrapping-paper creases & fold lines (worn white hairline + crisp normal valley)
  const creaseCount = 5;
  for (let k = 0; k < creaseCount; k++) {
    const x0 = rng() * size;
    const y0 = rng() * size;
    const ang = (rng() - 0.5) * Math.PI * 1.4;
    const len = 140 + rng() * 240;
    const x1 = x0 + Math.cos(ang) * len;
    const y1 = y0 + Math.sin(ang) * len;

    // Slight dark fold shadow alongside pale worn paper crease ridge
    cctx.strokeStyle = 'rgba(42, 26, 14, 0.16)';
    cctx.lineWidth = 3.2;
    cctx.beginPath();
    cctx.moveTo(x0, y0);
    cctx.lineTo(x1, y1);
    cctx.stroke();

    cctx.strokeStyle = 'rgba(228, 214, 186, 0.28)';
    cctx.lineWidth = 1.4;
    cctx.beginPath();
    cctx.moveTo(x0 + 1.5, y0 + 1.5);
    cctx.lineTo(x1 + 1.5, y1 + 1.5);
    cctx.stroke();

    hctx.strokeStyle = 'rgb(88,88,88)';
    hctx.lineWidth = 3.5;
    hctx.beginPath();
    hctx.moveTo(x0, y0);
    hctx.lineTo(x1, y1);
    hctx.stroke();

    hctx.strokeStyle = 'rgb(168,168,168)';
    hctx.lineWidth = 1.8;
    hctx.beginPath();
    hctx.moveTo(x0 + 2, y0 + 2);
    hctx.lineTo(x1 + 2, y1 + 2);
    hctx.stroke();
  }

  // 3. Soft tea-stain / foxing vintage blotches (warm antique sepia patina)
  for (let b = 0; b < 14; b++) {
    const bx = rng() * size;
    const by = rng() * size;
    const br = 24 + rng() * 68;
    const stain = cctx.createRadialGradient(bx, by, br * 0.1, bx, by, br);
    stain.addColorStop(0, `rgba(74, 46, 22, ${(0.08 + rng() * 0.10).toFixed(3)})`);
    stain.addColorStop(1, 'rgba(74, 46, 22, 0)');
    cctx.fillStyle = stain;
    cctx.fillRect(bx - br, by - br, br * 2, br * 2);
  }

  // 4. Pixel-level handmade cotton paper fibers, ink wear flecks, edge darkening & scuffed worn corners!
  const cImg = cctx.getImageData(0, 0, size, size);
  const hImg = hctx.getImageData(0, 0, size, size);
  const rImg = rctx.getImageData(0, 0, size, size);
  const cData = cImg.data;
  const hData = hImg.data;
  const rData = rImg.data;

  const hash2 = (ix: number, iy: number): number => {
    let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + seed;
    n = (n ^ (n >>> 13)) >>> 0;
    n = Math.imul(n, 1274126177) >>> 0;
    return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
  };
  const smoothNoise = (x: number, y: number): number => {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = x - ix;
    const fy = y - iy;
    const ux = fx * fx * (3 - 2 * fx);
    const uy = fy * fy * (3 - 2 * fy);
    const a = hash2(ix, iy);
    const b = hash2(ix + 1, iy);
    const c = hash2(ix, iy + 1);
    const d = hash2(ix + 1, iy + 1);
    return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
  };

  for (let y = 0; y < size; y++) {
    const v = y / size;
    const edgeV = Math.min(v, 1 - v);
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const edgeU = Math.min(u, 1 - u);
      const edgeDist = Math.min(edgeU, edgeV);
      const cornerDist = Math.hypot(edgeU, edgeV);
      const idx = (y * size + x) * 4;

      // Cotton paper pulp & fibrous grain
      const pulp =
        0.55 * smoothNoise(u * 18, v * 18) +
        0.30 * smoothNoise(u * 48 + 4.2, v * 48 + 1.9) +
        0.15 * hash2(x, y);
      const fiberLine =
        Math.sin(u * 210 + smoothNoise(u * 16, v * 16) * 5) * 0.5 +
        Math.sin(v * 185 + smoothNoise(u * 12, v * 20) * 5) * 0.5;
      const scuffNoise =
        0.60 * smoothNoise(u * 24 + 9.3, v * 24 + 2.1) +
        0.40 * smoothNoise(u * 68 + 1.4, v * 68 + 7.7);

      // Aged sepia edge vignette (0.0..0.11 from every box edge)
      const vignetteT = Math.max(0, 1 - edgeDist / 0.11);
      const vignetteDark = 1.0 - vignetteT * vignetteT * 0.28;

      // Worn scuffed paper corners & box edges revealing warm pale kraft-cream fiber underneath
      const edgeScuffBand = Math.max(0, 1 - edgeDist / 0.042);
      const cornerScuffBand = Math.max(0, 1 - cornerDist / 0.085);
      const scuffMask = Math.max(0, Math.min(1, (edgeScuffBand * 0.78 + cornerScuffBand * 0.65) * (scuffNoise * 1.45 - 0.36)));
      // Subtle surface ink-wear micro flecks across the whole face
      const surfaceWear = Math.max(0, scuffNoise - 0.80) * 1.6;
      const totalWear = Math.min(0.82, scuffMask + surfaceWear * 0.42);

      // Warm aged paper under-layer revealed wherever ink is scuffed away
      const wearR = 208;
      const wearG = 190;
      const wearB = 160;

      const grainDelta = (pulp - 0.5) * 26 + fiberLine * 4.5;
      let r = cData[idx]! * vignetteDark + grainDelta;
      let g = cData[idx + 1]! * vignetteDark + grainDelta * 0.85;
      let b = cData[idx + 2]! * vignetteDark + grainDelta * 0.70;

      // Blend scuffed worn paper highlights & subtle warm sepia cast
      r = r * (1 - totalWear) + wearR * totalWear;
      g = g * (1 - totalWear) + wearG * totalWear;
      b = b * (1 - totalWear) + wearB * totalWear;

      cData[idx] = Math.max(0, Math.min(255, Math.round(r)));
      cData[idx + 1] = Math.max(0, Math.min(255, Math.round(g)));
      cData[idx + 2] = Math.max(0, Math.min(255, Math.round(b)));

      // Paper bump heightfield (fibers + creases + slightly raised scuffed paper fuzz at edges)
      const baseH = hData[idx]!;
      const nextH = Math.max(
        0,
        Math.min(255, Math.round(baseH + (pulp - 0.5) * 44 + fiberLine * 10 - scuffMask * 18)),
      );
      hData[idx] = nextH;
      hData[idx + 1] = nextH;
      hData[idx + 2] = nextH;

      // Roughness: scuffed worn edges become extra chalky matte (246), intact paper ~215-232
      const baseR = rData[idx]!;
      const nextR = Math.max(
        118,
        Math.min(250, Math.round(baseR + (pulp - 0.5) * 24 + totalWear * 32)),
      );
      rData[idx] = nextR;
      rData[idx + 1] = nextR;
      rData[idx + 2] = nextR;
    }
  }

  cctx.putImageData(cImg, 0, 0);
  hctx.putImageData(hImg, 0, 0);
  rctx.putImageData(rImg, 0, 0);

  const colorMap = new THREE.CanvasTexture(colorCanvas);
  colorMap.colorSpace = THREE.SRGBColorSpace;
  colorMap.anisotropy = 4;

  const normalMap = heightCanvasToNormalTexture(heightCanvas, 2.8, THREE.ClampToEdgeWrapping);

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.anisotropy = 4;

  return {
    colorMap,
    normalMap,
    roughnessMap,
    dispose() {
      colorMap.dispose();
      normalMap.dispose();
      roughnessMap.dispose();
    },
  };
}

/**
 * Generates a fine grosgrain woven fabric normal map for vintage holiday gift ribbons.
 */
export function createWovenRibbonNormalMap(): THREE.DataTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const rng = createRng(44921);
  for (let y = 0; y < size; y++) {
    const rib = Math.sin((y / size) * Math.PI * 2 * 28) * 46;
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const cross = Math.sin((x / size) * Math.PI * 2 * 16) * 14;
      const v = Math.max(0, Math.min(255, Math.round(128 + rib + cross + (rng() - 0.5) * 16)));
      img.data[idx] = v;
      img.data[idx + 1] = v;
      img.data[idx + 2] = v;
      img.data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = heightCanvasToNormalTexture(canvas, 2.4, THREE.RepeatWrapping);
  tex.repeat.set(3, 3);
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
