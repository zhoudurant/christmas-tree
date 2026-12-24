import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import type { SimulationEvent, TreeSimulationState } from '../engine/types';
import {
  applyScreenPanDelta,
  clampPanVector,
  createInitialCameraRigState,
  MAX_ORBIT_AZIMUTH,
  MAX_ORBIT_ELEVATION,
  MAX_ZOOM_SCALE,
  MIN_ORBIT_ELEVATION,
  MIN_ZOOM_SCALE,
  resetCameraRigToHome,
  resolvePointerDragMode,
  shouldIgnoreSpacePanTarget,
  shouldSuppressAutoHomeAndParallax,
  stepCameraRig,
  type CameraDragMode,
  type CameraRigState,
  type SpaceKeyTargetLike,
} from './cameraControls';
import {
  loadGlbChristmasTreeAssembly,
  type GlbSceneAssetUrls,
  type GlbTreeAssembly,
} from './glbTreeLoader';
import { createHolidayMaterialPalette } from './materials';
import {
  NEBULA_SINGULARITY_CENTER,
  NebulaChristmasTree3D,
  type NebulaGestureFieldInput,
  type NebulaShapeId,
} from './nebulaTree3d';
import { ParticleSystem3D } from './particles3d';
import { createSnowCrystal3D, type SnowCrystal3D } from './snowflakeCrystal';

export interface Render3DStats {
  readonly modelReady: boolean;
  readonly drawCalls: number;
  readonly triangles: number;
  readonly snappedBulbs: number;
  readonly snowSamples: number;
  readonly activeSnowClumps: number;
  readonly nebulaParticles: number;
  readonly proceduralBuildMs: number;
  readonly cameraAzimuthDeg: number;
  readonly cameraZoomScale: number;
  readonly cameraPanX: number;
  readonly cameraPanY: number;
  readonly cameraPanZ: number;
}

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
  uniform float uNebula;
  varying vec3 vWorldDir;

  void main() {
    float h = clamp(vWorldDir.y * 0.5 + 0.5, 0.0, 1.0);

    // LINEAR RGB values (OutputPass applies ACESFilmic + Linear->sRGB encoding)
    // Initial snow-covered deep blue winter night
    vec3 dayBottom = vec3(0.016, 0.036, 0.088);
    vec3 dayMid    = vec3(0.022, 0.050, 0.118);
    vec3 dayTop    = vec3(0.008, 0.020, 0.058);
    vec3 daySky = mix(dayBottom, dayMid, smoothstep(0.32, 0.58, h));
    daySky = mix(daySky, dayTop, smoothstep(0.58, 0.92, h));

    // Transitional deeper winter night as snow clears
    vec3 duskBottom = vec3(0.008, 0.020, 0.055);
    vec3 duskMid    = vec3(0.012, 0.030, 0.078);
    vec3 duskTop    = vec3(0.004, 0.011, 0.036);
    vec3 duskSky = mix(duskBottom, duskMid, smoothstep(0.30, 0.56, h));
    duskSky = mix(duskSky, duskTop, smoothstep(0.56, 0.90, h));

    // Deep velvety midnight sapphire-indigo night (pure cool-blue, zero dusty plum cast)
    vec3 nightBottom = vec3(0.0022, 0.0065, 0.024);
    vec3 nightMid    = vec3(0.0045, 0.0125, 0.046);
    vec3 nightTop    = vec3(0.0010, 0.0032, 0.015);
    vec3 nightSky = mix(nightBottom, nightMid, smoothstep(0.28, 0.54, h));
    nightSky = mix(nightSky, nightTop, smoothstep(0.54, 0.90, h));

    // Deep cosmic velvet backdrop for the 26,000-particle nebula tree
    vec3 cosmicBottom = vec3(0.0008, 0.0022, 0.0085);
    vec3 cosmicMid    = vec3(0.0016, 0.0048, 0.0180);
    vec3 cosmicTop    = vec3(0.0004, 0.0012, 0.0055);
    vec3 cosmicSky = mix(cosmicBottom, cosmicMid, smoothstep(0.26, 0.54, h));
    cosmicSky = mix(cosmicSky, cosmicTop, smoothstep(0.54, 0.92, h));

    vec3 col = mix(daySky, duskSky, smoothstep(0.0, 0.28, uNight));
    col = mix(col, nightSky, smoothstep(0.20, 1.0, uNight));
    col = mix(col, cosmicSky, clamp(uNebula, 0.0, 1.0));

    float horizonGlow = exp(-pow((h - 0.45) * 5.8, 2.0));
    col += vec3(0.022, 0.013, 0.004) * horizonGlow * uLight * (1.0 - uNebula * 0.85);

    gl_FragColor = vec4(col, 1.0);
  }
`;

const BACKDROP_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const BACKDROP_FRAGMENT_SHADER = /* glsl */ `
  uniform sampler2D uMap;
  uniform float uReady;
  uniform float uNight;
  uniform float uLight;
  uniform float uOpacity;
  varying vec2 vUv;

  void main() {
    if (uReady < 0.5 || uOpacity <= 0.004) discard;

    // Flip X when viewing the inside (BackSide) of the panoramic cylinder
    vec2 uv = vec2(1.0 - vUv.x, vUv.y);
    vec4 tex = texture2D(uMap, uv);
    vec3 col = tex.rgb;

    // Detect luminous Nordic aurora curtains (emerald/cyan/violet bands in the upper sky)
    float auroraMask =
      smoothstep(0.05, 0.22, max(col.g, col.b) - col.r * 0.65) *
      smoothstep(0.24, 0.48, uv.y);

    // Keep distant mountains & frozen lake serene while letting emerald aurora shimmer naturally behind the tree
    float bgDim = mix(0.84, 0.72, uNight);
    vec3 litCol = col * bgDim;
    litCol += col * vec3(0.18, 0.36, 0.28) * auroraMask * (0.35 + 0.45 * uNight + 0.25 * uLight);

    // Seamless vertical & side feathering so top merges cleanly into the 3D starry night sky dome
    float topFade = 1.0 - smoothstep(0.74, 0.98, uv.y);
    float bottomFade = smoothstep(0.0, 0.08, uv.y);
    float sideFade = smoothstep(0.0, 0.10, uv.x) * (1.0 - smoothstep(0.90, 1.0, uv.x));
    float alpha = topFade * bottomFade * sideFade * uOpacity;
    if (alpha <= 0.004) discard;

    gl_FragColor = vec4(litCol, alpha);
  }
`;

export class ChristmasTree3DStage {
  private readonly container: HTMLElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly composer: EffectComposer;
  private readonly bloomPass: UnrealBloomPass;
  private readonly outputPass: OutputPass;
  private readonly bloomSupported: boolean;
  private envTarget: THREE.WebGLRenderTarget;

  private readonly palette = createHolidayMaterialPalette();
  private readonly particles = new ParticleSystem3D();
  private readonly nebulaTree: NebulaChristmasTree3D;
  private readonly snowCrystal: SnowCrystal3D = createSnowCrystal3D();
  private readonly nebulaRaycaster = new THREE.Raycaster();
  private readonly nebulaPointerNdc = new THREE.Vector2();
  private readonly nebulaInteractionPlane = new THREE.Plane();
  private readonly nebulaPlaneNormal = new THREE.Vector3();
  private readonly nebulaHitPoint = new THREE.Vector3();
  private visualGather = 0;
  private visualNebulaFade = 0;
  private nebulaOrbitFree = false;
  private lastPhaseInRender: TreeSimulationState['phase'] = 'snow_covered';
  private snowCrystalState = {
    active: false,
    approach: 0,
    fadeOpacity: 0,
    elapsedSec: 0,
  };
  private readonly camForward = new THREE.Vector3();
  private readonly camRight = new THREE.Vector3();
  private readonly camUp = new THREE.Vector3();
  private readonly crystalLocalQuat = new THREE.Quaternion();
  private readonly crystalLocalEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  private assembly: GlbTreeAssembly | null = null;

  private readonly skyUniforms = {
    uNight: { value: 0 },
    uLight: { value: 0 },
    uNebula: { value: 0 },
  };
  private readonly skyGeo: THREE.SphereGeometry;
  private readonly skyMat: THREE.ShaderMaterial;

  // Curved panoramic Shanxia Art Museum winter-night architectural backdrop seamlessly feathered into the starry sky
  private readonly backdropUniforms = {
    uMap: { value: null as THREE.Texture | null },
    uReady: { value: 0 },
    uNight: { value: 0 },
    uLight: { value: 0 },
    uOpacity: { value: 1 },
  };
  private readonly backdropGeo: THREE.CylinderGeometry;
  private readonly backdropMat: THREE.ShaderMaterial;
  private readonly backdropMesh: THREE.Mesh;
  private backdropTex: THREE.Texture | null = null;

  private readonly hemiLight: THREE.HemisphereLight;
  private readonly keyDirLight: THREE.DirectionalLight;
  private readonly rimDirLight: THREE.DirectionalLight;

  private readonly daySkyColor = new THREE.Color('#8bb4ea');
  private readonly nightSkyColor = new THREE.Color('#273d6e');
  private readonly dayGroundColor = new THREE.Color('#3b4e6b');
  private readonly nightGroundColor = new THREE.Color('#191722');
  private readonly dayKeyColor = new THREE.Color('#d8e8ff');
  private readonly nightKeyColor = new THREE.Color('#7aa2e8');

  // Interactive ±45° smooth orbit + wheel/pinch zoom + persistent screen-space pan
  private readonly cameraRig: CameraRigState = createInitialCameraRigState();
  private readonly effectiveTarget = new THREE.Vector3();
  private readonly controlsAbortController = new AbortController();
  private orbitDragging = false;
  private dragMode: CameraDragMode = 'orbit';
  private spacePanActive = false;
  private orbitPointerId: number | null = null;
  private readonly activePointers = new Map<number, { x: number; y: number }>();
  private pinchPointerIds: readonly [number, number] | null = null;
  private lastPinchDistance: number | null = null;
  private lastPinchMidX: number | null = null;
  private lastPinchMidY: number | null = null;
  private lastTapTimeMs = 0;
  private lastTapX = 0;
  private lastTapY = 0;
  private lastOrbitX = 0;
  private lastOrbitY = 0;
  private cachedViewportHeight = 1;
  private loadGeneration = 0;
  private customCameraFocus: { readonly target: THREE.Vector3; readonly distance: number } | null =
    null;
  private activeFocusPreset: 'giant-bear' | 'arch-bear' | 'tree-mid' | 'tree-star' | null = null;
  private parallaxX = 0;
  private parallaxY = 0;
  private readonly onOrbitUsed: () => void;
  private hasOrbitedOnce = false;

  // Responsive framing & true pre-composer draw stats
  private cameraDistance = 18.2;
  private lookTarget = new THREE.Vector3(0.0, 2.85, 0.0);
  private lastSceneDrawCalls = 0;
  private lastSceneTriangles = 0;

  private readonly isMobileDevice: boolean;
  private readonly onContextStatusChange: ((lost: boolean) => void) | undefined;
  private contextLost = false;
  private shadowNeedsInitialRender = true;
  private bloomPrewarmed = false;
  private shadowUpdateCooldownSec = 0;
  private lastShadowSwayDeg = 0;
  private displaySnowCover = 1;

  constructor(
    container: HTMLElement,
    onOrbitUsed: () => void,
    isMobile = false,
    onContextStatusChange?: (lost: boolean) => void,
  ) {
    this.container = container;
    this.onOrbitUsed = onOrbitUsed;
    this.isMobileDevice =
      isMobile || window.innerWidth <= 820 || window.matchMedia('(pointer: coarse)').matches;
    this.onContextStatusChange = onContextStatusChange;

    // Main canvas antialias is redundant when EffectComposer renders to its own MSAA target
    this.renderer = new THREE.WebGLRenderer({
      antialias: false,
      powerPreference: 'high-performance',
      alpha: false,
    });
    this.renderer.debug.checkShaderErrors = Boolean(import.meta.env?.DEV);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isMobile ? 1.5 : 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.className = 'webgl-stage-canvas';
    this.container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();

    this.envTarget = this.buildEnvironmentTarget();
    this.scene.environment = this.envTarget.texture;
    this.scene.environmentIntensity = 0.42;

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

    // 16:9 proportion-locked curved scenic backdrop (radius 30, arc 118 deg, height 34.6 -> aspect 1.78, zero distortion)
    const backdropArc = 2.06;
    this.backdropGeo = new THREE.CylinderGeometry(
      30,
      30,
      34.6,
      48,
      1,
      true,
      Math.PI - backdropArc * 0.5,
      backdropArc,
    );
    this.backdropMat = new THREE.ShaderMaterial({
      uniforms: this.backdropUniforms,
      vertexShader: BACKDROP_VERTEX_SHADER,
      fragmentShader: BACKDROP_FRAGMENT_SHADER,
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false,
    });
    this.backdropMesh = new THREE.Mesh(this.backdropGeo, this.backdropMat);
    this.backdropMesh.position.set(0, 4.6, 0);
    // Centered symmetric framing lets the emerald aurora ribbons arch majestically above the Christmas tree
    this.backdropMesh.rotation.y = 0;
    this.backdropMesh.renderOrder = -2;
    this.scene.add(this.backdropMesh);

    const texLoader = new THREE.TextureLoader();
    texLoader.load(
      './textures/nordic-aurora-backdrop.webp',
      (tex) => {
        if (this.controlsAbortController.signal.aborted) {
          tex.dispose();
          return;
        }
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = Math.min(4, this.renderer.capabilities.getMaxAnisotropy());
        tex.minFilter = THREE.LinearMipmapLinearFilter;
        tex.magFilter = THREE.LinearFilter;
        tex.wrapS = THREE.ClampToEdgeWrapping;
        tex.wrapT = THREE.ClampToEdgeWrapping;
        this.backdropTex = tex;
        this.backdropUniforms.uMap.value = tex;
        this.backdropUniforms.uReady.value = 1;
      },
      undefined,
      () => {
        // Fallback gracefully to pure starry sky if backdrop texture is unavailable
      },
    );

    this.hemiLight = new THREE.HemisphereLight('#8bb4ea', '#3b4e6b', 0.88);
    this.scene.add(this.hemiLight);

    this.keyDirLight = new THREE.DirectionalLight('#d8e8ff', 1.12);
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
    this.nebulaTree = new NebulaChristmasTree3D(this.isMobileDevice);
    this.scene.add(this.nebulaTree.group);
    this.scene.add(this.snowCrystal.group);

    const width = Math.max(1, window.innerWidth);
    const height = Math.max(1, window.innerHeight);
    const dpr = this.renderer.getPixelRatio();
    const supportsHalfFloatTarget =
      this.renderer.extensions.has('EXT_color_buffer_float') ||
      this.renderer.extensions.has('EXT_color_buffer_half_float');
    this.bloomSupported = supportsHalfFloatTarget;

    // High-DPI displays (Mac Retina 2x / iPhone) already super-sample edges; using 2x MSAA
    // instead of 4x halves HalfFloat resolve bandwidth with identical visual crispness.
    const msaaSamples = isMobile || !supportsHalfFloatTarget ? 0 : this.isMobileDevice ? 2 : dpr >= 1.5 ? 2 : 4;
    const rt = new THREE.WebGLRenderTarget(width, height, {
      type: supportsHalfFloatTarget ? THREE.HalfFloatType : THREE.UnsignedByteType,
      samples: msaaSamples,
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
    const halfW = Math.max(1, Math.round(width * dpr * 0.5));
    const halfH = Math.max(1, Math.round(height * dpr * 0.5));
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(halfW, halfH),
      0.0,
      BLOOM_RADIUS,
      BLOOM_THRESHOLD,
    );
    this.bloomPass.enabled = false;
    this.composer.addPass(this.bloomPass);
    this.outputPass = new OutputPass();
    this.composer.addPass(this.outputPass);

    this.bindOrbitControls();
    this.bindContextEvents();
    this.resize();
  }

  public isLowCapabilityGpu(): boolean {
    return !this.bloomSupported;
  }

  private buildEnvironmentTarget(): THREE.WebGLRenderTarget {
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const envScene = new THREE.Scene();
    envScene.background = new THREE.Color('#091020');

    const panelGeo = new THREE.PlaneGeometry(1, 1);
    const panelMats: THREE.MeshBasicMaterial[] = [];
    const addLightPanel = (
      color: string,
      intensity: number,
      pos: [number, number, number],
      scale: [number, number],
    ): void => {
      const c = new THREE.Color(color).multiplyScalar(intensity);
      const mat = new THREE.MeshBasicMaterial({ color: c, side: THREE.DoubleSide });
      panelMats.push(mat);
      const mesh = new THREE.Mesh(panelGeo, mat);
      mesh.position.set(pos[0], pos[1], pos[2]);
      mesh.scale.set(scale[0], scale[1], 1);
      mesh.lookAt(0, 0, 0);
      envScene.add(mesh);
    };

    // Commercial product-photography holiday lightbox: cool winter sky top + warm champagne key/rim reflections
    addLightPanel('#9ec4ff', 2.2, [0, 8, 0], [12, 12]);
    addLightPanel('#ffe1a8', 3.4, [6.5, 4.2, 6.2], [5.5, 7.5]);
    addLightPanel('#ffd084', 2.4, [-6.8, 3.2, 5.2], [4.8, 6.4]);
    addLightPanel('#82b4ff', 2.2, [-6.5, 4.8, -6.5], [7.5, 6.5]);
    addLightPanel('#ffb868', 1.9, [5.5, 2.0, -6.0], [5.5, 5.0]);
    addLightPanel('#141a2b', 0.8, [0, -7, 0], [14, 14]);

    const target = pmrem.fromScene(envScene, 0.035);
    panelGeo.dispose();
    for (const m of panelMats) m.dispose();
    pmrem.dispose();
    return target;
  }

  private bindContextEvents(): void {
    const dom = this.renderer.domElement;
    const { signal } = this.controlsAbortController;
    dom.addEventListener(
      'webglcontextlost',
      (e: Event) => {
        e.preventDefault();
        this.contextLost = true;
        this.onContextStatusChange?.(true);
      },
      { signal },
    );
    dom.addEventListener(
      'webglcontextrestored',
      () => {
        this.envTarget.dispose();
        this.envTarget = this.buildEnvironmentTarget();
        this.scene.environment = this.envTarget.texture;
        this.contextLost = false;
        this.shadowNeedsInitialRender = true;
        this.renderer.shadowMap.needsUpdate = true;
        this.resize();
        this.onContextStatusChange?.(false);
      },
      { signal },
    );
  }

  public async loadModel(
    assets: GlbSceneAssetUrls,
    onProgress?: (fraction: number) => void,
    proceduralOpts?: {
      readonly foliageMode: 'a1' | 'a2' | 'a3';
      readonly baroqueMode: 'hybrid' | 'b1' | 'b2';
    },
  ): Promise<void> {
    const gen = ++this.loadGeneration;
    const loaded = proceduralOpts
      ? await (
          await import('./procedural/proceduralTreeBuilder')
        ).loadProceduralChristmasTreeAssembly(
          assets,
          this.renderer,
          this.palette,
          proceduralOpts,
          onProgress,
        )
      : await loadGlbChristmasTreeAssembly(assets, this.renderer, this.palette, onProgress);
    if (gen !== this.loadGeneration) {
      loaded.dispose();
      return;
    }
    if (this.assembly) {
      this.scene.remove(this.assembly.root);
      this.assembly.dispose();
    }
    this.assembly = loaded;
    this.scene.add(loaded.root);
    this.nebulaTree.captureRealisticScene(loaded.root);
    if (this.activeFocusPreset) {
      this.setCameraFocusPreset(this.activeFocusPreset);
    }
    this.shadowNeedsInitialRender = true;
    this.renderer.shadowMap.needsUpdate = true;

    // Stagger WebGL shader compilation across animation frames (1 unique shader program per frame)
    // instead of running all 15+ `new WebGLProgram()` calls synchronously in a single 150-300ms block.
    // This keeps the top-down gift-wrapping ribbon animation locked at 60fps during loading.
    const yieldFrame = (): Promise<void> =>
      new Promise((resolve) => window.requestAnimationFrame(() => resolve()));

    const prevCrystalVis = this.snowCrystal.group.visible;
    const prevStarVis = loaded.starHaloGroup.visible;
    const prevBloomEnabled = this.bloomPass.enabled;
    const prevBloomStrength = this.bloomPass.strength;
    this.snowCrystal.group.visible = true;
    loaded.starHaloGroup.visible = true;

    const allRenderables: Array<{ readonly obj: THREE.Object3D; readonly prevVisible: boolean }> = [];
    const seenProgramKeys = new Set<string>();
    const representativeBatch: THREE.Object3D[] = [];

    loaded.root.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh) && !(obj instanceof THREE.Sprite) && !(obj instanceof THREE.Points)) {
        return;
      }
      allRenderables.push({ obj, prevVisible: obj.visible });
      const matField = obj.material;
      const mats = Array.isArray(matField) ? matField : [matField];
      const key = mats
        .map((m) => `${m.type}:${m.customProgramCacheKey()}:${obj.receiveShadow ? 1 : 0}`)
        .join('|');
      if (!seenProgramKeys.has(key)) {
        seenProgramKeys.add(key);
        representativeBatch.push(obj);
      }
      obj.visible = false;
    });

    try {
      for (const rep of representativeBatch) {
        if (gen !== this.loadGeneration) return;
        rep.visible = true;
        await this.renderer.compileAsync(this.scene, this.camera);
        await yieldFrame();
      }
    } finally {
      for (const item of allRenderables) {
        item.obj.visible = item.prevVisible;
      }
    }
    if (gen !== this.loadGeneration) return;

    // 1. Stagger GPU texture uploads (2 textures per frame) so 4K KTX2 uploads never stall a frame
    const seenTextures = new Set<THREE.Texture>();
    const texturesToInit: THREE.Texture[] = [];
    loaded.root.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh) && !(obj instanceof THREE.Sprite)) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of mats) {
        const std = mat as THREE.MeshStandardMaterial;
        for (const tex of [std.map, std.normalMap, std.roughnessMap, std.metalnessMap, std.aoMap, std.emissiveMap]) {
          if (tex && !seenTextures.has(tex)) {
            seenTextures.add(tex);
            texturesToInit.push(tex);
          }
        }
      }
    });
    for (let i = 0; i < texturesToInit.length; i += 2) {
      if (gen !== this.loadGeneration) return;
      this.renderer.initTexture(texturesToInit[i]!);
      if (texturesToInit[i + 1]) {
        this.renderer.initTexture(texturesToInit[i + 1]!);
      }
      await yieldFrame();
    }
    if (gen !== this.loadGeneration) return;

    // 2. Final catch-all compile (hits cached programs) + warm shadow map & main pass on its own frame
    await this.renderer.compileAsync(this.scene, this.camera);
    if (gen !== this.loadGeneration) return;
    await yieldFrame();
    if (gen !== this.loadGeneration) return;

    this.bloomPass.enabled = false;
    this.renderer.shadowMap.needsUpdate = true;
    this.composer.render();
    await yieldFrame();
    if (gen !== this.loadGeneration) return;

    this.bloomPass.enabled = prevBloomEnabled;
    this.bloomPass.strength = prevBloomStrength;
    this.snowCrystal.group.visible = prevCrystalVis;
    loaded.starHaloGroup.visible = prevStarVis;
  }

  /**
   * Downloads, parses, and GPU-warms a higher-resolution assembly in the background while the
   * current fast-tier scene stays interactive at 60fps, then atomically swaps it in on a calm frame
   * with 1:1 shader/light/snow state continuity and immediate disposal of the old assembly.
   */
  public async upgradeModelSeamlessly(
    assets: GlbSceneAssetUrls,
    getCurrentState: () => TreeSimulationState,
    shouldDeferSwap: () => boolean,
    proceduralOpts?: {
      readonly foliageMode: 'a1' | 'a2' | 'a3';
      readonly baroqueMode: 'hybrid' | 'b1' | 'b2';
    },
  ): Promise<boolean> {
    const gen = this.loadGeneration;
    if (this.contextLost || !this.assembly) return false;

    let hdAssembly: GlbTreeAssembly;
    try {
      hdAssembly = proceduralOpts
        ? await (
            await import('./procedural/proceduralTreeBuilder')
          ).loadProceduralChristmasTreeAssembly(
            assets,
            this.renderer,
            this.palette,
            proceduralOpts,
          )
        : await loadGlbChristmasTreeAssembly(assets, this.renderer, this.palette);
    } catch {
      return false;
    }

    if (gen !== this.loadGeneration || this.contextLost) {
      hdAssembly.dispose();
      return false;
    }

    const yieldFrame = (): Promise<void> =>
      new Promise((resolve) => window.requestAnimationFrame(() => resolve()));

    // Upload HD textures one per animation frame while the user interacts smoothly
    const seenTextures = new Set<THREE.Texture>();
    const texturesToInit: THREE.Texture[] = [];
    hdAssembly.root.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh) && !(obj instanceof THREE.Sprite)) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of mats) {
        const std = mat as THREE.MeshStandardMaterial;
        for (const tex of [
          std.map,
          std.normalMap,
          std.roughnessMap,
          std.metalnessMap,
          std.aoMap,
          std.emissiveMap,
        ]) {
          if (tex && !seenTextures.has(tex)) {
            seenTextures.add(tex);
            texturesToInit.push(tex);
          }
        }
      }
    });

    for (const tex of texturesToInit) {
      if (gen !== this.loadGeneration || this.contextLost) {
        hdAssembly.dispose();
        return false;
      }
      this.renderer.initTexture(tex);
      await yieldFrame();
    }

    // Wait briefly for a calm frame (not mid-shake, not mid-snow-wipe, not hidden) before atomic swap
    for (let waitFrames = 0; waitFrames < 240; waitFrames++) {
      if (gen !== this.loadGeneration || this.contextLost) {
        hdAssembly.dispose();
        return false;
      }
      if (!document.hidden && !shouldDeferSwap()) {
        break;
      }
      await yieldFrame();
    }

    if (gen !== this.loadGeneration || this.contextLost) {
      hdAssembly.dispose();
      return false;
    }

    const liveState = getCurrentState();
    this.syncAssemblyVisualState(hdAssembly, liveState);

    const oldAssembly = this.assembly;
    this.scene.add(hdAssembly.root);
    if (oldAssembly) {
      this.scene.remove(oldAssembly.root);
    }
    this.assembly = hdAssembly;
    this.nebulaTree.captureRealisticScene(hdAssembly.root);
    this.shadowNeedsInitialRender = true;
    this.renderer.shadowMap.needsUpdate = true;
    oldAssembly?.dispose();
    return true;
  }

  /**
   * Silently pre-warms UnrealBloomPass shaders & offscreen FBOs once during the idle `ready`
   * gift-box state (after ribbons have finished moving) so neither loading nor first light-up hitches.
   */
  public prewarmBloom(): void {
    if (!this.bloomSupported || this.bloomPrewarmed || this.contextLost || !this.assembly) return;
    this.bloomPrewarmed = true;
    const prevEnabled = this.bloomPass.enabled;
    const prevStrength = this.bloomPass.strength;
    this.bloomPass.enabled = true;
    this.bloomPass.strength = 0.001;
    this.renderer.shadowMap.needsUpdate = false;
    this.composer.render();
    this.bloomPass.enabled = prevEnabled;
    this.bloomPass.strength = prevStrength;
  }

  public resize(): void {
    const width = Math.max(1, window.innerWidth);
    const height = Math.max(1, window.innerHeight);
    this.cachedViewportHeight = height;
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
    // Truly resize UnrealBloomPass internal FBOs to half physical resolution (cuts bloom fillrate & VRAM by 75%)
    const dpr = this.renderer.getPixelRatio();
    const bloomW = Math.max(1, Math.round(width * dpr * 0.5));
    const bloomH = Math.max(1, Math.round(height * dpr * 0.5));
    this.bloomPass.setSize(bloomW, bloomH);
  }

  public resetParticles(): void {
    this.particles.reset();
    this.visualGather = 0;
    this.visualNebulaFade = 0;
    this.nebulaOrbitFree = false;
    this.nebulaTree.setPointerWorld(null, false);
    if (this.assembly) {
      this.assembly.root.visible = true;
      this.assembly.root.scale.setScalar(1);
      this.assembly.root.rotation.set(0, 0, 0);
      this.assembly.root.position.set(0, 0, 0);
      this.assembly.uniforms.uDissolve.value = 0;
    }
  }

  public setNebulaGestureField(input: NebulaGestureFieldInput): void {
    this.nebulaTree.setGestureField(input);
  }

  public setNebulaShape(shape: NebulaShapeId, immediate = false): void {
    this.nebulaTree.setShape(shape, immediate);
  }

  public getNebulaShape(): NebulaShapeId {
    return this.nebulaTree.getActiveShape();
  }

  public nudgeNebulaOrbitFromGesture(deltaAzimuthRad: number, deltaElevationRad = 0): void {
    if (!this.nebulaOrbitFree) return;
    if (Number.isFinite(deltaAzimuthRad)) {
      this.cameraRig.targetAzimuth += deltaAzimuthRad;
    }
    if (Number.isFinite(deltaElevationRad) && deltaElevationRad !== 0) {
      const minEl = (-42 * Math.PI) / 180;
      const maxEl = (48 * Math.PI) / 180;
      this.cameraRig.targetElevation = Math.max(
        minEl,
        Math.min(maxEl, this.cameraRig.targetElevation + deltaElevationRad),
      );
    }
    this.cameraRig.idleSinceOrbitSec = 0;
  }

  private updateNebulaPointerFromClient(clientX: number, clientY: number, active: boolean): void {
    // Keep pristine sculpted shapes (tree / flake / core / heart) free from cursor-push warping;
    // reserve interactive particle ripple exclusively for the expansive spiral galaxy.
    if (!this.nebulaOrbitFree || !active || this.nebulaTree.getActiveShape() !== 'galaxy') {
      this.nebulaTree.setPointerWorld(null, false);
      return;
    }
    const width = Math.max(1, window.innerWidth);
    const height = Math.max(1, window.innerHeight);
    this.nebulaPointerNdc.set((clientX / width) * 2 - 1, -(clientY / height) * 2 + 1);
    this.nebulaRaycaster.setFromCamera(this.nebulaPointerNdc, this.camera);
    this.camera.getWorldDirection(this.nebulaPlaneNormal).negate();
    this.nebulaInteractionPlane.setFromNormalAndCoplanarPoint(
      this.nebulaPlaneNormal,
      NEBULA_SINGULARITY_CENTER,
    );
    if (this.nebulaRaycaster.ray.intersectPlane(this.nebulaInteractionPlane, this.nebulaHitPoint)) {
      this.nebulaTree.setPointerWorld(this.nebulaHitPoint, true);
    }
  }

  public setSnowCrystalTransition(
    active: boolean,
    approach: number,
    fadeOpacity: number,
    elapsedSec: number,
  ): void {
    this.snowCrystalState.active = active;
    this.snowCrystalState.approach = approach;
    this.snowCrystalState.fadeOpacity = fadeOpacity;
    this.snowCrystalState.elapsedSec = elapsedSec;
    if (!active) {
      this.snowCrystal.group.visible = false;
    }
  }

  public ingestEvents(events: readonly SimulationEvent[], state: TreeSimulationState): void {
    if (events.length === 0 || !this.assembly) return;
    this.particles.ingestEvents(events, this.assembly, state);
  }

  public setCameraOrbitDeg(azimuthDeg: number, elevationDeg = 4, lock = false): void {
    this.cameraRig.orbitLockedForInspection = lock;
    this.cameraRig.targetAzimuth = THREE.MathUtils.clamp(
      THREE.MathUtils.degToRad(azimuthDeg),
      -MAX_ORBIT_AZIMUTH,
      MAX_ORBIT_AZIMUTH,
    );
    this.cameraRig.targetElevation = THREE.MathUtils.clamp(
      THREE.MathUtils.degToRad(elevationDeg),
      MIN_ORBIT_ELEVATION,
      MAX_ORBIT_ELEVATION,
    );
    this.cameraRig.currentAzimuth = this.cameraRig.targetAzimuth;
    this.cameraRig.currentElevation = this.cameraRig.targetElevation;
    this.cameraRig.idleSinceOrbitSec = 0;
  }

  public setCameraFocusPreset(preset: 'giant-bear' | 'arch-bear' | 'tree-mid' | 'tree-star'): void {
    this.activeFocusPreset = preset;
    this.cameraRig.orbitLockedForInspection = true;
    this.cameraRig.targetAzimuth = 0;
    this.cameraRig.currentAzimuth = 0;
    this.cameraRig.targetElevation = THREE.MathUtils.degToRad(3.5);
    this.cameraRig.currentElevation = THREE.MathUtils.degToRad(3.5);
    const lm = this.assembly?.landmarks;
    if (preset === 'giant-bear') {
      this.customCameraFocus = {
        target: lm ? lm.bearCenter.clone() : new THREE.Vector3(1.68, 1.48, 1.02),
        distance: 3.3,
      };
    } else if (preset === 'arch-bear') {
      this.customCameraFocus = {
        target: lm
          ? new THREE.Vector3(lm.archCenter.x, 0.92, lm.archCenter.z + 0.18)
          : new THREE.Vector3(-0.79, 0.82, 1.45),
        distance: 3.45,
      };
    } else if (preset === 'tree-mid') {
      this.customCameraFocus = {
        target: new THREE.Vector3(-0.88, 3.35, 0.45),
        distance: 4.9,
      };
    } else {
      this.customCameraFocus = {
        target: new THREE.Vector3(-0.88, 6.85, -0.45),
        distance: 3.8,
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
      nebulaParticles: this.nebulaTree.particleCount,
      proceduralBuildMs: this.assembly?.stats.proceduralBuildMs ?? 0,
      cameraAzimuthDeg: Number(THREE.MathUtils.radToDeg(this.cameraRig.currentAzimuth).toFixed(1)),
      cameraZoomScale: Number(this.cameraRig.currentZoomScale.toFixed(3)),
      cameraPanX: Number(this.cameraRig.currentPan.x.toFixed(3)),
      cameraPanY: Number(this.cameraRig.currentPan.y.toFixed(3)),
      cameraPanZ: Number(this.cameraRig.currentPan.z.toFixed(3)),
    };
  }

  private syncAssemblyVisualState(a: GlbTreeAssembly, state: TreeSimulationState, dt = 0): void {
    const t = state.elapsedTime;
    const { garland, marquee, pavilion, star } = state.lights;
    const swayRad = THREE.MathUtils.degToRad(state.swayAngle);

    // 1. Update shared GLSL shader uniforms (elastic 3D bend + smooth world-normal snow + texture bulbs)
    a.uniforms.uSwayRad.value = swayRad;
    a.uniforms.uSnowCover.value = this.displaySnowCover;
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
    if (a.pavilionBulbsMat) {
      a.pavilionBulbsMat.emissiveIntensity = pavilion * 2.1 * twinkleB;
    }
    if (a.starBodyMat) {
      a.starBodyMat.emissiveIntensity = 0.08 + star * 1.45 * twinkleStar;
    }

    a.archPointLight.intensity = pavilion * 2.35 * twinkleB;
    const combinedWarmth = garland * 0.18 + marquee * 0.48 + pavilion * 0.34;
    a.treeWarmFillLight.intensity = combinedWarmth * 2.15;
    a.coreGlowLight.intensity = (garland * 0.55 + marquee * 0.45) * 1.95 * twinkleA;
    a.groundBounceMat.opacity = state.lightCharge * 0.34 * twinkleB;
    a.starPointLight.intensity = star * 2.8 * twinkleStar;

    // Sync star halo rays + volumetric core to exact swaying star hub (skip when star light is off)
    a.updateAnimatedProps?.(t, state.lightCharge, state.skyNightProgress, dt);
    const starVisible = star > 0.002;
    a.starHaloGroup.visible = starVisible;
    if (starVisible) {
      const sc = a.landmarks.starCenter;
      const starH = Math.min(1, sc.y / Math.max(0.001, a.landmarks.treeHeight));
      const starBendAngle = -swayRad * Math.pow(starH, 1.55) * 0.92;
      const rx = sc.x - a.landmarks.treeAxisX;
      const ry = sc.y;
      a.starHaloGroup.position.set(
        a.landmarks.treeAxisX + rx * Math.cos(starBendAngle) - ry * Math.sin(starBendAngle),
        rx * Math.sin(starBendAngle) + ry * Math.cos(starBendAngle),
        sc.z,
      );
      a.starHaloGroup.rotation.z = Math.sin(t * 0.75) * 0.14;
      a.starHaloGroup.scale.setScalar(0.55 + star * 0.52 * twinkleStar);
      const meshOpacity = star * 0.62 * twinkleStar;
      a.starCoreMat.opacity = meshOpacity;
      a.starRayMat.opacity = meshOpacity;
      a.starSpriteMat.opacity = star * 0.78 * twinkleStar;
    }
  }

  public render(dt: number, state: TreeSimulationState, snowfallBoost = 0): void {
    if (this.contextLost) return;
    const night = state.skyNightProgress;

    const inNebulaMode =
      state.phase === 'nebula_blooming' || state.phase === 'nebula_active';
    const enteringNebulaNow =
      state.phase === 'nebula_blooming' && this.lastPhaseInRender !== 'nebula_blooming';
    const exitingNebulaNow =
      !inNebulaMode &&
      (this.lastPhaseInRender === 'nebula_blooming' || this.lastPhaseInRender === 'nebula_active');
    this.lastPhaseInRender = state.phase;

    if (enteringNebulaNow) {
      this.nebulaTree.setShape('tree', true);
      this.nebulaTree.triggerShockwaveAtSingularity();
      // Gently re-center camera framing for the centered 26,000-particle Christmas tree
      this.customCameraFocus = null;
      this.activeFocusPreset = null;
      this.cameraRig.targetPan = { x: 0, y: 0, z: 0 };
      this.cameraRig.targetZoomScale = 1;
      this.cameraRig.targetElevation = THREE.MathUtils.degToRad(4.5);
    }
    if (exitingNebulaNow) {
      this.nebulaTree.setPointerWorld(null, false);
      // Smoothly clamp azimuth back into realistic scene orbit bounds when returning
      this.cameraRig.targetAzimuth = THREE.MathUtils.clamp(
        ((this.cameraRig.targetAzimuth + Math.PI) % (Math.PI * 2)) - Math.PI,
        -MAX_ORBIT_AZIMUTH,
        MAX_ORBIT_AZIMUTH,
      );
      this.cameraRig.targetElevation = THREE.MathUtils.clamp(
        this.cameraRig.targetElevation,
        MIN_ORBIT_ELEVATION,
        MAX_ORBIT_ELEVATION,
      );
    }
    this.nebulaOrbitFree = inNebulaMode;

    // Smooth visual collapse & nebula fade envelopes
    if (dt <= 0) {
      this.visualGather = state.nebulaGatherProgress;
      this.visualNebulaFade = inNebulaMode ? 1 : 0;
    } else {
      const gatherTarget = inNebulaMode ? 1 : state.nebulaGatherProgress;
      const gatherSpeed = gatherTarget < this.visualGather ? 5.2 : 7.5;
      this.visualGather += (gatherTarget - this.visualGather) * Math.min(1, dt * gatherSpeed);
      if (Math.abs(gatherTarget - this.visualGather) < 0.0008) {
        this.visualGather = gatherTarget;
      }

      const nebulaTarget = inNebulaMode ? 1 : 0;
      const fadeSpeed = inNebulaMode ? 9.0 : 5.5;
      this.visualNebulaFade += (nebulaTarget - this.visualNebulaFade) * Math.min(1, dt * fadeSpeed);
      if (Math.abs(nebulaTarget - this.visualNebulaFade) < 0.0008) {
        this.visualNebulaFade = nebulaTarget;
      }
    }

    if (this.assembly) {
      // Smoothly damp shader snow cover so surface snow recedes fluidly alongside falling snow powder & clumps
      if (dt <= 0) {
        this.displaySnowCover = state.snowRemaining;
      } else {
        this.displaySnowCover += (state.snowRemaining - this.displaySnowCover) * Math.min(1, dt * 8.5);
        if (Math.abs(state.snowRemaining - this.displaySnowCover) < 0.0008) {
          this.displaySnowCover = state.snowRemaining;
        }
      }

      // Two-stage gather animation:
      // Stage 1 (visualGather 0 -> 0.44): Realistic tree/bears dissolve in-place into 26,000 matching particles
      // Stage 2 (visualGather 0.44 -> 1.0): Realistic geometry hidden; all 26,000 particles vortex-gather into singularity
      const g = THREE.MathUtils.clamp(this.visualGather, 0, 1);
      const dissolveFrac = THREE.MathUtils.clamp(g / 0.42, 0, 1);
      const hideRealistic = inNebulaMode || g >= 0.43;
      this.assembly.root.visible = !hideRealistic;
      this.assembly.uniforms.uDissolve.value = hideRealistic ? 1 : dissolveFrac;

      if (!hideRealistic) {
        this.syncAssemblyVisualState(this.assembly, state, dt);

        // Keep realistic scene anchored in place (no toy shrinking) while fading out point lights as stardust takes over
        this.assembly.root.scale.setScalar(1);
        this.assembly.root.rotation.set(0, 0, 0);
        this.assembly.root.position.set(0, 0, 0);
        if (dissolveFrac > 0.001) {
          const lightAtten = Math.max(0, 1 - dissolveFrac * 0.92);
          this.assembly.groundBounceMat.opacity *= lightAtten;
          this.assembly.archPointLight.intensity *= lightAtten;
          this.assembly.treeWarmFillLight.intensity *= lightAtten;
          this.assembly.coreGlowLight.intensity *= lightAtten;
          this.assembly.starPointLight.intensity *= lightAtten;
        }

        // Rate-limit shadow map re-rasterization during continuous sway (~20Hz mobile / ~30Hz desktop),
        // while snapping immediately on initial load, reset (dt <= 0), or when sway settles
        this.shadowUpdateCooldownSec = Math.max(0, this.shadowUpdateCooldownSec - dt);
        const swayDelta = Math.abs(state.swayAngle - this.lastShadowSwayDeg);
        const swayThreshold = this.isMobileDevice ? 0.16 : 0.06;
        const settlingSnap = Math.abs(state.swayVelocity) < 0.6 && swayDelta > 0.015;
        const activeSwayUpdate =
          this.shadowUpdateCooldownSec <= 0 && swayDelta >= swayThreshold;
        if (this.shadowNeedsInitialRender || dt <= 0 || settlingSnap || activeSwayUpdate) {
          this.renderer.shadowMap.needsUpdate = true;
          this.lastShadowSwayDeg = state.swayAngle;
          this.shadowNeedsInitialRender = false;
          this.shadowUpdateCooldownSec = this.isMobileDevice ? 0.05 : 0.033;
        }
      }
    }

    // 4. Atmospheric Sky Dome, Shanxia Art Museum Backdrop, Ambient Environment & HDR Bloom Strength
    const cosmicMix = Math.max(this.visualGather * 0.85, this.visualNebulaFade);
    this.skyUniforms.uNight.value = night;
    this.skyUniforms.uLight.value = state.lightCharge;
    this.skyUniforms.uNebula.value = cosmicMix;

    const backdropFade = inNebulaMode
      ? 0
      : 1 - THREE.MathUtils.smoothstep(this.visualGather, 0.08, 0.56);
    this.backdropUniforms.uNight.value = night;
    this.backdropUniforms.uLight.value = state.lightCharge;
    this.backdropUniforms.uOpacity.value = backdropFade;
    this.backdropMesh.visible = backdropFade > 0.004 && this.backdropUniforms.uReady.value > 0.5;

    this.hemiLight.color.lerpColors(this.daySkyColor, this.nightSkyColor, night);
    this.hemiLight.groundColor.lerpColors(this.dayGroundColor, this.nightGroundColor, night);
    this.hemiLight.intensity = THREE.MathUtils.lerp(0.88, 0.34, night);

    this.keyDirLight.color.lerpColors(this.dayKeyColor, this.nightKeyColor, night);
    this.keyDirLight.intensity = THREE.MathUtils.lerp(1.12, 0.38, night);

    this.rimDirLight.intensity = THREE.MathUtils.lerp(0.68, 0.74, night);
    this.scene.environmentIntensity = THREE.MathUtils.lerp(0.42, 0.24, night);

    // Smoothly attenuate bloom as the snow crystal approaches the lens instead of hard-cutting on frame 0
    const snowBloomAtten = this.snowCrystalState.active
      ? Math.max(0, 1 - Math.max(0, (this.snowCrystalState.approach - 0.55) / 0.35))
      : 1;
    const gatherBloomBoost = this.visualGather * 0.14;
    const supernovaBloomBoost = inNebulaMode
      ? Math.sin(Math.min(1, state.nebulaBloomProgress / 0.35) * Math.PI) * 0.22
      : 0;
    const baseBloom = inNebulaMode
      ? 0.34 * this.visualNebulaFade + supernovaBloomBoost
      : state.lightCharge * BLOOM_STRENGTH_MAX + gatherBloomBoost;
    const effectiveBloomStrength = baseBloom * snowBloomAtten;
    const bloomActive = this.bloomSupported && effectiveBloomStrength > 0.0015;
    this.bloomPass.enabled = bloomActive;
    if (bloomActive) {
      this.bloomPass.strength = effectiveBloomStrength;
    }

    // 5. Update 3D Particle Systems (snowfall/sparkles + 26,000-particle nebula tree & singularity core)
    this.particles.update(dt, state, this.assembly, snowfallBoost);
    this.nebulaTree.update({
      dt,
      elapsedTime: state.elapsedTime,
      viewportHeight: this.cachedViewportHeight,
      pixelRatio: this.renderer.getPixelRatio(),
      gatherProgress: this.visualGather,
      bloomProgress: state.nebulaBloomProgress,
      inNebula: inNebulaMode || this.visualNebulaFade > 0.01,
      nebulaFade: this.visualNebulaFade,
    });

    // 6. Smooth Orbit Camera (±45° in realistic diorama, unrestricted 360° in nebula mode), Zoom & Pan
    stepCameraRig(this.cameraRig, dt, {
      isDragging: this.orbitDragging,
      activePointerCount: this.activePointers.size,
      freeOrbit360: this.nebulaOrbitFree,
    });

    const suppressParallax = shouldSuppressAutoHomeAndParallax(this.cameraRig);
    const az = this.cameraRig.currentAzimuth + (suppressParallax ? 0 : this.parallaxX * 0.045);
    const el = this.cameraRig.currentElevation + (suppressParallax ? 0 : this.parallaxY * 0.025);
    const baseTarget = this.customCameraFocus?.target ?? this.lookTarget;
    this.effectiveTarget.set(
      baseTarget.x + this.cameraRig.currentPan.x,
      baseTarget.y + this.cameraRig.currentPan.y,
      baseTarget.z + this.cameraRig.currentPan.z,
    );
    const activeDist =
      (this.customCameraFocus?.distance ?? this.cameraDistance) * this.cameraRig.currentZoomScale;
    const horizDist = Math.cos(el) * activeDist;

    this.camera.position.set(
      this.effectiveTarget.x + Math.sin(az) * horizDist,
      this.effectiveTarget.y + Math.sin(el) * activeDist + (this.customCameraFocus ? 0.12 : 0.5),
      this.effectiveTarget.z + Math.cos(az) * horizDist,
    );
    this.camera.lookAt(this.effectiveTarget);
    this.camera.updateMatrixWorld();

    // 6b. True 3D tumbling beveled ice-crystal snowflake approaching the camera lens
    if (this.snowCrystalState.active) {
      const p = THREE.MathUtils.clamp(this.snowCrystalState.approach, 0, 1);
      const fadeOp = THREE.MathUtils.clamp(this.snowCrystalState.fadeOpacity, 0, 1);
      const elSec = this.snowCrystalState.elapsedSec;

      this.camera.getWorldDirection(this.camForward);
      this.camRight.setFromMatrixColumn(this.camera.matrixWorld, 0).normalize();
      this.camUp.setFromMatrixColumn(this.camera.matrixWorld, 1).normalize();

      const distStart = Math.min(8.8, activeDist * 0.52);
      const distEnd = 0.5;
      const dist = THREE.MathUtils.lerp(distStart, distEnd, Math.pow(p, 0.88));
      const halfH = dist * Math.tan(THREE.MathUtils.degToRad(this.camera.fov * 0.5));
      const halfW = halfH * this.camera.aspect;

      // Glide smoothly from upper-right corner to exact lens center
      const moveEase = 1 - Math.pow(1 - p, 2.3);
      const rightOff = halfW * 0.68 * (1 - moveEase);
      const upOff = halfH * 0.64 * (1 - moveEase);

      this.snowCrystal.group.visible = fadeOp > 0.004;
      this.snowCrystal.group.position
        .copy(this.camera.position)
        .addScaledVector(this.camForward, dist)
        .addScaledVector(this.camRight, rightOff)
        .addScaledVector(this.camUp, upOff);

      // Rich multi-axis 3D tumble (pitch + yaw + axial spin), gently aligning face-on right as it fills the lens
      const tiltEnv = Math.pow(1 - p, 1.3);
      const rx = Math.sin(p * Math.PI * 2.1) * 0.96 * tiltEnv;
      const ry = Math.cos(p * Math.PI * 1.85 + 0.25) * 1.12 * tiltEnv;
      const rz = p * Math.PI * 2.25 + Math.max(0, elSec - 1.95) * 0.85;
      this.crystalLocalEuler.set(rx, ry, rz, 'YXZ');
      this.crystalLocalQuat.setFromEuler(this.crystalLocalEuler);
      this.snowCrystal.group.quaternion
        .copy(this.camera.quaternion)
        .multiply(this.crystalLocalQuat);

      const entryScale = Math.min(1, p / 0.12);
      const scale =
        (THREE.MathUtils.lerp(0.22, 1.18, p) + Math.max(0, elSec - 1.95) * 0.22) *
        (0.15 + 0.85 * entryScale);
      this.snowCrystal.group.scale.setScalar(scale);
    } else if (this.snowCrystal.group.visible) {
      this.snowCrystal.group.visible = false;
    }

    // 7. Render HDR Scene + Selective Bloom + ACES Output
    this.composer.render();
  }

  public dispose(): void {
    this.loadGeneration++;
    this.controlsAbortController.abort();
    this.assembly?.dispose();
    this.assembly = null;
    this.palette.dispose();
    this.particles.dispose();
    this.nebulaTree.dispose();
    this.snowCrystal.dispose();
    this.skyGeo.dispose();
    this.skyMat.dispose();
    this.backdropGeo.dispose();
    this.backdropMat.dispose();
    this.backdropTex?.dispose();
    this.backdropTex = null;
    this.envTarget.dispose();
    this.keyDirLight.shadow.map?.dispose();
    this.keyDirLight.dispose();
    this.bloomPass.dispose();
    this.outputPass.dispose();
    this.composer.dispose();
    this.renderer.dispose();
  }

  private resetViewToHome(): void {
    this.activeFocusPreset = null;
    this.customCameraFocus = null;
    resetCameraRigToHome(this.cameraRig);
  }

  private syncCanvasCursor(): void {
    const dom = this.renderer.domElement;
    const isPanning = (this.orbitDragging && this.dragMode === 'pan') || this.spacePanActive;
    const isOrbiting = this.orbitDragging && this.dragMode === 'orbit';
    dom.classList.toggle('is-panning', isPanning);
    dom.classList.toggle('is-grabbing', isOrbiting);
  }

  private cancelAllPointerInteractions(): void {
    const dom = this.renderer.domElement;
    for (const pointerId of this.activePointers.keys()) {
      try {
        if (dom.hasPointerCapture(pointerId)) {
          dom.releasePointerCapture(pointerId);
        }
      } catch {
        // Ignore
      }
    }
    this.activePointers.clear();
    this.pinchPointerIds = null;
    this.orbitDragging = false;
    this.orbitPointerId = null;
    this.dragMode = 'orbit';
    this.lastPinchDistance = null;
    this.lastPinchMidX = null;
    this.lastPinchMidY = null;
    this.spacePanActive = false;
    this.syncCanvasCursor();
  }

  private getPinchMetrics(): {
    ids: readonly [number, number];
    distance: number;
    midX: number;
    midY: number;
  } | null {
    if (this.activePointers.size < 2) return null;
    const iter = this.activePointers.entries();
    const e1 = iter.next().value;
    const e2 = iter.next().value;
    if (!e1 || !e2) return null;
    const [id1, p1] = e1;
    const [id2, p2] = e2;
    return {
      ids: [id1, id2],
      distance: Math.hypot(p2.x - p1.x, p2.y - p1.y),
      midX: (p1.x + p2.x) * 0.5,
      midY: (p1.y + p2.y) * 0.5,
    };
  }

  private clampTargetPan(): void {
    this.cameraRig.targetPan = clampPanVector(
      this.cameraRig.targetPan,
      this.cameraRig.targetZoomScale,
    );
  }

  private applyScreenPan(dx: number, dy: number): void {
    const activeDistance =
      (this.customCameraFocus?.distance ?? this.cameraDistance) * this.cameraRig.currentZoomScale;
    const viewportHeight = Math.max(1, this.cachedViewportHeight);
    this.cameraRig.targetPan = applyScreenPanDelta(this.cameraRig.targetPan, {
      dx,
      dy,
      azimuthRad: this.cameraRig.currentAzimuth,
      activeDistance,
      fovDeg: this.camera.fov,
      viewportHeight,
      zoomScale: this.cameraRig.targetZoomScale,
    });
  }

  private markOrbitUsed(): void {
    if (!this.hasOrbitedOnce) {
      this.hasOrbitedOnce = true;
      this.onOrbitUsed();
    }
  }

  private bindOrbitControls(): void {
    const dom = this.renderer.domElement;
    const { signal } = this.controlsAbortController;

    dom.addEventListener(
      'contextmenu',
      (e: MouseEvent) => {
        e.preventDefault();
      },
      { signal },
    );

    window.addEventListener(
      'contextmenu',
      (e: MouseEvent) => {
        if (this.orbitDragging && this.dragMode === 'pan') {
          e.preventDefault();
        }
      },
      { signal },
    );

    dom.addEventListener(
      'auxclick',
      (e: MouseEvent) => {
        if (e.button === 1 || e.button === 2) {
          e.preventDefault();
        }
      },
      { signal },
    );

    dom.addEventListener(
      'mousedown',
      (e: MouseEvent) => {
        // Prevent browser middle-button autoscroll while preserving plain left-button dblclick
        if (e.button === 1) {
          e.preventDefault();
        }
      },
      { signal },
    );

    window.addEventListener(
      'keydown',
      (e: KeyboardEvent) => {
        if (e.code !== 'Space' && e.key !== ' ') return;
        if (shouldIgnoreSpacePanTarget(e.target as SpaceKeyTargetLike | null)) return;
        e.preventDefault();
        if (!this.spacePanActive) {
          this.spacePanActive = true;
          this.syncCanvasCursor();
        }
      },
      { signal },
    );

    window.addEventListener(
      'keyup',
      (e: KeyboardEvent) => {
        if (e.code !== 'Space' && e.key !== ' ') return;
        if (this.spacePanActive) {
          this.spacePanActive = false;
          this.syncCanvasCursor();
        }
      },
      { signal },
    );

    window.addEventListener(
      'blur',
      () => {
        this.cancelAllPointerInteractions();
      },
      { signal },
    );

    document.addEventListener(
      'visibilitychange',
      () => {
        if (document.hidden) {
          this.cancelAllPointerInteractions();
        }
      },
      { signal },
    );

    dom.addEventListener(
      'wheel',
      (e: WheelEvent) => {
        e.preventDefault();
        const clampedDelta = THREE.MathUtils.clamp(e.deltaY, -120, 120);
        const sensitivity = e.ctrlKey ? 0.0085 : 0.0014;
        this.cameraRig.targetZoomScale = THREE.MathUtils.clamp(
          this.cameraRig.targetZoomScale * (1 + clampedDelta * sensitivity),
          MIN_ZOOM_SCALE,
          MAX_ZOOM_SCALE,
        );
        this.clampTargetPan();
        this.cameraRig.idleSinceOrbitSec = 0;
        this.markOrbitUsed();
      },
      { passive: false, signal },
    );

    dom.addEventListener(
      'dblclick',
      (e: MouseEvent) => {
        if (e.button !== 0) return;
        this.resetViewToHome();
      },
      { signal },
    );

    dom.addEventListener(
      'pointerdown',
      (e: PointerEvent) => {
        if (e.pointerType === 'mouse' && e.button !== 0 && e.button !== 1 && e.button !== 2) return;
        // Mouse always represents a single pointer; clear stale entries to avoid false pinch state
        if (e.pointerType === 'mouse') {
          this.activePointers.clear();
        }
        this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        this.cameraRig.orbitLockedForInspection = false;
        this.cameraRig.idleSinceOrbitSec = 0;
        try {
          dom.setPointerCapture(e.pointerId);
        } catch {
          // Ignore in synthetic test environments
        }

        if (this.activePointers.size === 1) {
          if (e.pointerType !== 'mouse') {
            const now = performance.now();
            const tapDist = Math.hypot(e.clientX - this.lastTapX, e.clientY - this.lastTapY);
            if (now - this.lastTapTimeMs < 300 && tapDist < 40) {
              this.resetViewToHome();
              this.lastTapTimeMs = 0;
            } else {
              this.lastTapTimeMs = now;
              this.lastTapX = e.clientX;
              this.lastTapY = e.clientY;
            }
          }
          this.dragMode = resolvePointerDragMode({
            button: e.button,
            shiftKey: e.shiftKey,
            ctrlKey: e.ctrlKey,
            metaKey: e.metaKey,
            spacePressed: this.spacePanActive,
          });
          if (e.pointerType === 'mouse' && this.dragMode === 'pan') {
            e.preventDefault();
          }
          this.orbitDragging = true;
          this.orbitPointerId = e.pointerId;
          this.lastOrbitX = e.clientX;
          this.lastOrbitY = e.clientY;
          this.pinchPointerIds = null;
          this.lastPinchDistance = null;
          this.lastPinchMidX = null;
          this.lastPinchMidY = null;
          this.syncCanvasCursor();
        } else if (this.activePointers.size >= 2) {
          this.orbitDragging = false;
          this.orbitPointerId = null;
          this.lastTapTimeMs = 0;
          const pinch = this.getPinchMetrics();
          this.pinchPointerIds = pinch?.ids ?? null;
          this.lastPinchDistance = pinch?.distance ?? null;
          this.lastPinchMidX = pinch?.midX ?? null;
          this.lastPinchMidY = pinch?.midY ?? null;
          this.syncCanvasCursor();
        }
      },
      { signal },
    );

    const release = (e: PointerEvent): void => {
      const hadPointer = this.activePointers.delete(e.pointerId);
      const wasOrbitPointer = this.orbitPointerId === e.pointerId;
      if (!hadPointer && !wasOrbitPointer) return;

      try {
        if (dom.hasPointerCapture(e.pointerId)) {
          dom.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore
      }

      if (this.activePointers.size < 2) {
        this.pinchPointerIds = null;
        this.lastPinchDistance = null;
        this.lastPinchMidX = null;
        this.lastPinchMidY = null;
      } else {
        // Re-baseline pinch anchor whenever the active pair changes (e.g., lifting 1st of 3 fingers)
        const pinch = this.getPinchMetrics();
        this.pinchPointerIds = pinch?.ids ?? null;
        this.lastPinchDistance = pinch?.distance ?? null;
        this.lastPinchMidX = pinch?.midX ?? null;
        this.lastPinchMidY = pinch?.midY ?? null;
      }

      if (this.activePointers.size === 1) {
        const remaining = this.activePointers.entries().next().value;
        if (remaining) {
          this.dragMode = 'orbit';
          this.orbitDragging = true;
          this.orbitPointerId = remaining[0];
          this.lastOrbitX = remaining[1].x;
          this.lastOrbitY = remaining[1].y;
          this.syncCanvasCursor();
        }
      } else if (this.activePointers.size === 0) {
        this.orbitDragging = false;
        this.orbitPointerId = null;
        this.dragMode = 'orbit';
        if (e.pointerType !== 'mouse') {
          this.nebulaTree.setPointerWorld(null, false);
        }
        this.syncCanvasCursor();
      }
    };

    let lastHandledMoveEvent: PointerEvent | null = null;
    const handlePointerMove = (e: PointerEvent): void => {
      if (e === lastHandledMoveEvent) return;
      lastHandledMoveEvent = e;

      if (this.orbitDragging && e.pointerType === 'mouse' && e.isTrusted && e.buttons === 0) {
        release(e);
        return;
      }

      if (this.activePointers.has(e.pointerId)) {
        this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      }

      if (this.activePointers.size >= 2) {
        const pinch = this.getPinchMetrics();
        if (pinch) {
          const samePair =
            this.pinchPointerIds !== null &&
            this.pinchPointerIds[0] === pinch.ids[0] &&
            this.pinchPointerIds[1] === pinch.ids[1];
          if (samePair && this.lastPinchDistance !== null && pinch.distance > 10) {
            this.cameraRig.targetZoomScale = THREE.MathUtils.clamp(
              this.cameraRig.targetZoomScale * (this.lastPinchDistance / pinch.distance),
              MIN_ZOOM_SCALE,
              MAX_ZOOM_SCALE,
            );
          }
          if (samePair && this.lastPinchMidX !== null && this.lastPinchMidY !== null) {
            const pdx = pinch.midX - this.lastPinchMidX;
            const pdy = pinch.midY - this.lastPinchMidY;
            this.applyScreenPan(pdx, pdy);
          }
          this.clampTargetPan();
          this.cameraRig.idleSinceOrbitSec = 0;
          this.markOrbitUsed();
          this.pinchPointerIds = pinch.ids;
          this.lastPinchDistance = pinch.distance;
          this.lastPinchMidX = pinch.midX;
          this.lastPinchMidY = pinch.midY;
        }
        return;
      }

      if (this.orbitDragging) {
        if (this.orbitPointerId !== null && e.pointerId !== this.orbitPointerId) return;
        const dx = e.clientX - this.lastOrbitX;
        const dy = e.clientY - this.lastOrbitY;
        this.lastOrbitX = e.clientX;
        this.lastOrbitY = e.clientY;
        this.cameraRig.idleSinceOrbitSec = 0;

        if (this.dragMode === 'pan') {
          this.applyScreenPan(dx, dy);
        } else if (this.nebulaOrbitFree) {
          this.cameraRig.targetAzimuth -= dx * 0.0068;
          this.cameraRig.targetElevation = THREE.MathUtils.clamp(
            this.cameraRig.targetElevation + dy * 0.0042,
            THREE.MathUtils.degToRad(-12),
            THREE.MathUtils.degToRad(32),
          );
        } else {
          this.cameraRig.targetAzimuth = THREE.MathUtils.clamp(
            this.cameraRig.targetAzimuth - dx * 0.0062,
            -MAX_ORBIT_AZIMUTH,
            MAX_ORBIT_AZIMUTH,
          );
          this.cameraRig.targetElevation = THREE.MathUtils.clamp(
            this.cameraRig.targetElevation + dy * 0.0038,
            MIN_ORBIT_ELEVATION,
            MAX_ORBIT_ELEVATION,
          );
        }

        if (this.nebulaOrbitFree) {
          this.updateNebulaPointerFromClient(e.clientX, e.clientY, true);
        }

        if (Math.abs(dx) + Math.abs(dy) > 6) {
          this.lastTapTimeMs = 0;
          this.markOrbitUsed();
        }
      } else if (e.pointerType === 'mouse') {
        const nx = (e.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
        const ny = (e.clientY / Math.max(1, window.innerHeight)) * 2 - 1;
        this.parallaxX = nx;
        this.parallaxY = -ny;
        if (this.nebulaOrbitFree) {
          this.updateNebulaPointerFromClient(e.clientX, e.clientY, true);
        }
      }
    };

    dom.addEventListener(
      'pointerleave',
      () => {
        this.nebulaTree.setPointerWorld(null, false);
      },
      { signal },
    );

    dom.addEventListener('pointermove', handlePointerMove, { signal });
    window.addEventListener(
      'pointermove',
      (e: PointerEvent) => {
        if (this.orbitDragging || this.activePointers.has(e.pointerId)) {
          handlePointerMove(e);
        }
      },
      { signal },
    );

    dom.addEventListener('pointerup', release, { signal });
    dom.addEventListener('pointercancel', release, { signal });
    window.addEventListener('pointerup', release, { signal });
    window.addEventListener('pointercancel', release, { signal });
  }
}
