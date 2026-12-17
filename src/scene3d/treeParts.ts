import * as THREE from 'three';
import type { SnowPatchId } from '../engine/types';
import type { HolidayMaterialPalette } from './materials';
import {
  createBannerTexture,
  createHappyChristmasTextures,
  createPlinthPlaqueTexture,
} from './textures';

export interface Scene3DQualityConfig {
  readonly foliageDensityScale: number; // 1.0 = ~2100 instanced pine boughs
  readonly shadowMapSize: number;
  readonly bloomStrengthMax: number;
  readonly bloomThreshold: number;
  readonly bloomRadius: number;
}

export const BALANCED_3D_QUALITY: Scene3DQualityConfig = {
  foliageDensityScale: 1.15,
  shadowMapSize: 1024,
  bloomStrengthMax: 0.42,
  bloomThreshold: 1.18,
  bloomRadius: 0.44,
};

export interface SnowPatch3DHandle {
  readonly id: SnowPatchId;
  readonly group: THREE.Group;
  readonly emitterAnchor: THREE.Object3D;
  readonly basePosition: THREE.Vector3;
  readonly spreadRadius: number;
}

export interface Tree3DAssembly {
  readonly root: THREE.Group;
  readonly baseGroup: THREE.Group;
  readonly midTreeGroup: THREE.Group;
  readonly upperTreeGroup: THREE.Group;
  readonly bearUpperGroup: THREE.Group;
  readonly starHaloGroup: THREE.Group;
  readonly signMaterial: THREE.MeshStandardMaterial;
  readonly giftBannerMaterial: THREE.MeshStandardMaterial;
  readonly leftWingBannerMaterial: THREE.MeshStandardMaterial;
  readonly rightWingBannerMaterial: THREE.MeshStandardMaterial;
  readonly archPointLight: THREE.PointLight;
  readonly treeWarmFillLight: THREE.PointLight;
  readonly starPointLight: THREE.PointLight;
  readonly snowPatches: ReadonlyMap<SnowPatchId, SnowPatch3DHandle>;
  readonly foliageInstanceCount: number;
  readonly bulbInstanceCount: number;
  readonly disposableResources: {
    geometries: THREE.BufferGeometry[];
    materials: THREE.Material[];
    textures: THREE.Texture[];
  };
}

/** Deterministic PRNG so pine needles, snowdrifts, and baubles stay lush and balanced. */
function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Cone radius profile matching the iconic tall Kerry Centre Christmas tree silhouette. */
function treeRadiusAtY(y: number): number {
  const t = Math.max(0, Math.min(1, (y - 2.15) / (7.28 - 2.15)));
  return 1.92 * Math.pow(1 - t, 0.96) + 0.14 * (1 - t);
}

/**
 * Custom 3D clustered spruce-bough twig geometry (3 angled interlocking needle fronds + upward arch).
 * ~18 triangles per bough -> rich volumetric spruce needles across 2,000+ instances in 2 draw calls.
 */
function createSpruceFrondGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];

  const pushTri = (
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number,
  ): void => {
    positions.push(ax, ay, az, bx, by, bz, cx, cy, cz);
  };

  // Helper to build a tapered 2-segment pine shoot extending along +Z with gentle droop
  const addShoot = (yawRad: number, length: number, width: number, liftY: number): void => {
    const cos = Math.cos(yawRad);
    const sin = Math.sin(yawRad);
    const rot = (x: number, y: number, z: number): [number, number, number] => [
      x * cos + z * sin,
      y,
      -x * sin + z * cos,
    ];

    const pBaseL = rot(-width * 0.45, 0.02, 0);
    const pBaseR = rot(width * 0.45, 0.02, 0);
    const pMidC = rot(0, liftY + 0.045, length * 0.54);
    const pMidL = rot(-width * 0.56, liftY - 0.015, length * 0.5);
    const pMidR = rot(width * 0.56, liftY - 0.015, length * 0.5);
    const pTip = rot(0, liftY - 0.055, length);

    // Pitched V-ridge gives every spruce sprig crisp 3D light/shadow separation
    pushTri(...pBaseL, ...pMidL, ...pMidC);
    pushTri(...pBaseL, ...pMidC, ...pBaseR);
    pushTri(...pBaseR, ...pMidC, ...pMidR);
    pushTri(...pMidL, ...pTip, ...pMidC);
    pushTri(...pMidC, ...pTip, ...pMidR);
  };

  // Central main sprig + two flanking lateral shoots
  addShoot(0, 0.44, 0.16, 0.03);
  addShoot(0.56, 0.34, 0.13, 0.01);
  addShoot(-0.56, 0.34, 0.13, 0.01);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.computeVertexNormals();
  return geo;
}

/**
 * Custom 3D double-sided beveled 8-pointed Bethlehem star with sharp metallic pyramid ridges.
 */
function createBeveledStarGeometry(
  outerR: number,
  diagR: number,
  innerR: number,
  depth: number,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const totalTips = 8;

  const pushTri = (
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number,
  ): void => {
    positions.push(ax, ay, az, bx, by, bz, cx, cy, cz);
  };

  for (let i = 0; i < totalTips; i++) {
    const a = Math.PI / 2 + (i * Math.PI) / 4;
    const tipR = i % 2 === 0 ? outerR : diagR;
    const prevA = a - Math.PI / 8;
    const nextA = a + Math.PI / 8;

    const tx = Math.cos(a) * tipR;
    const ty = Math.sin(a) * tipR;
    const px = Math.cos(prevA) * innerR;
    const py = Math.sin(prevA) * innerR;
    const nx = Math.cos(nextA) * innerR;
    const ny = Math.sin(nextA) * innerR;

    // Front raised pyramid facets
    pushTri(0, 0, depth, px, py, 0, tx, ty, 0);
    pushTri(0, 0, depth, tx, ty, 0, nx, ny, 0);
    // Back raised pyramid facets
    pushTri(0, 0, -depth, tx, ty, 0, px, py, 0);
    pushTri(0, 0, -depth, nx, ny, 0, tx, ty, 0);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.computeVertexNormals();
  return geo;
}

/**
 * Custom 3D sculpted 4-pointed diamond star medallion (the iconic gold badges on the upper tree).
 */
function createDiamondMedallionGeometry(rx: number, ry: number, depth: number): THREE.BufferGeometry {
  const positions: number[] = [];
  const pushTri = (
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number,
  ): void => {
    positions.push(ax, ay, az, bx, by, bz, cx, cy, cz);
  };

  const pts: [number, number][] = [
    [0, ry],
    [rx * 0.42, ry * 0.28],
    [rx, 0],
    [rx * 0.42, -ry * 0.28],
    [0, -ry],
    [-rx * 0.42, -ry * 0.28],
    [-rx, 0],
    [-rx * 0.42, ry * 0.28],
  ];

  for (let i = 0; i < pts.length; i++) {
    const cur = pts[i];
    const next = pts[(i + 1) % pts.length];
    if (!cur || !next) continue;
    // Front raised facets
    pushTri(0, 0, depth, next[0], next[1], 0, cur[0], cur[1], 0);
    // Back facets
    pushTri(0, 0, -depth * 0.35, cur[0], cur[1], 0, next[0], next[1], 0);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.computeVertexNormals();
  return geo;
}

/**
 * Organic soft bumpy snow pillow geometry used to sculpt natural 3D snowdrifts on boughs & eaves.
 */
function createSnowPillowGeometry(): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(1, 2);
  const pos = geo.attributes.position;
  if (pos) {
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      // Flatten underside so snow sits snugly on top of ledges/boughs, soften top bumps
      const wave = 1 + 0.11 * Math.sin(x * 3.4 + z * 2.7) + 0.08 * Math.cos(y * 4.1 - x * 2.5);
      const ny = y < 0 ? y * 0.48 : y * 0.78;
      pos.setXYZ(i, x * wave, ny * wave, z * wave);
    }
    geo.computeVertexNormals();
  }
  return geo;
}

function createCandyCaneGroup(
  mat: THREE.Material,
  height: number,
  radius: number,
  geometries: THREE.BufferGeometry[],
): THREE.Group {
  const group = new THREE.Group();
  const pts = [
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0, height * 0.74, 0),
    new THREE.Vector3(0.03 * height, height * 0.92, 0),
    new THREE.Vector3(0.14 * height, height * 0.99, 0),
    new THREE.Vector3(0.24 * height, height * 0.93, 0),
    new THREE.Vector3(0.27 * height, height * 0.81, 0),
  ];
  const curve = new THREE.CatmullRomCurve3(pts);
  const tubeGeo = new THREE.TubeGeometry(curve, 28, radius, 14, false);
  const capGeo = new THREE.SphereGeometry(radius, 12, 10);
  geometries.push(tubeGeo, capGeo);

  const tube = new THREE.Mesh(tubeGeo, mat);
  tube.castShadow = true;
  tube.receiveShadow = true;
  group.add(tube);

  const tipCap = new THREE.Mesh(capGeo, mat);
  const lastPt = pts[pts.length - 1];
  if (lastPt) tipCap.position.copy(lastPt);
  group.add(tipCap);

  const baseCap = new THREE.Mesh(capGeo, mat);
  baseCap.position.set(0, 0, 0);
  group.add(baseCap);

  return group;
}

/**
 * Builds a tactile 3D plush teddy bear:
 * - variant 'archway': standing full-body bear with wide welcoming open arms inside the pavilion arch
 * - variant 'giant': plump upper-body bear popping out of the giant checkered gift box wearing a Santa hat
 */
function createPlushTeddyBear(
  variant: 'archway' | 'giant',
  palette: HolidayMaterialPalette,
  geometries: THREE.BufferGeometry[],
): THREE.Group {
  const group = new THREE.Group();
  const sphereGeo = new THREE.SphereGeometry(1, 22, 18);
  const torusGeo = new THREE.TorusGeometry(1, 0.28, 12, 24);
  geometries.push(sphereGeo, torusGeo);

  const addPart = (
    sx: number, sy: number, sz: number,
    px: number, py: number, pz: number,
    mat: THREE.Material,
    rx = 0, ry = 0, rz = 0,
    parent: THREE.Object3D = group,
  ): THREE.Mesh => {
    const mesh = new THREE.Mesh(sphereGeo, mat);
    mesh.scale.set(sx, sy, sz);
    mesh.position.set(px, py, pz);
    mesh.rotation.set(rx, ry, rz);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  };

  if (variant === 'archway') {
    // Feet & legs
    addPart(0.14, 0.16, 0.16, -0.15, 0.16, 0.04, palette.plushBearBrown);
    addPart(0.14, 0.16, 0.16, 0.15, 0.16, 0.04, palette.plushBearBrown);
    addPart(0.09, 0.08, 0.06, -0.15, 0.11, 0.18, palette.plushBearSnout);
    addPart(0.09, 0.08, 0.06, 0.15, 0.11, 0.18, palette.plushBearSnout);
    // Plump belly & cream patch
    addPart(0.28, 0.31, 0.25, 0, 0.44, 0, palette.plushBearBrown);
    addPart(0.18, 0.2, 0.14, 0, 0.43, 0.14, palette.plushBearSnout);
    // Welcoming open arms
    addPart(0.22, 0.11, 0.11, -0.32, 0.57, 0.05, palette.plushBearBrown, 0, 0.2, 0.56);
    addPart(0.22, 0.11, 0.11, 0.32, 0.57, 0.05, palette.plushBearBrown, 0, -0.2, -0.56);
    // Red bowtie
    addPart(0.09, 0.055, 0.04, -0.07, 0.68, 0.2, palette.plushSantaRed, 0, 0, 0.2);
    addPart(0.09, 0.055, 0.04, 0.07, 0.68, 0.2, palette.plushSantaRed, 0, 0, -0.2);
    addPart(0.045, 0.045, 0.045, 0, 0.68, 0.22, palette.goldBauble);
  } else {
    // Plump shoulders & chest emerging from the giant checkered gift box
    addPart(0.66, 0.54, 0.52, 0, 0.18, 0, palette.plushBearBrown);
    // Resting plush paws over box front rim
    addPart(0.27, 0.19, 0.22, -0.56, 0.16, 0.38, palette.plushBearBrown, 0.2, 0.35, 0.25);
    addPart(0.24, 0.18, 0.21, 0.54, 0.1, 0.34, palette.plushBearBrown, 0.15, -0.3, -0.2);
    // Festive emerald-green & crimson bow tie
    addPart(0.22, 0.13, 0.08, -0.18, 0.3, 0.45, palette.bearBowGreen, 0, 0.22, 0.16);
    addPart(0.22, 0.13, 0.08, 0.18, 0.3, 0.45, palette.bearBowGreen, 0, -0.22, -0.16);
    addPart(0.11, 0.1, 0.1, 0, 0.3, 0.48, palette.plushSantaRed);
  }

  // Head assembly (shared plush face craft scaled per variant)
  const head = new THREE.Group();
  const s = variant === 'archway' ? 0.56 : 1.0;
  head.position.set(0, variant === 'archway' ? 0.88 : 0.78, variant === 'archway' ? 0.02 : 0.05);
  head.scale.setScalar(s);
  group.add(head);

  // Head cranium + fluffy cheeks
  addPart(0.56, 0.49, 0.48, 0, 0, 0, palette.plushBearBrown, 0, 0, 0, head);
  // Ears & cream inner cups
  addPart(0.21, 0.21, 0.13, -0.45, 0.36, -0.04, palette.plushBearBrown, 0, 0.15, 0.25, head);
  addPart(0.12, 0.12, 0.08, -0.44, 0.35, 0.04, palette.plushBearSnout, 0, 0.15, 0.25, head);
  addPart(0.21, 0.21, 0.13, 0.45, 0.36, -0.04, palette.plushBearBrown, 0, -0.15, -0.25, head);
  addPart(0.12, 0.12, 0.08, 0.44, 0.35, 0.04, palette.plushBearSnout, 0, -0.15, -0.25, head);
  // Soft muzzle
  addPart(0.26, 0.2, 0.22, 0, -0.11, 0.39, palette.plushBearSnout, 0, 0, 0, head);
  // Glossy black nose
  addPart(0.09, 0.065, 0.065, 0, -0.04, 0.58, palette.glossyBlackEye, 0, 0, 0, head);
  // Glossy button eyes + tiny white catchlight sparkles
  addPart(0.06, 0.06, 0.05, -0.2, 0.07, 0.44, palette.glossyBlackEye, 0, 0, 0, head);
  addPart(0.06, 0.06, 0.05, 0.2, 0.07, 0.44, palette.glossyBlackEye, 0, 0, 0, head);
  addPart(0.018, 0.018, 0.018, -0.215, 0.09, 0.485, palette.plushWhiteTrim, 0, 0, 0, head);
  addPart(0.018, 0.018, 0.018, 0.185, 0.09, 0.485, palette.plushWhiteTrim, 0, 0, 0, head);
  // Rosy cheeks
  addPart(0.1, 0.065, 0.04, -0.34, -0.08, 0.37, palette.rosyCheek, 0, -0.38, 0, head);
  addPart(0.1, 0.065, 0.04, 0.34, -0.08, 0.37, palette.rosyCheek, 0, 0.38, 0, head);

  // Smiling mouth arc (tiny dark curved tube)
  const smileCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.09, -0.16, 0.56),
    new THREE.Vector3(0, -0.21, 0.58),
    new THREE.Vector3(0.09, -0.16, 0.56),
  ]);
  const smileGeo = new THREE.TubeGeometry(smileCurve, 12, 0.016, 8, false);
  geometries.push(smileGeo);
  head.add(new THREE.Mesh(smileGeo, palette.glossyBlackEye));

  // Plush tilted Santa Hat for the giant right-side bear
  if (variant === 'giant') {
    const hatGroup = new THREE.Group();
    hatGroup.position.set(0.04, 0.37, -0.02);
    hatGroup.rotation.set(-0.08, 0, -0.18);
    head.add(hatGroup);

    // Curved drooping Santa hat cone built along a smooth spline
    const hatPts = [
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0.05, 0.25, 0),
      new THREE.Vector3(0.22, 0.44, -0.02),
      new THREE.Vector3(0.45, 0.38, -0.05),
      new THREE.Vector3(0.55, 0.22, -0.05),
    ];
    const hatCurve = new THREE.CatmullRomCurve3(hatPts);
    const hatTube = new THREE.TubeGeometry(hatCurve, 20, 0.22, 14, false);
    // Taper tube radius along length toward tip
    const pos = hatTube.attributes.position;
    if (pos) {
      for (let i = 0; i < pos.count; i++) {
        const ringIdx = Math.floor(i / 15);
        const frac = ringIdx / 20;
        const center = hatCurve.getPointAt(Math.min(1, frac));
        const scaleR = Math.max(0.14, 1.38 * Math.pow(1 - frac, 0.85));
        const vx = pos.getX(i) - center.x;
        const vy = pos.getY(i) - center.y;
        const vz = pos.getZ(i) - center.z;
        pos.setXYZ(i, center.x + vx * scaleR, center.y + vy * scaleR, center.z + vz * scaleR);
      }
      hatTube.computeVertexNormals();
    }
    geometries.push(hatTube);

    const hatBody = new THREE.Mesh(hatTube, palette.plushSantaRed);
    hatBody.castShadow = true;
    hatGroup.add(hatBody);

    // Fluffy white fleece cuff torus
    const cuff = new THREE.Mesh(torusGeo, palette.plushWhiteTrim);
    cuff.scale.set(0.37, 0.37, 0.34);
    cuff.rotation.x = Math.PI / 2;
    cuff.position.set(0, 0.03, 0);
    cuff.castShadow = true;
    hatGroup.add(cuff);

    // Pom-pom ball at hat tip
    addPart(0.11, 0.11, 0.11, 0.56, 0.19, -0.05, palette.plushWhiteTrim, 0, 0, 0, hatGroup);
  }

  return group;
}

function createMini3DTree(
  palette: HolidayMaterialPalette,
  geometries: THREE.BufferGeometry[],
): THREE.Group {
  const g = new THREE.Group();
  const c1 = new THREE.ConeGeometry(0.32, 0.52, 10);
  const c2 = new THREE.ConeGeometry(0.25, 0.44, 10);
  const c3 = new THREE.ConeGeometry(0.17, 0.34, 10);
  const bGeo = new THREE.SphereGeometry(0.036, 8, 8);
  geometries.push(c1, c2, c3, bGeo);

  const greenMat = palette.pineCore.clone();
  greenMat.color.set('#184531');

  const m1 = new THREE.Mesh(c1, greenMat);
  m1.position.y = 0.28;
  m1.castShadow = true;
  const m2 = new THREE.Mesh(c2, greenMat);
  m2.position.y = 0.54;
  m2.castShadow = true;
  const m3 = new THREE.Mesh(c3, greenMat);
  m3.position.y = 0.78;
  m3.castShadow = true;
  g.add(m1, m2, m3);

  const offsets: readonly [number, number, number, 'ruby' | 'gold' | 'pearl'][] = [
    [-0.18, 0.22, 0.18, 'ruby'],
    [0.16, 0.24, 0.19, 'gold'],
    [0.02, 0.44, 0.21, 'ruby'],
    [-0.12, 0.5, 0.14, 'pearl'],
    [0.12, 0.55, 0.12, 'gold'],
    [0, 0.96, 0, 'gold'],
  ];
  for (const [x, y, z, kind] of offsets) {
    const mat =
      kind === 'ruby'
        ? palette.rubyBauble
        : kind === 'pearl'
          ? palette.pearlBauble
          : palette.goldBauble;
    const b = new THREE.Mesh(bGeo, mat);
    b.position.set(x, y, z);
    g.add(b);
  }
  return g;
}

/**
 * Builds a complete, richly detailed 3D Hangzhou Kerry Centre Christmas tree & giant gift-box bear scene.
 */
export function buildChristmasTree3DAssembly(
  palette: HolidayMaterialPalette,
  quality: Scene3DQualityConfig = BALANCED_3D_QUALITY,
): Tree3DAssembly {
  const rng = createRng(20261225);
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const textures: THREE.Texture[] = [];

  const root = new THREE.Group();

  // =========================================================================
  // 1. MUSIC-BOX MAHOGANY & BRASS PLINTH + SNOWY PLAZA DECK
  // =========================================================================
  const plinthGroup = new THREE.Group();
  plinthGroup.position.set(0.45, 0, 0.24);
  root.add(plinthGroup);

  const plazaDeckGeo = new THREE.CylinderGeometry(4.56, 4.62, 0.16, 64);
  const woodBaseGeo = new THREE.CylinderGeometry(4.64, 4.86, 0.54, 64);
  const brassRingTopGeo = new THREE.TorusGeometry(4.63, 0.055, 14, 72);
  const brassRingBottomGeo = new THREE.TorusGeometry(4.83, 0.048, 14, 72);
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

  // Curved brass music-box nameplate on front rim ("NOËL · 2026")
  const plaqueTex = createPlinthPlaqueTexture();
  textures.push(plaqueTex);
  const plaqueMat = new THREE.MeshStandardMaterial({
    map: plaqueTex,
    roughness: 0.3,
    metalness: 0.78,
  });
  materials.push(plaqueMat);
  const plaqueGeo = new THREE.CylinderGeometry(4.78, 4.82, 0.25, 24, 1, true, -0.14, 0.28);
  geometries.push(plaqueGeo);
  const plaque = new THREE.Mesh(plaqueGeo, plaqueMat);
  plaque.position.y = -0.42;
  plinthGroup.add(plaque);

  // =========================================================================
  // 2. CHRISTMAS TREE ROOT & ARTICULATED 3-SEGMENT RIG (x = -0.58)
  // =========================================================================
  const treeRoot = new THREE.Group();
  treeRoot.position.set(-0.58, 0, 0);
  root.add(treeRoot);

  const baseGroup = new THREE.Group();
  treeRoot.add(baseGroup);

  const midTreeGroup = new THREE.Group();
  midTreeGroup.position.set(0, 1.85, 0);
  treeRoot.add(midTreeGroup);

  const upperTreeGroup = new THREE.Group();
  upperTreeGroup.position.set(0, 2.45, 0); // local y=2.45 -> world y=4.30
  midTreeGroup.add(upperTreeGroup);

  // =========================================================================
  // 2A. GROUNDED BAROQUE PAVILION ("GIFT FOR YOU" + RECESSED ARCHWAY BEAR)
  // =========================================================================
  // Project the pavilion theater alcove forward so GIFT FOR YOU crowns proudly in front of the pine skirt
  const stageFloorGeo = new THREE.BoxGeometry(2.68, 0.14, 2.38);
  const stepFrontGeo = new THREE.BoxGeometry(2.88, 0.08, 0.36);
  const backWallGeo = new THREE.BoxGeometry(2.58, 1.82, 0.22);
  const sideWallGeo = new THREE.BoxGeometry(0.2, 1.82, 2.28);
  const roofDeckGeo = new THREE.CylinderGeometry(1.66, 1.72, 0.24, 24);
  geometries.push(stageFloorGeo, stepFrontGeo, backWallGeo, sideWallGeo, roofDeckGeo);

  const stageFloor = new THREE.Mesh(stageFloorGeo, palette.brushedGold);
  stageFloor.position.set(0, 0.07, 0.38);
  stageFloor.castShadow = true;
  stageFloor.receiveShadow = true;
  baseGroup.add(stageFloor);

  const stepFront = new THREE.Mesh(stepFrontGeo, palette.brushedGold);
  stepFront.position.set(0, 0.04, 1.62);
  stepFront.receiveShadow = true;
  baseGroup.add(stepFront);

  // Real 3D hollow crimson theater chamber (back wall + left/right walls + solid cylindrical base behind)
  const backCoreGeo = new THREE.CylinderGeometry(1.88, 1.98, 2.14, 24, 1, false, Math.PI * 0.4, Math.PI * 1.2);
  geometries.push(backCoreGeo);
  const backCore = new THREE.Mesh(backCoreGeo, palette.crimsonVelvet);
  backCore.position.set(0, 1.1, 0);
  backCore.castShadow = true;
  backCore.receiveShadow = true;
  baseGroup.add(backCore);

  const backWall = new THREE.Mesh(backWallGeo, palette.darkArchVelvet);
  backWall.position.set(0, 0.98, -0.45);
  backWall.receiveShadow = true;
  baseGroup.add(backWall);

  const leftArchWall = new THREE.Mesh(sideWallGeo, palette.crimsonVelvet);
  leftArchWall.position.set(-1.18, 0.98, 0.42);
  leftArchWall.castShadow = true;
  leftArchWall.receiveShadow = true;
  baseGroup.add(leftArchWall);

  const rightArchWall = new THREE.Mesh(sideWallGeo, palette.crimsonVelvet);
  rightArchWall.position.set(1.18, 0.98, 0.42);
  rightArchWall.castShadow = true;
  rightArchWall.receiveShadow = true;
  baseGroup.add(rightArchWall);

  // Pavilion roof cap supporting the lower pine skirt cleanly from all angles
  const roofCap = new THREE.Mesh(roofDeckGeo, palette.crimsonVelvet);
  roofCap.position.set(0, 2.08, 0);
  roofCap.castShadow = true;
  roofCap.receiveShadow = true;
  baseGroup.add(roofCap);

  // Fluted 3D crimson theater curtains framing the archway opening
  const curtainGeo = new THREE.CylinderGeometry(0.14, 0.21, 1.54, 12);
  geometries.push(curtainGeo);
  for (const side of [-1, 1] as const) {
    for (let fold = 0; fold < 2; fold++) {
      const c = new THREE.Mesh(curtainGeo, palette.curtainVelvet);
      c.position.set(side * (0.98 - fold * 0.14), 0.92, 1.3 - fold * 0.12);
      c.scale.set(0.85, 1, 0.65);
      c.castShadow = true;
      baseGroup.add(c);
    }
  }

  // Interior golden hanging jingle bells + tiny checkered gift box inside arch
  const bellGeo = new THREE.ConeGeometry(0.085, 0.14, 12);
  const bellCordGeo = new THREE.CylinderGeometry(0.008, 0.008, 0.34, 6);
  const miniGiftGeo = new THREE.BoxGeometry(0.32, 0.32, 0.32);
  geometries.push(bellGeo, bellCordGeo, miniGiftGeo);

  for (const bx of [-0.54, 0.54]) {
    const cord = new THREE.Mesh(bellCordGeo, palette.brushedGold);
    cord.position.set(bx, 1.48, 0.98);
    const bell = new THREE.Mesh(bellGeo, palette.brushedGold);
    bell.position.set(bx, 1.26, 0.98);
    baseGroup.add(cord, bell);
  }

  const archGift = new THREE.Mesh(miniGiftGeo, palette.harlequinBox);
  archGift.position.set(-0.62, 0.3, 0.86);
  archGift.rotation.y = 0.22;
  archGift.castShadow = true;
  archGift.receiveShadow = true;
  baseGroup.add(archGift);

  // Inner Archway Plush Teddy Bear with arms spread wide open!
  const archBear = createPlushTeddyBear('archway', palette, geometries);
  archBear.position.set(0, 0.14, 0.68);
  archBear.scale.setScalar(0.96);
  baseGroup.add(archBear);

  // Real warm interior theater PointLight placed softly forward-above so bear & doorway glow without forehead hotspot
  const archPointLight = new THREE.PointLight('#ffbe62', 0, 5.8, 1.6);
  archPointLight.position.set(0, 1.62, 1.42);
  baseGroup.add(archPointLight);

  // Two Tall 3D Glossy Spiral-Striped Candy Canes flanking the archway doorway
  const leftCane = createCandyCaneGroup(palette.candyCane, 1.42, 0.072, geometries);
  leftCane.position.set(-0.88, 0.14, 1.46);
  leftCane.rotation.y = 0.16;
  baseGroup.add(leftCane);

  const rightCane = createCandyCaneGroup(palette.candyCane, 1.42, 0.072, geometries);
  rightCane.position.set(0.88, 0.14, 1.46);
  rightCane.rotation.y = Math.PI - 0.16;
  baseGroup.add(rightCane);

  // Grand Curved 3D Baroque Pediment ("GIFT FOR YOU" + "★ WINTER MAGIC ★") projecting cleanly ahead of the skirt!
  const giftTex = createBannerTexture('GIFT FOR YOU', 86, 1024, 288, '★  WINTER MAGIC  ★');
  textures.push(giftTex.colorMap, giftTex.emissiveMap);
  const giftBannerMaterial = new THREE.MeshStandardMaterial({
    map: giftTex.colorMap,
    emissive: new THREE.Color('#ffd378'),
    emissiveMap: giftTex.emissiveMap,
    emissiveIntensity: 0,
    roughness: 0.52,
    metalness: 0.18,
  });
  materials.push(giftBannerMaterial);

  const pedimentBoxGeo = new THREE.BoxGeometry(2.62, 0.7, 0.34);
  const pedimentTopCrestGeo = new THREE.CylinderGeometry(0.08, 0.08, 2.7, 12);
  const pedimentArchGeo = new THREE.TorusGeometry(1.06, 0.062, 12, 32, Math.PI * 0.46);
  geometries.push(pedimentBoxGeo, pedimentTopCrestGeo, pedimentArchGeo);

  const pedimentMaterials = [
    palette.brushedGold,
    palette.brushedGold,
    palette.brushedGold,
    palette.brushedGold,
    giftBannerMaterial,
    palette.crimsonVelvet,
  ];
  const pediment = new THREE.Mesh(pedimentBoxGeo, pedimentMaterials);
  pediment.position.set(0, 1.98, 1.82);
  pediment.castShadow = true;
  pediment.receiveShadow = true;
  baseGroup.add(pediment);

  // Embossed golden baroque arched crest crowning cleanly ABOVE the pediment top bar (never crossing GIFT FOR YOU)
  const pedimentArch = new THREE.Mesh(pedimentArchGeo, palette.brushedGold);
  pedimentArch.position.set(0, 1.54, 1.92);
  pedimentArch.rotation.z = Math.PI * 0.27;
  baseGroup.add(pedimentArch);

  const pedimentBar = new THREE.Mesh(pedimentTopCrestGeo, palette.brushedGold);
  pedimentBar.rotation.z = Math.PI / 2;
  pedimentBar.position.set(0, 2.34, 1.92);
  baseGroup.add(pedimentBar);

  // Two 3D Corner Bear-Head Cameo Medallions flanking the pediment (authentic Kerry photo detail!)
  const cameoFrameGeo = new THREE.TorusGeometry(0.18, 0.042, 12, 24);
  const cameoDiskGeo = new THREE.CylinderGeometry(0.16, 0.16, 0.06, 20);
  const miniSphereGeo = new THREE.SphereGeometry(1, 12, 10);
  geometries.push(cameoFrameGeo, cameoDiskGeo, miniSphereGeo);

  for (const side of [-1, 1] as const) {
    const cameo = new THREE.Group();
    cameo.position.set(side * 1.34, 1.72, 1.92);
    cameo.rotation.y = side * 0.22;

    const frame = new THREE.Mesh(cameoFrameGeo, palette.brushedGold);
    frame.scale.set(0.88, 1.08, 1);
    const disk = new THREE.Mesh(cameoDiskGeo, palette.crimsonVelvet);
    disk.rotation.x = Math.PI / 2;
    disk.scale.set(0.88, 1, 1.08);

    const bHead = new THREE.Mesh(miniSphereGeo, palette.plushBearBrown);
    bHead.scale.set(0.085, 0.075, 0.065);
    bHead.position.set(0, -0.01, 0.04);
    const bSnout = new THREE.Mesh(miniSphereGeo, palette.plushBearSnout);
    bSnout.scale.set(0.045, 0.036, 0.035);
    bSnout.position.set(0, -0.025, 0.085);
    const bEarL = new THREE.Mesh(miniSphereGeo, palette.plushBearBrown);
    bEarL.scale.set(0.036, 0.036, 0.025);
    bEarL.position.set(-0.068, 0.052, 0.035);
    const bEarR = bEarL.clone();
    bEarR.position.x = 0.068;

    cameo.add(frame, disk, bHead, bSnout, bEarL, bEarR);
    baseGroup.add(cameo);
  }

  // Left & Right Splayed 3D Wing Bays ("BEST WISHES" & "JOY & PEACE") + Mini 3D Trees + Gold Balustrades
  const leftWingTex = createBannerTexture('BEST WISHES', 52, 512, 192);
  const rightWingTex = createBannerTexture('JOY & PEACE', 52, 512, 192);
  textures.push(
    leftWingTex.colorMap,
    leftWingTex.emissiveMap,
    rightWingTex.colorMap,
    rightWingTex.emissiveMap,
  );

  const leftWingBannerMaterial = new THREE.MeshStandardMaterial({
    map: leftWingTex.colorMap,
    emissive: new THREE.Color('#ffd378'),
    emissiveMap: leftWingTex.emissiveMap,
    emissiveIntensity: 0,
    roughness: 0.54,
    metalness: 0.16,
  });
  const rightWingBannerMaterial = new THREE.MeshStandardMaterial({
    map: rightWingTex.colorMap,
    emissive: new THREE.Color('#ffd378'),
    emissiveMap: rightWingTex.emissiveMap,
    emissiveIntensity: 0,
    roughness: 0.54,
    metalness: 0.16,
  });
  materials.push(leftWingBannerMaterial, rightWingBannerMaterial);

  const wingWallGeo = new THREE.BoxGeometry(1.22, 1.56, 0.24);
  const wingSignGeo = new THREE.PlaneGeometry(1.04, 0.38);
  const wingCorniceGeo = new THREE.BoxGeometry(1.3, 0.12, 0.32);
  const railBarGeo = new THREE.CylinderGeometry(0.018, 0.018, 1.18, 8);
  const railCrossGeo = new THREE.CylinderGeometry(0.014, 0.014, 0.42, 6);
  geometries.push(wingWallGeo, wingSignGeo, wingCorniceGeo, railBarGeo, railCrossGeo);

  const buildWingBay = (side: -1 | 1, bannerMat: THREE.MeshStandardMaterial): void => {
    const wing = new THREE.Group();
    wing.position.set(side * 1.84, 0, 1.14);
    wing.rotation.y = side * 0.44; // wraps backward around the circular tree base in 3D

    const wall = new THREE.Mesh(wingWallGeo, palette.crimsonVelvet);
    wall.position.set(0, 0.82, 0);
    wall.castShadow = true;
    wall.receiveShadow = true;
    wing.add(wall);

    const cornice = new THREE.Mesh(wingCorniceGeo, palette.brushedGold);
    cornice.position.set(0, 1.62, 0.02);
    cornice.castShadow = true;
    wing.add(cornice);

    // Banner inset shifted slightly outward so corner cameo never touches text
    const sign = new THREE.Mesh(wingSignGeo, bannerMat);
    sign.position.set(side * 0.06, 1.3, 0.13);
    wing.add(sign);

    // Miniature decorated 3D Christmas tree standing in front of wing bay
    const miniTree = createMini3DTree(palette, geometries);
    miniTree.position.set(side * 0.06, 0.02, 0.34);
    wing.add(miniTree);

    // 3D golden criss-cross balustrade along bottom edge of wing
    const topRail = new THREE.Mesh(railBarGeo, palette.brushedGold);
    topRail.rotation.z = Math.PI / 2;
    topRail.position.set(0, 0.36, 0.58);
    const botRail = new THREE.Mesh(railBarGeo, palette.brushedGold);
    botRail.rotation.z = Math.PI / 2;
    botRail.position.set(0, 0.08, 0.58);
    wing.add(topRail, botRail);

    for (const rx of [-0.36, 0, 0.36]) {
      const cA = new THREE.Mesh(railCrossGeo, palette.brushedGold);
      cA.position.set(rx, 0.22, 0.58);
      cA.rotation.z = 0.68;
      const cB = new THREE.Mesh(railCrossGeo, palette.brushedGold);
      cB.position.set(rx, 0.22, 0.58);
      cB.rotation.z = -0.68;
      wing.add(cA, cB);
    }

    baseGroup.add(wing);
  };

  buildWingBay(-1, leftWingBannerMaterial);
  buildWingBay(1, rightWingBannerMaterial);

  // =========================================================================
  // 2B. VOLUMETRIC 3D PINE FOLIAGE (2 InstancedMeshes: mid & upper crown)
  // =========================================================================
  // Inner dark spruce shadow cores start cleanly above the pavilion roof so GIFT FOR YOU is 100% uncovered!
  const midCoreGeo = new THREE.CylinderGeometry(1.12, 1.74, 2.26, 24);
  const upperCoreGeo = new THREE.ConeGeometry(1.14, 3.04, 24);
  geometries.push(midCoreGeo, upperCoreGeo);

  const midCore = new THREE.Mesh(midCoreGeo, palette.pineCore);
  midCore.position.y = 1.42;
  midCore.castShadow = true;
  midCore.receiveShadow = true;
  midTreeGroup.add(midCore);

  const upperCore = new THREE.Mesh(upperCoreGeo, palette.pineCore);
  upperCore.position.y = 1.5;
  upperCore.castShadow = true;
  upperCore.receiveShadow = true;
  upperTreeGroup.add(upperCore);

  const frondGeo = createSpruceFrondGeometry();
  geometries.push(frondGeo);

  interface FrondPlacement {
    readonly matrix: THREE.Matrix4;
    readonly color: THREE.Color;
  }

  const midFronds: FrondPlacement[] = [];
  const upperFronds: FrondPlacement[] = [];
  const dummy = new THREE.Object3D();
  const baseSpruceColors = [
    new THREE.Color('#0f2d20'),
    new THREE.Color('#163e2c'),
    new THREE.Color('#1d4f38'),
    new THREE.Color('#255c42'),
    new THREE.Color('#113324'),
  ];

  const totalTiers = 25;
  const density = quality.foliageDensityScale;

  for (let tier = 0; tier < totalTiers; tier++) {
    const frac = tier / (totalTiers - 1);
    // Start spruce skirt cleanly at y=2.34 (just above the GIFT FOR YOU golden pediment crest!)
    const worldY = 2.34 + frac * 4.88; // 2.34 .. 7.22
    const radius = treeRadiusAtY(worldY);
    const isUpper = worldY >= 4.3;

    // Two concentric rings per tier (inner dense shadow filler + outer bristly silhouette fronds)
    for (const layer of [0, 1] as const) {
      const layerRadius = radius * (layer === 0 ? 0.72 : 0.94);
      const count = Math.max(
        7,
        Math.round((layer === 0 ? 18 : 30) * (0.28 + 0.95 * (1 - frac * 0.78)) * density),
      );

      for (let i = 0; i < count; i++) {
        const angle = (i / count) * Math.PI * 2 + tier * 0.41 + (rng() - 0.5) * 0.16;

        // Slightly tuck fronds behind the curved front Happy Christmas sign AND above GIFT FOR YOU pediment
        const inBannerY = worldY > 3.04 && worldY < 4.24;
        const normalizedAngle = Math.atan2(Math.sin(angle), Math.cos(angle));
        const inFrontSignArc = inBannerY && Math.abs(normalizedAngle) < 0.76 && layer === 1;
        const inFrontPedimentArc = worldY < 2.74 && Math.abs(normalizedAngle) < 0.76;

        // Skip outer lower fronds that would droop in front of the GIFT FOR YOU baroque crest
        if (inFrontPedimentArc && layer === 1) continue;

        const rJitter =
          layerRadius * (inFrontSignArc || inFrontPedimentArc ? 0.84 : 0.94 + rng() * 0.12);
        const px = Math.sin(angle) * rJitter;
        const pz = Math.cos(angle) * rJitter;
        const localY = isUpper ? worldY - 4.3 : worldY - 1.85;

        dummy.position.set(px, localY + (rng() - 0.5) * 0.08, pz);
        dummy.rotation.set(
          0.26 + rng() * 0.22 + frac * 0.12,
          angle + (rng() - 0.5) * 0.22,
          (rng() - 0.5) * 0.25,
          'YXZ',
        );
        const s = (0.7 + (1 - frac) * 0.74) * (inFrontSignArc ? 0.78 : 0.85 + rng() * 0.34);
        dummy.scale.set(s * (0.9 + rng() * 0.2), s, s * (0.92 + rng() * 0.22));
        dummy.updateMatrix();

        const pick = baseSpruceColors[Math.floor(rng() * baseSpruceColors.length)] ?? baseSpruceColors[0]!;
        const c = pick.clone();
        c.multiplyScalar(layer === 0 ? 0.74 : 0.95 + rng() * 0.2);

        const targetArr = isUpper ? upperFronds : midFronds;
        targetArr.push({ matrix: dummy.matrix.clone(), color: c });
      }
    }
  }

  const buildFoliageInstancedMesh = (
    items: readonly FrondPlacement[],
    parent: THREE.Object3D,
  ): void => {
    const inst = new THREE.InstancedMesh(frondGeo, palette.pineFrond, items.length);
    inst.castShadow = true;
    inst.receiveShadow = true;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (!item) continue;
      inst.setMatrixAt(i, item.matrix);
      inst.setColorAt(i, item.color);
    }
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    parent.add(inst);
  };

  buildFoliageInstancedMesh(midFronds, midTreeGroup);
  buildFoliageInstancedMesh(upperFronds, upperTreeGroup);

  // =========================================================================
  // 2C. CURVED 3D MIDDLE BELT ("Happy Christmas" + DOUBLE MARQUEE BULB RINGS)
  // =========================================================================
  const upperBandY = 4.28 - 1.85; // local y inside midTreeGroup = 2.43
  const lowerBandY = 2.98 - 1.85; // local y = 1.13
  const upperBandR = treeRadiusAtY(4.28) + 0.04;
  const lowerBandR = treeRadiusAtY(2.98) + 0.05;

  const upperRingGeo = new THREE.TorusGeometry(upperBandR, 0.058, 12, 64);
  const lowerRingGeo = new THREE.TorusGeometry(lowerBandR, 0.064, 12, 64);
  geometries.push(upperRingGeo, lowerRingGeo);

  const upperRing = new THREE.Mesh(upperRingGeo, palette.brushedGold);
  upperRing.rotation.x = Math.PI / 2;
  upperRing.position.y = upperBandY;
  upperRing.castShadow = true;
  midTreeGroup.add(upperRing);

  const lowerRing = new THREE.Mesh(lowerRingGeo, palette.brushedGold);
  lowerRing.rotation.x = Math.PI / 2;
  lowerRing.position.y = lowerBandY;
  lowerRing.castShadow = true;
  midTreeGroup.add(lowerRing);

  // Curved conical 3D illuminated "Happy Christmas" sign wrapping gracefully around the tree waist!
  const signTex = createHappyChristmasTextures();
  textures.push(signTex.colorMap, signTex.emissiveMap, signTex.alphaMap);

  const signMaterial = new THREE.MeshStandardMaterial({
    map: signTex.colorMap,
    emissive: new THREE.Color('#ffda82'),
    emissiveMap: signTex.emissiveMap,
    emissiveIntensity: 0,
    alphaMap: signTex.alphaMap,
    transparent: true,
    alphaTest: 0.14,
    roughness: 0.28,
    metalness: 0.45,
    side: THREE.DoubleSide,
  });
  materials.push(signMaterial);

  const signBackMat = new THREE.MeshStandardMaterial({
    color: '#201005',
    alphaMap: signTex.alphaMap,
    transparent: true,
    alphaTest: 0.22,
    roughness: 0.85,
  });
  materials.push(signBackMat);

  const signArcSpan = 1.56; // ~90 degrees across the front cone surface
  const signFrontGeo = new THREE.CylinderGeometry(
    upperBandR + 0.05,
    lowerBandR + 0.05,
    1.18,
    40,
    1,
    true,
    -signArcSpan * 0.5,
    signArcSpan,
  );
  const signBackGeo = new THREE.CylinderGeometry(
    upperBandR + 0.015,
    lowerBandR + 0.015,
    1.18,
    40,
    1,
    true,
    -signArcSpan * 0.5,
    signArcSpan,
  );
  geometries.push(signFrontGeo, signBackGeo);

  const signY = (upperBandY + lowerBandY) * 0.5;
  const signBackMesh = new THREE.Mesh(signBackGeo, signBackMat);
  signBackMesh.position.set(0.015, signY - 0.02, 0);
  const signFrontMesh = new THREE.Mesh(signFrontGeo, signMaterial);
  signFrontMesh.position.set(0, signY, 0);
  midTreeGroup.add(signBackMesh, signFrontMesh);

  // 3D Double Marquee Bulb Rings (InstancedMesh: 30 upper + 38 lower = 68 glowing glass bulbs!)
  const bulbGeo = new THREE.SphereGeometry(0.048, 10, 8);
  const socketGeo = new THREE.CylinderGeometry(0.032, 0.038, 0.04, 8);
  geometries.push(bulbGeo, socketGeo);

  const marqueeTransforms: THREE.Matrix4[] = [];
  const addMarqueeRing = (count: number, y: number, r: number): void => {
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2;
      dummy.position.set(Math.sin(a) * (r + 0.052), y, Math.cos(a) * (r + 0.052));
      dummy.rotation.set(0, a, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      marqueeTransforms.push(dummy.matrix.clone());
    }
  };
  addMarqueeRing(30, upperBandY, upperBandR);
  addMarqueeRing(38, lowerBandY, lowerBandR);

  const marqueeBulbInst = new THREE.InstancedMesh(
    bulbGeo,
    palette.marqueeBulb,
    marqueeTransforms.length,
  );
  for (let i = 0; i < marqueeTransforms.length; i++) {
    const m = marqueeTransforms[i];
    if (m) marqueeBulbInst.setMatrixAt(i, m);
  }
  marqueeBulbInst.instanceMatrix.needsUpdate = true;
  midTreeGroup.add(marqueeBulbInst);

  // =========================================================================
  // 2D. ORNAMENTS, PEARL GARLANDS, DIAMOND MEDALLIONS & 3D FAIRY LIGHTS
  // =========================================================================
  const baubleGeo = new THREE.SphereGeometry(0.088, 14, 12);
  const pearlGeo = new THREE.SphereGeometry(0.024, 8, 6);
  const fairyBulbGeo = new THREE.SphereGeometry(0.034, 8, 8);
  geometries.push(baubleGeo, pearlGeo, fairyBulbGeo);

  const collectOrnaments = (
    parent: THREE.Object3D,
    isUpper: boolean,
  ): number => {
    const rubyMats: THREE.Matrix4[] = [];
    const pearlMats: THREE.Matrix4[] = [];
    const goldMats: THREE.Matrix4[] = [];
    const fairyMats: THREE.Matrix4[] = [];

    if (!isUpper) {
      // Dense glossy ruby clusters flanking the Happy Christmas belt & wrapping around the waist
      for (let row = 0; row < 5; row++) {
        const wy = 3.16 + row * 0.24;
        const r = treeRadiusAtY(wy) + 0.06;
        for (const side of [-1, 1] as const) {
          for (let k = 0; k < 2; k++) {
            const a = side * (0.76 + k * 0.14 + (row % 2) * 0.05);
            dummy.position.set(Math.sin(a) * r, wy - 1.85, Math.cos(a) * r);
            dummy.rotation.set(0, 0, 0);
            dummy.scale.setScalar(0.86 + rng() * 0.32);
            dummy.updateMatrix();
            rubyMats.push(dummy.matrix.clone());
          }
        }
        // Back & side ruby baubles wrapping around the full belt circumference
        for (let b = 0; b < 8; b++) {
          const a = 1.1 + (b / 7) * (Math.PI * 2 - 2.2);
          dummy.position.set(Math.sin(a) * r, wy - 1.85, Math.cos(a) * r);
          dummy.scale.setScalar(0.85 + rng() * 0.3);
          dummy.updateMatrix();
          rubyMats.push(dummy.matrix.clone());
        }
      }

      // Lower pine skirt baubles + fairy lights (y = 2.42..2.86, cleanly above GIFT FOR YOU pediment)
      for (let ring = 0; ring < 3; ring++) {
        const wy = 2.42 + ring * 0.21;
        const r = treeRadiusAtY(wy) + 0.05;
        const n = 16;
        for (let i = 0; i < n; i++) {
          const a = (i / n) * Math.PI * 2 + ring * 0.25;
          dummy.position.set(Math.sin(a) * r, wy - 1.85, Math.cos(a) * r);
          dummy.scale.setScalar(0.85 + rng() * 0.3);
          dummy.updateMatrix();
          if (i % 3 === 0) rubyMats.push(dummy.matrix.clone());
          else if (i % 3 === 1) pearlMats.push(dummy.matrix.clone());
          else goldMats.push(dummy.matrix.clone());

          // Micro fairy lights interleaved
          const fa = a + 0.19;
          dummy.position.set(Math.sin(fa) * (r + 0.03), wy - 1.85 + 0.08, Math.cos(fa) * (r + 0.03));
          dummy.scale.setScalar(1);
          dummy.updateMatrix();
          fairyMats.push(dummy.matrix.clone());
        }
      }
    } else {
      // Upper crown baubles + fairy lights (y = 4.55..7.0)
      for (let ring = 0; ring < 7; ring++) {
        const wy = 4.62 + ring * 0.37;
        const r = treeRadiusAtY(wy) + 0.05;
        const n = Math.max(6, Math.round(15 - ring * 1.4));
        for (let i = 0; i < n; i++) {
          const a = (i / n) * Math.PI * 2 + ring * 0.38;
          dummy.position.set(Math.sin(a) * r, wy - 4.3, Math.cos(a) * r);
          const s = (0.84 - ring * 0.06) * (0.88 + rng() * 0.25);
          dummy.scale.setScalar(s);
          dummy.updateMatrix();
          if (ring === 0 || i % 3 === 0) rubyMats.push(dummy.matrix.clone());
          else if (i % 3 === 1) pearlMats.push(dummy.matrix.clone());
          else goldMats.push(dummy.matrix.clone());

          const fa = a + Math.PI / n;
          dummy.position.set(Math.sin(fa) * (r + 0.04), wy - 4.3 + 0.1, Math.cos(fa) * (r + 0.04));
          dummy.scale.setScalar(0.95);
          dummy.updateMatrix();
          fairyMats.push(dummy.matrix.clone());
        }
      }
    }

    const mountInst = (geo: THREE.BufferGeometry, mat: THREE.Material, list: THREE.Matrix4[]): void => {
      if (list.length === 0) return;
      const inst = new THREE.InstancedMesh(geo, mat, list.length);
      for (let i = 0; i < list.length; i++) {
        const m = list[i];
        if (m) inst.setMatrixAt(i, m);
      }
      inst.instanceMatrix.needsUpdate = true;
      parent.add(inst);
    };

    mountInst(baubleGeo, palette.rubyBauble, rubyMats);
    mountInst(baubleGeo, palette.pearlBauble, pearlMats);
    mountInst(baubleGeo, palette.goldBauble, goldMats);
    mountInst(fairyBulbGeo, palette.fairyBulb, fairyMats);

    return fairyMats.length;
  };

  const midFairyCount = collectOrnaments(midTreeGroup, false);
  const upperFairyCount = collectOrnaments(upperTreeGroup, true);

  // Draped 3D Silver-Pearl Garland Swags across Upper Crown (InstancedMesh)
  const garlandPts: THREE.Matrix4[] = [];
  for (const wy of [5.25, 5.85, 6.45]) {
    const baseR = treeRadiusAtY(wy) + 0.08;
    const swags = 6;
    const beadsPerSwag = 10;
    for (let s = 0; s < swags; s++) {
      const a0 = (s / swags) * Math.PI * 2;
      const a1 = ((s + 1) / swags) * Math.PI * 2;
      for (let b = 0; b < beadsPerSwag; b++) {
        const t = b / beadsPerSwag;
        const a = a0 + (a1 - a0) * t;
        const dip = Math.sin(t * Math.PI) * 0.2;
        const r = treeRadiusAtY(wy - dip) + 0.085;
        dummy.position.set(Math.sin(a) * r, wy - dip - 4.3, Math.cos(a) * r);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.setScalar(1);
        dummy.updateMatrix();
        garlandPts.push(dummy.matrix.clone());
      }
    }
    void baseR;
  }
  const pearlGarlandInst = new THREE.InstancedMesh(pearlGeo, palette.pearlBauble, garlandPts.length);
  for (let i = 0; i < garlandPts.length; i++) {
    const m = garlandPts[i];
    if (m) pearlGarlandInst.setMatrixAt(i, m);
  }
  pearlGarlandInst.instanceMatrix.needsUpdate = true;
  upperTreeGroup.add(pearlGarlandInst);

  // Signature 3D Gold Four-Point Diamond Medallions prominently encircling the upper-middle tree!
  const medallionGeo = createDiamondMedallionGeometry(0.26, 0.48, 0.15);
  geometries.push(medallionGeo);
  const medallionWorldY = 4.82;
  const medallionR = treeRadiusAtY(medallionWorldY) + 0.24;
  const medallionCount = 8;
  for (let i = 0; i < medallionCount; i++) {
    const a = (i / medallionCount) * Math.PI * 2;
    const med = new THREE.Mesh(medallionGeo, palette.diamondMedallionGold);
    med.position.set(Math.sin(a) * medallionR, medallionWorldY - 4.3, Math.cos(a) * medallionR);
    med.rotation.set(-0.34, a, 0, 'YXZ'); // tilts backward flush with the conical tree surface!
    med.castShadow = true;
    upperTreeGroup.add(med);
  }

  // =========================================================================
  // 2E. CROWNING GOLDEN COLLAR & 3D BEVELED 8-POINTED BETHLEHEM STAR
  // =========================================================================
  const collarGeo = new THREE.CylinderGeometry(0.11, 0.25, 0.56, 24);
  const collarRimGeo = new THREE.TorusGeometry(0.25, 0.032, 10, 28);
  const starGeo = createBeveledStarGeometry(0.56, 0.34, 0.155, 0.14);
  geometries.push(collarGeo, collarRimGeo, starGeo);

  const collar = new THREE.Mesh(collarGeo, palette.brushedGold);
  collar.position.y = 7.34 - 4.3; // local y = 3.04
  collar.castShadow = true;
  upperTreeGroup.add(collar);

  const collarRim = new THREE.Mesh(collarRimGeo, palette.brushedGold);
  collarRim.rotation.x = Math.PI / 2;
  collarRim.position.y = 7.08 - 4.3;
  upperTreeGroup.add(collarRim);

  const topperStar = new THREE.Mesh(starGeo, palette.brightStarGold);
  topperStar.position.y = 7.98 - 4.3; // world y = 7.98
  topperStar.castShadow = true;
  upperTreeGroup.add(topperStar);

  // Subtle 3D starburst radiant rays around the topper star (fades in with lights.star)
  const starHaloGroup = new THREE.Group();
  starHaloGroup.position.y = 7.98 - 4.3;
  const rayGeo = new THREE.OctahedronGeometry(0.055, 0);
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
    const len = i < 2 ? 1.55 : 1.08;
    ray.scale.set(0.42, len / 0.055, 0.42);
    ray.rotation.z = (i * Math.PI) / 4;
    starHaloGroup.add(ray);
  }
  upperTreeGroup.add(starHaloGroup);

  // Warm 3D lights mounted on the tree for genuine dynamic illumination on snow, pine & giant bear!
  const treeWarmFillLight = new THREE.PointLight('#ffbd5e', 0, 9.5, 1.45);
  treeWarmFillLight.position.set(0.15, 2.0, 2.35); // local in midTreeGroup -> front of Happy Christmas
  midTreeGroup.add(treeWarmFillLight);

  const starPointLight = new THREE.PointLight('#ffe08c', 0, 7.5, 1.5);
  starPointLight.position.set(0, 7.98 - 4.3, 0.35);
  upperTreeGroup.add(starPointLight);

  // =========================================================================
  // 3. GIANT RIGHT-SIDE 3D HARLEQUIN GIFT-BOX TEDDY BEAR (右侧大礼盒大熊)
  // =========================================================================
  const giantBearRoot = new THREE.Group();
  giantBearRoot.position.set(2.86, 0, 0.72);
  giantBearRoot.rotation.y = -0.22;
  root.add(giantBearRoot);

  // 3D Giant Diamond-Checkered Gift Box
  const giftBoxGeo = new THREE.BoxGeometry(1.66, 1.62, 1.62);
  const giftLidGeo = new THREE.BoxGeometry(1.76, 0.14, 1.72);
  geometries.push(giftBoxGeo, giftLidGeo);

  const giftBox = new THREE.Mesh(giftBoxGeo, palette.harlequinBox);
  giftBox.position.y = 0.81;
  giftBox.castShadow = true;
  giftBox.receiveShadow = true;
  giantBearRoot.add(giftBox);

  const giftLid = new THREE.Mesh(giftLidGeo, palette.boxRimIvory);
  giftLid.position.y = 1.64;
  giftLid.castShadow = true;
  giftLid.receiveShadow = true;
  giantBearRoot.add(giftLid);

  // Articulated Giant Bear Upper Body (pivots gently with sympathetic sway when tree shakes!)
  const bearUpperGroup = new THREE.Group();
  bearUpperGroup.position.set(0, 1.64, 0);
  giantBearRoot.add(bearUpperGroup);

  const giantBear = createPlushTeddyBear('giant', palette, geometries);
  bearUpperGroup.add(giantBear);

  // Big curved 3D Candy Cane held by the giant bear's left paw leaning playfully toward the tree!
  const giantBearCane = createCandyCaneGroup(palette.candyCane, 1.05, 0.068, geometries);
  giantBearCane.position.set(-0.56, 0.12, 0.38);
  giantBearCane.rotation.set(0.1, 0.25, 0.92);
  bearUpperGroup.add(giantBearCane);

  // Three whimsical 3D curved white starburst wands fanning up behind the right back edge of the box
  const wandStarGeo = createBeveledStarGeometry(0.18, 0.1, 0.048, 0.045);
  geometries.push(wandStarGeo);

  const wandSpecs: readonly [number, number, number, number][] = [
    [0.74, 2.74, -0.35, 1.0],
    [1.14, 2.38, -0.25, 0.88],
    [0.52, 2.98, -0.45, 0.78],
  ];
  for (const [tx, ty, tz, sc] of wandSpecs) {
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0.55, 1.48, -0.45),
      new THREE.Vector3(0.55 + (tx - 0.55) * 0.55, 1.48 + (ty - 1.48) * 0.62, tz),
      new THREE.Vector3(tx, ty, tz),
    ]);
    const stemGeo = new THREE.TubeGeometry(curve, 14, 0.02, 8, false);
    geometries.push(stemGeo);
    giantBearRoot.add(new THREE.Mesh(stemGeo, palette.plushWhiteTrim));

    const wStar = new THREE.Mesh(wandStarGeo, palette.wandStarMat);
    wStar.position.set(tx, ty, tz);
    wStar.scale.setScalar(sc);
    giantBearRoot.add(wStar);
  }

  // =========================================================================
  // 4. 12 SCULPTED 3D VOLUMETRIC SNOW PATCH CLUSTERS (Mapped 1:1 to Physics)
  // =========================================================================
  const snowPillowGeo = createSnowPillowGeometry();
  geometries.push(snowPillowGeo);

  const snowPatches = new Map<SnowPatchId, SnowPatch3DHandle>();

  const registerSnowPatch = (
    id: SnowPatchId,
    parent: THREE.Object3D,
    anchorLocal: [number, number, number],
    spreadRadius: number,
    buildPuffs: (g: THREE.Group) => void,
  ): void => {
    const group = new THREE.Group();
    parent.add(group);
    buildPuffs(group);

    const anchor = new THREE.Object3D();
    anchor.position.set(anchorLocal[0], anchorLocal[1], anchorLocal[2]);
    group.add(anchor);

    snowPatches.set(id, {
      id,
      group,
      emitterAnchor: anchor,
      basePosition: group.position.clone(),
      spreadRadius,
    });
  };

  const addPuff = (
    g: THREE.Group,
    x: number, y: number, z: number,
    sx: number, sy: number, sz: number,
    ry = 0,
  ): void => {
    const m = new THREE.Mesh(snowPillowGeo, palette.snowDrift);
    m.position.set(x, y, z);
    m.scale.set(sx, sy, sz);
    m.rotation.y = ry;
    m.castShadow = true;
    m.receiveShadow = true;
    g.add(m);
  };

  const addOrganicDriftCluster = (
    g: THREE.Group,
    localY: number,
    radius: number,
    count: number,
    sx: number,
    sy: number,
    sz: number,
    arcStart = 0,
    arcSpan = Math.PI * 2,
    yScatter = 0.16,
  ): void => {
    for (let i = 0; i < count; i++) {
      const a =
        arcStart +
        (i / Math.max(1, count - (arcSpan < Math.PI * 2 ? 1 : 0))) * arcSpan +
        (rng() - 0.5) * 0.24;
      const rOff = radius * (0.9 + rng() * 0.18);
      const sizeVar = 0.68 + rng() * 0.62;
      addPuff(
        g,
        Math.sin(a) * rOff,
        localY + (rng() - 0.5) * yScatter,
        Math.cos(a) * rOff,
        sx * sizeVar,
        sy * (0.75 + rng() * 0.5),
        sz * sizeVar,
        a + rng() * 0.8,
      );
    }
  };

  // Upper-Tree Snow Patches (natural staggered bough snow caps instead of flat zebra rings)
  registerSnowPatch('star_cap', upperTreeGroup, [0, 3.85, 0.1], 0.45, (g) => {
    addPuff(g, 0, 4.18, 0, 0.22, 0.12, 0.15);
    addPuff(g, -0.2, 3.84, 0.02, 0.16, 0.09, 0.13);
    addPuff(g, 0.2, 3.84, 0.02, 0.16, 0.09, 0.13);
    addOrganicDriftCluster(g, 2.86, 0.24, 5, 0.17, 0.09, 0.15, 0, Math.PI * 2, 0.08);
  });

  registerSnowPatch('crown_top', upperTreeGroup, [0, 2.55, 0.2], 0.6, (g) => {
    addOrganicDriftCluster(g, 2.56, 0.4, 6, 0.26, 0.13, 0.22, 0.2, Math.PI * 2, 0.22);
    addOrganicDriftCluster(g, 2.12, 0.58, 7, 0.3, 0.14, 0.24, 0.5, Math.PI * 2, 0.24);
  });

  registerSnowPatch('crown_upper_left', upperTreeGroup, [-0.62, 1.55, 0.38], 0.65, (g) => {
    addOrganicDriftCluster(g, 1.66, 0.78, 5, 0.34, 0.15, 0.26, -Math.PI * 0.88, Math.PI * 0.84, 0.26);
    addOrganicDriftCluster(g, 1.12, 1.0, 5, 0.36, 0.16, 0.28, -Math.PI * 0.9, Math.PI * 0.82, 0.26);
  });

  registerSnowPatch('crown_upper_right', upperTreeGroup, [0.62, 1.55, 0.38], 0.65, (g) => {
    addOrganicDriftCluster(g, 1.66, 0.78, 5, 0.34, 0.15, 0.26, 0.06, Math.PI * 0.84, 0.26);
    addOrganicDriftCluster(g, 1.12, 1.0, 5, 0.36, 0.16, 0.28, 0.08, Math.PI * 0.82, 0.26);
  });

  registerSnowPatch('medallion_ledge', upperTreeGroup, [0, 0.58, 0.9], 1.15, (g) => {
    addOrganicDriftCluster(g, 0.78, 1.18, 9, 0.34, 0.15, 0.26, 0.15, Math.PI * 2, 0.2);
  });

  // Mid-Tree Snow Patches (perched organically on gold ledges & side clusters)
  registerSnowPatch('belt_top_rim', midTreeGroup, [0, upperBandY + 0.12, upperBandR], 1.35, (g) => {
    addOrganicDriftCluster(g, upperBandY + 0.09, upperBandR + 0.02, 12, 0.3, 0.12, 0.22, 0.1, Math.PI * 2, 0.07);
  });

  registerSnowPatch('sign_ridge', midTreeGroup, [0, signY, lowerBandR], 1.45, (g) => {
    addOrganicDriftCluster(g, signY + 0.22, 1.54, 4, 0.26, 0.12, 0.22, 0.76, 0.62, 0.14);
    addOrganicDriftCluster(g, signY + 0.22, 1.54, 4, 0.26, 0.12, 0.22, -1.38, 0.62, 0.14);
    addOrganicDriftCluster(g, signY - 0.16, 1.66, 3, 0.26, 0.12, 0.22, 0.8, 0.55, 0.14);
    addOrganicDriftCluster(g, signY - 0.16, 1.66, 3, 0.26, 0.12, 0.22, -1.35, 0.55, 0.14);
  });

  registerSnowPatch('belt_bottom_rim', midTreeGroup, [0, lowerBandY + 0.1, lowerBandR], 1.65, (g) => {
    addOrganicDriftCluster(g, lowerBandY + 0.09, lowerBandR + 0.03, 13, 0.33, 0.13, 0.24, 0.05, Math.PI * 2, 0.08);
  });

  registerSnowPatch('skirt_eaves', midTreeGroup, [0, 0.62, 1.84], 1.85, (g) => {
    addOrganicDriftCluster(g, 0.72, 1.86, 12, 0.38, 0.17, 0.28, 0.2, Math.PI * 2, 0.24);
  });

  // Grounded Base Pavilion Snow Patches (crowns the GIFT FOR YOU baroque pediment bar without covering text!)
  registerSnowPatch('pavilion_roof', baseGroup, [0, 2.44, 1.92], 1.3, (g) => {
    for (let i = 0; i < 8; i++) {
      const t = i / 7;
      const x = -1.16 + t * 2.32;
      const arch = Math.sin(t * Math.PI) * 0.18;
      addPuff(g, x, 2.42 + arch, 1.92, 0.27 * (0.85 + rng() * 0.3), 0.12, 0.24);
    }
  });

  registerSnowPatch('side_wings', baseGroup, [0, 1.68, 1.15], 2.1, (g) => {
    for (const side of [-1, 1] as const) {
      for (let i = 0; i < 4; i++) {
        const localX = -0.45 + i * 0.3;
        const rot = side * 0.44;
        const wx = side * 1.84 + localX * Math.cos(rot);
        const wz = 1.14 - localX * Math.sin(rot);
        addPuff(g, wx, 1.7, wz, 0.26, 0.12, 0.24, rot);
      }
      // Snow cap on each miniature side Christmas tree
      const rot = side * 0.44;
      const treeX = side * 1.84 + side * 0.06 * Math.cos(rot) + 0.34 * Math.sin(rot);
      const treeZ = 1.14 - side * 0.06 * Math.sin(rot) + 0.34 * Math.cos(rot);
      addPuff(g, treeX, 0.92, treeZ, 0.19, 0.12, 0.19);
    }
  });

  // Giant Right-Side Bear Hat & Gift Box Rim Snow Patch (inside bearUpperGroup)
  registerSnowPatch('bear_hat_box', bearUpperGroup, [0, 1.15, 0.15], 0.9, (g) => {
    // Puffy snow crest perched atop the Santa hat
    addPuff(g, 0.08, 1.48, 0.02, 0.28, 0.13, 0.24, 0.1);
    addPuff(g, 0.32, 1.5, -0.02, 0.22, 0.12, 0.2, -0.15);
    // Snow nestled on candy cane hook
    addPuff(g, -0.96, 0.88, 0.44, 0.16, 0.09, 0.14);
    // Snow pillows along the front/side gift box lid rim
    for (const bx of [-0.62, -0.22, 0.24, 0.64]) {
      addPuff(g, bx, 0.08, 0.82, 0.24, 0.09, 0.18);
    }
    for (const bz of [-0.5, 0, 0.48]) {
      addPuff(g, 0.84, 0.08, bz, 0.18, 0.09, 0.24);
    }
  });

  return {
    root,
    baseGroup,
    midTreeGroup,
    upperTreeGroup,
    bearUpperGroup,
    starHaloGroup,
    signMaterial,
    giftBannerMaterial,
    leftWingBannerMaterial,
    rightWingBannerMaterial,
    archPointLight,
    treeWarmFillLight,
    starPointLight,
    snowPatches,
    foliageInstanceCount: midFronds.length + upperFronds.length,
    bulbInstanceCount: marqueeTransforms.length + midFairyCount + upperFairyCount,
    disposableResources: { geometries, materials, textures },
  };
}
