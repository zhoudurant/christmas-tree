import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  patchGlbMaterialWithHolidayEffects,
  type GlbEffectUniforms,
} from '../glbShaders';
import {
  createBaroqueScrollMaps,
  createCandyCaneTexture,
  createCheckeredSkirtTexture,
  createVelvetNormalMap,
} from './proceduralTextures';

export type BaroquePrototypeMode = 'hybrid' | 'b1' | 'b2';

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
 * Builds the ornate symmetric baroque scalloped crest shape from the reference design:
 * graceful central arch peak flanked by sweeping double-curve baroque shoulders.
 */
function buildBaroquePlaqueShape(width: number, height: number): THREE.Shape {
  const hw = width * 0.5;
  const hh = height * 0.5;
  const s = new THREE.Shape();
  s.moveTo(-hw, -hh * 0.65);
  // Left side scroll ear
  s.bezierCurveTo(-hw - 0.08, -hh * 0.15, -hw - 0.05, hh * 0.52, -hw * 0.72, hh * 0.62);
  // Upper-left wave into central baroque crown crest
  s.bezierCurveTo(-hw * 0.44, hh * 0.72, -hw * 0.28, hh * 1.12, 0, hh * 1.14);
  // Upper-right mirror
  s.bezierCurveTo(hw * 0.28, hh * 1.12, hw * 0.44, hh * 0.72, hw * 0.72, hh * 0.62);
  // Right side scroll ear
  s.bezierCurveTo(hw + 0.05, hh * 0.52, hw + 0.08, -hh * 0.15, hw, -hh * 0.65);
  // Bottom scalloped arch welcoming the theater entrance
  s.bezierCurveTo(hw * 0.72, -hh * 0.96, hw * 0.36, -hh * 0.55, 0, -hh * 0.46);
  s.bezierCurveTo(-hw * 0.36, -hh * 0.55, -hw * 0.72, -hh * 0.96, -hw, -hh * 0.65);
  return s;
}

/**
 * Builds sculpted variable-width 3D baroque gold scrollwork (upgraded B1 / Hybrid overlay):
 * prominent central fleur-de-lis & shell crest, thick tapered S-scrolls, sweeping wing curls,
 * and royal gold pearl cabochons that catch crisp directional highlights at any angle.
 */
function build3DBaroqueScrollworkGroup(
  goldMat: THREE.Material,
  brightGoldMat: THREE.Material,
  geometries: THREE.BufferGeometry[],
  thicknessScale = 1.25,
): THREE.Group {
  const g = new THREE.Group();

  const addMirroredTube = (
    points: ReadonlyArray<readonly [number, number, number]>,
    radius: number,
    mat: THREE.Material,
    tubularSegs = 26,
  ): void => {
    for (const dir of [1, -1]) {
      const curvePts = points.map(([x, y, z]) => new THREE.Vector3(x * dir, y, z));
      const curve = new THREE.CatmullRomCurve3(curvePts);
      const geo = new THREE.TubeGeometry(curve, tubularSegs, radius * thicknessScale, 8, false);
      // Taper tube tips gracefully along U (start & end slightly sleeker than plush midsection)
      const pos = geo.attributes.position as THREE.BufferAttribute;
      const radialSegs = 8;
      for (let i = 0; i <= tubularSegs; i++) {
        const u = i / tubularSegs;
        const center = curve.getPointAt(u);
        const taper = 0.62 + 0.48 * Math.sin(u * Math.PI);
        for (let j = 0; j <= radialSegs; j++) {
          const idx = i * (radialSegs + 1) + j;
          if (idx >= pos.count) continue;
          const vx = pos.getX(idx) - center.x;
          const vy = pos.getY(idx) - center.y;
          const vz = pos.getZ(idx) - center.z;
          pos.setXYZ(idx, center.x + vx * taper, center.y + vy * taper, center.z + vz * taper);
        }
      }
      geo.computeVertexNormals();
      geometries.push(geo);
      g.add(new THREE.Mesh(geo, mat));
    }
  };

  // Central crest shell & fleur-de-lis finial
  addMirroredTube(
    [
      [0, 0.255, 0.016],
      [0.06, 0.215, 0.036],
      [0.095, 0.125, 0.034],
      [0.036, 0.045, 0.03],
      [0.082, -0.048, 0.028],
      [0.0, -0.145, 0.02],
    ],
    0.02,
    brightGoldMat,
    24,
  );

  // Sweeping primary baroque S-scroll ribs
  addMirroredTube(
    [
      [0.055, 0.068, 0.024],
      [0.185, 0.182, 0.036],
      [0.365, 0.148, 0.034],
      [0.44, 0.024, 0.03],
      [0.345, -0.092, 0.026],
      [0.242, -0.042, 0.028],
      [0.295, 0.032, 0.032],
    ],
    0.021,
    brightGoldMat,
    28,
  );

  // Lower counter-scroll framing the scalloped theater cornice
  addMirroredTube(
    [
      [0.085, -0.06, 0.022],
      [0.235, -0.165, 0.03],
      [0.445, -0.142, 0.032],
      [0.545, -0.02, 0.03],
      [0.49, 0.105, 0.026],
    ],
    0.017,
    goldMat,
    24,
  );

  // Outer wing flourishes
  addMirroredTube(
    [
      [0.495, 0.024, 0.024],
      [0.625, 0.125, 0.034],
      [0.765, 0.072, 0.03],
      [0.782, -0.062, 0.028],
      [0.665, -0.132, 0.026],
      [0.605, -0.042, 0.03],
    ],
    0.017,
    goldMat,
    24,
  );

  // Sculpted central royal medallion cabochon + pearl studs accenting scroll volutes
  const cabochonGeo = new THREE.SphereGeometry(0.038, 12, 10);
  cabochonGeo.scale(1.0, 1.35, 0.58);
  const studGeo = new THREE.SphereGeometry(0.024, 10, 8);
  geometries.push(cabochonGeo, studGeo);

  const cabochon = new THREE.Mesh(cabochonGeo, brightGoldMat);
  cabochon.position.set(0, 0.055, 0.032);
  g.add(cabochon);

  const studPositions: ReadonlyArray<readonly [number, number, number]> = [
    [0, 0.258, 0.036],
    [0, -0.145, 0.034],
    [0.295, 0.032, 0.04],
    [0.605, -0.042, 0.038],
    [0.425, 0.165, 0.036],
    [0.16, -0.135, 0.032],
  ];
  for (const [x, y, z] of studPositions) {
    const dirs = x === 0 ? [1] : [1, -1];
    for (const dir of dirs) {
      const stud = new THREE.Mesh(studGeo, brightGoldMat);
      stud.position.set(x * dir, y, z);
      g.add(stud);
    }
  }

  return g;
}

/**
 * Builds a realistic red-and-white striped candy cane pillar with curved hook & gold base.
 */
function buildCandyCaneMesh(
  candyMat: THREE.Material,
  goldMat: THREE.Material,
  geometries: THREE.BufferGeometry[],
  height = 0.88,
  hookDir = 1,
): THREE.Group {
  const g = new THREE.Group();
  const pts: THREE.Vector3[] = [];
  const straightH = height * 0.78;
  for (let i = 0; i <= 8; i++) {
    pts.push(new THREE.Vector3(0, (i / 8) * straightH, 0));
  }
  const hookR = height * 0.13;
  for (let i = 1; i <= 12; i++) {
    const a = (i / 12) * Math.PI;
    pts.push(
      new THREE.Vector3(
        hookDir * (hookR - Math.cos(a) * hookR),
        straightH + Math.sin(a) * hookR,
        0,
      ),
    );
  }
  pts.push(new THREE.Vector3(hookDir * hookR * 2, straightH - hookR * 0.32, 0));

  const curve = new THREE.CatmullRomCurve3(pts);
  const caneGeo = new THREE.TubeGeometry(curve, 32, 0.042, 10, false);
  const baseGeo = new THREE.CylinderGeometry(0.068, 0.082, 0.04, 16);
  geometries.push(caneGeo, baseGeo);

  g.add(new THREE.Mesh(caneGeo, candyMat));

  const base = new THREE.Mesh(baseGeo, goldMat);
  base.position.y = 0.02;
  g.add(base);

  return g;
}

interface MiniTreeNeedlePlacement {
  readonly position: THREE.Vector3;
  readonly rotY: number;
}

/**
 * Builds one of the iconic surrounding mini Christmas trees from the reference:
 * checkered crimson-white base skirt + golden X-lattice fence + dark shaded inner core +
 * red/gold baubles + golden finial star. Feathery pine needle sprigs are emitted into a single
 * shared InstancedMesh for ultra-low draw calls!
 */
function buildMiniColonnadeTree(
  spruceCoreMat: THREE.Material,
  goldMat: THREE.Material,
  brightGoldMat: THREE.Material,
  burgundyVelvetMat: THREE.Material,
  skirtMat: THREE.Material,
  redGlassMat: THREE.Material,
  bulbMat: THREE.Material,
  geometries: THREE.BufferGeometry[],
  hasFeatheryNeedles: boolean,
): THREE.Group {
  const g = new THREE.Group();

  // Checkered harlequin pedestal skirt (open-ended cylinder avoids radial UV pinching on top cap!)
  const skirtWallGeo = new THREE.CylinderGeometry(0.28, 0.31, 0.16, 24, 1, true);
  const skirtTopCapGeo = new THREE.CylinderGeometry(0.28, 0.28, 0.016, 24);
  const rimGeo = new THREE.TorusGeometry(0.292, 0.015, 8, 28);
  geometries.push(skirtWallGeo, skirtTopCapGeo, rimGeo);

  const skirtWall = new THREE.Mesh(skirtWallGeo, skirtMat);
  skirtWall.position.y = 0.08;
  g.add(skirtWall);

  const skirtTopCap = new THREE.Mesh(skirtTopCapGeo, burgundyVelvetMat);
  skirtTopCap.position.y = 0.155;
  g.add(skirtTopCap);

  const rim = new THREE.Mesh(rimGeo, goldMat);
  rim.rotation.x = Math.PI / 2;
  rim.position.y = 0.162;
  g.add(rim);

  // Golden X-lattice lower railing wrapped around the mini tree base
  const latticeTopY = 0.44;
  const latticeBotY = 0.17;
  const latticeR = 0.27;
  const topRingGeo = new THREE.TorusGeometry(latticeR, 0.011, 8, 24);
  geometries.push(topRingGeo);
  const topRing = new THREE.Mesh(topRingGeo, goldMat);
  topRing.rotation.x = Math.PI / 2;
  topRing.position.y = latticeTopY;
  g.add(topRing);

  const strutGeo = new THREE.CylinderGeometry(0.007, 0.007, 0.34, 6);
  geometries.push(strutGeo);
  const segments = 10;
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    const x = Math.sin(a) * latticeR;
    const z = Math.cos(a) * latticeR;
    for (const lean of [-0.52, 0.52]) {
      const strut = new THREE.Mesh(strutGeo, goldMat);
      strut.position.set(x, (latticeTopY + latticeBotY) * 0.5, z);
      strut.rotation.y = a;
      strut.rotation.z = lean;
      g.add(strut);
    }
  }

  // Slim dark shaded inner trunk core deeply buried inside dense pine needle tiers (never peeks out!)
  const coreGeo = hasFeatheryNeedles
    ? new THREE.CylinderGeometry(0.01, 0.095, 0.98, 12)
    : new THREE.ConeGeometry(0.28, 1.0, 14, 1);
  geometries.push(coreGeo);
  const coreMesh = new THREE.Mesh(coreGeo, spruceCoreMat);
  coreMesh.position.y = 0.69;
  g.add(coreMesh);

  // Tiny crimson & gold baubles perched naturally on the plush outer pine needle silhouette
  const ballGeo = new THREE.SphereGeometry(0.024, 8, 6);
  const miniBulbGeo = new THREE.SphereGeometry(0.013, 6, 5);
  geometries.push(ballGeo, miniBulbGeo);
  for (let i = 0; i < 24; i++) {
    const t = i / 23;
    const y = 0.28 + t * 0.88;
    const r = THREE.MathUtils.lerp(0.25, 0.068, t);
    const a = i * 2.39996;
    const ball = new THREE.Mesh(ballGeo, i % 2 === 0 ? redGlassMat : brightGoldMat);
    ball.position.set(Math.sin(a) * r, y, Math.cos(a) * r);
    g.add(ball);
  }
  for (let i = 0; i < 14; i++) {
    const t = i / 13;
    const y = 0.34 + t * 0.80;
    const r = THREE.MathUtils.lerp(0.255, 0.072, t);
    const a = i * 2.39996 + 1.15;
    const bulb = new THREE.Mesh(miniBulbGeo, bulbMat);
    bulb.position.set(Math.sin(a) * r, y, Math.cos(a) * r);
    g.add(bulb);
  }

  // Faceted miniature 8-ray golden topper star matching the main crowning Bethlehem star
  const miniStarGeo = new THREE.OctahedronGeometry(0.044, 0);
  miniStarGeo.scale(0.95, 1.45, 0.42);
  const miniStarCrossGeo = new THREE.OctahedronGeometry(0.036, 0);
  miniStarCrossGeo.scale(1.35, 0.65, 0.40);
  geometries.push(miniStarGeo, miniStarCrossGeo);
  const miniStarA = new THREE.Mesh(miniStarGeo, brightGoldMat);
  miniStarA.position.y = 1.27;
  g.add(miniStarA);
  const miniStarB = new THREE.Mesh(miniStarCrossGeo, brightGoldMat);
  miniStarB.position.y = 1.27;
  g.add(miniStarB);

  return g;
}

/**
 * Merges every static Mesh under `sourceRoot` into one consolidated BufferGeometry per Material,
 * dramatically cutting drawCalls while preserving exact world transforms & UV attributes.
 */
function mergeStaticHierarchyByMaterial(
  sourceRoot: THREE.Object3D,
  targetGroup: THREE.Group,
  geometries: THREE.BufferGeometry[],
  depthMaterial: THREE.MeshDepthMaterial,
  shadowCastingMaterials: ReadonlySet<THREE.Material>,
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

    // Normalize attributes so mergeGeometries never fails across mixed primitives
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
    // Strip any stray extra attributes (e.g. color) so all parts share exact (position, normal, uv)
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
    batch.castShadow = shadowCastingMaterials.has(mat);
    batch.receiveShadow = true;
    if (batch.castShadow) {
      batch.customDepthMaterial = depthMaterial;
    }
    targetGroup.add(batch);
  }
}

export interface BaroquePavilionResult {
  readonly group: THREE.Group;
  readonly pavilionBulbMat: THREE.MeshStandardMaterial;
  readonly triangleCount: number;
  dispose(): void;
}

/**
 * Constructs the entire bottom Baroque theater pavilion, velvet curtains, feathery pine garland arch,
 * dual candy-cane railings, golden stage pedestal (aligned for arch-bear.glb), and the circular
 * colonnade of feathery mini Christmas trees with scalloped burgundy/gold fascia boards.
 *
 * All static pavilion parts are batch-merged by material so the entire architectural base renders
 * in ~10 drawCalls instead of 80+.
 */
export function buildBaroquePavilion(
  mode: BaroquePrototypeMode,
  axisX: number,
  axisZ: number,
  uniforms: GlbEffectUniforms,
  depthMaterial: THREE.MeshDepthMaterial,
  sharedNeedleMaterial?: THREE.MeshStandardMaterial | null,
  sharedSprigGeometry?: THREE.BufferGeometry | null,
): BaroquePavilionResult {
  const group = new THREE.Group();
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const disposables: Array<{ dispose(): void }> = [];
  const rng = createRng(20261226);

  const velvetNormal = createVelvetNormalMap();
  const candyTex = createCandyCaneTexture();
  const skirtTex = createCheckeredSkirtTexture();
  disposables.push(velvetNormal, candyTex, skirtTex);

  // Shared commercial PBR materials (all patched with unified snow & sway)
  const brushedGoldMat = new THREE.MeshStandardMaterial({
    color: '#e2bd69',
    roughness: 0.24,
    metalness: 0.90,
    envMapIntensity: 1.38,
  });
  const brightGoldMat = new THREE.MeshStandardMaterial({
    color: '#f3d487',
    roughness: 0.17,
    metalness: 0.94,
    envMapIntensity: 1.55,
  });
  const burgundyVelvetMat = new THREE.MeshPhysicalMaterial({
    color: '#630c18',
    normalMap: velvetNormal,
    normalScale: new THREE.Vector2(0.45, 0.45),
    roughness: 0.82,
    metalness: 0.04,
    sheen: 0.92,
    sheenRoughness: 0.58,
    sheenColor: new THREE.Color('#b83446'),
    envMapIntensity: 0.72,
  });
  const curtainMat = new THREE.MeshPhysicalMaterial({
    color: '#570914',
    normalMap: velvetNormal,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughness: 0.85,
    metalness: 0.02,
    sheen: 0.95,
    sheenRoughness: 0.52,
    sheenColor: new THREE.Color('#c43b4c'),
    side: THREE.DoubleSide,
  });
  const candyMat = new THREE.MeshPhysicalMaterial({
    map: candyTex,
    roughness: 0.16,
    metalness: 0.05,
    clearcoat: 1.0,
    clearcoatRoughness: 0.08,
    envMapIntensity: 1.15,
  });
  const skirtMat = new THREE.MeshStandardMaterial({
    map: skirtTex,
    roughness: 0.62,
    metalness: 0.04,
  });
  const miniSpruceCoreMat = new THREE.MeshStandardMaterial({
    color: '#10291b',
    roughness: 0.90,
    metalness: 0.02,
  });
  const redGlassMat = new THREE.MeshPhysicalMaterial({
    color: '#c41624',
    roughness: 0.12,
    metalness: 0.38,
    clearcoat: 1.0,
    clearcoatRoughness: 0.06,
    envMapIntensity: 1.4,
  });
  const pavilionBulbMat = new THREE.MeshStandardMaterial({
    color: '#efe2c6',
    emissive: new THREE.Color('#ffbd4c'),
    emissiveIntensity: 0,
    roughness: 0.18,
    metalness: 0.1,
  });

  materials.push(
    brushedGoldMat,
    brightGoldMat,
    burgundyVelvetMat,
    curtainMat,
    candyMat,
    skirtMat,
    miniSpruceCoreMat,
    redGlassMat,
    pavilionBulbMat,
  );

  for (const [idx, m] of [
    brushedGoldMat,
    brightGoldMat,
    burgundyVelvetMat,
    curtainMat,
    candyMat,
    skirtMat,
    miniSpruceCoreMat,
    redGlassMat,
  ].entries()) {
    patchGlbMaterialWithHolidayEffects(m, uniforms, {
      enableSnow: true,
      enableTextureLights: false,
      snowStrength: m === curtainMat ? 0.25 : 0.85,
      cacheKey: `proc-pavilion-mat-${idx}-v2`,
      materialRole: 'ornament',
    });
  }
  patchGlbMaterialWithHolidayEffects(pavilionBulbMat, uniforms, {
    enableSnow: false,
    enableTextureLights: false,
    snowStrength: 0,
    cacheKey: 'proc-pavilion-bulbs-v2',
    materialRole: 'ornament',
  });

  const hasFeatheryNeedles = Boolean(sharedNeedleMaterial && sharedSprigGeometry);
  const staticRoot = new THREE.Group();

  // =========================================================================
  // 1. FRONT BAROQUE THEATER ENTRANCE (aligned around arch-bear at x=axisX+0.09, z=1.40)
  // =========================================================================
  const stageX = axisX + 0.09;
  const stageZ = 1.40;
  const theaterGroup = new THREE.Group();
  theaterGroup.position.set(stageX, 0, stageZ);
  staticRoot.add(theaterGroup);

  // Two-step royal carpet plinth + golden circular turntable stage under arch-bear
  const carpetStepGeo = new THREE.BoxGeometry(1.58, 0.055, 1.38);
  const carpetTrimGeo = new THREE.BoxGeometry(1.62, 0.025, 1.42);
  const stageBaseGeo = new THREE.CylinderGeometry(0.46, 0.50, 0.075, 40);
  const stageMidGeo = new THREE.CylinderGeometry(0.36, 0.40, 0.075, 40);
  const stageTopRimGeo = new THREE.TorusGeometry(0.37, 0.016, 10, 40);
  geometries.push(carpetStepGeo, carpetTrimGeo, stageBaseGeo, stageMidGeo, stageTopRimGeo);

  const carpetTrim = new THREE.Mesh(carpetTrimGeo, brushedGoldMat);
  carpetTrim.position.set(0, 0.012, 0.06);
  theaterGroup.add(carpetTrim);

  const carpetStep = new THREE.Mesh(carpetStepGeo, burgundyVelvetMat);
  carpetStep.position.set(0, 0.036, 0.06);
  theaterGroup.add(carpetStep);

  const stageBase = new THREE.Mesh(stageBaseGeo, brushedGoldMat);
  stageBase.position.set(0, 0.095, 0);
  theaterGroup.add(stageBase);

  const stageMid = new THREE.Mesh(stageMidGeo, brightGoldMat);
  stageMid.position.set(0, 0.162, 0);
  theaterGroup.add(stageMid);

  const stageRim = new THREE.Mesh(stageTopRimGeo, brightGoldMat);
  stageRim.rotation.x = Math.PI / 2;
  stageRim.position.set(0, 0.195, 0);
  theaterGroup.add(stageRim);

  // Fluted golden classical columns framing the archway
  const colShaftGeo = new THREE.CylinderGeometry(0.065, 0.074, 1.24, 18);
  const colCapGeo = new THREE.CylinderGeometry(0.115, 0.072, 0.12, 18);
  const colBaseGeo = new THREE.CylinderGeometry(0.095, 0.115, 0.12, 18);
  geometries.push(colShaftGeo, colCapGeo, colBaseGeo);

  for (const sx of [-0.74, 0.74]) {
    const shaft = new THREE.Mesh(colShaftGeo, brushedGoldMat);
    shaft.position.set(sx, 0.72, 0.34);
    theaterGroup.add(shaft);

    const cap = new THREE.Mesh(colCapGeo, brightGoldMat);
    cap.position.set(sx, 1.38, 0.34);
    theaterGroup.add(cap);

    const cbase = new THREE.Mesh(colBaseGeo, brushedGoldMat);
    cbase.position.set(sx, 0.08, 0.34);
    theaterGroup.add(cbase);
  }

  // Open hollow archway side curtains (tied back neatly along left & right columns so center is 100% see-through!)
  const sideCurtainGeo = new THREE.CylinderGeometry(0.11, 0.16, 1.24, 14, 6, true, -Math.PI * 0.55, Math.PI * 1.1);
  const scPos = sideCurtainGeo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < scPos.count; i++) {
    const x = scPos.getX(i);
    const y = scPos.getY(i);
    const z = scPos.getZ(i);
    const tY = (y + 0.62) / 1.24; // 0 at bottom, 1 at top
    // Graceful cinched hourglass waist at tY ≈ 0.42 like tied-back theater velvet drapes
    const pinch = 1.0 - 0.34 * Math.exp(-Math.pow((tY - 0.42) * 3.8, 2));
    const pleat = 1.0 + Math.sin(Math.atan2(x, z) * 10) * 0.14;
    scPos.setX(i, x * pinch * pleat);
    scPos.setZ(i, z * pinch * pleat);
  }
  sideCurtainGeo.computeVertexNormals();
  geometries.push(sideCurtainGeo);

  const tieBandGeo = new THREE.TorusGeometry(0.105, 0.015, 8, 18);
  geometries.push(tieBandGeo);

  for (const sx of [-0.60, 0.60]) {
    const drape = new THREE.Mesh(sideCurtainGeo, curtainMat);
    drape.position.set(sx, 0.72, 0.24);
    drape.rotation.y = sx < 0 ? 0.55 : -0.55;
    theaterGroup.add(drape);

    const tie = new THREE.Mesh(tieBandGeo, brightGoldMat);
    tie.rotation.x = Math.PI / 2;
    tie.position.set(sx, 0.56, 0.24);
    theaterGroup.add(tie);
  }

  // Overhead portico ceiling connecting the front baroque marquee (z=1.76) seamlessly to the main pavilion ceiling
  // Sized neatly between the two front columns so it NEVER clips any side baroque plaques!
  const porticoRoofGeo = new THREE.BoxGeometry(1.38, 0.12, 0.78);
  const porticoTrimGeo = new THREE.BoxGeometry(1.42, 0.030, 0.82);
  geometries.push(porticoRoofGeo, porticoTrimGeo);

  const porticoRoof = new THREE.Mesh(porticoRoofGeo, burgundyVelvetMat);
  porticoRoof.position.set(0, 1.45, -0.02);
  theaterGroup.add(porticoRoof);

  const porticoTrim = new THREE.Mesh(porticoTrimGeo, brushedGoldMat);
  porticoTrim.position.set(0, 1.388, -0.02);
  theaterGroup.add(porticoTrim);

  // Scalloped upper valance swag curtain inside arch (leaves lower 0..1.18 completely hollow!)
  const valanceGeo = new THREE.TorusGeometry(0.62, 0.068, 10, 28, Math.PI);
  geometries.push(valanceGeo);
  const valance = new THREE.Mesh(valanceGeo, curtainMat);
  valance.position.set(0, 0.76, 0.28);
  theaterGroup.add(valance);

  // Dark core for the evergreen garland arch (wrapped with plush feathery pine sprigs below!)
  const garlandArchGeo = new THREE.TorusGeometry(0.58, hasFeatheryNeedles ? 0.042 : 0.068, 10, 32, Math.PI);
  geometries.push(garlandArchGeo);
  const garlandArch = new THREE.Mesh(garlandArchGeo, miniSpruceCoreMat);
  garlandArch.position.set(0, 0.70, 0.33);
  theaterGroup.add(garlandArch);

  const bulbGeo = new THREE.SphereGeometry(0.023, 8, 6);
  const berryGeo = new THREE.SphereGeometry(0.026, 8, 6);
  geometries.push(bulbGeo, berryGeo);
  for (let i = 0; i <= 16; i++) {
    const a = (i / 16) * Math.PI;
    const x = Math.cos(a) * 0.585;
    const y = 0.70 + Math.sin(a) * 0.585;
    const isBerry = i % 3 === 0;
    const orb = new THREE.Mesh(isBerry ? berryGeo : bulbGeo, isBerry ? redGlassMat : pavilionBulbMat);
    orb.position.set(x, y, 0.405);
    theaterGroup.add(orb);
  }

  // Front-left miniature checkered gift box inside the pavilion (faithful to reference)
  const miniBoxGeo = new THREE.BoxGeometry(0.24, 0.25, 0.24);
  geometries.push(miniBoxGeo);
  const miniBox = new THREE.Mesh(miniBoxGeo, skirtMat);
  miniBox.position.set(-0.48, 0.19, 0.14);
  miniBox.rotation.y = 0.18;
  theaterGroup.add(miniBox);

  // Twin pairs of tall red-and-white spiral candy-cane railings framing the entrance
  const caneSpecs: ReadonlyArray<readonly [number, number, number, number]> = [
    [-0.56, 0.56, 0.76, 1],
    [-0.42, 0.44, 0.64, 1],
    [0.56, 0.56, 0.76, -1],
    [0.42, 0.44, 0.64, -1],
  ];
  for (const [cx, cz, ch, dir] of caneSpecs) {
    const cane = buildCandyCaneMesh(candyMat, brushedGoldMat, geometries, ch, dir);
    cane.position.set(cx, 0.05, cz);
    theaterGroup.add(cane);
  }

  // =========================================================================
  // 2. BAROQUE MARQUEE PLAQUE (Hybrid Flagship: B1 sculpted 3D gold ribs + B2 1024px filigree relief)
  // =========================================================================
  const plaqueW = 1.66;
  const plaqueH = 0.54;
  const plaqueGroup = new THREE.Group();
  plaqueGroup.position.set(0, 1.54, 0.36);
  theaterGroup.add(plaqueGroup);

  const outerShape = buildBaroquePlaqueShape(plaqueW + 0.10, plaqueH + 0.09);
  const innerShape = buildBaroquePlaqueShape(plaqueW - 0.02, plaqueH - 0.02);

  const goldFrameGeo = new THREE.ExtrudeGeometry(outerShape, {
    depth: 0.075,
    bevelEnabled: true,
    bevelThickness: 0.024,
    bevelSize: 0.022,
    bevelSegments: 4,
    curveSegments: 24,
  });
  goldFrameGeo.translate(0, 0, -0.04);
  geometries.push(goldFrameGeo);
  plaqueGroup.add(new THREE.Mesh(goldFrameGeo, brushedGoldMat));

  let sharedReliefMat: THREE.MeshPhysicalMaterial | null = null;
  const createNormalizedReliefGeo = (shape: THREE.Shape, curveSegments: number): THREE.BufferGeometry => {
    const geo = new THREE.ShapeGeometry(shape, curveSegments);
    geo.computeBoundingBox();
    const bb = geo.boundingBox!;
    const bw = Math.max(0.001, bb.max.x - bb.min.x);
    const bh = Math.max(0.001, bb.max.y - bb.min.y);
    const uvAttr = geo.attributes.uv as THREE.BufferAttribute;
    const pAttr = geo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pAttr.count; i++) {
      uvAttr.setXY(i, (pAttr.getX(i) - bb.min.x) / bw, (pAttr.getY(i) - bb.min.y) / bh);
    }
    uvAttr.needsUpdate = true;
    geometries.push(geo);
    return geo;
  };

  if (mode === 'b1') {
    const velvetInlayGeo = new THREE.ExtrudeGeometry(innerShape, {
      depth: 0.05,
      bevelEnabled: true,
      bevelThickness: 0.012,
      bevelSize: 0.01,
      bevelSegments: 2,
      curveSegments: 24,
    });
    velvetInlayGeo.translate(0, 0, 0.008);
    geometries.push(velvetInlayGeo);
    plaqueGroup.add(new THREE.Mesh(velvetInlayGeo, burgundyVelvetMat));

    const scroll3D = build3DBaroqueScrollworkGroup(brushedGoldMat, brightGoldMat, geometries, 1.28);
    scroll3D.position.set(0, 0.01, 0.068);
    plaqueGroup.add(scroll3D);
  } else {
    // B2 & Hybrid both share the crisp 1024x512 baroque gold filigree normal/metalness relief across ALL plaques!
    const scrollMaps = createBaroqueScrollMaps();
    disposables.push(scrollMaps);

    const reliefGeo = createNormalizedReliefGeo(innerShape, 24);
    sharedReliefMat = new THREE.MeshPhysicalMaterial({
      map: scrollMaps.colorMap,
      normalMap: scrollMaps.normalMap,
      normalScale: new THREE.Vector2(1.9, 1.9),
      roughnessMap: scrollMaps.roughnessMap,
      roughness: 1.0,
      metalnessMap: scrollMaps.metalnessMap,
      metalness: 1.0,
      sheen: 0.45,
      sheenRoughness: 0.65,
      sheenColor: new THREE.Color('#c84456'),
      envMapIntensity: 1.38,
    });
    patchGlbMaterialWithHolidayEffects(sharedReliefMat, uniforms, {
      enableSnow: true,
      enableTextureLights: false,
      snowStrength: 0.45,
      cacheKey: 'proc-baroque-relief-b2-v2',
      materialRole: 'ornament',
    });
    materials.push(sharedReliefMat);

    const reliefPlate = new THREE.Mesh(reliefGeo, sharedReliefMat);
    reliefPlate.position.set(0, 0, 0.062);
    plaqueGroup.add(reliefPlate);

    // Hybrid flagship: layer bold sculpted 3D variable-thickness gold ribs over the 1024px filigree bed!
    if (mode === 'hybrid') {
      const scroll3D = build3DBaroqueScrollworkGroup(brushedGoldMat, brightGoldMat, geometries, 1.18);
      scroll3D.position.set(0, 0.01, 0.068);
      plaqueGroup.add(scroll3D);
    }
  }

  // Warm marquee bulbs tucked beneath the baroque plaque cornice
  for (let i = -5; i <= 5; i++) {
    const b = new THREE.Mesh(bulbGeo, pavilionBulbMat);
    b.position.set(i * 0.145, -0.22 + Math.cos((i / 5) * Math.PI * 0.5) * 0.07, 0.072);
    plaqueGroup.add(b);
  }

  // =========================================================================
  // 3. OPEN HOLLOW BAROQUE COLONNADE PAVILION & MINI CHRISTMAS TREES (360° SEE-THROUGH!)
  // =========================================================================
  // 6 symmetric colonnade bays starting at ±66° so front portico roof & giant bear candy cane have wide clearance!
  const wingAnglesDeg = [-156, -112, -66, 66, 112, 156];
  const wingRadius = 1.66;
  const miniTreePlacements: MiniTreeNeedlePlacement[] = [];

  // Open circular pavilion floor deck (low thin velvet carpet + brass rim, 100% open air above!)
  const pavFloorGeo = new THREE.CylinderGeometry(1.44, 1.48, 0.042, 40);
  const pavFloorRimGeo = new THREE.TorusGeometry(1.46, 0.018, 8, 48);
  geometries.push(pavFloorGeo, pavFloorRimGeo);

  const pavFloor = new THREE.Mesh(pavFloorGeo, burgundyVelvetMat);
  pavFloor.position.set(axisX, 0.022, axisZ);
  staticRoot.add(pavFloor);

  const pavFloorRim = new THREE.Mesh(pavFloorRimGeo, brushedGoldMat);
  pavFloorRim.rotation.x = Math.PI / 2;
  pavFloorRim.position.set(axisX, 0.038, axisZ);
  staticRoot.add(pavFloorRim);

  // Overhead canopy ceiling ring & recessed burgundy coffered soffit (y = 1.38..1.52) supporting the tree above
  // Outer radius matches side plaque mount so side plaques sit flush on the eaves with zero gap or clipping!
  const canopyCeilingGeo = new THREE.CylinderGeometry(1.60, 1.62, 0.14, 44);
  const canopyGoldRingOuterGeo = new THREE.TorusGeometry(1.61, 0.028, 10, 52);
  const canopyGoldRingInnerGeo = new THREE.TorusGeometry(0.92, 0.022, 8, 36);
  geometries.push(canopyCeilingGeo, canopyGoldRingOuterGeo, canopyGoldRingInnerGeo);

  const canopyCeiling = new THREE.Mesh(canopyCeilingGeo, burgundyVelvetMat);
  canopyCeiling.position.set(axisX, 1.45, axisZ);
  staticRoot.add(canopyCeiling);

  const canopyOuterRing = new THREE.Mesh(canopyGoldRingOuterGeo, brushedGoldMat);
  canopyOuterRing.rotation.x = Math.PI / 2;
  canopyOuterRing.position.set(axisX, 1.38, axisZ);
  staticRoot.add(canopyOuterRing);

  const canopyInnerRing = new THREE.Mesh(canopyGoldRingInnerGeo, brightGoldMat);
  canopyInnerRing.rotation.x = Math.PI / 2;
  canopyInnerRing.position.set(axisX, 1.375, axisZ);
  staticRoot.add(canopyInnerRing);

  // Overhead decorative gold chandelier hub tucked under the hollow pavilion ceiling
  const ceilingMedallionGeo = new THREE.CylinderGeometry(0.28, 0.18, 0.055, 24);
  geometries.push(ceilingMedallionGeo);
  const ceilingMedallion = new THREE.Mesh(ceilingMedallionGeo, brightGoldMat);
  ceilingMedallion.position.set(axisX, 1.36, axisZ);
  staticRoot.add(ceilingMedallion);

  // Ring of classical golden colonnade pillars supporting the upper canopy with wide open sightlines between them
  const colonnadePillarAnglesDeg = [-156, -112, -66, 66, 112, 156];
  const pillarRadius = 1.42;
  for (const pDeg of colonnadePillarAnglesDeg) {
    const pRad = THREE.MathUtils.degToRad(pDeg);
    const px = axisX + Math.sin(pRad) * pillarRadius;
    const pz = axisZ + Math.cos(pRad) * pillarRadius;

    const pShaft = new THREE.Mesh(colShaftGeo, brushedGoldMat);
    pShaft.position.set(px, 0.72, pz);
    staticRoot.add(pShaft);

    const pCap = new THREE.Mesh(colCapGeo, brightGoldMat);
    pCap.position.set(px, 1.35, pz);
    staticRoot.add(pCap);

    const pBase = new THREE.Mesh(colBaseGeo, brushedGoldMat);
    pBase.position.set(px, 0.08, pz);
    staticRoot.add(pBase);
  }

  // Short upper velvet frieze valance hanging ONLY along the top eaves (y = 1.24..1.38), leaving 0.04..1.24 open air!
  const upperValanceBandGeo = new THREE.CylinderGeometry(1.52, 1.50, 0.14, 36, 1, true, Math.PI * 0.28, Math.PI * 1.44);
  geometries.push(upperValanceBandGeo);
  const upperValanceBand = new THREE.Mesh(upperValanceBandGeo, curtainMat);
  upperValanceBand.position.set(axisX, 1.31, axisZ);
  staticRoot.add(upperValanceBand);

  // Shared geometry templates for all 6 ornate baroque side plaques (matching the front centerpiece quality!)
  const sidePlaqueW = 0.96;
  const sidePlaqueH = 0.34;
  const sideOuterShape = buildBaroquePlaqueShape(sidePlaqueW + 0.06, sidePlaqueH + 0.05);
  const sideInnerShape = buildBaroquePlaqueShape(sidePlaqueW - 0.02, sidePlaqueH - 0.02);
  const sideFrameGeo = new THREE.ExtrudeGeometry(sideOuterShape, {
    depth: 0.048,
    bevelEnabled: true,
    bevelThickness: 0.016,
    bevelSize: 0.015,
    bevelSegments: 3,
    curveSegments: 18,
  });
  sideFrameGeo.translate(0, 0, -0.024);
  geometries.push(sideFrameGeo);
  const sideReliefGeo = createNormalizedReliefGeo(sideInnerShape, 18);

  for (const deg of wingAnglesDeg) {
    const rad = THREE.MathUtils.degToRad(deg);
    const mx = axisX + Math.sin(rad) * wingRadius;
    const mz = axisZ + Math.cos(rad) * wingRadius;

    const miniTree = buildMiniColonnadeTree(
      miniSpruceCoreMat,
      brushedGoldMat,
      brightGoldMat,
      burgundyVelvetMat,
      skirtMat,
      redGlassMat,
      pavilionBulbMat,
      geometries,
      hasFeatheryNeedles,
    );
    miniTree.position.set(mx, 0, mz);
    miniTree.rotation.y = rad;
    staticRoot.add(miniTree);
    miniTreePlacements.push({ position: new THREE.Vector3(mx, 0, mz), rotY: rad });

    // Ornate baroque side plaque seated cleanly outside the eaves (r = 1.66, y = 1.35) so neither pine boughs
    // nor portico roof nor giant bear ever clip it — decorated with matching gold-leaf relief + 3D scrollwork!
    const sidePlaqueGroup = new THREE.Group();
    const fx = axisX + Math.sin(rad) * 1.66;
    const fz = axisZ + Math.cos(rad) * 1.66;
    sidePlaqueGroup.position.set(fx, 1.35, fz);
    sidePlaqueGroup.rotation.y = rad;
    staticRoot.add(sidePlaqueGroup);

    sidePlaqueGroup.add(new THREE.Mesh(sideFrameGeo, brushedGoldMat));

    const sideInlay = new THREE.Mesh(sideReliefGeo, sharedReliefMat ?? burgundyVelvetMat);
    sideInlay.position.set(0, 0, 0.042);
    sidePlaqueGroup.add(sideInlay);

    if (mode === 'hybrid' || mode === 'b1') {
      const sideScroll3D = build3DBaroqueScrollworkGroup(brushedGoldMat, brightGoldMat, geometries, 0.92);
      sideScroll3D.scale.set(0.57, 0.62, 0.68);
      sideScroll3D.position.set(0, 0.006, 0.045);
      sidePlaqueGroup.add(sideScroll3D);
    }

    // Matching warm marquee bulbs tucked under every side baroque plaque cornice
    for (let bi = -2; bi <= 2; bi++) {
      const sb = new THREE.Mesh(bulbGeo, pavilionBulbMat);
      sb.position.set(bi * 0.165, -0.145 + Math.cos((bi / 2) * Math.PI * 0.5) * 0.04, 0.046);
      sidePlaqueGroup.add(sb);
    }
  }

  // Merge EVERY static mesh across theater + colonnade by material (~9 draw calls total!)
  const shadowCastingMats = new Set<THREE.Material>([
    brushedGoldMat,
    brightGoldMat,
    candyMat,
    miniSpruceCoreMat,
    burgundyVelvetMat,
  ]);
  mergeStaticHierarchyByMaterial(staticRoot, group, geometries, depthMaterial, shadowCastingMats);

  // =========================================================================
  // 4. SHARED FEATHERY PINE NEEDLE INSTANCED MESH FOR ARCH GARLAND & 6 MINI TREES (1 DRAW CALL!)
  // =========================================================================
  if (sharedNeedleMaterial && sharedSprigGeometry) {
    const matrices: THREE.Matrix4[] = [];
    const colors: THREE.Color[] = [];
    const dummy = new THREE.Object3D();
    const pinePalette = [
      new THREE.Color('#27543a'),
      new THREE.Color('#2f6345'),
      new THREE.Color('#214a32'),
      new THREE.Color('#356c4b'),
    ];

    // 4a. Plush feathery spruce garland hugging the Baroque theater arch
    const archSprigs = 46;
    for (let i = 0; i < archSprigs; i++) {
      const u = i / (archSprigs - 1);
      const a = u * Math.PI;
      const gx = stageX + Math.cos(a) * 0.58;
      const gy = 0.70 + Math.sin(a) * 0.58;
      const gz = stageZ + 0.345;
      const tangentRoll = a - Math.PI * 0.5;
      const sideFlip = i % 2 === 0 ? 1 : -1;

      dummy.position.set(
        gx + (rng() - 0.5) * 0.03,
        gy + (rng() - 0.5) * 0.03,
        gz + (rng() - 0.5) * 0.025,
      );
      dummy.rotation.set(0, 0, 0);
      dummy.rotateZ(tangentRoll + sideFlip * 0.42);
      dummy.rotateY((rng() - 0.5) * 0.55);
      dummy.rotateX(0.32 + (rng() - 0.5) * 0.25);
      const s = 0.34 + rng() * 0.12;
      dummy.scale.set(s, s * 0.9, s * 0.85);
      dummy.updateMatrix();
      matrices.push(dummy.matrix.clone());
      colors.push((pinePalette[i % pinePalette.length] ?? pinePalette[0]!).clone().multiplyScalar(0.92 + rng() * 0.16));
    }

    // 4b. Dense plush layered pine needle canopy wrapping all 6 colonnade mini trees (from velvet base to star!)
    const miniTiers = 24;
    for (const placement of miniTreePlacements) {
      for (let tier = 0; tier < miniTiers; tier++) {
        const t = tier / (miniTiers - 1);
        const y = THREE.MathUtils.lerp(0.21, 1.21, t);
        // Root sprigs deeply inside the slim trunk core so outward needles form a full, natural conical silhouette
        const r = THREE.MathUtils.lerp(0.078, 0.006, Math.pow(t, 0.92));
        const count = Math.max(8, Math.round(20 - t * 11));
        const phase = tier * 2.39996 + placement.rotY;

        for (let k = 0; k < count; k++) {
          const ang = phase + (k / count) * Math.PI * 2 + (rng() - 0.5) * 0.24;
          const wx = placement.position.x + Math.sin(ang) * r;
          const wz = placement.position.z + Math.cos(ang) * r;
          const s = THREE.MathUtils.lerp(0.62, 0.22, t) * (0.85 + rng() * 0.28);

          dummy.position.set(wx, y + (rng() - 0.5) * 0.018, wz);
          dummy.rotation.set(0, ang, 0);
          dummy.rotateX(0.24 * (1 - t * 0.65) + (rng() - 0.5) * 0.22);
          dummy.rotateZ((rng() - 0.5) * 0.32);
          dummy.scale.set(s * (0.92 + rng() * 0.18), s * 0.92, s);
          dummy.updateMatrix();
          matrices.push(dummy.matrix.clone());
          const col = pinePalette[Math.floor(rng() * pinePalette.length)] ?? pinePalette[0]!;
          colors.push(col.clone().multiplyScalar(0.84 + t * 0.22 + (rng() - 0.5) * 0.12));
        }
      }
    }

    if (matrices.length > 0) {
      const needleInst = new THREE.InstancedMesh(sharedSprigGeometry, sharedNeedleMaterial, matrices.length);
      needleInst.receiveShadow = true;
      for (let i = 0; i < matrices.length; i++) {
        needleInst.setMatrixAt(i, matrices[i]!);
        needleInst.setColorAt(i, colors[i]!);
      }
      needleInst.instanceMatrix.needsUpdate = true;
      if (needleInst.instanceColor) needleInst.instanceColor.needsUpdate = true;
      group.add(needleInst);
    }
  }

  // Count triangles in pavilion group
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
    pavilionBulbMat,
    triangleCount,
    dispose() {
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
      for (const d of disposables) d.dispose();
    },
  };
}
