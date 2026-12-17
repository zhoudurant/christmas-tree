import * as THREE from 'three';
import {
  createCandyCaneTexture,
  createHarlequinTexture,
  createPlazaSnowTexture,
  createPlushBumpTexture,
} from './textures';

export interface HolidayMaterialPalette {
  readonly pineCore: THREE.MeshStandardMaterial;
  readonly pineFrond: THREE.MeshStandardMaterial;
  readonly brushedGold: THREE.MeshStandardMaterial;
  readonly brightStarGold: THREE.MeshPhysicalMaterial;
  readonly diamondMedallionGold: THREE.MeshStandardMaterial;
  readonly crimsonVelvet: THREE.MeshPhysicalMaterial;
  readonly darkArchVelvet: THREE.MeshStandardMaterial;
  readonly curtainVelvet: THREE.MeshPhysicalMaterial;
  readonly rubyBauble: THREE.MeshPhysicalMaterial;
  readonly pearlBauble: THREE.MeshPhysicalMaterial;
  readonly goldBauble: THREE.MeshPhysicalMaterial;
  readonly candyCane: THREE.MeshPhysicalMaterial;
  readonly plushBearBrown: THREE.MeshPhysicalMaterial;
  readonly plushBearSnout: THREE.MeshPhysicalMaterial;
  readonly plushSantaRed: THREE.MeshPhysicalMaterial;
  readonly plushWhiteTrim: THREE.MeshPhysicalMaterial;
  readonly bearBowGreen: THREE.MeshStandardMaterial;
  readonly glossyBlackEye: THREE.MeshPhysicalMaterial;
  readonly rosyCheek: THREE.MeshStandardMaterial;
  readonly harlequinBox: THREE.MeshStandardMaterial;
  readonly boxRimIvory: THREE.MeshStandardMaterial;
  readonly snowDrift: THREE.MeshPhysicalMaterial;
  readonly plazaSnow: THREE.MeshStandardMaterial;
  readonly mahoganyWood: THREE.MeshPhysicalMaterial;
  readonly fairyBulb: THREE.MeshStandardMaterial;
  readonly marqueeBulb: THREE.MeshStandardMaterial;
  readonly wandStarMat: THREE.MeshStandardMaterial;
  dispose(): void;
}

export function createHolidayMaterialPalette(): HolidayMaterialPalette {
  const plushBump = createPlushBumpTexture();
  const candyTex = createCandyCaneTexture();
  const harlequinTex = createHarlequinTexture(3, 3);
  const plazaTex = createPlazaSnowTexture();

  const pineCore = new THREE.MeshStandardMaterial({
    color: '#081a12',
    roughness: 0.94,
    metalness: 0.02,
  });

  // Instanced pine fronds use white base color multiplied by per-instance spruce tones
  const pineFrond = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    roughness: 0.78,
    metalness: 0.04,
    side: THREE.DoubleSide,
  });

  const brushedGold = new THREE.MeshStandardMaterial({
    color: '#dfb054',
    roughness: 0.28,
    metalness: 0.88,
  });

  const brightStarGold = new THREE.MeshPhysicalMaterial({
    color: '#f3e2b5',
    emissive: new THREE.Color('#ffcf66'),
    emissiveIntensity: 0,
    roughness: 0.18,
    metalness: 0.9,
    clearcoat: 0.45,
    clearcoatRoughness: 0.2,
  });

  const diamondMedallionGold = new THREE.MeshStandardMaterial({
    color: '#e8bc5e',
    emissive: new THREE.Color('#ffbe4a'),
    emissiveIntensity: 0,
    roughness: 0.22,
    metalness: 0.92,
  });

  const crimsonVelvet = new THREE.MeshPhysicalMaterial({
    color: '#881722',
    roughness: 0.72,
    metalness: 0.05,
    sheen: 0.65,
    sheenRoughness: 0.55,
    sheenColor: new THREE.Color('#d44d59'),
  });

  const darkArchVelvet = new THREE.MeshStandardMaterial({
    color: '#460a10',
    roughness: 0.88,
    metalness: 0.04,
  });

  const curtainVelvet = new THREE.MeshPhysicalMaterial({
    color: '#9c1b28',
    roughness: 0.68,
    metalness: 0.04,
    sheen: 0.75,
    sheenRoughness: 0.5,
    sheenColor: new THREE.Color('#e06470'),
  });

  const rubyBauble = new THREE.MeshPhysicalMaterial({
    color: '#b81524',
    roughness: 0.14,
    metalness: 0.35,
    clearcoat: 1.0,
    clearcoatRoughness: 0.08,
  });

  const pearlBauble = new THREE.MeshPhysicalMaterial({
    color: '#eef3f9',
    roughness: 0.2,
    metalness: 0.15,
    clearcoat: 0.85,
    clearcoatRoughness: 0.12,
  });

  const goldBauble = new THREE.MeshPhysicalMaterial({
    color: '#e5b34f',
    roughness: 0.16,
    metalness: 0.88,
    clearcoat: 0.6,
    clearcoatRoughness: 0.1,
  });

  const candyCane = new THREE.MeshPhysicalMaterial({
    map: candyTex,
    roughness: 0.18,
    metalness: 0.04,
    clearcoat: 0.92,
    clearcoatRoughness: 0.1,
  });

  // Soft tactile plush velvet fur for both teddy bears (sheen + fine bump, zero plastic shine)
  const plushBearBrown = new THREE.MeshPhysicalMaterial({
    color: '#b0703c',
    roughness: 0.88,
    metalness: 0.0,
    bumpMap: plushBump,
    bumpScale: 0.025,
    sheen: 0.92,
    sheenRoughness: 0.68,
    sheenColor: new THREE.Color('#f7d2a8'),
  });

  const plushBearSnout = new THREE.MeshPhysicalMaterial({
    color: '#e6c59f',
    roughness: 0.86,
    metalness: 0.0,
    bumpMap: plushBump,
    bumpScale: 0.018,
    sheen: 0.75,
    sheenRoughness: 0.65,
    sheenColor: new THREE.Color('#fff1de'),
  });

  const plushSantaRed = new THREE.MeshPhysicalMaterial({
    color: '#a81c28',
    roughness: 0.84,
    metalness: 0.0,
    bumpMap: plushBump,
    bumpScale: 0.02,
    sheen: 0.85,
    sheenRoughness: 0.6,
    sheenColor: new THREE.Color('#ee6f7a'),
  });

  const plushWhiteTrim = new THREE.MeshPhysicalMaterial({
    color: '#f5f8fc',
    roughness: 0.9,
    metalness: 0.0,
    bumpMap: plushBump,
    bumpScale: 0.032,
    sheen: 0.85,
    sheenRoughness: 0.7,
    sheenColor: new THREE.Color('#ffffff'),
  });

  const bearBowGreen = new THREE.MeshStandardMaterial({
    color: '#1b6440',
    roughness: 0.62,
    metalness: 0.08,
  });

  const glossyBlackEye = new THREE.MeshPhysicalMaterial({
    color: '#150d0a',
    roughness: 0.08,
    metalness: 0.05,
    clearcoat: 1.0,
    clearcoatRoughness: 0.05,
  });

  const rosyCheek = new THREE.MeshStandardMaterial({
    color: '#df7884',
    roughness: 0.92,
    metalness: 0.0,
    transparent: true,
    opacity: 0.55,
  });

  const harlequinBox = new THREE.MeshStandardMaterial({
    map: harlequinTex,
    roughness: 0.58,
    metalness: 0.04,
  });

  const boxRimIvory = new THREE.MeshStandardMaterial({
    color: '#f3ece0',
    roughness: 0.48,
    metalness: 0.06,
  });

  // Volumetric powdery winter snow: crisp white with cool frost sheen, luminance stays <= 1.0 (won't muddy Bloom)
  const snowDrift = new THREE.MeshPhysicalMaterial({
    color: '#eef5fd',
    roughness: 0.56,
    metalness: 0.0,
    bumpMap: plushBump,
    bumpScale: 0.014,
    sheen: 0.65,
    sheenRoughness: 0.55,
    sheenColor: new THREE.Color('#cfe4ff'),
    clearcoat: 0.14,
    clearcoatRoughness: 0.42,
  });

  const plazaSnow = new THREE.MeshStandardMaterial({
    map: plazaTex.colorMap,
    bumpMap: plazaTex.bumpMap,
    bumpScale: 0.015,
    roughness: 0.72,
    metalness: 0.04,
  });

  const mahoganyWood = new THREE.MeshPhysicalMaterial({
    color: '#4e221b',
    roughness: 0.34,
    metalness: 0.08,
    clearcoat: 0.55,
    clearcoatRoughness: 0.24,
  });

  // Dynamic glowing bulb materials (emissiveIntensity ramps > 1.05 in HDR HalfFloat pipeline for selective Bloom)
  const fairyBulb = new THREE.MeshStandardMaterial({
    color: '#d8ceb9',
    emissive: new THREE.Color('#ffcb6b'),
    emissiveIntensity: 0,
    roughness: 0.24,
    metalness: 0.1,
  });

  const marqueeBulb = new THREE.MeshStandardMaterial({
    color: '#dfd5c2',
    emissive: new THREE.Color('#ffd37a'),
    emissiveIntensity: 0,
    roughness: 0.2,
    metalness: 0.12,
  });

  const wandStarMat = new THREE.MeshStandardMaterial({
    color: '#f4f7fc',
    emissive: new THREE.Color('#ffe5a0'),
    emissiveIntensity: 0,
    roughness: 0.28,
    metalness: 0.25,
  });

  const allMaterials: THREE.Material[] = [
    pineCore,
    pineFrond,
    brushedGold,
    brightStarGold,
    diamondMedallionGold,
    crimsonVelvet,
    darkArchVelvet,
    curtainVelvet,
    rubyBauble,
    pearlBauble,
    goldBauble,
    candyCane,
    plushBearBrown,
    plushBearSnout,
    plushSantaRed,
    plushWhiteTrim,
    bearBowGreen,
    glossyBlackEye,
    rosyCheek,
    harlequinBox,
    boxRimIvory,
    snowDrift,
    plazaSnow,
    mahoganyWood,
    fairyBulb,
    marqueeBulb,
    wandStarMat,
  ];

  const allTextures: THREE.Texture[] = [
    plushBump,
    candyTex,
    harlequinTex,
    plazaTex.colorMap,
    plazaTex.bumpMap,
  ];

  return {
    pineCore,
    pineFrond,
    brushedGold,
    brightStarGold,
    diamondMedallionGold,
    crimsonVelvet,
    darkArchVelvet,
    curtainVelvet,
    rubyBauble,
    pearlBauble,
    goldBauble,
    candyCane,
    plushBearBrown,
    plushBearSnout,
    plushSantaRed,
    plushWhiteTrim,
    bearBowGreen,
    glossyBlackEye,
    rosyCheek,
    harlequinBox,
    boxRimIvory,
    snowDrift,
    plazaSnow,
    mahoganyWood,
    fairyBulb,
    marqueeBulb,
    wandStarMat,
    dispose() {
      for (const m of allMaterials) m.dispose();
      for (const t of allTextures) t.dispose();
    },
  };
}
