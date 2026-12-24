import './styles/main.css';
import { HolidaySoundEngine } from './audio/soundEngine';
import {
  applyNebulaAction,
  createInitialState,
  createStateAtProgress,
  sanitizeSliderInput,
  stepSimulation,
} from './engine/physics';
import type { NebulaAction, TreeSimulationState } from './engine/types';
import {
  CameraGestureService,
  type CameraGestureStatus,
} from './gesture/cameraGestureService';
import type { GestureOutput } from './gesture/gestureController';
import type { NebulaGestureFieldInput, NebulaShapeId } from './scene3d/nebulaTree3d';
import { ChristmasTree3DStage } from './scene3d/scene3d';
import {
  createInitialGiftWrapState,
  evaluateGiftWrapChannels,
  stepGiftWrapProgress,
  type GiftWrapProgressState,
} from './ui/giftWrapProgress';
import {
  parseInspectionUrlParams,
  resolveLoadingPlan,
  resolveContextRestoredOutcome,
  type LoadingOverlayState,
} from './ui/overlayLifecycle';
import { TactileSliderControl } from './ui/sliderControl';

function requireElement<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) {
    throw new Error(`Missing required DOM element: #${id}`);
  }
  return el as T;
}

const UNWRAP_DURATION_MS = 520;
const CONTEXT_LOST_RECOVERY_TIMEOUT_MS = 8000;
const HD_CACHE_STORAGE_KEY = 'christmas-tree:hd-cached-sig:v1';
const HD_UPGRADE_DELAY_MS = 1400;
const BGM_PRELOAD_TIMEOUT_MS = 12000;
const LIT_PROMPT_SETTLE_MS = 420;

function withModelHash(relModelPath: string): string {
  const hashes = typeof __MODEL_ASSET_HASHES__ === 'object' ? __MODEL_ASSET_HASHES__ : {};
  const hash = hashes[relModelPath];
  return hash ? `./models/${relModelPath}?v=${hash}` : `./models/${relModelPath}`;
}

function getDesktopHdSignature(): string {
  const hashes = typeof __MODEL_ASSET_HASHES__ === 'object' ? __MODEL_ASSET_HASHES__ : {};
  return [
    hashes['happy-christmas.glb'] ?? '',
    hashes['arch-bear.glb'] ?? '',
    hashes['giant-bear.glb'] ?? '',
  ].join(':');
}

function readCachedDesktopHdReady(expectedSig: string): boolean {
  if (!expectedSig || expectedSig === '::') return false;
  try {
    return window.localStorage.getItem(HD_CACHE_STORAGE_KEY) === expectedSig;
  } catch {
    return false;
  }
}

function markDesktopHdCached(sig: string): void {
  if (!sig || sig === '::') return;
  try {
    window.localStorage.setItem(HD_CACHE_STORAGE_KEY, sig);
  } catch {
    // Ignore storage quota or private-mode restrictions
  }
}

async function bootstrap(): Promise<void> {
  const appShell = requireElement<HTMLElement>('appShell');
  const webglStage = requireElement<HTMLElement>('webglStage');
  const loadingOverlay = requireElement<HTMLElement>('loadingOverlay');
  const loadingProgressText = requireElement<HTMLElement>('loadingProgressText');
  const loadingPercent = requireElement<HTMLElement>('loadingPercent');
  const loadingEnterBtn = requireElement<HTMLButtonElement>('loadingEnterBtn');
  const loadingRetryBtn = requireElement<HTMLButtonElement>('loadingRetryBtn');
  const sliderTrack = requireElement<HTMLElement>('sliderTrack');
  const sliderKnob = requireElement<HTMLElement>('sliderKnob');
  const gestureBtn = requireElement<HTMLButtonElement>('gestureBtn');
  const gestureCamPanel = requireElement<HTMLElement>('gestureCamPanel');
  const gestureVideo = requireElement<HTMLVideoElement>('gestureVideo');
  const gestureCanvas = requireElement<HTMLCanvasElement>('gestureCanvas');
  const gestureBadge = requireElement<HTMLElement>('gestureBadge');
  const gestureCloseBtn = requireElement<HTMLButtonElement>('gestureCloseBtn');
  const gestureToast = requireElement<HTMLElement>('gestureToast');
  const muteBtn = requireElement<HTMLButtonElement>('muteBtn');
  const resetBtn = requireElement<HTMLButtonElement>('resetBtn');
  const nebulaEntrySlot = requireElement<HTMLElement>('nebulaEntrySlot');
  const nebulaEnterBtn = requireElement<HTMLButtonElement>('nebulaEnterBtn');
  const nebulaExitBtn = requireElement<HTMLButtonElement>('nebulaExitBtn');
  const nebulaGestureLegend = requireElement<HTMLElement>('nebulaGestureLegend');
  const legendChips = Array.from(
    nebulaGestureLegend.querySelectorAll<HTMLButtonElement>('.legend-chip[data-shape]'),
  );
  const snowResetOverlay = requireElement<HTMLElement>('snowResetOverlay');
  const snowResetVeil = requireElement<HTMLElement>('snowResetVeil');

  const parsedParams = parseInspectionUrlParams(window.location.search);
  const deviceMemoryGb =
    typeof (navigator as Navigator & { deviceMemory?: number }).deviceMemory === 'number'
      ? (navigator as Navigator & { deviceMemory?: number }).deviceMemory
      : null;
  const desktopHdSig = getDesktopHdSignature();
  const hasCachedDesktopHd = readCachedDesktopHdReady(desktopHdSig);
  let loadingPlan = resolveLoadingPlan({
    tierOverride: parsedParams.tierOverride,
    deviceMemoryGb,
    lowCapabilityGpu: false,
    hasCachedDesktopHd,
  });
  appShell.dataset.assetTier = loadingPlan.initialModelTier;
  appShell.dataset.hdUpgraded = loadingPlan.initialModelTier === 'desktop' ? 'true' : 'false';
  appShell.dataset.entered = 'false';

  const { angleDeg, focusPreset, skipEntryOverlay, treeMode, foliageVariant, baroqueVariant, archBearMode } =
    parsedParams;
  const proceduralOptions =
    treeMode === 'procedural'
      ? { foliageMode: foliageVariant, baroqueMode: baroqueVariant }
      : undefined;
  appShell.dataset.treeMode = treeMode;
  appShell.dataset.archBearMode = archBearMode;

  let isModelReady = false;
  let isContextLost = false;
  let hasEntered = false;
  let loadingState: LoadingOverlayState = 'loading';
  let stateBeforeContextLoss: LoadingOverlayState = 'loading';
  let unwrapTimerId: number | null = null;
  let unwrapRevealTimerId: number | null = null;
  let bloomPrewarmTimerId: number | null = null;
  let contextLostTimeoutId: number | null = null;
  let gesturePreloadTimerId: number | null = null;
  let gesturePreloadStarted = false;
  let gestureModelSettled = false;
  appShell.dataset.gestureModelReady = 'false';

  const startGestureModelPreload = (): void => {
    if (gesturePreloadStarted || !isModelReady) return;
    gesturePreloadStarted = true;
    if (gesturePreloadTimerId !== null) {
      window.clearTimeout(gesturePreloadTimerId);
      gesturePreloadTimerId = null;
    }
    void gestureService.preloadModel().then((ready) => {
      gestureModelSettled = true;
      appShell.dataset.gestureModelReady = ready ? 'true' : 'fallback';
      if (state.phase === 'lit_complete' && hasEntered && !snowWipeActive && !isContextLost) {
        scheduleNebulaPromptWhenReady();
      }
    });
  };

  function scheduleGestureModelPreload(): void {
    if (gesturePreloadStarted || !isModelReady) return;
    if (gesturePreloadTimerId !== null) {
      window.clearTimeout(gesturePreloadTimerId);
    }
    // Brief defer after unwrap so gift opening stays 60fps, then initialize MediaPipe HandLandmarker in background
    gesturePreloadTimerId = window.setTimeout(() => {
      gesturePreloadTimerId = null;
      if (isContextLost) return;
      startGestureModelPreload();
    }, 800);
  }

  let hdUpgradeTimerId: number | null = null;
  let hdUpgradeStarted = false;
  let unwrapLidStillOpaque = false;
  let rawDownloadProgress = 0;
  let giftWrapState: GiftWrapProgressState = createInitialGiftWrapState();
  let lastPercentText = '';
  let snowWipeActive = false;
  let snowWipeElapsed = 0;
  let snowWipeResetApplied = false;
  let activeLoadToken = 0;

  const clearContextLostTimer = (): void => {
    if (contextLostTimeoutId !== null) {
      window.clearTimeout(contextLostTimeoutId);
      contextLostTimeoutId = null;
    }
  };

  const clearUnwrapTimer = (): void => {
    if (unwrapTimerId !== null) {
      window.clearTimeout(unwrapTimerId);
      unwrapTimerId = null;
    }
    if (unwrapRevealTimerId !== null) {
      window.clearTimeout(unwrapRevealTimerId);
      unwrapRevealTimerId = null;
    }
    if (bloomPrewarmTimerId !== null) {
      window.clearTimeout(bloomPrewarmTimerId);
      bloomPrewarmTimerId = null;
    }
    unwrapLidStillOpaque = false;
  };

  const applyGiftWrapVisuals = (next: GiftWrapProgressState): void => {
    const ch = evaluateGiftWrapChannels(next);
    const s = loadingOverlay.style;
    s.setProperty('--ribbon-v', ch.verticalRibbon.toFixed(4));
    s.setProperty('--ribbon-h', ch.horizontalRibbon.toFixed(4));
    s.setProperty('--bow-tails', ch.bowTails.toFixed(4));
    s.setProperty('--bow-loops', ch.bowLoops.toFixed(4));
    s.setProperty('--bow-knot', ch.bowKnot.toFixed(4));

    const pctText = `${ch.displayPercent}%`;
    if (pctText !== lastPercentText) {
      lastPercentText = pctText;
      loadingPercent.textContent = pctText;
    }
  };

  const setLoadingOverlayState = (nextState: LoadingOverlayState, customLoadingLabel?: string): void => {
    loadingState = nextState;
    loadingOverlay.dataset.state = nextState;

    const isReady = nextState === 'ready';
    const isError = nextState === 'error';

    loadingEnterBtn.disabled = !isReady;
    loadingEnterBtn.tabIndex = isReady ? 0 : -1;
    loadingEnterBtn.setAttribute('aria-hidden', String(!isReady));

    loadingRetryBtn.hidden = !isError;
    loadingRetryBtn.disabled = !isError;

    if (nextState === 'loading') {
      loadingProgressText.textContent = customLoadingLabel ?? '正在打包圣诞礼物…';
    }

    if (isReady) {
      loadingOverlay.setAttribute('aria-label', '圣诞礼物打包完成，点击打开圣诞礼物');
    } else if (nextState === 'unwrapping') {
      loadingOverlay.setAttribute('aria-label', '正在拆开圣诞礼物');
    } else if (isError) {
      loadingOverlay.setAttribute('aria-label', '加载失败，请点击重新加载');
    } else {
      loadingOverlay.setAttribute('aria-label', customLoadingLabel ?? '正在打包圣诞礼物');
    }
  };

  const showLoadingOverlay = (nextState: LoadingOverlayState, customLoadingLabel?: string): void => {
    setLoadingOverlayState(nextState, customLoadingLabel);
    loadingOverlay.classList.remove('is-hidden');
    loadingOverlay.removeAttribute('aria-hidden');
  };

  const hideLoadingOverlay = (): void => {
    clearUnwrapTimer();
    if (
      document.activeElement instanceof HTMLElement &&
      loadingOverlay.contains(document.activeElement)
    ) {
      document.activeElement.blur();
    }
    loadingOverlay.classList.add('is-hidden');
    loadingOverlay.setAttribute('aria-hidden', 'true');
    loadingEnterBtn.disabled = true;
    loadingEnterBtn.tabIndex = -1;
    loadingEnterBtn.setAttribute('aria-hidden', 'true');
    loadingRetryBtn.hidden = true;
    loadingRetryBtn.disabled = true;
  };

  applyGiftWrapVisuals(giftWrapState);
  setLoadingOverlayState('loading');

  let stage: ChristmasTree3DStage;
  let finishSnowWipe = (): void => {};
  try {
    stage = new ChristmasTree3DStage(
      webglStage,
      () => {},
      loadingPlan.rendererLowTier,
      (lost) => {
        isContextLost = lost;
        if (lost) {
          stateBeforeContextLoss = loadingState;
          clearUnwrapTimer();
          clearContextLostTimer();
          if (snowWipeActive) {
            finishSnowWipe();
          }
          const lossLabel = hasEntered ? '3D 画面恢复中…' : '正在打包圣诞礼物…';
          showLoadingOverlay('loading', lossLabel);
          if (hasEntered) {
            lastPercentText = '';
            loadingPercent.textContent = '';
          }
          contextLostTimeoutId = window.setTimeout(() => {
            contextLostTimeoutId = null;
            if (isContextLost) {
              showLoadingOverlay('error');
            }
          }, CONTEXT_LOST_RECOVERY_TIMEOUT_MS);
        } else {
          clearContextLostTimer();
          const outcome = resolveContextRestoredOutcome({
            stateBeforeLoss: stateBeforeContextLoss,
            isModelReady,
            hasEntered,
            skipEntryOverlay,
          });
          if (isModelReady) {
            stage.render(0, state);
          }
          if (outcome.action === 'hide') {
            if (outcome.markEntered) {
              hasEntered = true;
              appShell.dataset.entered = 'true';
            }
            hideLoadingOverlay();
          } else {
            if (outcome.fillWrapComplete) {
              giftWrapState = {
                visualProgress: 1,
                rawDownloadProgress: 1,
                isModelReady: true,
                elapsedSec: giftWrapState.elapsedSec,
              };
              applyGiftWrapVisuals(giftWrapState);
            }
            showLoadingOverlay(outcome.state);
          }
        }
      },
    );
  } catch (err) {
    hideLoadingOverlay();
    const fallback = document.createElement('div');
    fallback.className = 'webgl-fallback';
    fallback.textContent =
      '当前浏览器未启用 WebGL 3D 硬件加速，暂时无法渲染 3D 圣诞树。请开启硬件加速或更换现代浏览器后重试。';
    webglStage.appendChild(fallback);
    console.error('WebGL initialization failed:', err);
    return;
  }

  // Re-evaluate progressive plan after WebGL capability probe (low-capability GPUs stay on fast tier)
  loadingPlan = resolveLoadingPlan({
    tierOverride: parsedParams.tierOverride,
    deviceMemoryGb,
    lowCapabilityGpu: stage.isLowCapabilityGpu(),
    hasCachedDesktopHd,
  });
  appShell.dataset.assetTier = loadingPlan.initialModelTier;
  appShell.dataset.hdUpgraded = loadingPlan.initialModelTier === 'desktop' ? 'true' : 'false';

  // Optional URL params (?angle=32, ?focus=giant-bear | arch-bear) for deterministic inspection
  if (angleDeg !== null) {
    stage.setCameraOrbitDeg(angleDeg, 5, true);
  }
  if (focusPreset !== null) {
    stage.setCameraFocusPreset(focusPreset);
  }

  // Defer 3.5 MB BGM download until initial 3D models finish loading so models get 100% of first-paint bandwidth
  const sound = new HolidaySoundEngine();

  const syncMuteButton = (): void => {
    const active = sound.isAudioActive();
    const showMuted = sound.isMuted() || !active;
    muteBtn.setAttribute('aria-pressed', String(showMuted));
    muteBtn.classList.toggle('is-muted', showMuted);
    muteBtn.setAttribute(
      'aria-label',
      showMuted ? '声音未开启，点击开启音效' : '音效已开，点击静音',
    );
  };
  sound.onStateChange(syncMuteButton);
  syncMuteButton();

  const enterExperience = (): void => {
    if (hasEntered || loadingState !== 'ready' || !isModelReady) return;
    // Critical iOS Safari unlock timing: execute synchronously inside direct click handler
    sound.setMuted(false);
    sound.unlock();
    syncMuteButton();

    hasEntered = true;
    setLoadingOverlayState('unwrapping');

    if (
      document.activeElement instanceof HTMLElement &&
      loadingOverlay.contains(document.activeElement)
    ) {
      document.activeElement.blur();
    }

    const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    clearUnwrapTimer();

    if (prefersReducedMotion) {
      appShell.dataset.entered = 'true';
    } else {
      // For the first ~95ms of unwrapping, the opaque gift lid still covers 100% of the canvas
      // while the ribbons peel away and audio unlocks; delay resuming 60fps WebGL + HUD reveal
      // right until the lid starts lifting so the click frame stays silky smooth.
      unwrapLidStillOpaque = true;
      unwrapRevealTimerId = window.setTimeout(() => {
        unwrapRevealTimerId = null;
        unwrapLidStillOpaque = false;
        if (!isContextLost) {
          appShell.dataset.entered = 'true';
        }
      }, 95);
    }

    unwrapTimerId = window.setTimeout(
      () => {
        unwrapTimerId = null;
        unwrapLidStillOpaque = false;
        if (!isContextLost) {
          appShell.dataset.entered = 'true';
          hideLoadingOverlay();
          scheduleBackgroundHdUpgrade();
          scheduleGestureModelPreload();
        }
      },
      prefersReducedMotion ? 220 : UNWRAP_DURATION_MS,
    );
  };

  loadingEnterBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    enterExperience();
  });

  loadingOverlay.addEventListener('click', (e) => {
    if (loadingState !== 'ready') return;
    if (e.target instanceof Node && loadingRetryBtn.contains(e.target)) return;
    enterExperience();
  });

  const unlockAudioFromGesture = (e: Event): void => {
    // Keep audio unlock on the loading overlay exclusively in the synchronous enter click handler,
    // and let muteBtn handle its own click behavior without double-toggling.
    if (!hasEntered) return;
    if (
      e.target instanceof Node &&
      (muteBtn.contains(e.target) || loadingOverlay.contains(e.target))
    ) {
      return;
    }
    sound.unlock();
    syncMuteButton();
  };
  // Cover all qualifying iOS Safari & desktop user-activation gestures
  for (const evtName of ['pointerdown', 'touchstart', 'touchend', 'pointerup', 'click', 'keydown'] as const) {
    window.addEventListener(evtName, unlockAudioFromGesture, { capture: true, passive: true });
  }
  const slider = new TactileSliderControl(sliderTrack, sliderKnob, () => {
    sound.unlock();
    syncMuteButton();
  });

  const sliderShellStyle = (sliderTrack.parentElement ?? document.documentElement).style;

  let state: TreeSimulationState = createInitialState();
  let telemetryTick = 0;
  let lastLightCss = '';
  let lastSnowCss = '';
  let lastShakeCss = '';
  let lastPhaseAttr = '';
  let lastNightAttr = '';
  let lastNebulaGatherAttr = '';
  let lastNebulaParticlesAttr = '';
  let lastNebulaShapeAttr: NebulaShapeId = 'tree';
  let lastGestureStatusAttr = 'idle';
  let nebulaPromptTimerId: number | null = null;
  let nebulaPromptOpen = false;
  let lastModelReady = '';

  const setNebulaPromptOpen = (open: boolean): void => {
    nebulaPromptOpen = open;
    appShell.dataset.nebulaPrompt = open ? 'open' : 'hidden';
    nebulaEntrySlot.setAttribute('aria-hidden', String(!open));
    nebulaEnterBtn.disabled = !open;
    nebulaEnterBtn.tabIndex = open ? 0 : -1;
    nebulaEnterBtn.setAttribute('aria-hidden', String(!open));
  };

  const clearNebulaPromptTimer = (): void => {
    if (nebulaPromptTimerId !== null) {
      window.clearTimeout(nebulaPromptTimerId);
      nebulaPromptTimerId = null;
    }
  };

  const scheduleNebulaPromptWhenReady = (): void => {
    clearNebulaPromptTimer();
    if (!gestureModelSettled && !gestureService.isModelReady()) {
      setNebulaPromptOpen(false);
      startGestureModelPreload();
      return;
    }
    nebulaPromptTimerId = window.setTimeout(() => {
      nebulaPromptTimerId = null;
      if (state.phase === 'lit_complete' && hasEntered && !snowWipeActive && !isContextLost) {
        setNebulaPromptOpen(true);
      }
    }, LIT_PROMPT_SETTLE_MS);
  };
  setNebulaPromptOpen(false);

  const syncNebulaShapeUi = (shape: NebulaShapeId): void => {
    lastNebulaShapeAttr = shape;
    appShell.dataset.nebulaShape = shape;
    for (const chip of legendChips) {
      const isMatch = chip.dataset.shape === shape;
      chip.dataset.active = String(isMatch);
      chip.setAttribute('aria-pressed', String(isMatch));
    }
  };
  syncNebulaShapeUi('tree');
  let lastDrawCalls = '';
  let lastTriangles = '';
  let lastSnappedBulbs = '';
  let lastSnowSamples = '';
  let lastCameraAzimuth = '';
  let lastCameraZoom = '';
  let lastCameraPan = '';

  const syncDomHud = (next: TreeSimulationState): void => {
    const snowCleared = 1 - next.snowRemaining;
    const lightCss = next.lightCharge.toFixed(2);
    const snowCss = snowCleared.toFixed(2);
    const shakeCss = next.shakeActivity.toFixed(2);

    if (lightCss !== lastLightCss) {
      lastLightCss = lightCss;
      sliderShellStyle.setProperty('--light', lightCss);
    }
    if (snowCss !== lastSnowCss) {
      lastSnowCss = snowCss;
      sliderShellStyle.setProperty('--snow-cleared', snowCss);
    }
    if (shakeCss !== lastShakeCss) {
      lastShakeCss = shakeCss;
      sliderShellStyle.setProperty('--shake', shakeCss);
    }

    if (next.phase !== lastPhaseAttr) {
      lastPhaseAttr = next.phase;
      appShell.dataset.phase = next.phase;

      const canExitNebula =
        next.phase === 'nebula_blooming' || next.phase === 'nebula_active';
      nebulaExitBtn.hidden = !canExitNebula;
      nebulaExitBtn.disabled = !canExitNebula;
      nebulaExitBtn.tabIndex = canExitNebula ? 0 : -1;
      nebulaExitBtn.setAttribute('aria-hidden', String(!canExitNebula));

      nebulaGestureLegend.setAttribute('aria-hidden', String(!canExitNebula));
      for (const chip of legendChips) {
        chip.disabled = !canExitNebula;
        chip.tabIndex = canExitNebula ? 0 : -1;
      }

      if (next.phase === 'lit_complete') {
        scheduleNebulaPromptWhenReady();
      } else {
        clearNebulaPromptTimer();
        if (nebulaPromptOpen) {
          setNebulaPromptOpen(false);
        }
      }

      // Hide & lock bottom slider once tree is fully lit (and throughout nebula transition & active view)
      if (!snowWipeActive) {
        const hideSlider =
          next.phase === 'lit_complete' ||
          next.phase === 'gathering_nebula' ||
          next.phase === 'singularity_ready' ||
          canExitNebula;
        slider.setDisabled(hideSlider);
      }
    }
    const gatherAttr = next.nebulaGatherProgress.toFixed(2);
    if (gatherAttr !== lastNebulaGatherAttr) {
      lastNebulaGatherAttr = gatherAttr;
      appShell.dataset.nebulaGather = gatherAttr;
    }
    const nightAttr = next.skyNightProgress > 0.35 ? 'true' : 'false';
    if (nightAttr !== lastNightAttr) {
      lastNightAttr = nightAttr;
      appShell.dataset.night = nightAttr;
    }

    telemetryTick++;
    if (telemetryTick % 4 === 1) {
      const stats = stage.getRenderStats();
      const modelReadyStr = String(stats.modelReady);
      const drawCallsStr = String(stats.drawCalls);
      const trianglesStr = String(stats.triangles);
      const snappedBulbsStr = String(stats.snappedBulbs);
      const snowSamplesStr = String(stats.snowSamples);
      const cameraAzimuthStr = String(stats.cameraAzimuthDeg);
      const cameraZoomStr = stats.cameraZoomScale.toFixed(2);
      const cameraPanStr = `${stats.cameraPanX.toFixed(2)},${stats.cameraPanY.toFixed(2)},${stats.cameraPanZ.toFixed(2)}`;
      if (modelReadyStr !== lastModelReady) {
        lastModelReady = modelReadyStr;
        appShell.dataset.modelReady = modelReadyStr;
      }
      if (drawCallsStr !== lastDrawCalls) {
        lastDrawCalls = drawCallsStr;
        appShell.dataset.drawCalls = drawCallsStr;
      }
      if (trianglesStr !== lastTriangles) {
        lastTriangles = trianglesStr;
        appShell.dataset.triangles = trianglesStr;
      }
      if (snappedBulbsStr !== lastSnappedBulbs) {
        lastSnappedBulbs = snappedBulbsStr;
        appShell.dataset.snappedBulbs = snappedBulbsStr;
      }
      if (snowSamplesStr !== lastSnowSamples) {
        lastSnowSamples = snowSamplesStr;
        appShell.dataset.snowSamples = snowSamplesStr;
      }
      if (cameraAzimuthStr !== lastCameraAzimuth) {
        lastCameraAzimuth = cameraAzimuthStr;
        appShell.dataset.cameraAzimuth = cameraAzimuthStr;
      }
      if (cameraZoomStr !== lastCameraZoom) {
        lastCameraZoom = cameraZoomStr;
        appShell.dataset.cameraZoom = cameraZoomStr;
      }
      if (stats.proceduralBuildMs > 0) {
        appShell.dataset.proceduralBuildMs = String(stats.proceduralBuildMs);
      }
      const nebulaParticlesStr = String(stats.nebulaParticles);
      if (nebulaParticlesStr !== lastNebulaParticlesAttr) {
        lastNebulaParticlesAttr = nebulaParticlesStr;
        appShell.dataset.nebulaParticles = nebulaParticlesStr;
      }
      if (cameraPanStr !== lastCameraPan) {
        lastCameraPan = cameraPanStr;
        appShell.dataset.cameraPan = cameraPanStr;
      }
    }
  };

  const triggerNebulaAction = (action: NebulaAction): boolean => {
    if (!isModelReady || !hasEntered || snowWipeActive || isContextLost) return false;
    const res = applyNebulaAction(state, action);
    if (res.state === state) return false;
    state = res.state;
    if (action.kind === 'enter_nebula') {
      clearNebulaPromptTimer();
      setNebulaPromptOpen(false);
      stage.setNebulaShape('tree', true);
      syncNebulaShapeUi('tree');
    } else if (action.kind === 'exit_nebula') {
      slider.reset();
      if (gestureService.getStatus() === 'running' || gestureService.getStatus() === 'loading') {
        gestureService.stop();
      }
    }
    if (res.events.length > 0) {
      stage.ingestEvents(res.events, state);
      sound.handleEvents(res.events);
    }
    syncDomHud(state);
    return true;
  };

  const applyNebulaShapeSelection = (shape: NebulaShapeId): void => {
    if (state.phase !== 'nebula_blooming' && state.phase !== 'nebula_active') return;
    stage.setNebulaShape(shape);
    syncNebulaShapeUi(shape);
  };

  for (const chip of legendChips) {
    chip.addEventListener('click', () => {
      const shape = chip.dataset.shape as NebulaShapeId | undefined;
      if (!shape) return;
      applyNebulaShapeSelection(shape);
    });
  }

  nebulaEnterBtn.addEventListener('click', () => {
    sound.unlock();
    syncMuteButton();
    // Synchronously request local webcam permission on user confirmation of the prompt notice
    if (gestureService.getStatus() === 'idle' || gestureService.getStatus() === 'error') {
      void gestureService.start();
    }
    triggerNebulaAction({ kind: 'enter_nebula', source: 'button' });
  });

  nebulaExitBtn.addEventListener('click', () => {
    triggerNebulaAction({ kind: 'exit_nebula', source: 'button' });
  });

  // === Local On-Device Camera Hand Gesture Controller (lazy-loaded on click) ===
  let gestureToastTimerId: number | null = null;
  const showGestureToast = (msg: string, durationMs = 2600): void => {
    if (!msg) return;
    gestureToast.textContent = msg;
    gestureToast.classList.add('is-visible');
    gestureToast.setAttribute('aria-hidden', 'false');
    if (gestureToastTimerId !== null) {
      window.clearTimeout(gestureToastTimerId);
    }
    gestureToastTimerId = window.setTimeout(() => {
      gestureToastTimerId = null;
      gestureToast.classList.remove('is-visible');
      gestureToast.setAttribute('aria-hidden', 'true');
    }, durationMs);
  };

  let lastGestureHandCx: number | null = null;
  let lastGestureHandCy: number | null = null;
  let lastGesturePulseMs = 0;

  const syncGestureStatusUi = (status: CameraGestureStatus, message: string): void => {
    if (status !== lastGestureStatusAttr) {
      lastGestureStatusAttr = status;
      appShell.dataset.gestureStatus = status;
    }
    gestureCamPanel.dataset.status = status;
    const panelVisible = status === 'running';
    gestureCamPanel.setAttribute('aria-hidden', String(!panelVisible));
    gestureBtn.setAttribute('aria-pressed', String(status === 'running'));
    gestureBtn.classList.toggle('is-loading', status === 'loading');
    gestureBtn.setAttribute(
      'aria-label',
      status === 'running' ? '手势识别已开启，点击关闭' : '开启摄像头手势识别',
    );
    if (status === 'idle' || status === 'error') {
      lastGestureHandCx = null;
      lastGestureHandCy = null;
      stage.setNebulaGestureField({ handActive: 0, curl: 0 });
    }
    if (message) {
      showGestureToast(message, status === 'error' ? 3600 : 2400);
    }
  };

  const handleGestureFrame = (out: GestureOutput): void => {
    if (!isModelReady || !hasEntered || snowWipeActive || isContextLost) {
      return;
    }

    if (!out.committed) {
      lastGestureHandCx = null;
      lastGestureHandCy = null;
      stage.setNebulaGestureField({ handActive: 0, curl: 0 });
      return;
    }

    // 1. At singularity_ready, opening palm (five) or finger-heart wakes the 26,000-particle nebula directly!
    if (state.phase === 'singularity_ready') {
      if (out.label === 'five' || out.label === 'heart') {
        sound.unlock();
        syncMuteButton();
        if (triggerNebulaAction({ kind: 'enter_nebula', source: 'gesture' })) {
          showGestureToast('星云已唤醒 · 挥动手掌可 360° 旋转观赏', 2800);
        }
      }
      lastGestureHandCx = null;
      lastGestureHandCy = null;
      return;
    }

    // 2. Inside 26,000-particle nebula mode:
    //    ✌️ two -> galaxy (银河), ✊ fist -> core (星核), 🖐 five -> tree (圣诞树),
    //    🫰 heart -> heart (爱心), ☝️ point -> flake (雪花).
    //    Hand movement smoothly orbits the 3D nebula in 360° yaw & elevation;
    //    tree / flake / core / heart stay 100% geometrically pristine (ZERO weird particle warping!).
    if (state.phase === 'nebula_blooming' || state.phase === 'nebula_active') {
      const nx = out.label === 'point' ? out.tipX : out.cx;
      const ny = out.label === 'point' ? out.tipY : out.cy;
      const worldHandPos = {
        x: (nx - 0.5) * 8.4,
        y: 0.65 + (1 - ny) * 6.4,
        z: 1.5,
      };

      // Smooth 2-axis hand motion rotates the 3D sculpture 360° horizontally & gently tilts elevation
      if (lastGestureHandCx !== null && lastGestureHandCy !== null) {
        const dx = nx - lastGestureHandCx;
        const dy = ny - lastGestureHandCy;
        const moveAz = Math.abs(dx) > 0.002 && Math.abs(dx) < 0.28 ? dx * 5.2 : 0;
        const moveEl = Math.abs(dy) > 0.0025 && Math.abs(dy) < 0.25 ? dy * 2.2 : 0;
        if (moveAz !== 0 || moveEl !== 0) {
          stage.nudgeNebulaOrbitFromGesture(moveAz, moveEl);
        }
      }
      lastGestureHandCx = nx;
      lastGestureHandCy = ny;

      const now = performance.now();
      if (out.label === 'two') {
        if (lastNebulaShapeAttr !== 'galaxy') syncNebulaShapeUi('galaxy');
        const canPulse = out.justEntered || now - lastGesturePulseMs > 950;
        if (canPulse) lastGesturePulseMs = now;
        stage.setNebulaGestureField({
          shape: 'galaxy',
          handPos: worldHandPos,
          handActive: 0.72,
          handMode: 1,
          handPower: 0.76,
          curl: 0.9,
          triggerPulseAt: canPulse ? worldHandPos : null,
        });
      } else if (out.label === 'fist') {
        if (lastNebulaShapeAttr !== 'core') syncNebulaShapeUi('core');
        stage.setNebulaGestureField({
          shape: 'core',
          handActive: 0,
          curl: 0,
        });
      } else if (out.label === 'five') {
        if (lastNebulaShapeAttr !== 'tree') syncNebulaShapeUi('tree');
        stage.setNebulaGestureField({
          shape: 'tree',
          handActive: 0,
          curl: 0,
        });
      } else if (out.label === 'heart') {
        if (lastNebulaShapeAttr !== 'heart') syncNebulaShapeUi('heart');
        stage.setNebulaGestureField({
          shape: 'heart',
          handActive: 0,
          curl: 0,
        });
      } else if (out.label === 'point') {
        if (lastNebulaShapeAttr !== 'flake') syncNebulaShapeUi('flake');
        stage.setNebulaGestureField({
          shape: 'flake',
          handActive: 0,
          curl: 0,
        });
      }
    }
  };

  const gestureService = new CameraGestureService(
    gestureVideo,
    gestureCanvas,
    gestureBadge,
    {
      onStatusChange: syncGestureStatusUi,
      onGestureFrame: (out) => handleGestureFrame(out),
    },
  );
  appShell.dataset.gestureStatus = 'idle';

  gestureBtn.addEventListener('click', () => {
    if (!isModelReady || !hasEntered || isContextLost) return;
    sound.unlock();
    syncMuteButton();
    void gestureService.toggle();
  });

  gestureCloseBtn.addEventListener('click', () => {
    gestureService.stop();
  });

  // Expose decoupled gesture-ready bridge so automated tests & external gesture adapters plug in cleanly
  (
    window as Window & {
      __christmasTreeNebula?: {
        triggerAction: (action: NebulaAction) => boolean;
        setGestureField: (input: NebulaGestureFieldInput) => void;
        getPhase: () => TreeSimulationState['phase'];
        getGatherProgress: () => number;
        getBloomProgress: () => number;
        getGestureStatus: () => CameraGestureStatus;
        simulateGesture: (out: GestureOutput) => void;
      };
    }
  ).__christmasTreeNebula = {
    triggerAction: triggerNebulaAction,
    setGestureField: (input) => stage.setNebulaGestureField(input),
    getPhase: () => state.phase,
    getGatherProgress: () => state.nebulaGatherProgress,
    getBloomProgress: () => state.nebulaBloomProgress,
    getGestureStatus: () => gestureService.getStatus(),
    simulateGesture: (out) => handleGestureFrame(out),
  };

  muteBtn.addEventListener('click', () => {
    // If audio is not active yet (either muted or blocked by Safari), a single tap unlocks & turns sound on
    if (!sound.isAudioActive()) {
      sound.setMuted(false);
      sound.unlock();
    } else {
      sound.setMuted(true);
    }
    syncMuteButton();
  });

  const SNOW_WIPE_APPROACH_SEC = 1.95;
  const SNOW_WIPE_HOLD_SEC = 0.25;
  const SNOW_WIPE_FADE_SEC = 0.95;
  const SNOW_WIPE_TOTAL_SEC =
    SNOW_WIPE_APPROACH_SEC + SNOW_WIPE_HOLD_SEC + SNOW_WIPE_FADE_SEC;

  finishSnowWipe = (): void => {
    snowWipeActive = false;
    snowWipeResetApplied = false;
    slider.setDisabled(false);
    resetBtn.classList.remove('is-resnowing');
    snowResetOverlay.classList.remove('is-active');
    snowResetVeil.style.opacity = '0';
    stage.setSnowCrystalTransition(false, 0, 0, 0);
  };

  resetBtn.addEventListener('click', () => {
    if (!isModelReady || !hasEntered || snowWipeActive || isContextLost) return;
    clearNebulaPromptTimer();
    setNebulaPromptOpen(false);
    if (gestureService.getStatus() === 'running' || gestureService.getStatus() === 'loading') {
      gestureService.stop();
    }
    snowWipeActive = true;
    snowWipeElapsed = 0;
    snowWipeResetApplied = false;
    slider.setDisabled(true);
    if (document.activeElement === sliderTrack) {
      sliderTrack.blur();
    }
    resetBtn.classList.add('is-resnowing');
    snowResetOverlay.classList.add('is-active');
    snowResetVeil.style.opacity = '0';
    stage.setSnowCrystalTransition(true, 0, 1, 0);
  });

  window.addEventListener('resize', () => {
    stage.resize();
    slider.invalidateMetrics();
  });

  // Start rendering ambient sky & snowflakes immediately while GLB downloads in background
  stage.render(0, state, 0);
  syncDomHud(state);

  let rafId: number | null = null;
  let prevTimestamp = performance.now();

  const frame = (now: number): void => {
    rafId = null;
    if (document.hidden) return;

    const rawDt = Math.max(0, (now - prevTimestamp) / 1000);
    prevTimestamp = now;

    const clampedDt = Math.min(rawDt, 0.05);
    if (isContextLost) {
      rafId = window.requestAnimationFrame(frame);
      return;
    }

    if (!hasEntered && loadingState === 'loading') {
      giftWrapState = stepGiftWrapProgress(
        giftWrapState,
        rawDownloadProgress,
        isModelReady,
        clampedDt,
      );
      applyGiftWrapVisuals(giftWrapState);
      if (!skipEntryOverlay && evaluateGiftWrapChannels(giftWrapState).isWrapComplete) {
        showLoadingOverlay('ready');
        // Once ribbons & bow are settled and waiting for the user's click, silently pre-warm Bloom
        if (bloomPrewarmTimerId === null) {
          bloomPrewarmTimerId = window.setTimeout(() => {
            bloomPrewarmTimerId = null;
            if (!hasEntered && loadingState === 'ready' && !isContextLost) {
              stage.prewarmBloom();
            }
          }, 380);
        }
      }
    }

    let snowfallBoost = 0;
    let renderedThisFrame = false;
    if (isModelReady && hasEntered) {
      if (snowWipeActive) {
        snowWipeElapsed += clampedDt;
        const tWipe = snowWipeElapsed;

        if (tWipe < SNOW_WIPE_APPROACH_SEC) {
          const p = Math.min(1, tWipe / SNOW_WIPE_APPROACH_SEC);
          // Bloom frosted white-out veil gently only in the final third as the 3D crystal fills the lens
          const veilP = Math.max(0, Math.min(1, (p - 0.64) / 0.34));
          const veilOpacity = veilP * veilP * (3 - 2 * veilP);
          snowResetVeil.style.opacity = veilOpacity.toFixed(3);
          stage.setSnowCrystalTransition(true, p, 1, tWipe);
          snowfallBoost = Math.sin(p * Math.PI) * 0.85;
        } else if (tWipe < SNOW_WIPE_APPROACH_SEC + SNOW_WIPE_HOLD_SEC) {
          // 3D crystal & frosted white-out cover 100% of the viewport: snap tree cleanly back to initial state
          if (!snowWipeResetApplied) {
            snowWipeResetApplied = true;
            slider.reset();
            stage.resetParticles();
            state = createStateAtProgress(1, 0, state.elapsedTime);
            stage.setSnowCrystalTransition(false, 1, 0, tWipe);
            stage.render(0, state, 0);
            syncDomHud(state);
            renderedThisFrame = true;
          }
          snowResetVeil.style.opacity = '1';
        } else if (tWipe < SNOW_WIPE_TOTAL_SEC) {
          if (!snowWipeResetApplied) {
            snowWipeResetApplied = true;
            slider.reset();
            stage.resetParticles();
            state = createStateAtProgress(1, 0, state.elapsedTime);
            stage.setSnowCrystalTransition(false, 1, 0, tWipe);
            stage.render(0, state, 0);
            syncDomHud(state);
            renderedThisFrame = true;
          }
          const q = Math.min(
            1,
            (tWipe - SNOW_WIPE_APPROACH_SEC - SNOW_WIPE_HOLD_SEC) / SNOW_WIPE_FADE_SEC,
          );
          const fadeOut = 1 - q * q * (3 - 2 * q);
          snowResetVeil.style.opacity = fadeOut.toFixed(3);
          snowfallBoost = fadeOut * 0.4;
        } else {
          if (!snowWipeResetApplied) {
            slider.reset();
            stage.resetParticles();
            state = createStateAtProgress(1, 0, state.elapsedTime);
            stage.render(0, state, 0);
            syncDomHud(state);
            renderedThisFrame = true;
          }
          finishSnowWipe();
        }
      } else {
        const sample = slider.sample(clampedDt);
        const input = sanitizeSliderInput(sample.position, clampedDt, sample.isDragging);
        const result = stepSimulation(state, input);
        state = result.state;

        if (result.events.length > 0) {
          stage.ingestEvents(result.events, state);
          sound.handleEvents(result.events);
        }
      }
    }

    // While the opaque full-screen gift-box lid covers 100% of the viewport, skip redundant
    // background WebGL frames so 100% of CPU/GPU budget goes to silky ribbon wrapping & model decode.
    const isCoveredByOpaqueGiftLid =
      unwrapLidStillOpaque ||
      (!hasEntered &&
        (loadingState === 'loading' || loadingState === 'ready' || loadingState === 'error'));
    if (!isCoveredByOpaqueGiftLid && !renderedThisFrame) {
      stage.render(clampedDt, state, snowfallBoost);
      syncDomHud(state);
    }

    rafId = window.requestAnimationFrame(frame);
  };

  const startLoop = (): void => {
    if (rafId !== null || document.hidden) return;
    prevTimestamp = performance.now();
    rafId = window.requestAnimationFrame(frame);
  };

  document.addEventListener('visibilitychange', () => {
    sound.setPageHidden(document.hidden);
    if (document.hidden) {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
    } else {
      startLoop();
    }
  });

  startLoop();

  const buildTierAssets = (tier: 'desktop' | 'mobile') => {
    const prefix = tier === 'mobile' ? 'mobile/' : '';
    const archBearFile = archBearMode === 'blender' ? 'arch-bear-blender.glb' : 'arch-bear.glb';
    return {
      treeUrl: withModelHash(`${prefix}happy-christmas.glb`),
      archBearUrl: withModelHash(`${prefix}${archBearFile}`),
      giantBearUrl: withModelHash(`${prefix}giant-bear.glb`),
      textSignUrl: withModelHash('happy-christmas-text.glb'),
      isMobile: tier === 'mobile',
    };
  };

  const cancelHdUpgradeTimer = (): void => {
    if (hdUpgradeTimerId !== null) {
      window.clearTimeout(hdUpgradeTimerId);
      hdUpgradeTimerId = null;
    }
  };

  function scheduleBackgroundHdUpgrade(): void {
    if (!loadingPlan.shouldUpgradeToDesktop || hdUpgradeStarted || !isModelReady) return;
    hdUpgradeStarted = true;
    cancelHdUpgradeTimer();
    hdUpgradeTimerId = window.setTimeout(() => {
      hdUpgradeTimerId = null;
      void stage
        .upgradeModelSeamlessly(
          buildTierAssets('desktop'),
          () => state,
          () => snowWipeActive || state.shakeActivity > 0.15,
          proceduralOptions,
        )
        .then((upgraded) => {
          if (upgraded) {
            markDesktopHdCached(desktopHdSig);
            appShell.dataset.assetTier = 'desktop';
            appShell.dataset.hdUpgraded = 'true';
            telemetryTick = 0;
            syncDomHud(state);
          }
        });
    }, HD_UPGRADE_DELAY_MS);
  }

  const loadSceneModels = async (): Promise<void> => {
    const token = ++activeLoadToken;
    clearUnwrapTimer();
    clearContextLostTimer();
    cancelHdUpgradeTimer();
    hdUpgradeStarted = false;
    isModelReady = false;
    rawDownloadProgress = 0;
    giftWrapState = createInitialGiftWrapState();
    lastPercentText = '';
    applyGiftWrapVisuals(giftWrapState);
    showLoadingOverlay('loading');

    try {
      let modelFrac = 0;
      let bgmFrac = 0;
      const syncCombinedDownload = (): void => {
        if (token !== activeLoadToken) return;
        rawDownloadProgress = Math.max(rawDownloadProgress, modelFrac * 0.8 + bgmFrac * 0.2);
      };

      // Fetch 3D models & background music in parallel; wait until BOTH complete before showing "打开圣诞礼物"
      // (with a safe timeout fallback so a stalled audio request can never permanently block entry).
      const bgmReadyPromise = Promise.race([
        sound.preloadBgm((f) => {
          bgmFrac = Math.max(bgmFrac, f);
          syncCombinedDownload();
        }),
        new Promise<boolean>((resolve) => {
          window.setTimeout(() => resolve(false), BGM_PRELOAD_TIMEOUT_MS);
        }),
      ]);

      await Promise.all([
        stage.loadModel(
          buildTierAssets(loadingPlan.initialModelTier),
          (fraction) => {
            modelFrac = Math.max(modelFrac, fraction);
            syncCombinedDownload();
          },
          proceduralOptions,
        ),
        bgmReadyPromise,
      ]);
      if (token !== activeLoadToken) return;
      rawDownloadProgress = 1;
      isModelReady = true;
      if (loadingPlan.initialModelTier === 'desktop') {
        markDesktopHdCached(desktopHdSig);
      }
      // Yield one frame after shader/bloom prewarm before painting the resting snow-covered scene
      // into the hidden canvas so two heavy GPU passes never stack into a single frame.
      await new Promise<void>((r) => window.requestAnimationFrame(() => r()));
      if (token !== activeLoadToken) return;
      stage.render(0, state);
      telemetryTick = 0;
      syncDomHud(state);

      if (isContextLost) {
        return;
      }

      if (skipEntryOverlay) {
        stage.prewarmBloom();
        hasEntered = true;
        appShell.dataset.entered = 'true';
        hideLoadingOverlay();
        scheduleBackgroundHdUpgrade();
        scheduleGestureModelPreload();
      }
    } catch (err) {
      if (token !== activeLoadToken) return;
      clearUnwrapTimer();
      showLoadingOverlay('error');
      console.error('Failed to load GLB model:', err);
    }
  };

  loadingRetryBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    void loadSceneModels();
  });

  void loadSceneModels();
}

void bootstrap();
