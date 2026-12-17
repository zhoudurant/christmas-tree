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

function drawFourPointStar(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  outerR: number,
  fill: string,
): void {
  const innerR = outerR * 0.24;
  ctx.save();
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.moveTo(cx, cy - outerR);
  ctx.quadraticCurveTo(cx + innerR, cy - innerR, cx + outerR, cy);
  ctx.quadraticCurveTo(cx + innerR, cy + innerR, cx, cy + outerR);
  ctx.quadraticCurveTo(cx - innerR, cy + innerR, cx - outerR, cy);
  ctx.quadraticCurveTo(cx - innerR, cy - innerR, cx, cy - outerR);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

export interface SignTextureSet {
  readonly colorMap: THREE.CanvasTexture;
  readonly emissiveMap: THREE.CanvasTexture;
  readonly alphaMap: THREE.CanvasTexture;
}

/**
 * Generates curved-belt "Happy Christmas" glowing calligraphic script textures
 * with crisp alpha cutout so the letters hover naturally in front of 3D pine boughs.
 */
export function createHappyChristmasTextures(): SignTextureSet {
  const w = 1536;
  const h = 768;

  const colorC = createCanvas(w, h);
  const emissiveC = createCanvas(w, h);
  const alphaC = createCanvas(w, h);

  const scriptFont = '400 220px "Great Vibes", "Snell Roundhand", "Brush Script MT", Georgia, cursive';
  const scriptFontBottom = '400 232px "Great Vibes", "Snell Roundhand", "Brush Script MT", Georgia, cursive';

  const drawSignPass = (
    ctx: CanvasRenderingContext2D,
    mode: 'color' | 'emissive' | 'alpha',
  ): void => {
    ctx.clearRect(0, 0, w, h);
    if (mode !== 'color') {
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, w, h);
    }

    ctx.save();
    ctx.translate(w * 0.5, h * 0.5);
    ctx.rotate(-0.04);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    // Flanking 4-point sparkle stars echoing the Hangzhou Kerry Centre tree
    const stars: readonly [number, number, number][] = [
      [-430, -145, 34],
      [430, -155, 32],
      [-515, 70, 28],
      [515, 45, 34],
      [-285, -225, 22],
      [310, 225, 24],
    ];

    for (const [sx, sy, sr] of stars) {
      if (mode === 'alpha') {
        drawFourPointStar(ctx, sx, sy, sr * 1.05, '#ffffff');
      } else if (mode === 'emissive') {
        ctx.shadowColor = '#ffd978';
        ctx.shadowBlur = 22;
        drawFourPointStar(ctx, sx, sy, sr, '#fff4cc');
      } else {
        drawFourPointStar(ctx, sx, sy, sr, '#f6ebd2');
      }
    }

    if (mode === 'alpha') {
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.strokeStyle = '#ffffff';
      ctx.fillStyle = '#ffffff';
      ctx.lineWidth = 18;
      ctx.font = scriptFont;
      ctx.strokeText('Happy', 0, -110);
      ctx.fillText('Happy', 0, -110);
      ctx.font = scriptFontBottom;
      ctx.strokeText('Christmas', 0, 128);
      ctx.fillText('Christmas', 0, 128);
    } else if (mode === 'emissive') {
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.shadowColor = '#ffbe4d';
      ctx.shadowBlur = 32;
      ctx.strokeStyle = '#ffe08a';
      ctx.fillStyle = '#fffdf2';
      ctx.lineWidth = 10;
      ctx.font = scriptFont;
      ctx.strokeText('Happy', 0, -110);
      ctx.fillText('Happy', 0, -110);
      ctx.font = scriptFontBottom;
      ctx.strokeText('Christmas', 0, 128);
      ctx.fillText('Christmas', 0, 128);
    } else {
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      // Gold metallic bevel outline + creamy ivory tube face
      ctx.strokeStyle = '#c5923e';
      ctx.fillStyle = '#f8f0dc';
      ctx.lineWidth = 14;
      ctx.font = scriptFont;
      ctx.strokeText('Happy', 0, -110);
      ctx.fillText('Happy', 0, -110);
      ctx.font = scriptFontBottom;
      ctx.strokeText('Christmas', 0, 128);
      ctx.fillText('Christmas', 0, 128);
    }
    ctx.restore();
  };

  drawSignPass(colorC.ctx, 'color');
  drawSignPass(emissiveC.ctx, 'emissive');
  drawSignPass(alphaC.ctx, 'alpha');

  return {
    colorMap: finalizeTexture(colorC.canvas, true),
    emissiveMap: finalizeTexture(emissiveC.canvas, true),
    alphaMap: finalizeTexture(alphaC.canvas, false),
  };
}

export interface BannerTexturePair {
  readonly colorMap: THREE.CanvasTexture;
  readonly emissiveMap: THREE.CanvasTexture;
}

/**
 * Generates ornate crimson-velvet & gold-leaf signage for the pavilion pediment ("GIFT FOR YOU")
 * and side wings ("BEST WISHES", "JOY & PEACE").
 */
export function createBannerTexture(
  text: string,
  fontSize: number,
  width: number,
  height: number,
  subtitle?: string,
): BannerTexturePair {
  const colorC = createCanvas(width, height);
  const emissiveC = createCanvas(width, height);

  const paint = (ctx: CanvasRenderingContext2D, isEmissive: boolean): void => {
    if (isEmissive) {
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, width, height);
    } else {
      const grad = ctx.createLinearGradient(0, 0, 0, height);
      grad.addColorStop(0, '#961c28');
      grad.addColorStop(0.55, '#72121b');
      grad.addColorStop(1, '#4c0a11');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);

      // Embossed inner double gold border
      ctx.strokeStyle = '#e5be63';
      ctx.lineWidth = 8;
      ctx.strokeRect(14, 14, width - 28, height - 28);
      ctx.strokeStyle = 'rgba(255, 232, 168, 0.55)';
      ctx.lineWidth = 2.5;
      ctx.strokeRect(26, 26, width - 52, height - 52);
    }

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `700 ${fontSize}px "Cinzel", Didot, Georgia, serif`;
    const mainY = subtitle ? height * 0.43 : height * 0.52;

    if (isEmissive) {
      ctx.shadowColor = '#ffc860';
      ctx.shadowBlur = 18;
      ctx.fillStyle = '#ffe9a8';
      ctx.fillText(text, width * 0.5, mainY);
    } else {
      ctx.fillStyle = '#33060a';
      ctx.fillText(text, width * 0.5 + 3, mainY + 4);
      const textGrad = ctx.createLinearGradient(0, mainY - fontSize * 0.5, 0, mainY + fontSize * 0.5);
      textGrad.addColorStop(0, '#fff5cd');
      textGrad.addColorStop(0.5, '#ecc060');
      textGrad.addColorStop(1, '#b67d22');
      ctx.fillStyle = textGrad;
      ctx.fillText(text, width * 0.5, mainY);
    }

    if (subtitle) {
      ctx.font = `600 ${Math.round(fontSize * 0.34)}px "Cinzel", Georgia, serif`;
      ctx.fillStyle = isEmissive ? '#ffd985' : '#f4d98b';
      ctx.fillText(subtitle, width * 0.5, height * 0.78);
    }
  };

  paint(colorC.ctx, false);
  paint(emissiveC.ctx, true);

  return {
    colorMap: finalizeTexture(colorC.canvas, true),
    emissiveMap: finalizeTexture(emissiveC.canvas, true),
  };
}

/**
 * Generates crisp burgundy-red & warm-ivory harlequin diamond checkerboard for the giant gift box.
 */
export function createHarlequinTexture(repeatX = 3, repeatY = 3): THREE.CanvasTexture {
  const size = 256;
  const { canvas, ctx } = createCanvas(size, size);
  ctx.fillStyle = '#f4ede2';
  ctx.fillRect(0, 0, size, size);

  ctx.fillStyle = '#8e1a26';
  ctx.beginPath();
  ctx.moveTo(size * 0.5, 0);
  ctx.lineTo(size, size * 0.5);
  ctx.lineTo(size * 0.5, size);
  ctx.lineTo(0, size * 0.5);
  ctx.closePath();
  ctx.fill();

  // Subtle woven linen grain so the box feels like luxury gift wrap, not flat pixels
  ctx.strokeStyle = 'rgba(70, 14, 18, 0.08)';
  ctx.lineWidth = 2;
  ctx.stroke();

  return finalizeTexture(canvas, true, repeatX, repeatY);
}

/**
 * Generates spiral diagonal red-and-cream candy cane texture for TubeGeometry.
 */
export function createCandyCaneTexture(): THREE.CanvasTexture {
  const size = 256;
  const { canvas, ctx } = createCanvas(size, size);
  ctx.fillStyle = '#faf5ee';
  ctx.fillRect(0, 0, size, size);

  // Seamless 2-stripe diagonal tile (step=128 divides 256 cleanly) mapped with (5, 1) repeat
  // so stripes wrap in classic crisp 45° barber-pole spirals along TubeGeometry's U length.
  ctx.strokeStyle = '#b91b28';
  ctx.lineWidth = 54;
  for (let i = -size; i <= size * 2; i += 128) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + size, size);
    ctx.stroke();
  }

  // Thin crisp gold pinstripe flanking each red candy stripe
  ctx.strokeStyle = 'rgba(232, 188, 92, 0.52)';
  ctx.lineWidth = 5;
  for (let i = -size; i <= size * 2; i += 128) {
    ctx.beginPath();
    ctx.moveTo(i + 29, 0);
    ctx.lineTo(i + 29 + size, size);
    ctx.stroke();
  }

  return finalizeTexture(canvas, true, 5, 1);
}

/**
 * Generates snow-dusted concentric plaza cobblestone texture for the music-box diorama top.
 */
export function createPlazaSnowTexture(): {
  readonly colorMap: THREE.CanvasTexture;
  readonly bumpMap: THREE.CanvasTexture;
} {
  const size = 1024;
  const colorC = createCanvas(size, size);
  const bumpC = createCanvas(size, size);

  const cx = size * 0.5;
  const cy = size * 0.5;

  // Color pass: frosty pale winter stone dusted with soft snow
  const grad = colorC.ctx.createRadialGradient(cx, cy, 40, cx, cy, size * 0.5);
  grad.addColorStop(0, '#eef4fa');
  grad.addColorStop(0.55, '#dce6f0');
  grad.addColorStop(0.86, '#cad7e5');
  grad.addColorStop(1, '#eaf2fa');
  colorC.ctx.fillStyle = grad;
  colorC.ctx.fillRect(0, 0, size, size);

  bumpC.ctx.fillStyle = '#909090';
  bumpC.ctx.fillRect(0, 0, size, size);

  // Subtle concentric plaza tile rings echoing Hangzhou Kerry Centre plaza
  for (let r = 80; r < size * 0.48; r += 48) {
    colorC.ctx.strokeStyle = 'rgba(130, 152, 176, 0.28)';
    colorC.ctx.lineWidth = 2.5;
    colorC.ctx.beginPath();
    colorC.ctx.arc(cx, cy, r, 0, Math.PI * 2);
    colorC.ctx.stroke();

    bumpC.ctx.strokeStyle = '#555555';
    bumpC.ctx.lineWidth = 3;
    bumpC.ctx.beginPath();
    bumpC.ctx.arc(cx, cy, r, 0, Math.PI * 2);
    bumpC.ctx.stroke();

    const segments = Math.round((2 * Math.PI * r) / 52);
    for (let s = 0; s < segments; s++) {
      const a = (s / segments) * Math.PI * 2;
      colorC.ctx.beginPath();
      colorC.ctx.moveTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
      colorC.ctx.lineTo(cx + Math.cos(a) * (r + 48), cy + Math.sin(a) * (r + 48));
      colorC.ctx.stroke();
    }
  }

  // Soft painterly snow drifts brushed over tiles
  for (let i = 0; i < 45; i++) {
    const a = Math.random() * Math.PI * 2;
    const dist = Math.random() * size * 0.44;
    const sx = cx + Math.cos(a) * dist;
    const sy = cy + Math.sin(a) * dist;
    const sr = 28 + Math.random() * 64;
    const sg = colorC.ctx.createRadialGradient(sx, sy, 0, sx, sy, sr);
    sg.addColorStop(0, 'rgba(255, 255, 255, 0.42)');
    sg.addColorStop(1, 'rgba(255, 255, 255, 0)');
    colorC.ctx.fillStyle = sg;
    colorC.ctx.beginPath();
    colorC.ctx.arc(sx, sy, sr, 0, Math.PI * 2);
    colorC.ctx.fill();
  }

  return {
    colorMap: finalizeTexture(colorC.canvas, true),
    bumpMap: finalizeTexture(bumpC.canvas, false),
  };
}

/**
 * Generates fine procedural felt/plush micro-bump texture so teddy bears read as soft plush, not plastic.
 */
export function createPlushBumpTexture(): THREE.CanvasTexture {
  const size = 256;
  const { canvas, ctx } = createCanvas(size, size);
  const img = ctx.createImageData(size, size);
  for (let i = 0; i < img.data.length; i += 4) {
    const v = 110 + Math.floor(Math.random() * 68);
    img.data[i] = v;
    img.data[i + 1] = v;
    img.data[i + 2] = v;
    img.data[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return finalizeTexture(canvas, false, 4, 4);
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

/**
 * Generates antique brass front plaque ("NOËL 2026") for the wooden music-box base collar.
 */
export function createPlinthPlaqueTexture(): THREE.CanvasTexture {
  const w = 512;
  const h = 128;
  const { canvas, ctx } = createCanvas(w, h);

  const grad = ctx.createLinearGradient(0, 0, w, h);
  grad.addColorStop(0, '#c69135');
  grad.addColorStop(0.38, '#f6de94');
  grad.addColorStop(0.68, '#d49d3e');
  grad.addColorStop(1, '#8c5c16');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  ctx.strokeStyle = '#5d380a';
  ctx.lineWidth = 8;
  ctx.strokeRect(8, 8, w - 16, h - 16);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '700 44px "Cinzel", Georgia, serif';
  ctx.fillStyle = '#4a2907';
  ctx.fillText('NOËL · 2026', w * 0.5, h * 0.54);

  return finalizeTexture(canvas, true);
}
