import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import type { SimulationEvent, TreeSimulationState } from '../engine/types';
import {
  loadGlbChristmasTreeAssembly,
  type GlbSceneAssetUrls,
  type GlbTreeAssembly,
} from './glbTreeLoader';
import { createHolidayMaterialPalette } from './materials';
import { ParticleSystem3D } from './particles3d';

export interface Render3DStats {
  readonly modelReady: boolean;
  readonly drawCalls: number;
  readonly triangles: number;
  readonly snappedBulbs: number;
  readonly snowSamples: number;
  readonly activeSnowClumps: number;
  readonly cameraAzimuthDeg: number;
}

const MAX_ORBIT_AZIMUTH = THREE.MathUtils.degToRad(45);
const MIN_ORBIT_ELEVATION = THREE.MathUtils.degToRad(-4);
const MAX_ORBIT_ELEVATION = THREE.MathUtils.degToRad(14);

const BLOOM_THRESHOLD = 1.28;
const BLOOM_STRENGTH_MAX = 0.28;
const BLOOM_RADIUS = 0.36;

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

    // LINEAR RGB values (OutputPass applies ACESFilmic + Linear->sRGB encoding)
    vec3 dayBottom = vec3(0.46, 0.54, 0.64);
    vec3 dayMid    = vec3(0.58, 0.66, 0.75);
    vec3 dayTop    = vec3(0.34, 0.44, 0.58);
    vec3 daySky = mix(dayBottom, dayMid, smoothstep(0.32, 0.58, h));
    daySky = mix(daySky, dayTop, smoothstep(0.58, 0.92, h));

    vec3 duskBottom = vec3(0.06, 0.11, 0.21);
    vec3 duskMid    = vec3(0.11, 0.19, 0.34);
    vec3 duskTop    = vec3(0.03, 0.06, 0.15);
    vec3 duskSky = mix(duskBottom, duskMid, smoothstep(0.30, 0.56, h));
    duskSky = mix(duskSky, duskTop, smoothstep(0.56, 0.90, h));

    // Deep velvety midnight sapphire-indigo night (pure cool-blue, zero dusty plum cast)
    vec3 nightBottom = vec3(0.0022, 0.0065, 0.024);
    vec3 nightMid    = vec3(0.0045, 0.0125, 0.046);
    vec3 nightTop    = vec3(0.0010, 0.0032, 0.015);
    vec3 nightSky = mix(nightBottom, nightMid, smoothstep(0.28, 0.54, h));
    nightSky = mix(nightSky, nightTop, smoothstep(0.54, 0.90, h));

    vec3 col = mix(daySky, duskSky, smoothstep(0.0, 0.28, uNight));
    col = mix(col, nightSky, smoothstep(0.20, 1.0, uNight));

    float horizonGlow = exp(-pow((h - 0.45) * 5.8, 2.0));
    col += vec3(0.022, 0.013, 0.004) * horizonGlow * uLight;

    gl_FragColor = vec4(col, 1.0);
  }
`;

export class ChristmasTree3DStage {
  private readonly container: HTMLElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly composer: EffectComposer;
  private readonly bloomPass: UnrealBloomPass;
  private readonly envTarget: THREE.WebGLRenderTarget;

  private readonly palette = createHolidayMaterialPalette();
  private readonly particles = new ParticleSystem3D();
  private assembly: GlbTreeAssembly | null = null;

  private readonly skyUniforms = {
    uNight: { value: 0 },
    uLight: { value: 0 },
  };
  private readonly skyGeo: THREE.SphereGeometry;
  private readonly skyMat: THREE.ShaderMaterial;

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
  private customCameraFocus: { readonly target: THREE.Vector3; readonly distance: number } | null =
    null;
  private parallaxX = 0;
  private parallaxY = 0;
  private readonly onOrbitUsed: () => void;
  private hasOrbitedOnce = false;

  // Responsive framing & true pre-composer draw stats
  private cameraDistance = 18.2;
  private lookTarget = new THREE.Vector3(0.0, 2.85, 0.0);
  private lastSceneDrawCalls = 0;
  private lastSceneTriangles = 0;

  private readonly isMobile: boolean;

  constructor(container: HTMLElement, onOrbitUsed: () => void, isMobile = false) {
    this.container = container;
    this.onOrbitUsed = onOrbitUsed;
    this.isMobile = isMobile;

    this.renderer = new THREE.WebGLRenderer({
      antialias: !isMobile,
      powerPreference: 'high-performance',
      alpha: false,
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isMobile ? 1.5 : 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.className = 'webgl-stage-canvas';
    this.container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const roomEnv = new RoomEnvironment();
    this.envTarget = pmrem.fromScene(roomEnv, 0.04);
    this.scene.environment = this.envTarget.texture;
    this.scene.environmentIntensity = 0.68;
    roomEnv.dispose();
    pmrem.dispose();

    this.camera = new THREE.PerspectiveCamera(36, 1, 0.2, 90);

    this.skyGeo = new THREE.SphereGeometry(48, 32, 24);
    this.skyMat = new THREE.ShaderMaterial({
      uniforms: this.skyUniforms,
      vertexShader: SKY_VERTEX_SHADER,
      fragmentShader: SKY_FRAGMENT_SHADER,
      side: THREE.BackSide,
      depthWrite: false,
    });
    this.scene.add(new THREE.Mesh(this.skyGeo, this.skyMat));

    this.hemiLight = new THREE.HemisphereLight('#eef5ff', '#98abc0', 1.28);
    this.scene.add(this.hemiLight);

    this.keyDirLight = new THREE.DirectionalLight('#fffaf2', 1.65);
    this.keyDirLight.position.set(6.5, 12.5, 8.5);
    this.keyDirLight.castShadow = true;
    const shadowSize = isMobile ? 512 : 1024;
    this.keyDirLight.shadow.mapSize.set(shadowSize, shadowSize);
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

    this.rimDirLight = new THREE.DirectionalLight('#b9d4ff', 0.48);
    this.rimDirLight.position.set(-7.5, 6.2, -5.8);
    this.scene.add(this.rimDirLight);

    this.scene.add(this.particles.group);

    const width = Math.max(1, window.innerWidth);
    const height = Math.max(1, window.innerHeight);
    const rt = new THREE.WebGLRenderTarget(width, height, {
      type: THREE.HalfFloatType,
      samples: isMobile ? 0 : 4,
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
      BLOOM_RADIUS,
      BLOOM_THRESHOLD,
    );
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(new OutputPass());

    this.bindOrbitControls();
    this.resize();
  }

  public async loadModel(
    assets: GlbSceneAssetUrls,
    onProgress?: (fraction: number) => void,
  ): Promise<void> {
    const loaded = await loadGlbChristmasTreeAssembly(assets, this.palette, onProgress);
    if (this.assembly) {
      this.scene.remove(this.assembly.root);
      this.assembly.dispose();
    }
    this.assembly = loaded;
    this.scene.add(loaded.root);
  }

  public resize(): void {
    const width = Math.max(1, window.innerWidth);
    const height = Math.max(1, window.innerHeight);
    const aspect = width / height;

    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();

    if (aspect < 0.72) {
      this.cameraDistance = Math.min(24.5, 13.0 / Math.max(0.42, aspect));
      this.lookTarget.set(0.0, 2.75, 0.0);
    } else if (aspect < 1.15) {
      this.cameraDistance = 20.2;
      this.lookTarget.set(0.0, 2.55, 0.0);
    } else {
      this.cameraDistance = 19.3;
      this.lookTarget.set(0.0, 2.52, 0.0);
    }

    this.renderer.setSize(width, height);
    this.composer.setSize(width, height);
    const bloomScale = this.isMobile ? 0.5 : 1;
    this.bloomPass.resolution.set(
      Math.max(1, Math.round(width * bloomScale)),
      Math.max(1, Math.round(height * bloomScale)),
    );
  }

  public resetParticles(): void {
    this.particles.reset();
  }

  public ingestEvents(events: readonly SimulationEvent[]): void {
    if (events.length === 0 || !this.assembly) return;
    this.particles.ingestEvents(events, this.assembly);
  }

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

  public setCameraFocusPreset(preset: 'giant-bear' | 'arch-bear'): void {
    this.orbitLockedForInspection = true;
    this.targetAzimuth = 0;
    this.currentAzimuth = 0;
    this.targetElevation = THREE.MathUtils.degToRad(3.5);
    this.currentElevation = THREE.MathUtils.degToRad(3.5);
    if (preset === 'giant-bear') {
      this.customCameraFocus = {
        target: new THREE.Vector3(1.68, 1.48, 1.02),
        distance: 3.1,
      };
    } else {
      this.customCameraFocus = {
        target: new THREE.Vector3(-0.79, 0.62, 1.4),
        distance: 2.75,
      };
    }
  }

  public getRenderStats(): Render3DStats {
    return {
      modelReady: this.assembly !== null,
      drawCalls: this.lastSceneDrawCalls || this.renderer.info.render.calls,
      triangles: this.lastSceneTriangles || this.assembly?.stats.totalTriangles || 0,
      snappedBulbs: this.assembly?.stats.snappedBulbCount ?? 0,
      snowSamples: this.assembly?.stats.snowSampleCount ?? 0,
      activeSnowClumps: this.particles.getActiveClumpCount(),
      cameraAzimuthDeg: Number(THREE.MathUtils.radToDeg(this.currentAzimuth).toFixed(1)),
    };
  }

  public render(dt: number, state: TreeSimulationState): void {
    const t = state.elapsedTime;
    const night = state.skyNightProgress;
    const { garland, marquee, pavilion, star } = state.lights;

    if (this.assembly) {
      const a = this.assembly;
      const swayRad = THREE.MathUtils.degToRad(state.swayAngle);
      const bearRad = THREE.MathUtils.degToRad(state.bearSwayAngle);

      // 1. Update shared GLSL shader uniforms (elastic 3D bend + world-normal snow + texture bulbs)
      a.uniforms.uSwayRad.value = swayRad;
      a.uniforms.uBearSwayRad.value = bearRad;
      a.uniforms.uSnowCover.value = state.snowRemaining;
      a.uniforms.uLightGarland.value = garland;
      a.uniforms.uLightMarquee.value = marquee;
      a.uniforms.uLightPavilion.value = pavilion;
      a.uniforms.uLightStar.value = star;
      a.uniforms.uTime.value = t;

      const twinkleA = 0.88 + 0.12 * Math.sin(t * 3.1);
      const twinkleB = 0.91 + 0.09 * Math.sin(t * 2.3 + 1.1);
      const twinkleStar = 0.86 + 0.14 * Math.sin(t * 2.8);

      // 2. Layer 1: Independent sculpted 3D HappyChristmas_3D lettering glow (crisp luminous ivory-gold!)
      if (a.textFrontMaterial) {
        a.textFrontMaterial.emissiveIntensity = (0.04 + marquee * 1.28) * twinkleB;
      }
      if (a.textSideMaterial) {
        a.textSideMaterial.emissiveIntensity = (0.02 + marquee * 0.62) * twinkleB;
      }

      // 3. Layer 3: Distinct warm golden-amber jewel bulbs + cozy 3D point lights + crowning starbeams
      a.snappedGarlandBulbsMat.emissiveIntensity = garland * 1.95 * twinkleA;
      a.snappedMarqueeBulbsMat.emissiveIntensity = marquee * 2.15 * twinkleB;

      a.archPointLight.intensity = pavilion * 2.35 * twinkleB;
      const combinedWarmth = garland * 0.18 + marquee * 0.48 + pavilion * 0.34;
      a.treeWarmFillLight.intensity = combinedWarmth * 2.15;
      a.starPointLight.intensity = star * 2.8 * twinkleStar;

      // Sync star halo rays to exact swaying star apex
      const starBendAngle = -swayRad * 0.92;
      const sc = a.landmarks.starCenter;
      const rx = sc.x - a.landmarks.treeAxisX;
      const ry = sc.y;
      a.starHaloGroup.position.set(
        a.landmarks.treeAxisX + rx * Math.cos(starBendAngle) - ry * Math.sin(starBendAngle),
        rx * Math.sin(starBendAngle) + ry * Math.cos(starBendAngle),
        sc.z,
      );
      a.starHaloGroup.rotation.z = Math.sin(t * 0.75) * 0.14;
      a.starHaloGroup.scale.setScalar(0.5 + star * 0.56 * twinkleStar);
      a.starHaloGroup.traverse((child) => {
        if (child instanceof THREE.Mesh && child.material instanceof THREE.MeshBasicMaterial) {
          child.material.opacity = star * 0.58 * twinkleStar;
        }
      });
    }

    // 4. Atmospheric Sky Dome, Ambient Environment & HDR Bloom Strength
    this.skyUniforms.uNight.value = night;
    this.skyUniforms.uLight.value = state.lightCharge;

    this.hemiLight.color.lerpColors(this.daySkyColor, this.nightSkyColor, night);
    this.hemiLight.groundColor.lerpColors(this.dayGroundColor, this.nightGroundColor, night);
    this.hemiLight.intensity = THREE.MathUtils.lerp(1.32, 0.34, night);

    this.keyDirLight.color.lerpColors(this.dayKeyColor, this.nightKeyColor, night);
    this.keyDirLight.intensity = THREE.MathUtils.lerp(1.68, 0.38, night);

    this.rimDirLight.intensity = THREE.MathUtils.lerp(0.5, 0.74, night);
    this.scene.environmentIntensity = THREE.MathUtils.lerp(0.68, 0.24, night);

    this.bloomPass.strength = state.lightCharge * BLOOM_STRENGTH_MAX;

    // 5. Update 3D Particle System
    this.particles.update(dt, state, this.assembly?.landmarks.treeAxisX ?? -0.88);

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
    const activeTarget = this.customCameraFocus?.target ?? this.lookTarget;
    const activeDist = this.customCameraFocus?.distance ?? this.cameraDistance;
    const horizDist = Math.cos(el) * activeDist;

    this.camera.position.set(
      activeTarget.x + Math.sin(az) * horizDist,
      activeTarget.y + Math.sin(el) * activeDist + (this.customCameraFocus ? 0.12 : 0.5),
      activeTarget.z + Math.cos(az) * horizDist,
    );
    this.camera.lookAt(activeTarget);

    // 7. Render HDR Scene + Selective Bloom + ACES Output
    this.composer.render();
  }

  public dispose(): void {
    this.assembly?.dispose();
    this.palette.dispose();
    this.particles.dispose();
    this.skyGeo.dispose();
    this.skyMat.dispose();
    this.envTarget.dispose();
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
