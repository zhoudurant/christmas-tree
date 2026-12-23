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
  createPavilionCarpetMaps,
  createPillarFabricMaps,
  createVelvetNormalMap,
  createVintageGiftWrapMaps,
  createWovenRibbonNormalMap,
  type VintageGiftVariant,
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
  s.bezierCurveTo(-hw - 0.08, -hh * 0.15, -hw - 0.05, hh * 0.52, -hw * 0.72, hh * 0.62);
  s.bezierCurveTo(-hw * 0.44, hh * 0.72, -hw * 0.28, hh * 1.12, 0, hh * 1.14);
  s.bezierCurveTo(hw * 0.28, hh * 1.12, hw * 0.44, hh * 0.72, hw * 0.72, hh * 0.62);
  s.bezierCurveTo(hw + 0.05, hh * 0.52, hw + 0.08, -hh * 0.15, hw, -hh * 0.65);
  s.bezierCurveTo(hw * 0.72, -hh * 0.96, hw * 0.36, -hh * 0.55, 0, -hh * 0.46);
  s.bezierCurveTo(-hw * 0.36, -hh * 0.55, -hw * 0.72, -hh * 0.96, -hw, -hh * 0.65);
  return s;
}

/**
 * Builds a vertical teardrop/ogee baroque corner medallion shape (housing the 3D teddy bear head crest
 * positioned between every pair of main plaques directly above each corner column & mini tree).
 */
function buildCornerCrestShape(width: number, height: number): THREE.Shape {
  const hw = width * 0.5;
  const hh = height * 0.5;
  const s = new THREE.Shape();
  s.moveTo(0, hh);
  s.bezierCurveTo(hw * 0.36, hh * 0.96, hw * 1.04, hh * 0.48, hw * 0.96, -hh * 0.10);
  s.bezierCurveTo(hw * 0.90, -hh * 0.66, hw * 0.46, -hh * 0.96, 0, -hh);
  s.bezierCurveTo(-hw * 0.46, -hh * 0.96, -hw * 0.90, -hh * 0.66, -hw * 0.96, -hh * 0.10);
  s.bezierCurveTo(-hw * 1.04, hh * 0.48, -hw * 0.36, hh * 0.96, 0, hh);
  return s;
}

/**
 * Builds sculpted variable-width 3D baroque gold scrollwork (upgraded B1 / Hybrid overlay):
 * prominent central fleur-de-lis & shell crest, thick tapered S-scrolls, sweeping wing curls,
 * and royal gold pearl cabochons.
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
    tubularSegs = 24,
  ): void => {
    for (const dir of [1, -1]) {
      const curvePts = points.map(([x, y, z]) => new THREE.Vector3(x * dir, y, z));
      const curve = new THREE.CatmullRomCurve3(curvePts);
      const geo = new THREE.TubeGeometry(curve, tubularSegs, radius * thicknessScale, 7, false);
      const pos = geo.attributes.position as THREE.BufferAttribute;
      const radialSegs = 7;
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
    20,
  );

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
    24,
  );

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
    20,
  );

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
    20,
  );

  const cabochonGeo = new THREE.SphereGeometry(0.038, 10, 8);
  cabochonGeo.scale(1.0, 1.35, 0.58);
  const studGeo = new THREE.SphereGeometry(0.024, 8, 6);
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

interface BearHeadMaterials {
  readonly fur: THREE.Material;
  readonly muzzle: THREE.Material;
  readonly dark: THREE.Material;
  readonly white: THREE.Material;
  readonly hatRed: THREE.Material;
  readonly gold: THREE.Material;
  readonly brightGold: THREE.Material;
  readonly velvet: THREE.Material;
}

/**
 * Builds one ornate corner baroque medallion crest with a sculpted 3D Santa-hat teddy bear head
 * peeking out of the burgundy velvet cameo frame (matching the real-world Kerry Centre installation!).
 */
function buildCornerBearMedallion(
  frameGeo: THREE.BufferGeometry,
  inlayGeo: THREE.BufferGeometry,
  mats: BearHeadMaterials,
  geometries: THREE.BufferGeometry[],
): THREE.Group {
  const g = new THREE.Group();

  // Outer beveled gold baroque cameo frame + velvet recessed backing clearly proud of beveled face (+0.037)
  g.add(new THREE.Mesh(frameGeo, mats.gold));

  const inlay = new THREE.Mesh(inlayGeo, mats.velvet);
  inlay.position.set(0, 0, 0.041);
  g.add(inlay);

  // Delicate crown finial pearl & bottom scroll bead
  const finialGeo = new THREE.SphereGeometry(0.026, 10, 8);
  const sideBeadGeo = new THREE.SphereGeometry(0.016, 8, 6);
  geometries.push(finialGeo, sideBeadGeo);
  const topPearl = new THREE.Mesh(finialGeo, mats.brightGold);
  topPearl.position.set(0, 0.232, 0.042);
  g.add(topPearl);
  const botPearl = new THREE.Mesh(sideBeadGeo, mats.brightGold);
  botPearl.position.set(0, -0.222, 0.042);
  g.add(botPearl);
  for (const sx of [-0.155, 0.155]) {
    const sb = new THREE.Mesh(sideBeadGeo, mats.brightGold);
    sb.position.set(sx, -0.02, 0.044);
    g.add(sb);
  }

  // Sculpted 3D plush teddy bear head emerging cleanly in front of the burgundy velvet cameo
  const bear = new THREE.Group();
  bear.position.set(0, -0.022, 0.068);
  g.add(bear);

  const headGeo = new THREE.SphereGeometry(0.095, 16, 12);
  headGeo.scale(1.06, 0.96, 0.86);
  const earGeo = new THREE.SphereGeometry(0.036, 10, 8);
  earGeo.scale(1.0, 1.0, 0.65);
  const innerEarGeo = new THREE.SphereGeometry(0.021, 8, 6);
  innerEarGeo.scale(1.0, 1.0, 0.55);
  const muzzleGeo = new THREE.SphereGeometry(0.044, 12, 10);
  muzzleGeo.scale(1.18, 0.86, 0.82);
  const noseGeo = new THREE.SphereGeometry(0.016, 8, 6);
  noseGeo.scale(1.3, 0.88, 0.8);
  const eyeGeo = new THREE.SphereGeometry(0.011, 8, 6);
  const hatBrimGeo = new THREE.TorusGeometry(0.058, 0.016, 8, 18);
  const hatConeGeo = new THREE.ConeGeometry(0.056, 0.105, 12);
  const hatPomGeo = new THREE.SphereGeometry(0.019, 8, 6);
  geometries.push(headGeo, earGeo, innerEarGeo, muzzleGeo, noseGeo, eyeGeo, hatBrimGeo, hatConeGeo, hatPomGeo);

  bear.add(new THREE.Mesh(headGeo, mats.fur));

  for (const dir of [-1, 1]) {
    const ear = new THREE.Mesh(earGeo, mats.fur);
    ear.position.set(dir * 0.078, 0.074, -0.008);
    bear.add(ear);

    const innerEar = new THREE.Mesh(innerEarGeo, mats.muzzle);
    innerEar.position.set(dir * 0.078, 0.072, 0.010);
    bear.add(innerEar);

    const eye = new THREE.Mesh(eyeGeo, mats.dark);
    eye.position.set(dir * 0.034, 0.020, 0.074);
    bear.add(eye);
  }

  const muzzle = new THREE.Mesh(muzzleGeo, mats.muzzle);
  muzzle.position.set(0, -0.018, 0.068);
  bear.add(muzzle);

  const nose = new THREE.Mesh(noseGeo, mats.dark);
  nose.position.set(0, -0.002, 0.102);
  bear.add(nose);

  // Jaunty little red Santa hat perched atop the bear's head
  const hat = new THREE.Group();
  hat.position.set(0.012, 0.078, 0.010);
  hat.rotation.z = -0.22;
  bear.add(hat);

  const brim = new THREE.Mesh(hatBrimGeo, mats.white);
  brim.rotation.x = Math.PI / 2;
  hat.add(brim);

  const cone = new THREE.Mesh(hatConeGeo, mats.hatRed);
  cone.position.set(0.014, 0.048, 0);
  cone.rotation.z = -0.24;
  hat.add(cone);

  const pom = new THREE.Mesh(hatPomGeo, mats.white);
  pom.position.set(0.036, 0.098, 0);
  hat.add(pom);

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
  const caneGeo = new THREE.TubeGeometry(curve, 32, 0.040, 10, false);
  const tipCapGeo = new THREE.SphereGeometry(0.040, 10, 8);
  const baseGeo = new THREE.CylinderGeometry(0.064, 0.076, 0.038, 16);
  geometries.push(caneGeo, tipCapGeo, baseGeo);

  g.add(new THREE.Mesh(caneGeo, candyMat));
  // Smooth rounded end-cap sealing the hooked tip of the candy cane (no hollow tube opening!)
  const tipPos = pts[pts.length - 1]!;
  const tipCap = new THREE.Mesh(tipCapGeo, candyMat);
  tipCap.position.copy(tipPos);
  g.add(tipCap);

  const base = new THREE.Mesh(baseGeo, goldMat);
  base.position.y = 0.019;
  g.add(base);

  return g;
}

/**
 * Builds a vintage wrapped Christmas gift box with a distinct overhanging lid, subtle shadow seam,
 * grosgrain fabric ribbons ('cross' or vintage 'double' parallel band), and sculpted top bow
 * (omitted when stacked beneath another box!).
 */
function buildWrappedGiftBox(
  w: number,
  h: number,
  d: number,
  boxMat: THREE.Material,
  ribbonMat: THREE.Material,
  seamMat: THREE.Material,
  geometries: THREE.BufferGeometry[],
  hasTopBow = true,
  ribbonStyle: 'cross' | 'double' = 'cross',
): THREE.Group {
  const g = new THREE.Group();
  const lidH = Math.max(0.036, Math.min(0.068, h * 0.24));
  const bodyH = Math.max(0.04, h - lidH);
  const lidOverhang = 0.008;

  // Slightly inset lower box body + crisp overhanging vintage lid + dark hairline shadow seam
  const bodyGeo = new THREE.BoxGeometry(w, bodyH, d);
  const lidGeo = new THREE.BoxGeometry(w + lidOverhang, lidH, d + lidOverhang);
  const seamGeo = new THREE.BoxGeometry(w + lidOverhang * 0.45, 0.005, d + lidOverhang * 0.45);
  const ribW = Math.max(0.022, Math.min(w, d) * 0.13);
  geometries.push(bodyGeo, lidGeo, seamGeo);

  const body = new THREE.Mesh(bodyGeo, boxMat);
  body.position.y = bodyH * 0.5;
  g.add(body);

  const seam = new THREE.Mesh(seamGeo, seamMat);
  seam.position.y = bodyH - 0.001;
  g.add(seam);

  const lid = new THREE.Mesh(lidGeo, boxMat);
  lid.position.y = bodyH + lidH * 0.5;
  g.add(lid);

  if (ribbonStyle === 'double') {
    const slimW = ribW * 0.66;
    const ribGeo = new THREE.BoxGeometry(w + lidOverhang + 0.005, h + 0.005, slimW);
    const crossGeo = new THREE.BoxGeometry(slimW, h + 0.005, d + lidOverhang + 0.005);
    geometries.push(ribGeo, crossGeo);
    for (const offset of [-d * 0.14, d * 0.14]) {
      const rBand = new THREE.Mesh(ribGeo, ribbonMat);
      rBand.position.set(0, h * 0.5, offset);
      g.add(rBand);
    }
    const rCross = new THREE.Mesh(crossGeo, ribbonMat);
    rCross.position.y = h * 0.5;
    g.add(rCross);
  } else {
    const ribXGeo = new THREE.BoxGeometry(w + lidOverhang + 0.005, h + 0.005, ribW);
    const ribZGeo = new THREE.BoxGeometry(ribW, h + 0.005, d + lidOverhang + 0.005);
    geometries.push(ribXGeo, ribZGeo);
    const rx = new THREE.Mesh(ribXGeo, ribbonMat);
    rx.position.y = h * 0.5;
    g.add(rx);

    const rz = new THREE.Mesh(ribZGeo, ribbonMat);
    rz.position.y = h * 0.5;
    g.add(rz);
  }

  if (hasTopBow) {
    const bowR = Math.min(w, d) * 0.155;
    const loopGeo = new THREE.TorusGeometry(bowR, Math.max(0.008, bowR * 0.30), 7, 14);
    loopGeo.scale(1.18, 0.78, 0.86);
    const knotGeo = new THREE.SphereGeometry(Math.max(0.013, bowR * 0.42), 8, 6);
    knotGeo.scale(1.0, 0.76, 1.0);
    const tailGeo = new THREE.BoxGeometry(bowR * 1.45, 0.004, ribW * 0.72);
    geometries.push(loopGeo, knotGeo, tailGeo);

    const knot = new THREE.Mesh(knotGeo, ribbonMat);
    knot.position.set(0, h + bowR * 0.42, 0);
    g.add(knot);

    for (let i = 0; i < 4; i++) {
      const ang = (i / 4) * Math.PI * 2 + Math.PI * 0.25;
      const loop = new THREE.Mesh(loopGeo, ribbonMat);
      loop.position.set(Math.cos(ang) * bowR * 0.58, h + bowR * 0.62, Math.sin(ang) * bowR * 0.58);
      loop.rotation.y = -ang;
      loop.rotation.z = 0.26;
      g.add(loop);
    }

    for (const dir of [-1, 1]) {
      const tail = new THREE.Mesh(tailGeo, ribbonMat);
      tail.position.set(dir * bowR * 0.92, h + 0.005, dir * bowR * 0.44);
      tail.rotation.y = dir * 0.42;
      g.add(tail);
    }
  }

  return g;
}

/**
 * Builds a miniature golden Christmas bell hanging inside the theater arch (faithful to real photo!).
 */
function buildHangingGoldBell(
  brightGoldMat: THREE.Material,
  geometries: THREE.BufferGeometry[],
): THREE.Group {
  const g = new THREE.Group();
  const profile = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.048, 0.0),
    new THREE.Vector2(0.042, 0.016),
    new THREE.Vector2(0.032, 0.056),
    new THREE.Vector2(0.024, 0.088),
    new THREE.Vector2(0.008, 0.102),
    new THREE.Vector2(0.0, 0.104),
  ];
  const bellGeo = new THREE.LatheGeometry(profile, 16);
  const clapperGeo = new THREE.SphereGeometry(0.012, 8, 6);
  geometries.push(bellGeo, clapperGeo);
  g.add(new THREE.Mesh(bellGeo, brightGoldMat));
  const clapper = new THREE.Mesh(clapperGeo, brightGoldMat);
  clapper.position.y = -0.004;
  g.add(clapper);
  return g;
}

/**
 * Builds a warm glowing classical holiday lantern placed among the hollow colonnade gift vault.
 */
function buildHolidayLantern(
  goldMat: THREE.Material,
  bulbMat: THREE.Material,
  geometries: THREE.BufferGeometry[],
): THREE.Group {
  const g = new THREE.Group();
  const baseGeo = new THREE.CylinderGeometry(0.075, 0.09, 0.04, 6);
  const capGeo = new THREE.ConeGeometry(0.088, 0.08, 6);
  const coreGeo = new THREE.CylinderGeometry(0.046, 0.046, 0.15, 10);
  const postGeo = new THREE.CylinderGeometry(0.006, 0.006, 0.17, 6);
  geometries.push(baseGeo, capGeo, coreGeo, postGeo);

  const base = new THREE.Mesh(baseGeo, goldMat);
  base.position.y = 0.02;
  g.add(base);

  const core = new THREE.Mesh(coreGeo, bulbMat);
  core.position.y = 0.115;
  g.add(core);

  const cap = new THREE.Mesh(capGeo, goldMat);
  cap.position.y = 0.23;
  g.add(cap);

  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI * 0.25;
    const p = new THREE.Mesh(postGeo, goldMat);
    p.position.set(Math.sin(a) * 0.064, 0.115, Math.cos(a) * 0.064);
    g.add(p);
  }
  return g;
}

interface MiniTreeNeedlePlacement {
  readonly position: THREE.Vector3;
  readonly rotY: number;
}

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

  const skirtWallGeo = new THREE.CylinderGeometry(0.27, 0.30, 0.16, 24, 1, true);
  const skirtTopCapGeo = new THREE.CylinderGeometry(0.27, 0.27, 0.016, 24);
  const rimGeo = new THREE.TorusGeometry(0.282, 0.015, 8, 28);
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
  const latticeR = 0.26;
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

  // Slim dark shaded inner trunk core deeply buried inside dense pine needle tiers
  // Compact height (top y = 1.03) leaves crisp clearance beneath the corner bear-head medallion above!
  const coreGeo = hasFeatheryNeedles
    ? new THREE.CylinderGeometry(0.01, 0.088, 0.84, 12)
    : new THREE.ConeGeometry(0.26, 0.86, 14, 1);
  geometries.push(coreGeo);
  const coreMesh = new THREE.Mesh(coreGeo, spruceCoreMat);
  coreMesh.position.y = 0.62;
  g.add(coreMesh);

  // Tiny crimson & gold baubles + warm bulbs perched on outer needle tips
  const ballGeo = new THREE.SphereGeometry(0.022, 8, 6);
  const miniBulbGeo = new THREE.SphereGeometry(0.012, 6, 5);
  geometries.push(ballGeo, miniBulbGeo);
  for (let i = 0; i < 22; i++) {
    const t = i / 21;
    const y = 0.27 + t * 0.72;
    const r = THREE.MathUtils.lerp(0.235, 0.062, t);
    const a = i * 2.39996;
    const ball = new THREE.Mesh(ballGeo, i % 2 === 0 ? redGlassMat : brightGoldMat);
    ball.position.set(Math.sin(a) * r, y, Math.cos(a) * r);
    g.add(ball);
  }
  for (let i = 0; i < 14; i++) {
    const t = i / 13;
    const y = 0.32 + t * 0.66;
    const r = THREE.MathUtils.lerp(0.24, 0.065, t);
    const a = i * 2.39996 + 1.15;
    const bulb = new THREE.Mesh(miniBulbGeo, bulbMat);
    bulb.position.set(Math.sin(a) * r, y, Math.cos(a) * r);
    g.add(bulb);
  }

  // Faceted miniature 8-ray golden topper star at y = 1.09 (tip = 1.14, cleanly 10cm below corner bear crest!)
  const miniStarGeo = new THREE.OctahedronGeometry(0.036, 0);
  miniStarGeo.scale(0.95, 1.38, 0.42);
  const miniStarCrossGeo = new THREE.OctahedronGeometry(0.029, 0);
  miniStarCrossGeo.scale(1.30, 0.62, 0.40);
  geometries.push(miniStarGeo, miniStarCrossGeo);
  const miniStarA = new THREE.Mesh(miniStarGeo, brightGoldMat);
  miniStarA.position.y = 1.09;
  g.add(miniStarA);
  const miniStarB = new THREE.Mesh(miniStarCrossGeo, brightGoldMat);
  miniStarB.position.y = 1.09;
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
  readonly archStagePosition: THREE.Vector3;
  readonly triangleCount: number;
  dispose(): void;
}

/**
 * Constructs the real-photo-faithful concentric hexagonal open Baroque pavilion:
 * - Zero protruding portico box! The arch-bear stage sits directly beneath the front grand plaque.
 * - 6 ornate baroque grand plaques (0°, ±60°, ±120°, 180°) with 1024px gold-leaf relief + 3D scrollwork.
 * - 6 vertical baroque corner medallions (±30°, ±90°, ±150°) featuring sculpted 3D Santa-hat teddy bear heads
 *   seamlessly bridging adjacent grand plaques directly above the 6 gold columns & 6 feathery mini trees.
 * - Open hollow interior anchored by an elegant fluted central structural pillar wrapped with warm fairy lights
 *   and surrounded by a cozy Christmas gift vault (checkered/velvet/gold wrapped presents & glowing lanterns).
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
  const pillarFabricMaps = createPillarFabricMaps();
  const carpetMaps = createPavilionCarpetMaps();
  const giftVariants: readonly VintageGiftVariant[] = [
    'harlequin',
    'crimson',
    'kraftGold',
    'pineTartan',
    'creamSnowflake',
    'navyStar',
    'vintageBotanical',
  ];
  const giftWrapMaps = Object.fromEntries(
    giftVariants.map((variant) => [variant, createVintageGiftWrapMaps(variant)]),
  ) as Record<VintageGiftVariant, ReturnType<typeof createVintageGiftWrapMaps>>;
  const ribbonNormal = createWovenRibbonNormalMap();
  const candyTex = createCandyCaneTexture();
  const skirtTex = createCheckeredSkirtTexture();
  disposables.push(
    velvetNormal,
    pillarFabricMaps,
    carpetMaps,
    ...Object.values(giftWrapMaps),
    ribbonNormal,
    candyTex,
    skirtTex,
  );

  // Commercial PBR materials (all unified under holiday snow & sway shaders)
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
  // Tactile woven herringbone-velvet upholstery fabric dedicated to the central structural pillar
  const pillarFabricMat = new THREE.MeshPhysicalMaterial({
    map: pillarFabricMaps.colorMap,
    normalMap: pillarFabricMaps.normalMap,
    normalScale: new THREE.Vector2(1.65, 1.65),
    roughnessMap: pillarFabricMaps.roughnessMap,
    roughness: 1.0,
    metalness: 0.02,
    sheen: 1.0,
    sheenRoughness: 0.54,
    sheenColor: new THREE.Color('#cf5667'),
    envMapIntensity: 0.78,
  });
  // Plush tufted European woven wool carpet dedicated to the circular pavilion floor & welcome apron
  const pavilionCarpetMat = new THREE.MeshPhysicalMaterial({
    map: carpetMaps.colorMap,
    normalMap: carpetMaps.normalMap,
    normalScale: new THREE.Vector2(1.55, 1.55),
    roughnessMap: carpetMaps.roughnessMap,
    roughness: 1.0,
    metalness: 0.02,
    sheen: 0.94,
    sheenRoughness: 0.62,
    sheenColor: new THREE.Color('#c24a5b'),
    envMapIntensity: 0.68,
  });
  // 7 distressed vintage holiday gift-wrap paper materials (aged patina, creases, paper grain & worn edges)
  const giftMats: Record<VintageGiftVariant, THREE.MeshStandardMaterial> = {
    harlequin: new THREE.MeshStandardMaterial({
      map: giftWrapMaps.harlequin.colorMap,
      normalMap: giftWrapMaps.harlequin.normalMap,
      normalScale: new THREE.Vector2(1.15, 1.15),
      roughnessMap: giftWrapMaps.harlequin.roughnessMap,
      roughness: 1.0,
      metalness: 0.03,
      envMapIntensity: 0.70,
    }),
    crimson: new THREE.MeshStandardMaterial({
      map: giftWrapMaps.crimson.colorMap,
      normalMap: giftWrapMaps.crimson.normalMap,
      normalScale: new THREE.Vector2(1.15, 1.15),
      roughnessMap: giftWrapMaps.crimson.roughnessMap,
      roughness: 1.0,
      metalness: 0.06,
      envMapIntensity: 0.75,
    }),
    kraftGold: new THREE.MeshStandardMaterial({
      map: giftWrapMaps.kraftGold.colorMap,
      normalMap: giftWrapMaps.kraftGold.normalMap,
      normalScale: new THREE.Vector2(1.20, 1.20),
      roughnessMap: giftWrapMaps.kraftGold.roughnessMap,
      roughness: 1.0,
      metalness: 0.14,
      envMapIntensity: 0.82,
    }),
    pineTartan: new THREE.MeshStandardMaterial({
      map: giftWrapMaps.pineTartan.colorMap,
      normalMap: giftWrapMaps.pineTartan.normalMap,
      normalScale: new THREE.Vector2(1.18, 1.18),
      roughnessMap: giftWrapMaps.pineTartan.roughnessMap,
      roughness: 1.0,
      metalness: 0.03,
      envMapIntensity: 0.72,
    }),
    creamSnowflake: new THREE.MeshStandardMaterial({
      map: giftWrapMaps.creamSnowflake.colorMap,
      normalMap: giftWrapMaps.creamSnowflake.normalMap,
      normalScale: new THREE.Vector2(1.15, 1.15),
      roughnessMap: giftWrapMaps.creamSnowflake.roughnessMap,
      roughness: 1.0,
      metalness: 0.03,
      envMapIntensity: 0.70,
    }),
    navyStar: new THREE.MeshStandardMaterial({
      map: giftWrapMaps.navyStar.colorMap,
      normalMap: giftWrapMaps.navyStar.normalMap,
      normalScale: new THREE.Vector2(1.18, 1.18),
      roughnessMap: giftWrapMaps.navyStar.roughnessMap,
      roughness: 1.0,
      metalness: 0.09,
      envMapIntensity: 0.78,
    }),
    vintageBotanical: new THREE.MeshStandardMaterial({
      map: giftWrapMaps.vintageBotanical.colorMap,
      normalMap: giftWrapMaps.vintageBotanical.normalMap,
      normalScale: new THREE.Vector2(1.18, 1.18),
      roughnessMap: giftWrapMaps.vintageBotanical.roughnessMap,
      roughness: 1.0,
      metalness: 0.04,
      envMapIntensity: 0.72,
    }),
  };
  const giftLidSeamMat = new THREE.MeshStandardMaterial({
    color: '#241410',
    roughness: 0.94,
    metalness: 0.02,
  });
  const vintageGoldRibbonMat = new THREE.MeshPhysicalMaterial({
    color: '#c9a35b',
    normalMap: ribbonNormal,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughness: 0.44,
    metalness: 0.42,
    sheen: 0.78,
    sheenRoughness: 0.48,
    sheenColor: new THREE.Color('#f0d89d'),
    envMapIntensity: 1.05,
  });
  const vintageRedRibbonMat = new THREE.MeshPhysicalMaterial({
    color: '#7c1721',
    normalMap: ribbonNormal,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughness: 0.56,
    metalness: 0.08,
    sheen: 0.88,
    sheenRoughness: 0.52,
    sheenColor: new THREE.Color('#c84452'),
    envMapIntensity: 0.82,
  });
  const vintageGreenRibbonMat = new THREE.MeshPhysicalMaterial({
    color: '#1e4a33',
    normalMap: ribbonNormal,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughness: 0.56,
    metalness: 0.08,
    sheen: 0.85,
    sheenRoughness: 0.52,
    sheenColor: new THREE.Color('#4a8a66'),
    envMapIntensity: 0.80,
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
  const bearFurMat = new THREE.MeshPhysicalMaterial({
    color: '#9e6238',
    roughness: 0.86,
    metalness: 0.02,
    sheen: 0.75,
    sheenRoughness: 0.62,
    sheenColor: new THREE.Color('#e6b98a'),
  });
  const bearMuzzleMat = new THREE.MeshStandardMaterial({
    color: '#e6c5a3',
    roughness: 0.82,
    metalness: 0.02,
  });
  const bearDarkMat = new THREE.MeshStandardMaterial({
    color: '#1b110d',
    roughness: 0.22,
    metalness: 0.12,
  });
  const bearWhiteMat = new THREE.MeshStandardMaterial({
    color: '#f4efe8',
    roughness: 0.78,
    metalness: 0.02,
  });
  const pavilionBulbMat = new THREE.MeshStandardMaterial({
    color: '#efe2c6',
    emissive: new THREE.Color('#ffbd4c'),
    emissiveIntensity: 0,
    roughness: 0.18,
    metalness: 0.1,
  });

  const allGiftMats = Object.values(giftMats);
  materials.push(
    brushedGoldMat,
    brightGoldMat,
    burgundyVelvetMat,
    pillarFabricMat,
    pavilionCarpetMat,
    ...allGiftMats,
    giftLidSeamMat,
    vintageGoldRibbonMat,
    vintageRedRibbonMat,
    vintageGreenRibbonMat,
    curtainMat,
    candyMat,
    skirtMat,
    miniSpruceCoreMat,
    redGlassMat,
    bearFurMat,
    bearMuzzleMat,
    bearDarkMat,
    bearWhiteMat,
    pavilionBulbMat,
  );

  const giftMatSet = new Set<THREE.Material>(allGiftMats);
  for (const [idx, m] of [
    brushedGoldMat,
    brightGoldMat,
    burgundyVelvetMat,
    pillarFabricMat,
    pavilionCarpetMat,
    ...allGiftMats,
    giftLidSeamMat,
    vintageGoldRibbonMat,
    vintageRedRibbonMat,
    vintageGreenRibbonMat,
    curtainMat,
    candyMat,
    skirtMat,
    miniSpruceCoreMat,
    redGlassMat,
    bearFurMat,
    bearMuzzleMat,
    bearDarkMat,
    bearWhiteMat,
  ].entries()) {
    const isShelteredInterior =
      m === curtainMat ||
      m === pillarFabricMat ||
      m === pavilionCarpetMat ||
      giftMatSet.has(m) ||
      m === giftLidSeamMat ||
      m === vintageGoldRibbonMat ||
      m === vintageRedRibbonMat ||
      m === vintageGreenRibbonMat ||
      m === bearFurMat ||
      m === bearMuzzleMat ||
      m === bearDarkMat;
    patchGlbMaterialWithHolidayEffects(m, uniforms, {
      enableSnow: true,
      enableTextureLights: false,
      snowStrength: m === pavilionCarpetMat ? 0.24 : isShelteredInterior ? 0.16 : 0.82,
      cacheKey: `proc-pavilion-mat-${idx}-v5`,
      materialRole: 'ornament',
    });
  }
  patchGlbMaterialWithHolidayEffects(pavilionBulbMat, uniforms, {
    enableSnow: false,
    enableTextureLights: false,
    snowStrength: 0,
    cacheKey: 'proc-pavilion-bulbs-v3',
    materialRole: 'ornament',
  });

  const hasFeatheryNeedles = Boolean(sharedNeedleMaterial && sharedSprigGeometry);
  const staticRoot = new THREE.Group();
  const pavCenter = new THREE.Group();
  pavCenter.position.set(axisX, 0, axisZ);
  staticRoot.add(pavCenter);

  // Shared helper for normalized planar UVs on baroque relief plates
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

  let sharedReliefMat: THREE.MeshPhysicalMaterial | null = null;
  if (mode !== 'b1') {
    const scrollMaps = createBaroqueScrollMaps();
    disposables.push(scrollMaps);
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
      cacheKey: 'proc-baroque-relief-b2-v3',
      materialRole: 'ornament',
    });
    materials.push(sharedReliefMat);
  }

  // =========================================================================
  // 1. CONCENTRIC FLOOR, OVERHEAD COFFERED CEILING & CENTRAL STRUCTURAL PILLAR
  // =========================================================================
  const pavFloorGeo = new THREE.CylinderGeometry(1.56, 1.62, 0.044, 48);
  const pavFloorRimGeo = new THREE.TorusGeometry(1.60, 0.018, 8, 52);
  // Keep ceiling cylinder & outer gold trim ring strictly inside the 6 flat grand plaques' back plane (R <= 1.432 < 1.444)
  const canopyCeilingGeo = new THREE.CylinderGeometry(1.42, 1.43, 0.14, 48);
  const canopyGoldRingOuterGeo = new THREE.TorusGeometry(1.41, 0.022, 10, 52);
  const canopyGoldRingInnerGeo = new THREE.TorusGeometry(0.95, 0.020, 8, 36);
  geometries.push(
    pavFloorGeo,
    pavFloorRimGeo,
    canopyCeilingGeo,
    canopyGoldRingOuterGeo,
    canopyGoldRingInnerGeo,
  );

  const pavFloor = new THREE.Mesh(pavFloorGeo, pavilionCarpetMat);
  pavFloor.position.y = 0.022;
  pavCenter.add(pavFloor);

  const pavFloorRim = new THREE.Mesh(pavFloorRimGeo, brushedGoldMat);
  pavFloorRim.rotation.x = Math.PI / 2;
  pavFloorRim.position.y = 0.04;
  pavCenter.add(pavFloorRim);

  const canopyCeiling = new THREE.Mesh(canopyCeilingGeo, burgundyVelvetMat);
  canopyCeiling.position.y = 1.44;
  pavCenter.add(canopyCeiling);

  const canopyOuterRing = new THREE.Mesh(canopyGoldRingOuterGeo, brushedGoldMat);
  canopyOuterRing.rotation.x = Math.PI / 2;
  canopyOuterRing.position.y = 1.365;
  pavCenter.add(canopyOuterRing);

  const canopyInnerRing = new THREE.Mesh(canopyGoldRingInnerGeo, brightGoldMat);
  canopyInnerRing.rotation.x = Math.PI / 2;
  canopyInnerRing.position.y = 1.368;
  pavCenter.add(canopyInnerRing);

  // Elegant central upholstered fabric structural column anchoring the 8m tree (leaves 74% hollow sightlines!)
  // Subtle 8-panel pillowed upholstery profile tucked cleanly between the 8 vertical brass ribs
  const centerShaftGeo = new THREE.CylinderGeometry(0.32, 0.36, 1.34, 48, 12, true);
  const csPos = centerShaftGeo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < csPos.count; i++) {
    const x = csPos.getX(i);
    const y = csPos.getY(i);
    const z = csPos.getZ(i);
    const ang = Math.atan2(x, z);
    // Gentle soft-tufted fabric swell between the 8 gold ribs + subtle gathering near the 3 gold hoops
    const panelSwell = Math.abs(Math.sin(ang * 4)) * 0.011;
    const bandPinch =
      Math.exp(-Math.pow((y - (0.34 - 0.70)) * 16, 2)) +
      Math.exp(-Math.pow((y - (0.72 - 0.70)) * 16, 2)) +
      Math.exp(-Math.pow((y - (1.10 - 0.70)) * 16, 2));
    const scaleR = 1.0 + panelSwell - bandPinch * 0.014;
    csPos.setX(i, x * scaleR);
    csPos.setZ(i, z * scaleR);
  }
  centerShaftGeo.computeVertexNormals();
  const centerBaseGeo = new THREE.CylinderGeometry(0.42, 0.48, 0.12, 24);
  const centerCapGeo = new THREE.CylinderGeometry(0.46, 0.34, 0.14, 24);
  const centerBandGeo = new THREE.TorusGeometry(0.348, 0.018, 8, 32);
  const centerRibGeo = new THREE.CylinderGeometry(0.014, 0.014, 1.24, 6);
  const bulbGeo = new THREE.SphereGeometry(0.022, 8, 6);
  const berryGeo = new THREE.SphereGeometry(0.025, 8, 6);
  geometries.push(centerShaftGeo, centerBaseGeo, centerCapGeo, centerBandGeo, centerRibGeo, bulbGeo, berryGeo);

  const centerShaft = new THREE.Mesh(centerShaftGeo, pillarFabricMat);
  centerShaft.position.y = 0.70;
  pavCenter.add(centerShaft);

  const centerBase = new THREE.Mesh(centerBaseGeo, brushedGoldMat);
  centerBase.position.y = 0.09;
  pavCenter.add(centerBase);

  const centerCap = new THREE.Mesh(centerCapGeo, brightGoldMat);
  centerCap.position.y = 1.33;
  pavCenter.add(centerCap);

  for (const by of [0.34, 0.72, 1.10]) {
    const band = new THREE.Mesh(centerBandGeo, brightGoldMat);
    band.rotation.x = Math.PI / 2;
    band.position.y = by;
    pavCenter.add(band);
  }
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const rib = new THREE.Mesh(centerRibGeo, brushedGoldMat);
    rib.position.set(Math.sin(a) * 0.34, 0.70, Math.cos(a) * 0.34);
    pavCenter.add(rib);
  }
  // Spiral fairy bulbs glowing gently around the upholstered central column (hugging taper cleanly)
  for (let i = 0; i < 24; i++) {
    const t = i / 23;
    const a = t * Math.PI * 4.5;
    const y = 0.24 + t * 0.98;
    const colR = THREE.MathUtils.lerp(0.382, 0.348, t);
    const cb = new THREE.Mesh(bulbGeo, pavilionBulbMat);
    cb.position.set(Math.sin(a) * colR, y, Math.cos(a) * colR);
    pavCenter.add(cb);
  }

  // =========================================================================
  // 2. RECESSED FRONT ARCH STAGE (DIRECTLY BENEATH THE FRONT GRAND PLAQUE — NO PROTRUDING BOX!)
  // =========================================================================
  const localStageZ = 1.14; // world z = -0.45 + 1.14 = +0.69 (directly inside front plaque at z = +1.05!)
  const archStagePosition = new THREE.Vector3(axisX, 0.204, axisZ + localStageZ);

  // Subtle curved front carpet apron stepping slightly forward under the front arch (faithful to real photo)
  const frontStepGeo = new THREE.CylinderGeometry(0.84, 0.88, 0.048, 32, 1, false, -Math.PI * 0.5, Math.PI);
  const frontStepTrimGeo = new THREE.CylinderGeometry(0.86, 0.90, 0.022, 32, 1, false, -Math.PI * 0.5, Math.PI);
  const stageBaseGeo = new THREE.CylinderGeometry(0.45, 0.49, 0.075, 36);
  const stageMidGeo = new THREE.CylinderGeometry(0.36, 0.40, 0.075, 36);
  const stageTopRimGeo = new THREE.TorusGeometry(0.37, 0.016, 10, 36);
  geometries.push(frontStepGeo, frontStepTrimGeo, stageBaseGeo, stageMidGeo, stageTopRimGeo);

  const frontStepTrim = new THREE.Mesh(frontStepTrimGeo, brushedGoldMat);
  frontStepTrim.position.set(0, 0.012, 1.02);
  pavCenter.add(frontStepTrim);

  const frontStep = new THREE.Mesh(frontStepGeo, pavilionCarpetMat);
  frontStep.position.set(0, 0.032, 1.02);
  pavCenter.add(frontStep);

  const stageBase = new THREE.Mesh(stageBaseGeo, brushedGoldMat);
  stageBase.position.set(0, 0.095, localStageZ);
  pavCenter.add(stageBase);

  const stageMid = new THREE.Mesh(stageMidGeo, brightGoldMat);
  stageMid.position.set(0, 0.162, localStageZ);
  pavCenter.add(stageMid);

  const stageRim = new THREE.Mesh(stageTopRimGeo, brightGoldMat);
  stageRim.rotation.x = Math.PI / 2;
  stageRim.position.set(0, 0.195, localStageZ);
  pavCenter.add(stageRim);

  // Tied-back burgundy velvet side curtains flanking the front archway (open hollow center behind bear!)
  const sideCurtainGeo = new THREE.CylinderGeometry(0.11, 0.16, 1.24, 14, 6, true, -Math.PI * 0.55, Math.PI * 1.1);
  const scPos = sideCurtainGeo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < scPos.count; i++) {
    const x = scPos.getX(i);
    const y = scPos.getY(i);
    const z = scPos.getZ(i);
    const tY = (y + 0.62) / 1.24;
    const pinch = 1.0 - 0.34 * Math.exp(-Math.pow((tY - 0.42) * 3.8, 2));
    const pleat = 1.0 + Math.sin(Math.atan2(x, z) * 10) * 0.14;
    scPos.setX(i, x * pinch * pleat);
    scPos.setZ(i, z * pinch * pleat);
  }
  sideCurtainGeo.computeVertexNormals();
  const tieBandGeo = new THREE.TorusGeometry(0.105, 0.015, 8, 18);
  geometries.push(sideCurtainGeo, tieBandGeo);

  for (const sx of [-0.66, 0.66]) {
    const drape = new THREE.Mesh(sideCurtainGeo, curtainMat);
    drape.position.set(sx, 0.72, 1.32);
    drape.rotation.y = sx < 0 ? 0.58 : -0.58;
    pavCenter.add(drape);

    const tie = new THREE.Mesh(tieBandGeo, brightGoldMat);
    tie.rotation.x = Math.PI / 2;
    tie.position.set(sx, 0.56, 1.32);
    pavCenter.add(tie);
  }

  // Scalloped upper valance swag + evergreen garland arch + hanging golden bells (directly under front plaque!)
  const archZ = 1.44;
  const valanceGeo = new THREE.TorusGeometry(0.60, 0.065, 10, 28, Math.PI);
  const garlandArchGeo = new THREE.TorusGeometry(0.57, hasFeatheryNeedles ? 0.040 : 0.066, 10, 32, Math.PI);
  geometries.push(valanceGeo, garlandArchGeo);

  const valance = new THREE.Mesh(valanceGeo, curtainMat);
  valance.position.set(0, 0.72, archZ - 0.04);
  pavCenter.add(valance);

  const garlandArch = new THREE.Mesh(garlandArchGeo, miniSpruceCoreMat);
  garlandArch.position.set(0, 0.69, archZ);
  pavCenter.add(garlandArch);

  for (let i = 0; i <= 16; i++) {
    const a = (i / 16) * Math.PI;
    const x = Math.cos(a) * 0.575;
    const y = 0.69 + Math.sin(a) * 0.575;
    const isBerry = i % 3 === 0;
    const orb = new THREE.Mesh(isBerry ? berryGeo : bulbGeo, isBerry ? redGlassMat : pavilionBulbMat);
    orb.position.set(x, y, archZ + 0.065);
    pavCenter.add(orb);
  }

  // Twin golden hanging bells framing the archway entrance (signature detail from real photo!)
  for (const bx of [-0.46, 0.46]) {
    const bell = buildHangingGoldBell(brightGoldMat, geometries);
    bell.position.set(bx, 0.88, archZ - 0.02);
    pavCenter.add(bell);
  }

  // 2D floor collision registry inside pavCenter local XZ plane — guarantees ZERO clipping between
  // central pillar, arch stage, curtains, candy canes, columns, gift boxes & lanterns!
  const floorDiscs: Array<{ readonly x: number; readonly z: number; readonly r: number }> = [
    { x: 0, z: 0, r: 0.50 }, // central pillar plinth
    { x: 0, z: localStageZ, r: 0.51 }, // golden arch-bear circular turntable
    { x: -0.66, z: 1.32, r: 0.19 }, // left tied curtain
    { x: 0.66, z: 1.32, r: 0.19 }, // right tied curtain
  ];
  const canPlaceFloorDisc = (x: number, z: number, r: number, margin = 0.025): boolean => {
    for (const d of floorDiscs) {
      const minD = r + d.r + margin;
      if ((x - d.x) * (x - d.x) + (z - d.z) * (z - d.z) < minD * minD) return false;
    }
    return true;
  };

  // Stacked pair of vintage gift boxes cleanly outside the golden stage (dist = 0.70 > 0.51 + 0.14) & candy canes!
  const archBoxBig = buildWrappedGiftBox(
    0.20,
    0.20,
    0.20,
    giftMats.harlequin,
    vintageGoldRibbonMat,
    giftLidSeamMat,
    geometries,
    false,
    'cross',
  );
  archBoxBig.position.set(-0.62, 0.044, 0.80);
  archBoxBig.rotation.y = 0.24;
  pavCenter.add(archBoxBig);
  floorDiscs.push({ x: -0.62, z: 0.80, r: 0.15 });

  const archBoxSmall = buildWrappedGiftBox(
    0.14,
    0.13,
    0.14,
    giftMats.pineTartan,
    vintageRedRibbonMat,
    giftLidSeamMat,
    geometries,
    true,
    'cross',
  );
  archBoxSmall.position.set(-0.62, 0.244, 0.80);
  archBoxSmall.rotation.y = -0.18;
  pavCenter.add(archBoxSmall);

  // Twin pairs of tall red-and-white spiral candy-cane railings tucked neatly under the front arch
  const caneSpecs: ReadonlyArray<readonly [number, number, number, number]> = [
    [-0.58, 1.56, 0.78, 1],
    [-0.45, 1.44, 0.66, 1],
    [0.58, 1.56, 0.78, -1],
    [0.45, 1.44, 0.66, -1],
  ];
  for (const [cx, cz, ch, dir] of caneSpecs) {
    const cane = buildCandyCaneMesh(candyMat, brushedGoldMat, geometries, ch, dir);
    cane.position.set(cx, 0.04, cz);
    pavCenter.add(cane);
    floorDiscs.push({ x: cx, z: cz, r: 0.09 });
  }

  // Reserve all 6 outer column bases in the floor collision registry
  for (const cDeg of [-150, -90, -30, 30, 90, 150]) {
    const rad = THREE.MathUtils.degToRad(cDeg);
    floorDiscs.push({ x: Math.sin(rad) * 1.54, z: Math.cos(rad) * 1.54, r: 0.14 });
  }

  // =========================================================================
  // 3. HOLLOW COLONNADE CHRISTMAS GIFT VAULT (7 VINTAGE WRAPS × 3 RIBBONS — ZERO ADJACENT REPEATS!)
  // =========================================================================
  type RibbonKind = 'gold' | 'red' | 'green';
  const ribbonMatMap: Record<RibbonKind, THREE.Material> = {
    gold: vintageGoldRibbonMat,
    red: vintageRedRibbonMat,
    green: vintageGreenRibbonMat,
  };
  const giftPlacements: ReadonlyArray<{
    readonly deg: number;
    readonly r: number;
    readonly w: number;
    readonly h: number;
    readonly d: number;
    readonly style: VintageGiftVariant;
    readonly ribbon: RibbonKind;
    readonly ribbonStyle: 'cross' | 'double';
    readonly rotY: number;
    readonly stackTop?: {
      readonly style: VintageGiftVariant;
      readonly ribbon: RibbonKind;
      readonly ribbonStyle: 'cross' | 'double';
    };
  }> = [
    {
      deg: -158,
      r: 0.82,
      w: 0.30,
      h: 0.28,
      d: 0.28,
      style: 'pineTartan',
      ribbon: 'gold',
      ribbonStyle: 'double',
      rotY: 0.35,
      stackTop: { style: 'creamSnowflake', ribbon: 'red', ribbonStyle: 'cross' },
    },
    {
      deg: -128,
      r: 1.04,
      w: 0.26,
      h: 0.22,
      d: 0.26,
      style: 'navyStar',
      ribbon: 'gold',
      ribbonStyle: 'cross',
      rotY: 0.8,
    },
    {
      deg: -102,
      r: 0.82,
      w: 0.28,
      h: 0.34,
      d: 0.26,
      style: 'kraftGold',
      ribbon: 'red',
      ribbonStyle: 'double',
      rotY: 0.2,
      stackTop: { style: 'harlequin', ribbon: 'gold', ribbonStyle: 'cross' },
    },
    {
      deg: -74,
      r: 1.06,
      w: 0.24,
      h: 0.20,
      d: 0.24,
      style: 'vintageBotanical',
      ribbon: 'green',
      ribbonStyle: 'cross',
      rotY: 0.6,
    },
    {
      deg: 58,
      r: 0.88,
      w: 0.24,
      h: 0.22,
      d: 0.22,
      style: 'creamSnowflake',
      ribbon: 'red',
      ribbonStyle: 'cross',
      rotY: -0.35,
    },
    {
      deg: 82,
      r: 1.06,
      w: 0.28,
      h: 0.30,
      d: 0.26,
      style: 'crimson',
      ribbon: 'gold',
      ribbonStyle: 'double',
      rotY: 0.45,
      stackTop: { style: 'pineTartan', ribbon: 'gold', ribbonStyle: 'cross' },
    },
    {
      deg: 112,
      r: 0.82,
      w: 0.28,
      h: 0.26,
      d: 0.28,
      style: 'navyStar',
      ribbon: 'gold',
      ribbonStyle: 'cross',
      rotY: -0.25,
    },
    {
      deg: 142,
      r: 1.02,
      w: 0.30,
      h: 0.32,
      d: 0.28,
      style: 'harlequin',
      ribbon: 'green',
      ribbonStyle: 'double',
      rotY: 0.55,
      stackTop: { style: 'vintageBotanical', ribbon: 'gold', ribbonStyle: 'cross' },
    },
    {
      deg: 170,
      r: 0.82,
      w: 0.26,
      h: 0.24,
      d: 0.24,
      style: 'kraftGold',
      ribbon: 'green',
      ribbonStyle: 'cross',
      rotY: 0.1,
    },
    {
      deg: 192,
      r: 1.12,
      w: 0.24,
      h: 0.20,
      d: 0.24,
      style: 'creamSnowflake',
      ribbon: 'gold',
      ribbonStyle: 'cross',
      rotY: 0.9,
    },
    {
      deg: -144,
      r: 1.18,
      w: 0.22,
      h: 0.18,
      d: 0.22,
      style: 'crimson',
      ribbon: 'gold',
      ribbonStyle: 'cross',
      rotY: -0.4,
    },
  ];

  for (const gp of giftPlacements) {
    const rad = THREE.MathUtils.degToRad(gp.deg);
    const gx = Math.sin(rad) * gp.r;
    const gz = Math.cos(rad) * gp.r;
    const footR = Math.hypot(gp.w, gp.d) * 0.52;
    if (!canPlaceFloorDisc(gx, gz, footR)) continue;
    floorDiscs.push({ x: gx, z: gz, r: footR });

    const box = buildWrappedGiftBox(
      gp.w,
      gp.h,
      gp.d,
      giftMats[gp.style],
      ribbonMatMap[gp.ribbon],
      giftLidSeamMat,
      geometries,
      !gp.stackTop,
      gp.ribbonStyle,
    );
    box.position.set(gx, 0.044, gz);
    box.rotation.y = gp.rotY;
    pavCenter.add(box);

    if (gp.stackTop) {
      const topBox = buildWrappedGiftBox(
        gp.w * 0.62,
        gp.h * 0.58,
        gp.d * 0.62,
        giftMats[gp.stackTop.style],
        ribbonMatMap[gp.stackTop.ribbon],
        giftLidSeamMat,
        geometries,
        true,
        gp.stackTop.ribbonStyle,
      );
      topBox.position.set(gx, 0.044 + gp.h, gz);
      topBox.rotation.y = gp.rotY + 0.55;
      pavCenter.add(topBox);
    }
  }

  // 4 warm glowing classical holiday lanterns nested cleanly inside the hollow colonnade gift ring
  for (const lDeg of [-114, -56, 68, 126]) {
    const lRad = THREE.MathUtils.degToRad(lDeg);
    const lx = Math.sin(lRad) * 1.24;
    const lz = Math.cos(lRad) * 1.24;
    if (!canPlaceFloorDisc(lx, lz, 0.11)) continue;
    floorDiscs.push({ x: lx, z: lz, r: 0.11 });
    const lantern = buildHolidayLantern(brushedGoldMat, pavilionBulbMat, geometries);
    lantern.position.set(lx, 0.044, lz);
    pavCenter.add(lantern);
  }

  // =========================================================================
  // 4. 6 CONCENTRIC GRAND BAROQUE PLAQUES (0°, ±60°, ±120°, 180°) — CLEAN CLEARANCE AT EVERY CORNER!
  // =========================================================================
  const plaqueRadius = 1.50;
  // Widths sized strictly so grand plaques end at ±25.5° (front) & ±22.5° (sides), leaving a pure
  // collision-free corner alcove for every ±30°/±90°/±150° bear-head medallion seated forward at R = 1.75!
  const frontPlaqueW = 1.32;
  const frontPlaqueH = 0.46;
  const sidePlaqueW = 1.14;
  const sidePlaqueH = 0.39;

  const frontOuterGeo = new THREE.ExtrudeGeometry(buildBaroquePlaqueShape(frontPlaqueW + 0.09, frontPlaqueH + 0.08), {
    depth: 0.068,
    bevelEnabled: true,
    bevelThickness: 0.022,
    bevelSize: 0.020,
    bevelSegments: 3,
    curveSegments: 22,
  });
  frontOuterGeo.translate(0, 0, -0.034);
  const frontInnerGeo = createNormalizedReliefGeo(buildBaroquePlaqueShape(frontPlaqueW - 0.02, frontPlaqueH - 0.02), 22);

  const sideOuterGeo = new THREE.ExtrudeGeometry(buildBaroquePlaqueShape(sidePlaqueW + 0.08, sidePlaqueH + 0.06), {
    depth: 0.056,
    bevelEnabled: true,
    bevelThickness: 0.018,
    bevelSize: 0.016,
    bevelSegments: 3,
    curveSegments: 18,
  });
  sideOuterGeo.translate(0, 0, -0.028);
  const sideInnerGeo = createNormalizedReliefGeo(buildBaroquePlaqueShape(sidePlaqueW - 0.02, sidePlaqueH - 0.02), 18);
  geometries.push(frontOuterGeo, sideOuterGeo);

  const plaqueAnglesDeg = [0, 60, 120, 180, -120, -60];
  for (const pDeg of plaqueAnglesDeg) {
    const isFront = pDeg === 0;
    const rad = THREE.MathUtils.degToRad(pDeg);
    const pg = new THREE.Group();
    pg.position.set(Math.sin(rad) * plaqueRadius, isFront ? 1.48 : 1.41, Math.cos(rad) * plaqueRadius);
    pg.rotation.y = rad;
    pavCenter.add(pg);

    pg.add(new THREE.Mesh(isFront ? frontOuterGeo : sideOuterGeo, brushedGoldMat));

    const plate = new THREE.Mesh(isFront ? frontInnerGeo : sideInnerGeo, sharedReliefMat ?? burgundyVelvetMat);
    // Clear beveled gold frame face cleanly (front face = 0.034+0.022 = 0.056, side = 0.028+0.018 = 0.046) so zero Z-fighting!
    plate.position.set(0, 0, isFront ? 0.061 : 0.051);
    pg.add(plate);

    if (mode === 'hybrid' || mode === 'b1') {
      const scroll3D = build3DBaroqueScrollworkGroup(
        brushedGoldMat,
        brightGoldMat,
        geometries,
        isFront ? 1.15 : 0.96,
      );
      if (isFront) {
        scroll3D.scale.set(0.80, 0.84, 0.88);
        scroll3D.position.set(0, 0.008, 0.066);
      } else {
        scroll3D.scale.set(0.68, 0.70, 0.78);
        scroll3D.position.set(0, 0.006, 0.056);
      }
      pg.add(scroll3D);
    }

    // Warm marquee bulbs tucked cleanly along the lower cornice of every grand plaque
    const halfBulbs = isFront ? 4 : 3;
    const spacing = isFront ? 0.145 : 0.165;
    for (let bi = -halfBulbs; bi <= halfBulbs; bi++) {
      const b = new THREE.Mesh(bulbGeo, pavilionBulbMat);
      b.position.set(
        bi * spacing,
        (isFront ? -0.19 : -0.165) + Math.cos((bi / halfBulbs) * Math.PI * 0.5) * (isFront ? 0.055 : 0.042),
        isFront ? 0.068 : 0.058,
      );
      pg.add(b);
    }
  }

  // Short upper velvet frieze band tucked strictly behind the grand plaques (R <= 1.43 < 1.444, y = 1.255..1.385)
  const upperValanceBandGeo = new THREE.CylinderGeometry(1.43, 1.42, 0.13, 40, 1, true, Math.PI * 0.18, Math.PI * 1.64);
  geometries.push(upperValanceBandGeo);
  const upperValanceBand = new THREE.Mesh(upperValanceBandGeo, curtainMat);
  upperValanceBand.position.y = 1.32;
  pavCenter.add(upperValanceBand);

  // =========================================================================
  // 5. 6 CORNER COLUMNS + 6 BEAR-HEAD BAROQUE CORNER MEDALLIONS + 6 FEATHERY MINI TREES (±30°, ±90°, ±150°)
  // =========================================================================
  const colShaftGeo = new THREE.CylinderGeometry(0.068, 0.078, 1.24, 18);
  const colCapGeo = new THREE.CylinderGeometry(0.118, 0.074, 0.12, 18);
  const colBaseGeo = new THREE.CylinderGeometry(0.098, 0.118, 0.12, 18);
  const cornerFrameGeo = new THREE.ExtrudeGeometry(buildCornerCrestShape(0.35, 0.45), {
    depth: 0.044,
    bevelEnabled: true,
    bevelThickness: 0.015,
    bevelSize: 0.014,
    bevelSegments: 3,
    curveSegments: 16,
  });
  cornerFrameGeo.translate(0, 0, -0.022);
  const cornerInlayGeo = new THREE.ShapeGeometry(buildCornerCrestShape(0.28, 0.37), 16);
  geometries.push(colShaftGeo, colCapGeo, colBaseGeo, cornerFrameGeo, cornerInlayGeo);

  const bearHeadMats: BearHeadMaterials = {
    fur: bearFurMat,
    muzzle: bearMuzzleMat,
    dark: bearDarkMat,
    white: bearWhiteMat,
    hatRed: redGlassMat,
    gold: brushedGoldMat,
    brightGold: brightGoldMat,
    velvet: burgundyVelvetMat,
  };

  const cornerAnglesDeg = [-150, -90, -30, 30, 90, 150];
  const pillarRadius = 1.54;
  // Seated proudly forward of all grand plaques (R = 1.75 > 1.66) & elevated (y = 1.46) above mini tree stars!
  const cornerCrestRadius = 1.75;
  const miniTreeRadius = 1.88;
  const miniTreePlacements: MiniTreeNeedlePlacement[] = [];

  for (const cDeg of cornerAnglesDeg) {
    const rad = THREE.MathUtils.degToRad(cDeg);

    // 5a. Classical fluted gold column at every hexagon corner
    const px = Math.sin(rad) * pillarRadius;
    const pz = Math.cos(rad) * pillarRadius;
    const shaft = new THREE.Mesh(colShaftGeo, brushedGoldMat);
    shaft.position.set(px, 0.71, pz);
    pavCenter.add(shaft);

    const cap = new THREE.Mesh(colCapGeo, brightGoldMat);
    cap.position.set(px, 1.35, pz);
    pavCenter.add(cap);

    const base = new THREE.Mesh(colBaseGeo, brushedGoldMat);
    base.position.set(px, 0.08, pz);
    pavCenter.add(base);

    // 5b. Signature corner baroque medallion crest with sculpted 3D Santa-hat teddy bear head!
    const crest = buildCornerBearMedallion(cornerFrameGeo, cornerInlayGeo, bearHeadMats, geometries);
    crest.position.set(Math.sin(rad) * cornerCrestRadius, 1.46, Math.cos(rad) * cornerCrestRadius);
    crest.rotation.y = rad;
    pavCenter.add(crest);

    // 5c. Feathery mini Christmas tree with golden X-lattice fence seated cleanly right below each bear crest
    const mx = axisX + Math.sin(rad) * miniTreeRadius;
    const mz = axisZ + Math.cos(rad) * miniTreeRadius;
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
  }

  // Merge EVERY static mesh across the entire pavilion, 6 plaques, 6 bear crests & gift vault by material!
  const shadowCastingMats = new Set<THREE.Material>([
    brushedGoldMat,
    brightGoldMat,
    candyMat,
    miniSpruceCoreMat,
    burgundyVelvetMat,
    pillarFabricMat,
    ...allGiftMats,
  ]);
  mergeStaticHierarchyByMaterial(staticRoot, group, geometries, depthMaterial, shadowCastingMats);

  // =========================================================================
  // 6. SHARED FEATHERY PINE NEEDLE INSTANCED MESH FOR ARCH GARLAND & 6 MINI TREES (1 DRAW CALL!)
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

    // 6a. Plush feathery spruce garland hugging the recessed front arch
    const archSprigs = 46;
    for (let i = 0; i < archSprigs; i++) {
      const u = i / (archSprigs - 1);
      const a = u * Math.PI;
      const gx = axisX + Math.cos(a) * 0.57;
      const gy = 0.69 + Math.sin(a) * 0.57;
      const gz = axisZ + archZ + 0.015;
      const tangentRoll = a - Math.PI * 0.5;
      const sideFlip = i % 2 === 0 ? 1 : -1;

      dummy.position.set(
        gx + (rng() - 0.5) * 0.025,
        gy + (rng() - 0.5) * 0.025,
        gz + (rng() - 0.5) * 0.02,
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

    // 6b. Dense plush 24-tier pine needle canopy wrapping all 6 colonnade mini trees (y=0.20..1.04)
    const miniTiers = 24;
    for (const placement of miniTreePlacements) {
      for (let tier = 0; tier < miniTiers; tier++) {
        const t = tier / (miniTiers - 1);
        const y = THREE.MathUtils.lerp(0.20, 1.04, t);
        const r = THREE.MathUtils.lerp(0.072, 0.006, Math.pow(t, 0.92));
        const count = Math.max(8, Math.round(20 - t * 11));
        const phase = tier * 2.39996 + placement.rotY;

        for (let k = 0; k < count; k++) {
          const ang = phase + (k / count) * Math.PI * 2 + (rng() - 0.5) * 0.24;
          const wx = placement.position.x + Math.sin(ang) * r;
          const wz = placement.position.z + Math.cos(ang) * r;
          const s = THREE.MathUtils.lerp(0.58, 0.20, t) * (0.85 + rng() * 0.28);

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
    archStagePosition,
    triangleCount,
    dispose() {
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
      for (const d of disposables) d.dispose();
    },
  };
}
