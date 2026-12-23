import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { SnowPatchId } from '../../engine/types';
import {
  patchGlbMaterialWithHolidayEffects,
  type GlbEffectUniforms,
} from '../glbShaders';
import { createPineNeedlesMaps } from './proceduralTextures';

export type FoliagePrototypeMode = 'a1' | 'a2' | 'a3';

export interface TreeConeMetrics {
  readonly axisX: number;
  readonly axisZ: number;
  readonly baseY: number;
  readonly topY: number;
  readonly baseRadius: number;
  readonly topRadius: number;
}

export function evalTreeConeRadius(metrics: TreeConeMetrics, y: number): number {
  const t = Math.max(0, Math.min(1, (y - metrics.baseY) / Math.max(0.001, metrics.topY - metrics.baseY)));
  // Subtle organic bough fullness curve matching the measured original tree profile
  const linear = THREE.MathUtils.lerp(metrics.baseRadius, metrics.topRadius, t);
  const tierRipple = Math.sin(t * Math.PI * 10) * 0.025 * (1 - t * 0.65);
  return Math.max(0.08, linear + tierRipple);
}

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
 * Builds a single multi-frond 3D volumetric spruce bough (A1 & A3 structural base):
 * central tapered shoot + 4 angled side sub-shoots merged into 1 compact geometry (~38 tris).
 */
function buildVolumetricBoughGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];

  const addShoot = (
    radius: number,
    length: number,
    pos: [number, number, number],
    rot: [number, number, number],
  ): void => {
    const g = new THREE.ConeGeometry(radius, length, 5, 1);
    g.translate(0, length * 0.5, 0);
    g.rotateX(rot[0]);
    g.rotateY(rot[1]);
    g.rotateZ(rot[2]);
    g.translate(pos[0], pos[1], pos[2]);
    parts.push(g);
  };

  // Central drooping spruce shoot (+Z points outward from tree trunk)
  addShoot(0.072, 0.34, [0, 0, 0], [Math.PI * 0.54, 0, 0]);
  // Flanking secondary sprays creating a plush, fanned evergreen silhouette
  addShoot(0.056, 0.25, [0.025, 0.01, 0.06], [Math.PI * 0.5, 0.52, -0.14]);
  addShoot(0.056, 0.25, [-0.025, 0.01, 0.06], [Math.PI * 0.5, -0.52, 0.14]);
  addShoot(0.044, 0.18, [0.018, 0.028, 0.14], [Math.PI * 0.44, 0.38, -0.08]);
  addShoot(0.044, 0.18, [-0.018, 0.028, 0.14], [Math.PI * 0.44, -0.38, 0.08]);

  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  if (!merged) {
    return new THREE.ConeGeometry(0.07, 0.3, 5, 1);
  }
  merged.computeVertexNormals();
  return merged;
}

/**
 * Builds a single crossed 3-card curved pine sprig cluster (A2 & A3 feathery outer silhouette):
 * top surfaces strictly face +Y (upward) so sky light, specular highlights, and world-normal snow
 * catch naturally on every needle sprig!
 */
export function buildFeatherySprigCardGeometry(scale = 1.0): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];

  const makeCard = (rollRad: number, pitchRad: number, width: number, length: number, yOff: number): void => {
    const w = width * scale;
    const l = length * scale;
    const g = new THREE.PlaneGeometry(w, l, 2, 3);
    const pos = g.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i) + l * 0.5; // stem base at y=0, tip at y=length
      const t = y / Math.max(0.001, l);
      // Rotate 180 deg in XY (-x, -y) to preserve CCW triangle winding (det = +1) so rotateX(-PI/2)
      // grows sprigs outward along +Z while keeping front normals strictly upward (+Y) and gl_FrontFacing = true!
      const archUp = -t * t * l * 0.14 + (1 - Math.abs(x) / Math.max(0.001, w * 0.5)) * 0.035 * scale;
      pos.setXYZ(i, -x, -y, archUp);
    }
    // Rotate -90 deg around X: (x, -y, z) -> (x, z, +y) => normal faces +Y, stem grows outward along +Z!
    g.rotateX(-Math.PI * 0.5 + pitchRad);
    g.rotateZ(rollRad);
    g.translate(0, yOff * scale, 0);
    g.computeVertexNormals();
    parts.push(g);
  };

  makeCard(0, 0.14, 0.35, 0.35, 0.012);
  makeCard(0.46, 0.22, 0.29, 0.31, 0.0);
  makeCard(-0.46, 0.22, 0.29, 0.31, 0.0);

  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  if (!merged) {
    return new THREE.PlaneGeometry(0.32 * scale, 0.34 * scale);
  }
  return merged;
}

export interface ProceduralFoliageResult {
  readonly group: THREE.Group;
  readonly sharedNeedleMaterial: THREE.MeshStandardMaterial | null;
  readonly sharedSprigGeometry: THREE.BufferGeometry | null;
  readonly triangleCount: number;
  readonly instanceCount: number;
  dispose(): void;
}

const SNOW_BANDS: readonly { readonly id: SnowPatchId; readonly minY: number; readonly maxY: number }[] = [
  { id: 'crown_top', minY: 5.8, maxY: 6.8 },
  { id: 'crown_upper_left', minY: 4.5, maxY: 5.8 },
  { id: 'crown_upper_right', minY: 4.5, maxY: 5.8 },
  { id: 'medallion_ledge', minY: 3.6, maxY: 4.5 },
  { id: 'belt_top_rim', minY: 3.15, maxY: 3.65 },
  { id: 'sign_ridge', minY: 2.55, maxY: 3.15 },
  { id: 'belt_bottom_rim', minY: 2.1, maxY: 2.6 },
  { id: 'skirt_eaves', minY: 1.55, maxY: 2.15 },
];

/**
 * Builds the procedural Nordmann spruce canopy according to the chosen Experiment A mode:
 * - `a1`: Pure 3D volumetric multi-frond boughs (zero alpha textures)
 * - `a2`: Procedural 512x512 pine needle alpha+normal crossed card clusters
 * - `a3`: Hybrid flagship (deep volumetric boughs for mass & shadow + outer feathery needle cards)
 */
export function buildProceduralFoliageCanopy(
  mode: FoliagePrototypeMode,
  metrics: TreeConeMetrics,
  uniforms: GlbEffectUniforms,
  depthMaterial: THREE.MeshDepthMaterial,
  snowBuckets: Map<SnowPatchId, THREE.Vector3[]>,
): ProceduralFoliageResult {
  const group = new THREE.Group();
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const disposables: Array<{ dispose(): void }> = [];
  const rng = createRng(20261224);

  // 1. Deep shaded interior evergreen core rests cleanly on top of the hollow pavilion ceiling (y = 1.44)
  // so the open colonnade underneath remains 100% hollow & see-through!
  const coreBottomY = 1.44;
  const coreH = metrics.topY - coreBottomY;
  const coreGeo = new THREE.ConeGeometry(metrics.baseRadius * 1.02, coreH, 36, 18, false);
  coreGeo.translate(0, coreBottomY + coreH * 0.5, 0);
  const corePos = coreGeo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < corePos.count; i++) {
    const y = corePos.getY(i);
    const x = corePos.getX(i);
    const z = corePos.getZ(i);
    const r = Math.hypot(x, z);
    if (r > 1e-4) {
      const clampedY = Math.max(metrics.baseY, y);
      const baseR = evalTreeConeRadius(metrics, clampedY) * 0.82;
      const noise = 1 + Math.sin(y * 14 + Math.atan2(z, x) * 7) * 0.025;
      const s = (baseR * noise) / r;
      corePos.setX(i, x * s);
      corePos.setZ(i, z * s);
    }
  }
  coreGeo.computeVertexNormals();
  geometries.push(coreGeo);

  const coreMat = new THREE.MeshStandardMaterial({
    color: '#0e2418',
    roughness: 0.92,
    metalness: 0.02,
    envMapIntensity: 0.45,
  });
  patchGlbMaterialWithHolidayEffects(coreMat, uniforms, {
    enableSnow: true,
    enableTextureLights: false,
    snowStrength: 0.55,
    cacheKey: 'proc-tree-core-v1',
    materialRole: 'ornament',
  });
  materials.push(coreMat);

  const coreMesh = new THREE.Mesh(coreGeo, coreMat);
  coreMesh.position.set(metrics.axisX, 0, metrics.axisZ);
  coreMesh.castShadow = true;
  coreMesh.receiveShadow = true;
  coreMesh.customDepthMaterial = depthMaterial;
  group.add(coreMesh);

  let totalTris = Math.round((coreGeo.index?.count ?? coreGeo.attributes.position!.count) / 3);
  let totalInstances = 0;
  let sharedNeedleMaterial: THREE.MeshStandardMaterial | null = null;
  let sharedSprigGeometry: THREE.BufferGeometry | null = null;

  const sprucePalette = [
    new THREE.Color('#27543a'),
    new THREE.Color('#2f6345'),
    new THREE.Color('#214a32'),
    new THREE.Color('#366e4d'),
    new THREE.Color('#2a5b3e'),
    new THREE.Color('#3b7653'),
  ];

  const recordSnowSample = (wx: number, wy: number, wz: number): void => {
    for (const band of SNOW_BANDS) {
      if (wy < band.minY || wy > band.maxY) continue;
      if (band.id === 'crown_upper_left' && wx > metrics.axisX) continue;
      if (band.id === 'crown_upper_right' && wx <= metrics.axisX) continue;
      const arr = snowBuckets.get(band.id);
      if (arr && arr.length < 95) {
        arr.push(new THREE.Vector3(wx, wy, wz));
      }
      break;
    }
  };

  const populateRingedInstances = (
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    tierCount: number,
    radialOffset: number,
    densityPerMeter: number,
    scaleRange: readonly [number, number],
    droopBase: number,
    castShadow: boolean,
    sampleSnow: boolean,
  ): void => {
    const matrices: THREE.Matrix4[] = [];
    const colors: THREE.Color[] = [];
    const dummy = new THREE.Object3D();

    for (let tier = 0; tier < tierCount; tier++) {
      const t = tier / Math.max(1, tierCount - 1);
      // Start outer boughs cleanly above the side baroque plaques (y >= 1.66) so needles never poke through plaques
      const y = THREE.MathUtils.lerp(metrics.baseY + 0.14, metrics.topY - 0.08, t);
      const r = evalTreeConeRadius(metrics, y) + radialOffset;
      const circumference = 2 * Math.PI * Math.max(0.14, r);
      const countInTier = Math.max(7, Math.round(circumference * densityPerMeter));
      const tierPhase = tier * 2.39996;

      for (let i = 0; i < countInTier; i++) {
        const angle = tierPhase + (i / countInTier) * Math.PI * 2 + (rng() - 0.5) * 0.14;
        const yJitter = (rng() - 0.5) * 0.075;
        const py = Math.max(metrics.baseY + 0.12, Math.min(metrics.topY - 0.04, y + yJitter));
        const pr = evalTreeConeRadius(metrics, py) + radialOffset + (rng() - 0.5) * 0.045;
        const wx = metrics.axisX + Math.sin(angle) * pr;
        const wz = metrics.axisZ + Math.cos(angle) * pr;

        const baseScale = THREE.MathUtils.lerp(scaleRange[1], scaleRange[0], t * 0.78);
        const s = baseScale * (0.82 + rng() * 0.36);

        dummy.position.set(wx, py, wz);
        // Orient +Z outward from tree axis, with realistic downward droop near base & upward lift near apex
        dummy.rotation.set(0, angle, 0);
        const pitch = droopBase * (1 - t * 0.65) + (rng() - 0.5) * 0.24;
        dummy.rotateX(pitch);
        dummy.rotateZ((rng() - 0.5) * 0.35);
        dummy.scale.set(s * (0.9 + rng() * 0.22), s * (0.88 + rng() * 0.24), s);
        dummy.updateMatrix();

        matrices.push(dummy.matrix.clone());
        const baseCol = sprucePalette[Math.floor(rng() * sprucePalette.length)] ?? sprucePalette[0]!;
        const shade = 0.84 + t * 0.22 + (rng() - 0.5) * 0.14;
        colors.push(baseCol.clone().multiplyScalar(shade));

        if (sampleSnow && (i & 3) === 0) {
          recordSnowSample(wx + Math.sin(angle) * 0.14, py + 0.04, wz + Math.cos(angle) * 0.14);
        }
      }
    }

    const inst = new THREE.InstancedMesh(geo, mat, matrices.length);
    inst.castShadow = castShadow;
    inst.receiveShadow = true;
    if (castShadow) {
      inst.customDepthMaterial = depthMaterial;
    }
    for (let i = 0; i < matrices.length; i++) {
      inst.setMatrixAt(i, matrices[i]!);
      inst.setColorAt(i, colors[i]!);
    }
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    group.add(inst);

    const primTris = Math.round((geo.index?.count ?? geo.attributes.position!.count) / 3);
    totalTris += primTris * matrices.length;
    totalInstances += matrices.length;
  };

  if (mode === 'a1' || mode === 'a3') {
    const boughGeo = buildVolumetricBoughGeometry();
    geometries.push(boughGeo);

    const boughMat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      roughness: 0.84,
      metalness: 0.02,
      envMapIntensity: 0.65,
    });
    patchGlbMaterialWithHolidayEffects(boughMat, uniforms, {
      enableSnow: true,
      enableTextureLights: false,
      snowStrength: mode === 'a1' ? 0.96 : 0.86,
      cacheKey: `proc-foliage-volumetric-${mode}-v1`,
      materialRole: 'ornament',
    });
    materials.push(boughMat);

    const isPureA1 = mode === 'a1';
    populateRingedInstances(
      boughGeo,
      boughMat,
      isPureA1 ? 38 : 26,
      isPureA1 ? -0.24 : -0.27,
      isPureA1 ? 15.5 : 10.5,
      isPureA1 ? [0.58, 1.05] : [0.54, 0.96],
      0.16,
      false,
      isPureA1,
    );
  }

  if (mode === 'a2' || mode === 'a3') {
    const needleMaps = createPineNeedlesMaps();
    disposables.push(needleMaps);

    const cardGeo = buildFeatherySprigCardGeometry();
    geometries.push(cardGeo);
    sharedSprigGeometry = cardGeo;

    const cardMat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      map: needleMaps.colorMap,
      normalMap: needleMaps.normalMap,
      normalScale: new THREE.Vector2(1.12, 1.12),
      alphaTest: 0.38,
      side: THREE.DoubleSide,
      roughness: 0.72,
      metalness: 0.02,
      envMapIntensity: 0.90,
    });
    patchGlbMaterialWithHolidayEffects(cardMat, uniforms, {
      enableSnow: true,
      enableTextureLights: false,
      snowStrength: 0.94,
      cacheKey: `proc-foliage-cards-${mode}-v4`,
      materialRole: 'foliage-cards',
    });
    materials.push(cardMat);
    sharedNeedleMaterial = cardMat;

    const isPureA2 = mode === 'a2';
    populateRingedInstances(
      cardGeo,
      cardMat,
      isPureA2 ? 44 : 32,
      isPureA2 ? -0.17 : -0.18,
      isPureA2 ? 16.5 : 11.5,
      isPureA2 ? [0.60, 0.98] : [0.54, 0.92],
      0.16,
      false,
      true,
    );
  }

  return {
    group,
    sharedNeedleMaterial,
    sharedSprigGeometry,
    triangleCount: totalTris,
    instanceCount: totalInstances,
    dispose() {
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
      for (const d of disposables) d.dispose();
    },
  };
}
