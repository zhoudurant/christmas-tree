import * as THREE from 'three';
import type { SimulationEvent, SnowPatchId, TreeSimulationState } from '../engine/types';
import type { GlbTreeAssembly } from './glbTreeLoader';
import {
  createSnowflakeAtlasTexture,
  createSnowMistTexture,
  createSoftParticleSprite,
} from './textures';

interface ShakenFlake3D {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  baseSize: number;
  rot: number;
  rotSpeed: number;
  variant: number; // 0..3 into 2x2 snowflake/tuft atlas
  wobblePhase: number;
  wobbleAmp: number;
  life: number;
  maxLife: number;
  landed: boolean;
}

interface PowderMist3D {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  startSize: number;
  endSize: number;
  rot: number;
  rotSpeed: number;
  maxAlpha: number;
  wobblePhase: number;
  life: number;
  maxLife: number;
}

interface Sparkle3D {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
}

const MAX_FLAKES = 520;
const MAX_MIST = 240;
const AMBIENT_SNOW_COUNT = 280;
const SKY_STAR_COUNT = 220;
const BOKEH_COUNT = 28;
const MAX_SPARKLES = 130;

const SNOW_ATLAS_VERTEX = /* glsl */ `
attribute float aSize;
attribute float aAlpha;
attribute float aRot;
attribute float aVariant;
uniform float uViewportScale;
varying float vAlpha;
varying float vRot;
varying float vVariant;

void main() {
  vAlpha = aAlpha;
  vRot = aRot;
  vVariant = aVariant;
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  float dist = max(1.2, -mvPosition.z);
  gl_PointSize = clamp(aSize * (uViewportScale / dist), 1.5, 92.0);
}
`;

const SNOW_ATLAS_FRAGMENT = /* glsl */ `
uniform sampler2D uMap;
uniform vec3 uColor;
uniform vec3 uWarmTint;
uniform float uWarmMix;
varying float vAlpha;
varying float vRot;
varying float vVariant;

void main() {
  if (vAlpha <= 0.004) discard;
  vec2 centered = gl_PointCoord - vec2(0.5);
  float c = cos(vRot);
  float s = sin(vRot);
  vec2 rotUv = vec2(centered.x * c - centered.y * s, centered.x * s + centered.y * c) + vec2(0.5);
  if (rotUv.x < 0.0 || rotUv.x > 1.0 || rotUv.y < 0.0 || rotUv.y > 1.0) discard;

  // Map 0..3 variant into 2x2 atlas quadrant with subtle inset to avoid edge bleed
  float idx = floor(vVariant + 0.5);
  float col = mod(idx, 2.0);
  float row = floor(idx * 0.5);
  vec2 tileUv = (vec2(col, row) + clamp(rotUv, 0.02, 0.98)) * 0.5;

  vec4 tex = texture2D(uMap, tileUv);
  float outAlpha = tex.a * vAlpha;
  if (outAlpha <= 0.004) discard;
  vec3 tint = mix(uColor, uWarmTint, uWarmMix);
  gl_FragColor = vec4(tex.rgb * tint, outAlpha);
}
`;

const SNOW_MIST_VERTEX = /* glsl */ `
attribute float aSize;
attribute float aAlpha;
attribute float aRot;
uniform float uViewportScale;
varying float vAlpha;
varying float vRot;

void main() {
  vAlpha = aAlpha;
  vRot = aRot;
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  float dist = max(1.4, -mvPosition.z);
  gl_PointSize = clamp(aSize * (uViewportScale / dist), 2.0, 140.0);
}
`;

const SNOW_MIST_FRAGMENT = /* glsl */ `
uniform sampler2D uMap;
uniform vec3 uColor;
uniform vec3 uWarmTint;
uniform float uWarmMix;
varying float vAlpha;
varying float vRot;

void main() {
  if (vAlpha <= 0.003) discard;
  vec2 centered = gl_PointCoord - vec2(0.5);
  float c = cos(vRot);
  float s = sin(vRot);
  vec2 rotUv = vec2(centered.x * c - centered.y * s, centered.x * s + centered.y * c) + vec2(0.5);
  if (rotUv.x < 0.0 || rotUv.x > 1.0 || rotUv.y < 0.0 || rotUv.y > 1.0) discard;

  vec4 tex = texture2D(uMap, rotUv);
  float outAlpha = tex.a * vAlpha;
  if (outAlpha <= 0.003) discard;
  vec3 tint = mix(uColor, uWarmTint, uWarmMix);
  gl_FragColor = vec4(tex.rgb * tint, outAlpha);
}
`;

/**
 * Mirrors `applyHolidaySway` in `glbShaders.ts` so shaken snow tufts and powder mist detach
 * flush from the exact bent/swaying branch surface rather than static rest coordinates.
 * Stationary bear samples (`isStationaryBear = true`) keep their exact rest coordinates.
 */
function applySwayToSamplePoint(
  src: THREE.Vector3,
  swayRad: number,
  isStationaryBear: boolean,
  landmarks: GlbTreeAssembly['landmarks'],
  out: THREE.Vector3,
): THREE.Vector3 {
  if (isStationaryBear) {
    return out.copy(src);
  }

  const treeAxisX = landmarks.treeAxisX;
  const treeAxisZ = landmarks.treeAxisZ;
  const treeHeight = Math.max(0.001, landmarks.treeHeight);

  let px = src.x;
  let py = src.y;
  let pz = src.z;

  const h = Math.max(0, Math.min(1, py / treeHeight));
  const bend = Math.pow(h, 1.55);
  const angleZ = -swayRad * bend * 0.92;
  const cz = Math.cos(angleZ);
  const sz = Math.sin(angleZ);
  const relX = px - treeAxisX;
  const relY = py;
  px = treeAxisX + relX * cz - relY * sz;
  py = relX * sz + relY * cz;

  const angleY = swayRad * bend * 0.18;
  const cy = Math.cos(angleY);
  const sy = Math.sin(angleY);
  const rxz = px - treeAxisX;
  const rzz = pz - treeAxisZ;
  px = treeAxisX + rxz * cy - rzz * sy;
  pz = treeAxisZ + rxz * sy + rzz * cy;

  return out.set(px, py, pz);
}

function computeViewportPointScale(): number {
  const dpr = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2) : 1;
  const vh = typeof window !== 'undefined' ? Math.max(320, window.innerHeight || 800) : 800;
  // Matches perspective projection scale at FOV=36 deg: (vh * dpr) / (2 * tan(18 deg)) ≈ vh * dpr * 1.54
  return vh * dpr * 1.18;
}

export class ParticleSystem3D {
  public readonly group = new THREE.Group();

  private readonly spriteTex: THREE.CanvasTexture;
  private readonly snowAtlasTex: THREE.CanvasTexture;
  private readonly snowMistTex: THREE.CanvasTexture;

  // 1a. Fluttering shaken snow tufts, dendritic flakes & sparkling frost motes
  private readonly flakeGeo: THREE.BufferGeometry;
  private readonly flakeMat: THREE.ShaderMaterial;
  private readonly flakePositions: Float32Array;
  private readonly flakeSizes: Float32Array;
  private readonly flakeAlphas: Float32Array;
  private readonly flakeRots: Float32Array;
  private readonly flakeVariants: Float32Array;
  private readonly flakes: ShakenFlake3D[] = [];
  private nextFlakeCursor = 0;

  // 1b. Airy translucent powder snow mist veils & soft landing dissipations
  private readonly mistGeo: THREE.BufferGeometry;
  private readonly mistMat: THREE.ShaderMaterial;
  private readonly mistPositions: Float32Array;
  private readonly mistSizes: Float32Array;
  private readonly mistAlphas: Float32Array;
  private readonly mistRots: Float32Array;
  private readonly mists: PowderMist3D[] = [];
  private nextMistCursor = 0;
  private continuousShedCarry = 0;

  // 2. Ambient 3D winter snowfall (upgraded to 2x2 rotated snowflake atlas!)
  private readonly ambientGeo: THREE.BufferGeometry;
  private readonly ambientMat: THREE.ShaderMaterial;
  private readonly ambientPositions: Float32Array;
  private readonly ambientSizes: Float32Array;
  private readonly ambientAlphas: Float32Array;
  private readonly ambientRots: Float32Array;
  private readonly ambientVariants: Float32Array;
  private readonly ambientSpeeds: Float32Array;
  private readonly ambientPhases: Float32Array;
  private readonly ambientRotSpeeds: Float32Array;

  private readonly skyStarsMat: THREE.PointsMaterial;
  private readonly bokehMat: THREE.PointsMaterial;

  private readonly sparkleGeo: THREE.BufferGeometry;
  private readonly sparkleMat: THREE.PointsMaterial;
  private readonly sparklePositions: Float32Array;
  private readonly sparkles: Sparkle3D[] = [];
  private nextSparkleCursor = 0;

  private readonly tmpSwayPt = new THREE.Vector3();
  private readonly tmpOrigin = new THREE.Vector3();
  private readonly activePatchIds: SnowPatchId[] = [];
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];

  constructor() {
    this.spriteTex = createSoftParticleSprite();
    this.snowAtlasTex = createSnowflakeAtlasTexture();
    this.snowMistTex = createSnowMistTexture();

    const initialScale = computeViewportPointScale();

    // 1a. Fluttering Shaken Snow Flakes & Organic Powder Tufts (replaces hard 3D stone icosahedrons!)
    this.flakePositions = new Float32Array(MAX_FLAKES * 3);
    this.flakeSizes = new Float32Array(MAX_FLAKES);
    this.flakeAlphas = new Float32Array(MAX_FLAKES);
    this.flakeRots = new Float32Array(MAX_FLAKES);
    this.flakeVariants = new Float32Array(MAX_FLAKES);
    for (let i = 0; i < MAX_FLAKES; i++) {
      this.flakes.push({
        active: false,
        pos: new THREE.Vector3(0, -50, 0),
        vel: new THREE.Vector3(),
        baseSize: 0.16,
        rot: 0,
        rotSpeed: 0,
        variant: i % 4,
        wobblePhase: Math.random() * Math.PI * 2,
        wobbleAmp: 0.35,
        life: 0,
        maxLife: 1,
        landed: false,
      });
      this.flakePositions[i * 3 + 1] = -50;
      this.flakeSizes[i] = 0.001;
      this.flakeAlphas[i] = 0;
      this.flakeVariants[i] = i % 4;
    }
    this.flakeGeo = new THREE.BufferGeometry();
    this.flakeGeo.setAttribute('position', new THREE.BufferAttribute(this.flakePositions, 3));
    this.flakeGeo.setAttribute('aSize', new THREE.BufferAttribute(this.flakeSizes, 1));
    this.flakeGeo.setAttribute('aAlpha', new THREE.BufferAttribute(this.flakeAlphas, 1));
    this.flakeGeo.setAttribute('aRot', new THREE.BufferAttribute(this.flakeRots, 1));
    this.flakeGeo.setAttribute('aVariant', new THREE.BufferAttribute(this.flakeVariants, 1));
    this.flakeMat = new THREE.ShaderMaterial({
      uniforms: {
        uMap: { value: this.snowAtlasTex },
        uColor: { value: new THREE.Color('#f4f9ff') },
        uWarmTint: { value: new THREE.Color('#fff1dc') },
        uWarmMix: { value: 0 },
        uViewportScale: { value: initialScale },
      },
      vertexShader: SNOW_ATLAS_VERTEX,
      fragmentShader: SNOW_ATLAS_FRAGMENT,
      transparent: true,
      depthWrite: false,
    });
    this.geometries.push(this.flakeGeo);
    this.materials.push(this.flakeMat);
    const flakePoints = new THREE.Points(this.flakeGeo, this.flakeMat);
    flakePoints.frustumCulled = false;
    this.group.add(flakePoints);

    // 1b. Airy Drifting Powder Mist Veils (soft expanding snow clouds detached from shaking boughs)
    this.mistPositions = new Float32Array(MAX_MIST * 3);
    this.mistSizes = new Float32Array(MAX_MIST);
    this.mistAlphas = new Float32Array(MAX_MIST);
    this.mistRots = new Float32Array(MAX_MIST);
    for (let i = 0; i < MAX_MIST; i++) {
      this.mists.push({
        active: false,
        pos: new THREE.Vector3(0, -50, 0),
        vel: new THREE.Vector3(),
        startSize: 0.35,
        endSize: 0.95,
        rot: 0,
        rotSpeed: 0,
        maxAlpha: 0.32,
        wobblePhase: Math.random() * Math.PI * 2,
        life: 0,
        maxLife: 1,
      });
      this.mistPositions[i * 3 + 1] = -50;
      this.mistSizes[i] = 0.001;
      this.mistAlphas[i] = 0;
    }
    this.mistGeo = new THREE.BufferGeometry();
    this.mistGeo.setAttribute('position', new THREE.BufferAttribute(this.mistPositions, 3));
    this.mistGeo.setAttribute('aSize', new THREE.BufferAttribute(this.mistSizes, 1));
    this.mistGeo.setAttribute('aAlpha', new THREE.BufferAttribute(this.mistAlphas, 1));
    this.mistGeo.setAttribute('aRot', new THREE.BufferAttribute(this.mistRots, 1));
    this.mistMat = new THREE.ShaderMaterial({
      uniforms: {
        uMap: { value: this.snowMistTex },
        uColor: { value: new THREE.Color('#eef6ff') },
        uWarmTint: { value: new THREE.Color('#ffeed6') },
        uWarmMix: { value: 0 },
        uViewportScale: { value: initialScale },
      },
      vertexShader: SNOW_MIST_VERTEX,
      fragmentShader: SNOW_MIST_FRAGMENT,
      transparent: true,
      depthWrite: false,
    });
    this.geometries.push(this.mistGeo);
    this.materials.push(this.mistMat);
    const mistPoints = new THREE.Points(this.mistGeo, this.mistMat);
    mistPoints.frustumCulled = false;
    this.group.add(mistPoints);

    // 2. 3D Ambient Winter Snowfall (varied delicate snowflakes drifting with gentle rotation)
    this.ambientPositions = new Float32Array(AMBIENT_SNOW_COUNT * 3);
    this.ambientSizes = new Float32Array(AMBIENT_SNOW_COUNT);
    this.ambientAlphas = new Float32Array(AMBIENT_SNOW_COUNT);
    this.ambientRots = new Float32Array(AMBIENT_SNOW_COUNT);
    this.ambientVariants = new Float32Array(AMBIENT_SNOW_COUNT);
    this.ambientSpeeds = new Float32Array(AMBIENT_SNOW_COUNT);
    this.ambientPhases = new Float32Array(AMBIENT_SNOW_COUNT);
    this.ambientRotSpeeds = new Float32Array(AMBIENT_SNOW_COUNT);
    for (let i = 0; i < AMBIENT_SNOW_COUNT; i++) {
      this.ambientPositions[i * 3] = (Math.random() - 0.5) * 18;
      this.ambientPositions[i * 3 + 1] = Math.random() * 13;
      this.ambientPositions[i * 3 + 2] = (Math.random() - 0.42) * 14;
      this.ambientSizes[i] = 0.14 + Math.pow(Math.random(), 1.6) * 0.24;
      this.ambientAlphas[i] = 0.42 + Math.random() * 0.45;
      this.ambientRots[i] = Math.random() * Math.PI * 2;
      this.ambientVariants[i] = Math.random() < 0.42 ? 1 : Math.random() < 0.65 ? 3 : 2;
      this.ambientSpeeds[i] = 0.48 + Math.random() * 0.88;
      this.ambientPhases[i] = Math.random() * Math.PI * 2;
      this.ambientRotSpeeds[i] = (Math.random() - 0.5) * 1.4;
    }
    this.ambientGeo = new THREE.BufferGeometry();
    this.ambientGeo.setAttribute('position', new THREE.BufferAttribute(this.ambientPositions, 3));
    this.ambientGeo.setAttribute('aSize', new THREE.BufferAttribute(this.ambientSizes, 1));
    this.ambientGeo.setAttribute('aAlpha', new THREE.BufferAttribute(this.ambientAlphas, 1));
    this.ambientGeo.setAttribute('aRot', new THREE.BufferAttribute(this.ambientRots, 1));
    this.ambientGeo.setAttribute('aVariant', new THREE.BufferAttribute(this.ambientVariants, 1));
    this.ambientMat = new THREE.ShaderMaterial({
      uniforms: {
        uMap: { value: this.snowAtlasTex },
        uColor: { value: new THREE.Color('#eef6ff') },
        uWarmTint: { value: new THREE.Color('#fff2de') },
        uWarmMix: { value: 0 },
        uViewportScale: { value: initialScale },
      },
      vertexShader: SNOW_ATLAS_VERTEX,
      fragmentShader: SNOW_ATLAS_FRAGMENT,
      transparent: true,
      depthWrite: false,
    });
    this.geometries.push(this.ambientGeo);
    this.materials.push(this.ambientMat);
    const ambientPoints = new THREE.Points(this.ambientGeo, this.ambientMat);
    ambientPoints.frustumCulled = false;
    this.group.add(ambientPoints);

    // 3. 3D Night Sky Starfield arching over upper dome
    const starPositions = new Float32Array(SKY_STAR_COUNT * 3);
    for (let i = 0; i < SKY_STAR_COUNT; i++) {
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.random() * Math.PI * 0.44;
      const r = 24 + Math.random() * 10;
      starPositions[i * 3] = Math.sin(phi) * Math.cos(theta) * r;
      starPositions[i * 3 + 1] = Math.cos(phi) * r + 1.5;
      starPositions[i * 3 + 2] = Math.sin(phi) * Math.sin(theta) * r;
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
    this.skyStarsMat = new THREE.PointsMaterial({
      color: '#fff6da',
      map: this.spriteTex,
      size: 0.42,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.geometries.push(starGeo);
    this.materials.push(this.skyStarsMat);
    this.group.add(new THREE.Points(starGeo, this.skyStarsMat));

    // 4. 3D Distant Warm Holiday Bokeh Orbs behind the tree
    const bokehPositions = new Float32Array(BOKEH_COUNT * 3);
    for (let i = 0; i < BOKEH_COUNT; i++) {
      bokehPositions[i * 3] = (Math.random() - 0.5) * 20;
      bokehPositions[i * 3 + 1] = 1.2 + Math.random() * 9.5;
      bokehPositions[i * 3 + 2] = -6.5 - Math.random() * 8.5;
    }
    const bokehGeo = new THREE.BufferGeometry();
    bokehGeo.setAttribute('position', new THREE.BufferAttribute(bokehPositions, 3));
    this.bokehMat = new THREE.PointsMaterial({
      color: '#ffcf76',
      map: this.spriteTex,
      size: 1.65,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.geometries.push(bokehGeo);
    this.materials.push(this.bokehMat);
    this.group.add(new THREE.Points(bokehGeo, this.bokehMat));

    // 5. 3D Celebratory Rising Golden Stardust Motes
    this.sparklePositions = new Float32Array(MAX_SPARKLES * 3);
    for (let i = 0; i < MAX_SPARKLES; i++) {
      this.sparkles.push({
        active: false,
        pos: new THREE.Vector3(0, -50, 0),
        vel: new THREE.Vector3(),
        life: 0,
        maxLife: 1,
      });
      this.sparklePositions[i * 3 + 1] = -50;
    }
    this.sparkleGeo = new THREE.BufferGeometry();
    this.sparkleGeo.setAttribute('position', new THREE.BufferAttribute(this.sparklePositions, 3));
    this.sparkleMat = new THREE.PointsMaterial({
      color: '#ffe38e',
      map: this.spriteTex,
      size: 0.24,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.geometries.push(this.sparkleGeo);
    this.materials.push(this.sparkleMat);
    this.group.add(new THREE.Points(this.sparkleGeo, this.sparkleMat));
  }

  public getActiveClumpCount(): number {
    let n = 0;
    for (const f of this.flakes) {
      if (f.active) n++;
    }
    return n;
  }

  public reset(): void {
    this.continuousShedCarry = 0;
    for (let i = 0; i < MAX_FLAKES; i++) {
      const f = this.flakes[i];
      if (!f) continue;
      f.active = false;
      this.flakePositions[i * 3 + 1] = -50;
      this.flakeAlphas[i] = 0;
    }
    (this.flakeGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (this.flakeGeo.attributes.aAlpha as THREE.BufferAttribute).needsUpdate = true;

    for (let i = 0; i < MAX_MIST; i++) {
      const m = this.mists[i];
      if (!m) continue;
      m.active = false;
      this.mistPositions[i * 3 + 1] = -50;
      this.mistAlphas[i] = 0;
    }
    (this.mistGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (this.mistGeo.attributes.aAlpha as THREE.BufferAttribute).needsUpdate = true;

    for (let i = 0; i < MAX_SPARKLES; i++) {
      const s = this.sparkles[i];
      if (!s) continue;
      s.active = false;
      this.sparklePositions[i * 3 + 1] = -50;
    }
    (this.sparkleGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
  }

  public ingestEvents(
    events: readonly SimulationEvent[],
    assembly: GlbTreeAssembly,
    state: TreeSimulationState,
  ): void {
    const { snowSurfaceSamples, landmarks } = assembly;
    const swayRad = THREE.MathUtils.degToRad(state.swayAngle);

    for (const ev of events) {
      if (ev.kind === 'snow_burst') {
        const samples = snowSurfaceSamples.get(ev.patchId);
        const lateralSpeedX = ev.lateralVelocity * 0.011;
        const isStationaryBear = ev.patchId === 'bear_hat_box';
        if (samples && samples.length > 0) {
          this.spawnFlakesFromSurfaceSamples(
            samples,
            ev.intensity,
            lateralSpeedX,
            swayRad,
            isStationaryBear,
            landmarks,
          );
          this.spawnMistFromSurfaceSamples(
            samples,
            Math.max(1, Math.round(1 + ev.intensity * 3)),
            lateralSpeedX,
            swayRad,
            isStationaryBear,
            landmarks,
          );
        } else {
          this.spawnFlakesFromFallback(
            ev.patchId,
            landmarks,
            ev.intensity,
            lateralSpeedX,
            swayRad,
          );
        }
      } else if (ev.kind === 'snow_cleared') {
        this.spawnSparklesAt(landmarks.signCenter, 1.9, 24, 0);
      } else if (ev.kind === 'circuit_garland') {
        this.tmpOrigin.set(landmarks.treeAxisX, landmarks.treeHeight * 0.62, landmarks.treeAxisZ + 0.5);
        this.spawnSparklesAt(this.tmpOrigin, 1.7, 20, 0);
      } else if (ev.kind === 'circuit_marquee') {
        this.spawnSparklesAt(landmarks.signCenter, 1.6, 22, 0);
      } else if (ev.kind === 'circuit_pavilion') {
        this.spawnSparklesAt(landmarks.archCenter, 1.6, 20, 0);
      } else if (ev.kind === 'circuit_star') {
        this.spawnSparklesAt(landmarks.starCenter, 1.2, 24, 0);
      } else if (ev.kind === 'fully_lit') {
        this.spawnSparklesAt(landmarks.starCenter, 1.3, 28, 0);
        this.spawnSparklesAt(landmarks.signCenter, 2.0, 24, 0);
        this.spawnSparklesAt(landmarks.bearCenter, 1.1, 14, 0);
      } else if (ev.kind === 'sparkle_burst') {
        this.tmpOrigin.set(landmarks.treeAxisX, landmarks.treeHeight * 0.58, landmarks.treeAxisZ + 0.4);
        this.spawnSparklesAt(
          this.tmpOrigin,
          2.1,
          Math.round(8 + ev.intensity * 12),
          ev.lateralVelocity * 0.01,
        );
      }
    }
  }

  public update(
    dt: number,
    state: TreeSimulationState,
    assembly: GlbTreeAssembly | null,
    snowfallBoost = 0,
  ): void {
    const t = state.elapsedTime;
    const treeAxisX = assembly?.landmarks.treeAxisX ?? -0.88;
    const viewportScale = computeViewportPointScale();
    const warmLightMix = state.lightCharge * 0.28;

    this.flakeMat.uniforms.uViewportScale!.value = viewportScale;
    this.flakeMat.uniforms.uWarmMix!.value = warmLightMix;
    this.mistMat.uniforms.uViewportScale!.value = viewportScale;
    this.mistMat.uniforms.uWarmMix!.value = warmLightMix;
    this.ambientMat.uniforms.uViewportScale!.value = viewportScale;
    this.ambientMat.uniforms.uWarmMix!.value = warmLightMix * 0.5;

    // 0. Continuous feathery snow cascade stream whenever the tree actively flexes while snow remains
    if (assembly && state.snowRemaining > 0.015) {
      const motionDrive = Math.min(
        1,
        state.shakeActivity * 0.85 + Math.abs(state.swayVelocity) * 0.014,
      );
      if (motionDrive > 0.08) {
        const swayRad = THREE.MathUtils.degToRad(state.swayAngle);
        const lateralSpeedX = THREE.MathUtils.clamp(state.swayVelocity * 0.028, -2.1, 2.1);

        this.continuousShedCarry += dt * motionDrive * (34 + state.snowRemaining * 54);
        const emitCount = Math.min(10, Math.floor(this.continuousShedCarry));
        if (emitCount > 0) {
          this.continuousShedCarry -= emitCount;
          this.activePatchIds.length = 0;
          for (let pIdx = 0; pIdx < state.snowPatches.length; pIdx++) {
            const pItem = state.snowPatches[pIdx];
            if (pItem && pItem.cover > 0.08) this.activePatchIds.push(pItem.id);
          }
          for (let k = 0; k < emitCount; k++) {
            const patchId = this.activePatchIds[Math.floor(Math.random() * this.activePatchIds.length)];
            if (!patchId) break;
            const samples = assembly.snowSurfaceSamples.get(patchId);
            if (!samples || samples.length === 0) continue;
            const isStationaryBear = patchId === 'bear_hat_box';
            this.spawnFlakesFromSurfaceSamples(
              samples,
              0.32 * motionDrive,
              lateralSpeedX,
              swayRad,
              isStationaryBear,
              assembly.landmarks,
            );
            if (Math.random() < 0.34) {
              this.spawnMistFromSurfaceSamples(
                samples,
                1,
                lateralSpeedX,
                swayRad,
                isStationaryBear,
                assembly.landmarks,
              );
            }
          }
        }
      }
    }

    // 1. Night stars & bokeh visibility (keep cosmic starfield vivid during nebula mode; soften terrestrial bokeh & snow)
    const inNebulaVisual =
      state.phase === 'nebula_blooming' || state.phase === 'nebula_active';
    const nebulaSnowAtten = inNebulaVisual
      ? 0.08
      : Math.max(0.15, 1 - state.nebulaGatherProgress * 0.85);
    const starVis = inNebulaVisual
      ? 1.0
      : 0.32 + 0.68 * Math.max(0, Math.min(1, state.skyNightProgress / 0.8));
    this.skyStarsMat.opacity = starVis * (0.76 + 0.16 * Math.sin(t * 2.1));
    this.bokehMat.opacity =
      state.lightCharge * (0.28 + 0.06 * Math.sin(t * 1.4)) * nebulaSnowAtten;

    // 2. Ambient 3D winter snowfall (delicate rotated snowflakes with depth-varied sizes)
    const ambientGlobalAlpha =
      Math.min(0.96, 0.56 + state.snowRemaining * 0.30 + snowfallBoost * 0.24) *
      nebulaSnowAtten;
    const speedMult = 1 + snowfallBoost * 0.85;
    const windX = state.swayVelocity * 0.016;
    for (let i = 0; i < AMBIENT_SNOW_COUNT; i++) {
      const phase = (this.ambientPhases[i] ?? 0) + dt * 1.25;
      this.ambientPhases[i] = phase;
      const speed = (this.ambientSpeeds[i] ?? 0.72) * speedMult;

      let x = (this.ambientPositions[i * 3] ?? 0) + (Math.sin(phase) * 0.30 + windX) * dt;
      let y = (this.ambientPositions[i * 3 + 1] ?? 0) - speed * dt;
      let z = (this.ambientPositions[i * 3 + 2] ?? 0) + Math.cos(phase * 0.8) * 0.18 * dt;

      if (y < -0.5) {
        y = 12.2;
        x = (Math.random() - 0.5) * 18;
        z = (Math.random() - 0.42) * 14;
      }
      if (x < -9.5) x = 9.5;
      if (x > 9.5) x = -9.5;

      this.ambientPositions[i * 3] = x;
      this.ambientPositions[i * 3 + 1] = y;
      this.ambientPositions[i * 3 + 2] = z;
      this.ambientRots[i] = (this.ambientRots[i] ?? 0) + (this.ambientRotSpeeds[i] ?? 0.5) * dt;
      // Gentle height fade near ground & ceiling so snowflakes never pop in/out abruptly
      const yFade = Math.min(1, Math.max(0, (y + 0.3) * 0.9)) * Math.min(1, Math.max(0, (12.4 - y) * 0.6));
      this.ambientAlphas[i] = ambientGlobalAlpha * (0.55 + 0.45 * ((i % 7) / 6)) * yFade;
    }
    (this.ambientGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (this.ambientGeo.attributes.aRot as THREE.BufferAttribute).needsUpdate = true;
    (this.ambientGeo.attributes.aAlpha as THREE.BufferAttribute).needsUpdate = true;

    // 3a. Graceful fluttering shaken snow flakes & cottony tufts
    let flakesDirty = false;
    for (let i = 0; i < MAX_FLAKES; i++) {
      const f = this.flakes[i];
      if (!f || !f.active) continue;
      flakesDirty = true;
      f.life += dt;
      if (f.life >= f.maxLife || f.pos.y < -1.4) {
        f.active = false;
        this.flakePositions[i * 3 + 1] = -50;
        this.flakeAlphas[i] = 0;
        continue;
      }

      const ageFrac = f.life / f.maxLife;
      if (!f.landed) {
        f.wobblePhase += dt * 3.8;
        // Buoyant snowy gravity (fluffy flakes flutter gently instead of dropping like hailstones!)
        f.vel.y = Math.max(-2.35, f.vel.y - 2.95 * dt);
        const airDrag = Math.max(0, 1 - 1.85 * dt);
        f.vel.x *= airDrag;
        f.vel.z *= airDrag;

        f.pos.x += (f.vel.x + Math.sin(f.wobblePhase) * f.wobbleAmp) * dt;
        f.pos.y += f.vel.y * dt;
        f.pos.z += (f.vel.z + Math.cos(f.wobblePhase * 0.82) * f.wobbleAmp * 0.72) * dt;
        f.rot += f.rotSpeed * dt;

        // Soft landing into the sculpted snowfield: dissolve into a delicate powder puff instead of flattening!
        const onPlaza = f.pos.x * f.pos.x + f.pos.z * f.pos.z <= 4.35 * 4.35;
        if (onPlaza && f.pos.y <= 0.14) {
          f.landed = true;
          f.pos.y = 0.13;
          f.vel.set(0, 0, 0);
          f.life = Math.max(f.life, f.maxLife - 0.42);
          if (f.baseSize > 0.20 && Math.random() < 0.45) {
            this.spawnLandingPuff(f.pos);
          }
        }
      }

      const fadeIn = Math.min(1, ageFrac / 0.12);
      const fadeOut = Math.max(0, 1 - Math.max(0, (ageFrac - 0.62) / 0.38));
      const smoothAlpha = fadeIn * fadeOut * fadeOut;

      this.flakePositions[i * 3] = f.pos.x;
      this.flakePositions[i * 3 + 1] = f.pos.y;
      this.flakePositions[i * 3 + 2] = f.pos.z;
      this.flakeSizes[i] = f.baseSize * (f.landed ? 1.15 : 0.85 + 0.15 * fadeIn);
      this.flakeAlphas[i] = smoothAlpha * (f.variant === 3 ? 0.96 : 0.88);
      this.flakeRots[i] = f.rot;
      this.flakeVariants[i] = f.variant;
    }
    if (flakesDirty) {
      (this.flakeGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
      (this.flakeGeo.attributes.aSize as THREE.BufferAttribute).needsUpdate = true;
      (this.flakeGeo.attributes.aAlpha as THREE.BufferAttribute).needsUpdate = true;
      (this.flakeGeo.attributes.aRot as THREE.BufferAttribute).needsUpdate = true;
      (this.flakeGeo.attributes.aVariant as THREE.BufferAttribute).needsUpdate = true;
    }

    // 3b. Soft expanding snow-powder mist veils
    let mistDirty = false;
    for (let i = 0; i < MAX_MIST; i++) {
      const m = this.mists[i];
      if (!m || !m.active) continue;
      mistDirty = true;
      m.life += dt;
      if (m.life >= m.maxLife || m.pos.y < -0.5) {
        m.active = false;
        this.mistPositions[i * 3 + 1] = -50;
        this.mistAlphas[i] = 0;
        continue;
      }
      const ageFrac = m.life / m.maxLife;
      m.wobblePhase += dt * 2.4;
      m.vel.y = Math.max(-1.05, m.vel.y - 1.15 * dt);
      const drag = Math.max(0, 1 - 2.35 * dt);
      m.vel.x *= drag;
      m.vel.z *= drag;
      m.pos.x += (m.vel.x + Math.sin(m.wobblePhase) * 0.22) * dt;
      m.pos.y += m.vel.y * dt;
      m.pos.z += (m.vel.z + Math.cos(m.wobblePhase * 0.85) * 0.16) * dt;
      m.rot += m.rotSpeed * dt;

      const fadeIn = Math.min(1, ageFrac / 0.16);
      const fadeOut = Math.pow(Math.max(0, 1 - ageFrac), 1.45);
      this.mistPositions[i * 3] = m.pos.x;
      this.mistPositions[i * 3 + 1] = m.pos.y;
      this.mistPositions[i * 3 + 2] = m.pos.z;
      this.mistSizes[i] = THREE.MathUtils.lerp(m.startSize, m.endSize, Math.pow(ageFrac, 0.72));
      this.mistAlphas[i] = m.maxAlpha * fadeIn * fadeOut;
      this.mistRots[i] = m.rot;
    }
    if (mistDirty) {
      (this.mistGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
      (this.mistGeo.attributes.aSize as THREE.BufferAttribute).needsUpdate = true;
      (this.mistGeo.attributes.aAlpha as THREE.BufferAttribute).needsUpdate = true;
      (this.mistGeo.attributes.aRot as THREE.BufferAttribute).needsUpdate = true;
    }

    // 4. Celebratory golden stardust drifting up around the illuminated tree
    if (state.phase === 'lit_complete' && Math.random() < dt * 11) {
      this.tmpOrigin.set(
        treeAxisX + (Math.random() - 0.5) * 3.4,
        1.4 + Math.random() * 6.4,
        (Math.random() - 0.5) * 2.6,
      );
      this.spawnSparklesAt(this.tmpOrigin, 0.5, 1, 0);
    }

    let sparklesDirty = false;
    for (let i = 0; i < MAX_SPARKLES; i++) {
      const sp = this.sparkles[i];
      if (!sp || !sp.active) continue;
      sparklesDirty = true;
      sp.life += dt;
      if (sp.life >= sp.maxLife) {
        sp.active = false;
        this.sparklePositions[i * 3 + 1] = -50;
        continue;
      }
      sp.pos.addScaledVector(sp.vel, dt);
      sp.vel.x *= Math.max(0, 1 - 1.1 * dt);
      sp.vel.z *= Math.max(0, 1 - 1.1 * dt);
      this.sparklePositions[i * 3] = sp.pos.x;
      this.sparklePositions[i * 3 + 1] = sp.pos.y;
      this.sparklePositions[i * 3 + 2] = sp.pos.z;
    }
    if (sparklesDirty) {
      (this.sparkleGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    }
  }

  public dispose(): void {
    this.spriteTex.dispose();
    this.snowAtlasTex.dispose();
    this.snowMistTex.dispose();
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
  }

  private spawnFlakesFromSurfaceSamples(
    samples: readonly THREE.Vector3[],
    intensity: number,
    lateralSpeedX: number,
    swayRad: number,
    isStationaryBear: boolean,
    landmarks: GlbTreeAssembly['landmarks'],
  ): void {
    const count = Math.max(2, Math.round(2.5 + intensity * 6.5));
    for (let i = 0; i < count; i++) {
      const f = this.flakes[this.nextFlakeCursor];
      this.nextFlakeCursor = (this.nextFlakeCursor + 1) % MAX_FLAKES;
      const pt = samples[Math.floor(Math.random() * samples.length)];
      if (!f || !pt) continue;

      const swayed = applySwayToSamplePoint(pt, swayRad, isStationaryBear, landmarks, this.tmpSwayPt);
      const outX = swayed.x - landmarks.treeAxisX;
      const outZ = swayed.z - landmarks.treeAxisZ;
      const outLen = Math.hypot(outX, outZ) || 1;

      const rPick = Math.random();
      // Varied natural mix: cottony snow tufts (0), dendritic flakes (1), tumbling wisps (2), crisp glints (3)
      const variant = rPick < 0.34 ? 0 : rPick < 0.64 ? 2 : rPick < 0.86 ? 1 : 3;
      const sizeBase =
        variant === 0
          ? 0.22 + Math.random() * 0.22
          : variant === 2
            ? 0.18 + Math.random() * 0.18
            : variant === 1
              ? 0.15 + Math.random() * 0.14
              : 0.11 + Math.random() * 0.10;

      f.active = true;
      f.landed = false;
      f.life = 0;
      f.maxLife = 2.0 + Math.random() * 1.6;
      f.baseSize = sizeBase;
      f.variant = variant;
      f.rot = Math.random() * Math.PI * 2;
      f.rotSpeed = (Math.random() - 0.5) * 2.8;
      f.wobblePhase = Math.random() * Math.PI * 2;
      f.wobbleAmp = 0.24 + Math.random() * 0.34;

      f.pos.set(
        swayed.x + (outX / outLen) * 0.06 + (Math.random() - 0.5) * 0.16,
        swayed.y + 0.02 + Math.random() * 0.08,
        swayed.z + (outZ / outLen) * 0.06 + (Math.random() - 0.5) * 0.16,
      );
      f.vel.set(
        lateralSpeedX * (0.45 + Math.random() * 0.50) + (outX / outLen) * (0.28 + Math.random() * 0.52) + (Math.random() - 0.5) * 0.55,
        -0.06 + Math.random() * 0.42,
        (outZ / outLen) * (0.28 + Math.random() * 0.52) + 0.14 + Math.random() * 0.38,
      );
    }
  }

  private spawnMistFromSurfaceSamples(
    samples: readonly THREE.Vector3[],
    count: number,
    lateralSpeedX: number,
    swayRad: number,
    isStationaryBear: boolean,
    landmarks: GlbTreeAssembly['landmarks'],
  ): void {
    for (let i = 0; i < count; i++) {
      const m = this.mists[this.nextMistCursor];
      this.nextMistCursor = (this.nextMistCursor + 1) % MAX_MIST;
      const pt = samples[Math.floor(Math.random() * samples.length)];
      if (!m || !pt) continue;

      const swayed = applySwayToSamplePoint(pt, swayRad, isStationaryBear, landmarks, this.tmpSwayPt);
      const outX = swayed.x - landmarks.treeAxisX;
      const outZ = swayed.z - landmarks.treeAxisZ;
      const outLen = Math.hypot(outX, outZ) || 1;

      m.active = true;
      m.life = 0;
      m.maxLife = 1.35 + Math.random() * 1.05;
      m.startSize = 0.42 + Math.random() * 0.28;
      m.endSize = m.startSize * (1.85 + Math.random() * 0.65);
      m.rot = Math.random() * Math.PI * 2;
      m.rotSpeed = (Math.random() - 0.5) * 0.9;
      m.maxAlpha = 0.24 + Math.random() * 0.14;
      m.wobblePhase = Math.random() * Math.PI * 2;

      m.pos.set(
        swayed.x + (outX / outLen) * 0.10 + (Math.random() - 0.5) * 0.22,
        swayed.y + 0.03 + Math.random() * 0.08,
        swayed.z + (outZ / outLen) * 0.10 + (Math.random() - 0.5) * 0.22,
      );
      m.vel.set(
        lateralSpeedX * 0.35 + (outX / outLen) * (0.32 + Math.random() * 0.42),
        -0.08 + Math.random() * 0.18,
        (outZ / outLen) * (0.32 + Math.random() * 0.42) + 0.12,
      );
    }
  }

  private spawnLandingPuff(pos: THREE.Vector3): void {
    const m = this.mists[this.nextMistCursor];
    this.nextMistCursor = (this.nextMistCursor + 1) % MAX_MIST;
    if (!m) return;
    m.active = true;
    m.life = 0;
    m.maxLife = 0.72 + Math.random() * 0.4;
    m.startSize = 0.24;
    m.endSize = 0.72;
    m.rot = Math.random() * Math.PI * 2;
    m.rotSpeed = (Math.random() - 0.5) * 0.8;
    m.maxAlpha = 0.22;
    m.wobblePhase = Math.random() * Math.PI * 2;
    m.pos.set(pos.x, 0.12, pos.z);
    m.vel.set((Math.random() - 0.5) * 0.28, 0.14 + Math.random() * 0.12, (Math.random() - 0.5) * 0.28);
  }

  private spawnFlakesFromFallback(
    patchId: SnowPatchId,
    landmarks: GlbTreeAssembly['landmarks'],
    intensity: number,
    lateralSpeedX: number,
    swayRad: number,
  ): void {
    const isStationaryBear = patchId === 'bear_hat_box';
    const fallbackOrigin =
      isStationaryBear
        ? landmarks.bearCenter
        : patchId === 'star_cap'
          ? landmarks.starCenter
          : landmarks.signCenter;
    this.spawnFlakesFromSurfaceSamples(
      [fallbackOrigin],
      intensity,
      lateralSpeedX,
      swayRad,
      isStationaryBear,
      landmarks,
    );
  }

  private spawnSparklesAt(
    origin: THREE.Vector3,
    spread: number,
    count: number,
    lateralSpeedX: number,
  ): void {
    for (let i = 0; i < count; i++) {
      const sp = this.sparkles[this.nextSparkleCursor];
      this.nextSparkleCursor = (this.nextSparkleCursor + 1) % MAX_SPARKLES;
      if (!sp) continue;

      sp.active = true;
      sp.life = 0;
      sp.maxLife = 1.1 + Math.random() * 1.1;
      sp.pos.set(
        origin.x + (Math.random() - 0.5) * spread * 1.5,
        origin.y + (Math.random() - 0.5) * spread * 0.8,
        origin.z + (Math.random() - 0.5) * spread,
      );
      sp.vel.set(
        lateralSpeedX + (Math.random() - 0.5) * 0.8,
        0.65 + Math.random() * 1.15,
        (Math.random() - 0.5) * 0.75,
      );
    }
  }
}
