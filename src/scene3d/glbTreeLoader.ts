import * as THREE from 'three';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { SnowPatchId } from '../engine/types';
import {
  createGlbEffectUniforms,
  patchGlbMaterialWithHolidayEffects,
  type GlbEffectUniforms,
} from './glbShaders';
import type { HolidayMaterialPalette } from './materials';
import { createPlinthPlaqueTexture } from './textures';

export interface GlbSceneAssetUrls {
  readonly treeUrl: string;
  readonly archBearUrl: string;
  readonly giantBearUrl: string;
  readonly isMobile: boolean;
}

export interface GlbTreeAssembly {
  readonly root: THREE.Group;
  readonly modelRoot: THREE.Group;
  readonly uniforms: GlbEffectUniforms;
  readonly starHaloGroup: THREE.Group;
  readonly textFrontMaterial: THREE.MeshStandardMaterial | null;
  readonly textSideMaterial: THREE.MeshStandardMaterial | null;
  readonly snappedGarlandBulbsMat: THREE.MeshStandardMaterial;
  readonly snappedMarqueeBulbsMat: THREE.MeshStandardMaterial;
  readonly archPointLight: THREE.PointLight;
  readonly treeWarmFillLight: THREE.PointLight;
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
  };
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

/**
 * Appends real upward-facing 3D triangle centroids from a mesh into the snow surface sample buckets.
 */
function appendUpwardSurfacePoints(
  mesh: THREE.Mesh,
  buckets: Map<SnowPatchId, THREE.Vector3[]>,
  bearZoneX: number,
  forceBearBucket: boolean,
): number {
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

  for (let t = 0; t < triCount; t += stride) {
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
    const isBear = forceBearBucket || centroid.x > bearZoneX;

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
 * Raycasts radially inward onto the real GLB tree cone to snap delicate 3D HDR glass bulbs
 * flush onto the marquee rings and evergreen boughs (excluding the Happy Christmas sign face & bear box).
 */
function buildSurfaceSnapped3DBulbs(
  bodyMesh: THREE.Mesh,
  treeAxisX: number,
  treeAxisZ: number,
  treeHeight: number,
  signBox: THREE.Box3,
  uniforms: GlbEffectUniforms,
  geometries: THREE.BufferGeometry[],
  materials: THREE.Material[],
): {
  readonly group: THREE.Group;
  readonly garlandMat: THREE.MeshStandardMaterial;
  readonly marqueeMat: THREE.MeshStandardMaterial;
  readonly count: number;
} {
  const rng = createRng(20261217);
  const group = new THREE.Group();
  const raycaster = new THREE.Raycaster();
  const origin = new THREE.Vector3();
  const dir = new THREE.Vector3();
  const dummy = new THREE.Object3D();

  const marqueeMatrices: THREE.Matrix4[] = [];
  const garlandMatrices: THREE.Matrix4[] = [];

  bodyMesh.updateWorldMatrix(true, false);

  const probeBulb = (y: number, angle: number, targetList: THREE.Matrix4[], scale: number): void => {
    const outerR = 3.2;
    origin.set(treeAxisX + Math.sin(angle) * outerR, y, treeAxisZ + Math.cos(angle) * outerR);
    dir.set(-Math.sin(angle), 0, -Math.cos(angle)).normalize();
    raycaster.set(origin, dir);
    const hits = raycaster.intersectObject(bodyMesh, false);
    const hit = hits[0];
    if (!hit) return;

    const pt = hit.point;
    // Skip points too far from the tree axis (e.g. hitting the giant right-side bear box)
    const radial = Math.hypot(pt.x - treeAxisX, pt.z - treeAxisZ);
    const maxAllowedR = (1 - Math.min(1, y / treeHeight)) * 2.2 + 0.35;
    if (radial > maxAllowedR || radial < 0.08) return;

    // Avoid occluding the sculpted 3D Happy Christmas letters directly
    if (
      pt.x > signBox.min.x - 0.06 &&
      pt.x < signBox.max.x + 0.06 &&
      pt.y > signBox.min.y - 0.04 &&
      pt.y < signBox.max.y + 0.04 &&
      pt.z > signBox.min.z - 0.1
    ) {
      return;
    }

    // Pull outward +0.028m along radial vector so the glass bulb sits flush on outer needles
    dummy.position.set(
      pt.x + Math.sin(angle) * 0.028,
      pt.y,
      pt.z + Math.cos(angle) * 0.028,
    );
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
  const spiralCount = 68;
  for (let i = 0; i < spiralCount; i++) {
    const t = i / (spiralCount - 1);
    const y = 1.95 + t * (treeHeight * 0.85 - 1.95);
    const a = t * Math.PI * 11 + (rng() - 0.5) * 0.22;
    probeBulb(y, a, garlandMatrices, 0.72 + (1 - t) * 0.28);
  }

  const bulbGeo = new THREE.SphereGeometry(0.036, 10, 8);
  geometries.push(bulbGeo);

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
  materials.push(garlandMat, marqueeMat);

  // Inject the exact same vertex bend shader so snapped 3D bulbs stay welded to the swaying GLB tree!
  patchGlbMaterialWithHolidayEffects(garlandMat, uniforms, {
    enableSnow: false,
    enableTextureLights: false,
    snowStrength: 0,
    cacheKey: 'glb-snapped-garland-bulbs-v1',
  });
  patchGlbMaterialWithHolidayEffects(marqueeMat, uniforms, {
    enableSnow: false,
    enableTextureLights: false,
    snowStrength: 0,
    cacheKey: 'glb-snapped-marquee-bulbs-v1',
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

  return {
    group,
    garlandMat,
    marqueeMat,
    count: garlandMatrices.length + marqueeMatrices.length,
  };
}

/**
 * Loads the high-fidelity optimized GLB Christmas tree, aligns it onto the mahogany & brass
 * music-box plinth, injects elastic 3D sway + world-normal snow + texture-guided light shaders,
 * samples exact upward surface points for falling snow, and snaps subtle 3D HDR bulbs & star rays.
 */
export async function loadGlbChristmasTreeAssembly(
  assets: GlbSceneAssetUrls,
  palette: HolidayMaterialPalette,
  onProgress?: (fraction: number) => void,
): Promise<GlbTreeAssembly> {
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const textures: THREE.Texture[] = [];

  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);

  const progressParts = [0, 0, 0];
  const weights = [0.72, 0.14, 0.14] as const;
  const reportCombinedProgress = (): void => {
    if (!onProgress) return;
    const total =
      progressParts[0]! * weights[0] +
      progressParts[1]! * weights[1] +
      progressParts[2]! * weights[2];
    onProgress(Math.min(1, total));
  };

  const loadOne = (url: string, slot: number) =>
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
          }
        },
        (err) => reject(err),
      );
    });

  const [gltf, archGltf, giantGltf] = await Promise.all([
    loadOne(assets.treeUrl, 0),
    loadOne(assets.archBearUrl, 1),
    loadOne(assets.giantBearUrl, 2),
  ]);

  const root = new THREE.Group();

  // =========================================================================
  // 1. MAHOGANY & BRASS MUSIC-BOX PLINTH + SNOWY COBBLESTONE PLAZA (Option 2:A)
  // =========================================================================
  const plinthGroup = new THREE.Group();
  plinthGroup.position.set(0, 0, 0);
  root.add(plinthGroup);

  const plazaDeckGeo = new THREE.CylinderGeometry(4.42, 4.48, 0.16, 64);
  const woodBaseGeo = new THREE.CylinderGeometry(4.5, 4.72, 0.54, 64);
  const brassRingTopGeo = new THREE.TorusGeometry(4.49, 0.055, 14, 72);
  const brassRingBottomGeo = new THREE.TorusGeometry(4.69, 0.048, 14, 72);
  geometries.push(plazaDeckGeo, woodBaseGeo, brassRingTopGeo, brassRingBottomGeo);

  const plazaDeck = new THREE.Mesh(plazaDeckGeo, palette.plazaSnow);
  plazaDeck.position.y = -0.08;
  plazaDeck.receiveShadow = true;
  plinthGroup.add(plazaDeck);

  const woodBase = new THREE.Mesh(woodBaseGeo, palette.mahoganyWood);
  woodBase.position.y = -0.43;
  woodBase.receiveShadow = true;
  plinthGroup.add(woodBase);

  const topBrass = new THREE.Mesh(brassRingTopGeo, palette.brushedGold);
  topBrass.rotation.x = Math.PI / 2;
  topBrass.position.y = -0.14;
  plinthGroup.add(topBrass);

  const botBrass = new THREE.Mesh(brassRingBottomGeo, palette.brushedGold);
  botBrass.rotation.x = Math.PI / 2;
  botBrass.position.y = -0.66;
  plinthGroup.add(botBrass);

  const plaqueTex = createPlinthPlaqueTexture();
  textures.push(plaqueTex);
  const plaqueMat = new THREE.MeshStandardMaterial({
    map: plaqueTex,
    roughness: 0.3,
    metalness: 0.78,
  });
  materials.push(plaqueMat);
  const plaqueGeo = new THREE.CylinderGeometry(4.64, 4.68, 0.25, 24, 1, true, -0.14, 0.28);
  geometries.push(plaqueGeo);
  const plaque = new THREE.Mesh(plaqueGeo, plaqueMat);
  plaque.position.y = -0.42;
  plinthGroup.add(plaque);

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

  const starCenter = new THREE.Vector3(treeAxisX, treeHeight - 0.34, treeAxisZ);
  const archCenter = new THREE.Vector3(treeAxisX, 1.15, signBox.isEmpty() ? 0.9 : signBox.max.z + 0.15);
  const bearCenter = new THREE.Vector3(bearZoneX + 0.95, 1.65, 0.45);

  // =========================================================================
  // 3. INJECT UNIFIED PBR SHADERS (Elastic Sway + World-Normal Snow + Texture Bulbs)
  // =========================================================================
  const uniforms = createGlbEffectUniforms(treeAxisX, treeAxisZ, treeHeight, bearZoneX);

  const texAniso = assets.isMobile ? 2 : 8;

  glbScene.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const matList = Array.isArray(obj.material) ? obj.material : [obj.material];
    const isTextMesh =
      obj.name.includes('HappyChristmas') ||
      (obj.parent?.name.includes('HappyChristmas') ?? false) ||
      matList.some((m) => m.name.includes('Text_'));

    for (const m of matList) {
      if (!(m instanceof THREE.MeshStandardMaterial)) continue;
      if (isTextMesh) {
        patchGlbMaterialWithHolidayEffects(m, uniforms, {
          enableSnow: true,
          enableTextureLights: false,
          snowStrength: 0.3, // subtle frost dusting on top of 3D letters so text stays readable
          cacheKey: `glb-text-${m.name}-v1`,
        });
      } else {
        for (const tex of [m.map, m.normalMap, m.roughnessMap, m.metalnessMap]) {
          if (tex) tex.anisotropy = texAniso;
        }
        patchGlbMaterialWithHolidayEffects(m, uniforms, {
          enableSnow: true,
          enableTextureLights: true,
          snowStrength: 1.0,
          cacheKey: `glb-body-${m.name}-v1`,
        });
      }
    }
  });

  // =========================================================================
  // 4. MOUNT USER'S 2 NEW GLB BEARS (ARCHWAY BEAR + GIANT BEAR & GIFT BOX)
  // =========================================================================
  const mountedBearScenes: THREE.Object3D[] = [];

  // Brushed-gold coaster cap covering any tiny excised foot scar on top of the circular pedestal
  const pedCapGeo = new THREE.CylinderGeometry(0.28, 0.295, 0.022, 32);
  geometries.push(pedCapGeo);
  const pedCap = new THREE.Mesh(pedCapGeo, palette.brushedGold);
  pedCap.position.set(treeAxisX + 0.09, 0.196, 1.4);
  pedCap.receiveShadow = true;
  root.add(pedCap);

  const normalizeAndMountBear = (
    sceneObj: THREE.Object3D,
    targetH: number,
    worldPos: THREE.Vector3,
    rotY: number,
    enableSnow: boolean,
    cachePrefix: string,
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

    let matIdx = 0;
    sceneObj.traverse((obj) => {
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
      for (const m of matList) {
        if (!(m instanceof THREE.MeshStandardMaterial)) continue;
        for (const tex of [m.map, m.normalMap, m.roughnessMap, m.metalnessMap]) {
          if (tex) tex.anisotropy = texAniso;
        }
        patchGlbMaterialWithHolidayEffects(m, uniforms, {
          enableSnow,
          enableTextureLights: false,
          snowStrength: enableSnow ? 0.92 : 0,
          cacheKey: `${cachePrefix}-${matIdx++}-v1`,
        });
      }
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
    'glb-arch-bear',
  );

  // 4b. Full giant bear + crisp checkered gift box + candy cane + starburst wands sitting flush on snowy plaza
  const giantBearWrapper = normalizeAndMountBear(
    giantGltf.scene,
    2.08,
    new THREE.Vector3(treeAxisX + 2.74, -0.015, 1.04),
    -0.22,
    true,
    'glb-giant-bear',
  );

  const snowSurfaceSamples = new Map<SnowPatchId, THREE.Vector3[]>();
  for (const spec of SNOW_BAND_HEIGHT_RANGES) {
    snowSurfaceSamples.set(spec.id, []);
  }
  let snowSampleCount = 0;
  let snappedBulbCount = 0;
  let snappedGarlandBulbsMat = new THREE.MeshStandardMaterial();
  let snappedMarqueeBulbsMat = new THREE.MeshStandardMaterial();

  if (bodyMesh) {
    snowSampleCount += appendUpwardSurfacePoints(bodyMesh, snowSurfaceSamples, bearZoneX, false);

    const snapped = buildSurfaceSnapped3DBulbs(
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
  }

  // Also sample upward snow launch points from the new giant bear's Santa hat & gift box top
  giantBearWrapper.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      snowSampleCount += appendUpwardSurfacePoints(obj, snowSurfaceSamples, bearZoneX, true);
    }
  });

  // =========================================================================
  // 5. CROWNING STAR RADIANCE HALO + REAL 3D WARM POINT LIGHTS
  // =========================================================================
  const starHaloGroup = new THREE.Group();
  starHaloGroup.position.copy(starCenter);
  const rayGeo = new THREE.OctahedronGeometry(0.052, 0);
  geometries.push(rayGeo);
  const rayMat = new THREE.MeshBasicMaterial({
    color: '#fff1b8',
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  materials.push(rayMat);

  for (let i = 0; i < 4; i++) {
    const ray = new THREE.Mesh(rayGeo, rayMat);
    const len = i < 2 ? 1.48 : 1.02;
    ray.scale.set(0.4, len / 0.052, 0.4);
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

  const starPointLight = new THREE.PointLight('#ffe294', 0, 7.2, 1.45);
  starPointLight.position.set(starCenter.x, starCenter.y, starCenter.z + 0.45);
  root.add(starPointLight);

  return {
    root,
    modelRoot,
    uniforms,
    starHaloGroup,
    textFrontMaterial,
    textSideMaterial,
    snappedGarlandBulbsMat,
    snappedMarqueeBulbsMat,
    archPointLight,
    treeWarmFillLight,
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
        scenePart.traverse((obj) => {
          if (obj instanceof THREE.Mesh) {
            obj.geometry?.dispose();
            const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
            for (const m of mats) {
              if (m instanceof THREE.MeshStandardMaterial) {
                m.map?.dispose();
                m.normalMap?.dispose();
                m.roughnessMap?.dispose();
                m.metalnessMap?.dispose();
              }
              m.dispose();
            }
          }
        });
      }
    },
  };
}
