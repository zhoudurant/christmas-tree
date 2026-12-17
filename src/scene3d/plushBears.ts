import * as THREE from 'three';
import { patchGlbMaterialWithHolidayEffects, type GlbEffectUniforms } from './glbShaders';
import type { HolidayMaterialPalette } from './materials';

export interface SculptedBearsBundle {
  readonly group: THREE.Group;
  dispose(): void;
}

function createSmoothCandyCane(
  mat: THREE.Material,
  height: number,
  radius: number,
  geometries: THREE.BufferGeometry[],
): THREE.Group {
  const g = new THREE.Group();
  const pts = [
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0, height * 0.72, 0),
    new THREE.Vector3(0.04 * height, height * 0.91, 0),
    new THREE.Vector3(0.15 * height, height * 0.98, 0),
    new THREE.Vector3(0.25 * height, height * 0.91, 0),
    new THREE.Vector3(0.27 * height, height * 0.78, 0),
  ];
  const curve = new THREE.CatmullRomCurve3(pts);
  const tubeGeo = new THREE.TubeGeometry(curve, 32, radius, 16, false);
  const capGeo = new THREE.SphereGeometry(radius, 14, 12);
  geometries.push(tubeGeo, capGeo);

  const shaft = new THREE.Mesh(tubeGeo, mat);
  shaft.castShadow = true;
  shaft.receiveShadow = true;
  g.add(shaft);

  const endCap = new THREE.Mesh(capGeo, mat);
  const tip = pts[pts.length - 1];
  if (tip) endCap.position.copy(tip);
  g.add(endCap);

  const botCap = new THREE.Mesh(capGeo, mat);
  g.add(botCap);

  return g;
}

function createPlushBowTie(
  greenMat: THREE.Material,
  redMat: THREE.Material,
  geometries: THREE.BufferGeometry[],
): THREE.Group {
  const bow = new THREE.Group();
  const lobeGeo = new THREE.SphereGeometry(1, 20, 16);
  const knotGeo = new THREE.SphereGeometry(1, 16, 14);
  geometries.push(lobeGeo, knotGeo);

  // Sculpted pinched butterfly bow wings (emerald green + crisp red ribbon bands)
  for (const side of [-1, 1] as const) {
    const wing = new THREE.Mesh(lobeGeo, greenMat);
    wing.scale.set(0.19, 0.12, 0.065);
    wing.position.set(side * 0.16, 0, 0);
    wing.rotation.set(0, side * -0.22, side * -0.14);
    wing.castShadow = true;
    bow.add(wing);

    const stripe = new THREE.Mesh(lobeGeo, redMat);
    stripe.scale.set(0.16, 0.042, 0.072);
    stripe.position.set(side * 0.16, 0, 0.008);
    stripe.rotation.set(0, side * -0.22, side * -0.14);
    bow.add(stripe);
  }

  const knot = new THREE.Mesh(knotGeo, redMat);
  knot.scale.set(0.088, 0.082, 0.082);
  knot.position.set(0, 0, 0.025);
  knot.castShadow = true;
  bow.add(knot);

  return bow;
}

interface BearMaterialSet {
  readonly fur: THREE.MeshPhysicalMaterial;
  readonly snout: THREE.MeshPhysicalMaterial;
  readonly santaRed: THREE.MeshPhysicalMaterial;
  readonly whiteFleece: THREE.MeshPhysicalMaterial;
  readonly bowGreen: THREE.MeshStandardMaterial;
  readonly eye: THREE.MeshPhysicalMaterial;
  readonly eyeCatchlight: THREE.MeshStandardMaterial;
  readonly cheek: THREE.MeshStandardMaterial;
  readonly candyCane: THREE.MeshPhysicalMaterial;
}

function buildSculptedTeddyHead(
  mats: BearMaterialSet,
  withSantaHat: boolean,
  geometries: THREE.BufferGeometry[],
): THREE.Group {
  const head = new THREE.Group();
  const sphereGeo = new THREE.SphereGeometry(1, 32, 24);
  const torusGeo = new THREE.TorusGeometry(1, 0.3, 16, 32);
  geometries.push(sphereGeo, torusGeo);

  const addBall = (
    sx: number, sy: number, sz: number,
    px: number, py: number, pz: number,
    mat: THREE.Material,
    rx = 0, ry = 0, rz = 0,
    parent: THREE.Object3D = head,
  ): THREE.Mesh => {
    const m = new THREE.Mesh(sphereGeo, mat);
    m.scale.set(sx, sy, sz);
    m.position.set(px, py, pz);
    m.rotation.set(rx, ry, rz);
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  };

  // Smooth plump plush cranium & soft chubby lower cheeks
  addBall(0.56, 0.49, 0.49, 0, 0, 0, mats.fur);
  addBall(0.24, 0.19, 0.21, -0.31, -0.12, 0.24, mats.fur);
  addBall(0.24, 0.19, 0.21, 0.31, -0.12, 0.24, mats.fur);

  // Soft fuzzy round ears with recessed cream ear cups
  for (const side of [-1, 1] as const) {
    addBall(0.2, 0.2, 0.12, side * 0.44, 0.35, -0.02, mats.fur, 0, side * -0.16, side * -0.22);
    addBall(0.115, 0.115, 0.075, side * 0.43, 0.34, 0.055, mats.snout, 0, side * -0.16, side * -0.22);
  }

  // Smooth creamy plush muzzle
  addBall(0.245, 0.185, 0.21, 0, -0.11, 0.39, mats.snout);

  // Cute glossy dark-espresso button nose (with gentle oval polish)
  addBall(0.088, 0.064, 0.065, 0, -0.035, 0.575, mats.eye);
  addBall(0.022, 0.013, 0.014, -0.022, -0.018, 0.63, mats.eyeCatchlight);

  // Adorable glossy black button eyes + crisp dual white sparkle catchlights (zero creepy sclera!)
  for (const side of [-1, 1] as const) {
    addBall(0.058, 0.062, 0.048, side * 0.195, 0.085, 0.445, mats.eye);
    const sparkleBig = new THREE.Mesh(sphereGeo, mats.eyeCatchlight);
    sparkleBig.scale.setScalar(0.019);
    sparkleBig.position.set(side * 0.195 - 0.016, 0.106, 0.486);
    head.add(sparkleBig);

    const sparkleSmall = new THREE.Mesh(sphereGeo, mats.eyeCatchlight);
    sparkleSmall.scale.setScalar(0.009);
    sparkleSmall.position.set(side * 0.195 + 0.014, 0.072, 0.488);
    head.add(sparkleSmall);
  }

  // Soft rosy blush cheeks
  addBall(0.105, 0.065, 0.032, -0.34, -0.06, 0.38, mats.cheek, 0, -0.42, 0);
  addBall(0.105, 0.065, 0.032, 0.34, -0.06, 0.38, mats.cheek, 0, 0.42, 0);

  // Classic plush teddy stitched philtrum + warm curved smile
  const philtrumCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, -0.085, 0.585),
    new THREE.Vector3(0, -0.165, 0.588),
  ]);
  const smileCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.095, -0.145, 0.558),
    new THREE.Vector3(-0.045, -0.185, 0.582),
    new THREE.Vector3(0, -0.165, 0.588),
    new THREE.Vector3(0.045, -0.185, 0.582),
    new THREE.Vector3(0.095, -0.145, 0.558),
  ]);
  const philtrumGeo = new THREE.TubeGeometry(philtrumCurve, 6, 0.011, 8, false);
  const smileGeo = new THREE.TubeGeometry(smileCurve, 18, 0.012, 8, false);
  geometries.push(philtrumGeo, smileGeo);
  head.add(new THREE.Mesh(philtrumGeo, mats.eye), new THREE.Mesh(smileGeo, mats.eye));

  if (withSantaHat) {
    const hatGroup = new THREE.Group();
    hatGroup.position.set(0.04, 0.39, -0.02);
    hatGroup.rotation.set(-0.08, 0, -0.18);
    head.add(hatGroup);

    // Drooping soft plush red Santa hat built along a tapered smooth spline
    const hatPts = [
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0.05, 0.24, 0),
      new THREE.Vector3(0.21, 0.42, -0.02),
      new THREE.Vector3(0.42, 0.36, -0.04),
      new THREE.Vector3(0.51, 0.21, -0.04),
    ];
    const hatCurve = new THREE.CatmullRomCurve3(hatPts);
    const hatTube = new THREE.TubeGeometry(hatCurve, 24, 0.21, 18, false);
    const pos = hatTube.attributes.position;
    if (pos) {
      for (let i = 0; i < pos.count; i++) {
        const ringIdx = Math.floor(i / 19);
        const frac = ringIdx / 24;
        const center = hatCurve.getPointAt(Math.min(1, frac));
        const scaleR = Math.max(0.14, 1.36 * Math.pow(1 - frac, 0.85));
        pos.setXYZ(
          i,
          center.x + (pos.getX(i) - center.x) * scaleR,
          center.y + (pos.getY(i) - center.y) * scaleR,
          center.z + (pos.getZ(i) - center.z) * scaleR,
        );
      }
      hatTube.computeVertexNormals();
    }
    geometries.push(hatTube);

    const hatBody = new THREE.Mesh(hatTube, mats.santaRed);
    hatBody.castShadow = true;
    hatBody.receiveShadow = true;
    hatGroup.add(hatBody);

    // Fluffy white fleece cuff
    const cuff = new THREE.Mesh(torusGeo, mats.whiteFleece);
    cuff.scale.set(0.35, 0.35, 0.32);
    cuff.rotation.x = Math.PI / 2;
    cuff.position.set(0, 0.025, 0);
    cuff.castShadow = true;
    cuff.receiveShadow = true;
    hatGroup.add(cuff);

    // Fluffy round pom-pom at hat tip
    addBall(0.11, 0.11, 0.11, 0.52, 0.18, -0.04, mats.whiteFleece, 0, 0, 0, hatGroup);
  }

  return head;
}

/**
 * Creates two collector-grade sculpted 3D plush teddy bears positioned cleanly inside the
 * excised cavities of the user's GLB model:
 * 1) Inner archway bear standing squarely on the GLB's golden circular pedestal
 * 2) Giant right-side bear popping out of the GLB's red-and-white checkered gift box
 */
export function buildReplacementPlushBears(
  palette: HolidayMaterialPalette,
  uniforms: GlbEffectUniforms,
): SculptedBearsBundle {
  const group = new THREE.Group();
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];

  // Clone material sets so giant bear receives outdoor world-normal snow + sympathetic sway,
  // while the sheltered archway bear stays cozy & dry inside the theater pavilion.
  const makeBearMaterials = (outdoorSnow: boolean, suffix: string): BearMaterialSet => {
    const fur = palette.plushBearBrown.clone();
    fur.color.set('#b7733e');
    const snout = palette.plushBearSnout.clone();
    snout.color.set('#f2d7b8');
    const santaRed = palette.plushSantaRed.clone();
    santaRed.color.set('#b81d2b');
    const whiteFleece = palette.plushWhiteTrim.clone();
    const bowGreen = palette.bearBowGreen.clone();
    bowGreen.color.set('#187246');
    const eye = palette.glossyBlackEye.clone();
    const eyeCatchlight = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      emissive: new THREE.Color('#ffffff'),
      emissiveIntensity: 0.5,
      roughness: 0.2,
    });
    const cheek = palette.rosyCheek.clone();
    cheek.opacity = 0.48;
    const candyCane = palette.candyCane.clone();

    const stdMats: THREE.MeshStandardMaterial[] = [
      fur,
      snout,
      santaRed,
      whiteFleece,
      bowGreen,
      eye,
      eyeCatchlight,
      cheek,
      candyCane,
    ];
    materials.push(...stdMats);

    stdMats.forEach((m, idx) => {
      patchGlbMaterialWithHolidayEffects(m, uniforms, {
        enableSnow: outdoorSnow && m !== eye && m !== eyeCatchlight && m !== cheek,
        enableTextureLights: false,
        snowStrength: outdoorSnow ? 0.92 : 0,
        cacheKey: `plush-bear-${suffix}-${idx}-v1`,
      });
    });

    return { fur, snout, santaRed, whiteFleece, bowGreen, eye, eyeCatchlight, cheek, candyCane };
  };

  const sphereGeo = new THREE.SphereGeometry(1, 32, 24);
  geometries.push(sphereGeo);

  // Clean brushed-gold coaster cap seamlessly covering the tiny excised foot scar on top of the circular gold pedestal
  const pedCapGeo = new THREE.CylinderGeometry(0.28, 0.295, 0.022, 32);
  geometries.push(pedCapGeo);
  const pedCap = new THREE.Mesh(pedCapGeo, palette.brushedGold);
  pedCap.position.set(-0.79, 0.196, 1.4);
  pedCap.receiveShadow = true;
  group.add(pedCap);

  // =========================================================================
  // 1. INNER ARCHWAY PLUSH TEDDY BEAR (standing on golden pedestal at y=0.205)
  // =========================================================================
  const archMats = makeBearMaterials(false, 'arch');
  const archBear = new THREE.Group();
  archBear.position.set(-0.79, 0.205, 1.4);
  archBear.scale.setScalar(0.64);
  group.add(archBear);

  const addArchPart = (
    sx: number, sy: number, sz: number,
    px: number, py: number, pz: number,
    mat: THREE.Material,
    rx = 0, ry = 0, rz = 0,
  ): void => {
    const m = new THREE.Mesh(sphereGeo, mat);
    m.scale.set(sx, sy, sz);
    m.position.set(px, py, pz);
    m.rotation.set(rx, ry, rz);
    m.castShadow = true;
    m.receiveShadow = true;
    archBear.add(m);
  };

  // Sturdy plush legs & creamy paw pads standing solidly on the golden circular disc
  addArchPart(0.15, 0.17, 0.16, -0.15, 0.16, 0.03, archMats.fur);
  addArchPart(0.15, 0.17, 0.16, 0.15, 0.16, 0.03, archMats.fur);
  addArchPart(0.095, 0.085, 0.06, -0.15, 0.11, 0.175, archMats.snout);
  addArchPart(0.095, 0.085, 0.06, 0.15, 0.11, 0.175, archMats.snout);

  // Plump belly & soft cream tummy patch
  addArchPart(0.29, 0.32, 0.25, 0, 0.45, 0, archMats.fur);
  addArchPart(0.185, 0.21, 0.14, 0, 0.44, 0.14, archMats.snout);

  // Wide-open joyful hugging plush arms raised upward + cream paw pads nestled cleanly on each palm!
  addArchPart(0.25, 0.115, 0.115, -0.34, 0.59, 0.05, archMats.fur, 0, 0.16, -0.52);
  addArchPart(0.25, 0.115, 0.115, 0.34, 0.59, 0.05, archMats.fur, 0, -0.16, 0.52);
  addArchPart(0.064, 0.064, 0.036, -0.49, 0.67, 0.115, archMats.snout, 0, 0.24, -0.52);
  addArchPart(0.064, 0.064, 0.036, 0.49, 0.67, 0.115, archMats.snout, 0, -0.24, 0.52);

  // Festive emerald & ruby bow tie at the neck
  const archBow = createPlushBowTie(archMats.bowGreen, archMats.santaRed, geometries);
  archBow.position.set(0, 0.69, 0.21);
  archBow.scale.setScalar(0.54);
  archBear.add(archBow);

  // Sculpted plush head (with cute Santa hat echoing the photo's festive archway bear)
  const archHead = buildSculptedTeddyHead(archMats, false, geometries);
  archHead.position.set(0, 0.91, 0.02);
  archHead.scale.setScalar(0.56);
  archBear.add(archHead);

  // =========================================================================
  // 2. GIANT RIGHT-SIDE GIFT-BOX PLUSH TEDDY BEAR (popping out of box rim y=0.98)
  // =========================================================================
  const giantMats = makeBearMaterials(true, 'giant');

  // Compact rotated crimson interior liner tucked strictly INSIDE the GLB checkered box walls (zero protrusion!)
  const linerGeo = new THREE.BoxGeometry(1.04, 0.05, 0.88);
  geometries.push(linerGeo);
  const linerMat = palette.darkArchVelvet.clone();
  materials.push(linerMat);
  const boxLiner = new THREE.Mesh(linerGeo, linerMat);
  boxLiner.position.set(1.78, 0.88, 1.05);
  boxLiner.rotation.y = -0.32;
  boxLiner.receiveShadow = true;
  group.add(boxLiner);

  const giantBear = new THREE.Group();
  giantBear.position.set(1.72, 0.91, 1.02);
  giantBear.rotation.y = -0.14;
  giantBear.scale.setScalar(0.76);
  group.add(giantBear);

  const addGiantPart = (
    sx: number, sy: number, sz: number,
    px: number, py: number, pz: number,
    mat: THREE.Material,
    rx = 0, ry = 0, rz = 0,
  ): void => {
    const m = new THREE.Mesh(sphereGeo, mat);
    m.scale.set(sx, sy, sz);
    m.position.set(px, py, pz);
    m.rotation.set(rx, ry, rz);
    m.castShadow = true;
    m.receiveShadow = true;
    giantBear.add(m);
  };

  // Plump rounded shoulders & chest emerging cheerfully out of the checkered box
  addGiantPart(0.64, 0.52, 0.5, 0, 0.19, 0, giantMats.fur);
  // Left paw gripping the candy cane firmly + right paw resting comfortably inside the box rim
  addGiantPart(0.32, 0.19, 0.21, -0.56, 0.24, 0.24, giantMats.fur, 0.12, 0.28, 0.28);
  addGiantPart(0.31, 0.18, 0.2, 0.49, 0.14, 0.22, giantMats.fur, 0.14, -0.22, -0.48);

  // Festive emerald-green & ruby-red striped bow tie
  const giantBow = createPlushBowTie(giantMats.bowGreen, giantMats.santaRed, geometries);
  giantBow.position.set(0, 0.36, 0.44);
  giantBow.scale.setScalar(1.02);
  giantBear.add(giantBow);

  // Sculpted plush head with tilted red Santa hat & fluffy fleece rim
  const giantHead = buildSculptedTeddyHead(giantMats, true, geometries);
  giantHead.position.set(0, 0.78, 0.05);
  giantBear.add(giantHead);

  // Clean glossy 3D spiral-striped Candy Cane nestled snugly INSIDE the giant bear's left paw!
  const giantCane = createSmoothCandyCane(giantMats.candyCane, 0.98, 0.068, geometries);
  giantCane.position.set(-0.56, 0.14, 0.26);
  giantCane.rotation.set(0.1, 0.24, 0.82);
  giantBear.add(giantCane);

  return {
    group,
    dispose() {
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
    },
  };
}
