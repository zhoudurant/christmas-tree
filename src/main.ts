import '@fontsource/great-vibes/latin-400.css';
import '@fontsource/cinzel/latin-600.css';
import '@fontsource/cinzel/latin-700.css';
import './styles/main.css';
import { HolidaySoundEngine } from './audio/soundEngine';
import { createInitialState, sanitizeSliderInput, stepSimulation } from './engine/physics';
import type { TreePhase, TreeSimulationState } from './engine/types';
import { ChristmasTree3DStage } from './scene3d/scene3d';
import { TactileSliderControl } from './ui/sliderControl';

interface PhaseCopy {
  readonly badge: string;
  readonly hint: string;
}

const PHASE_COPY: Record<TreePhase, PhaseCopy> = {
  snow_covered: {
    badge: '覆雪冬日',
    hint: '左右来回滑动下方木柄，抖落树上的积雪',
  },
  shaking_snow: {
    badge: '抖落积雪',
    hint: '继续来回晃动，把厚雪一块块抖落下来',
  },
  charging_lights: {
    badge: '暖灯蓄能',
    hint: '雪落净了！继续左右搓动，逐层点亮 3D 圣诞树',
  },
  lit_complete: {
    badge: '灯火满树',
    hint: 'Happy Christmas ✨ 轻晃撒星尘 · 拖画面转视角',
  },
};

function requireElement<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) {
    throw new Error(`Missing required DOM element: #${id}`);
  }
  return el as T;
}

async function waitForDisplayFonts(timeoutMs = 1200): Promise<void> {
  if (!('fonts' in document)) return;
  await Promise.race([
    Promise.all([
      document.fonts.load('400 48px "Great Vibes"'),
      document.fonts.load('600 48px "Cinzel"'),
      document.fonts.load('700 48px "Cinzel"'),
      document.fonts.ready,
    ]).catch(() => undefined),
    new Promise<void>((resolve) => window.setTimeout(resolve, timeoutMs)),
  ]);
}

async function bootstrap(): Promise<void> {
  const appShell = requireElement<HTMLElement>('appShell');
  const webglStage = requireElement<HTMLElement>('webglStage');
  const loadingOverlay = requireElement<HTMLElement>('loadingOverlay');
  const loadingTitle = requireElement<HTMLElement>('loadingTitle');
  const loadingProgressFill = requireElement<HTMLElement>('loadingProgressFill');
  const loadingPercent = requireElement<HTMLElement>('loadingPercent');
  const orbitHint = requireElement<HTMLElement>('orbitHint');
  const sliderTrack = requireElement<HTMLElement>('sliderTrack');
  const sliderKnob = requireElement<HTMLElement>('sliderKnob');
  const phaseBadge = requireElement<HTMLElement>('phaseBadge');
  const statusHint = requireElement<HTMLElement>('statusHint');
  const snowMeterFill = requireElement<HTMLElement>('snowMeterFill');
  const lightMeterFill = requireElement<HTMLElement>('lightMeterFill');
  const muteBtn = requireElement<HTMLButtonElement>('muteBtn');
  const muteIcon = requireElement<HTMLElement>('muteIcon');
  const muteLabel = requireElement<HTMLElement>('muteLabel');
  const resetBtn = requireElement<HTMLButtonElement>('resetBtn');

  const urlParams = new URLSearchParams(window.location.search);
  const tierParam = urlParams.get('tier');
  const isMobileTier =
    tierParam === 'mobile'
      ? true
      : tierParam === 'desktop'
        ? false
        : window.innerWidth <= 820 || window.matchMedia('(pointer: coarse)').matches;
  appShell.dataset.assetTier = isMobileTier ? 'mobile' : 'desktop';

  // Warm display fonts in parallel instead of delaying 3D model download
  void waitForDisplayFonts();

  let stage: ChristmasTree3DStage;
  try {
    stage = new ChristmasTree3DStage(
      webglStage,
      () => {
        orbitHint.classList.add('is-hidden');
      },
      isMobileTier,
    );
  } catch (err) {
    loadingOverlay.classList.add('is-hidden');
    const fallback = document.createElement('div');
    fallback.className = 'webgl-fallback';
    fallback.textContent =
      '当前浏览器未启用 WebGL 3D 硬件加速，暂时无法渲染 3D 圣诞树。请开启硬件加速或更换现代浏览器后重试。';
    webglStage.appendChild(fallback);
    console.error('WebGL initialization failed:', err);
    return;
  }

  // Optional URL params (?angle=32, ?focus=giant-bear | arch-bear) for deterministic inspection
  const angleParam = urlParams.get('angle');
  if (angleParam !== null) {
    const parsed = Number(angleParam);
    if (Number.isFinite(parsed)) {
      stage.setCameraOrbitDeg(parsed, 5, true);
      orbitHint.classList.add('is-hidden');
    }
  }
  const focusParam = urlParams.get('focus');
  if (focusParam === 'giant-bear' || focusParam === 'arch-bear') {
    stage.setCameraFocusPreset(focusParam);
    orbitHint.classList.add('is-hidden');
  }

  const sound = new HolidaySoundEngine();
  const slider = new TactileSliderControl(sliderTrack, sliderKnob, () => {
    sound.unlock();
  });

  let state: TreeSimulationState = createInitialState();
  let lastPhase: TreePhase | null = null;
  let telemetryTick = 0;

  const syncDomHud = (next: TreeSimulationState): void => {
    const snowCleared = 1 - next.snowRemaining;
    const rootStyle = document.documentElement.style;
    rootStyle.setProperty('--night', next.skyNightProgress.toFixed(3));
    rootStyle.setProperty('--light', next.lightCharge.toFixed(3));
    rootStyle.setProperty('--snow-cleared', snowCleared.toFixed(3));
    rootStyle.setProperty('--shake', next.shakeActivity.toFixed(3));

    appShell.dataset.phase = next.phase;
    appShell.dataset.night = next.skyNightProgress > 0.35 ? 'true' : 'false';

    snowMeterFill.style.width = `${Math.round(snowCleared * 100)}%`;
    lightMeterFill.style.width = `${Math.round(next.lightCharge * 100)}%`;

    if (lastPhase !== next.phase) {
      lastPhase = next.phase;
      const copy = PHASE_COPY[next.phase];
      phaseBadge.textContent = copy.badge;
      statusHint.textContent = copy.hint;
    }

    telemetryTick++;
    if (telemetryTick % 12 === 1) {
      const stats = stage.getRenderStats();
      appShell.dataset.modelReady = String(stats.modelReady);
      appShell.dataset.drawCalls = String(stats.drawCalls);
      appShell.dataset.triangles = String(stats.triangles);
      appShell.dataset.snappedBulbs = String(stats.snappedBulbs);
      appShell.dataset.snowSamples = String(stats.snowSamples);
      appShell.dataset.cameraAzimuth = String(stats.cameraAzimuthDeg);
    }
  };

  muteBtn.addEventListener('click', () => {
    const nextMuted = !sound.isMuted();
    sound.setMuted(nextMuted);
    muteBtn.setAttribute('aria-pressed', String(nextMuted));
    muteIcon.textContent = nextMuted ? '🔇' : '🔊';
    muteLabel.textContent = nextMuted ? '已静音' : '音效开';
    if (!nextMuted) {
      sound.unlock();
    }
  });

  resetBtn.addEventListener('click', () => {
    state = createInitialState();
    lastPhase = null;
    slider.reset();
    stage.resetParticles();
    syncDomHud(state);
  });

  window.addEventListener('resize', () => {
    stage.resize();
  });

  // Start rendering ambient sky & snowflakes immediately while GLB downloads in background
  stage.render(0, state);
  syncDomHud(state);

  let prevTimestamp = performance.now();
  const frame = (now: number): void => {
    const rawDt = Math.max(0, (now - prevTimestamp) / 1000);
    prevTimestamp = now;

    const clampedDt = Math.min(rawDt, 0.05);
    const sample = slider.sample(clampedDt);
    const input = sanitizeSliderInput(sample.position, clampedDt, sample.isDragging);
    const result = stepSimulation(state, input);
    state = result.state;

    if (result.events.length > 0) {
      stage.ingestEvents(result.events);
      sound.handleEvents(result.events);
    }

    stage.render(clampedDt, state);
    syncDomHud(state);

    window.requestAnimationFrame(frame);
  };
  window.requestAnimationFrame(frame);

  // Load all 3 optimized GLB models in parallel (mobile tier ~3.5 MB, desktop tier ~13.8 MB)
  const modelDir = isMobileTier ? './models/mobile' : './models';
  try {
    await stage.loadModel(
      {
        treeUrl: `${modelDir}/happy-christmas.glb`,
        archBearUrl: `${modelDir}/arch-bear.glb`,
        giantBearUrl: `${modelDir}/giant-bear.glb`,
        isMobile: isMobileTier,
      },
      (frac) => {
        const pct = Math.min(99, Math.max(6, Math.round(frac * 94)));
        loadingProgressFill.style.width = `${pct}%`;
        loadingPercent.textContent = `${pct}%`;
        if (pct >= 90) {
          loadingTitle.textContent = '正在铺上冬雪与灯光…';
        }
      },
    );
    loadingProgressFill.style.width = '100%';
    loadingPercent.textContent = '100%';
    stage.render(0, state);
    telemetryTick = 0;
    syncDomHud(state);
    window.setTimeout(() => {
      loadingOverlay.classList.add('is-hidden');
    }, 160);
  } catch (err) {
    loadingTitle.textContent = '3D 模型加载失败，请刷新重试';
    loadingPercent.textContent = '';
    console.error('Failed to load GLB model:', err);
  }
}

void bootstrap();
