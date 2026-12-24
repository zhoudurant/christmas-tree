import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  patchGlbMaterialWithHolidayEffects,
  type GlbEffectUniforms,
} from '../glbShaders';
import { evalTreeConeRadius, type TreeConeMetrics } from './foliagePrototypes';
import { createHappyChristmasSignTextures } from './proceduralTextures';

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
 * Builds a crisp, faceted 3D 8-pointed Bethlehem star (4 long primary rays + 4 medium diagonal rays)
 * with double-sided pyramid bevels so light catches every knife-sharp crystal ridge.
 */
function buildFacetedStarGeometry(
  outerR: number,
  midR: number,
  innerR: number,
  depth: number,
): THREE.BufferGeometry {
  const points = 16;
  const positions: number[] = [];

  const ring: Array<[number, number]> = [];
  for (let i = 0; i < points; i++) {
    const a = (i / points) * Math.PI * 2 + Math.PI * 0.5;
    const r = i % 4 === 0 ? outerR : i % 2 === 0 ? midR : innerR;
    ring.push([Math.cos(a) * r, Math.sin(a) * r]);
  }

  for (const side of [1, -1]) {
    const cz = side * depth;
    for (let i = 0; i < points; i++) {
      const p0 = ring[i]!;
      const p1 = ring[(i + 1) % points]!;
      if (side === 1) {
        positions.push(0, 0, cz, p0[0], p0[1], 0, p1[0], p1[1], 0);
      } else {
        positions.push(0, 0, cz, p1[0], p1[1], 0, p0[0], p0[1], 0);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a sculpted 3D champagne-gold satin ribbon bow (twin flared loops + draped tails + center knot)
 * matching the luxury window-display bows across the middle & upper tiers of the reference tree.
 */
function buildGoldRibbonBowGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];

  // Twin flared silk ribbon loops (+X and -X)
  for (const dir of [-1, 1]) {
    const loopPts = [
      new THREE.Vector3(0, 0, 0.008),
      new THREE.Vector3(dir * 0.048, 0.042, 0.026),
      new THREE.Vector3(dir * 0.112, 0.050, 0.018),
      new THREE.Vector3(dir * 0.122, -0.004, 0.006),
      new THREE.Vector3(dir * 0.088, -0.042, 0.016),
      new THREE.Vector3(dir * 0.032, -0.022, 0.020),
      new THREE.Vector3(0, 0, 0.008),
    ];
    const loopGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(loopPts), 20, 0.020, 7, false);
    // Flatten slightly along Z so it reads as wide silk ribbon rather than round wire
    loopGeo.scale(1.0, 1.0, 0.56);
    parts.push(loopGeo);

    // Gracefully cascading ribbon tails
    const tailPts = [
      new THREE.Vector3(dir * 0.010, -0.008, 0.014),
      new THREE.Vector3(dir * 0.034, -0.062, 0.024),
      new THREE.Vector3(dir * 0.062, -0.132, 0.014),
      new THREE.Vector3(dir * 0.076, -0.178, 0.004),
    ];
    const tailGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(tailPts), 12, 0.017, 6, false);
    tailGeo.scale(1.1, 1.0, 0.42);
    parts.push(tailGeo);
  }

  // Center cinched silk knot
  const knotGeo = new THREE.SphereGeometry(0.026, 10, 8);
  knotGeo.scale(1.08, 0.92, 0.72);
  knotGeo.translate(0, 0, 0.018);
  parts.push(knotGeo);

  const normalized = parts.map((p) => {
    const g = p.index ? p.toNonIndexed() : p;
    if (g !== p) p.dispose();
    if (!g.attributes.normal) g.computeVertexNormals();
    if (!g.attributes.uv) {
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position!.count * 2), 2));
    }
    return g;
  });
  const merged = mergeGeometries(normalized, false);
  for (const n of normalized) n.dispose();
  return merged ?? new THREE.SphereGeometry(0.04, 8, 6);
}

/**
 * Builds one hollowed champagne-gold diamond medallion frame + faceted 4-point gold starburst inside.
 */
function buildDiamondStarMedallion(
  goldMat: THREE.Material,
  brightGoldMat: THREE.Material,
  geometries: THREE.BufferGeometry[],
): THREE.Group {
  const g = new THREE.Group();

  const w = 0.24;
  const h = 0.44;
  const frameShape = new THREE.Shape();
  frameShape.moveTo(0, h);
  frameShape.lineTo(w, 0);
  frameShape.lineTo(0, -h);
  frameShape.lineTo(-w, 0);
  frameShape.closePath();

  const hole = new THREE.Path();
  const iw = w * 0.78;
  const ih = h * 0.80;
  hole.moveTo(0, ih);
  hole.lineTo(iw, 0);
  hole.lineTo(0, -ih);
  hole.lineTo(-iw, 0);
  hole.closePath();
  frameShape.holes.push(hole);

  const frameGeo = new THREE.ExtrudeGeometry(frameShape, {
    depth: 0.045,
    bevelEnabled: true,
    bevelThickness: 0.012,
    bevelSize: 0.01,
    bevelSegments: 2,
  });
  frameGeo.translate(0, 0, -0.02);
  geometries.push(frameGeo);
  g.add(new THREE.Mesh(frameGeo, goldMat));

  const starPositions: number[] = [];
  const starRing: ReadonlyArray<readonly [number, number]> = [
    [0, h * 0.72],
    [w * 0.16, h * 0.12],
    [w * 0.68, 0],
    [w * 0.16, -h * 0.12],
    [0, -h * 0.72],
    [-w * 0.16, -h * 0.12],
    [-w * 0.68, 0],
    [-w * 0.16, h * 0.12],
  ];
  for (const side of [1, -1]) {
    const cz = side * 0.075;
    for (let i = 0; i < starRing.length; i++) {
      const p0 = starRing[i]!;
      const p1 = starRing[(i + 1) % starRing.length]!;
      if (side === 1) {
        starPositions.push(0, 0, cz, p0[0], p0[1], 0.01, p1[0], p1[1], 0.01);
      } else {
        starPositions.push(0, 0, cz, p1[0], p1[1], 0.01, p0[0], p0[1], 0.01);
      }
    }
  }
  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute('position', new THREE.Float32BufferAttribute(starPositions, 3));
  starGeo.computeVertexNormals();
  geometries.push(starGeo);
  g.add(new THREE.Mesh(starGeo, brightGoldMat));

  return g;
}

function mergeStaticOrnamentsByMaterial(
  sourceRoot: THREE.Object3D,
  targetGroup: THREE.Group,
  geometries: THREE.BufferGeometry[],
  depthMaterial: THREE.MeshDepthMaterial,
): void {
  sourceRoot.updateMatrixWorld(true);
  const byMat = new Map<THREE.Material, THREE.BufferGeometry[]>();

  sourceRoot.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || obj instanceof THREE.InstancedMesh) return;
    const mat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
    if (!mat) return;
    const g = (obj.geometry as THREE.BufferGeometry).clone();
    g.applyMatrix4(obj.matrixWorld);
    const nonIdx = g.index ? g.toNonIndexed() : g;
    if (nonIdx !== g) g.dispose();

    const posAttr = nonIdx.attributes.position;
    if (!posAttr) {
      nonIdx.dispose();
      return;
    }
    if (!nonIdx.attributes.normal) {
      nonIdx.computeVertexNormals();
    }
    if (!nonIdx.attributes.uv) {
      nonIdx.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(posAttr.count * 2), 2));
    }
    for (const key of Object.keys(nonIdx.attributes)) {
      if (key !== 'position' && key !== 'normal' && key !== 'uv') {
        nonIdx.deleteAttribute(key);
      }
    }

    const list = byMat.get(mat) ?? [];
    list.push(nonIdx);
    byMat.set(mat, list);
  });

  for (const [mat, list] of byMat.entries()) {
    const merged = mergeGeometries(list, false);
    for (const part of list) part.dispose();
    if (!merged) continue;
    geometries.push(merged);
    const batch = new THREE.Mesh(merged, mat);
    batch.castShadow = true;
    batch.receiveShadow = true;
    batch.customDepthMaterial = depthMaterial;
    targetGroup.add(batch);
  }
}

export interface ProceduralOrnamentsResult {
  readonly group: THREE.Group;
  readonly garlandBulbMat: THREE.MeshStandardMaterial;
  readonly marqueeBulbMat: THREE.MeshStandardMaterial;
  readonly starMetalMat: THREE.MeshStandardMaterial;
  readonly signFrontMat: THREE.MeshStandardMaterial | null;
  readonly triangleCount: number;
  readonly bulbCount: number;
  dispose(): void;
}

/**
 * Builds all luxury architectural ornaments faithful to the reference design:
 * - Crown finial pedestal & razor-sharp 8-pointed Bethlehem star
 * - Upper cone diamond gold bead swag chains, scalloped waist chains & silver teardrop pendants
 * - Signature ring of 10 hollowed diamond gold star medallions (batch-merged)
 * - Dual illuminated marquee golden rings with real 3D bulbs (batch-merged)
 * - 28 sculpted 3D golden satin bows + ~220 blown-glass baubles + brass caps + 240 spiral bulbs
 * - Optional fallback T2 curved luminous sign (omitted when standalone 3D GLB T1 sign is mounted)
 */
export function buildProceduralTreeOrnaments(
  metrics: TreeConeMetrics,
  uniforms: GlbEffectUniforms,
  depthMaterial: THREE.MeshDepthMaterial,
  includeFallbackCanvasSign = false,
): ProceduralOrnamentsResult {
  const group = new THREE.Group();
  const staticGoldRoot = new THREE.Group();
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const disposables: Array<{ dispose(): void }> = [];
  const rng = createRng(20261225);

  const goldMat = new THREE.MeshStandardMaterial({
    color: '#e3be6c',
    roughness: 0.24,
    metalness: 0.90,
    envMapIntensity: 1.4,
  });
  const brightGoldMat = new THREE.MeshStandardMaterial({
    color: '#f2d385',
    roughness: 0.18,
    metalness: 0.94,
    envMapIntensity: 1.55,
  });
  const bowGoldMat = new THREE.MeshPhysicalMaterial({
    color: '#e8c26b',
    roughness: 0.28,
    metalness: 0.78,
    sheen: 0.65,
    sheenRoughness: 0.42,
    sheenColor: new THREE.Color('#fff0bd'),
    envMapIntensity: 1.45,
  });
  const starMetalMat = new THREE.MeshStandardMaterial({
    color: '#f4efe6',
    emissive: new THREE.Color('#ffe29c'),
    emissiveIntensity: 0.08,
    roughness: 0.16,
    metalness: 0.84,
    envMapIntensity: 1.65,
  });
  const silverDropMat = new THREE.MeshStandardMaterial({
    color: '#e8edf5',
    roughness: 0.14,
    metalness: 0.92,
    envMapIntensity: 1.5,
  });
  const baubleMat = new THREE.MeshPhysicalMaterial({
    color: '#ffffff',
    roughness: 0.12,
    metalness: 0.42,
    clearcoat: 1.0,
    clearcoatRoughness: 0.12,
    envMapIntensity: 1.45,
  });
  const garlandBulbMat = new THREE.MeshStandardMaterial({
    color: '#e8dec6',
    emissive: new THREE.Color('#ffb23d'),
    emissiveIntensity: 0,
    roughness: 0.20,
    metalness: 0.12,
  });
  const marqueeBulbMat = new THREE.MeshStandardMaterial({
    color: '#f2e8d0',
    emissive: new THREE.Color('#ffc452'),
    emissiveIntensity: 0,
    roughness: 0.16,
    metalness: 0.14,
  });

  materials.push(
    goldMat,
    brightGoldMat,
    bowGoldMat,
    starMetalMat,
    silverDropMat,
    baubleMat,
    garlandBulbMat,
    marqueeBulbMat,
  );

  for (const [idx, m] of [goldMat, brightGoldMat, bowGoldMat, silverDropMat, baubleMat].entries()) {
    patchGlbMaterialWithHolidayEffects(m, uniforms, {
      enableSnow: true,
      enableTextureLights: false,
      snowStrength: 0.36,
      cacheKey: `proc-ornament-mat-${idx}-v2`,
      materialRole: 'ornament',
    });
  }
  patchGlbMaterialWithHolidayEffects(starMetalMat, uniforms, {
    enableSnow: false,
    enableTextureLights: false,
    snowStrength: 0,
    cacheKey: 'proc-star-metal-v2',
    materialRole: 'ornament',
  });
  patchGlbMaterialWithHolidayEffects(garlandBulbMat, uniforms, {
    enableSnow: false,
    enableTextureLights: false,
    snowStrength: 0,
    cacheKey: 'proc-garland-bulbs-v2',
    materialRole: 'ornament',
  });
  patchGlbMaterialWithHolidayEffects(marqueeBulbMat, uniforms, {
    enableSnow: false,
    enableTextureLights: false,
    snowStrength: 0,
    cacheKey: 'proc-marquee-bulbs-v2',
    materialRole: 'ornament',
  });

  // =========================================================================
  // 1. CROWN GOLDEN FINIAL PEDESTAL + 8-POINTED FACETED BETHLEHEM STAR
  // =========================================================================
  const finialProfile = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.24, 0.0),
    new THREE.Vector2(0.25, 0.05),
    new THREE.Vector2(0.21, 0.09),
    new THREE.Vector2(0.14, 0.42),
    new THREE.Vector2(0.16, 0.47),
    new THREE.Vector2(0.10, 0.52),
    new THREE.Vector2(0.06, 0.62),
    new THREE.Vector2(0.0, 0.64),
  ];
  const finialGeo = new THREE.LatheGeometry(finialProfile, 32);
  const starGeo = buildFacetedStarGeometry(0.56, 0.33, 0.135, 0.125);
  geometries.push(finialGeo, starGeo);

  const finial = new THREE.Mesh(finialGeo, goldMat);
  finial.position.set(metrics.axisX, 6.50, metrics.axisZ);
  staticGoldRoot.add(finial);

  const starMesh = new THREE.Mesh(starGeo, starMetalMat);
  starMesh.position.set(metrics.axisX, 7.42, metrics.axisZ);
  starMesh.castShadow = true;
  starMesh.customDepthMaterial = depthMaterial;
  group.add(starMesh);

  // =========================================================================
  // 2. SIGNATURE RING OF 10 HOLLOWED DIAMOND GOLD STAR MEDALLIONS (y ≈ 4.04)
  // =========================================================================
  const medY = 4.04;
  const medR = evalTreeConeRadius(metrics, medY) + 0.115;
  const coneSlopeRad = Math.atan2(metrics.baseRadius - metrics.topRadius, metrics.topY - metrics.baseY);
  const medallionCount = 10;
  for (let i = 0; i < medallionCount; i++) {
    const a = (i / medallionCount) * Math.PI * 2;
    const med = buildDiamondStarMedallion(goldMat, brightGoldMat, geometries);
    med.position.set(metrics.axisX + Math.sin(a) * medR, medY, metrics.axisZ + Math.cos(a) * medR);
    med.rotation.set(0, a, 0);
    med.rotateX(-coneSlopeRad);
    staticGoldRoot.add(med);
  }

  // =========================================================================
  // 3. DUAL LUMINOUS MARQUEE GOLDEN BELT RINGS (y = 3.40 & y = 2.24)
  // =========================================================================
  const marqueeMatrices: THREE.Matrix4[] = [];
  const dummy = new THREE.Object3D();

  const beltSpecs: ReadonlyArray<{ readonly y: number; readonly bulbs: number }> = [
    { y: 3.40, bulbs: 40 },
    { y: 2.24, bulbs: 48 },
  ];
  for (const spec of beltSpecs) {
    const r = evalTreeConeRadius(metrics, spec.y) + 0.105;
    for (const dy of [-0.048, 0.048]) {
      const ringGeo = new THREE.TorusGeometry(r, 0.022, 10, 64);
      geometries.push(ringGeo);
      const ring = new THREE.Mesh(ringGeo, goldMat);
      ring.rotation.x = Math.PI / 2;
      ring.position.set(metrics.axisX, spec.y + dy, metrics.axisZ);
      staticGoldRoot.add(ring);
    }
    const bandGeo = new THREE.CylinderGeometry(r - 0.012, r + 0.012, 0.092, 48, 1, true);
    geometries.push(bandGeo);
    const band = new THREE.Mesh(bandGeo, brightGoldMat);
    band.position.set(metrics.axisX, spec.y, metrics.axisZ);
    staticGoldRoot.add(band);

    for (let i = 0; i < spec.bulbs; i++) {
      const a = (i / spec.bulbs) * Math.PI * 2;
      dummy.position.set(
        metrics.axisX + Math.sin(a) * (r + 0.028),
        spec.y,
        metrics.axisZ + Math.cos(a) * (r + 0.028),
      );
      dummy.rotation.set(0, 0, 0);
      dummy.scale.setScalar(1.0);
      dummy.updateMatrix();
      marqueeMatrices.push(dummy.matrix.clone());
    }
  }

  // Batch-merge all static gold medallions, marquee rings & crown finial into just 2 draw calls!
  mergeStaticOrnamentsByMaterial(staticGoldRoot, group, geometries, depthMaterial);

  // =========================================================================
  // 4. 3D SPATIAL OCCUPANCY COLLISION GUARD + GOLD BEAD SWAGS & TEARDROP PENDANTS
  // =========================================================================
  interface OccupiedSphere {
    readonly x: number;
    readonly y: number;
    readonly z: number;
    readonly r: number;
  }
  const occupied: OccupiedSphere[] = [];

  const overlapsOccupied = (x: number, y: number, z: number, r: number, margin = 0.02): boolean => {
    for (let i = 0; i < occupied.length; i++) {
      const o = occupied[i]!;
      const minDist = r + o.r + margin;
      const dx = x - o.x;
      const dy = y - o.y;
      const dz = z - o.z;
      if (dx * dx + dy * dy + dz * dz < minDist * minDist) return true;
    }
    return false;
  };

  const reserveSphere = (x: number, y: number, z: number, r: number): void => {
    occupied.push({ x, y, z, r });
  };

  const isInsideSignFront = (x: number, y: number, z: number): boolean =>
    Math.abs(x - metrics.axisX) < 0.86 && y > 2.30 && y < 3.28 && z > metrics.axisZ + 0.35;

  const isInArchitecturalBand = (y: number, halfH: number): boolean => {
    // Lower pavilion crest clearance, dual marquee belt bands (2.24 & 3.40), diamond star belt (4.04), and finial cap
    if (y - halfH < 1.80) return true;
    if (y + halfH > 6.38) return true;
    if (y + halfH > 2.13 && y - halfH < 2.36) return true;
    if (y + halfH > 3.28 && y - halfH < 3.52) return true;
    if (y + halfH > 3.55 && y - halfH < 4.54) return true;
    return false;
  };

  const beadGeo = new THREE.SphereGeometry(0.015, 7, 6);
  const dropGeo = new THREE.OctahedronGeometry(0.038, 1);
  dropGeo.scale(0.65, 1.8, 0.65);
  geometries.push(beadGeo, dropGeo);

  const beadMatrices: THREE.Matrix4[] = [];
  const dropMatrices: THREE.Matrix4[] = [];

  // =========================================================================
  // 5. INSTANCED 3D GOLD RIBBON BOWS, TEARDROPS, BLOWN-GLASS BAUBLES & SPIRAL BULBS
  //    (Placed strictly from largest visual hero -> smallest, with 3D sphere rejection!)
  // =========================================================================
  const bowGeo = buildGoldRibbonBowGeometry();
  const baubleGeo = new THREE.SphereGeometry(0.064, 14, 10);
  const capGeo = new THREE.CylinderGeometry(0.013, 0.017, 0.02, 8);
  const bulbGeo = new THREE.SphereGeometry(0.026, 8, 6);
  geometries.push(bowGeo, baubleGeo, capGeo, bulbGeo);

  const bowMatrices: THREE.Matrix4[] = [];
  const baubleMatrices: THREE.Matrix4[] = [];
  const baubleColors: THREE.Color[] = [];
  const capMatrices: THREE.Matrix4[] = [];
  const garlandMatrices: THREE.Matrix4[] = [];

  // 5a. Place 3D sculpted gold satin bows first & reserve multi-sphere envelopes covering loops + tails
  const bowTiers: ReadonlyArray<{ readonly y: number; readonly count: number; readonly scale: number; readonly phase: number }> = [
    { y: 1.98, count: 10, scale: 1.15, phase: 0.31 },
    { y: 2.86, count: 10, scale: 1.10, phase: 0.0 },
    { y: 4.82, count: 8, scale: 0.94, phase: 0.39 },
    { y: 5.64, count: 6, scale: 0.78, phase: 0.15 },
  ];
  const bowLocalColliders: ReadonlyArray<readonly [number, number, number, number]> = [
    [0, 0, 0.015, 0.055], // knot
    [-0.085, 0.012, 0.015, 0.072], // left loop
    [0.085, 0.012, 0.015, 0.072], // right loop
    [-0.052, -0.115, 0.012, 0.058], // left tail
    [0.052, -0.115, 0.012, 0.058], // right tail
  ];
  const tmpVec = new THREE.Vector3();

  for (const tier of bowTiers) {
    const r = evalTreeConeRadius(metrics, tier.y) + 0.142;
    for (let i = 0; i < tier.count; i++) {
      const a = tier.phase + (i / tier.count) * Math.PI * 2;
      const wx = metrics.axisX + Math.sin(a) * r;
      const wz = metrics.axisZ + Math.cos(a) * r;
      if (isInsideSignFront(wx, tier.y, wz)) continue;
      dummy.position.set(wx, tier.y, wz);
      dummy.rotation.set(0, a, 0);
      dummy.rotateX(-coneSlopeRad * 0.72);
      dummy.scale.setScalar(tier.scale);
      dummy.updateMatrix();
      bowMatrices.push(dummy.matrix.clone());

      for (const [lx, ly, lz, lr] of bowLocalColliders) {
        tmpVec.set(lx, ly, lz).applyMatrix4(dummy.matrix);
        reserveSphere(tmpVec.x, tmpVec.y, tmpVec.z, lr * tier.scale);
      }
    }
  }

  // 5b. Silver teardrop ornaments (skipping any overlap with upper gold bows)
  for (const [y, cnt] of [
    [4.74, 14],
    [5.46, 10],
  ] as const) {
    const r = evalTreeConeRadius(metrics, y) + 0.135;
    for (let i = 0; i < cnt; i++) {
      const a = (i / cnt) * Math.PI * 2 + 0.15;
      const wx = metrics.axisX + Math.sin(a) * r;
      const wz = metrics.axisZ + Math.cos(a) * r;
      if (overlapsOccupied(wx, y, wz, 0.068, 0.02)) continue;
      dummy.position.set(wx, y, wz);
      dummy.rotation.set(0, a, 0);
      dummy.scale.setScalar(1.0);
      dummy.updateMatrix();
      dropMatrices.push(dummy.matrix.clone());
      reserveSphere(wx, y + 0.025, wz, 0.052);
      reserveSphere(wx, y - 0.032, wz, 0.048);
    }
  }

  const baublePalette = [
    new THREE.Color('#c91422'), // ruby crimson
    new THREE.Color('#e8c166'), // champagne gold
    new THREE.Color('#9c111c'), // deep garnet
    new THREE.Color('#f4ede0'), // frost pearl
  ];

  // 5c. Blown-glass baubles: strictly rejected/nudged against bows, teardrops, marquee belts, diamond frames & sibling baubles!
  const tryPlaceBauble = (baseY: number, baseAngle: number, s: number, colIdx: number): void => {
    const ballR = 0.064 * s;
    if (isInArchitecturalBand(baseY, ballR + 0.028)) return;

    const r = evalTreeConeRadius(metrics, baseY) + 0.122;
    const angleOffsets = [0, 0.09, -0.09, 0.18, -0.18];
    for (const da of angleOffsets) {
      const a = baseAngle + da;
      const wx = metrics.axisX + Math.sin(a) * r;
      const wz = metrics.axisZ + Math.cos(a) * r;
      if (isInsideSignFront(wx, baseY, wz)) continue;
      if (overlapsOccupied(wx, baseY, wz, ballR, 0.022)) continue;

      dummy.position.set(wx, baseY, wz);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.setScalar(s);
      dummy.updateMatrix();
      baubleMatrices.push(dummy.matrix.clone());
      baubleColors.push(baublePalette[colIdx % baublePalette.length] ?? baublePalette[0]!);

      dummy.position.set(wx, baseY + ballR * 0.94, wz);
      dummy.rotation.set(0, a, 0);
      dummy.scale.setScalar(s);
      dummy.updateMatrix();
      capMatrices.push(dummy.matrix.clone());

      reserveSphere(wx, baseY, wz, ballR + 0.008);
      return;
    }
  };

  const baubleTotal = 220;
  for (let i = 0; i < baubleTotal; i++) {
    const t = i / (baubleTotal - 1);
    const y = THREE.MathUtils.lerp(1.86, 6.26, Math.pow(t, 0.90));
    const a = i * 2.39996 + (rng() - 0.5) * 0.16;
    const s = (0.74 + (1 - t) * 0.50) * (0.86 + rng() * 0.26);
    tryPlaceBauble(y, a, s, i);
  }

  for (let i = 0; i < 64; i++) {
    const inMid = i < 36;
    const y = inMid ? 2.44 + rng() * 0.76 : 1.88 + rng() * 0.20;
    const a = i * 2.39996 + 0.72 + (rng() - 0.5) * 0.22;
    const s = (inMid ? 0.98 : 1.02) * (0.86 + rng() * 0.24);
    tryPlaceBauble(y, a, s, i * 3 + 1);
  }

  // 5d. Gold bead swag chains (placed behind ornaments and skipping any bead trapped inside a bow or bauble!)
  const swagStrands = 12;
  for (let s = 0; s < swagStrands; s++) {
    const startA = (s / swagStrands) * Math.PI * 2;
    for (const dir of [-1, 1]) {
      for (let k = 0; k <= 26; k++) {
        const t = k / 26;
        const y = THREE.MathUtils.lerp(4.62, 6.38, t);
        const r = evalTreeConeRadius(metrics, y) + 0.106;
        const a = startA + dir * t * 1.18;
        const wx = metrics.axisX + Math.sin(a) * r;
        const wz = metrics.axisZ + Math.cos(a) * r;
        if (overlapsOccupied(wx, y, wz, 0.015, 0.008)) continue;
        dummy.position.set(wx, y, wz);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.setScalar(1.0 - t * 0.25);
        dummy.updateMatrix();
        beadMatrices.push(dummy.matrix.clone());
      }
    }
  }

  for (const [beltY, arches, droop, beadScale] of [
    [3.28, 10, 0.18, 1.02],
    [2.13, 12, 0.20, 1.08],
  ] as const) {
    for (let s = 0; s < arches; s++) {
      const a0 = (s / arches) * Math.PI * 2;
      const a1 = ((s + 1) / arches) * Math.PI * 2;
      for (let k = 1; k < 13; k++) {
        const u = k / 13;
        const a = THREE.MathUtils.lerp(a0, a1, u);
        const y = beltY - Math.sin(u * Math.PI) * droop;
        const r = evalTreeConeRadius(metrics, y) + 0.112;
        const wx = metrics.axisX + Math.sin(a) * r;
        const wz = metrics.axisZ + Math.cos(a) * r;
        if (isInsideSignFront(wx, y, wz)) continue;
        if (overlapsOccupied(wx, y, wz, 0.016 * beadScale, 0.012)) continue;
        dummy.position.set(wx, y, wz);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.setScalar(beadScale);
        dummy.updateMatrix();
        beadMatrices.push(dummy.matrix.clone());
      }
    }
  }

  // 5e. Spiral warm micro-bulbs: strictly kept clear of every bow, bauble, teardrop, marquee belt & diamond medallion!
  const spiralBulbs = 280;
  for (let i = 0; i < spiralBulbs; i++) {
    const t = i / (spiralBulbs - 1);
    const y = THREE.MathUtils.lerp(1.86, 6.38, t);
    const bScale = 0.74 + (1 - t) * 0.32;
    const bulbR = 0.026 * bScale;
    if (isInArchitecturalBand(y, bulbR + 0.02)) continue;

    const a = t * Math.PI * 21 + (rng() - 0.5) * 0.16;
    const r = evalTreeConeRadius(metrics, y) + 0.132;
    const wx = metrics.axisX + Math.sin(a) * r;
    const wz = metrics.axisZ + Math.cos(a) * r;
    if (isInsideSignFront(wx, y, wz)) continue;
    if (overlapsOccupied(wx, y, wz, bulbR, 0.020)) continue;

    dummy.position.set(wx, y, wz);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.setScalar(bScale);
    dummy.updateMatrix();
    garlandMatrices.push(dummy.matrix.clone());
    reserveSphere(wx, y, wz, bulbR);
  }

  const addInstanced = (
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    mats: THREE.Matrix4[],
    cols?: THREE.Color[],
  ): void => {
    if (mats.length === 0) return;
    const inst = new THREE.InstancedMesh(geo, mat, mats.length);
    inst.receiveShadow = true;
    for (let i = 0; i < mats.length; i++) {
      inst.setMatrixAt(i, mats[i]!);
      if (cols && cols[i]) inst.setColorAt(i, cols[i]!);
    }
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    group.add(inst);
  };

  addInstanced(bulbGeo, marqueeBulbMat, marqueeMatrices);
  addInstanced(bulbGeo, garlandBulbMat, garlandMatrices);
  addInstanced(beadGeo, brightGoldMat, beadMatrices);
  addInstanced(dropGeo, silverDropMat, dropMatrices);
  addInstanced(bowGeo, bowGoldMat, bowMatrices);
  addInstanced(baubleGeo, baubleMat, baubleMatrices, baubleColors);
  addInstanced(capGeo, goldMat, capMatrices);

  // =========================================================================
  // 6. OPTIONAL FALLBACK CURVED CANVAS SIGN (only used if 3D GLB text fails/omitted)
  // =========================================================================
  let signFrontMat: THREE.MeshStandardMaterial | null = null;
  if (includeFallbackCanvasSign) {
    const signTex = createHappyChristmasSignTextures();
    disposables.push(signTex);

    const signY = 2.81;
    const signR = evalTreeConeRadius(metrics, signY) + 0.185;
    const signArcRad = 1.24;
    const signGeo = new THREE.CylinderGeometry(
      signR - 0.08,
      signR + 0.08,
      0.84,
      28,
      1,
      true,
      -signArcRad * 0.5,
      signArcRad,
    );
    geometries.push(signGeo);

    signFrontMat = new THREE.MeshStandardMaterial({
      map: signTex.colorMap,
      emissive: new THREE.Color('#ffe09e'),
      emissiveMap: signTex.emissiveMap,
      emissiveIntensity: 0.06,
      alphaMap: signTex.alphaMap,
      alphaTest: 0.32,
      roughness: 0.24,
      metalness: 0.35,
      side: THREE.DoubleSide,
      envMapIntensity: 1.35,
    });
    patchGlbMaterialWithHolidayEffects(signFrontMat, uniforms, {
      enableSnow: true,
      enableTextureLights: false,
      snowStrength: 0.28,
      cacheKey: 'proc-sign-t2-v2',
      materialRole: 'text',
    });
    materials.push(signFrontMat);

    const signMesh = new THREE.Mesh(signGeo, signFrontMat);
    signMesh.position.set(metrics.axisX, signY, metrics.axisZ);
    group.add(signMesh);
  }

  let triangleCount = 0;
  group.traverse((obj) => {
    if (obj instanceof THREE.InstancedMesh) {
      const geo = obj.geometry as THREE.BufferGeometry;
      const per = Math.round((geo.index?.count ?? geo.attributes.position?.count ?? 0) / 3);
      triangleCount += per * obj.count;
    } else if (obj instanceof THREE.Mesh) {
      const geo = obj.geometry as THREE.BufferGeometry;
      triangleCount += Math.round((geo.index?.count ?? geo.attributes.position?.count ?? 0) / 3);
    }
  });

  return {
    group,
    garlandBulbMat,
    marqueeBulbMat,
    starMetalMat,
    signFrontMat,
    triangleCount,
    bulbCount: marqueeMatrices.length + garlandMatrices.length,
    dispose() {
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
      for (const d of disposables) d.dispose();
    },
  };
}
