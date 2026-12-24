import * as THREE from 'three';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import type { SnowPatchId } from '../engine/types';
import {
  createGlbEffectUniforms,
  createHolidayDepthMaterial,
  patchGlbMaterialWithHolidayEffects,
  patchMaterialWithStardustDissolve,
  type GlbEffectUniforms,
} from './glbShaders';
import type { HolidayMaterialPalette } from './materials';
import { createSoftParticleSprite } from './textures';

function upgradeToPhysicalMaterial(
  src: THREE.MeshStandardMaterial,
  extra: THREE.MeshPhysicalMaterialParameters,
): THREE.MeshPhysicalMaterial {
  const phys = new THREE.MeshPhysicalMaterial({
    name: src.name,
    color: src.color.clone(),
    map: src.map,
    normalMap: src.normalMap,
    normalScale: src.normalScale.clone(),
    roughnessMap: src.roughnessMap,
    metalnessMap: src.metalnessMap,
    aoMap: src.aoMap,
    aoMapIntensity: src.aoMapIntensity,
    emissive: src.emissive.clone(),
    emissiveMap: src.emissiveMap,
    emissiveIntensity: src.emissiveIntensity,
    roughness: src.roughness,
    metalness: src.metalness,
    side: src.side,
    transparent: src.transparent,
    opacity: src.opacity,
    alphaTest: src.alphaTest,
    ...extra,
  });
  src.dispose();
  return phys;
}

export function createContactAoTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(size / 2, size / 2, 4, size / 2, size / 2, size / 2);
    grad.addColorStop(0.0, 'rgba(8, 12, 24, 0.56)');
    grad.addColorStop(0.48, 'rgba(10, 15, 28, 0.32)');
    grad.addColorStop(0.8, 'rgba(10, 15, 28, 0.08)');
    grad.addColorStop(1.0, 'rgba(10, 15, 28, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createGroundBounceTexture(): THREE.DataTexture {
  // Pure-math warm radial light-bounce DataTexture (immune to iOS 2D canvas gradient noise)
  const size = 256;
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
        a = 0.72 * Math.exp(-r2 * 2.8) * edge * edge;
      }
      const r = Math.min(1, Math.sqrt(r2));
      const idx = (y * size + x) * 4;
      data[idx] = Math.round(255 - r * 11);
      data[idx + 1] = Math.round(206 - r * 48);
      data[idx + 2] = Math.round(126 - r * 52);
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

/**
 * Builds a continuous 3D sculpted polar snowfield mesh with wind-blown snowdrifts,
 * soft brass-collar rim pillowing, and smooth clearance under the tree & giant bear footprints.
 */
export function buildSculptedSnowfieldGeometry(
  radius = 4.41,
  radialSegs = 112,
  ringSegs = 40,
): THREE.BufferGeometry {
  const smoothstep = (e0: number, e1: number, x: number): number => {
    const t = Math.max(0, Math.min(1, (x - e0) / Math.max(1e-6, e1 - e0)));
    return t * t * (3 - 2 * t);
  };

  const evalHeight = (x: number, z: number): number => {
    const r = Math.hypot(x, z);
    if (r >= radius) return 0;

    // Expressive, sculpted winter snowdrifts (rolling dunes + wind-carved sastrugi ridges + soft pillows)
    const w1 = Math.sin(x * 0.78 + z * 0.48 + 0.5) * Math.cos(z * 0.68 - x * 0.36 + 0.3);
    const w2 = Math.sin(x * 1.55 - z * 1.22 + 1.4) * 0.55;
    const w3 = Math.cos(x * 2.85 + z * 2.35 + 0.4) * 0.26;
    const w4 = Math.sin(x * 5.2 - z * 4.4) * 0.08;
    let h = 0.145 + w1 * 0.105 + w2 * 0.056 + w3 * 0.024 + w4 * 0.012;

    // Lush pillowy outer snowbank framing the diorama perimeter, softly curling down to the brass rim
    const outerBank = smoothstep(2.35, 3.65, r) * (1 - smoothstep(3.88, radius, r));
    h += outerBank * 0.125;
    // Extra gentle foreground & flank snowdrifts visible right from the hero front view
    const frontLeftDrift = Math.exp(-((x + 2.65) * (x + 2.65) * 0.45 + (z - 2.05) * (z - 2.05) * 0.55)) * 0.18;
    const frontRightDrift = Math.exp(-((x - 1.15) * (x - 1.15) * 0.52 + (z - 2.75) * (z - 2.75) * 0.62)) * 0.16;
    const backRightDrift = Math.exp(-((x - 2.85) * (x - 2.85) * 0.42 + (z + 1.35) * (z + 1.35) * 0.48)) * 0.22;
    const backLeftDrift = Math.exp(-((x + 2.85) * (x + 2.85) * 0.42 + (z + 1.75) * (z + 1.75) * 0.48)) * 0.21;
    h += frontLeftDrift + frontRightDrift + backRightDrift + backLeftDrift;

    const rimTaper = 1 - smoothstep(radius - 0.36, radius, r);
    h *= rimTaper;

    // Smooth clearance pads under the concentric tree pavilion/mini-trees and giant bear gift box
    const dTree = Math.hypot((x + 0.88) / 2.28, (z + 0.30) / 2.22);
    const treeClear = smoothstep(0.72, 1.24, dTree);
    const dArchApron = Math.hypot((x + 0.88) / 1.25, (z - 0.95) / 0.95);
    const archClear = smoothstep(0.70, 1.20, dArchApron);
    const dBear = Math.hypot((x - 1.72) / 1.02, (z - 0.88) / 0.96);
    const bearClear = smoothstep(0.68, 1.24, dBear);
    const clearMask = treeClear * archClear * bearClear;

    return 0.004 * rimTaper + Math.max(0, h) * clearMask;
  };

  const vertCount = (ringSegs + 1) * (radialSegs + 1);
  const positions = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const inv2R = 1 / (2 * radius);

  let ptr = 0;
  let uvPtr = 0;
  for (let j = 0; j <= ringSegs; j++) {
    const r = (j / ringSegs) * radius;
    for (let i = 0; i <= radialSegs; i++) {
      const a = (i / radialSegs) * Math.PI * 2;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      const y = evalHeight(x, z);
      positions[ptr++] = x;
      positions[ptr++] = y;
      positions[ptr++] = z;
      uvs[uvPtr++] = x * inv2R + 0.5;
      uvs[uvPtr++] = z * inv2R + 0.5;
    }
  }

  const indices: number[] = [];
  const stride = radialSegs + 1;
  for (let j = 0; j < ringSegs; j++) {
    for (let i = 0; i < radialSegs; i++) {
      const a = j * stride + i;
      const b = a + 1;
      const c = (j + 1) * stride + i;
      const d = c + 1;
      // Counter-clockwise when viewed from +Y so vertex normals face strictly upward
      indices.push(a, b, c);
      indices.push(b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

export interface GlbSceneAssetUrls {
  readonly treeUrl: string;
  readonly archBearUrl: string;
  readonly giantBearUrl: string;
  readonly textSignUrl?: string;
  readonly isMobile: boolean;
}

export interface GlbTreeAssembly {
  readonly root: THREE.Group;
  readonly modelRoot: THREE.Group;
  readonly uniforms: GlbEffectUniforms;
  readonly starHaloGroup: THREE.Group;
  readonly starCoreMat: THREE.MeshBasicMaterial;
  readonly starRayMat: THREE.MeshBasicMaterial;
  readonly starSpriteMat: THREE.SpriteMaterial;
  readonly textFrontMaterial: THREE.MeshStandardMaterial | null;
  readonly textSideMaterial: THREE.MeshStandardMaterial | null;
  readonly snappedGarlandBulbsMat: THREE.MeshStandardMaterial;
  readonly snappedMarqueeBulbsMat: THREE.MeshStandardMaterial;
  readonly pavilionBulbsMat?: THREE.MeshStandardMaterial;
  readonly starBodyMat?: THREE.MeshStandardMaterial;
  readonly groundBounceMat: THREE.MeshBasicMaterial;
  readonly archPointLight: THREE.PointLight;
  readonly treeWarmFillLight: THREE.PointLight;
  readonly coreGlowLight: THREE.PointLight;
  readonly starPointLight: THREE.PointLight;
  readonly snowSurfaceSamples: ReadonlyMap<SnowPatchId, readonly THREE.Vector3[]>;
  readonly landmarks: {
    readonly treeAxisX: number;
    readonly treeAxisZ: number;
    readonly treeHeight: number;
    readonly starCenter: THREE.Vector3;
    readonly signCenter: THREE.Vector3;
    readonly archCenter: THREE.Vector3;
    readonly bearCenter: THREE.Vector3;
  };
  readonly stats: {
    readonly totalTriangles: number;
    readonly snappedBulbCount: number;
    readonly snowSampleCount: number;
    readonly proceduralBuildMs?: number;
  };
  updateAnimatedProps?(
    elapsedSec: number,
    litProgress: number,
    nightProgress: number,
    dtSec?: number,
  ): void;
  dispose(): void;
}

const SNOW_BAND_HEIGHT_RANGES: readonly {
  readonly id: SnowPatchId;
  readonly minY: number;
  readonly maxY: number;
  readonly bearOnly?: boolean;
}[] = [
  { id: 'star_cap', minY: 7.0, maxY: 8.2 },
  { id: 'crown_top', minY: 5.8, maxY: 7.0 },
  { id: 'crown_upper_left', minY: 4.5, maxY: 5.8 },
  { id: 'crown_upper_right', minY: 4.5, maxY: 5.8 },
  { id: 'medallion_ledge', minY: 3.6, maxY: 4.5 },
  { id: 'belt_top_rim', minY: 3.15, maxY: 3.65 },
  { id: 'sign_ridge', minY: 2.55, maxY: 3.15 },
  { id: 'belt_bottom_rim', minY: 2.1, maxY: 2.6 },
  { id: 'skirt_eaves', minY: 1.55, maxY: 2.15 },
  { id: 'pavilion_roof', minY: 1.05, maxY: 1.65 },
  { id: 'side_wings', minY: 0.35, maxY: 1.15 },
  { id: 'bear_hat_box', minY: 0.55, maxY: 2.65, bearOnly: true },
];

function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function yieldToNextFrame(): Promise<void> {
  return new Promise((resolve) => window.requestAnimationFrame(() => resolve()));
}

/**
 * Appends real upward-facing 3D triangle centroids from a mesh into the snow surface sample buckets.
 * Time-sliced at ~10ms per frame so the top-down gift-wrapping animation stays silky during load.
 */
async function appendUpwardSurfacePoints(
  mesh: THREE.Mesh,
  buckets: Map<SnowPatchId, THREE.Vector3[]>,
  forceBearBucket: boolean,
): Promise<number> {
  const geo = mesh.geometry;
  const posAttr = geo.attributes.position;
  if (!posAttr) return 0;

  mesh.updateWorldMatrix(true, false);
  const worldMat = mesh.matrixWorld;
  const idxAttr = geo.index;
  const triCount = idxAttr ? Math.floor(idxAttr.count / 3) : Math.floor(posAttr.count / 3);
  const stride = Math.max(1, Math.floor(triCount / (forceBearBucket ? 8000 : 26000)));

  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const nrm = new THREE.Vector3();
  const centroid = new THREE.Vector3();
  const maxPerBucket = 95;
  let added = 0;
  let sliceStart = performance.now();
  let iter = 0;

  for (let t = 0; t < triCount; t += stride) {
    if ((++iter & 2047) === 0 && performance.now() - sliceStart >= 10) {
      await yieldToNextFrame();
      sliceStart = performance.now();
    }
    const i0 = idxAttr ? idxAttr.getX(t * 3) : t * 3;
    const i1 = idxAttr ? idxAttr.getX(t * 3 + 1) : t * 3 + 1;
    const i2 = idxAttr ? idxAttr.getX(t * 3 + 2) : t * 3 + 2;

    a.fromBufferAttribute(posAttr, i0).applyMatrix4(worldMat);
    b.fromBufferAttribute(posAttr, i1).applyMatrix4(worldMat);
    c.fromBufferAttribute(posAttr, i2).applyMatrix4(worldMat);

    ab.subVectors(b, a);
    ac.subVectors(c, a);
    nrm.crossVectors(ab, ac).normalize();

    if (nrm.y < 0.42) continue;

    centroid.copy(a).add(b).add(c).multiplyScalar(1 / 3);
    const isBear = forceBearBucket;

    for (const spec of SNOW_BAND_HEIGHT_RANGES) {
      if (spec.bearOnly ? !isBear : isBear) continue;
      if (centroid.y < spec.minY || centroid.y > spec.maxY) continue;
      if (spec.id === 'crown_upper_left' && centroid.x > -0.88) continue;
      if (spec.id === 'crown_upper_right' && centroid.x <= -0.88) continue;

      const arr = buckets.get(spec.id);
      if (arr && arr.length < maxPerBucket) {
        arr.push(centroid.clone());
        added++;
      }
      break;
    }
  }

  return added;
}

/**
 * Raycasts radially inward onto the real GLB tree cone using a local-space Y-band spatial index
 * (transforming each ray into mesh-local space avoids ~1.5M per-vertex matrix multiplies) and
 * time-slices at ~10ms per frame so loading animations never stutter on desktop or mobile.
 */
async function buildSurfaceSnapped3DBulbs(
  bodyMesh: THREE.Mesh,
  treeAxisX: number,
  treeAxisZ: number,
  treeHeight: number,
  signBox: THREE.Box3,
  uniforms: GlbEffectUniforms,
  geometries: THREE.BufferGeometry[],
  materials: THREE.Material[],
): Promise<{
  readonly group: THREE.Group;
  readonly garlandMat: THREE.MeshStandardMaterial;
  readonly marqueeMat: THREE.MeshStandardMaterial;
  readonly count: number;
}> {
  const rng = createRng(20261217);
  const group = new THREE.Group();
  const dummy = new THREE.Object3D();

  const marqueeMatrices: THREE.Matrix4[] = [];
  const garlandMatrices: THREE.Matrix4[] = [];

  bodyMesh.updateWorldMatrix(true, false);
  const geo = bodyMesh.geometry;
  const posAttr = geo.attributes.position;
  const idxAttr = geo.index;
  const worldMat = bodyMesh.matrixWorld;
  const invWorldMat = worldMat.clone().invert();
  const wm = worldMat.elements;
  const m1 = wm[1]!;
  const m5 = wm[5]!;
  const m9 = wm[9]!;
  const m13 = wm[13]!;
  const triCount = posAttr
    ? idxAttr
      ? Math.floor(idxAttr.count / 3)
      : Math.floor(posAttr.count / 3)
    : 0;

  const minBandY = 1.6;
  const maxBandY = Math.max(minBandY + 0.5, treeHeight * 0.9);
  const bucketH = 0.25;
  const bucketCount = Math.ceil((maxBandY - minBandY) / bucketH) + 1;
  const yBuckets: number[][] = Array.from({ length: bucketCount }, () => []);

  const vA = new THREE.Vector3();
  const vB = new THREE.Vector3();
  const vC = new THREE.Vector3();

  let sliceStart = performance.now();
  if (posAttr) {
    for (let t = 0; t < triCount; t++) {
      if ((t & 4095) === 0 && t > 0 && performance.now() - sliceStart >= 10) {
        await yieldToNextFrame();
        sliceStart = performance.now();
      }
      const i0 = idxAttr ? idxAttr.getX(t * 3) : t * 3;
      const i1 = idxAttr ? idxAttr.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = idxAttr ? idxAttr.getX(t * 3 + 2) : t * 3 + 2;

      const y0 = m1 * posAttr.getX(i0) + m5 * posAttr.getY(i0) + m9 * posAttr.getZ(i0) + m13;
      const y1 = m1 * posAttr.getX(i1) + m5 * posAttr.getY(i1) + m9 * posAttr.getZ(i1) + m13;
      const y2 = m1 * posAttr.getX(i2) + m5 * posAttr.getY(i2) + m9 * posAttr.getZ(i2) + m13;

      const triMinY = Math.min(y0, y1, y2);
      const triMaxY = Math.max(y0, y1, y2);
      if (triMaxY < minBandY || triMinY > maxBandY) continue;

      const b0 = Math.max(0, Math.floor((triMinY - minBandY) / bucketH));
      const b1 = Math.min(bucketCount - 1, Math.floor((triMaxY - minBandY) / bucketH));
      for (let b = b0; b <= b1; b++) {
        yBuckets[b]!.push(t);
      }
    }
  }

  const ray = new THREE.Ray();
  const hitCandidate = new THREE.Vector3();
  const closestPt = new THREE.Vector3();

  const probeSurface = (
    y: number,
    angle: number,
    outwardOffset: number,
  ): { readonly x: number; readonly y: number; readonly z: number; readonly sinA: number; readonly cosA: number } | null => {
    if (!posAttr) return null;
    const bIdx = Math.floor((y - minBandY) / bucketH);
    if (bIdx < 0 || bIdx >= bucketCount) return null;
    const bucket = yBuckets[bIdx];
    if (!bucket || bucket.length === 0) return null;

    const outerR = 3.2;
    const sinA = Math.sin(angle);
    const cosA = Math.cos(angle);
    ray.origin.set(treeAxisX + sinA * outerR, y, treeAxisZ + cosA * outerR);
    ray.direction.set(-sinA, 0, -cosA);
    ray.applyMatrix4(invWorldMat);

    let bestDistSq = Infinity;
    for (let k = 0; k < bucket.length; k++) {
      const t = bucket[k]!;
      const i0 = idxAttr ? idxAttr.getX(t * 3) : t * 3;
      const i1 = idxAttr ? idxAttr.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = idxAttr ? idxAttr.getX(t * 3 + 2) : t * 3 + 2;

      vA.fromBufferAttribute(posAttr, i0);
      vB.fromBufferAttribute(posAttr, i1);
      vC.fromBufferAttribute(posAttr, i2);

      if (ray.intersectTriangle(vA, vB, vC, true, hitCandidate)) {
        const dSq = ray.origin.distanceToSquared(hitCandidate);
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          closestPt.copy(hitCandidate);
        }
      }
    }
    if (!Number.isFinite(bestDistSq)) return null;

    const pt = closestPt.applyMatrix4(worldMat);
    // Skip points too far from the tree axis (e.g. hitting the giant right-side bear box)
    const radial = Math.hypot(pt.x - treeAxisX, pt.z - treeAxisZ);
    const maxAllowedR = (1 - Math.min(1, y / treeHeight)) * 2.2 + 0.35;
    if (radial > maxAllowedR || radial < 0.08) return null;

    // Avoid occluding the sculpted 3D Happy Christmas letters directly
    if (
      pt.x > signBox.min.x - 0.06 &&
      pt.x < signBox.max.x + 0.06 &&
      pt.y > signBox.min.y - 0.04 &&
      pt.y < signBox.max.y + 0.04 &&
      pt.z > signBox.min.z - 0.1
    ) {
      return null;
    }

    return {
      x: pt.x + sinA * outwardOffset,
      y: pt.y,
      z: pt.z + cosA * outwardOffset,
      sinA,
      cosA,
    };
  };

  const probeBulb = (y: number, angle: number, targetList: THREE.Matrix4[], scale: number): void => {
    const hit = probeSurface(y, angle, 0.028);
    if (!hit) return;
    dummy.position.set(hit.x, hit.y, hit.z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.setScalar(scale);
    dummy.updateMatrix();
    targetList.push(dummy.matrix.clone());
  };

  // 1. Upper & lower marquee ring bulbs neatly framing the real HappyChristmas_3D box
  const upperRingY = Math.min(treeHeight * 0.56, signBox.max.y + 0.14);
  const lowerRingY = Math.max(1.85, signBox.min.y - 0.14);
  for (let i = 0; i < 26; i++) {
    const a = (i / 26) * Math.PI * 2;
    probeBulb(upperRingY, a, marqueeMatrices, 1.05);
  }
  for (let i = 0; i < 30; i++) {
    const a = (i / 30) * Math.PI * 2;
    probeBulb(lowerRingY, a, marqueeMatrices, 1.12);
  }

  // 2. Spiral evergreen micro-bulbs draped cleanly across upper & lower foliage tiers
  if (performance.now() - sliceStart >= 10) {
    await yieldToNextFrame();
    sliceStart = performance.now();
  }
  const spiralCount = 68;
  for (let i = 0; i < spiralCount; i++) {
    if ((i & 15) === 15 && performance.now() - sliceStart >= 10) {
      await yieldToNextFrame();
      sliceStart = performance.now();
    }
    const t = i / (spiralCount - 1);
    const y = 1.95 + t * (treeHeight * 0.85 - 1.95);
    const a = t * Math.PI * 11 + (rng() - 0.5) * 0.22;
    probeBulb(y, a, garlandMatrices, 0.72 + (1 - t) * 0.28);
  }

  // 3. Real 3D blown-glass ornaments + tiny brass hanging caps snapped onto outer evergreen boughs
  if (performance.now() - sliceStart >= 10) {
    await yieldToNextFrame();
    sliceStart = performance.now();
  }
  const baubleMatrices: THREE.Matrix4[] = [];
  const baubleCapMatrices: THREE.Matrix4[] = [];
  const baublePalette = [
    new THREE.Color('#c81e2b'), // ruby crimson
    new THREE.Color('#e6bd64'), // champagne gold
    new THREE.Color('#f2ece0'), // frost pearl
    new THREE.Color('#9e1b24'), // deep garnet
  ];
  const baubleCount = 44;
  for (let i = 0; i < baubleCount; i++) {
    if ((i & 15) === 15 && performance.now() - sliceStart >= 10) {
      await yieldToNextFrame();
      sliceStart = performance.now();
    }
    const t = i / (baubleCount - 1);
    const y = 2.05 + t * (treeHeight * 0.81 - 2.05);
    const a = i * 2.39996 + (rng() - 0.5) * 0.18; // golden-angle spiral distribution
    const scale = 0.82 + (1 - t) * 0.44;
    const hit = probeSurface(y, a, 0.028);
    if (!hit) continue;
    dummy.position.set(hit.x, hit.y, hit.z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.setScalar(scale);
    dummy.updateMatrix();
    baubleMatrices.push(dummy.matrix.clone());

    // Place tiny brushed-brass crown cap right atop each blown-glass sphere
    dummy.position.set(hit.x, hit.y + 0.068 * scale * 0.94, hit.z);
    dummy.rotation.set(0, a, 0);
    dummy.scale.setScalar(scale);
    dummy.updateMatrix();
    baubleCapMatrices.push(dummy.matrix.clone());
  }

  // 4. Instanced 3D pine-needle twig clusters breaking up the smooth outer AI cone silhouette
  if (performance.now() - sliceStart >= 10) {
    await yieldToNextFrame();
    sliceStart = performance.now();
  }
  const twigMatrices: THREE.Matrix4[] = [];
  const twigColors: THREE.Color[] = [];
  const twigPalette = [
    new THREE.Color('#1d3b2b'),
    new THREE.Color('#234632'),
    new THREE.Color('#183324'),
    new THREE.Color('#294d38'),
  ];
  const twigCount = 96;
  const twigDir = new THREE.Vector3();
  const upAxis = new THREE.Vector3(0, 1, 0);
  const twigQuat = new THREE.Quaternion();
  for (let i = 0; i < twigCount; i++) {
    if ((i & 15) === 15 && performance.now() - sliceStart >= 10) {
      await yieldToNextFrame();
      sliceStart = performance.now();
    }
    const t = i / (twigCount - 1);
    const y = 1.85 + t * (treeHeight * 0.84 - 1.85);
    const a = i * 2.39996 * 1.618 + (rng() - 0.5) * 0.25;
    const hit = probeSurface(y, a, -0.015);
    if (!hit) continue;
    const scale = 0.72 + (1 - t) * 0.55 + rng() * 0.22;
    twigDir.set(hit.sinA, -0.22 + rng() * 0.16, hit.cosA).normalize();
    twigQuat.setFromUnitVectors(upAxis, twigDir);
    dummy.position.set(hit.x, hit.y, hit.z);
    dummy.quaternion.copy(twigQuat);
    dummy.rotateY(rng() * Math.PI * 2);
    dummy.scale.set(scale * (0.85 + rng() * 0.3), scale, scale * (0.85 + rng() * 0.3));
    dummy.updateMatrix();
    twigMatrices.push(dummy.matrix.clone());
    twigColors.push(twigPalette[i % twigPalette.length] ?? twigPalette[0]!);
  }

  const bulbGeo = new THREE.SphereGeometry(0.036, 10, 8);
  const baubleGeo = new THREE.SphereGeometry(0.068, 16, 12);
  const baubleCapGeo = new THREE.CylinderGeometry(0.014, 0.018, 0.022, 10);
  const twigGeo = new THREE.ConeGeometry(0.062, 0.18, 5, 1);
  twigGeo.translate(0, 0.075, 0);
  geometries.push(bulbGeo, baubleGeo, baubleCapGeo, twigGeo);

  const garlandMat = new THREE.MeshStandardMaterial({
    color: '#d8ceb8',
    emissive: new THREE.Color('#ffaf3a'),
    emissiveIntensity: 0,
    roughness: 0.22,
    metalness: 0.12,
  });
  const marqueeMat = new THREE.MeshStandardMaterial({
    color: '#e5dac2',
    emissive: new THREE.Color('#ffbf4a'),
    emissiveIntensity: 0,
    roughness: 0.18,
    metalness: 0.14,
  });
  const baubleMat = new THREE.MeshPhysicalMaterial({
    color: '#ffffff',
    roughness: 0.12,
    metalness: 0.42,
    clearcoat: 1.0,
    clearcoatRoughness: 0.07,
    envMapIntensity: 1.35,
  });
  const baubleCapMat = new THREE.MeshStandardMaterial({
    color: '#e6c276',
    roughness: 0.26,
    metalness: 0.88,
    envMapIntensity: 1.25,
  });
  const twigMat = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    roughness: 0.84,
    metalness: 0.02,
    envMapIntensity: 0.72,
  });
  materials.push(garlandMat, marqueeMat, baubleMat, baubleCapMat, twigMat);

  // Inject the exact same vertex bend shader so snapped 3D bulbs, glass baubles, caps & pine twigs stay welded to the swaying GLB tree!
  patchGlbMaterialWithHolidayEffects(garlandMat, uniforms, {
    enableSnow: false,
    enableTextureLights: false,
    snowStrength: 0,
    cacheKey: 'glb-snapped-garland-bulbs-v1',
    materialRole: 'ornament',
  });
  patchGlbMaterialWithHolidayEffects(marqueeMat, uniforms, {
    enableSnow: false,
    enableTextureLights: false,
    snowStrength: 0,
    cacheKey: 'glb-snapped-marquee-bulbs-v1',
    materialRole: 'ornament',
  });
  patchGlbMaterialWithHolidayEffects(baubleMat, uniforms, {
    enableSnow: true,
    enableTextureLights: false,
    snowStrength: 0.35,
    cacheKey: 'glb-snapped-3d-baubles-v1',
    materialRole: 'ornament',
  });
  patchGlbMaterialWithHolidayEffects(baubleCapMat, uniforms, {
    enableSnow: true,
    enableTextureLights: false,
    snowStrength: 0.25,
    cacheKey: 'glb-snapped-bauble-caps-v1',
    materialRole: 'ornament',
  });
  patchGlbMaterialWithHolidayEffects(twigMat, uniforms, {
    enableSnow: true,
    enableTextureLights: false,
    snowStrength: 0.88,
    cacheKey: 'glb-snapped-pine-twigs-v1',
    materialRole: 'ornament',
  });

  if (garlandMatrices.length > 0) {
    const inst = new THREE.InstancedMesh(bulbGeo, garlandMat, garlandMatrices.length);
    for (let i = 0; i < garlandMatrices.length; i++) {
      const m = garlandMatrices[i];
      if (m) inst.setMatrixAt(i, m);
    }
    inst.instanceMatrix.needsUpdate = true;
    group.add(inst);
  }

  if (marqueeMatrices.length > 0) {
    const inst = new THREE.InstancedMesh(bulbGeo, marqueeMat, marqueeMatrices.length);
    for (let i = 0; i < marqueeMatrices.length; i++) {
      const m = marqueeMatrices[i];
      if (m) inst.setMatrixAt(i, m);
    }
    inst.instanceMatrix.needsUpdate = true;
    group.add(inst);
  }

  if (baubleMatrices.length > 0) {
    const inst = new THREE.InstancedMesh(baubleGeo, baubleMat, baubleMatrices.length);
    inst.castShadow = false;
    inst.receiveShadow = true;
    for (let i = 0; i < baubleMatrices.length; i++) {
      const m = baubleMatrices[i];
      const col = baublePalette[i % baublePalette.length] ?? baublePalette[0]!;
      if (m) inst.setMatrixAt(i, m);
      inst.setColorAt(i, col);
    }
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    group.add(inst);
  }

  if (baubleCapMatrices.length > 0) {
    const capInst = new THREE.InstancedMesh(baubleCapGeo, baubleCapMat, baubleCapMatrices.length);
    for (let i = 0; i < baubleCapMatrices.length; i++) {
      const m = baubleCapMatrices[i];
      if (m) capInst.setMatrixAt(i, m);
    }
    capInst.instanceMatrix.needsUpdate = true;
    group.add(capInst);
  }

  if (twigMatrices.length > 0) {
    const twigInst = new THREE.InstancedMesh(twigGeo, twigMat, twigMatrices.length);
    twigInst.receiveShadow = true;
    for (let i = 0; i < twigMatrices.length; i++) {
      const m = twigMatrices[i];
      const col = twigColors[i] ?? twigPalette[0]!;
      if (m) twigInst.setMatrixAt(i, m);
      twigInst.setColorAt(i, col);
    }
    twigInst.instanceMatrix.needsUpdate = true;
    if (twigInst.instanceColor) twigInst.instanceColor.needsUpdate = true;
    group.add(twigInst);
  }

  return {
    group,
    garlandMat,
    marqueeMat,
    count: garlandMatrices.length + marqueeMatrices.length,
  };
}

function disposeObject3DResources(rootObj: THREE.Object3D): void {
  const disposedGeometries = new Set<THREE.BufferGeometry>();
  const disposedMaterials = new Set<THREE.Material>();
  const disposedTextures = new Set<THREE.Texture>();

  rootObj.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    if ((obj as THREE.SkinnedMesh).isSkinnedMesh) {
      (obj as THREE.SkinnedMesh).skeleton?.dispose();
    }
    if (obj.geometry && !disposedGeometries.has(obj.geometry)) {
      disposedGeometries.add(obj.geometry);
      obj.geometry.dispose();
    }
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const m of mats) {
      if (!m || disposedMaterials.has(m)) continue;
      disposedMaterials.add(m);
      if (m instanceof THREE.MeshStandardMaterial) {
        for (const tex of [
          m.map,
          m.normalMap,
          m.roughnessMap,
          m.metalnessMap,
          m.aoMap,
          m.emissiveMap,
        ]) {
          if (tex && !disposedTextures.has(tex)) {
            disposedTextures.add(tex);
            tex.dispose();
          }
        }
      }
      m.dispose();
    }
  });
}

/**
 * Loads the high-fidelity optimized GLB Christmas tree, aligns it onto the mahogany & brass
 * music-box plinth, injects elastic 3D sway + world-normal snow + texture-guided light shaders,
 * samples exact upward surface points for falling snow, and snaps subtle 3D HDR bulbs & star rays.
 */
export async function loadGlbChristmasTreeAssembly(
  assets: GlbSceneAssetUrls,
  renderer: THREE.WebGLRenderer,
  palette: HolidayMaterialPalette,
  onProgress?: (fraction: number) => void,
): Promise<GlbTreeAssembly> {
  if (renderer.getContext().isContextLost()) {
    throw new Error('WebGL context is lost; aborting GLB/KTX2 asset load to avoid RGBA8 fallback');
  }

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const textures: THREE.Texture[] = [];

  const ktx2Loader = new KTX2Loader();
  ktx2Loader.setTranscoderPath('./basis/');
  ktx2Loader.detectSupport(renderer);
  // Kick off basis_transcoder.js & .wasm download immediately in parallel with GLB fetches
  const initKtx2 = (ktx2Loader as unknown as { init?: () => Promise<void> }).init;
  if (typeof initKtx2 === 'function') {
    void initKtx2.call(ktx2Loader).catch(() => {});
  }

  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  loader.setKTX2Loader(ktx2Loader);

  const progressParts = [0, 0, 0];
  const weights = [0.69, 0.07, 0.24] as const;
  // Fallback byte estimates keep progress smooth when CDN compression omits Content-Length
  const fallbackBytes = assets.isMobile
    ? ([3_870_000, 400_000, 1_375_000] as const)
    : ([11_660_000, 1_022_000, 4_305_000] as const);

  const reportCombinedProgress = (): void => {
    if (!onProgress) return;
    const total =
      progressParts[0]! * weights[0] +
      progressParts[1]! * weights[1] +
      progressParts[2]! * weights[2];
    onProgress(Math.min(1, total));
  };

  const loadOneAttempt = (url: string, slot: number) =>
    new Promise<Awaited<ReturnType<GLTFLoader['loadAsync']>>>((resolve, reject) => {
      loader.load(
        url,
        (res) => {
          progressParts[slot] = 1;
          reportCombinedProgress();
          resolve(res);
        },
        (evt) => {
          if (evt.lengthComputable && evt.total > 0) {
            progressParts[slot] = Math.min(1, evt.loaded / evt.total);
            reportCombinedProgress();
          } else if (evt.loaded > 0) {
            const est = fallbackBytes[slot] ?? 3_380_000;
            progressParts[slot] = Math.min(0.95, evt.loaded / est);
            reportCombinedProgress();
          }
        },
        (err) => reject(err),
      );
    });

  const loadOne = async (url: string, slot: number) => {
    try {
      return await loadOneAttempt(url, slot);
    } catch {
      await new Promise<void>((r) => window.setTimeout(r, 450));
      return loadOneAttempt(url, slot);
    }
  };

  let gltf: Awaited<ReturnType<GLTFLoader['loadAsync']>>;
  let archGltf: Awaited<ReturnType<GLTFLoader['loadAsync']>>;
  let giantGltf: Awaited<ReturnType<GLTFLoader['loadAsync']>>;
  try {
    const settled = await Promise.allSettled([
      loadOne(assets.treeUrl, 0),
      loadOne(assets.archBearUrl, 1),
      loadOne(assets.giantBearUrl, 2),
    ]);
    const rejected = settled.find(
      (r): r is PromiseRejectedResult => r.status === 'rejected',
    );
    if (rejected) {
      // Wait for all sibling loads before disposing fulfilled GLTFs & terminating KTX2 workers
      for (const item of settled) {
        if (item.status === 'fulfilled') {
          disposeObject3DResources(item.value.scene);
        }
      }
      throw rejected.reason;
    }
    gltf = (settled[0] as PromiseFulfilledResult<Awaited<ReturnType<GLTFLoader['loadAsync']>>>).value;
    archGltf = (settled[1] as PromiseFulfilledResult<Awaited<ReturnType<GLTFLoader['loadAsync']>>>).value;
    giantGltf = (settled[2] as PromiseFulfilledResult<Awaited<ReturnType<GLTFLoader['loadAsync']>>>).value;
  } finally {
    // Terminate Basis transcoder Web Workers once all pending loads settle
    ktx2Loader.dispose();
  }

  // Yield one frame so the gift-wrapping animation paints smoothly before building scene geometry
  await yieldToNextFrame();

  const root = new THREE.Group();

  // =========================================================================
  // 1. MAHOGANY & BRASS MUSIC-BOX PLINTH + SNOWY COBBLESTONE PLAZA (Option 2:A)
  // =========================================================================
  const plinthGroup = new THREE.Group();
  plinthGroup.position.set(0, 0, 0);
  root.add(plinthGroup);

  const plazaDeckGeo = new THREE.CylinderGeometry(4.42, 4.48, 0.16, 64);
  const snowfieldGeo = buildSculptedSnowfieldGeometry(4.41, 80, 28);
  // Multi-stepped European lacquered music-box plinth profile ordered bottom-to-top for outward normals
  const plinthProfile: THREE.Vector2[] = [
    new THREE.Vector2(0.0, -0.73),
    new THREE.Vector2(4.72, -0.73),
    new THREE.Vector2(4.74, -0.69),
    new THREE.Vector2(4.69, -0.635),
    new THREE.Vector2(4.58, -0.57),
    new THREE.Vector2(4.51, -0.50),
    new THREE.Vector2(4.51, -0.34),
    new THREE.Vector2(4.54, -0.275),
    new THREE.Vector2(4.59, -0.215),
    new THREE.Vector2(4.56, -0.165),
    new THREE.Vector2(4.46, -0.15),
  ];
  const woodBaseGeo = new THREE.LatheGeometry(plinthProfile, 72);
  const brassRingTopGeo = new THREE.TorusGeometry(4.57, 0.048, 14, 72);
  const brassRingMidGeo = new THREE.TorusGeometry(4.535, 0.022, 10, 72);
  const brassRingBottomGeo = new THREE.TorusGeometry(4.725, 0.048, 14, 72);
  const snowMoundGeo = new THREE.SphereGeometry(1, 20, 14);
  geometries.push(
    plazaDeckGeo,
    snowfieldGeo,
    woodBaseGeo,
    brassRingTopGeo,
    brassRingMidGeo,
    brassRingBottomGeo,
    snowMoundGeo,
  );

  const snowPlinthMat = palette.plazaSnow.clone();
  const woodBaseMat = palette.mahoganyWood.clone();
  const brassPlinthMat = palette.brushedGold.clone();
  materials.push(snowPlinthMat, woodBaseMat, brassPlinthMat);

  const plazaDeck = new THREE.Mesh(plazaDeckGeo, snowPlinthMat);
  plazaDeck.position.y = -0.08;
  plazaDeck.receiveShadow = true;
  plinthGroup.add(plazaDeck);

  // Continuous sculpted 3D undulating snowfield blanket hugging the music-box plinth top
  const snowfield = new THREE.Mesh(snowfieldGeo, snowPlinthMat);
  snowfield.position.y = 0.0;
  snowfield.receiveShadow = true;
  plinthGroup.add(snowfield);

  const woodBase = new THREE.Mesh(woodBaseGeo, woodBaseMat);
  woodBase.receiveShadow = true;
  plinthGroup.add(woodBase);

  const topBrass = new THREE.Mesh(brassRingTopGeo, brassPlinthMat);
  topBrass.rotation.x = Math.PI / 2;
  topBrass.position.y = -0.19;
  plinthGroup.add(topBrass);

  const midBrass = new THREE.Mesh(brassRingMidGeo, brassPlinthMat);
  midBrass.rotation.x = Math.PI / 2;
  midBrass.position.y = -0.565;
  plinthGroup.add(midBrass);

  const botBrass = new THREE.Mesh(brassRingBottomGeo, brassPlinthMat);
  botBrass.rotation.x = Math.PI / 2;
  botBrass.position.y = -0.69;
  plinthGroup.add(botBrass);

  // Extra soft snowdrifts nestled organically around the tree skirt, bear gift box, and perimeter
  const snowMoundSpecs: readonly { x: number; z: number; sx: number; sy: number; sz: number }[] = [
    { x: 0.78, z: 1.95, sx: 0.92, sy: 0.14, sz: 0.72 },
    { x: 1.24, z: 0.28, sx: 0.72, sy: 0.12, sz: 0.56 },
    { x: -2.55, z: 1.48, sx: 0.88, sy: 0.14, sz: 0.68 },
    { x: -0.15, z: 2.95, sx: 1.05, sy: 0.13, sz: 0.64 },
    { x: 2.75, z: -0.55, sx: 0.95, sy: 0.15, sz: 0.74 },
  ];
  for (const spec of snowMoundSpecs) {
    const mound = new THREE.Mesh(snowMoundGeo, snowPlinthMat);
    mound.position.set(spec.x, -0.01, spec.z);
    mound.scale.set(spec.sx, spec.sy, spec.sz);
    mound.receiveShadow = true;
    plinthGroup.add(mound);
  }

  // =========================================================================
  // 2. NORMALIZE & ALIGN THE LOADED GLB MODEL CLEANLY ONTO y = 0.00
  // =========================================================================
  const modelRoot = new THREE.Group();
  const glbScene = gltf.scene;
  modelRoot.add(glbScene);
  root.add(modelRoot);

  // Measure raw bounds and normalize uniformly to 8.05 world units tall,
  // positioned at left-center of the circular diorama turntable (x = -0.88) to balance the giant right gift-box bear.
  glbScene.updateMatrixWorld(true);
  const rawBox = new THREE.Box3().setFromObject(glbScene);
  const rawSize = new THREE.Vector3();
  const rawCenter = new THREE.Vector3();
  rawBox.getSize(rawSize);
  rawBox.getCenter(rawCenter);

  const targetHeight = 8.05;
  const scaleFactor = rawSize.y > 0.001 ? targetHeight / rawSize.y : 1;
  glbScene.scale.setScalar(scaleFactor);
  glbScene.position.set(
    -rawCenter.x * scaleFactor - 0.88,
    -rawBox.min.y * scaleFactor - 0.015, // tiny 1.5cm seat into plaza snow prevents any hairline gap
    -rawCenter.z * scaleFactor,
  );
  modelRoot.updateMatrixWorld(true);

  // Fine-align X using HappyChristmas_3D center so treeAxisX stays pinned at -0.88 across any excision tweaks
  const preSignBox = new THREE.Box3();
  glbScene.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const matList = Array.isArray(obj.material) ? obj.material : [obj.material];
    const isText =
      obj.name.includes('HappyChristmas') ||
      (obj.parent?.name.includes('HappyChristmas') ?? false) ||
      matList.some((m) => m.name.includes('Text_'));
    if (isText) preSignBox.expandByObject(obj);
  });
  if (!preSignBox.isEmpty()) {
    const preSignCenter = new THREE.Vector3();
    preSignBox.getCenter(preSignCenter);
    glbScene.position.x += -0.88 - preSignCenter.x;
    modelRoot.updateMatrixWorld(true);
  }

  // Inspect meshes & compute exact world-space landmarks from the real GLB
  let bodyMesh: THREE.Mesh | null = null;
  let textFrontMaterial: THREE.MeshStandardMaterial | null = null;
  let textSideMaterial: THREE.MeshStandardMaterial | null = null;
  const signBox = new THREE.Box3();
  let totalTriangles = 0;

  glbScene.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    obj.castShadow = true;
    obj.receiveShadow = true;

    const geo = obj.geometry as THREE.BufferGeometry;
    if (geo.index) {
      totalTriangles += Math.round(geo.index.count / 3);
    } else if (geo.attributes.position) {
      totalTriangles += Math.round(geo.attributes.position.count / 3);
    }

    const matList = Array.isArray(obj.material) ? obj.material : [obj.material];
    const isTextMesh =
      obj.name.includes('HappyChristmas') ||
      (obj.parent?.name.includes('HappyChristmas') ?? false) ||
      matList.some((m) => m.name.includes('Text_'));

    if (isTextMesh) {
      signBox.expandByObject(obj);
      for (const m of matList) {
        if (m instanceof THREE.MeshStandardMaterial) {
          if (m.name.includes('Front') || m.name.includes('WarmWhite')) {
            textFrontMaterial = m;
            m.emissive.set('#ffe29c');
            m.emissiveIntensity = 0.05;
          } else {
            textSideMaterial = m;
            m.emissive.set('#ffb844');
            m.emissiveIntensity = 0.02;
          }
        }
      }
    } else {
      bodyMesh = obj;
    }
  });

  const worldBox = new THREE.Box3().setFromObject(glbScene);
  const signCenter = new THREE.Vector3();
  if (!signBox.isEmpty()) {
    signBox.getCenter(signCenter);
  } else {
    signCenter.set(-0.88, 2.8, 0.72);
  }

  // Tree vertical trunk axis passes directly through the star apex & behind HappyChristmas_3D
  const treeAxisX = signCenter.x;
  const treeAxisZ = worldBox.min.z + (worldBox.max.z - worldBox.min.z) * 0.37;
  const treeHeight = Math.max(1, worldBox.max.y);
  // Right-side giant bear + checkered gift box starts cleanly right of the tree's right flank
  const bearZoneX = treeAxisX + 1.65;

  // Exact geometric center of the 8-pointed crowning star hub (measured at y≈7.35, widest span y=7.3..7.4)
  const starCenter = new THREE.Vector3(treeAxisX - 0.005, treeHeight - 0.685, treeAxisZ - 0.015);
  const archCenter = new THREE.Vector3(treeAxisX, 1.15, signBox.isEmpty() ? 0.9 : signBox.max.z + 0.15);
  const bearCenter = new THREE.Vector3(bearZoneX + 0.95, 1.65, 0.45);

  // =========================================================================
  // 3. INJECT UNIFIED PBR SHADERS (Elastic Sway + World-Normal Snow + Texture Bulbs)
  // =========================================================================
  const uniforms = createGlbEffectUniforms(treeAxisX, treeAxisZ, treeHeight, bearZoneX);
  const sharedDepthMat = createHolidayDepthMaterial(uniforms);
  materials.push(sharedDepthMat);

  patchMaterialWithStardustDissolve(snowPlinthMat, uniforms, 'plinth-snow-dissolve-v1');
  patchMaterialWithStardustDissolve(woodBaseMat, uniforms, 'plinth-wood-dissolve-v1');
  patchMaterialWithStardustDissolve(brassPlinthMat, uniforms, 'plinth-brass-dissolve-v1');

  const texAniso = assets.isMobile ? 2 : 8;

  glbScene.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    obj.customDepthMaterial = sharedDepthMat;
    const isArrayMat = Array.isArray(obj.material);
    const matList = isArrayMat ? (obj.material as THREE.Material[]) : [obj.material as THREE.Material];
    const isTextMesh =
      obj.name.includes('HappyChristmas') ||
      (obj.parent?.name.includes('HappyChristmas') ?? false) ||
      matList.some((m) => m.name.includes('Text_'));

    const nextMats = matList.map((m) => {
      if (!(m instanceof THREE.MeshStandardMaterial)) return m;
      if (isTextMesh) {
        m.envMapIntensity = 1.3;
        patchGlbMaterialWithHolidayEffects(m, uniforms, {
          enableSnow: true,
          enableTextureLights: false,
          snowStrength: 0.3, // subtle frost dusting on top of 3D letters so text stays readable
          cacheKey: 'glb-text-v2',
          materialRole: 'text',
        });
        return m;
      }
      for (const tex of [m.map, m.normalMap, m.roughnessMap, m.metalnessMap]) {
        if (tex) tex.anisotropy = texAniso;
      }
      const phys = upgradeToPhysicalMaterial(m, {
        clearcoat: 1.0,
        clearcoatRoughness: 0.14,
        envMapIntensity: 1.18,
      });
      patchGlbMaterialWithHolidayEffects(phys, uniforms, {
        enableSnow: true,
        enableTextureLights: true,
        snowStrength: 1.0,
        cacheKey: 'glb-body-phys-v2',
        materialRole: 'tree-body',
      });
      return phys;
    });
    obj.material = isArrayMat ? nextMats : nextMats[0]!;
  });

  // Soft grounded ambient-occlusion contact shadow discs on snowy plaza so tree & gift box feel weighty
  const aoTex = createContactAoTexture();
  textures.push(aoTex);
  const aoMat = new THREE.MeshBasicMaterial({
    map: aoTex,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  materials.push(aoMat);
  const treeAoGeo = new THREE.CircleGeometry(2.55, 40);
  const bearAoGeo = new THREE.CircleGeometry(1.18, 32);
  geometries.push(treeAoGeo, bearAoGeo);

  const treeAo = new THREE.Mesh(treeAoGeo, aoMat);
  treeAo.rotation.x = -Math.PI / 2;
  treeAo.position.set(treeAxisX, 0.007, treeAxisZ + 0.18);
  root.add(treeAo);

  const bearAo = new THREE.Mesh(bearAoGeo, aoMat);
  bearAo.rotation.x = -Math.PI / 2;
  bearAo.position.set(treeAxisX + 2.74, 0.007, 1.04);
  root.add(bearAo);

  // Soft 2700K warm amber-gold ground bounce decal radiating across the snowy plaza when lit
  const groundBounceTex = createGroundBounceTexture();
  textures.push(groundBounceTex);
  const groundBounceMat = new THREE.MeshBasicMaterial({
    map: groundBounceTex,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  materials.push(groundBounceMat);
  const groundBounceGeo = new THREE.CircleGeometry(4.05, 48);
  geometries.push(groundBounceGeo);
  const groundBounce = new THREE.Mesh(groundBounceGeo, groundBounceMat);
  groundBounce.rotation.x = -Math.PI / 2;
  groundBounce.position.set(treeAxisX + 0.35, 0.012, treeAxisZ + 0.35);
  root.add(groundBounce);

  // Yield between heavy tree assembly and bear mounting so wrapping animation never freezes
  await yieldToNextFrame();

  // =========================================================================
  // 4. MOUNT USER'S 2 NEW GLB BEARS (ARCHWAY BEAR + GIANT BEAR & GIFT BOX)
  // =========================================================================
  const mountedBearScenes: THREE.Object3D[] = [];

  // Brushed-gold coaster cap covering any tiny excised foot scar on top of the circular pedestal
  const pedCapGeo = new THREE.CylinderGeometry(0.28, 0.295, 0.022, 32);
  geometries.push(pedCapGeo);
  const pedCap = new THREE.Mesh(pedCapGeo, brassPlinthMat);
  pedCap.position.set(treeAxisX + 0.09, 0.196, 1.4);
  pedCap.receiveShadow = true;
  root.add(pedCap);

  const normalizeAndMountBear = (
    sceneObj: THREE.Object3D,
    targetH: number,
    worldPos: THREE.Vector3,
    rotY: number,
    enableSnow: boolean,
    castShadow: boolean,
  ): THREE.Group => {
    const wrapper = new THREE.Group();
    sceneObj.updateMatrixWorld(true);
    const b = new THREE.Box3().setFromObject(sceneObj);
    const sz = new THREE.Vector3();
    const ctr = new THREE.Vector3();
    b.getSize(sz);
    b.getCenter(ctr);

    const s = sz.y > 0.001 ? targetH / sz.y : 1;
    sceneObj.scale.setScalar(s);
    sceneObj.position.set(-ctr.x * s, -b.min.y * s, -ctr.z * s);
    wrapper.add(sceneObj);
    wrapper.position.copy(worldPos);
    wrapper.rotation.y = rotY;
    root.add(wrapper);
    wrapper.updateMatrixWorld(true);
    mountedBearScenes.push(sceneObj);

    sceneObj.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      obj.castShadow = castShadow;
      obj.receiveShadow = true;
      const geo = obj.geometry as THREE.BufferGeometry;
      if (geo.index) {
        totalTriangles += Math.round(geo.index.count / 3);
      } else if (geo.attributes.position) {
        totalTriangles += Math.round(geo.attributes.position.count / 3);
      }
      const isSkinned = (obj as THREE.SkinnedMesh).isSkinnedMesh === true;
      if (isSkinned) obj.frustumCulled = false;
      const isArrayMat = Array.isArray(obj.material);
      const matList = isArrayMat ? (obj.material as THREE.Material[]) : [obj.material as THREE.Material];
      const nextMats = matList.map((m) => {
        if (!(m instanceof THREE.MeshStandardMaterial)) return m;
        for (const tex of [m.map, m.normalMap, m.roughnessMap, m.metalnessMap]) {
          if (tex) tex.anisotropy = texAniso;
        }
        const phys = upgradeToPhysicalMaterial(m, {
          sheen: 0.78,
          sheenRoughness: 0.65,
          sheenColor: new THREE.Color('#ffe8cf'),
          clearcoat: 0.0,
          envMapIntensity: 0.92,
        });
        if (!isSkinned || enableSnow) {
          patchGlbMaterialWithHolidayEffects(phys, uniforms, {
            enableSnow,
            enableTextureLights: false,
            enableSway: false,
            snowStrength: enableSnow ? 0.92 : 0,
            cacheKey: `glb-plush-bear-${enableSnow ? 'snow' : 'clean'}-v3`,
            materialRole: 'plush-bear',
          });
        } else {
          patchMaterialWithStardustDissolve(phys, uniforms, 'skinned-bear-stardust-dissolve-v1');
        }
        return phys;
      });
      obj.material = isArrayMat ? nextMats : nextMats[0]!;
    });
    return wrapper;
  };

  // 4a. Archway bear standing cleanly on the golden circular pedestal inside the theater pavilion
  normalizeAndMountBear(
    archGltf.scene,
    0.78,
    new THREE.Vector3(treeAxisX + 0.09, 0.204, 1.4),
    0,
    false,
    false,
  );

  // 4b. Full giant bear + crisp checkered gift box + candy cane + starburst wands sitting flush on snowy plaza
  const giantBearWrapper = normalizeAndMountBear(
    giantGltf.scene,
    2.08,
    new THREE.Vector3(treeAxisX + 2.74, -0.015, 1.04),
    -0.22,
    true,
    true,
  );

  const snowSurfaceSamples = new Map<SnowPatchId, THREE.Vector3[]>();
  for (const spec of SNOW_BAND_HEIGHT_RANGES) {
    snowSurfaceSamples.set(spec.id, []);
  }
  let snowSampleCount = 0;
  let snappedBulbCount = 0;
  let snappedGarlandBulbsMat: THREE.MeshStandardMaterial;
  let snappedMarqueeBulbsMat: THREE.MeshStandardMaterial;

  // Yield before triangle surface sampling & spatial bulb raycasting
  await yieldToNextFrame();

  if (bodyMesh) {
    snowSampleCount += await appendUpwardSurfacePoints(bodyMesh, snowSurfaceSamples, false);

    await yieldToNextFrame();

    const snapped = await buildSurfaceSnapped3DBulbs(
      bodyMesh,
      treeAxisX,
      treeAxisZ,
      treeHeight,
      signBox,
      uniforms,
      geometries,
      materials,
    );
    root.add(snapped.group);
    snappedGarlandBulbsMat = snapped.garlandMat;
    snappedMarqueeBulbsMat = snapped.marqueeMat;
    snappedBulbCount = snapped.count;
  } else {
    snappedGarlandBulbsMat = new THREE.MeshStandardMaterial();
    snappedMarqueeBulbsMat = new THREE.MeshStandardMaterial();
    materials.push(snappedGarlandBulbsMat, snappedMarqueeBulbsMat);
  }

  // Also sample upward snow launch points from the new giant bear's Santa hat & gift box top
  const giantMeshes: THREE.Mesh[] = [];
  giantBearWrapper.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      giantMeshes.push(obj);
    }
  });
  for (const gm of giantMeshes) {
    snowSampleCount += await appendUpwardSurfacePoints(gm, snowSurfaceSamples, true);
  }

  // =========================================================================
  // 5. CROWNING STAR RADIANCE HALO + REAL 3D WARM POINT LIGHTS
  // =========================================================================
  const starHaloGroup = new THREE.Group();
  starHaloGroup.position.copy(starCenter);

  // Faceted glowing crystal core seated right inside the star hub
  const starCoreGeo = new THREE.OctahedronGeometry(0.092, 1);
  const rayGeo = new THREE.OctahedronGeometry(0.044, 0);
  geometries.push(starCoreGeo, rayGeo);

  const starCoreMat = new THREE.MeshBasicMaterial({
    color: '#fff8d6',
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const rayMat = new THREE.MeshBasicMaterial({
    color: '#ffe9a6',
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const starGlowTex = createSoftParticleSprite();
  textures.push(starGlowTex);
  const starSpriteMat = new THREE.SpriteMaterial({
    map: starGlowTex,
    color: '#ffe08a',
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  materials.push(starCoreMat, rayMat, starSpriteMat);

  const starCore = new THREE.Mesh(starCoreGeo, starCoreMat);
  starHaloGroup.add(starCore);

  const starSprite = new THREE.Sprite(starSpriteMat);
  starSprite.scale.setScalar(1.35);
  starHaloGroup.add(starSprite);

  for (let i = 0; i < 4; i++) {
    const ray = new THREE.Mesh(rayGeo, rayMat);
    const len = i < 2 ? 1.24 : 0.84;
    ray.scale.set(0.32, len / 0.044, 0.32);
    ray.rotation.z = (i * Math.PI) / 4;
    starHaloGroup.add(ray);
  }
  root.add(starHaloGroup);

  // Warm 3D lights bathing the high-res 4K normal-mapped model & snowy plaza deck
  const archPointLight = new THREE.PointLight('#ffbd5e', 0, 5.8, 1.5);
  archPointLight.position.set(archCenter.x, archCenter.y + 0.35, archCenter.z + 0.55);
  root.add(archPointLight);

  const treeWarmFillLight = new THREE.PointLight('#ffc36b', 0, 10.5, 1.4);
  treeWarmFillLight.position.set(signCenter.x + 0.25, signCenter.y + 0.55, signCenter.z + 2.15);
  root.add(treeWarmFillLight);

  // Subtle warm inner-core tree light radiating softly from inside the boughs
  const coreGlowLight = new THREE.PointLight('#ffbd62', 0, 6.8, 1.65);
  coreGlowLight.position.set(treeAxisX, 3.65, treeAxisZ + 0.48);
  root.add(coreGlowLight);

  const starPointLight = new THREE.PointLight('#ffe294', 0, 7.2, 1.45);
  starPointLight.position.set(starCenter.x, starCenter.y, starCenter.z + 0.45);
  root.add(starPointLight);

  return {
    root,
    modelRoot,
    uniforms,
    starHaloGroup,
    starCoreMat,
    starRayMat: rayMat,
    starSpriteMat,
    textFrontMaterial,
    textSideMaterial,
    snappedGarlandBulbsMat,
    snappedMarqueeBulbsMat,
    groundBounceMat,
    archPointLight,
    treeWarmFillLight,
    coreGlowLight,
    starPointLight,
    snowSurfaceSamples,
    landmarks: {
      treeAxisX,
      treeAxisZ,
      treeHeight,
      starCenter,
      signCenter,
      archCenter,
      bearCenter,
    },
    stats: {
      totalTriangles,
      snappedBulbCount,
      snowSampleCount,
    },
    dispose() {
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
      for (const t of textures) t.dispose();
      for (const scenePart of [glbScene, ...mountedBearScenes]) {
        disposeObject3DResources(scenePart);
      }
    },
  };
}
