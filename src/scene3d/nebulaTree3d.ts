import * as THREE from 'three';

export const NEBULA_PARTICLE_COUNT = 26000;
export const NEBULA_SINGULARITY_CENTER = new THREE.Vector3(0, 3.05, 0);

const TREE_H = 6.95;
const TREE_R = 2.68;
const STAR_R = 0.48;
const TIERS = 7;

export interface NebulaGestureFieldInput {
  readonly spread?: number;
  readonly handPos?: { readonly x: number; readonly y: number; readonly z: number };
  readonly handActive?: number;
  readonly handMode?: 1 | 2; // 1 = repel, 2 = attract
  readonly handPower?: number;
  readonly curl?: number;
  readonly triggerPulseAt?: { readonly x: number; readonly y: number; readonly z: number } | null;
}

export interface NebulaParticleAttributesData {
  readonly count: number;
  readonly aTree: Float32Array;
  readonly aShapeA: Float32Array;
  readonly aColor: Float32Array;
  readonly aSize: Float32Array;
  readonly aSeed: Float32Array;
  readonly aKind: Float32Array;
  readonly kindCounts: Readonly<Record<number, number>>;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function createDeterministicRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Pure deterministic generator for the 26,000-particle classic Christmas stardust tree
 * (7 flared emerald canopy tiers, 5 golden spiral ribbons, 84 colorful ornament clusters,
 * crowning 5-point star, tier-rim accent rings, trunk, and 3-arm spiral galaxy spread target).
 */
export function buildNebulaParticleAttributes(
  count = NEBULA_PARTICLE_COUNT,
): NebulaParticleAttributesData {
  const n = Math.max(2000, Math.round(count));
  const rng = createDeterministicRng(20261225);
  const rand = (lo: number, hi: number): number => lo + rng() * (hi - lo);

  const aTree = new Float32Array(n * 3);
  const aShapeA = new Float32Array(n * 3);
  const aColor = new Float32Array(n * 3);
  const aSize = new Float32Array(n);
  const aSeed = new Float32Array(n);
  const aKind = new Float32Array(n);
  const kindCounts: Record<number, number> = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };

  const envAt = (h: number): number => {
    const hh = clamp(h, 0, 0.9999) * TIERS;
    const ti = Math.floor(hh);
    const tl = hh - ti;
    return TREE_R * (0.99 - (ti / TIERS) * 0.8) * (0.85 + 0.19 * (1 - tl));
  };
  const yAt = (h: number): number => 0.35 + clamp(h, 0, 1) * TREE_H * 0.96;

  // Classic Christmas stardust palette matching reference hero.jpg
  const foA = new THREE.Color(0x0b3a2b);
  const foB = new THREE.Color(0x2fcb8d);
  const foC = new THREE.Color(0xe6fff2);
  const band = new THREE.Color(0xffcf78);
  const bandB = new THREE.Color(0xfff6dc);
  const trunkCol = new THREE.Color(0x7a5a34);
  const starCol = new THREE.Color(0xfff3cc);
  const rimAccent = new THREE.Color(0xffe6c0);
  const whiteCol = new THREE.Color(0xffffff);
  const ornPalette = [
    new THREE.Color(0xff4d6d),
    new THREE.Color(0xffd166),
    new THREE.Color(0x8ce8ff),
    new THREE.Color(0xff9ecb),
    new THREE.Color(0xc6ff9e),
  ];

  // 84 surface-hugging colorful ornament clusters
  const ornaments: Array<{ x: number; y: number; z: number; ci: number }> = [];
  for (let k = 0; k < 84; k++) {
    const h = rand(0.03, 0.95);
    const th = rand(0, Math.PI * 2);
    const rad = envAt(h) * rand(0.95, 1.03);
    ornaments.push({
      x: Math.cos(th) * rad,
      y: yAt(h) + rand(-0.07, 0.07),
      z: Math.sin(th) * rad,
      ci: k % ornPalette.length,
    });
  }

  const tmp = new THREE.Color();

  for (let i = 0; i < n; i++) {
    const p = i * 3;
    const roll = rng();
    const seed = rng();

    let kind = 0;
    let t = 0;
    let ci = 0;
    let size = 0.09;
    let x = 0;
    let y = 0;
    let z = 0;

    if (roll < 0.01) {
      // 1.0% warm trunk base
      kind = 4;
      const h = rng();
      const rad = 0.34 * (0.35 + h * 0.3);
      const th = rand(0, Math.PI * 2);
      x = Math.cos(th) * rad;
      y = -0.35 + h * 1.1;
      z = Math.sin(th) * rad;
      size = rand(0.068, 0.13);
    } else if (roll < 0.135) {
      // 12.5% five luminous golden spiral ribbons hugging the flared tiers
      kind = 1;
      const h = rand(0.008, 0.995);
      const arm = Math.floor(rng() * 5);
      const th = h * Math.PI * 2 * 5.2 + (arm * Math.PI * 2) / 5 + rand(-0.05, 0.05);
      const rad = envAt(h) * (1.01 + rand(-0.04, 0.035));
      x = Math.cos(th) * rad;
      y = yAt(h) + rand(-0.02, 0.02);
      z = Math.sin(th) * rad;
      size = rand(0.125, 0.245);
      t = 0.3 + h * 0.7;
    } else if (roll < 0.215) {
      // 8.0% 84 colorful glowing ornament clusters
      kind = 2;
      const c = ornaments[Math.floor(rng() * ornaments.length)]!;
      ci = c.ci;
      const u = rng();
      const v = rng();
      const th = u * Math.PI * 2;
      const ph = Math.acos(2 * v - 1);
      const rr = 0.105 * Math.pow(rng(), 0.45);
      x = c.x + Math.sin(ph) * Math.cos(th) * rr;
      y = c.y + Math.cos(ph) * rr;
      z = c.z + Math.sin(ph) * Math.sin(th) * rr;
      size = rand(0.135, 0.255);
      t = rng();
    } else if (roll < 0.239) {
      // 2.4% crowning 5-point Bethlehem star (crisp outline + gentle interior stardust)
      kind = 3;
      const ang = rng() * Math.PI * 2;
      const seg = (Math.PI * 2) / 5;
      const loc = ang % seg;
      const edge = (STAR_R * Math.cos(Math.PI / 5)) / Math.cos(loc - Math.PI / 5);
      const rr = rng() < 0.7 ? edge * (0.9 + rng() * 0.1) : edge * Math.pow(rng(), 0.85);
      // Orient star cleanly with top spike pointing straight up (+Y)
      const rotAng = ang + Math.PI / 10;
      x = Math.cos(rotAng) * rr;
      y = TREE_H + 0.42 + Math.sin(rotAng) * rr;
      z = rand(-0.095, 0.095);
      size = rand(0.065, 0.125);
      t = rng();
    } else if (roll < 0.261) {
      // 2.2% tier-rim golden edge highlight rings
      kind = 5;
      t = rng();
      const k = 1 + Math.floor(rng() * TIERS);
      const h = clamp(k / TIERS, 0, 0.992);
      const th = rand(0, Math.PI * 2);
      const rad = envAt(h) * (0.975 + rand(-0.02, 0.02));
      x = Math.cos(th) * rad;
      y = yAt(h) + rand(-0.04, 0.04);
      z = Math.sin(th) * rad;
      size = rand(0.075, 0.145);
    } else {
      // 73.9% 7-tier evergreen stardust canopy (dense outer boughs, airy core, subtle spiral grain)
      kind = 0;
      t = rng();
      const h = Math.pow(rng(), 0.82);
      const env = envAt(h);
      const u = Math.pow(rng(), 0.42);
      const rad = env * (0.4 + 0.6 * u);
      const th = h * Math.PI * 2 * 7.2 + rand(0, Math.PI * 2 * 0.8) + (1 - u) * 0.5;
      x = Math.cos(th) * rad;
      y = yAt(h) + rand(-0.06, 0.06);
      z = Math.sin(th) * rad;
      size = rand(0.052, 0.118);
    }

    aTree[p] = x;
    aTree[p + 1] = y;
    aTree[p + 2] = z;

    // Three-arm spiral galaxy spread formation centered at NEBULA_SINGULARITY_CENTER
    const arm = Math.floor(rng() * 3);
    const tt = Math.pow(rng(), 0.62);
    const sRad = 1.9 + tt * 8.6;
    const sAng = (arm * Math.PI * 2) / 3 + tt * 4.6 + rand(-0.5, 0.5);
    aShapeA[p] = Math.cos(sAng) * sRad;
    aShapeA[p + 1] = NEBULA_SINGULARITY_CENTER.y + rand(-1, 1) * (0.75 + (1 - tt) * 1.45);
    aShapeA[p + 2] = Math.sin(sAng) * sRad;

    // Color & linear intensity calibrated for AdditiveBlending + ACESFilmic + UnrealBloomPass (no whiteout blowout)
    let bright = 1;
    if (kind === 0) {
      tmp.copy(foA).lerp(foB, t);
      bright = 0.22 + 0.28 * t;
      if (seed > 0.93) {
        tmp.lerp(foC, 0.58);
        bright = 0.48;
      } else if (seed < 0.1) {
        bright = 0.11;
      }
    } else if (kind === 1) {
      tmp.copy(bandB).lerp(band, Math.pow(t, 0.7));
      bright = 0.46 + 0.26 * (1 - Math.abs(t - 0.55) * 2);
    } else if (kind === 2) {
      tmp.copy(ornPalette[ci] ?? ornPalette[0]!);
      bright = 0.56;
    } else if (kind === 3) {
      tmp.copy(starCol).lerp(whiteCol, 0.35);
      bright = 0.72;
    } else if (kind === 5) {
      tmp.copy(band).lerp(rimAccent, 0.35);
      bright = 0.38 + 0.12 * t;
    } else {
      tmp.copy(trunkCol);
      bright = 0.2;
    }

    aColor[p] = tmp.r * bright;
    aColor[p + 1] = tmp.g * bright;
    aColor[p + 2] = tmp.b * bright;

    aSize[i] = size;
    aSeed[i] = seed;
    aKind[i] = kind;
    kindCounts[kind] = (kindCounts[kind] ?? 0) + 1;
  }

  return {
    count: n,
    aTree,
    aShapeA,
    aColor,
    aSize,
    aSeed,
    aKind,
    kindCounts,
  };
}

function createRadialGlowTexture(
  size: number,
  stops: ReadonlyArray<readonly [number, string]>,
): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d');
  if (g) {
    const grd = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    for (const [offset, color] of stops) {
      grd.addColorStop(offset, color);
    }
    g.fillStyle = grd;
    g.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createStarFlareTexture(): THREE.CanvasTexture {
  const S = 256;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const g = c.getContext('2d');
  if (g) {
    const cx = S / 2;
    const grd = g.createRadialGradient(cx, cx, 0, cx, cx, cx);
    grd.addColorStop(0, 'rgba(255,255,255,1)');
    grd.addColorStop(0.12, 'rgba(255,246,220,0.9)');
    grd.addColorStop(0.32, 'rgba(255,214,150,0.3)');
    grd.addColorStop(0.6, 'rgba(255,190,120,0.08)');
    grd.addColorStop(1, 'rgba(255,180,110,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, S, S);
    g.globalCompositeOperation = 'lighter';
    g.translate(cx, cx);
    for (let i = 0; i < 4; i++) {
      g.rotate(Math.PI / 2);
      const lg = g.createLinearGradient(0, 0, cx, 0);
      lg.addColorStop(0, 'rgba(255,250,235,0.82)');
      lg.addColorStop(0.42, 'rgba(255,230,190,0.14)');
      lg.addColorStop(1, 'rgba(255,220,170,0)');
      g.fillStyle = lg;
      g.beginPath();
      g.moveTo(0, -S * 0.026);
      g.lineTo(cx, -S * 0.01);
      g.lineTo(cx, S * 0.01);
      g.lineTo(0, S * 0.026);
      g.closePath();
      g.fill();
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createStarShapeTexture(): THREE.CanvasTexture {
  const S = 256;
  const tmp = document.createElement('canvas');
  tmp.width = S;
  tmp.height = S;
  const t = tmp.getContext('2d');
  const cx = S / 2;
  if (t) {
    t.translate(cx, cx);
    const R1 = S * 0.42;
    const R2 = R1 * 0.44;
    t.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      const rr = i % 2 === 0 ? R1 : R2;
      const px = Math.cos(a) * rr;
      const py = Math.sin(a) * rr;
      if (i === 0) t.moveTo(px, py);
      else t.lineTo(px, py);
    }
    t.closePath();
    const grd = t.createLinearGradient(0, -R1, 0, R1);
    grd.addColorStop(0, 'rgba(255,255,255,0.95)');
    grd.addColorStop(0.45, 'rgba(255,238,200,0.85)');
    grd.addColorStop(1, 'rgba(255,200,120,0.68)');
    t.fillStyle = grd;
    t.fill();
  }

  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const g = c.getContext('2d');
  if (g) {
    const passes: ReadonlyArray<readonly [number, number]> = [
      [14, 0.5],
      [7, 0.62],
      [2, 0.52],
    ];
    for (const [blurPx, alpha] of passes) {
      g.globalAlpha = alpha;
      g.filter = `blur(${blurPx}px)`;
      g.drawImage(tmp, 0, 0);
    }
    g.filter = 'none';
    g.globalAlpha = 1;
    const rg = g.createRadialGradient(cx, cx, 0, cx, cx, S * 0.16);
    rg.addColorStop(0, 'rgba(255,255,252,0.95)');
    rg.addColorStop(0.4, 'rgba(255,240,205,0.5)');
    rg.addColorStop(1, 'rgba(255,220,160,0)');
    g.fillStyle = rg;
    g.fillRect(0, 0, S, S);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const NEBULA_VERTEX_SHADER = /* glsl */ `
  attribute vec3 aTree;
  attribute vec3 aShapeA;
  attribute vec3 aColor;
  attribute float aSize;
  attribute float aSeed;
  attribute float aKind;

  uniform float uTime;
  uniform float uPixelScale;
  uniform float uSizeK;
  uniform float uGather;        // 0..1 pre-bloom collapse stream strength
  uniform float uBloom;         // 0..1 supernova burst -> spiral settle into 26,000-particle tree
  uniform float uInNebula;      // 0 = gathering/singularity mode, 1 = nebula bloom/active mode
  uniform float uVisibility;    // 0..1 global fade envelope
  uniform float uSpread;        // 0..1 future gesture control: 0=tree, 1=3-arm galaxy
  uniform vec3 uSingularity;

  // Interactive pointer ripple
  uniform vec3 uPointer;
  uniform float uPointerOn;

  // Future camera hand-gesture force-field uniforms (pre-wired for zero-rewrite integration)
  uniform vec3 uHandPos;
  uniform float uHandOn;
  uniform float uHandMode;      // 1.0 = repel, 2.0 = attract
  uniform float uHandPow;
  uniform float uCurl;
  uniform float uPulseT;
  uniform vec3 uPulseOrg;

  varying vec3 vColor;
  varying float vAlpha;

  vec3 rotateYVec(vec3 v, float ang) {
    float c = cos(ang);
    float s = sin(ang);
    return vec3(v.x * c - v.z * s, v.y, v.x * s + v.z * c);
  }

  void main() {
    float vField = 0.0;
    vec3 p;
    float modeAlpha = 1.0;
    float sizeBoost = 1.0;

    if (uInNebula < 0.5) {
      // === ACT II-B: Gravitational accretion streams spiraling into central singularity ===
      // Select ~18% of stardust smoothly as gathering progresses so it frames the collapsing realistic tree without clutter
      float streamGate = smoothstep(0.0, 0.25, uGather) * step(aSeed, 0.14 + uGather * 0.28);
      if (streamGate < 0.5) {
        gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        gl_PointSize = 0.0;
        vAlpha = 0.0;
        vColor = vec3(0.0);
        return;
      }

      // Continuous inward spiral cycle toward the glowing core
      float cycle = fract(aSeed * 7.13 + uTime * (0.28 + uGather * 0.42));
      float pull = pow(cycle, 1.35);
      // At uGather == 1.0 (singularity_ready), tighten outer orbit into a compact hovering halo around the core
      float orbitScale = mix(1.0, 0.34, smoothstep(0.72, 1.0, uGather));
      vec3 rel = (aShapeA - uSingularity) * orbitScale;
      float swirlAng = (1.0 - pull) * 2.2 + uTime * (0.55 + uGather * 1.15) + aSeed * 6.2831;
      vec3 swirled = rotateYVec(rel * (1.0 - pull * 0.94), swirlAng);
      p = uSingularity + swirled;

      // Golden-champagne to cosmic-cyan plasma tint as particles approach singularity core
      vec3 hotGold = vec3(1.0, 0.84, 0.48);
      vec3 starCyan = vec3(0.55, 0.86, 1.0);
      vec3 streamCol = mix(starCyan, hotGold, smoothstep(0.15, 0.85, pull + aSeed * 0.25));
      vColor = mix(aColor * 1.15, streamCol * 0.58, 0.65);

      float edgeFade = sin(cycle * 3.14159);
      modeAlpha = edgeFade * smoothstep(0.02, 0.35, uGather) * (0.65 + 0.45 * uGather);
      sizeBoost = mix(1.05, 0.65, pull);
    } else {
      // === ACT III: Supernova explosion -> 3-arm galaxy -> spiral settle into 26,000-particle Christmas tree ===
      vec3 targetPos = mix(aTree, aShapeA, uSpread);

      // Per-particle staggered timing so base settles slightly ahead of crown & star crowns last
      float heightNorm = clamp((aTree.y + 0.35) / 7.8, 0.0, 1.0);
      float localDelay = aSeed * 0.14 + heightNorm * 0.08;
      float b = clamp((uBloom - localDelay * 0.55) / max(0.25, 1.0 - localDelay * 0.55), 0.0, 1.0);

      // Phase 1 (0 -> 0.34): Explosive radial & spiral burst out of singularity into expansive nebula
      float burstT = smoothstep(0.0, 0.36, b);
      float burstEase = 1.0 - pow(1.0 - burstT, 2.8);
      vec3 burstCloud = mix(uSingularity, aShapeA * vec3(0.82, 0.92, 0.82) + vec3(0.0, 0.25, 0.0), burstEase);

      // Phase 2 (0.24 -> 1.0): Graceful spiraling convergence from nebula into 7-tier Christmas tree
      float settleRaw = smoothstep(0.24, 1.0, b);
      float settleEase = settleRaw * settleRaw * (3.0 - 2.0 * settleRaw);
      vec3 basePos = mix(burstCloud, targetPos, settleEase);

      // Sweeping vortex twist during mid-bloom flight that decays smoothly to 0 as tree settles
      float midArc = sin(b * 3.14159);
      float twist = midArc * (1.0 - settleEase * 0.65) * (1.65 + aSeed * 0.9);
      vec3 relCenter = basePos - uSingularity;
      p = uSingularity + rotateYVec(relCenter, twist);

      // Gentle ambient breathing motion once settled
      float settleWeight = smoothstep(0.65, 1.0, uBloom);
      float amp = (0.012 + 0.08 * uSpread) * settleWeight;
      p.x += sin(uTime * 0.52 + aSeed * 41.0) * amp;
      p.y += cos(uTime * 0.44 + aSeed * 23.0) * amp * 1.15;
      p.z += sin(uTime * 0.58 + aSeed * 13.0) * amp;

      // Interactive mouse / touch ripple (push particles lightly outward and brighten)
      float pd = distance(p, uPointer);
      float pull = uPointerOn * (1.0 - smoothstep(0.0, 2.4, pd)) * settleWeight;
      p += normalize(p - uPointer + vec3(0.0001)) * pull * 0.68;

      // Future camera hand-gesture force field (repel / attract / vortex curl / shockwave pulse)
      if (uHandOn > 0.001) {
        float hd = distance(p, uHandPos);
        float reach = 4.6 + aSeed * 1.2;
        float fall = 1.0 - smoothstep(0.0, reach, hd);
        float dirSign = uHandMode > 1.5 ? -1.0 : 1.0;
        float shellK = dirSign < 0.0 ? smoothstep(0.28, 1.5, hd) : 1.0;
        p += normalize(p - uHandPos + vec3(0.0001)) * fall * shellK * uHandOn * uHandPow * dirSign * 2.0;
        vField = fall * uHandOn * uHandPow;

        float ang = fall * uCurl * uHandOn * (0.55 + aSeed * 0.9) * uHandPow;
        float cs = cos(ang);
        float sn = sin(ang);
        vec3 hRel = p - vec3(uHandPos.x, p.y, uHandPos.z);
        vec3 hRot = vec3(hRel.x * cs - hRel.z * sn, 0.0, hRel.x * sn + hRel.z * cs);
        p += (hRot - hRel) * 0.42;
      }

      float pulseAge = uTime - uPulseT;
      if (pulseAge > 0.0 && pulseAge < 2.2) {
        float pr = pulseAge * 5.2;
        float band = 1.0 - smoothstep(0.0, 1.2, abs(distance(p, uPulseOrg) - pr));
        p += normalize(p - uPulseOrg + vec3(0.0001)) * band * (1.0 - pulseAge / 2.2) * 2.1;
        vField = max(vField, band * (1.0 - pulseAge / 2.2));
      }

      // Flash golden-white right at supernova birth, then reveal true classic emerald/gold/ornament colors
      float birthFlash = (1.0 - smoothstep(0.0, 0.42, b));
      vec3 flashTint = vec3(1.0, 0.88, 0.62) * 0.72;
      vColor = mix(aColor, flashTint, birthFlash * 0.75);
      float interactionGlow = clamp(vField + pull * 0.85, 0.0, 1.0);
      vColor = mix(vColor, vColor * 1.28 + vec3(0.12, 0.09, 0.03), interactionGlow);

      modeAlpha = smoothstep(0.0, 0.08, uBloom) * (1.0 + 0.65 * interactionGlow);
      sizeBoost = (1.0 + birthFlash * 0.45) * (1.0 - 0.35 * uSpread);
    }

    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;

    float dist = max(0.8, -mv.z);
    float tw = 0.66 + 0.34 * sin(uTime * (1.35 + aSeed * 3.2) + aSeed * 60.0);
    float sz = aSize * sizeBoost * uPixelScale / dist * uSizeK;
    gl_PointSize = clamp(sz, 1.1, 11.5);

    // Kind-aware sparkle emphasis so ornaments & star shimmer delicately
    float kindTwinkle = aKind > 1.5 && aKind < 3.5 ? (0.76 + 0.44 * tw) : (0.68 + 0.38 * tw);
    vAlpha = (0.48 + 0.52 * min(1.0, sz / 2.8)) * kindTwinkle * modeAlpha * uVisibility;
  }
`;

const NEBULA_FRAGMENT_SHADER = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    if (vAlpha <= 0.003) discard;
    vec2 q = gl_PointCoord - 0.5;
    float d = length(q);
    if (d > 0.5) discard;

    float core = smoothstep(0.5, 0.04, d);
    float halo = pow(max(0.0, 1.0 - d * 2.0), 2.35);
    vec3 col = vColor * (0.34 + 1.08 * core) * (0.52 + 0.52 * halo);
    float a = (halo * 0.46 + core * 0.76) * vAlpha;
    gl_FragColor = vec4(max(col, 0.0), clamp(a, 0.0, 1.0));
  }
`;

export class NebulaChristmasTree3D {
  public readonly group = new THREE.Group();
  public readonly particleCount: number;

  private readonly points: THREE.Points;
  private readonly geometry: THREE.BufferGeometry;
  private readonly material: THREE.ShaderMaterial;

  // Crowning star & ambient emerald heart sprites (visible once nebula tree blooms)
  private readonly treeHaloSprite: THREE.Sprite;
  private readonly treeStarSprite: THREE.Sprite;
  private readonly treeCoreSprite: THREE.Sprite;

  // Singularity core orb & swirling accretion halo (visible during gathering & singularity_ready)
  private readonly singularityGroup = new THREE.Group();
  private readonly singularityCoreSprite: THREE.Sprite;
  private readonly singularityFlareSprite: THREE.Sprite;
  private readonly singularityRingMesh: THREE.Mesh;
  private readonly singularityRingMat: THREE.MeshBasicMaterial;
  private readonly singularityRingOuterMesh: THREE.Mesh;
  private readonly singularityRingOuterMat: THREE.MeshBasicMaterial;

  private readonly glowTex: THREE.CanvasTexture;
  private readonly flareTex: THREE.CanvasTexture;
  private readonly starShapeTex: THREE.CanvasTexture;

  private readonly uniforms: {
    uTime: { value: number };
    uPixelScale: { value: number };
    uSizeK: { value: number };
    uGather: { value: number };
    uBloom: { value: number };
    uInNebula: { value: number };
    uVisibility: { value: number };
    uSpread: { value: number };
    uSingularity: { value: THREE.Vector3 };
    uPointer: { value: THREE.Vector3 };
    uPointerOn: { value: number };
    uHandPos: { value: THREE.Vector3 };
    uHandOn: { value: number };
    uHandMode: { value: number };
    uHandPow: { value: number };
    uCurl: { value: number };
    uPulseT: { value: number };
    uPulseOrg: { value: THREE.Vector3 };
  };

  private readonly targetPointer = new THREE.Vector3(0, 3.05, 0);
  private targetPointerOn = 0;
  private targetSpread = 0;
  private currentTime = 0;

  constructor(isMobile = false, count = NEBULA_PARTICLE_COUNT) {
    this.group.name = 'nebulaChristmasTreeGroup';
    this.group.visible = false;

    const data = buildNebulaParticleAttributes(count);
    this.particleCount = data.count;

    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute('position', new THREE.BufferAttribute(data.aTree.slice(), 3));
    this.geometry.setAttribute('aTree', new THREE.BufferAttribute(data.aTree, 3));
    this.geometry.setAttribute('aShapeA', new THREE.BufferAttribute(data.aShapeA, 3));
    this.geometry.setAttribute('aColor', new THREE.BufferAttribute(data.aColor, 3));
    this.geometry.setAttribute('aSize', new THREE.BufferAttribute(data.aSize, 1));
    this.geometry.setAttribute('aSeed', new THREE.BufferAttribute(data.aSeed, 1));
    this.geometry.setAttribute('aKind', new THREE.BufferAttribute(data.aKind, 1));

    this.uniforms = {
      uTime: { value: 0 },
      uPixelScale: { value: 1100 },
      uSizeK: { value: isMobile ? 0.92 : 1.0 },
      uGather: { value: 0 },
      uBloom: { value: 0 },
      uInNebula: { value: 0 },
      uVisibility: { value: 0 },
      uSpread: { value: 0 },
      uSingularity: { value: NEBULA_SINGULARITY_CENTER.clone() },
      uPointer: { value: new THREE.Vector3(0, 3.05, 0) },
      uPointerOn: { value: 0 },
      uHandPos: { value: new THREE.Vector3(0, 3.05, 0) },
      uHandOn: { value: 0 },
      uHandMode: { value: 1 },
      uHandPow: { value: 1 },
      uCurl: { value: 0 },
      uPulseT: { value: -999 },
      uPulseOrg: { value: NEBULA_SINGULARITY_CENTER.clone() },
    };

    this.material = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: NEBULA_VERTEX_SHADER,
      fragmentShader: NEBULA_FRAGMENT_SHADER,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: true,
    });

    this.points = new THREE.Points(this.geometry, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 2;
    this.group.add(this.points);

    // Procedural additive textures
    this.glowTex = createRadialGlowTexture(128, [
      [0, 'rgba(255,255,255,1)'],
      [0.32, 'rgba(255,240,210,0.52)'],
      [1, 'rgba(255,220,180,0)'],
    ]);
    this.flareTex = createStarFlareTexture();
    this.starShapeTex = createStarShapeTexture();

    // 1. Crowning star flare & soft 5-point glow sprite
    this.treeHaloSprite = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.flareTex,
        color: new THREE.Color(0xfff3cc),
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: false,
        opacity: 0,
      }),
    );
    this.treeHaloSprite.position.set(0, TREE_H + 0.42, 0);
    this.treeHaloSprite.scale.set(2.1, 2.1, 1);
    this.treeHaloSprite.renderOrder = 5;
    this.group.add(this.treeHaloSprite);

    this.treeStarSprite = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.starShapeTex,
        color: new THREE.Color(0xfff3cc),
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: false,
        opacity: 0,
      }),
    );
    this.treeStarSprite.position.set(0, TREE_H + 0.42, 0.08);
    this.treeStarSprite.scale.set(1.75, 1.75, 1);
    this.treeStarSprite.renderOrder = 6;
    this.group.add(this.treeStarSprite);

    // 2. Subtle emerald volumetric heart glow behind the 7-tier particle canopy
    this.treeCoreSprite = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.glowTex,
        color: new THREE.Color(0x28996c),
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: false,
        opacity: 0,
      }),
    );
    this.treeCoreSprite.position.set(0, 3.15, 0);
    this.treeCoreSprite.scale.set(6.2, 8.2, 1);
    this.treeCoreSprite.renderOrder = 0;
    this.group.add(this.treeCoreSprite);

    // 3. Central glowing singularity core & dual tilted gravitational energy rings
    this.singularityGroup.position.copy(NEBULA_SINGULARITY_CENTER);
    this.singularityGroup.visible = false;

    this.singularityCoreSprite = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.glowTex,
        color: new THREE.Color(0xffdf96),
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: false,
        opacity: 0,
      }),
    );
    this.singularityCoreSprite.scale.set(2.4, 2.4, 1);
    this.singularityCoreSprite.renderOrder = 7;
    this.singularityGroup.add(this.singularityCoreSprite);

    this.singularityFlareSprite = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.flareTex,
        color: new THREE.Color(0xfff5d8),
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: false,
        opacity: 0,
      }),
    );
    this.singularityFlareSprite.scale.set(3.2, 3.2, 1);
    this.singularityFlareSprite.renderOrder = 8;
    this.singularityGroup.add(this.singularityFlareSprite);

    const ringGeoA = new THREE.TorusGeometry(0.68, 0.015, 10, 72);
    this.singularityRingMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0xffd77e),
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.singularityRingMesh = new THREE.Mesh(ringGeoA, this.singularityRingMat);
    this.singularityRingMesh.rotation.set(1.12, 0.25, 0);
    this.singularityGroup.add(this.singularityRingMesh);

    const ringGeoB = new THREE.TorusGeometry(1.04, 0.012, 10, 72);
    this.singularityRingOuterMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0x88dcff),
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.singularityRingOuterMesh = new THREE.Mesh(ringGeoB, this.singularityRingOuterMat);
    this.singularityRingOuterMesh.rotation.set(-0.92, 0.4, 0.35);
    this.singularityGroup.add(this.singularityRingOuterMesh);

    this.group.add(this.singularityGroup);
  }

  public setPointerWorld(pos: THREE.Vector3 | null, active: boolean): void {
    if (pos && active) {
      // Transform world hit into rotating Points local space so ripple tracks exact particles under cursor
      const rotY = -this.points.rotation.y;
      const c = Math.cos(rotY);
      const s = Math.sin(rotY);
      this.targetPointer.set(pos.x * c + pos.z * s, pos.y, -pos.x * s + pos.z * c);
      this.targetPointerOn = 1;
    } else {
      this.targetPointerOn = 0;
    }
  }

  /**
   * Future camera hand-gesture adapter hook: updates GPU force-field uniforms directly with zero
   * CPU particle loop overhead.
   */
  public setGestureField(input: NebulaGestureFieldInput): void {
    if (typeof input.spread === 'number' && Number.isFinite(input.spread)) {
      this.targetSpread = clamp(input.spread, 0, 1);
    }
    if (input.handPos) {
      this.uniforms.uHandPos.value.set(input.handPos.x, input.handPos.y, input.handPos.z);
    }
    if (typeof input.handActive === 'number' && Number.isFinite(input.handActive)) {
      this.uniforms.uHandOn.value = clamp(input.handActive, 0, 1);
    }
    if (input.handMode === 1 || input.handMode === 2) {
      this.uniforms.uHandMode.value = input.handMode;
    }
    if (typeof input.handPower === 'number' && Number.isFinite(input.handPower)) {
      this.uniforms.uHandPow.value = clamp(input.handPower, 0, 2);
    }
    if (typeof input.curl === 'number' && Number.isFinite(input.curl)) {
      this.uniforms.uCurl.value = clamp(input.curl, -3, 3);
    }
    if (input.triggerPulseAt) {
      this.uniforms.uPulseOrg.value.set(
        input.triggerPulseAt.x,
        input.triggerPulseAt.y,
        input.triggerPulseAt.z,
      );
      this.uniforms.uPulseT.value = this.currentTime;
    }
  }

  public triggerShockwaveAtSingularity(): void {
    this.uniforms.uPulseOrg.value.copy(NEBULA_SINGULARITY_CENTER);
    this.uniforms.uPulseT.value = this.currentTime;
  }

  public update(params: {
    readonly dt: number;
    readonly elapsedTime: number;
    readonly viewportHeight: number;
    readonly pixelRatio: number;
    readonly gatherProgress: number; // 0..1 smoothed collapse progress
    readonly bloomProgress: number; // 0..1 bloom animation progress
    readonly inNebula: boolean; // true during nebula_blooming / nebula_active
    readonly nebulaFade: number; // 0..1 smooth visibility envelope when entering/exiting nebula
  }): void {
    const {
      dt,
      elapsedTime,
      viewportHeight,
      pixelRatio,
      gatherProgress,
      bloomProgress,
      inNebula,
      nebulaFade,
    } = params;
    this.currentTime = elapsedTime;

    const visibleAny = gatherProgress > 0.004 || nebulaFade > 0.004;
    this.group.visible = visibleAny;
    if (!visibleAny) {
      this.singularityGroup.visible = false;
      return;
    }

    const damp = Math.min(1, Math.max(0.01, dt) * 10);
    this.uniforms.uTime.value = elapsedTime;
    // Scale point sizes cleanly across desktop & mobile DPR without blowing up into giant blobs
    this.uniforms.uPixelScale.value = Math.max(320, viewportHeight) * Math.min(pixelRatio, 2) * 0.56;
    this.uniforms.uGather.value = clamp(gatherProgress, 0, 1);
    this.uniforms.uBloom.value = clamp(bloomProgress, 0, 1);
    this.uniforms.uInNebula.value = inNebula ? 1 : 0;
    this.uniforms.uVisibility.value = inNebula ? clamp(nebulaFade, 0, 1) : 1;

    this.uniforms.uSpread.value += (this.targetSpread - this.uniforms.uSpread.value) * damp;
    this.uniforms.uPointer.value.lerp(this.targetPointer, Math.min(1, Math.max(0.01, dt) * 12));
    this.uniforms.uPointerOn.value +=
      (this.targetPointerOn - this.uniforms.uPointerOn.value) * Math.min(1, Math.max(0.01, dt) * 8);

    // Gentle stately rotation of the settled 26,000-particle tree
    if (inNebula) {
      const spinFactor = THREE.MathUtils.smoothstep(bloomProgress, 0.45, 1.0);
      this.points.rotation.y += dt * 0.14 * spinFactor;
    } else {
      this.points.rotation.y = 0;
    }

    // 1. Central singularity core orb & tilted accretion rings (builds during gathering, flashes out on bloom)
    const coreBuild = inNebula
      ? Math.max(0, 1 - THREE.MathUtils.smoothstep(bloomProgress, 0.02, 0.34))
      : THREE.MathUtils.smoothstep(gatherProgress, 0.06, 1.0);
    const showSingularity = coreBuild > 0.005;
    this.singularityGroup.visible = showSingularity;
    if (showSingularity) {
      const pulse = 1 + 0.12 * Math.sin(elapsedTime * 3.4) + 0.05 * Math.sin(elapsedTime * 7.1);
      const supernovaFlash = inNebula ? 1 + Math.sin(Math.min(1, bloomProgress / 0.25) * Math.PI) * 1.65 : 1;
      const coreScale = (0.45 + coreBuild * 1.15) * pulse * supernovaFlash;
      this.singularityCoreSprite.scale.set(2.1 * coreScale, 2.1 * coreScale, 1);
      this.singularityCoreSprite.material.opacity = Math.min(0.95, coreBuild * 0.88);

      this.singularityFlareSprite.scale.set(2.9 * coreScale, 2.9 * coreScale, 1);
      this.singularityFlareSprite.material.opacity = Math.min(0.95, coreBuild * 0.85);
      this.singularityFlareSprite.material.rotation = elapsedTime * 0.28;

      const ringScale = 0.38 + coreBuild * 0.82 * (inNebula ? 1 + bloomProgress * 2.4 : 1);
      this.singularityRingMesh.scale.setScalar(ringScale);
      this.singularityRingMesh.rotation.z = elapsedTime * (0.9 + coreBuild * 1.2);
      this.singularityRingMesh.rotation.y = 0.25 + Math.sin(elapsedTime * 0.7) * 0.25;
      this.singularityRingMat.opacity = coreBuild * 0.62 * (inNebula ? Math.max(0, 1 - bloomProgress * 3.2) : 1);

      this.singularityRingOuterMesh.scale.setScalar(ringScale * 1.06);
      this.singularityRingOuterMesh.rotation.z = -elapsedTime * (0.65 + coreBuild * 0.9);
      this.singularityRingOuterMesh.rotation.x = -0.92 + Math.cos(elapsedTime * 0.6) * 0.2;
      this.singularityRingOuterMat.opacity =
        coreBuild * 0.44 * (inNebula ? Math.max(0, 1 - bloomProgress * 3.2) : 1);
    }

    // 2. Particle tree crowning star & ambient emerald core sprites (fade in cleanly as tree settles)
    const starEnv = inNebula
      ? THREE.MathUtils.smoothstep(bloomProgress, 0.58, 0.98) * nebulaFade * (1 - this.uniforms.uSpread.value * 0.85)
      : 0;
    const starTwinkle = 0.88 + 0.12 * Math.sin(elapsedTime * 2.7);

    this.treeHaloSprite.visible = starEnv > 0.005;
    this.treeStarSprite.visible = starEnv > 0.005;
    this.treeCoreSprite.visible = starEnv > 0.005;
    if (starEnv > 0.005) {
      this.treeHaloSprite.material.opacity = 0.52 * starEnv * starTwinkle;
      this.treeHaloSprite.scale.setScalar(1.95 * (0.85 + 0.15 * starTwinkle));

      this.treeStarSprite.material.opacity = 0.46 * starEnv * starTwinkle;
      this.treeStarSprite.scale.setScalar(1.62 * (0.9 + 0.1 * starTwinkle));

      this.treeCoreSprite.material.opacity = 0.14 * starEnv;
    }
  }

  public dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
    this.glowTex.dispose();
    this.flareTex.dispose();
    this.starShapeTex.dispose();
    this.treeHaloSprite.material.dispose();
    this.treeStarSprite.material.dispose();
    this.treeCoreSprite.material.dispose();
    this.singularityCoreSprite.material.dispose();
    this.singularityFlareSprite.material.dispose();
    this.singularityRingMesh.geometry.dispose();
    this.singularityRingMat.dispose();
    this.singularityRingOuterMesh.geometry.dispose();
    this.singularityRingOuterMat.dispose();
  }
}
