import * as THREE from 'three';

function createCanvas(width: number, height: number): {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
} {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('2D canvas unavailable for procedural texture generation');
  }
  return { canvas, ctx };
}

function finalizeTexture(
  canvas: HTMLCanvasElement,
  isColor: boolean,
  repeatX = 1,
  repeatY = 1,
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = 4;
  if (repeatX !== 1 || repeatY !== 1) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeatX, repeatY);
  }
  tex.needsUpdate = true;
  return tex;
}

/**
 * Tileable periodic 2D value noise so repeated snow textures have zero visible seams anywhere.
 */
function hash2(ix: number, iy: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function periodicNoise2(x: number, y: number, period: number): number {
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
}

function periodicFbm2(u: number, v: number, basePeriod: number): number {
  return (
    0.50 * periodicNoise2(u * basePeriod, v * basePeriod, basePeriod) +
    0.28 * periodicNoise2(u * basePeriod * 2 + 3.7, v * basePeriod * 2 + 1.9, basePeriod * 2) +
    0.14 * periodicNoise2(u * basePeriod * 4 + 7.1, v * basePeriod * 4 + 5.3, basePeriod * 4) +
    0.08 * periodicNoise2(u * basePeriod * 8 + 2.3, v * basePeriod * 8 + 8.9, basePeriod * 8)
  );
}

/**
 * Generates high-resolution seamless powdery winter snow PBR textures (albedo, tangent-space normalMap
 * with wind-carved sastrugi ripples + fluffy clumps + crisp granular snow crystals, and matte roughness).
 */
export function createPlazaSnowTexture(): {
  readonly colorMap: THREE.CanvasTexture;
  readonly normalMap: THREE.CanvasTexture;
  readonly roughnessMap: THREE.CanvasTexture;
} {
  const size = 512;
  const colorC = createCanvas(size, size);
  const normalC = createCanvas(size, size);
  const roughC = createCanvas(size, size);

  const colorImg = colorC.ctx.createImageData(size, size);
  const normalImg = normalC.ctx.createImageData(size, size);
  const roughImg = roughC.ctx.createImageData(size, size);
  const cData = colorImg.data;
  const nData = normalImg.data;
  const rData = roughImg.data;

  const heightField = new Float32Array(size * size);
  const invSize = 1 / size;

  // Pass 1: Build seamless multi-scale snow heightfield (wind ripples + soft drifts + crisp snow powder)
  for (let py = 0; py < size; py++) {
    const v = py * invSize;
    for (let px = 0; px < size; px++) {
      const u = px * invSize;
      const warp = periodicFbm2(u + 0.13, v + 0.41, 4) * 0.42;
      const sastrugiPhase = (u * 4.0 + v * 2.0 + warp) * Math.PI * 2;
      const windRipple = Math.pow(0.5 + 0.5 * Math.sin(sastrugiPhase), 1.35);

      const macroDrift = periodicFbm2(u, v, 5);
      const pillowClump = periodicNoise2(u * 20, v * 20, 20);
      const microClump = periodicNoise2(u * 48 + 5.1, v * 48 + 2.7, 48);
      const grain = hash2(px + 101, py + 307);

      const h =
        macroDrift * 0.44 +
        windRipple * 0.24 +
        pillowClump * 0.16 +
        microClump * 0.10 +
        grain * 0.06;
      heightField[py * size + px] = h;
    }
  }

  // Pass 2: Derive crisp albedo, Sobel tangent-space normalMap, and crystalline matte roughness
  const normalStrength = 4.2;
  for (let py = 0; py < size; py++) {
    const ym1 = (py - 1 + size) % size;
    const yp1 = (py + 1) % size;
    for (let px = 0; px < size; px++) {
      const xm1 = (px - 1 + size) % size;
      const xp1 = (px + 1) % size;

      const h = heightField[py * size + px] ?? 0.5;
      const hL = heightField[py * size + xm1] ?? h;
      const hR = heightField[py * size + xp1] ?? h;
      const hU = heightField[ym1 * size + px] ?? h;
      const hD = heightField[yp1 * size + px] ?? h;

      const dx = (hL - hR) * normalStrength;
      const dy = (hU - hD) * normalStrength;
      const dz = 1.0;
      const invLen = 1 / Math.hypot(dx, dy, dz);

      const nx = dx * invLen;
      const ny = dy * invLen;
      const nz = dz * invLen;

      // Crisp winter snow albedo: bright snowy crests with cool glacier-blue shadowed ripples
      const crest = Math.max(0, Math.min(1, (h - 0.18) / 0.68));
      const grain = hash2(px + 521, py + 877);
      const rCol = Math.round(186 + crest * 64 + (grain - 0.5) * 10);
      const gCol = Math.round(204 + crest * 48 + (grain - 0.5) * 9);
      const bCol = Math.round(226 + crest * 28 + (grain - 0.5) * 6);

      // Matte powdery snow (0.82..0.96) with scattered bright crystalline facets (0.18..0.32)
      const isIceFacet = grain > 0.982 && crest > 0.35;
      const roughVal = isIceFacet
        ? Math.round((0.18 + (1 - grain) * 6.0) * 255)
        : Math.round((0.83 + (1 - crest) * 0.13) * 255);

      const idx = (py * size + px) * 4;
      cData[idx] = Math.max(0, Math.min(255, rCol));
      cData[idx + 1] = Math.max(0, Math.min(255, gCol));
      cData[idx + 2] = Math.max(0, Math.min(255, bCol));
      cData[idx + 3] = 255;

      nData[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      nData[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      nData[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      nData[idx + 3] = 255;

      rData[idx] = roughVal;
      rData[idx + 1] = roughVal;
      rData[idx + 2] = roughVal;
      rData[idx + 3] = 255;
    }
  }

  colorC.ctx.putImageData(colorImg, 0, 0);
  normalC.ctx.putImageData(normalImg, 0, 0);
  roughC.ctx.putImageData(roughImg, 0, 0);

  return {
    colorMap: finalizeTexture(colorC.canvas, true, 2.6, 2.6),
    normalMap: finalizeTexture(normalC.canvas, false, 2.6, 2.6),
    roughnessMap: finalizeTexture(roughC.canvas, false, 2.6, 2.6),
  };
}

/**
 * Generates a pure-math monochrome RGBA DataTexture for stars, warm bokeh, and the tree-top star halo.
 * Avoids 2D Canvas radial gradients entirely so iOS Safari / WeChat WKWebView canvas noise/dithering
 * can never produce rainbow RGB speckles under AdditiveBlending + HDR Bloom, and feathers cleanly
 * to exact zero before the quad edge (zero visible circular disc boundary).
 */
export function createSoftParticleSprite(): THREE.DataTexture {
  const size = 128;
  const data = new Uint8Array(size * size * 4);
  const half = (size - 1) * 0.5;

  for (let y = 0; y < size; y++) {
    const ny = (y - half) / half;
    for (let x = 0; x < size; x++) {
      const nx = (x - half) / half;
      const r2 = nx * nx + ny * ny;
      let alpha = 0;
      if (r2 < 1) {
        const edge = 1 - r2;
        alpha = Math.exp(-r2 * 3.8) * edge * edge;
      }
      const idx = (y * size + x) * 4;
      data[idx] = 255;
      data[idx + 1] = 255;
      data[idx + 2] = 255;
      data[idx + 3] = Math.round(Math.max(0, Math.min(1, alpha)) * 255);
    }
  }

  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.colorSpace = THREE.NoColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.anisotropy = 1;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates an airy, cloud-like irregular powder mist puff sprite for shaken snow flurries
 * and soft snow-landing dissipation (never reads as a hard uniform circle!).
 */
export function createSnowMistTexture(): THREE.CanvasTexture {
  const size = 128;
  const { canvas, ctx } = createCanvas(size, size);
  ctx.clearRect(0, 0, size, size);

  const puffs: ReadonlyArray<readonly [number, number, number, number]> = [
    [64, 64, 44, 0.42],
    [48, 56, 32, 0.34],
    [80, 60, 30, 0.32],
    [60, 78, 34, 0.30],
    [72, 46, 26, 0.26],
    [52, 72, 24, 0.24],
  ];
  for (const [cx, cy, r, alpha] of puffs) {
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
    g.addColorStop(0, `rgba(246, 251, 255, ${alpha})`);
    g.addColorStop(0.55, `rgba(232, 244, 255, ${alpha * 0.45})`);
    g.addColorStop(1, 'rgba(220, 238, 255, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
  }
  return finalizeTexture(canvas, true);
}

/**
 * Generates a 256x256 2x2 procedural snowflake & fluffy snow-tuft sprite atlas:
 *  - Tile (0,0): Fluffy organic snow cluster tuft (soft cottony irregular clump of snowflakes)
 *  - Tile (1,0): Delicate 6-point winter crystal snowflake with feathered dendritic arms
 *  - Tile (0,1): Asymmetric tumbling snow-flake wisp (natural fluttering drift silhouette)
 *  - Tile (1,1): Crisp sparkling star-crystal ice mote
 */
export function createSnowflakeAtlasTexture(): THREE.CanvasTexture {
  const size = 256;
  const half = size / 2;
  const { canvas, ctx } = createCanvas(size, size);
  ctx.clearRect(0, 0, size, size);

  const drawSoftBlob = (x: number, y: number, r: number, a: number): void => {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, `rgba(255, 255, 255, ${a})`);
    g.addColorStop(0.5, `rgba(242, 249, 255, ${a * 0.72})`);
    g.addColorStop(1, 'rgba(230, 242, 255, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  };

  // Tile 0 (top-left): Fluffy cottony organic snow tuft (clusters of soft overlapping flakes)
  const t0x = half * 0.5;
  const t0y = half * 0.5;
  drawSoftBlob(t0x, t0y, 26, 0.92);
  drawSoftBlob(t0x - 16, t0y - 7, 19, 0.80);
  drawSoftBlob(t0x + 17, t0y - 4, 18, 0.78);
  drawSoftBlob(t0x - 9, t0y + 15, 20, 0.76);
  drawSoftBlob(t0x + 12, t0y + 14, 17, 0.72);
  drawSoftBlob(t0x + 3, t0y - 18, 16, 0.70);
  drawSoftBlob(t0x - 22, t0y + 8, 13, 0.55);

  // Tile 1 (top-right): Delicate 6-point dendritic crystal snowflake with soft glow halo
  const t1x = half * 1.5;
  const t1y = half * 0.5;
  drawSoftBlob(t1x, t1y, 30, 0.35);
  ctx.save();
  ctx.translate(t1x, t1y);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.95)';
  ctx.lineCap = 'round';
  for (let i = 0; i < 6; i++) {
    ctx.save();
    ctx.rotate((i * Math.PI) / 3);
    ctx.lineWidth = 4.2;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(0, -44);
    ctx.stroke();

    // Dendritic side branches
    ctx.lineWidth = 2.6;
    for (const [d, len] of [
      [17, 12],
      [29, 14],
      [38, 8],
    ] as const) {
      ctx.beginPath();
      ctx.moveTo(0, -d);
      ctx.lineTo(-len * 0.82, -d - len * 0.58);
      ctx.moveTo(0, -d);
      ctx.lineTo(len * 0.82, -d - len * 0.58);
      ctx.stroke();
    }
    ctx.restore();
  }
  drawSoftBlob(0, 0, 12, 0.95);
  ctx.restore();

  // Tile 2 (bottom-left): Asymmetric airy tumbling snow wisp
  const t2x = half * 0.5;
  const t2y = half * 1.5;
  drawSoftBlob(t2x - 10, t2y - 6, 22, 0.86);
  drawSoftBlob(t2x + 14, t2y + 4, 21, 0.82);
  drawSoftBlob(t2x + 4, t2y - 15, 15, 0.72);
  drawSoftBlob(t2x - 18, t2y + 12, 16, 0.68);
  drawSoftBlob(t2x + 24, t2y - 6, 13, 0.54);
  drawSoftBlob(t2x - 2, t2y + 16, 14, 0.62);

  // Tile 3 (bottom-right): Crisp sparkling winter frost star mote
  const t3x = half * 1.5;
  const t3y = half * 1.5;
  drawSoftBlob(t3x, t3y, 26, 0.52);
  ctx.save();
  ctx.translate(t3x, t3y);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.96)';
  for (let i = 0; i < 4; i++) {
    ctx.save();
    ctx.rotate((i * Math.PI) / 4);
    const len = i % 2 === 0 ? 38 : 24;
    const wid = i % 2 === 0 ? 5.2 : 3.4;
    ctx.beginPath();
    ctx.moveTo(0, -len);
    ctx.quadraticCurveTo(wid, -wid, len, 0);
    ctx.quadraticCurveTo(wid, wid, 0, len);
    ctx.quadraticCurveTo(-wid, wid, -len, 0);
    ctx.quadraticCurveTo(-wid, -wid, 0, -len);
    ctx.fill();
    ctx.restore();
  }
  drawSoftBlob(0, 0, 14, 1.0);
  ctx.restore();

  return finalizeTexture(canvas, true);
}
