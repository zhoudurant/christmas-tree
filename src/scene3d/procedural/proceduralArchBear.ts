import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createCandyCaneTexture } from './proceduralTextures';

export type ArchBearFurMode = 'f1' | 'f2';

export interface ProceduralArchBearResult {
  readonly group: THREE.Group;
  readonly furMode: ArchBearFurMode;
  readonly triangleCount: number;
  readonly boundingSize: THREE.Vector3;
  readonly localBounds: THREE.Box3;
  update(elapsedSec: number, litProgress: number, nightProgress: number): void;
  dispose(): void;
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

function heightCanvasToNormal(heightCanvas: HTMLCanvasElement, strength: number): THREE.DataTexture {
  const w = heightCanvas.width;
  const h = heightCanvas.height;
  const ctx = heightCanvas.getContext('2d');
  const src = ctx ? ctx.getImageData(0, 0, w, h).data : new Uint8ClampedArray(w * h * 4);
  const out = new Uint8Array(w * h * 4);

  const sample = (x: number, y: number): number => {
    const cx = ((x % w) + w) % w;
    const cy = ((y % h) + h) % h;
    return (src[(cy * w + cx) * 4] ?? 0) / 255;
  };

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = (sample(x - 1, y) - sample(x + 1, y)) * strength;
      const dy = (sample(x, y - 1) - sample(x, y + 1)) * strength;
      const dz = 1.0;
      const len = Math.hypot(dx, dy, dz) || 1;
      const idx = (y * w + x) * 4;
      out[idx] = Math.round(((dx / len) * 0.5 + 0.5) * 255);
      out[idx + 1] = Math.round(((dy / len) * 0.5 + 0.5) * 255);
      out[idx + 2] = Math.round(((dz / len) * 0.5 + 0.5) * 255);
      out[idx + 3] = 255;
    }
  }

  const tex = new THREE.DataTexture(out, w, h, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.flipY = true;
  tex.needsUpdate = true;
  return tex;
}

interface PlushTextureSet {
  readonly colorMap: THREE.CanvasTexture;
  readonly normalMap: THREE.DataTexture;
  readonly roughnessMap: THREE.CanvasTexture;
  dispose(): void;
}

/**
 * Generates ultra-soft matte combed short-pile plush teddy fur PBR maps
 * (fine silk-like combed short fibers, gentle tonal clouding, zero plastic gloss).
 */
function createPlushFurTextureSet(
  baseRgb: readonly [number, number, number],
  tipRgb: readonly [number, number, number],
  shadowRgb: readonly [number, number, number],
  seed: number,
  repeatX = 3,
  repeatY = 3,
  addCheekBlush = false,
): PlushTextureSet {
  const size = 512;
  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const cctx = colorCanvas.getContext('2d')!;

  const heightCanvas = document.createElement('canvas');
  heightCanvas.width = size;
  heightCanvas.height = size;
  const hctx = heightCanvas.getContext('2d')!;

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rctx = roughCanvas.getContext('2d')!;

  const rng = createRng(seed);

  cctx.fillStyle = `rgb(${baseRgb[0]},${baseRgb[1]},${baseRgb[2]})`;
  cctx.fillRect(0, 0, size, size);
  hctx.fillStyle = 'rgb(122,122,122)';
  hctx.fillRect(0, 0, size, size);
  // Soft ultra-matte plush wool roughness (0.91..0.96 -> 232..245) so grazing lights never look shiny/plastic!
  rctx.fillStyle = 'rgb(240,240,240)';
  rctx.fillRect(0, 0, size, size);

  // Soft tonal plush clouding for cozy hand-stuffed warmth
  for (let i = 0; i < 85; i++) {
    const cx = rng() * size;
    const cy = rng() * size;
    const rad = 28 + rng() * 58;
    const lighter = rng() > 0.45;
    const col = lighter ? tipRgb : shadowRgb;
    const grad = cctx.createRadialGradient(cx, cy, 4, cx, cy, rad);
    grad.addColorStop(0, `rgba(${col[0]},${col[1]},${col[2]},0.14)`);
    grad.addColorStop(1, `rgba(${col[0]},${col[1]},${col[2]},0)`);
    cctx.fillStyle = grad;
    cctx.fillRect(cx - rad, cy - rad, rad * 2, rad * 2);
  }

  // Fine dense combed short-pile plush fibers
  const strandCount = 16500;
  cctx.lineCap = 'round';
  hctx.lineCap = 'round';
  for (let i = 0; i < strandCount; i++) {
    const x = rng() * size;
    const y = rng() * size;
    const flowAngle =
      Math.PI * 0.5 +
      Math.sin((x / size) * Math.PI * 2 * 2) * 0.20 +
      Math.cos((y / size) * Math.PI * 2 * 2) * 0.14 +
      (rng() - 0.5) * 0.42;
    const len = 4 + rng() * 8;
    const ex = x + Math.cos(flowAngle) * len;
    const ey = y + Math.sin(flowAngle) * len;

    const mix = rng();
    const r = Math.round(shadowRgb[0] * (1 - mix) + tipRgb[0] * mix + (rng() - 0.5) * 8);
    const g = Math.round(shadowRgb[1] * (1 - mix) + tipRgb[1] * mix + (rng() - 0.5) * 7);
    const b = Math.round(shadowRgb[2] * (1 - mix) + tipRgb[2] * mix + (rng() - 0.5) * 6);
    const lw = 0.8 + rng() * 1.1;

    const drawWrapped = (ox: number, oy: number): void => {
      cctx.strokeStyle = `rgba(${Math.max(0, Math.min(255, r))},${Math.max(0, Math.min(255, g))},${Math.max(0, Math.min(255, b))},0.65)`;
      cctx.lineWidth = lw;
      cctx.beginPath();
      cctx.moveTo(x + ox, y + oy);
      cctx.lineTo(ex + ox, ey + oy);
      cctx.stroke();

      const hv = Math.round(104 + mix * 96);
      hctx.strokeStyle = `rgba(${hv},${hv},${hv},0.62)`;
      hctx.lineWidth = lw + 0.3;
      hctx.beginPath();
      hctx.moveTo(x + ox, y + oy);
      hctx.lineTo(ex + ox, ey + oy);
      hctx.stroke();
    };

    drawWrapped(0, 0);
    if (!addCheekBlush) {
      if (ex > size || x < 10) drawWrapped(ex > size ? -size : size, 0);
      if (ey > size || y < 10) drawWrapped(0, ey > size ? -size : size);
    }
  }

  // Rosy plush cheek blush painted right onto the chubby cheek lobes (+Z sits at u=0.25 on SphereGeometry)
  if (addCheekBlush) {
    for (const uCenter of [0.185, 0.315]) {
      const cx = uCenter * size;
      const cy = 0.56 * size;
      const rx = size * 0.056;
      const blush = cctx.createRadialGradient(cx, cy, rx * 0.10, cx, cy, rx);
      blush.addColorStop(0, 'rgba(224, 102, 104, 0.52)');
      blush.addColorStop(0.55, 'rgba(216, 102, 104, 0.24)');
      blush.addColorStop(1, 'rgba(216, 102, 104, 0)');
      cctx.fillStyle = blush;
      cctx.beginPath();
      cctx.arc(cx, cy, rx, 0, Math.PI * 2);
      cctx.fill();
    }
  }

  const colorMap = new THREE.CanvasTexture(colorCanvas);
  colorMap.colorSpace = THREE.SRGBColorSpace;
  colorMap.wrapS = THREE.RepeatWrapping;
  colorMap.wrapT = THREE.RepeatWrapping;
  colorMap.repeat.set(repeatX, repeatY);
  colorMap.anisotropy = 4;

  const normalMap = heightCanvasToNormal(heightCanvas, 1.9);
  normalMap.repeat.set(repeatX, repeatY);

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.set(repeatX, repeatY);
  roughnessMap.anisotropy = 4;

  return {
    colorMap,
    normalMap,
    roughnessMap,
    dispose() {
      colorMap.dispose();
      normalMap.dispose();
      roughnessMap.dispose();
    },
  };
}

/**
 * Generates vibrant festive red-and-spruce striped woven fabric maps for the teddy bear's bow tie.
 */
function createBowTieFabricMaps(): {
  readonly colorMap: THREE.CanvasTexture;
  readonly normalMap: THREE.DataTexture;
  dispose(): void;
} {
  const size = 256;
  const cCanvas = document.createElement('canvas');
  cCanvas.width = size;
  cCanvas.height = size;
  const cctx = cCanvas.getContext('2d')!;

  const hCanvas = document.createElement('canvas');
  hCanvas.width = size;
  hCanvas.height = size;
  const hctx = hCanvas.getContext('2d')!;

  const stripeH = 32;
  for (let y = 0; y < size; y += stripeH) {
    const isRed = Math.floor(y / stripeH) % 2 === 0;
    cctx.fillStyle = isRed ? '#b6222c' : '#2d6d48';
    cctx.fillRect(0, y, size, stripeH);
    cctx.fillStyle = 'rgba(232, 196, 118, 0.42)';
    cctx.fillRect(0, y, size, 2.5);
  }

  const hImg = hctx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    const rib = Math.sin((y / size) * Math.PI * 2 * 40) * 38;
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const weft = Math.sin((x / size) * Math.PI * 2 * 22) * 14;
      const v = Math.max(0, Math.min(255, Math.round(128 + rib + weft)));
      hImg.data[idx] = v;
      hImg.data[idx + 1] = v;
      hImg.data[idx + 2] = v;
      hImg.data[idx + 3] = 255;
    }
  }
  hctx.putImageData(hImg, 0, 0);

  const colorMap = new THREE.CanvasTexture(cCanvas);
  colorMap.colorSpace = THREE.SRGBColorSpace;
  colorMap.wrapS = THREE.RepeatWrapping;
  colorMap.wrapT = THREE.RepeatWrapping;
  colorMap.repeat.set(2, 2);
  colorMap.anisotropy = 4;

  const normalMap = heightCanvasToNormal(hCanvas, 2.0);
  normalMap.repeat.set(2, 2);

  return {
    colorMap,
    normalMap,
    dispose() {
      colorMap.dispose();
      normalMap.dispose();
    },
  };
}

/**
 * Builds a single consolidated multi-shell fur BufferGeometry (6 outward-extruded layers) for F1 comparison.
 */
function buildShellFurGeometry(
  sourceGeo: THREE.BufferGeometry,
  layerCount: number,
  furLength: number,
  gravityDroop: number,
): THREE.BufferGeometry {
  const base = sourceGeo.index ? sourceGeo.toNonIndexed() : sourceGeo.clone();
  if (!base.attributes.normal) base.computeVertexNormals();
  if (!base.attributes.uv) {
    base.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(base.attributes.position!.count * 2), 2));
  }

  const layers: THREE.BufferGeometry[] = [];
  for (let i = 1; i <= layerCount; i++) {
    const h = i / layerCount;
    const layer = base.clone();
    const pos = layer.attributes.position as THREE.BufferAttribute;
    const norm = layer.attributes.normal as THREE.BufferAttribute;
    const shellAttr = new Float32Array(pos.count);
    const droop = gravityDroop * h * h;

    for (let v = 0; v < pos.count; v++) {
      pos.setXYZ(
        v,
        pos.getX(v) + norm.getX(v) * furLength * h,
        pos.getY(v) + norm.getY(v) * furLength * h - droop,
        pos.getZ(v) + norm.getZ(v) * furLength * h,
      );
      shellAttr[v] = h;
    }
    layer.setAttribute('aShell', new THREE.BufferAttribute(shellAttr, 1));
    layers.push(layer);
  }
  base.dispose();

  const merged = mergeGeometries(layers, false);
  for (const l of layers) l.dispose();
  if (!merged) throw new Error('Failed to merge shell fur geometry');
  return merged;
}

function createShellFurMaterial(
  baseHex: string,
  tipHex: string,
  density: number,
  sharedNightUniform: THREE.IUniform<number>,
  sharedLitUniform: THREE.IUniform<number>,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uBaseColor: { value: new THREE.Color(baseHex) },
      uTipColor: { value: new THREE.Color(tipHex) },
      uNightMix: sharedNightUniform,
      uLitProgress: sharedLitUniform,
      uDensity: { value: density },
    },
    side: THREE.FrontSide,
    depthWrite: true,
    vertexShader: /* glsl */ `
      attribute float aShell;
      varying float vShell;
      varying vec3 vLocalPos;
      varying vec3 vWorldNormal;
      varying vec3 vViewDir;
      void main() {
        vShell = aShell;
        vLocalPos = position;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        vViewDir = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uBaseColor;
      uniform vec3 uTipColor;
      uniform float uNightMix;
      uniform float uLitProgress;
      uniform float uDensity;
      varying float vShell;
      varying vec3 vLocalPos;
      varying vec3 vWorldNormal;
      varying vec3 vViewDir;

      vec3 furHash33(vec3 p) {
        p = fract(p * vec3(0.1031, 0.1030, 0.0973));
        p += dot(p, p.yxz + 33.33);
        return fract((p.xxy + p.yxx) * p.zyx);
      }

      void main() {
        vec3 p = vLocalPos * uDensity;
        vec3 cell = floor(p);
        vec3 f = fract(p);
        float minDist = 1.0;
        float strandSeed = 0.0;
        for (int z = -1; z <= 1; z++) {
          for (int y = -1; y <= 1; y++) {
            for (int x = -1; x <= 1; x++) {
              vec3 nb = vec3(float(x), float(y), float(z));
              vec3 rnd = furHash33(cell + nb);
              float d = length(nb + rnd * 0.82 + 0.09 - f);
              if (d < minDist) {
                minDist = d;
                strandSeed = rnd.x;
              }
            }
          }
        }
        float hairHeight = 0.42 + strandSeed * 0.62;
        float radiusAtShell = max(0.0, (1.0 - vShell / hairHeight)) * 0.56;
        if (minDist > radiusAtShell || vShell > hairHeight) discard;

        vec3 N = normalize(vWorldNormal);
        vec3 V = normalize(vViewDir);
        float ndotv = clamp(dot(N, V), 0.0, 1.0);
        vec3 keyDir = normalize(vec3(0.38, 0.72, 0.58));
        vec3 warmDir = normalize(vec3(0.0, 0.45, 0.88));
        float diffDay = 0.52 + 0.48 * max(0.0, dot(N, keyDir));
        float diffWarm = 0.45 + 0.55 * max(0.0, dot(N, warmDir));
        float rootAo = mix(0.62, 1.08, pow(vShell, 0.75));
        float rim = pow(1.0 - ndotv, 2.3);

        vec3 furCol = mix(uBaseColor, uTipColor, clamp(vShell * 0.85 + strandSeed * 0.25, 0.0, 1.0));
        vec3 dayTint = vec3(0.96, 0.97, 1.02) * diffDay;
        vec3 nightTint = vec3(0.46, 0.42, 0.48) * diffDay + vec3(1.18, 0.86, 0.54) * diffWarm * (0.28 + uLitProgress * 0.92);
        vec3 finalCol = furCol * mix(dayTint, nightTint, uNightMix) * rootAo + uTipColor * rim * (0.24 + uLitProgress * 0.26);
        gl_FragColor = vec4(finalCol, 1.0);
      }
    `,
  });
}

/**
 * Patches F2 MeshPhysicalMaterial with a warm fuzzy velvet rim & soft ambient wrap
 * so short-pile plush fur silhouettes glow softly without any stipple artifacts.
 */
function patchF2PlushVelvetRim(mat: THREE.MeshPhysicalMaterial, rimColorHex: string): void {
  const rimCol = new THREE.Color(rimColorHex);
  mat.customProgramCacheKey = () => `proc-bear-f2-plush-v2-${rimColorHex}`;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uBearRimColor = { value: rimCol };
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uBearRimColor;`,
      )
      .replace(
        '#include <dithering_fragment>',
        `vec3 plushV = normalize(vViewPosition);
        float plushFresnel = pow(clamp(1.0 - abs(dot(normalize(normal), plushV)), 0.0, 1.0), 2.2);
        gl_FragColor.rgb += uBearRimColor * plushFresnel * 0.20;
        #include <dithering_fragment>`,
      );
  };
}

/**
 * Organically sculpted plush teddy head (chubby lower cheeks, gentle brow & eye sockets, smooth dome).
 */
function buildSculptedBearHeadGeo(): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(0.194, 44, 34);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    x *= 1.15;
    y *= 0.98;
    z *= 0.90;

    // Soft chubby plush cheeks puff gently outward
    const cheekL = Math.exp(-(Math.pow((x + 0.12) / 0.095, 2) + Math.pow((y + 0.038) / 0.082, 2) + Math.pow((z - 0.10) / 0.11, 2)));
    const cheekR = Math.exp(-(Math.pow((x - 0.12) / 0.095, 2) + Math.pow((y + 0.038) / 0.082, 2) + Math.pow((z - 0.10) / 0.11, 2)));
    const cheekBoost = (cheekL + cheekR) * 0.026;
    x += Math.sign(x) * cheekBoost * 0.72;
    z += cheekBoost * 0.68;

    // Soft cushioned eye sockets so glossy button eyes nestle warmly into the face
    if (z > 0.06) {
      const eyeL = Math.exp(-(Math.pow((x + 0.066) / 0.032, 2) + Math.pow((y - 0.024) / 0.030, 2)));
      const eyeR = Math.exp(-(Math.pow((x - 0.066) / 0.032, 2) + Math.pow((y - 0.024) / 0.030, 2)));
      z -= (eyeL + eyeR) * 0.015;
    }

    if (y < -0.11) {
      const t = Math.min(1, (-y - 0.11) / 0.08);
      y += t * 0.016;
    }

    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Organically sculpted pear-shaped plush torso (round chubby belly, smoothly tapered shoulders).
 */
function buildSculptedTorsoGeo(): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(0.188, 36, 28);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    const ny = y / 0.188;
    const pearWidth = 1.08 - ny * 0.18 - ny * ny * 0.08;
    const bellyFront = z > 0 ? Math.exp(-Math.pow((ny + 0.16) / 0.62, 2)) * 0.028 : 0;

    x *= pearWidth;
    y *= 1.18;
    z = z * (0.94 - ny * 0.12) + bellyFront;

    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a twist-free organic tapered tube along a 3D curve using Bishop / parallel-transport frames
 * (eliminating Frenet-frame flips & pinches on curved slouchy Santa hats and plush limbs!).
 */
function buildOrganicLimbGeo(
  points: readonly THREE.Vector3[],
  radiusFn: (t: number) => number,
  tubularSegs = 24,
  radialSegs = 18,
): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3([...points]);
  const tangents: THREE.Vector3[] = [];
  const normals: THREE.Vector3[] = [];
  const binormals: THREE.Vector3[] = [];

  for (let i = 0; i <= tubularSegs; i++) {
    tangents.push(curve.getTangentAt(i / tubularSegs).normalize());
  }

  // Parallel-transport (rotation-minimizing) frames prevent kinks/twists on curved hats & arms
  const t0 = tangents[0]!;
  const ref = Math.abs(t0.z) < 0.9 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(1, 0, 0);
  let curN = new THREE.Vector3().crossVectors(t0, ref).normalize();
  normals.push(curN.clone());
  binormals.push(new THREE.Vector3().crossVectors(t0, curN).normalize());

  const q = new THREE.Quaternion();
  for (let i = 1; i <= tubularSegs; i++) {
    const prevT = tangents[i - 1]!;
    const nextT = tangents[i]!;
    q.setFromUnitVectors(prevT, nextT);
    curN = curN.clone().applyQuaternion(q).normalize();
    normals.push(curN);
    binormals.push(new THREE.Vector3().crossVectors(nextT, curN).normalize());
  }

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const ringCount = tubularSegs + 5;
  const getSample = (ringIdx: number): { t: number; radScale: number; axialOffset: number } => {
    if (ringIdx === 0) return { t: 0, radScale: 0.01, axialOffset: -radiusFn(0) * 0.72 };
    if (ringIdx === 1) return { t: 0, radScale: 0.68, axialOffset: -radiusFn(0) * 0.44 };
    if (ringIdx === ringCount - 2) return { t: 1, radScale: 0.72, axialOffset: radiusFn(1) * 0.45 };
    if (ringIdx === ringCount - 1) return { t: 1, radScale: 0.01, axialOffset: radiusFn(1) * 0.76 };
    return { t: (ringIdx - 2) / tubularSegs, radScale: 1.0, axialOffset: 0 };
  };

  for (let i = 0; i < ringCount; i++) {
    const { t, radScale, axialOffset } = getSample(i);
    const pt = curve.getPointAt(t);
    const frameIdx = Math.min(tubularSegs, Math.max(0, Math.round(t * tubularSegs)));
    const T = tangents[frameIdx]!;
    const N = normals[frameIdx]!;
    const B = binormals[frameIdx]!;
    const r = radiusFn(t) * radScale;

    for (let j = 0; j <= radialSegs; j++) {
      const a = (j / radialSegs) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      positions.push(
        pt.x + T.x * axialOffset + (N.x * ca + B.x * sa) * r,
        pt.y + T.y * axialOffset + (N.y * ca + B.y * sa) * r,
        pt.z + T.z * axialOffset + (N.z * ca + B.z * sa) * r,
      );
      uvs.push(j / radialSegs, t);
    }
  }

  const stride = radialSegs + 1;
  for (let i = 0; i < ringCount - 1; i++) {
    for (let j = 0; j < radialSegs; j++) {
      const a = i * stride + j;
      const b = (i + 1) * stride + j;
      const c = (i + 1) * stride + (j + 1);
      const d = i * stride + (j + 1);
      indices.push(a, b, d);
      indices.push(b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Merges static child meshes inside one articulated rig pivot by material so the entire animated bear
 * renders in ~15 draw calls instead of 60+, while keeping every animated joint independently articulated!
 */
function batchRigGroupStaticMeshes(
  rigGroup: THREE.Group,
  preserveChildren: ReadonlySet<THREE.Object3D>,
  geometries: THREE.BufferGeometry[],
): void {
  rigGroup.updateMatrixWorld(true);
  const invRoot = rigGroup.matrixWorld.clone().invert();
  const byMat = new Map<THREE.Material, THREE.BufferGeometry[]>();
  const toRemove: THREE.Mesh[] = [];

  const isInsidePreserved = (obj: THREE.Object3D): boolean => {
    let cur: THREE.Object3D | null = obj;
    while (cur && cur !== rigGroup) {
      if (preserveChildren.has(cur)) return true;
      cur = cur.parent;
    }
    return false;
  };

  rigGroup.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || isInsidePreserved(obj)) return;
    const mat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
    if (!mat) return;

    const relMatrix = new THREE.Matrix4().multiplyMatrices(invRoot, obj.matrixWorld);
    const g = (obj.geometry as THREE.BufferGeometry).clone();
    g.applyMatrix4(relMatrix);
    const nonIdx = g.index ? g.toNonIndexed() : g;
    if (nonIdx !== g) g.dispose();

    const posAttr = nonIdx.attributes.position;
    if (!posAttr) {
      nonIdx.dispose();
      return;
    }
    if (!nonIdx.attributes.normal) nonIdx.computeVertexNormals();
    if (!nonIdx.attributes.uv) {
      nonIdx.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(posAttr.count * 2), 2));
    }
    // Keep only matching standard attributes (plus aShell when present on Shell Fur meshes)
    const hasShell = Boolean(nonIdx.attributes.aShell);
    for (const key of Object.keys(nonIdx.attributes)) {
      if (key !== 'position' && key !== 'normal' && key !== 'uv' && !(hasShell && key === 'aShell')) {
        nonIdx.deleteAttribute(key);
      }
    }

    const list = byMat.get(mat) ?? [];
    list.push(nonIdx);
    byMat.set(mat, list);
    toRemove.push(obj);
  });

  for (const m of toRemove) {
    m.parent?.remove(m);
  }
  // Prune empty non-preserved helper groups
  for (let i = rigGroup.children.length - 1; i >= 0; i--) {
    const ch = rigGroup.children[i]!;
    if (!preserveChildren.has(ch) && ch.children.length === 0 && !(ch instanceof THREE.Mesh)) {
      rigGroup.remove(ch);
    }
  }

  for (const [mat, list] of byMat.entries()) {
    const merged = mergeGeometries(list, false);
    for (const part of list) part.dispose();
    if (!merged) continue;
    geometries.push(merged);
    const mesh = new THREE.Mesh(merged, mat);
    mesh.receiveShadow = true;
    rigGroup.add(mesh);
  }
}

/**
 * Builds the plump snow-white peace dove perched cleanly on the bear's raised right paw,
 * with sculpted sweeping curved wings that flutter gently!
 */
function buildPeaceDove(
  whiteFeatherMat: THREE.Material,
  beakMat: THREE.Material,
  eyeMat: THREE.Material,
  geometries: THREE.BufferGeometry[],
): { readonly group: THREE.Group; readonly leftWing: THREE.Group; readonly rightWing: THREE.Group } {
  const dove = new THREE.Group();

  const bodyGeo = new THREE.SphereGeometry(0.052, 20, 14);
  bodyGeo.scale(0.88, 0.88, 1.38);
  const chestGeo = new THREE.SphereGeometry(0.042, 16, 12);
  chestGeo.scale(0.92, 0.96, 1.0);
  const headGeo = new THREE.SphereGeometry(0.029, 14, 12);
  const beakGeo = new THREE.ConeGeometry(0.008, 0.024, 8);
  beakGeo.rotateX(Math.PI * 0.5);
  const eyeGeo = new THREE.SphereGeometry(0.0048, 8, 6);
  const tailFeatherGeo = new THREE.SphereGeometry(0.028, 12, 8);
  tailFeatherGeo.scale(0.62, 0.24, 1.75);
  const wingFeatherGeo = new THREE.SphereGeometry(0.032, 12, 8);
  wingFeatherGeo.scale(1.65, 0.28, 0.72);
  geometries.push(bodyGeo, chestGeo, headGeo, beakGeo, eyeGeo, tailFeatherGeo, wingFeatherGeo);

  const body = new THREE.Mesh(bodyGeo, whiteFeatherMat);
  body.position.set(0, 0.042, 0);
  dove.add(body);

  const chest = new THREE.Mesh(chestGeo, whiteFeatherMat);
  chest.position.set(0, 0.056, 0.028);
  dove.add(chest);

  const head = new THREE.Mesh(headGeo, whiteFeatherMat);
  head.position.set(0, 0.088, 0.046);
  dove.add(head);

  const beak = new THREE.Mesh(beakGeo, beakMat);
  beak.position.set(0, 0.086, 0.078);
  dove.add(beak);

  for (const sx of [-1, 1]) {
    const eye = new THREE.Mesh(eyeGeo, eyeMat);
    eye.position.set(sx * 0.020, 0.094, 0.060);
    dove.add(eye);
  }

  // Full soft fanned tail feathers
  for (const ang of [-0.30, -0.10, 0.10, 0.30]) {
    const tf = new THREE.Mesh(tailFeatherGeo, whiteFeatherMat);
    tf.position.set(Math.sin(ang) * 0.018, 0.046, -0.072);
    tf.rotation.set(0.28, ang, 0);
    dove.add(tf);
  }

  // Sculpted graceful swept-up dove wings (fuller feathered fan matching the original silhouette)
  const makeWing = (side: -1 | 1): THREE.Group => {
    const wg = new THREE.Group();
    wg.position.set(side * 0.032, 0.058, 0.004);
    for (let k = 0; k < 5; k++) {
      const f = new THREE.Mesh(wingFeatherGeo, whiteFeatherMat);
      const s = 1.08 - k * 0.10;
      f.scale.set(s, s, s);
      f.position.set(side * (0.046 + k * 0.005), 0.036 - k * 0.008, -k * 0.014);
      f.rotation.z = side * (0.76 - k * 0.12);
      f.rotation.y = side * (-0.18 - k * 0.10);
      wg.add(f);
    }
    return wg;
  };

  const leftWing = makeWing(1);
  const rightWing = makeWing(-1);
  dove.add(leftWing, rightWing);

  return { group: dove, leftWing, rightWing };
}

function buildBearCandyCane(
  candyMat: THREE.Material,
  geometries: THREE.BufferGeometry[],
): THREE.Group {
  const g = new THREE.Group();
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= 6; i++) {
    pts.push(new THREE.Vector3(0, -0.10 + (i / 6) * 0.28, 0));
  }
  const hookR = 0.045;
  for (let i = 1; i <= 10; i++) {
    const a = (i / 10) * Math.PI;
    pts.push(new THREE.Vector3(-(hookR - Math.cos(a) * hookR), 0.18 + Math.sin(a) * hookR, 0));
  }
  pts.push(new THREE.Vector3(-hookR * 2, 0.160, 0));
  const curve = new THREE.CatmullRomCurve3(pts);
  const tubeGeo = new THREE.TubeGeometry(curve, 28, 0.018, 10, false);
  const capGeo = new THREE.SphereGeometry(0.018, 8, 6);
  geometries.push(tubeGeo, capGeo);

  g.add(new THREE.Mesh(tubeGeo, candyMat));
  const capStart = new THREE.Mesh(capGeo, candyMat);
  capStart.position.copy(pts[0]!);
  const capEnd = new THREE.Mesh(capGeo, candyMat);
  capEnd.position.copy(pts[pts.length - 1]!);
  g.add(capStart, capEnd);
  return g;
}

/**
 * Constructs the sculpted procedural arch-stage plush teddy bear matching the beloved pose & spirit
 * of the Hangzhou Kerry Centre centerpiece, with per-joint static batching for ultra-low drawCalls.
 */
export function buildProceduralArchBear(
  furMode: ArchBearFurMode = 'f2',
  targetHeight = 0.84,
): ProceduralArchBearResult {
  const root = new THREE.Group();
  const scalePivot = new THREE.Group();
  root.add(scalePivot);

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const disposables: Array<{ dispose(): void }> = [];

  const sharedNightUniform: THREE.IUniform<number> = { value: 0 };
  const sharedLitUniform: THREE.IUniform<number> = { value: 0 };

  const brownFurTex = createPlushFurTextureSet([148, 96, 60], [188, 136, 92], [98, 58, 34], 71023, 3, 3, false);
  const headFurTex = createPlushFurTextureSet([150, 98, 62], [190, 138, 94], [100, 60, 36], 71029, 1, 1, true);
  const creamFurTex = createPlushFurTextureSet([226, 200, 168], [244, 226, 202], [186, 156, 124], 71037, 2, 2, false);
  const whiteTrimTex = createPlushFurTextureSet([242, 236, 228], [255, 252, 248], [208, 200, 188], 71049, 2, 2, false);
  const bowTieTex = createBowTieFabricMaps();
  const candyTex = createCandyCaneTexture();
  candyTex.repeat.set(4, 1);
  disposables.push(brownFurTex, headFurTex, creamFurTex, whiteTrimTex, bowTieTex, candyTex);

  const makePlushMaterial = (
    tex: PlushTextureSet,
    sheenColorHex: string,
    rimColorHex: string,
  ): THREE.MeshPhysicalMaterial => {
    const mat = new THREE.MeshPhysicalMaterial({
      map: tex.colorMap,
      normalMap: tex.normalMap,
      // Restrained soft plush normal relief so warm grazing lights read like soft velvet wool, never shiny plastic!
      normalScale: new THREE.Vector2(furMode === 'f2' ? 1.02 : 0.88, furMode === 'f2' ? 1.02 : 0.88),
      roughnessMap: tex.roughnessMap,
      roughness: 1.0,
      metalness: 0.0,
      sheen: 1.0,
      sheenRoughness: 0.56,
      sheenColor: new THREE.Color(sheenColorHex),
      envMapIntensity: 0.55,
    });
    if (furMode === 'f2') {
      patchF2PlushVelvetRim(mat, rimColorHex);
    }
    materials.push(mat);
    return mat;
  };

  const brownFurMat = makePlushMaterial(brownFurTex, '#f4c798', '#eab98a');
  const headFurMat = makePlushMaterial(headFurTex, '#f5c99a', '#ecbb8c');
  const creamFurMat = makePlushMaterial(creamFurTex, '#fff3e2', '#f7e5cc');
  const whiteTrimMat = makePlushMaterial(whiteTrimTex, '#ffffff', '#fff6e8');

  const brownShellMat =
    furMode === 'f1'
      ? createShellFurMaterial('#8c5330', '#cfa072', 112.0, sharedNightUniform, sharedLitUniform)
      : null;
  const creamShellMat =
    furMode === 'f1'
      ? createShellFurMaterial('#cdb08b', '#f2dfc4', 124.0, sharedNightUniform, sharedLitUniform)
      : null;
  const whiteShellMat =
    furMode === 'f1'
      ? createShellFurMaterial('#d9cfc0', '#fffaf2', 126.0, sharedNightUniform, sharedLitUniform)
      : null;
  for (const sm of [brownShellMat, creamShellMat, whiteShellMat]) {
    if (sm) materials.push(sm);
  }

  const eyeBlackMat = new THREE.MeshPhysicalMaterial({
    color: '#120a07',
    roughness: 0.08,
    metalness: 0.08,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
    envMapIntensity: 1.4,
  });
  const catchlightMat = new THREE.MeshBasicMaterial({ color: '#ffffff' });
  const noseMat = new THREE.MeshPhysicalMaterial({
    color: '#2d1912',
    roughness: 0.28,
    metalness: 0.04,
    clearcoat: 0.55,
    clearcoatRoughness: 0.18,
  });
  const smileLineMat = new THREE.MeshStandardMaterial({ color: '#532c1d', roughness: 0.85, metalness: 0 });
  const mouthDarkMat = new THREE.MeshStandardMaterial({ color: '#4d181e', roughness: 0.88, metalness: 0 });
  const tongueMat = new THREE.MeshStandardMaterial({ color: '#dc747e', roughness: 0.58, metalness: 0.01 });
  const pawPadMat = new THREE.MeshStandardMaterial({ color: '#ad764f', roughness: 0.90, metalness: 0 });
  const hatVelvetMat = new THREE.MeshPhysicalMaterial({
    color: '#a31b26',
    normalMap: brownFurTex.normalMap,
    normalScale: new THREE.Vector2(0.45, 0.45),
    roughness: 0.86,
    metalness: 0.01,
    sheen: 0.96,
    sheenRoughness: 0.52,
    sheenColor: new THREE.Color('#e25d68'),
  });
  const bowTieMat = new THREE.MeshPhysicalMaterial({
    map: bowTieTex.colorMap,
    normalMap: bowTieTex.normalMap,
    normalScale: new THREE.Vector2(0.95, 0.95),
    roughness: 0.74,
    metalness: 0.02,
    sheen: 0.82,
    sheenRoughness: 0.54,
    sheenColor: new THREE.Color('#e69a90'),
  });
  const doveFeatherMat = new THREE.MeshPhysicalMaterial({
    color: '#f8f5f0',
    roughness: 0.62,
    metalness: 0.01,
    sheen: 0.78,
    sheenRoughness: 0.54,
    sheenColor: new THREE.Color('#ffffff'),
  });
  const doveBeakMat = new THREE.MeshStandardMaterial({ color: '#e2a452', roughness: 0.44, metalness: 0.06 });
  const candyMat = new THREE.MeshPhysicalMaterial({
    map: candyTex,
    roughness: 0.15,
    metalness: 0.04,
    clearcoat: 1.0,
    clearcoatRoughness: 0.07,
    envMapIntensity: 1.25,
  });

  materials.push(
    eyeBlackMat,
    catchlightMat,
    noseMat,
    smileLineMat,
    mouthDarkMat,
    tongueMat,
    pawPadMat,
    hatVelvetMat,
    bowTieMat,
    doveFeatherMat,
    doveBeakMat,
    candyMat,
  );

  const addPlushPart = (
    parent: THREE.Object3D,
    geo: THREE.BufferGeometry,
    baseMat: THREE.Material,
    shellMat: THREE.ShaderMaterial | null,
    furLength = 0.011,
    droop = 0.0028,
  ): THREE.Mesh => {
    geometries.push(geo);
    const mesh = new THREE.Mesh(geo, baseMat);
    mesh.receiveShadow = true;
    parent.add(mesh);

    if (furMode === 'f1' && shellMat) {
      const shellGeo = buildShellFurGeometry(geo, 6, furLength, droop);
      geometries.push(shellGeo);
      const shellMesh = new THREE.Mesh(shellGeo, shellMat);
      shellMesh.renderOrder = 2;
      mesh.add(shellMesh);
    }
    return mesh;
  };

  // =========================================================================
  // 1. BODY & ARTICULATED RIG HIERARCHY
  // =========================================================================
  const bodyRig = new THREE.Group();
  bodyRig.position.set(0, 0.34, 0);
  scalePivot.add(bodyRig);

  const torsoPivot = new THREE.Group();
  torsoPivot.rotation.z = 0.045;
  bodyRig.add(torsoPivot);

  addPlushPart(torsoPivot, buildSculptedTorsoGeo(), brownFurMat, brownShellMat, 0.011, 0.003);

  // Seamless flush cream plush belly patch clearing the torso belly crest cleanly at all camera distances!
  const bellyGeo = new THREE.SphereGeometry(0.128, 26, 22);
  bellyGeo.scale(0.92, 1.16, 0.58);
  const bellyMesh = addPlushPart(torsoPivot, bellyGeo, creamFurMat, creamShellMat, 0.007, 0.0015);
  bellyMesh.position.set(0, -0.036, 0.148);

  // Cute round teddy tail on the back
  const tailGeo = new THREE.SphereGeometry(0.052, 14, 12);
  const tail = addPlushPart(torsoPivot, tailGeo, brownFurMat, brownShellMat, 0.010, 0.002);
  tail.position.set(0, -0.11, -0.175);

  // =========================================================================
  // 2. FESTIVE RED/GREEN STRIPED BOW TIE AT THE NECK
  // =========================================================================
  const bowGroup = new THREE.Group();
  bowGroup.position.set(0, 0.184, 0.120);
  torsoPivot.add(bowGroup);

  const collarGeo = new THREE.TorusGeometry(0.112, 0.015, 8, 28);
  const bowWingGeo = new THREE.SphereGeometry(0.058, 16, 12);
  bowWingGeo.scale(1.22, 0.78, 0.48);
  const bowCenterGeo = new THREE.SphereGeometry(0.029, 12, 10);
  bowCenterGeo.scale(0.88, 1.06, 0.80);
  const bowTailGeo = new THREE.BoxGeometry(0.034, 0.068, 0.012);
  geometries.push(collarGeo, bowWingGeo, bowCenterGeo, bowTailGeo);

  const collar = new THREE.Mesh(collarGeo, bowTieMat);
  collar.rotation.x = Math.PI * 0.5;
  collar.position.set(0, 0.006, -0.095);
  bowGroup.add(collar);

  const bowKnot = new THREE.Mesh(bowCenterGeo, bowTieMat);
  bowKnot.position.set(0, 0, 0.022);
  bowGroup.add(bowKnot);

  for (const dir of [-1, 1]) {
    const wing = new THREE.Mesh(bowWingGeo, bowTieMat);
    wing.position.set(dir * 0.064, 0.004, 0.014);
    wing.rotation.y = -dir * 0.28;
    wing.rotation.z = dir * 0.10;
    bowGroup.add(wing);

    const bTail = new THREE.Mesh(bowTailGeo, bowTieMat);
    bTail.position.set(dir * 0.036, -0.044, 0.008);
    bTail.rotation.z = dir * 0.34;
    bowGroup.add(bTail);
  }

  // =========================================================================
  // 3. SCULPTED SMILING TEDDY HEAD + WIDE SPARKLING EYES + SILKY SANTA HAT
  // =========================================================================
  const headPivot = new THREE.Group();
  headPivot.position.set(0, 0.352, 0.014);
  torsoPivot.add(headPivot);

  addPlushPart(headPivot, buildSculptedBearHeadGeo(), headFurMat, brownShellMat, 0.011, 0.0024);

  // Soft plush ears with warm recessed cream inner ear pads
  const earOuterGeo = new THREE.SphereGeometry(0.068, 18, 14);
  earOuterGeo.scale(1.02, 1.02, 0.56);
  const earInnerGeo = new THREE.SphereGeometry(0.039, 14, 10);
  earInnerGeo.scale(1.0, 1.0, 0.42);
  geometries.push(earInnerGeo);
  for (const dir of [-1, 1]) {
    const ear = addPlushPart(headPivot, earOuterGeo.clone(), brownFurMat, brownShellMat, 0.009, 0.0018);
    ear.position.set(dir * 0.172, 0.140, -0.006);
    ear.rotation.z = -dir * 0.36;
    ear.rotation.y = dir * 0.18;

    const inner = new THREE.Mesh(earInnerGeo, creamFurMat);
    inner.position.set(dir * 0.168, 0.136, 0.020);
    inner.rotation.z = -dir * 0.36;
    inner.rotation.y = dir * 0.18;
    headPivot.add(inner);
  }
  earOuterGeo.dispose();

  // Plump cream plush muzzle with twin soft upper lip puffs & natural warm smile
  const muzzleGeo = new THREE.SphereGeometry(0.088, 24, 18);
  muzzleGeo.scale(1.20, 0.88, 0.78);
  const muzzle = addPlushPart(headPivot, muzzleGeo, creamFurMat, creamShellMat, 0.006, 0.0012);
  muzzle.position.set(0, -0.045, 0.146);

  // Subtle puffed upper lip cushions flanking the nose philtrum (authentic plush teddy charm!)
  const lipPuffGeo = new THREE.SphereGeometry(0.034, 14, 10);
  lipPuffGeo.scale(1.12, 0.78, 0.75);
  geometries.push(lipPuffGeo);
  for (const dir of [-1, 1]) {
    const puff = new THREE.Mesh(lipPuffGeo, creamFurMat);
    puff.position.set(dir * 0.028, -0.046, 0.194);
    headPivot.add(puff);
  }

  const noseGeo = new THREE.SphereGeometry(0.027, 14, 10);
  noseGeo.scale(1.38, 0.80, 0.76);
  const smileCavityGeo = new THREE.SphereGeometry(0.042, 16, 12);
  smileCavityGeo.scale(1.12, 0.62, 0.42);
  const tongueGeo = new THREE.SphereGeometry(0.026, 12, 10);
  tongueGeo.scale(1.18, 0.44, 0.54);
  const lipCurvePts = [
    new THREE.Vector3(-0.052, -0.056, 0.207),
    new THREE.Vector3(-0.025, -0.068, 0.217),
    new THREE.Vector3(0, -0.058, 0.218),
    new THREE.Vector3(0.025, -0.068, 0.217),
    new THREE.Vector3(0.052, -0.056, 0.207),
  ];
  // Delicate stitched cocoa smile line (soft & friendly, not heavy black mustache!)
  const lipGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(lipCurvePts), 20, 0.0038, 8, false);
  const philtrumGeo = new THREE.CylinderGeometry(0.0032, 0.0032, 0.028, 6);
  geometries.push(noseGeo, smileCavityGeo, tongueGeo, lipGeo, philtrumGeo);

  const nose = new THREE.Mesh(noseGeo, noseMat);
  nose.position.set(0, -0.016, 0.213);
  headPivot.add(nose);

  const philtrum = new THREE.Mesh(philtrumGeo, smileLineMat);
  philtrum.position.set(0, -0.040, 0.215);
  headPivot.add(philtrum);

  headPivot.add(new THREE.Mesh(lipGeo, smileLineMat));

  const smileCavity = new THREE.Mesh(smileCavityGeo, mouthDarkMat);
  smileCavity.position.set(0, -0.077, 0.197);
  headPivot.add(smileCavity);

  const tongue = new THREE.Mesh(tongueGeo, tongueMat);
  tongue.position.set(0, -0.087, 0.207);
  headPivot.add(tongue);

  // Expressive wide-open glossy button eyes + dual catchlights + hidden-at-rest blink eyelids + nestled eyebrows
  const eyeGeo = new THREE.SphereGeometry(0.023, 16, 12);
  const catchBigGeo = new THREE.SphereGeometry(0.0058, 8, 6);
  const catchSmallGeo = new THREE.SphereGeometry(0.0032, 6, 6);
  const eyelidGeo = new THREE.SphereGeometry(0.0242, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.55);
  const browGeo = new THREE.CapsuleGeometry(0.0072, 0.020, 6, 8);
  geometries.push(eyeGeo, catchBigGeo, catchSmallGeo, eyelidGeo, browGeo);

  const eyelidMeshes: THREE.Mesh[] = [];
  for (const dir of [-1, 1]) {
    const ex = dir * 0.068;
    const ey = 0.024;
    const ez = 0.164;

    const eye = new THREE.Mesh(eyeGeo, eyeBlackMat);
    eye.position.set(ex, ey, ez);
    headPivot.add(eye);

    const cBig = new THREE.Mesh(catchBigGeo, catchlightMat);
    cBig.position.set(ex - 0.007, ey + 0.0085, ez + 0.019);
    headPivot.add(cBig);

    const cSmall = new THREE.Mesh(catchSmallGeo, catchlightMat);
    cSmall.position.set(ex + 0.007, ey - 0.0065, ez + 0.020);
    headPivot.add(cSmall);

    // Rests completely hidden behind brow (-1.48 rad) so eyes stay wide & cheerful until each quick blink!
    const lid = new THREE.Mesh(eyelidGeo, headFurMat);
    lid.position.set(ex, ey, ez);
    lid.rotation.x = -1.48;
    headPivot.add(lid);
    eyelidMeshes.push(lid);

    // Eyebrows nestled snugly right on the forehead plush fur surface (visible & friendly, zero gap!)
    const brow = new THREE.Mesh(browGeo, creamFurMat);
    brow.position.set(ex * 1.06, ey + 0.056, ez - 0.015);
    brow.rotation.z = Math.PI * 0.5 - dir * 0.24;
    brow.rotation.y = dir * 0.28;
    headPivot.add(brow);
  }

  // Smooth twist-free burgundy velvet Santa hat (parallel-transport frame -> zero crease kinks!)
  const hatPivot = new THREE.Group();
  hatPivot.position.set(0.006, 0.154, -0.006);
  hatPivot.rotation.z = -0.08;
  headPivot.add(hatPivot);

  const hatBrimGeo = new THREE.TorusGeometry(0.118, 0.030, 14, 32);
  hatBrimGeo.rotateX(Math.PI * 0.5);
  const hatBrim = addPlushPart(hatPivot, hatBrimGeo, whiteTrimMat, whiteShellMat, 0.010, 0.002);
  hatBrim.position.y = 0.012;

  const hatCurvePts = [
    new THREE.Vector3(0, 0.015, 0),
    new THREE.Vector3(0.008, 0.092, -0.004),
    new THREE.Vector3(0.044, 0.154, -0.012),
    new THREE.Vector3(0.104, 0.146, -0.018),
    new THREE.Vector3(0.144, 0.098, -0.014),
  ];
  const hatConeGeo = buildOrganicLimbGeo(
    hatCurvePts,
    (t) => THREE.MathUtils.lerp(0.114, 0.016, Math.pow(t, 0.76)),
    26,
    20,
  );
  geometries.push(hatConeGeo);
  hatPivot.add(new THREE.Mesh(hatConeGeo, hatVelvetMat));

  const pomPivot = new THREE.Group();
  pomPivot.position.set(0.150, 0.086, -0.014);
  hatPivot.add(pomPivot);
  addPlushPart(pomPivot, new THREE.SphereGeometry(0.034, 14, 12), whiteTrimMat, whiteShellMat, 0.011, 0.002);

  // =========================================================================
  // 4. CHUBBY PLUSH RAISED ARMS (DOVE ON RIGHT PAW + CANDY CANE IN LEFT PAW)
  // =========================================================================
  const rightArmPivot = new THREE.Group();
  rightArmPivot.position.set(-0.152, 0.104, 0.022);
  torsoPivot.add(rightArmPivot);

  const rightArmGeo = buildOrganicLimbGeo(
    [
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(-0.088, 0.044, 0.034),
      new THREE.Vector3(-0.168, 0.114, 0.066),
      new THREE.Vector3(-0.198, 0.170, 0.084),
    ],
    (t) => THREE.MathUtils.lerp(0.072, 0.060, t) + Math.sin(t * Math.PI) * 0.009,
  );
  addPlushPart(rightArmPivot, rightArmGeo, brownFurMat, brownShellMat, 0.010, 0.0024);

  // Soft cream inner paw cushion cradling the dove cleanly
  const rightPalmGeo = new THREE.SphereGeometry(0.036, 14, 10);
  rightPalmGeo.scale(1.0, 0.65, 1.0);
  const rightPalm = addPlushPart(rightArmPivot, rightPalmGeo, creamFurMat, creamShellMat, 0.004, 0.001);
  rightPalm.position.set(-0.200, 0.198, 0.088);

  const doveRig = buildPeaceDove(doveFeatherMat, doveBeakMat, eyeBlackMat, geometries);
  doveRig.group.position.set(-0.206, 0.212, 0.090);
  doveRig.group.rotation.y = 0.68;
  rightArmPivot.add(doveRig.group);

  const leftArmPivot = new THREE.Group();
  leftArmPivot.position.set(0.152, 0.104, 0.022);
  torsoPivot.add(leftArmPivot);

  const leftArmGeo = buildOrganicLimbGeo(
    [
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0.086, 0.066, 0.032),
      new THREE.Vector3(0.152, 0.152, 0.062),
      new THREE.Vector3(0.180, 0.220, 0.084),
    ],
    (t) => THREE.MathUtils.lerp(0.072, 0.059, t) + Math.sin(t * Math.PI) * 0.009,
  );
  addPlushPart(leftArmPivot, leftArmGeo, brownFurMat, brownShellMat, 0.010, 0.0024);

  const leftPalmGeo = new THREE.SphereGeometry(0.034, 14, 10);
  leftPalmGeo.scale(0.95, 0.85, 0.65);
  const leftPalm = addPlushPart(leftArmPivot, leftPalmGeo, creamFurMat, creamShellMat, 0.004, 0.001);
  leftPalm.position.set(0.182, 0.232, 0.114);

  const caneGroup = buildBearCandyCane(candyMat, geometries);
  caneGroup.position.set(0.204, 0.244, 0.098);
  caneGroup.rotation.z = 0.44;
  caneGroup.rotation.y = -0.18;
  leftArmPivot.add(caneGroup);

  // =========================================================================
  // 5. CHUBBY PLUSH LEGS (SUPPORTING STAND LEG + CHEERFULLY KICKED LEG WITH PAW PADS)
  // =========================================================================
  const standLegPivot = new THREE.Group();
  standLegPivot.position.set(-0.072, -0.152, 0.008);
  bodyRig.add(standLegPivot);

  const standLegGeo = buildOrganicLimbGeo(
    [
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(-0.010, -0.075, 0.010),
      new THREE.Vector3(-0.012, -0.145, 0.022),
    ],
    (t) => THREE.MathUtils.lerp(0.086, 0.076, t),
  );
  addPlushPart(standLegPivot, standLegGeo, brownFurMat, brownShellMat, 0.010, 0.0024);

  const standFootGeo = new THREE.SphereGeometry(0.078, 18, 14);
  standFootGeo.scale(0.98, 0.62, 1.24);
  const standFoot = addPlushPart(standLegPivot, standFootGeo, creamFurMat, creamShellMat, 0.007, 0.0015);
  standFoot.position.set(-0.012, -0.172, 0.044);

  const kickLegPivot = new THREE.Group();
  kickLegPivot.position.set(0.082, -0.145, 0.016);
  bodyRig.add(kickLegPivot);

  const kickLegGeo = buildOrganicLimbGeo(
    [
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0.074, -0.046, 0.036),
      new THREE.Vector3(0.142, -0.092, 0.074),
    ],
    (t) => THREE.MathUtils.lerp(0.086, 0.074, t),
  );
  addPlushPart(kickLegPivot, kickLegGeo, brownFurMat, brownShellMat, 0.010, 0.0024);

  const kickFootGroup = new THREE.Group();
  kickFootGroup.position.set(0.165, -0.104, 0.094);
  kickFootGroup.rotation.set(-0.18, 0.34, 0.56);
  kickLegPivot.add(kickFootGroup);

  const kickFootGeo = new THREE.SphereGeometry(0.075, 18, 14);
  kickFootGeo.scale(0.92, 1.14, 0.64);
  addPlushPart(kickFootGroup, kickFootGeo, creamFurMat, creamShellMat, 0.006, 0.0012);

  const mainPadGeo = new THREE.SphereGeometry(0.034, 12, 10);
  mainPadGeo.scale(1.12, 0.92, 0.34);
  const toePadGeo = new THREE.SphereGeometry(0.013, 10, 8);
  toePadGeo.scale(1.0, 1.15, 0.42);
  geometries.push(mainPadGeo, toePadGeo);

  const mainPad = new THREE.Mesh(mainPadGeo, pawPadMat);
  mainPad.position.set(0, -0.018, 0.042);
  kickFootGroup.add(mainPad);
  for (const [tx, ty] of [
    [-0.026, 0.030],
    [0, 0.040],
    [0.026, 0.030],
  ] as const) {
    const toe = new THREE.Mesh(toePadGeo, pawPadMat);
    toe.position.set(tx, ty, 0.042);
    kickFootGroup.add(toe);
  }

  // =========================================================================
  // 6. PER-JOINT STATIC MATERIAL BATCHING (SLASHES DRAW CALLS FROM ~60 TO ~16!)
  // =========================================================================
  const emptySet = new Set<THREE.Object3D>();
  batchRigGroupStaticMeshes(doveRig.leftWing, emptySet, geometries);
  batchRigGroupStaticMeshes(doveRig.rightWing, emptySet, geometries);
  batchRigGroupStaticMeshes(doveRig.group, new Set<THREE.Object3D>([doveRig.leftWing, doveRig.rightWing]), geometries);
  batchRigGroupStaticMeshes(rightArmPivot, new Set<THREE.Object3D>([doveRig.group]), geometries);
  batchRigGroupStaticMeshes(leftArmPivot, emptySet, geometries);
  batchRigGroupStaticMeshes(standLegPivot, emptySet, geometries);
  batchRigGroupStaticMeshes(kickLegPivot, emptySet, geometries);
  batchRigGroupStaticMeshes(pomPivot, emptySet, geometries);
  batchRigGroupStaticMeshes(
    headPivot,
    new Set<THREE.Object3D>([...eyelidMeshes, pomPivot]),
    geometries,
  );
  batchRigGroupStaticMeshes(
    torsoPivot,
    new Set<THREE.Object3D>([headPivot, rightArmPivot, leftArmPivot]),
    geometries,
  );

  // =========================================================================
  // 7. NORMALIZE EXACTLY TO targetHeight (0.84 m) WITH FOOT PLANTED AT y = 0
  // =========================================================================
  scalePivot.updateMatrixWorld(true);
  const rawBounds = new THREE.Box3().setFromObject(scalePivot);
  const rawSize = new THREE.Vector3();
  const rawCenter = new THREE.Vector3();
  rawBounds.getSize(rawSize);
  rawBounds.getCenter(rawCenter);

  const normScale = rawSize.y > 0.001 ? targetHeight / rawSize.y : 1;
  scalePivot.scale.setScalar(normScale);
  scalePivot.position.set(-rawCenter.x * normScale, -rawBounds.min.y * normScale, -rawCenter.z * normScale);
  root.updateMatrixWorld(true);

  const localBounds = new THREE.Box3().setFromObject(root);
  const boundingSize = new THREE.Vector3();
  localBounds.getSize(boundingSize);

  let triangleCount = 0;
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const geo = obj.geometry as THREE.BufferGeometry;
    triangleCount += Math.round((geo.index?.count ?? geo.attributes.position?.count ?? 0) / 3);
  });

  const baseBodyY = bodyRig.position.y;
  const baseTorsoRotZ = torsoPivot.rotation.z;

  return {
    group: root,
    furMode,
    triangleCount,
    boundingSize,
    localBounds,
    update(elapsedSec: number, litProgress: number, nightProgress: number) {
      sharedNightUniform.value = nightProgress;
      sharedLitUniform.value = litProgress;

      const cheer = 0.35 + 0.65 * litProgress;

      // 1. Cozy gentle breathing rise & chest expansion
      const breath = Math.sin(elapsedSec * 2.15);
      bodyRig.position.y = baseBodyY + breath * 0.0045;
      torsoPivot.scale.set(1 + breath * 0.012, 1 + breath * 0.010, 1 + breath * 0.015);
      torsoPivot.rotation.z = baseTorsoRotZ + Math.sin(elapsedSec * 1.1) * 0.022 * cheer;

      // 2. Friendly curious head tilt & subtle hat pom-pom follow-through
      headPivot.rotation.z = Math.sin(elapsedSec * 1.05 + 0.4) * 0.048 * cheer;
      headPivot.rotation.y = Math.sin(elapsedSec * 0.72) * 0.065;
      headPivot.rotation.x = Math.sin(elapsedSec * 1.5) * 0.018 - litProgress * 0.025;
      pomPivot.rotation.z = Math.sin(elapsedSec * 2.15 - 0.6) * 0.14 * cheer;

      // 3. Natural quick eye blink every ~4.1 seconds (eyes wide & bright at rest!)
      const blinkCycle = elapsedSec % 4.1;
      const blinkT =
        blinkCycle > 3.92
          ? Math.sin(((blinkCycle - 3.92) / 0.18) * Math.PI)
          : 0;
      const lidRotX = THREE.MathUtils.lerp(-1.48, 0.38, blinkT);
      for (const lid of eyelidMeshes) {
        lid.rotation.x = lidRotX;
      }

      // 4. Gentle cheerful arm wave (cradling dove + waving candy cane) & playful kicked-leg bob
      rightArmPivot.rotation.z = Math.sin(elapsedSec * 1.9) * 0.048 * cheer + litProgress * 0.035;
      leftArmPivot.rotation.z = -Math.sin(elapsedSec * 2.25 + 0.7) * 0.062 * cheer - litProgress * 0.045;
      kickLegPivot.rotation.z = Math.sin(elapsedSec * 2.15 + 0.3) * 0.042 * cheer;

      // 5. Delicate peace-dove wing flutter (livens up smoothly when illuminated!)
      const flutter = Math.sin(elapsedSec * (5.2 + litProgress * 3.6)) * (0.14 + litProgress * 0.24);
      doveRig.leftWing.rotation.z = flutter;
      doveRig.rightWing.rotation.z = -flutter;
      doveRig.group.position.y = 0.212 + Math.sin(elapsedSec * 3.2) * 0.003;
    },
    dispose() {
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
      for (const d of disposables) d.dispose();
    },
  };
}
