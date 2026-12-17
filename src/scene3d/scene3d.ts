import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import type { SimulationEvent, TreeSimulationState } from '../engine/types';
import { createHolidayMaterialPalette } from './materials';
import { ParticleSystem3D } from './particles3d';
import {
  BALANCED_3D_QUALITY,
  buildChristmasTree3DAssembly,
  type Scene3DQualityConfig,
  type Tree3DAssembly,
} from './treeParts';

export interface Render3DStats {
  readonly drawCalls: number;
  readonly triangles: number;
  readonly foliageInstances: number;
  readonly bulbInstances: number;
  readonly activeSnowClumps: number;
  readonly cameraAzimuthDeg: number;
}

const MAX_ORBIT_AZIMUTH = THREE.MathUtils.degToRad(45);
const MIN_ORBIT_ELEVATION = THREE.MathUtils.degToRad(-4);
const MAX_ORBIT_ELEVATION = THREE.MathUtils.degToRad(14);

const SKY_VERTEX_SHADER = /* glsl */ `
  varying vec3 vWorldDir;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldDir = normalize(position);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const SKY_FRAGMENT_SHADER = /* glsl */ `
  uniform float uNight;
  uniform float uLight;
  varying vec3 vWorldDir;

  void main() {
    float h = clamp(vWorldDir.y * 0.5 + 0.5, 0.0, 1.0);

    // LINEAR RGB values (OutputPass applies ACESFilmic + Linear->sRGB encoding!)
    // Crisp winter overcast daylight (maps to cool porcelain grey-blue in sRGB)
    vec3 dayBottom = vec3(0.46, 0.54, 0.64);
    vec3 dayMid    = vec3(0.58, 0.66, 0.75);
    vec3 dayTop    = vec3(0.34, 0.44, 0.58);
    vec3 daySky = mix(dayBottom, dayMid, smoothstep(0.32, 0.58, h));
    daySky = mix(daySky, dayTop, smoothstep(0.58, 0.92, h));

    // Crisp winter twilight transition
    vec3 duskBottom = vec3(0.06, 0.11, 0.21);
    vec3 duskMid    = vec3(0.11, 0.19, 0.34);
    vec3 duskTop    = vec3(0.03, 0.06, 0.15);
    vec3 duskSky = mix(duskBottom, duskMid, smoothstep(0.30, 0.56, h));
    duskSky = mix(duskSky, duskTop, smoothstep(0.56, 0.90, h));

    // Deep velvety starry midnight indigo (maps to rich dark #060d20 -> #102044 in sRGB)
    vec3 nightBottom = vec3(0.004, 0.008, 0.024);
    vec3 nightMid    = vec3(0.008, 0.017, 0.048);
    vec3 nightTop    = vec3(0.0018, 0.004, 0.014);
    vec3 nightSky = mix(nightBottom, nightMid, smoothstep(0.28, 0.54, h));
    nightSky = mix(nightSky, nightTop, smoothstep(0.54, 0.90, h));

    vec3 col = mix(daySky, duskSky, smoothstep(0.0, 0.28, uNight));
    col = mix(col, nightSky, smoothstep(0.20, 1.0, uNight));

    // Subtle warm golden holiday bounce low behind the tree at night
    float horizonGlow = exp(-pow((h - 0.46) * 4.8, 2.0));
    col += vec3(0.055, 0.026, 0.007) * horizonGlow * uLight;

    gl_FragColor = vec4(col, 1.0);
  }
`;

export class ChristmasTree3DStage {
  private readonly container: HTMLElement;
  private readonly quality: Scene3DQualityConfig;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly composer: EffectComposer;
  private readonly bloomPass: UnrealBloomPass;
  private readonly envTarget: THREE.WebGLRenderTarget;

  private readonly palette = createHolidayMaterialPalette();
  private readonly assembly: Tree3DAssembly;
  private readonly particles = new ParticleSystem3D();

  private readonly skyUniforms = {
    uNight: { value: 0 },
    uLight: { value: 0 },
  };
  private readonly skyGeo: THREE.SphereGeometry;
  private readonly skyMat: THREE.ShaderMaterial;

  // Dynamic lighting rig (interpolates cleanly from overcast winter daylight -> warm holiday night)
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly keyDirLight: THREE.DirectionalLight;
  private readonly rimDirLight: THREE.DirectionalLight;

  private readonly daySkyColor = new THREE.Color('#eef5ff');
  private readonly nightSkyColor = new THREE.Color('#273d6e');
  private readonly dayGroundColor = new THREE.Color('#98abc0');
  private readonly nightGroundColor = new THREE.Color('#191722');
  private readonly dayKeyColor = new THREE.Color('#fffaf2');
  private readonly nightKeyColor = new THREE.Color('#7aa2e8');

  // Interactive ±45° smooth orbit with gentle spring return
  private targetAzimuth = 0;
  private currentAzimuth = 0;
  private targetElevation = THREE.MathUtils.degToRad(3.5);
  private currentElevation = THREE.MathUtils.degToRad(3.5);
  private orbitDragging = false;
  private orbitPointerId: number | null = null;
  private lastOrbitX = 0;
  private lastOrbitY = 0;
  private idleSinceOrbitSec = 0;
  private orbitLockedForInspection = false;
  private parallaxX = 0;
  private parallaxY = 0;
  private readonly onOrbitUsed: () => void;
  private hasOrbitedOnce = false;

  // Responsive framing & true pre-composer draw stats
  private cameraDistance = 17.6;
  private lookTarget = new THREE.Vector3(0.42, 3.05, 0.25);
  private lastSceneDrawCalls = 0;
  private lastSceneTriangles = 0;

  constructor(
    container: HTMLElement,
    onOrbitUsed: () => void,
    quality: Scene3DQualityConfig = BALANCED_3D_QUALITY,
  ) {
    this.container = container;
    this.quality = quality;
    this.onOrbitUsed = onOrbitUsed;

    // 1. WebGL2 Renderer with ACESFilmic tone mapping & soft shadows
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
      alpha: false,
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.className = 'webgl-stage-canvas';
    this.container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();

    // 2. Procedural Studio Environment Map (makes metallic gold & glossy baubles shine cleanly offline!)
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const roomEnv = new RoomEnvironment();
    this.envTarget = pmrem.fromScene(roomEnv, 0.04);
    this.scene.environment = this.envTarget.texture;
    this.scene.environmentIntensity = 0.72;
    roomEnv.dispose();
    pmrem.dispose();

    // 3. Camera
    this.camera = new THREE.PerspectiveCamera(37, 1, 0.2, 90);

    // 4. Procedural Atmospheric Sky Dome
    this.skyGeo = new THREE.SphereGeometry(48, 32, 24);
    this.skyMat = new THREE.ShaderMaterial({
      uniforms: this.skyUniforms,
      vertexShader: SKY_VERTEX_SHADER,
      fragmentShader: SKY_FRAGMENT_SHADER,
      side: THREE.BackSide,
      depthWrite: false,
    });
    this.scene.add(new THREE.Mesh(this.skyGeo, this.skyMat));

    // 5. Dynamic Lighting Rig
    this.hemiLight = new THREE.HemisphereLight('#eef5ff', '#98abc0', 1.35);
    this.scene.add(this.hemiLight);

    this.keyDirLight = new THREE.DirectionalLight('#fffaf2', 1.75);
    this.keyDirLight.position.set(6.5, 12.5, 8.5);
    this.keyDirLight.castShadow = true;
    this.keyDirLight.shadow.mapSize.set(quality.shadowMapSize, quality.shadowMapSize);
    this.keyDirLight.shadow.camera.near = 2;
    this.keyDirLight.shadow.camera.far = 30;
    const d = 6.2;
    this.keyDirLight.shadow.camera.left = -d;
    this.keyDirLight.shadow.camera.right = d;
    this.keyDirLight.shadow.camera.top = 9.5;
    this.keyDirLight.shadow.camera.bottom = -2.2;
    this.keyDirLight.shadow.bias = -0.0005;
    this.keyDirLight.shadow.normalBias = 0.025;
    this.scene.add(this.keyDirLight);

    this.rimDirLight = new THREE.DirectionalLight('#b9d4ff', 0.55);
    this.rimDirLight.position.set(-7.5, 6.2, -5.8);
    this.scene.add(this.rimDirLight);

    // 6. Build 3D Kerry Christmas Tree & Giant Bear Diorama + 3D Particle System
    this.assembly = buildChristmasTree3DAssembly(this.palette, quality);
    this.scene.add(this.assembly.root);
    this.scene.add(this.particles.group);

    // 7. HDR HalfFloat EffectComposer with Selective UnrealBloomPass + OutputPass
    const width = Math.max(1, window.innerWidth);
    const height = Math.max(1, window.innerHeight);
    const rt = new THREE.WebGLRenderTarget(width, height, {
      type: THREE.HalfFloatType,
      samples: 4,
    });
    this.composer = new EffectComposer(this.renderer, rt);
    const renderPass = new RenderPass(this.scene, this.camera);
    const origRender = renderPass.render.bind(renderPass);
    renderPass.render = (renderer, writeBuffer, readBuffer, deltaTime, maskActive) => {
      origRender(renderer, writeBuffer, readBuffer, deltaTime, maskActive);
      this.lastSceneDrawCalls = renderer.info.render.calls;
      this.lastSceneTriangles = renderer.info.render.triangles;
    };
    this.composer.addPass(renderPass);
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(width, height),
      0.0,
      quality.bloomRadius,
      quality.bloomThreshold,
    );
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(new OutputPass());

    this.bindOrbitControls();
    this.resize();
  }

  public resize(): void {
    const width = Math.max(1, window.innerWidth);
    const height = Math.max(1, window.innerHeight);
    const aspect = width / height;

    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();

    // Responsive framing: leave generous sky above the 8-point star AND float the NOËL 2026 plinth cleanly above #control-dock!
    if (aspect < 0.72) {
      this.cameraDistance = Math.min(24.5, 13.4 / Math.max(0.42, aspect));
      this.lookTarget.set(0.44, 2.75, 0.24);
    } else if (aspect < 1.15) {
      this.cameraDistance = 19.6;
      this.lookTarget.set(0.42, 2.78, 0.24);
    } else {
      this.cameraDistance = 18.6;
      this.lookTarget.set(0.4, 2.82, 0.24);
    }

    this.renderer.setSize(width, height);
    this.composer.setSize(width, height);
    this.bloomPass.resolution.set(width, height);
  }

  public resetParticles(): void {
    this.particles.reset();
  }

  public ingestEvents(events: readonly SimulationEvent[]): void {
    if (events.length === 0) return;
    this.particles.ingestEvents(events, this.assembly.snowPatches);
  }

  /**
   * Optional programmatic orbit helper for inspecting side-angle 3D geometry.
   * Passing `lock = true` holds the angle without auto-centering until released or dragged.
   */
  public setCameraOrbitDeg(azimuthDeg: number, elevationDeg = 4, lock = false): void {
    this.orbitLockedForInspection = lock;
    this.targetAzimuth = THREE.MathUtils.clamp(
      THREE.MathUtils.degToRad(azimuthDeg),
      -MAX_ORBIT_AZIMUTH,
      MAX_ORBIT_AZIMUTH,
    );
    this.targetElevation = THREE.MathUtils.clamp(
      THREE.MathUtils.degToRad(elevationDeg),
      MIN_ORBIT_ELEVATION,
      MAX_ORBIT_ELEVATION,
    );
    this.currentAzimuth = this.targetAzimuth;
    this.currentElevation = this.targetElevation;
    this.idleSinceOrbitSec = 0;
  }

  public getRenderStats(): Render3DStats {
    return {
      drawCalls: this.lastSceneDrawCalls || this.renderer.info.render.calls,
      triangles: this.lastSceneTriangles || this.renderer.info.render.triangles,
      foliageInstances: this.assembly.foliageInstanceCount,
      bulbInstances: this.assembly.bulbInstanceCount,
      activeSnowClumps: this.particles.getActiveClumpCount(),
      cameraAzimuthDeg: Number(THREE.MathUtils.radToDeg(this.currentAzimuth).toFixed(1)),
    };
  }

  public render(dt: number, state: TreeSimulationState): void {
    const t = state.elapsedTime;
    const night = state.skyNightProgress;
    const { garland, marquee, pavilion, star } = state.lights;

    // 1. Articulated 3D Elastic Tree Sway + Sympathetic Giant Bear Bob
    const swayRad = THREE.MathUtils.degToRad(state.swayAngle);
    const bearRad = THREE.MathUtils.degToRad(state.bearSwayAngle);
    this.assembly.baseGroup.rotation.z = -swayRad * 0.04;
    this.assembly.midTreeGroup.rotation.z = -swayRad * 0.56;
    this.assembly.midTreeGroup.rotation.y = swayRad * 0.18; // subtle kinetic 3D twist!
    this.assembly.upperTreeGroup.rotation.z = -swayRad * 0.44;
    this.assembly.bearUpperGroup.rotation.z = -bearRad * 0.82;
    this.assembly.bearUpperGroup.rotation.x = Math.abs(bearRad) * 0.14;

    // 2. Sculpted 3D Snow Patches (shrink, flatten, and slump downward as snow sheds!)
    for (const patch of state.snowPatches) {
      const handle = this.assembly.snowPatches.get(patch.id);
      if (!handle) continue;
      if (patch.cover <= 0.005) {
        handle.group.visible = false;
      } else {
        handle.group.visible = true;
        const sXZ = 0.38 + patch.cover * 0.62;
        const sY = 0.16 + patch.cover * 0.84;
        handle.group.scale.set(sXZ, sY, sXZ);
        handle.group.position.set(
          handle.basePosition.x,
          handle.basePosition.y - patch.slumpOffset * 0.012,
          handle.basePosition.z,
        );
      }
    }

    // 3. Staged Four-Circuit HDR Emissive Illumination + Real 3D Lights
    const twinkleA = 0.88 + 0.12 * Math.sin(t * 3.1);
    const twinkleB = 0.91 + 0.09 * Math.sin(t * 2.3 + 1.1);
    const twinkleStar = 0.86 + 0.14 * Math.sin(t * 2.8);

    // Circuit 1: Tree micro fairy lights
    this.palette.fairyBulb.emissiveIntensity = garland * 2.5 * twinkleA;

    // Circuit 2: Double marquee bulb rings + razor-crisp curved Happy Christmas glowing script + gold diamond sheen
    this.palette.marqueeBulb.emissiveIntensity = marquee * 2.75 * twinkleB;
    this.assembly.signMaterial.emissiveIntensity = marquee * 1.62 * twinkleB;
    this.palette.diamondMedallionGold.emissiveIntensity = (garland * 0.22 + marquee * 0.55) * twinkleB;

    // Circuit 3: Soft warm archway spotlight (no bleached forehead hotspot), GIFT FOR YOU banners & starburst wands
    this.assembly.archPointLight.intensity = pavilion * 3.1 * twinkleB;
    this.assembly.giftBannerMaterial.emissiveIntensity = pavilion * 1.35;
    this.assembly.leftWingBannerMaterial.emissiveIntensity = pavilion * 1.05;
    this.assembly.rightWingBannerMaterial.emissiveIntensity = pavilion * 1.05;
    this.palette.wandStarMat.emissiveIntensity = pavilion * 2.45 * twinkleA;

    // Warm frontal fill illuminating pine boughs, snow cobblestones, and giant bear from the lit tree
    const combinedWarmth = garland * 0.15 + marquee * 0.5 + pavilion * 0.35;
    this.assembly.treeWarmFillLight.intensity = combinedWarmth * 3.1;

    // Circuit 4: Crowning 8-pointed Bethlehem star radiance & rotating light beams
    this.palette.brightStarGold.emissiveIntensity = star * 2.75 * twinkleStar;
    this.assembly.starPointLight.intensity = star * 3.4 * twinkleStar;
    this.assembly.starHaloGroup.rotation.z = Math.sin(t * 0.75) * 0.14;
    this.assembly.starHaloGroup.scale.setScalar(0.5 + star * 0.55 * twinkleStar);
    this.assembly.starHaloGroup.traverse((child) => {
      if (child instanceof THREE.Mesh && child.material instanceof THREE.MeshBasicMaterial) {
        child.material.opacity = star * 0.58 * twinkleStar;
      }
    });

    // 4. Atmospheric Sky Dome, Ambient Environment & HDR Bloom Strength
    this.skyUniforms.uNight.value = night;
    this.skyUniforms.uLight.value = state.lightCharge;

    this.hemiLight.color.lerpColors(this.daySkyColor, this.nightSkyColor, night);
    this.hemiLight.groundColor.lerpColors(this.dayGroundColor, this.nightGroundColor, night);
    this.hemiLight.intensity = THREE.MathUtils.lerp(1.28, 0.32, night);

    this.keyDirLight.color.lerpColors(this.dayKeyColor, this.nightKeyColor, night);
    this.keyDirLight.intensity = THREE.MathUtils.lerp(1.65, 0.36, night);

    this.rimDirLight.intensity = THREE.MathUtils.lerp(0.48, 0.72, night);
    this.scene.environmentIntensity = THREE.MathUtils.lerp(0.68, 0.24, night);

    // Keep Bloom at 0 in bright snowy daylight; smoothly lift to warm holiday halo as lights charge!
    this.bloomPass.strength = state.lightCharge * this.quality.bloomStrengthMax;

    // 5. Update 3D Particle System (snowfall, shaken 3D clumps, stars, bokeh, stardust)
    this.particles.update(dt, state);

    // 6. Smooth ±45° Orbit Camera with Gentle Spring Return & Subtle Parallax
    if (!this.orbitDragging && !this.orbitLockedForInspection) {
      this.idleSinceOrbitSec += dt;
      if (this.idleSinceOrbitSec > 1.35) {
        const homeElev = THREE.MathUtils.degToRad(3.5);
        this.targetAzimuth += (0 - this.targetAzimuth) * Math.min(1, dt * 1.45);
        this.targetElevation += (homeElev - this.targetElevation) * Math.min(1, dt * 1.45);
      }
    }

    const damping = Math.min(1, dt * 8.5);
    this.currentAzimuth += (this.targetAzimuth - this.currentAzimuth) * damping;
    this.currentElevation += (this.targetElevation - this.currentElevation) * damping;

    const az = this.currentAzimuth + (this.orbitLockedForInspection ? 0 : this.parallaxX * 0.045);
    const el = this.currentElevation + (this.orbitLockedForInspection ? 0 : this.parallaxY * 0.025);
    const horizDist = Math.cos(el) * this.cameraDistance;

    this.camera.position.set(
      this.lookTarget.x + Math.sin(az) * horizDist,
      this.lookTarget.y + Math.sin(el) * this.cameraDistance + 0.5,
      this.lookTarget.z + Math.cos(az) * horizDist,
    );
    this.camera.lookAt(this.lookTarget);

    // 7. Render HDR Scene + Selective Bloom + ACES Output
    this.composer.render();
  }

  public dispose(): void {
    this.palette.dispose();
    this.particles.dispose();
    this.skyGeo.dispose();
    this.skyMat.dispose();
    this.envTarget.dispose();
    for (const g of this.assembly.disposableResources.geometries) g.dispose();
    for (const m of this.assembly.disposableResources.materials) m.dispose();
    for (const t of this.assembly.disposableResources.textures) t.dispose();
    this.composer.dispose();
    this.renderer.dispose();
  }

  private bindOrbitControls(): void {
    const dom = this.renderer.domElement;

    dom.addEventListener('pointerdown', (e: PointerEvent) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      this.orbitDragging = true;
      this.orbitLockedForInspection = false;
      this.orbitPointerId = e.pointerId;
      this.lastOrbitX = e.clientX;
      this.lastOrbitY = e.clientY;
      this.idleSinceOrbitSec = 0;
      dom.classList.add('is-grabbing');
      try {
        dom.setPointerCapture(e.pointerId);
      } catch {
        // Ignore in synthetic test environments
      }
    });

    dom.addEventListener('pointermove', (e: PointerEvent) => {
      if (this.orbitDragging) {
        if (this.orbitPointerId !== null && e.pointerId !== this.orbitPointerId) return;
        const dx = e.clientX - this.lastOrbitX;
        const dy = e.clientY - this.lastOrbitY;
        this.lastOrbitX = e.clientX;
        this.lastOrbitY = e.clientY;
        this.idleSinceOrbitSec = 0;

        this.targetAzimuth = THREE.MathUtils.clamp(
          this.targetAzimuth - dx * 0.0062,
          -MAX_ORBIT_AZIMUTH,
          MAX_ORBIT_AZIMUTH,
        );
        this.targetElevation = THREE.MathUtils.clamp(
          this.targetElevation + dy * 0.0038,
          MIN_ORBIT_ELEVATION,
          MAX_ORBIT_ELEVATION,
        );

        if (!this.hasOrbitedOnce && Math.abs(dx) + Math.abs(dy) > 6) {
          this.hasOrbitedOnce = true;
          this.onOrbitUsed();
        }
      } else if (e.pointerType === 'mouse') {
        const nx = (e.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
        const ny = (e.clientY / Math.max(1, window.innerHeight)) * 2 - 1;
        this.parallaxX = nx;
        this.parallaxY = -ny;
      }
    });

    const release = (e: PointerEvent): void => {
      if (!this.orbitDragging) return;
      if (this.orbitPointerId !== null && e.pointerId !== this.orbitPointerId) return;
      this.orbitDragging = false;
      this.orbitPointerId = null;
      dom.classList.remove('is-grabbing');
      try {
        if (dom.hasPointerCapture(e.pointerId)) {
          dom.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore
      }
    };

    dom.addEventListener('pointerup', release);
    dom.addEventListener('pointercancel', release);
  }
}
