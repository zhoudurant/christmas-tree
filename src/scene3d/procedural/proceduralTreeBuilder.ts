import * as THREE from 'three';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { SnowPatchId } from '../../engine/types';
import {
  createGlbEffectUniforms,
  createHolidayDepthMaterial,
  patchGlbMaterialWithHolidayEffects,
  patchMaterialWithStardustDissolve,
} from '../glbShaders';
import {
  buildSculptedSnowfieldGeometry,
  createContactAoTexture,
  createGroundBounceTexture,
  type GlbSceneAssetUrls,
  type GlbTreeAssembly,
} from '../glbTreeLoader';
import type { HolidayMaterialPalette } from '../materials';
import { createSoftParticleSprite } from '../textures';
import { buildBaroquePavilion, type BaroquePrototypeMode } from './baroquePavilion';
import {
  buildProceduralFoliageCanopy,
  evalTreeConeRadius,
  type FoliagePrototypeMode,
  type TreeConeMetrics,
} from './foliagePrototypes';
import { buildProceduralTreeOrnaments } from './treeOrnaments';

export interface ProceduralTreeOptions {
  readonly foliageMode: FoliagePrototypeMode;
  readonly baroqueMode: BaroquePrototypeMode;
}

function upgradeBearToPhysicalMaterial(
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

function disposeObject3D(rootObj: THREE.Object3D): void {
  const geos = new Set<THREE.BufferGeometry>();
  const mats = new Set<THREE.Material>();
  const texs = new Set<THREE.Texture>();
  rootObj.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    if ((obj as THREE.SkinnedMesh).isSkinnedMesh) {
      (obj as THREE.SkinnedMesh).skeleton?.dispose();
    }
    if (obj.geometry && !geos.has(obj.geometry)) {
      geos.add(obj.geometry);
      obj.geometry.dispose();
    }
    const list = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const m of list) {
      if (!m || mats.has(m)) continue;
      mats.add(m);
      if (m instanceof THREE.MeshStandardMaterial) {
        for (const t of [m.map, m.normalMap, m.roughnessMap, m.metalnessMap, m.aoMap, m.emissiveMap]) {
          if (t && !texs.has(t)) {
            texs.add(t);
            t.dispose();
          }
        }
      }
      m.dispose();
    }
  });
}

function normalizeForMerge(rawGeo: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = rawGeo.index ? rawGeo.toNonIndexed() : rawGeo.clone();
  if (!g.attributes.normal) g.computeVertexNormals();
  if (!g.attributes.uv) {
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position!.count * 2), 2));
  }
  return g;
}

const ALL_SNOW_PATCH_IDS: readonly SnowPatchId[] = [
  'star_cap',
  'crown_top',
  'crown_upper_left',
  'crown_upper_right',
  'medallion_ledge',
  'belt_top_rim',
  'sign_ridge',
  'belt_bottom_rim',
  'skirt_eaves',
  'pavilion_roof',
  'side_wings',
  'bear_hat_box',
];

/**
 * Loads ONLY the two lightweight plush bear GLBs + standalone 151 KB 3D lettering GLB
 * (skipping the 11.12 MB AI tree GLB completely!) and constructs the entire Christmas tree
 * procedurally in Three.js matching the exact measured architectural layout, landmarks,
 * lighting circuits, elastic sway, and bear docking interfaces.
 */
export async function loadProceduralChristmasTreeAssembly(
  assets: GlbSceneAssetUrls,
  renderer: THREE.WebGLRenderer,
  palette: HolidayMaterialPalette,
  options: ProceduralTreeOptions,
  onProgress?: (fraction: number) => void,
): Promise<GlbTreeAssembly> {
  if (renderer.getContext().isContextLost()) {
    throw new Error('WebGL context is lost; aborting procedural assembly load');
  }

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const textures: THREE.Texture[] = [];

  const ktx2Loader = new KTX2Loader();
  ktx2Loader.setTranscoderPath('./basis/');
  ktx2Loader.detectSupport(renderer);
  const initKtx2 = (ktx2Loader as unknown as { init?: () => Promise<void> }).init;
  if (typeof initKtx2 === 'function') {
    void initKtx2.call(ktx2Loader).catch(() => {});
  }

  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  loader.setKTX2Loader(ktx2Loader);

  const hasTextSignUrl = Boolean(assets.textSignUrl);
  const progressParts = [0, 0, hasTextSignUrl ? 0 : 1];
  const weights = hasTextSignUrl ? ([0.20, 0.72, 0.08] as const) : ([0.22, 0.78, 0] as const);
  const fallbackBytes = assets.isMobile
    ? ([400_000, 1_375_000, 155_000] as const)
    : ([1_022_000, 4_305_000, 155_000] as const);

  const reportProgress = (): void => {
    if (!onProgress) return;
    onProgress(
      Math.min(
        1,
        progressParts[0]! * weights[0] + progressParts[1]! * weights[1] + progressParts[2]! * weights[2],
      ),
    );
  };

  const loadAsset = (url: string, slot: number) =>
    new Promise<Awaited<ReturnType<GLTFLoader['loadAsync']>>>((resolve, reject) => {
      loader.load(
        url,
        (res) => {
          progressParts[slot] = 1;
          reportProgress();
          resolve(res);
        },
        (evt) => {
          if (evt.lengthComputable && evt.total > 0) {
            progressParts[slot] = Math.min(1, evt.loaded / evt.total);
            reportProgress();
          } else if (evt.loaded > 0) {
            progressParts[slot] = Math.min(0.95, evt.loaded / (fallbackBytes[slot] ?? 1_500_000));
            reportProgress();
          }
        },
        (err) => reject(err),
      );
    });

  let archGltf: Awaited<ReturnType<GLTFLoader['loadAsync']>>;
  let giantGltf: Awaited<ReturnType<GLTFLoader['loadAsync']>>;
  let textGltf: Awaited<ReturnType<GLTFLoader['loadAsync']>> | null = null;
  try {
    const tasks: Array<Promise<Awaited<ReturnType<GLTFLoader['loadAsync']>>>> = [
      loadAsset(assets.archBearUrl, 0),
      loadAsset(assets.giantBearUrl, 1),
    ];
    if (assets.textSignUrl) {
      tasks.push(loadAsset(assets.textSignUrl, 2));
    }
    const settled = await Promise.allSettled(tasks);
    const bearFailure = settled.slice(0, 2).find((r): r is PromiseRejectedResult => r.status === 'rejected');
    if (bearFailure) {
      for (const item of settled) {
        if (item.status === 'fulfilled') disposeObject3D(item.value.scene);
      }
      throw bearFailure.reason;
    }
    archGltf = (settled[0] as PromiseFulfilledResult<Awaited<ReturnType<GLTFLoader['loadAsync']>>>).value;
    giantGltf = (settled[1] as PromiseFulfilledResult<Awaited<ReturnType<GLTFLoader['loadAsync']>>>).value;
    if (settled[2]?.status === 'fulfilled') {
      textGltf = settled[2].value;
    }
  } finally {
    ktx2Loader.dispose();
  }

  const buildStartMs = performance.now();

  const root = new THREE.Group();
  const modelRoot = new THREE.Group();
  root.add(modelRoot);

  // =========================================================================
  // 1. IDENTICAL MAHOGANY & BRASS MUSIC-BOX PLINTH + BATCHED SNOWFIELD & RINGS
  // =========================================================================
  const plinthGroup = new THREE.Group();
  root.add(plinthGroup);

  const plazaDeckGeo = new THREE.CylinderGeometry(4.42, 4.48, 0.16, 64);
  plazaDeckGeo.translate(0, -0.08, 0);
  const snowfieldGeo = buildSculptedSnowfieldGeometry(4.41, 112, 40);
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

  // Merge all 3 brass plinth collars into 1 draw call
  const brassRingSpecs: ReadonlyArray<readonly [number, number, number, number]> = [
    [4.57, 0.048, 14, -0.19],
    [4.535, 0.022, 10, -0.565],
    [4.725, 0.048, 14, -0.69],
  ];
  const brassParts: THREE.BufferGeometry[] = [];
  for (const [r, tube, radSeg, y] of brassRingSpecs) {
    const tGeo = new THREE.TorusGeometry(r, tube, radSeg, 72);
    tGeo.rotateX(Math.PI / 2);
    tGeo.translate(0, y, 0);
    brassParts.push(normalizeForMerge(tGeo));
    tGeo.dispose();
  }
  const mergedBrassGeo = mergeGeometries(brassParts, false);
  for (const bp of brassParts) bp.dispose();

  // Merge plaza deck, sculpted snowfield, and 5 perimeter snowdrifts into 1 draw call!
  const snowParts: THREE.BufferGeometry[] = [
    normalizeForMerge(plazaDeckGeo),
    normalizeForMerge(snowfieldGeo),
  ];
  plazaDeckGeo.dispose();
  snowfieldGeo.dispose();

  const snowMoundSpecs: readonly { x: number; z: number; sx: number; sy: number; sz: number }[] = [
    { x: 0.78, z: 1.95, sx: 0.92, sy: 0.14, sz: 0.72 },
    { x: 1.24, z: 0.28, sx: 0.72, sy: 0.12, sz: 0.56 },
    { x: -2.55, z: 1.48, sx: 0.88, sy: 0.14, sz: 0.68 },
    { x: -0.15, z: 2.95, sx: 1.05, sy: 0.13, sz: 0.64 },
    { x: 2.75, z: -0.55, sx: 0.95, sy: 0.15, sz: 0.74 },
  ];
  for (const spec of snowMoundSpecs) {
    const mGeo = new THREE.SphereGeometry(1, 20, 14);
    mGeo.scale(spec.sx, spec.sy, spec.sz);
    mGeo.translate(spec.x, -0.01, spec.z);
    snowParts.push(normalizeForMerge(mGeo));
    mGeo.dispose();
  }
  const mergedSnowPlinthGeo = mergeGeometries(snowParts, false);
  for (const sp of snowParts) sp.dispose();

  geometries.push(woodBaseGeo);
  if (mergedBrassGeo) geometries.push(mergedBrassGeo);
  if (mergedSnowPlinthGeo) geometries.push(mergedSnowPlinthGeo);

  // =========================================================================
  // 2. PROCEDURAL CHRISTMAS TREE MODULES (EXACT MEASURED COORDINATE CONTRACT)
  // =========================================================================
  const treeAxisX = -0.88;
  const treeAxisZ = -0.45;
  const treeHeight = 8.05;
  const bearZoneX = treeAxisX + 1.65;

  const coneMetrics: TreeConeMetrics = {
    axisX: treeAxisX,
    axisZ: treeAxisZ,
    baseY: 1.52,
    topY: 6.56,
    baseRadius: 1.48,
    topRadius: 0.20,
  };

  const uniforms = createGlbEffectUniforms(treeAxisX, treeAxisZ, treeHeight, bearZoneX);
  const sharedDepthMat = createHolidayDepthMaterial(uniforms);
  materials.push(sharedDepthMat);

  // Clone plinth materials locally & attach skinning-safe stardust dissolve so the snowfield & base dissolve with the tree
  const snowPlinthMat = palette.plazaSnow.clone();
  const woodBaseMat = palette.mahoganyWood.clone();
  const brassPlinthMat = palette.brushedGold.clone();
  patchMaterialWithStardustDissolve(snowPlinthMat, uniforms, 'plinth-snow-dissolve-v1');
  patchMaterialWithStardustDissolve(woodBaseMat, uniforms, 'plinth-wood-dissolve-v1');
  patchMaterialWithStardustDissolve(brassPlinthMat, uniforms, 'plinth-brass-dissolve-v1');
  materials.push(snowPlinthMat, woodBaseMat, brassPlinthMat);

  if (mergedSnowPlinthGeo) {
    const snowPlinth = new THREE.Mesh(mergedSnowPlinthGeo, snowPlinthMat);
    snowPlinth.receiveShadow = true;
    plinthGroup.add(snowPlinth);
  }

  const woodBase = new THREE.Mesh(woodBaseGeo, woodBaseMat);
  woodBase.receiveShadow = true;
  plinthGroup.add(woodBase);

  if (mergedBrassGeo) {
    const brassCollars = new THREE.Mesh(mergedBrassGeo, brassPlinthMat);
    plinthGroup.add(brassCollars);
  }

  const snowSurfaceSamples = new Map<SnowPatchId, THREE.Vector3[]>();
  for (const id of ALL_SNOW_PATCH_IDS) {
    snowSurfaceSamples.set(id, []);
  }

  // Build Foliage (Flagship A2 feathery pine needles with plush heavy snow contrast)
  const foliage = buildProceduralFoliageCanopy(
    options.foliageMode,
    coneMetrics,
    uniforms,
    sharedDepthMat,
    snowSurfaceSamples,
  );
  modelRoot.add(foliage.group);

  // Build Ornaments, Star, Diamond Medallions, Dual Marquee Belts, 3D Gold Bows & Baubles
  const ornaments = buildProceduralTreeOrnaments(
    coneMetrics,
    uniforms,
    sharedDepthMat,
    textGltf === null,
  );
  modelRoot.add(ornaments.group);

  // Build Baroque Theater Pavilion & Mini-Tree Colonnade (Flagship Hybrid B1+B2 & feathery pine needles)
  const pavilion = buildBaroquePavilion(
    options.baroqueMode,
    treeAxisX,
    treeAxisZ,
    uniforms,
    sharedDepthMat,
    foliage.sharedNeedleMaterial,
    foliage.sharedSprigGeometry,
  );
  modelRoot.add(pavilion.group);

  // =========================================================================
  // 2b. MOUNT STANDALONE 3D "Happy Christmas" LETTERING (T1: 151 KB)
  // =========================================================================
  const mountedExternalScenes: THREE.Object3D[] = [];
  let textFrontMaterial: THREE.MeshStandardMaterial | null = ornaments.signFrontMat;
  let textSideMaterial: THREE.MeshStandardMaterial | null = null;
  let externalTriangles = 0;

  if (textGltf) {
    const textScene = textGltf.scene;
    const textWrapper = new THREE.Group();
    // Exact scale matching original 8.05-unit tree normalization (8.05 / 0.9459)
    const textScale = 8.05 / 0.9459;
    textScene.scale.setScalar(textScale);
    textWrapper.add(textScene);
    textWrapper.updateMatrixWorld(true);

    const tBox = new THREE.Box3().setFromObject(textScene);
    const tCenter = new THREE.Vector3();
    tBox.getCenter(tCenter);

    const targetSignY = 2.81;
    const coneFrontZ = treeAxisZ + evalTreeConeRadius(coneMetrics, targetSignY);
    // Seat the curved 3D lettering cleanly clearing outer pine needles between the dual marquee belts
    textScene.position.set(
      treeAxisX - tCenter.x,
      targetSignY - tCenter.y,
      coneFrontZ + 0.375 - tBox.max.z,
    );
    modelRoot.add(textWrapper);
    textWrapper.updateMatrixWorld(true);
    mountedExternalScenes.push(textScene);

    textScene.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      obj.castShadow = true;
      obj.receiveShadow = true;
      obj.customDepthMaterial = sharedDepthMat;
      const geo = obj.geometry as THREE.BufferGeometry;
      externalTriangles += Math.round((geo.index?.count ?? geo.attributes.position?.count ?? 0) / 3);
      const matList = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of matList) {
        if (!(m instanceof THREE.MeshStandardMaterial)) continue;
        m.envMapIntensity = 1.35;
        if (m.name.includes('Front') || m.name.includes('WarmWhite')) {
          textFrontMaterial = m;
          m.emissive.set('#ffe29c');
          m.emissiveIntensity = 0.05;
        } else {
          textSideMaterial = m;
          m.emissive.set('#ffb844');
          m.emissiveIntensity = 0.02;
        }
        patchGlbMaterialWithHolidayEffects(m, uniforms, {
          enableSnow: true,
          enableTextureLights: false,
          snowStrength: 0.30,
          cacheKey: `proc-glb-text-${m.name || 'mat'}-v2`,
          materialRole: 'text',
        });
      }
    });
  }

  // Populate snow launch points on star, pavilion roof, side wings & giant bear hat/box
  const giantBearWorldPos = new THREE.Vector3(treeAxisX + 2.52, -0.015, 0.78);
  const archStagePos = pavilion.archStagePosition;

  snowSurfaceSamples.get('star_cap')?.push(new THREE.Vector3(treeAxisX, 7.65, treeAxisZ));
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    snowSurfaceSamples
      .get('side_wings')
      ?.push(new THREE.Vector3(treeAxisX + Math.sin(a) * 1.72, 1.18, treeAxisZ + Math.cos(a) * 1.72));
  }
  for (let i = -4; i <= 4; i++) {
    snowSurfaceSamples
      .get('pavilion_roof')
      ?.push(new THREE.Vector3(treeAxisX + i * 0.18, 1.74, treeAxisZ + 1.52));
  }
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    snowSurfaceSamples
      .get('bear_hat_box')
      ?.push(
        new THREE.Vector3(
          giantBearWorldPos.x + Math.sin(a) * 0.50,
          1.55 + (i % 4) * 0.28,
          giantBearWorldPos.z + Math.cos(a) * 0.50,
        ),
      );
  }

  const proceduralBuildMs = Math.round(performance.now() - buildStartMs);

  // =========================================================================
  // 3. CONTACT AO & WARM GROUND BOUNCE DECALS
  // =========================================================================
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
  treeAoGeo.rotateX(-Math.PI / 2);
  treeAoGeo.translate(treeAxisX, 0.007, treeAxisZ + 0.15);
  const bearAoGeo = new THREE.CircleGeometry(1.32, 32);
  bearAoGeo.rotateX(-Math.PI / 2);
  bearAoGeo.translate(giantBearWorldPos.x, 0.007, giantBearWorldPos.z);
  const mergedAoGeo = mergeGeometries([normalizeForMerge(treeAoGeo), normalizeForMerge(bearAoGeo)], false);
  treeAoGeo.dispose();
  bearAoGeo.dispose();
  if (mergedAoGeo) {
    geometries.push(mergedAoGeo);
    root.add(new THREE.Mesh(mergedAoGeo, aoMat));
  }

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
  groundBounce.position.set(treeAxisX + 0.35, 0.012, treeAxisZ + 0.45);
  root.add(groundBounce);

  // =========================================================================
  // 4. MOUNT EXISTING HIGH-FIDELITY PLUSH BEARS AT EXACT SAME COORDINATES
  // =========================================================================
  const texAniso = assets.isMobile ? 2 : 8;

  const mountBear = (
    sceneObj: THREE.Object3D,
    targetH: number,
    worldPos: THREE.Vector3,
    rotY: number,
    enableSnow: boolean,
    castShadow: boolean,
  ): void => {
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
    mountedExternalScenes.push(sceneObj);

    sceneObj.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      obj.castShadow = castShadow;
      obj.receiveShadow = true;
      const isSkinned = (obj as THREE.SkinnedMesh).isSkinnedMesh === true;
      if (isSkinned) {
        // Prevent frustum culling artifacts while the Blender skeletal idle animation tilts & waves
        obj.frustumCulled = false;
      }
      const geo = obj.geometry as THREE.BufferGeometry;
      externalTriangles += Math.round((geo.index?.count ?? geo.attributes.position?.count ?? 0) / 3);
      const isArrayMat = Array.isArray(obj.material);
      const matList = isArrayMat ? (obj.material as THREE.Material[]) : [obj.material as THREE.Material];
      const nextMats = matList.map((m) => {
        if (!(m instanceof THREE.MeshStandardMaterial)) return m;
        for (const tex of [m.map, m.normalMap, m.roughnessMap, m.metalnessMap]) {
          if (tex) tex.anisotropy = texAniso;
        }
        const phys = upgradeBearToPhysicalMaterial(m, {
          sheen: 0.78,
          sheenRoughness: 0.65,
          sheenColor: new THREE.Color('#ffe8cf'),
          clearcoat: 0.0,
          roughness: isSkinned ? Math.max(m.roughness, 0.82) : m.roughness,
          metalness: isSkinned ? Math.min(m.metalness, 0.04) : m.metalness,
          envMapIntensity: 0.92,
        });
        // Preserve native Three.js USE_SKINNING vertex deformation for rigged Blender bears while still supporting stardust dissolve!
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
  };

  mountBear(archGltf.scene, 0.84, archStagePos, 0, false, false);
  mountBear(giantGltf.scene, 2.34, giantBearWorldPos, -0.18, true, true);

  let archBearMixer: THREE.AnimationMixer | null = null;
  if (archGltf.animations && archGltf.animations.length > 0) {
    archBearMixer = new THREE.AnimationMixer(archGltf.scene);
    const clip = archGltf.animations[0]!;
    const action = archBearMixer.clipAction(clip);
    action.setLoop(THREE.LoopRepeat, Infinity);
    action.play();
  }

  // =========================================================================
  // 5. STAR HALO & 4 WARM HOLIDAY POINT LIGHTS
  // =========================================================================
  const starCenter = new THREE.Vector3(treeAxisX, 7.42, treeAxisZ);
  const signCenter = new THREE.Vector3(treeAxisX, 2.81, treeAxisZ + 1.15);
  const archCenter = new THREE.Vector3(archStagePos.x, 0.92, archStagePos.z + 0.16);
  const bearCenter = new THREE.Vector3(giantBearWorldPos.x, 1.48, giantBearWorldPos.z);

  const starHaloGroup = new THREE.Group();
  starHaloGroup.position.copy(starCenter);

  const starCoreGeo = new THREE.OctahedronGeometry(0.092, 1);
  // Merge all 4 starbeam rays into 1 draw call
  const rayParts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 4; i++) {
    const rGeo = new THREE.OctahedronGeometry(0.044, 0);
    const len = i < 2 ? 1.28 : 0.88;
    rGeo.scale(0.32, len / 0.044, 0.32);
    rGeo.rotateZ((i * Math.PI) / 4);
    rayParts.push(normalizeForMerge(rGeo));
    rGeo.dispose();
  }
  const mergedRaysGeo = mergeGeometries(rayParts, false);
  for (const rp of rayParts) rp.dispose();
  geometries.push(starCoreGeo);
  if (mergedRaysGeo) geometries.push(mergedRaysGeo);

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

  starHaloGroup.add(new THREE.Mesh(starCoreGeo, starCoreMat));
  const starSprite = new THREE.Sprite(starSpriteMat);
  starSprite.scale.setScalar(1.62);
  starHaloGroup.add(starSprite);
  if (mergedRaysGeo) {
    starHaloGroup.add(new THREE.Mesh(mergedRaysGeo, rayMat));
  }
  root.add(starHaloGroup);

  const archPointLight = new THREE.PointLight('#ffbd5e', 0, 6.2, 1.45);
  archPointLight.position.set(treeAxisX, 1.08, treeAxisZ + 0.92);
  root.add(archPointLight);

  const treeWarmFillLight = new THREE.PointLight('#ffc36b', 0, 10.5, 1.4);
  treeWarmFillLight.position.set(signCenter.x + 0.25, signCenter.y + 0.55, signCenter.z + 2.0);
  root.add(treeWarmFillLight);

  const coreGlowLight = new THREE.PointLight('#ffbd62', 0, 6.8, 1.65);
  coreGlowLight.position.set(treeAxisX, 3.65, treeAxisZ + 0.48);
  root.add(coreGlowLight);

  const starPointLight = new THREE.PointLight('#ffe294', 0, 7.2, 1.45);
  starPointLight.position.set(starCenter.x, starCenter.y, starCenter.z + 0.45);
  root.add(starPointLight);

  let snowSampleCount = 0;
  for (const list of snowSurfaceSamples.values()) snowSampleCount += list.length;

  const totalTriangles = foliage.triangleCount + ornaments.triangleCount + pavilion.triangleCount + externalTriangles;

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
    snappedGarlandBulbsMat: ornaments.garlandBulbMat,
    snappedMarqueeBulbsMat: ornaments.marqueeBulbMat,
    pavilionBulbsMat: pavilion.pavilionBulbMat,
    starBodyMat: ornaments.starMetalMat,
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
      snappedBulbCount: ornaments.bulbCount,
      snowSampleCount,
      proceduralBuildMs,
    },
    updateAnimatedProps(_elapsedSec: number, litProgress: number, _nightProgress: number, dtSec = 0) {
      if (archBearMixer && dtSec > 0) {
        // Gentle calm breathing when snowy; livelier cheerful wave when the Christmas tree illuminates!
        archBearMixer.update(dtSec * (0.85 + litProgress * 0.38));
      }
    },
    dispose() {
      if (archBearMixer) {
        archBearMixer.stopAllAction();
        archBearMixer.uncacheRoot(archGltf.scene);
      }
      foliage.dispose();
      ornaments.dispose();
      pavilion.dispose();
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
      for (const t of textures) t.dispose();
      for (const part of mountedExternalScenes) disposeObject3D(part);
    },
  };
}
