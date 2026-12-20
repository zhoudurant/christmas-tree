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
 * Fast deterministic 2D value noise for organic powdery snowdrifts and fine snow-grain micro-relief.
 */
function hash2(ix: number, iy: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function valueNoise2(x: number, y: number): number {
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
}

function fbm2(x: number, y: number): number {
  return (
    0.54 * valueNoise2(x, y) +
    0.29 * valueNoise2(x * 2.13 + 11.7, y * 2.13 + 5.3) +
    0.17 * valueNoise2(x * 4.47 + 3.1, y * 4.47 + 19.4)
  );
}

/**
 * Generates rich, tactile powdery winter snow PBR textures (albedo, micro-relief bump, and matte
 * roughness with subtle ice-crystal flecks) for the music-box diorama snowfield.
 */
export function createPlazaSnowTexture(): {
  readonly colorMap: THREE.CanvasTexture;
  readonly bumpMap: THREE.CanvasTexture;
  readonly roughnessMap: THREE.CanvasTexture;
} {
  const size = 512;
  const colorC = createCanvas(size, size);
  const bumpC = createCanvas(size, size);
  const roughC = createCanvas(size, size);

  const colorImg = colorC.ctx.createImageData(size, size);
  const bumpImg = bumpC.ctx.createImageData(size, size);
  const roughImg = roughC.ctx.createImageData(size, size);
  const cData = colorImg.data;
  const bData = bumpImg.data;
  const rData = roughImg.data;

  const invSize = 1 / size;

  for (let py = 0; py < size; py++) {
    const ny = py * invSize - 0.5;
    for (let px = 0; px < size; px++) {
      const nx = px * invSize - 0.5;
      const dist = Math.hypot(nx, ny) * 2.0; // 0 at center, 1 at rim

      // Wind-swept snowdrift undulations + medium pillowy clumps + fine powdery snow grain
      const windPhase = nx * 9.5 + ny * 4.2 + fbm2(nx * 5.2 + 2.0, ny * 5.2 + 7.0) * 1.6;
      const windRipple = 0.5 + 0.5 * Math.sin(windPhase * Math.PI);
      const drift = fbm2(nx * 6.5 + 3.4, ny * 6.5 + 8.1);
      const clump = valueNoise2(nx * 24.0 + 17.2, ny * 24.0 + 9.6);
      const grain = hash2(px + 101, py + 307);

      // Soft rim brightness pillowing where snow banks up against the brass collar
      const rimPillow = Math.max(0, Math.min(1, (dist - 0.72) / 0.28));
      const h = Math.max(
        0,
        Math.min(
          1,
          drift * 0.52 + windRipple * 0.18 + clump * 0.20 + grain * 0.10 + rimPillow * 0.08,
        ),
      );

      // Albedo: crisp powdery white crests with cool glacier-blue shadowed troughs (never flat plastic)
      const rCol = Math.round(196 + h * 52);
      const gCol = Math.round(212 + h * 39);
      const bCol = Math.round(230 + h * 24);

      // Bump height: tactile snow ripples + crisp micro-grain
      const bumpVal = Math.round(
        Math.max(0, Math.min(255, (drift * 0.42 + windRipple * 0.22 + clump * 0.24 + grain * 0.12) * 255)),
      );

      // Roughness: predominantly matte powdery snow (0.85..0.96), with tiny scattered crystalline glints
      const isIceFleck = grain > 0.986 && clump > 0.48;
      const roughVal = isIceFleck
        ? Math.round((0.28 + (1 - grain) * 8.0) * 255)
        : Math.round((0.85 + (1 - h) * 0.11) * 255);

      const idx = (py * size + px) * 4;
      cData[idx] = rCol;
      cData[idx + 1] = gCol;
      cData[idx + 2] = bCol;
      cData[idx + 3] = 255;

      bData[idx] = bumpVal;
      bData[idx + 1] = bumpVal;
      bData[idx + 2] = bumpVal;
      bData[idx + 3] = 255;

      rData[idx] = roughVal;
      rData[idx + 1] = roughVal;
      rData[idx + 2] = roughVal;
      rData[idx + 3] = 255;
    }
  }

  colorC.ctx.putImageData(colorImg, 0, 0);
  bumpC.ctx.putImageData(bumpImg, 0, 0);
  roughC.ctx.putImageData(roughImg, 0, 0);

  return {
    colorMap: finalizeTexture(colorC.canvas, true),
    bumpMap: finalizeTexture(bumpC.canvas, false),
    roughnessMap: finalizeTexture(roughC.canvas, false),
  };
}

/**
 * Generates a soft glowing circular particle sprite for 3D snow, stars, and golden stardust.
 */
export function createSoftParticleSprite(): THREE.CanvasTexture {
  const size = 128;
  const { canvas, ctx } = createCanvas(size, size);
  const grad = ctx.createRadialGradient(size * 0.5, size * 0.5, 0, size * 0.5, size * 0.5, size * 0.5);
  grad.addColorStop(0, 'rgba(255, 255, 255, 1)');
  grad.addColorStop(0.32, 'rgba(255, 255, 255, 0.85)');
  grad.addColorStop(0.7, 'rgba(255, 255, 255, 0.22)');
  grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  return finalizeTexture(canvas, true);
}
