import * as THREE from 'three';

export const NEBULA_PARTICLE_COUNT = 26000;
export const NEBULA_SINGULARITY_CENTER = new THREE.Vector3(0, 3.05, 0);

const TREE_H = 6.95;
const TREE_R = 2.68;
const STAR_R = 0.48;
const TIERS = 7;

export type NebulaShapeId = 'core' | 'tree' | 'merry' | 'heart' | 'flake' | 'wreath';

export const NEBULA_SHAPE_INDEX: Readonly<Record<NebulaShapeId, number>> = {
  core: 0,
  tree: 1,
  merry: 2,
  heart: 3,
  flake: 4,
  wreath: 5,
};

export interface NebulaGestureFieldInput {
  readonly shape?: NebulaShapeId;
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
  readonly aCore: Float32Array;
  readonly aTree: Float32Array;
  readonly aMerry: Float32Array;
  readonly aHeart: Float32Array;
  readonly aFlake: Float32Array;
  readonly aWreath: Float32Array;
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
 * Samples crisp serif typography pixels for "MERRY" / "CHRISTMAS" via offscreen Canvas 2D
 * (matching reference GitHub engine.ts textSamples), with a deterministic stroke-glyph fallback
 * for headless Node unit tests where Canvas 2D is unavailable.
 */
function sampleMerryTextPoints(): Float32Array {
  if (typeof document !== 'undefined') {
    const cv = document.createElement('canvas');
    cv.width = 960;
    cv.height = 300;
    const g = cv.getContext('2d');
    if (g) {
      g.fillStyle = '#ffffff';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.font = '700 144px Georgia, "Times New Roman", serif';
      g.fillText('MERRY', 480, 96);
      g.font = '700 100px Georgia, "Times New Roman", serif';
      g.fillText('CHRISTMAS', 480, 218);
      const data = g.getImageData(0, 0, cv.width, cv.height).data;
      const pts: number[] = [];
      for (let y = 0; y < cv.height; y += 2) {
        for (let x = 0; x < cv.width; x += 2) {
          if ((data[(y * cv.width + x) * 4 + 3] ?? 0) > 110) {
            pts.push((x - 480) / 480, (150 - y) / 150);
          }
        }
      }
      if (pts.length >= 200) {
        return new Float32Array(pts);
      }
    }
  }

  // Deterministic vector-stroke fallback for Node/Vitest environments ("M E R R Y")
  const segs: Array<readonly [number, number, number, number]> = [
    // M
    [-0.92, -0.4, -0.92, 0.45], [-0.92, 0.45, -0.76, 0.0], [-0.76, 0.0, -0.60, 0.45], [-0.60, 0.45, -0.60, -0.4],
    // E
    [-0.45, -0.4, -0.45, 0.45], [-0.45, 0.45, -0.20, 0.45], [-0.45, 0.03, -0.24, 0.03], [-0.45, -0.4, -0.20, -0.4],
    // R
    [-0.08, -0.4, -0.08, 0.45], [-0.08, 0.45, 0.14, 0.45], [0.14, 0.45, 0.14, 0.05], [0.14, 0.05, -0.08, 0.05], [0.02, 0.05, 0.17, -0.4],
    // R
    [0.28, -0.4, 0.28, 0.45], [0.28, 0.45, 0.50, 0.45], [0.50, 0.45, 0.50, 0.05], [0.50, 0.05, 0.28, 0.05], [0.38, 0.05, 0.53, -0.4],
    // Y
    [0.64, 0.45, 0.78, 0.04], [0.92, 0.45, 0.78, 0.04], [0.78, 0.04, 0.78, -0.4],
  ];
  const fallback: number[] = [];
  for (const [x1, y1, x2, y2] of segs) {
    for (let s = 0; s <= 24; s++) {
      const u = s / 24;
      fallback.push(x1 + (x2 - x1) * u, y1 + (y2 - y1) * u);
    }
  }
  return new Float32Array(fallback);
}

/**
 * Pure deterministic generator for the 26,000-particle 6-shape Christmas nebula sculpture:
 * core (celestial star-core), tree (7-tier stardust tree), merry ("MERRY CHRISTMAS" typography),
 * heart (3D rose-gold heart), flake (6-arm crystal snowflake), and wreath (braided Christmas wreath + red bow).
 */
export function buildNebulaParticleAttributes(
  count = NEBULA_PARTICLE_COUNT,
): NebulaParticleAttributesData {
  const n = Math.max(2000, Math.round(count));
  const rng = createDeterministicRng(20261225);
  const rand = (lo: number, hi: number): number => lo + rng() * (hi - lo);

  const aCore = new Float32Array(n * 3);
  const aTree = new Float32Array(n * 3);
  const aMerry = new Float32Array(n * 3);
  const aHeart = new Float32Array(n * 3);
  const aFlake = new Float32Array(n * 3);
  const aWreath = new Float32Array(n * 3);
  const aColor = new Float32Array(n * 3);
  const aSize = new Float32Array(n);
  const aSeed = new Float32Array(n);
  const aKind = new Float32Array(n);
  const kindCounts: Record<number, number> = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  const merryPts = sampleMerryTextPoints();
  const merryPtCount = Math.max(1, Math.floor(merryPts.length / 2));

  // Build dendritic 6-arm crystal snowflake segments (in XY plane centered at origin)
  const flakeSegments: Array<readonly [number, number, number, number, number]> = [];
  const pushFlakeSeg = (x1: number, y1: number, x2: number, y2: number, w: number): void => {
    flakeSegments.push([x1, y1, x2, y2, w]);
  };
  for (let arm = 0; arm < 6; arm++) {
    const a = (arm * Math.PI) / 3 + Math.PI / 6;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    // Primary arm spine (radius 3.35)
    pushFlakeSeg(0, 0, ca * 3.35, sa * 3.35, 0.12);
    // Inner hexagonal lace ring
    const aNext = ((arm + 1) * Math.PI) / 3 + Math.PI / 6;
    pushFlakeSeg(ca * 0.92, sa * 0.92, Math.cos(aNext) * 0.92, Math.sin(aNext) * 0.92, 0.08);
    // 3 pairs of angled dendritic side branches per arm
    const branchSpecs: ReadonlyArray<readonly [number, number]> = [
      [1.25, 0.95],
      [2.05, 0.78],
      [2.72, 0.52],
    ];
    for (const [distAlong, branchLen] of branchSpecs) {
      const bx = ca * distAlong;
      const by = sa * distAlong;
      for (const side of [-1, 1] as const) {
        const ba = a + side * (Math.PI / 3);
        pushFlakeSeg(bx, by, bx + Math.cos(ba) * branchLen, by + Math.sin(ba) * branchLen, 0.08);
      }
    }
  }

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
      // 2.4% crowning 5-point Bethlehem star formed purely by crisp stardust particles (no solid 2D polygon sprite!)
      kind = 3;
      const outerR = STAR_R * 1.12;
      const innerR = outerR * 0.4;
      const edgeIdx = Math.floor(rng() * 10);
      const a0 = Math.PI / 2 + (edgeIdx * Math.PI) / 5;
      const a1 = Math.PI / 2 + ((edgeIdx + 1) * Math.PI) / 5;
      const r0 = edgeIdx % 2 === 0 ? outerR : innerR;
      const r1 = edgeIdx % 2 === 0 ? innerR : outerR;
      const u = rng();
      const ex = Math.cos(a0) * r0 * (1 - u) + Math.cos(a1) * r1 * u;
      const ey = Math.sin(a0) * r0 * (1 - u) + Math.sin(a1) * r1 * u;
      // 76% crisp star contour + 24% sparkling inner starlight fill
      const fillK = rng() < 0.76 ? rand(0.94, 1.03) : Math.pow(rng(), 0.7) * 0.88;
      x = ex * fillK + rand(-0.014, 0.014);
      y = TREE_H + 0.46 + ey * fillK + rand(-0.014, 0.014);
      z = rand(-0.075, 0.075) * (0.4 + 0.6 * (1 - fillK));
      size = rand(0.068, 0.132);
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

    // Sculpted 3D Celestial Star-Core (星核) formation centered at NEBULA_SINGULARITY_CENTER:
    // Crisp luminous golden star-core sphere + two razor-sharp tilted Saturn/astrolabe stardust rings + sparse cosmic dust
    const coreRoll = rng();
    let cx = 0;
    let cy = 0;
    let cz = 0;
    if (coreRoll < 0.40) {
      // 40% sculpted luminous star-core sphere (crisp glowing shell + warm core depth)
      const u = rng();
      const v = rng();
      const th = u * Math.PI * 2;
      const cosPh = 2 * v - 1;
      const sinPh = Math.sqrt(Math.max(0, 1 - cosPh * cosPh));
      const shellBias = rng() < 0.82 ? rand(0.84, 1.02) : rand(0.42, 0.84);
      const rCore = 0.88 * shellBias;
      cx = rCore * sinPh * Math.cos(th);
      cy = rCore * cosPh;
      cz = rCore * sinPh * Math.sin(th);
    } else if (coreRoll < 0.78) {
      // 38% razor-sharp tilted primary Saturn stardust ring with crisp Cassini division
      const isOuterBand = rng() < 0.54;
      const ringR = isOuterBand ? rand(2.14, 2.72) : rand(1.36, 1.88);
      const ringAng = rng() * Math.PI * 2;
      const rx = Math.cos(ringAng) * ringR;
      const ry = (rng() - 0.5) * 0.055;
      const rz = Math.sin(ringAng) * ringR;
      // Tilt around X by 0.46 rad and Z by -0.26 rad for iconic astronomical perspective
      const cX = Math.cos(0.46);
      const sX = Math.sin(0.46);
      const y1 = ry * cX - rz * sX;
      const z1 = ry * sX + rz * cX;
      const cZ = Math.cos(-0.26);
      const sZ = Math.sin(-0.26);
      cx = rx * cZ - y1 * sZ;
      cy = rx * sZ + y1 * cZ;
      cz = z1;
    } else if (coreRoll < 0.94) {
      // 16% crisp slender secondary orthogonal astrolabe stardust ring
      const ringR = rand(1.66, 1.92);
      const ringAng = rng() * Math.PI * 2;
      const rx = Math.cos(ringAng) * ringR;
      const ry = (rng() - 0.5) * 0.045;
      const rz = Math.sin(ringAng) * ringR;
      const cX = Math.cos(-0.88);
      const sX = Math.sin(-0.88);
      const y1 = ry * cX - rz * sX;
      const z1 = ry * sX + rz * cX;
      const cZ = Math.cos(0.56);
      const sZ = Math.sin(0.56);
      cx = rx * cZ - y1 * sZ;
      cy = rx * sZ + y1 * cZ;
      cz = z1;
    } else {
      // 6% delicate sparse outer starlight corona dust
      const u = rng();
      const v = rng();
      const th = u * Math.PI * 2;
      const cosPh = 2 * v - 1;
      const sinPh = Math.sqrt(Math.max(0, 1 - cosPh * cosPh));
      const rHalo = rand(1.35, 3.15);
      cx = rHalo * sinPh * Math.cos(th);
      cy = rHalo * cosPh * 0.78;
      cz = rHalo * sinPh * Math.sin(th);
    }
    aCore[p] = cx;
    aCore[p + 1] = NEBULA_SINGULARITY_CENTER.y + cy;
    aCore[p + 2] = cz;

    // 3D "MERRY CHRISTMAS" luminous serif typography (sized to frame cleanly on both portrait mobile & desktop)
    const mpIdx = Math.floor(rng() * merryPtCount) * 2;
    const mNx = merryPts[mpIdx] ?? 0;
    const mNy = merryPts[mpIdx + 1] ?? 0;
    aMerry[p] = mNx * 2.55 + rand(-0.028, 0.028);
    aMerry[p + 1] = 3.25 + mNy * 1.18 + rand(-0.024, 0.024);
    aMerry[p + 2] = rand(-0.18, 0.18);

    // 3D braided Christmas Wreath (花环) with crimson ribbon bow & tails at crown (adapted from ref engine.ts)
    const wreathPick = rng();
    if (wreathPick < 0.17) {
      const side = rng() < 0.5 ? -1 : 1;
      if (rng() < 0.64) {
        // Left / right ribbon bow loops at top of wreath
        const th = rng() * Math.PI * 2;
        aWreath[p] = side * (0.28 + Math.cos(th) * 0.26) + rand(-0.03, 0.03);
        aWreath[p + 1] = 5.26 + Math.sin(th) * 0.2 + rand(-0.03, 0.03);
        aWreath[p + 2] = Math.sin(th) * 0.14;
      } else {
        // Twin flowing bow ribbon tails
        const u = rng();
        aWreath[p] = side * (0.1 + u * 0.46) - side * Math.sin(u * 3.1) * 0.07;
        aWreath[p + 1] = 5.15 - u * 0.68;
        aWreath[p + 2] = rand(-0.14, 0.14);
      }
    } else {
      // Twin-strand braided evergreen wreath ring
      const ang = rng() * Math.PI * 2;
      const strand = rng();
      const weave = Math.sin(ang * 7 + strand * Math.PI) * 0.1;
      const thickness = rand(-0.24, 0.24);
      const rr = 1.98 + (strand < 0.55 ? 0 : 0.14) + weave + thickness;
      aWreath[p] = Math.cos(ang) * rr + rand(-0.045, 0.045);
      aWreath[p + 1] = 3.22 + Math.sin(ang) * rr * 0.92 + rand(-0.045, 0.045);
      aWreath[p + 2] = rand(-1, 1) * (0.12 + 0.22 * rng());
    }

    // 3D volumetric romantic heart formation centered at (0, 3.35, 0)
    const ht = rng() * Math.PI * 2;
    const sinH = Math.sin(ht);
    const rawHx = 16 * sinH * sinH * sinH;
    const rawHy = 13 * Math.cos(ht) - 5 * Math.cos(2 * ht) - 2 * Math.cos(3 * ht) - Math.cos(4 * ht);
    // 72% crisp glowing heart shell + 28% lush inner volumetric stardust
    const hFill = rng() < 0.72 ? rand(0.88, 1.03) : Math.pow(rng(), 0.58) * 0.9;
    const hScaleX = 0.228;
    const hScaleY = 0.19;
    const hDepth = (1 - Math.abs(hFill - 0.5) * 1.25) * 1.05;
    aHeart[p] = rawHx * hScaleX * hFill + rand(-0.05, 0.05);
    aHeart[p + 1] = 3.45 + rawHy * hScaleY * hFill + rand(-0.05, 0.05);
    aHeart[p + 2] = (rng() - 0.5) * 2.0 * Math.max(0.22, hDepth) * (0.55 + 0.45 * Math.sin(ht * 0.5));

    // 3D dendritic 6-arm ice-crystal snowflake formation centered at (0, 3.25, 0)
    const seg = flakeSegments[Math.floor(rng() * flakeSegments.length)]!;
    const su = rng();
    const fx = seg[0] + (seg[2] - seg[0]) * su + rand(-seg[4], seg[4]);
    const fy = seg[1] + (seg[3] - seg[1]) * su + rand(-seg[4], seg[4]);
    aFlake[p] = fx;
    aFlake[p + 1] = 3.25 + fy;
    aFlake[p + 2] = rand(-0.18, 0.18) * (1 - Math.min(0.85, Math.hypot(fx, fy) / 3.8));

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
    aCore,
    aTree,
    aMerry,
    aHeart,
    aFlake,
    aWreath,
    aColor,
    aSize,
    aSeed,
    aKind,
    kindCounts,
  };
}

function createRadialGlowTexture(size: number): THREE.DataTexture {
  // Pure-math warm radial aura DataTexture (immune to iOS WebKit 2D canvas gradient noise)
  const data = new Uint8Array(size * size * 4);
  const half = (size - 1) * 0.5;
  for (let y = 0; y < size; y++) {
    const ny = (y - half) / half;
    for (let x = 0; x < size; x++) {
      const nx = (x - half) / half;
      const r2 = nx * nx + ny * ny;
      let a = 0;
      if (r2 < 1) {
        const edge = 1 - r2;
        a = Math.exp(-r2 * 4.5) * edge * edge;
      }
      const r = Math.min(1, Math.sqrt(r2));
      const idx = (y * size + x) * 4;
      data[idx] = 255;
      data[idx + 1] = Math.round(250 - r * 38);
      data[idx + 2] = Math.round(236 - r * 86);
      data[idx + 3] = Math.round(Math.max(0, Math.min(1, a)) * 255);
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.anisotropy = 1;
  tex.needsUpdate = true;
  return tex;
}

function createStarFlareTexture(): THREE.DataTexture {
  // Pure-math 4-ray star flare + soft warm halo DataTexture (zero 2D canvas noise on iOS)
  const size = 256;
  const data = new Uint8Array(size * size * 4);
  const half = (size - 1) * 0.5;
  for (let y = 0; y < size; y++) {
    const ny = (y - half) / half;
    for (let x = 0; x < size; x++) {
      const nx = (x - half) / half;
      const r2 = nx * nx + ny * ny;
      let halo = 0;
      let rays = 0;
      if (r2 < 1) {
        const edge = 1 - r2;
        halo = 0.88 * Math.exp(-r2 * 6.5) * edge * edge;
        const r = Math.sqrt(r2);
        const rayFalloff = Math.max(0, 1 - r / 0.86);
        const hRay = Math.exp(-Math.pow(ny * 28, 2)) * rayFalloff * rayFalloff;
        const vRay = Math.exp(-Math.pow(nx * 28, 2)) * rayFalloff * rayFalloff;
        rays = 0.52 * (hRay + vRay) * edge;
      }
      const a = Math.max(0, Math.min(1, halo + rays));
      const idx = (y * size + x) * 4;
      data[idx] = 255;
      data[idx + 1] = 244;
      data[idx + 2] = 212;
      data[idx + 3] = Math.round(a * 255);
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.anisotropy = 1;
  tex.needsUpdate = true;
  return tex;
}

const NEBULA_VERTEX_SHADER = /* glsl */ `
  attribute vec3 aCore;
  attribute vec3 aTree;
  attribute vec3 aMerry;
  attribute vec3 aHeart;
  attribute vec3 aFlake;
  attribute vec3 aWreath;
  attribute vec3 aRealPos;
  attribute vec3 aRealColor;
  attribute vec3 aColor;
  attribute float aSize;
  attribute float aSeed;
  attribute float aKind;

  uniform float uTime;
  uniform float uPixelScale;
  uniform float uSizeK;
  uniform float uGather;        // 0..1 two-stage: 0..0.44 dissolve realistic scene into particles, 0.44..1.0 vortex gather to singularity
  uniform float uBloom;         // 0..1 supernova burst -> spiral settle into active 26,000-particle shape
  uniform float uInNebula;      // 0 = dissolve/gather/singularity mode, 1 = nebula bloom/active mode
  uniform float uVisibility;    // 0..1 global fade envelope
  uniform float uFromShape;     // 0=core, 1=tree, 2=merry, 3=heart, 4=flake, 5=wreath
  uniform float uToShape;       // 0=core, 1=tree, 2=merry, 3=heart, 4=flake, 5=wreath
  uniform float uShapeMix;      // 0..1 smooth morph transition between uFromShape and uToShape
  uniform vec3 uSingularity;

  // Interactive pointer ripple
  uniform vec3 uPointer;
  uniform float uPointerOn;

  // Camera hand-gesture force-field uniforms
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

  vec3 evalSingularityCorePos(float seed, float t) {
    // Keep tilted accretion rings razor-sharp (uniform coherent precession — no seed-shearing!)
    // while giving only subtle radial breathing to the 3D star-core & rings.
    vec3 rel = aCore - uSingularity;
    float breathe = 1.0 + 0.022 * sin(t * 1.8 + length(rel) * 1.6);
    return uSingularity + rotateYVec(rel * breathe, t * 0.14);
  }

  vec3 evalBurstCloudPos(float seed) {
    float arm = floor(fract(seed * 3.0) * 3.0);
    float tt = pow(fract(seed * 13.37), 0.62);
    float sRad = 1.6 + tt * 5.8;
    float sAng = arm * 2.094395 + tt * 4.4 + (fract(seed * 29.1) - 0.5);
    float sy = uSingularity.y + (fract(seed * 47.3) - 0.5) * 2.4 * (0.65 + (1.0 - tt));
    return vec3(cos(sAng) * sRad, sy, sin(sAng) * sRad);
  }

  vec3 evalShapePos(float shapeId) {
    if (shapeId < 0.5) return evalSingularityCorePos(aSeed, uTime);
    if (shapeId < 1.5) return aTree;
    if (shapeId < 2.5) return aMerry;
    if (shapeId < 3.5) return aHeart;
    if (shapeId < 4.5) return aFlake;
    return aWreath;
  }

  vec3 evalShapeColor(float shapeId) {
    if (shapeId < 0.5) {
      float coreDist = length(aCore - uSingularity);
      // Warm champagne-gold star core shell transitioning into ice-cyan & pearl orbital rings
      vec3 innerGold = vec3(1.0, 0.80, 0.44);
      vec3 innerPearl = vec3(1.0, 0.93, 0.78);
      vec3 ringCyan = vec3(0.48, 0.84, 1.0);
      vec3 ringViolet = vec3(0.74, 0.68, 1.0);
      vec3 sphereCol = mix(innerGold, innerPearl, fract(aSeed * 7.7));
      vec3 ringCol = mix(ringCyan, ringViolet, smoothstep(0.62, 0.95, aSeed));
      float isRingZone = smoothstep(1.05, 1.48, coreDist);
      vec3 cCol = mix(sphereCol, ringCol, isRingZone);
      float coreGain = mix(0.26, 0.46, isRingZone) + 0.14 * fract(aSeed * 5.3);
      return cCol * coreGain;
    }
    if (shapeId < 1.5) {
      return aColor;
    }
    if (shapeId < 2.5) {
      // 2 = MERRY CHRISTMAS luminous gold & festive emerald gradient
      vec3 merryGold = vec3(1.0, 0.84, 0.46);
      vec3 merryMint = vec3(0.24, 0.84, 0.60);
      vec3 merryPearl = vec3(1.0, 0.96, 0.86);
      vec3 mCol = mix(merryMint, merryGold, smoothstep(0.15, 0.88, aSeed));
      if (aSeed > 0.86) mCol = merryPearl;
      return mCol * (0.42 + 0.24 * fract(aSeed * 6.3));
    }
    if (shapeId < 3.5) {
      vec3 roseA = vec3(1.0, 0.34, 0.56);
      vec3 roseB = vec3(1.0, 0.72, 0.84);
      vec3 champGold = vec3(1.0, 0.88, 0.64);
      vec3 hCol = mix(roseA, roseB, fract(aSeed * 11.1));
      if (aSeed > 0.84) hCol = champGold;
      return hCol * (0.42 + 0.28 * fract(aSeed * 5.7));
    }
    if (shapeId < 4.5) {
      // 4 = dendritic glacial crystal snowflake
      vec3 iceA = vec3(0.54, 0.86, 1.0);
      vec3 iceB = vec3(0.92, 0.97, 1.0);
      vec3 iceViolet = vec3(0.76, 0.74, 1.0);
      vec3 fCol = mix(iceA, iceB, fract(aSeed * 9.3));
      if (aSeed > 0.86) fCol = iceViolet;
      return fCol * (0.42 + 0.30 * fract(aSeed * 6.1));
    }
    // 5 = Christmas wreath: lush evergreen ring, crimson top bow & holly berries, golden fairy sparkles, snow flecks
    vec3 pineDeep = vec3(0.08, 0.36, 0.24);
    vec3 pineLush = vec3(0.20, 0.76, 0.50);
    vec3 bowCrimson = vec3(1.0, 0.26, 0.40);
    vec3 fairyGold = vec3(1.0, 0.82, 0.44);
    vec3 snowWhite = vec3(0.96, 0.98, 1.0);
    if (aWreath.y > 4.92 && abs(aWreath.x) < 0.72) {
      return bowCrimson * (0.64 + 0.18 * aSeed);
    }
    if (aSeed > 0.88) return bowCrimson * 0.72;
    if (aSeed > 0.79) return fairyGold * 0.64;
    if (aSeed < 0.08) return snowWhite * 0.48;
    return mix(pineLush, pineDeep, min(1.0, aSeed * 1.6)) * (0.36 + 0.22 * abs(sin(aWreath.y * 2.2)));
  }

  void main() {
    float vField = 0.0;
    vec3 p;
    float modeAlpha = 1.0;
    float sizeBoost = 1.0;

    if (uInNebula < 0.5) {
      // === ACT II-B (TWO-STAGE): First dissolve realistic scene in-place into 26,000 luminous particles, then vortex-gather ALL particles into center singularity ===
      float hFrac = clamp((aRealPos.y + 0.1) / 8.0, 0.0, 1.0);
      // Matches glbShaders dissolve order: crown & organic noise patches awaken into floating stardust first
      float wakeThresh = (1.0 - hFrac) * 0.24 + aSeed * 0.20;
      float wake = smoothstep(wakeThresh, wakeThresh + 0.14, uGather);
      if (wake <= 0.002) {
        gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        gl_PointSize = 0.0;
        vAlpha = 0.0;
        vColor = vec3(0.0);
        return;
      }

      // Stage 1 (uGather 0 -> 0.44): Particles detach slightly from the dissolving realistic surfaces & shimmer in-place
      float detachFloat = wake * (1.0 - smoothstep(0.46, 0.72, uGather));
      vec3 drift = vec3(
        sin(uTime * 1.4 + aSeed * 37.0) * 0.055,
        0.04 + 0.09 * wake + cos(uTime * 1.1 + aSeed * 29.0) * 0.04,
        cos(uTime * 1.3 + aSeed * 19.0) * 0.055
      ) * detachFloat;
      vec3 dissolvedPos = aRealPos + drift;

      // Stage 2 (uGather 0.40 -> 1.0): All 26,000 dissolved particles spiral into the central singularity core
      float radialDist = length(aRealPos - uSingularity);
      float gatherDelay = aSeed * 0.14 + clamp(radialDist / 9.0, 0.0, 0.12);
      float gLocal = clamp((uGather - 0.38 - gatherDelay * 0.65) / max(0.28, 0.62 - gatherDelay * 0.65), 0.0, 1.0);
      float pullEase = gLocal * gLocal * (3.0 - 2.0 * gLocal);
      float spiralPull = pow(pullEase, 1.18);

      // Orbit smoothly around singularity while tightening inward; leave a delicate shimmering halo ring at g=1.0
      vec3 rel = dissolvedPos - uSingularity;
      float swirlAng = spiralPull * (3.4 + aSeed * 2.2) + gLocal * uTime * 0.55;
      vec3 rotatedRel = rotateYVec(rel, swirlAng);
      // 8% of particles form an elegant miniature orbital stardust halo around the core at singularity_ready
      float isHaloRing = step(0.92, aSeed);
      vec3 coreTarget = mix(
        vec3(0.0),
        rotateYVec(vec3(0.55 + fract(aSeed * 17.0) * 1.15, (fract(aSeed * 31.0) - 0.5) * 0.26, 0.0), uTime * (0.75 + aSeed * 0.6) + aSeed * 6.2831),
        isHaloRing
      );
      p = uSingularity + mix(rotatedRel, coreTarget, spiralPull);

      // Color shifts gracefully from authentic realistic scene colors (pine green, gold, crimson, plush bear brown, snow)
      // into radiant golden-cyan stardust plasma as particles converge at the singularity
      vec3 hotGold = vec3(1.0, 0.84, 0.48);
      vec3 starCyan = vec3(0.56, 0.86, 1.0);
      vec3 plasma = mix(hotGold, starCyan, smoothstep(0.55, 0.96, aSeed));
      float wakeFlash = sin(wake * 3.14159) * 0.42;
      vec3 awakenedCol = mix(aRealColor, hotGold * 0.78, wakeFlash);
      vColor = mix(awakenedCol, plasma * 0.64, smoothstep(0.18, 0.92, spiralPull));

      // Compress inner-core alpha gently at uGather==1.0 so the singularity stays luminous without whiteout
      float coreAtten = mix(1.0, mix(0.22, 0.88, isHaloRing), smoothstep(0.84, 1.0, spiralPull));
      modeAlpha = wake * coreAtten;
      sizeBoost = mix(1.12, 0.72, spiralPull);
    } else {
      // === ACT III: Supernova explosion -> 26,000-particle multi-shape nebula (core / tree / galaxy / heart / flake) ===
      vec3 fromPos = evalShapePos(uFromShape);
      vec3 toPos = evalShapePos(uToShape);
      float morphDelay = aSeed * 0.16;
      float mLocal = clamp((uShapeMix - morphDelay * 0.55) / max(0.3, 1.0 - morphDelay * 0.55), 0.0, 1.0);
      float mEase = mLocal * mLocal * (3.0 - 2.0 * mLocal);
      vec3 morphedPos = mix(fromPos, toPos, mEase);
      // Graceful orbital swirl arc during shape transitions
      float morphArc = sin(mLocal * 3.14159);
      if (abs(uFromShape - uToShape) > 0.5 && morphArc > 0.001) {
        morphedPos = uSingularity + rotateYVec(morphedPos - uSingularity, morphArc * (1.25 + aSeed * 0.75));
      }
      vec3 targetPos = morphedPos;
      vec3 shapeColor = mix(evalShapeColor(uFromShape), evalShapeColor(uToShape), mEase);

      // Per-particle staggered timing so base settles slightly ahead of crown & star crowns last
      float heightNorm = clamp((aTree.y + 0.35) / 7.8, 0.0, 1.0);
      float localDelay = aSeed * 0.14 + heightNorm * 0.08;
      float b = clamp((uBloom - localDelay * 0.55) / max(0.25, 1.0 - localDelay * 0.55), 0.0, 1.0);

      // Phase 1 (0 -> 0.34): Explosive radial & spiral burst out of singularity into expansive stardust cloud
      float burstT = smoothstep(0.0, 0.36, b);
      float burstEase = 1.0 - pow(1.0 - burstT, 2.8);
      vec3 burstCloud = mix(uSingularity, evalBurstCloudPos(aSeed), burstEase);

      // Phase 2 (0.24 -> 1.0): Graceful spiraling convergence from burst cloud into active target shape
      float settleRaw = smoothstep(0.24, 1.0, b);
      float settleEase = settleRaw * settleRaw * (3.0 - 2.0 * settleRaw);
      vec3 basePos = mix(burstCloud, targetPos, settleEase);

      // Sweeping vortex twist during mid-bloom flight that decays smoothly to 0 as shape settles
      float midArc = sin(b * 3.14159);
      float twist = midArc * (1.0 - settleEase * 0.65) * (1.65 + aSeed * 0.9);
      vec3 relCenter = basePos - uSingularity;
      p = uSingularity + rotateYVec(relCenter, twist);

      float coreWeight = mix(
        uFromShape < 0.5 ? 1.0 : 0.0,
        uToShape < 0.5 ? 1.0 : 0.0,
        mEase
      );
      float merryWeight = mix(
        (uFromShape > 1.5 && uFromShape < 2.5) ? 1.0 : 0.0,
        (uToShape > 1.5 && uToShape < 2.5) ? 1.0 : 0.0,
        mEase
      );

      // Gentle ambient breathing motion once settled (keep typography extra crisp)
      float settleWeight = smoothstep(0.65, 1.0, uBloom);
      float amp = (0.012 + 0.016 * coreWeight) * settleWeight * (1.0 - merryWeight * 0.6);
      p.x += sin(uTime * 0.52 + aSeed * 41.0) * amp;
      p.y += cos(uTime * 0.44 + aSeed * 23.0) * amp * 1.15;
      p.z += sin(uTime * 0.58 + aSeed * 13.0) * amp;

      // Interactive mouse / touch ripple (push particles lightly outward and brighten)
      float pd = distance(p, uPointer);
      float pull = uPointerOn * (1.0 - smoothstep(0.0, 2.4, pd)) * settleWeight;
      p += normalize(p - uPointer + vec3(0.0001)) * pull * 0.68;

      // Camera hand-gesture force field (repel / attract / vortex curl / shockwave pulse)
      if (uHandOn > 0.001) {
        float hd = distance(p, uHandPos);
        float reach = 4.6 + aSeed * 1.2;
        float fall = 1.0 - smoothstep(0.0, reach, hd);
        float dirSign = uHandMode > 1.5 ? -1.0 : 1.0;
        float shellK = dirSign < 0.0 ? smoothstep(0.28, 1.5, hd) : 1.0;
        p += normalize(p - uHandPos + vec3(0.0001)) * fall * shellK * uHandOn * uHandPow * dirSign * 1.85;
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

      // Flash golden-white right at supernova birth, then reveal target shape colors
      float birthFlash = (1.0 - smoothstep(0.0, 0.42, b));
      vec3 flashTint = vec3(1.0, 0.88, 0.62) * 0.72;
      vColor = mix(shapeColor, flashTint, birthFlash * 0.75);
      float interactionGlow = clamp(vField + pull * 0.85, 0.0, 1.0);
      vColor = mix(vColor, vColor * 1.28 + vec3(0.12, 0.09, 0.03), interactionGlow);

      float coreRadial = length(aCore - uSingularity);
      float coreAlphaAtten = mix(1.0, mix(0.62, 0.94, smoothstep(0.95, 1.55, coreRadial)), coreWeight);
      modeAlpha = smoothstep(0.0, 0.08, uBloom) * coreAlphaAtten * (1.0 + 0.65 * interactionGlow);
      sizeBoost = (1.0 + birthFlash * 0.45) * mix(1.0, 0.88, coreWeight) * mix(1.0, 0.78, merryWeight);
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

  // Crowning star flare & ambient emerald heart sprites (pure particle star, no solid 2D polygon overlay)
  private readonly treeHaloSprite: THREE.Sprite;
  private readonly treeCoreSprite: THREE.Sprite;

  // Singularity core orb & swirling accretion halo (visible during gathering & singularity_ready)
  private readonly singularityGroup = new THREE.Group();
  private readonly singularityCoreSprite: THREE.Sprite;
  private readonly singularityFlareSprite: THREE.Sprite;
  private readonly singularityRingMesh: THREE.Mesh;
  private readonly singularityRingMat: THREE.MeshBasicMaterial;
  private readonly singularityRingOuterMesh: THREE.Mesh;
  private readonly singularityRingOuterMat: THREE.MeshBasicMaterial;

  private readonly glowTex: THREE.Texture;
  private readonly flareTex: THREE.Texture;

  private readonly uniforms: {
    uTime: { value: number };
    uPixelScale: { value: number };
    uSizeK: { value: number };
    uGather: { value: number };
    uBloom: { value: number };
    uInNebula: { value: number };
    uVisibility: { value: number };
    uFromShape: { value: number };
    uToShape: { value: number };
    uShapeMix: { value: number };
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
  private activeShape: NebulaShapeId = 'core';
  private fromShapeIdx = NEBULA_SHAPE_INDEX.core;
  private toShapeIdx = NEBULA_SHAPE_INDEX.core;
  private shapeMix = 1;
  private currentTime = 0;

  constructor(isMobile = false, count = NEBULA_PARTICLE_COUNT) {
    this.group.name = 'nebulaChristmasTreeGroup';
    this.group.visible = false;

    const data = buildNebulaParticleAttributes(count);
    this.particleCount = data.count;

    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute('position', new THREE.BufferAttribute(data.aCore.slice(), 3));
    this.geometry.setAttribute('aCore', new THREE.BufferAttribute(data.aCore, 3));
    this.geometry.setAttribute('aTree', new THREE.BufferAttribute(data.aTree, 3));
    this.geometry.setAttribute('aMerry', new THREE.BufferAttribute(data.aMerry, 3));
    this.geometry.setAttribute('aHeart', new THREE.BufferAttribute(data.aHeart, 3));
    this.geometry.setAttribute('aFlake', new THREE.BufferAttribute(data.aFlake, 3));
    this.geometry.setAttribute('aWreath', new THREE.BufferAttribute(data.aWreath, 3));
    this.geometry.setAttribute('aRealPos', new THREE.BufferAttribute(data.aTree.slice(), 3));
    this.geometry.setAttribute('aRealColor', new THREE.BufferAttribute(data.aColor.slice(), 3));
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
      uFromShape: { value: NEBULA_SHAPE_INDEX.core },
      uToShape: { value: NEBULA_SHAPE_INDEX.core },
      uShapeMix: { value: 1 },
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

    // Pure-math additive textures (smooth Gaussian falloff, immune to iOS 2D canvas gradient noise)
    this.glowTex = createRadialGlowTexture(128);
    this.flareTex = createStarFlareTexture();

    // 1. Subtle crowning star flare behind pure-particle 5-point star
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
    this.treeHaloSprite.position.set(0, TREE_H + 0.46, 0);
    this.treeHaloSprite.scale.set(1.65, 1.65, 1);
    this.treeHaloSprite.renderOrder = 5;
    this.group.add(this.treeHaloSprite);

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

  /**
   * Samples 26,000 exact 3D world-space surface points & matching holiday colors from the active
   * realistic Christmas tree assembly (tree, baroque pavilion, both bears, and snow plinth) so
   * gathering first dissolves the real scene in-place into particles before vortex-converging.
   */
  public captureRealisticScene(assemblyRoot: THREE.Object3D): void {
    assemblyRoot.updateWorldMatrix(true, true);

    interface MeshBucket {
      readonly mesh: THREE.Mesh;
      readonly isInstanced: boolean;
      readonly instCount: number;
      readonly vertCount: number;
      readonly weight: number;
      readonly baseColor: THREE.Color;
      readonly hasTexture: boolean;
    }

    const buckets: MeshBucket[] = [];
    let totalWeight = 0;

    assemblyRoot.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      if (!obj.visible) return;
      const geo = obj.geometry;
      const posAttr = geo?.attributes?.position;
      if (!posAttr || posAttr.count === 0) return;

      const matField = obj.material;
      const mat = Array.isArray(matField) ? matField[0] : matField;
      // Skip faint transparent ground bounce / contact AO decals so particles focus on solid 3D forms
      if (mat && mat.transparent && mat.opacity < 0.55) return;

      const isInstanced = obj instanceof THREE.InstancedMesh;
      const instCount = isInstanced ? obj.count : 1;
      if (instCount <= 0) return;

      const baseColor = new THREE.Color(0xd8c49a);
      let hasTexture = false;
      if (mat instanceof THREE.MeshStandardMaterial || mat instanceof THREE.MeshPhysicalMaterial) {
        hasTexture = Boolean(mat.map);
        baseColor.copy(mat.color);
        if (mat.emissiveIntensity > 0.3) {
          baseColor.lerp(mat.emissive, 0.65);
        }
      } else if (mat instanceof THREE.MeshBasicMaterial) {
        baseColor.copy(mat.color);
      }

      // Square-root weighting gives rich coverage across foliage, ornaments, bears, pavilion & plinth;
      // boost rigged SkinnedMesh bears so the archway bear's glowing stardust silhouette reads crisply!
      const isSkinnedBear = (obj as THREE.SkinnedMesh).isSkinnedMesh === true;
      const effectiveVerts = posAttr.count * instCount;
      const weight = Math.max(20, Math.sqrt(effectiveVerts)) * (isSkinnedBear ? 2.4 : 1);
      totalWeight += weight;
      buckets.push({
        mesh: obj,
        isInstanced,
        instCount,
        vertCount: posAttr.count,
        weight,
        baseColor,
        hasTexture,
      });
    });

    if (buckets.length === 0 || totalWeight <= 0) return;

    const realPosAttr = this.geometry.attributes.aRealPos as THREE.BufferAttribute;
    const realColAttr = this.geometry.attributes.aRealColor as THREE.BufferAttribute;
    const outPos = realPosAttr.array as Float32Array;
    const outCol = realColAttr.array as Float32Array;
    const rng = createDeterministicRng(20261224);

    const tmpPos = new THREE.Vector3();
    const tmpInstMat = new THREE.Matrix4();
    const tmpCol = new THREE.Color();
    const pineColA = new THREE.Color(0x1e6e4a);
    const pineColB = new THREE.Color(0x36c286);
    const goldCol = new THREE.Color(0xffd272);
    const crimsonCol = new THREE.Color(0xe64b5c);
    const bearCol = new THREE.Color(0xd99b62);
    const snowCol = new THREE.Color(0xcce6ff);

    let cursor = 0;
    for (let bIdx = 0; bIdx < buckets.length && cursor < this.particleCount; bIdx++) {
      const b = buckets[bIdx]!;
      const quota =
        bIdx === buckets.length - 1
          ? this.particleCount - cursor
          : Math.min(
              this.particleCount - cursor,
              Math.max(12, Math.round((b.weight / totalWeight) * this.particleCount)),
            );

      const posAttr = b.mesh.geometry.attributes.position!;
      const worldMat = b.mesh.matrixWorld;
      const instMesh = b.isInstanced ? (b.mesh as THREE.InstancedMesh) : null;

      for (let k = 0; k < quota && cursor < this.particleCount; k++) {
        const vIdx = Math.floor(rng() * b.vertCount);
        tmpPos.fromBufferAttribute(posAttr, vIdx);

        if (instMesh) {
          const iIdx = Math.floor(rng() * b.instCount);
          instMesh.getMatrixAt(iIdx, tmpInstMat);
          tmpPos.applyMatrix4(tmpInstMat);
          tmpPos.applyMatrix4(worldMat);
          if (instMesh.instanceColor) {
            instMesh.getColorAt(iIdx, tmpCol);
            tmpCol.multiply(b.baseColor);
          } else {
            tmpCol.copy(b.baseColor);
          }
        } else {
          tmpPos.applyMatrix4(worldMat);
          tmpCol.copy(b.baseColor);
        }

        // Enrich textured white-tinted meshes (GLB body, plush bears, snowfield) with realistic scene hues
        const luma = tmpCol.r * 0.299 + tmpCol.g * 0.587 + tmpCol.b * 0.114;
        if (b.hasTexture && luma > 0.72) {
          if (tmpPos.y > 6.6) {
            tmpCol.copy(goldCol);
          } else if (tmpPos.y < 0.32) {
            tmpCol.copy(snowCol);
          } else if (tmpPos.x > 0.75 && tmpPos.y < 2.8) {
            tmpCol.copy(bearCol);
          } else if (tmpPos.y < 1.95 && tmpPos.z > 0.2) {
            tmpCol.copy(rng() < 0.5 ? bearCol : crimsonCol);
          } else {
            const roll = rng();
            if (roll < 0.64) tmpCol.copy(pineColA).lerp(pineColB, rng());
            else if (roll < 0.86) tmpCol.copy(goldCol);
            else tmpCol.copy(crimsonCol);
          }
        }

        // Calibrate linear brightness for additive points so the dissolved tree glows richly without whiteout
        const bright = tmpPos.y < 0.35 ? 0.34 : 0.44 + rng() * 0.22;
        const p3 = cursor * 3;
        outPos[p3] = tmpPos.x;
        outPos[p3 + 1] = tmpPos.y;
        outPos[p3 + 2] = tmpPos.z;
        outCol[p3] = tmpCol.r * bright;
        outCol[p3 + 1] = tmpCol.g * bright;
        outCol[p3 + 2] = tmpCol.b * bright;
        cursor++;
      }
    }

    realPosAttr.needsUpdate = true;
    realColAttr.needsUpdate = true;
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

  public getActiveShape(): NebulaShapeId {
    return this.activeShape;
  }

  public setShape(shape: NebulaShapeId, immediate = false): void {
    const nextIdx = NEBULA_SHAPE_INDEX[shape];
    if (immediate) {
      this.activeShape = shape;
      this.fromShapeIdx = nextIdx;
      this.toShapeIdx = nextIdx;
      this.shapeMix = 1;
      this.uniforms.uFromShape.value = nextIdx;
      this.uniforms.uToShape.value = nextIdx;
      this.uniforms.uShapeMix.value = 1;
      return;
    }
    if (this.activeShape === shape) return;
    this.activeShape = shape;
    this.fromShapeIdx = this.shapeMix > 0.55 ? this.toShapeIdx : this.fromShapeIdx;
    this.toShapeIdx = nextIdx;
    this.shapeMix = 0;
    this.uniforms.uFromShape.value = this.fromShapeIdx;
    this.uniforms.uToShape.value = this.toShapeIdx;
    this.uniforms.uShapeMix.value = 0;
  }

  /**
   * Camera hand-gesture & bottom legend bar hook: smoothly morphs between the 5 nebula formations
   * (core / tree / galaxy / heart / flake) and updates GPU force-field uniforms with zero CPU loop.
   */
  public setGestureField(input: NebulaGestureFieldInput): void {
    if (input.shape) {
      this.setShape(input.shape);
    } else if (typeof input.spread === 'number' && Number.isFinite(input.spread)) {
      this.setShape(input.spread > 0.5 ? 'merry' : 'core');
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

    this.uniforms.uTime.value = elapsedTime;
    // Scale point sizes cleanly across desktop & mobile DPR without blowing up into giant blobs
    this.uniforms.uPixelScale.value = Math.max(320, viewportHeight) * Math.min(pixelRatio, 2) * 0.56;
    this.uniforms.uGather.value = clamp(gatherProgress, 0, 1);
    this.uniforms.uBloom.value = clamp(bloomProgress, 0, 1);
    this.uniforms.uInNebula.value = inNebula ? 1 : 0;
    this.uniforms.uVisibility.value = inNebula ? clamp(nebulaFade, 0, 1) : 1;

    // Advance smooth shape-to-shape morph transition (~1.15s full fluid glide)
    if (this.shapeMix < 1) {
      this.shapeMix = Math.min(1, this.shapeMix + Math.max(0.001, dt) * 0.92);
      this.uniforms.uShapeMix.value = this.shapeMix;
    }
    const smoothM = this.shapeMix * this.shapeMix * (3 - 2 * this.shapeMix);
    const coreFactor =
      (this.fromShapeIdx === NEBULA_SHAPE_INDEX.core ? 1 - smoothM : 0) +
      (this.toShapeIdx === NEBULA_SHAPE_INDEX.core ? smoothM : 0);
    const treeFactor =
      (this.fromShapeIdx === NEBULA_SHAPE_INDEX.tree ? 1 - smoothM : 0) +
      (this.toShapeIdx === NEBULA_SHAPE_INDEX.tree ? smoothM : 0);

    this.uniforms.uPointer.value.lerp(this.targetPointer, Math.min(1, Math.max(0.01, dt) * 12));
    this.uniforms.uPointerOn.value +=
      (this.targetPointerOn - this.uniforms.uPointerOn.value) * Math.min(1, Math.max(0.01, dt) * 8);

    // Gentle stately rotation of the settled 26,000-particle sculpture
    // Keep MERRY typography facing front-ish (gentle subtle sway) so words always stay readable!
    if (inNebula) {
      const spinFactor = THREE.MathUtils.smoothstep(bloomProgress, 0.45, 1.0);
      if (this.activeShape === 'merry') {
        const targetYaw = Math.sin(elapsedTime * 0.45) * 0.16;
        // Shortest-angle glide toward front readability
        let diff = ((targetYaw - this.points.rotation.y + Math.PI) % (Math.PI * 2)) - Math.PI;
        if (diff < -Math.PI) diff += Math.PI * 2;
        this.points.rotation.y += diff * Math.min(1, Math.max(0.01, dt) * 2.8);
      } else {
        this.points.rotation.y += dt * 0.14 * spinFactor;
      }
    } else {
      this.points.rotation.y = 0;
    }

    // 1. Central singularity orb & dual tilted rings:
    //    - Visible during pre-bloom gathering / singularity_ready and initial supernova burst.
    //    - In settled 'core' nebula shape, keep ONLY a whisper-soft inner golden heart aura
    //      (zero blinding cross-flare or solid wireframe rings!) so the 26,000-particle
    //      celestial star-core & twin accretion rings shine with the exact same refined
    //      particle aesthetic as the tree, galaxy, heart, and snowflake.
    const preBloomSingularity = inNebula
      ? Math.max(0, 1 - THREE.MathUtils.smoothstep(bloomProgress, 0.02, 0.34))
      : THREE.MathUtils.smoothstep(gatherProgress, 0.46, 1.0);
    const settledCoreAura = inNebula
      ? coreFactor * nebulaFade * THREE.MathUtils.smoothstep(bloomProgress, 0.45, 1.0)
      : 0;
    const showSingularity = preBloomSingularity > 0.005 || settledCoreAura > 0.005;
    this.singularityGroup.visible = showSingularity;
    if (showSingularity) {
      const pulse = 1 + 0.08 * Math.sin(elapsedTime * 3.0) + 0.04 * Math.sin(elapsedTime * 6.3);
      const isInitialBurst = inNebula && bloomProgress < 0.35 && coreFactor < 0.5;
      const supernovaFlash = isInitialBurst
        ? 1 + Math.sin(Math.min(1, bloomProgress / 0.25) * Math.PI) * 1.45
        : 1;
      const preScale = (0.45 + preBloomSingularity * 0.95) * pulse * supernovaFlash;

      // Soft inner glow sprite: subtle warm ambient core in nebula 'core' mode, brighter during pre-bloom singularity
      const coreSpriteOpacity = Math.max(
        Math.min(0.62, preBloomSingularity * 0.58),
        settledCoreAura * 0.16,
      );
      const coreSpriteScale = preBloomSingularity >= settledCoreAura ? 1.85 * preScale : 1.72 * pulse;
      this.singularityCoreSprite.visible = coreSpriteOpacity > 0.004;
      this.singularityCoreSprite.scale.set(coreSpriteScale, coreSpriteScale, 1);
      this.singularityCoreSprite.material.opacity = coreSpriteOpacity;

      // Cross-flare & wireframe torus rings appear ONLY during pre-bloom singularity / burst, NEVER over 'core' particle sculpture
      const preOnly = preBloomSingularity;
      this.singularityFlareSprite.visible = preOnly > 0.005;
      if (preOnly > 0.005) {
        this.singularityFlareSprite.scale.set(2.35 * preScale, 2.35 * preScale, 1);
        this.singularityFlareSprite.material.opacity = Math.min(0.56, preOnly * 0.52);
        this.singularityFlareSprite.material.rotation = elapsedTime * 0.28;
      }

      const ringVis = preOnly > 0.005 && (!isInitialBurst || bloomProgress < 0.31);
      this.singularityRingMesh.visible = ringVis;
      this.singularityRingOuterMesh.visible = ringVis;
      if (ringVis) {
        const ringScale = 0.38 + preOnly * 0.82 * (isInitialBurst ? 1 + bloomProgress * 2.4 : 1);
        const burstFade = isInitialBurst ? Math.max(0, 1 - bloomProgress * 3.2) : 1;
        this.singularityRingMesh.scale.setScalar(ringScale);
        this.singularityRingMesh.rotation.z = elapsedTime * (0.9 + preOnly * 1.2);
        this.singularityRingMesh.rotation.y = 0.25 + Math.sin(elapsedTime * 0.7) * 0.25;
        this.singularityRingMat.opacity = preOnly * 0.48 * burstFade;

        this.singularityRingOuterMesh.scale.setScalar(ringScale * 1.06);
        this.singularityRingOuterMesh.rotation.z = -elapsedTime * (0.65 + preOnly * 0.9);
        this.singularityRingOuterMesh.rotation.x = -0.92 + Math.cos(elapsedTime * 0.6) * 0.2;
        this.singularityRingOuterMat.opacity = preOnly * 0.34 * burstFade;
      }
    }

    // 2. Particle tree crowning soft flare & ambient emerald core sprites (visible only in 'tree' shape)
    const starEnv = inNebula
      ? THREE.MathUtils.smoothstep(bloomProgress, 0.58, 0.98) * nebulaFade * treeFactor
      : 0;
    const starTwinkle = 0.88 + 0.12 * Math.sin(elapsedTime * 2.7);

    this.treeHaloSprite.visible = starEnv > 0.005;
    this.treeCoreSprite.visible = starEnv > 0.005;
    if (starEnv > 0.005) {
      this.treeHaloSprite.material.opacity = 0.36 * starEnv * starTwinkle;
      this.treeHaloSprite.scale.setScalar(1.62 * (0.88 + 0.12 * starTwinkle));

      this.treeCoreSprite.material.opacity = 0.14 * starEnv;
    }
  }

  public dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
    this.glowTex.dispose();
    this.flareTex.dispose();
    this.treeHaloSprite.material.dispose();
    this.treeCoreSprite.material.dispose();
    this.singularityCoreSprite.material.dispose();
    this.singularityFlareSprite.material.dispose();
    this.singularityRingMesh.geometry.dispose();
    this.singularityRingMat.dispose();
    this.singularityRingOuterMesh.geometry.dispose();
    this.singularityRingOuterMat.dispose();
  }
}
