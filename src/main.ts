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
import {
  computeGestureOrbitDelta,
  GESTURE_LABELS_ZH,
  GestureZoomTracker,
  type GestureOutput,
} from './gesture/gestureController';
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
  type ArchBearSourceMode,
  type LoadingOverlayState,
  type TreeSourceMode,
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
const LIT_MIN_VIEW_DURATION_MS = 10000;

function withModelHash(relModelPath: string): string {
  const hashes = typeof __MODEL_ASSET_HASHES__ === 'object' ? __MODEL_ASSET_HASHES__ : {};
  const hash = hashes[relModelPath];
  return hash ? `./models/${relModelPath}?v=${hash}` : `./models/${relModelPath}`;
}

function getDesktopHdSignature(
  treeMode: TreeSourceMode,
  archBearMode: ArchBearSourceMode,
): string {
  const hashes = typeof __MODEL_ASSET_HASHES__ === 'object' ? __MODEL_ASSET_HASHES__ : {};
  const archBearFile = archBearMode === 'blender' ? 'arch-bear-blender.glb' : 'arch-bear.glb';
  const treeKey = treeMode === 'procedural' ? 'happy-christmas-text.glb' : 'happy-christmas.glb';
  return [
    treeMode,
    hashes[treeKey] ?? '',
    hashes[archBearFile] ?? '',
    hashes['giant-bear.glb'] ?? '',
  ].join(':');
}

function readCachedDesktopHdReady(expectedSig: string): boolean {
  if (!expectedSig || expectedSig.endsWith(':::')) return false;
  try {
    return window.localStorage.getItem(HD_CACHE_STORAGE_KEY) === expectedSig;
  } catch {
    return false;
  }
}

function markDesktopHdCached(sig: string): void {
  if (!sig || sig.endsWith(':::')) return;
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
  const gestureCamPanel = requireElement<HTMLElement>('gestureCamPanel');
  const gestureVideo = requireElement<HTMLVideoElement>('gestureVideo');
  const gestureCanvas = requireElement<HTMLCanvasElement>('gestureCanvas');
  const gestureBadge = requireElement<HTMLElement>('gestureBadge');
  const gestureCloseBtn = requireElement<HTMLButtonElement>('gestureCloseBtn');
  const gestureToast = requireElement<HTMLElement>('gestureToast');
  const muteBtn = requireElement<HTMLButtonElement>('muteBtn');
  const nebulaEntrySlot = requireElement<HTMLElement>('nebulaEntrySlot');
  const nebulaEnterBtn = requireElement<HTMLButtonElement>('nebulaEnterBtn');
  const nebulaExitBtn = requireElement<HTMLButtonElement>('nebulaExitBtn');
  const nebulaGestureLegend = requireElement<HTMLElement>('nebulaGestureLegend');
  const legendChips = Array.from(
    nebulaGestureLegend.querySelectorAll<HTMLButtonElement>('.legend-chip[data-shape]'),
  );

  const parsedParams = parseInspectionUrlParams(window.location.search);
  const deviceMemoryGb =
    typeof (navigator as Navigator & { deviceMemory?: number }).deviceMemory === 'number'
      ? (navigator as Navigator & { deviceMemory?: number }).deviceMemory
      : null;
  const desktopHdSig = getDesktopHdSignature(parsedParams.treeMode, parsedParams.archBearMode);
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
      if (state.phase === 'lit_complete' && hasEntered && !isContextLost) {
        tryOpenNebulaPrompt();
      }
    });
  };

  function scheduleGestureModelPreload(): void {
    if (gesturePreloadStarted || !isModelReady) return;
    if (gesturePreloadTimerId !== null) {
      window.clearTimeout(gesturePreloadTimerId);
    }
    // Brief defer after unwrap so gift opening stays 60fps, then initialize MediaPipe HandLandmarker
    // from the already-prefetched parallel buffers in the background.
    gesturePreloadTimerId = window.setTimeout(() => {
      gesturePreloadTimerId = null;
      if (isContextLost) return;
      startGestureModelPreload();
    }, 250);
  }

  let hdUpgradeTimerId: number | null = null;
  let hdUpgradeStarted = false;
  let unwrapLidStillOpaque = false;
  let rawDownloadProgress = 0;
  let giftWrapState: GiftWrapProgressState = createInitialGiftWrapState();
  let lastPercentText = '';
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
            stateBeforeLoss: loadingState === 'error' ? 'error' : stateBeforeContextLoss,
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
            if (state.phase === 'lit_complete' && hasEntered) {
              if (awaitingFistToEnterNebula && !gestureService.isRunning()) {
                setAwaitingFistToEnterNebula(false);
                bypassCameraOnNextEnter = true;
              }
              tryOpenNebulaPrompt();
              if (nebulaPromptOpen && !isAwaitingCameraForNebula) {
                nebulaEnterBtn.disabled = false;
              }
            }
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
  let lastNebulaShapeAttr: NebulaShapeId = 'core';
  let lastGestureStatusAttr = 'idle';
  let nebulaPromptTimerId: number | null = null;
  let litMinDurationElapsed = false;
  let nebulaPromptOpen = false;
  let isAwaitingCameraForNebula = false;
  let awaitingFistToEnterNebula = false;
  let awaitingFiveToReleaseTree = false;
  let autoCameraPromptedThisLitCycle = false;
  let bypassCameraOnNextEnter = false;
  let lastModelReady = '';

  const setAwaitingFistToEnterNebula = (waiting: boolean): void => {
    awaitingFistToEnterNebula = waiting;
    appShell.dataset.awaitingFist = String(waiting);
  };
  setAwaitingFistToEnterNebula(false);

  const setAwaitingFiveToReleaseTree = (waiting: boolean): void => {
    awaitingFiveToReleaseTree = waiting;
    appShell.dataset.awaitingFive = String(waiting);
  };
  setAwaitingFiveToReleaseTree(false);

  const setNebulaPromptOpen = (open: boolean): void => {
    nebulaPromptOpen = open;
    appShell.dataset.nebulaPrompt = open ? 'open' : 'hidden';
    nebulaEntrySlot.setAttribute('aria-hidden', String(!open));
    nebulaEnterBtn.disabled = !open || isAwaitingCameraForNebula;
    nebulaEnterBtn.tabIndex = open ? 0 : -1;
    nebulaEnterBtn.setAttribute('aria-hidden', String(!open));
  };

  const clearNebulaPromptTimer = (): void => {
    if (nebulaPromptTimerId !== null) {
      window.clearTimeout(nebulaPromptTimerId);
      nebulaPromptTimerId = null;
    }
    litMinDurationElapsed = false;
  };

  const enterFistWaitStage = (): void => {
    setNebulaPromptOpen(false);
    setAwaitingFistToEnterNebula(true);
    gestureService.setGuidedPrompt('fist', '握拳凝聚能量 ✊');
    showGestureToast('握拳凝聚能量 ✊', 5500);
  };

  const promptCameraAlongsideNebulaButton = async (): Promise<void> => {
    if (
      autoCameraPromptedThisLitCycle ||
      isAwaitingCameraForNebula ||
      state.phase !== 'lit_complete' ||
      !hasEntered ||
      isContextLost
    ) {
      return;
    }
    autoCameraPromptedThisLitCycle = true;
    isAwaitingCameraForNebula = true;
    nebulaEnterBtn.disabled = true;

    gestureService.setGuidedPrompt('fist', '握拳凝聚能量 ✊');
    const cameraReady = await gestureService.start({ silent: true });

    isAwaitingCameraForNebula = false;
    // Re-unlock audio cleanly after iOS Safari / WeChat native camera permission dialog interruption
    sound.unlock();
    syncMuteButton();

    if (state.phase !== 'lit_complete' || !hasEntered || isContextLost) {
      gestureService.clearGuidedPrompt();
      if (cameraReady) {
        gestureService.stop();
      }
      nebulaEnterBtn.disabled = !nebulaPromptOpen;
      return;
    }

    if (cameraReady) {
      enterFistWaitStage();
      return;
    }

    // Camera denied or unavailable: keep "进入星云" button active for direct one-tap fallback
    gestureService.clearGuidedPrompt();
    const errKind = gestureService.getLastErrorKind();
    if (errKind === 'denied' || errKind === 'not_found' || errKind === 'unsupported') {
      bypassCameraOnNextEnter = true;
    }
    setNebulaPromptOpen(true);
  };

  // Show nebula entry prompt only when BOTH >=10s have elapsed in lit_complete AND gesture model is ready
  // (i.e. max(10s, gestureModelLoadDuration)), and request camera permission simultaneously.
  const tryOpenNebulaPrompt = (): void => {
    if (
      state.phase !== 'lit_complete' ||
      !hasEntered ||
      isContextLost ||
      isAwaitingCameraForNebula ||
      awaitingFistToEnterNebula
    ) {
      return;
    }
    if (!litMinDurationElapsed) return;
    if (!gestureModelSettled && !gestureService.isModelReady()) {
      startGestureModelPreload();
      return;
    }
    setNebulaPromptOpen(true);
    if (!autoCameraPromptedThisLitCycle && !bypassCameraOnNextEnter) {
      void promptCameraAlongsideNebulaButton();
    }
  };

  const beginLitNightPromptGate = (): void => {
    clearNebulaPromptTimer();
    autoCameraPromptedThisLitCycle = false;
    bypassCameraOnNextEnter = false;
    setAwaitingFistToEnterNebula(false);
    setAwaitingFiveToReleaseTree(false);
    setNebulaPromptOpen(false);
    startGestureModelPreload();
    nebulaPromptTimerId = window.setTimeout(() => {
      nebulaPromptTimerId = null;
      litMinDurationElapsed = true;
      tryOpenNebulaPrompt();
    }, LIT_MIN_VIEW_DURATION_MS);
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
  syncNebulaShapeUi('core');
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
        beginLitNightPromptGate();
      } else {
        clearNebulaPromptTimer();
        if (nebulaPromptOpen) {
          setNebulaPromptOpen(false);
        }
        // Right when realistic -> nebula condensation transition finishes (nebula_active),
        // guide camera-enabled users to open all five fingers to release energy into the Christmas tree!
        if (
          next.phase === 'nebula_active' &&
          awaitingFiveToReleaseTree &&
          gestureService.isRunning()
        ) {
          gestureService.setGuidedPrompt('five', '张开五指释放能量 🖐');
          showGestureToast('张开五指释放能量 🖐', 5500);
        }
      }

      // Hide & lock bottom slider once tree is fully lit (and throughout nebula transition & active view)
      const hideSlider =
        next.phase === 'lit_complete' ||
        next.phase === 'gathering_nebula' ||
        next.phase === 'singularity_ready' ||
        canExitNebula;
      slider.setDisabled(hideSlider);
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

  const gestureZoomTracker = new GestureZoomTracker();

  const triggerNebulaAction = (action: NebulaAction): boolean => {
    if (!isModelReady || !hasEntered || isContextLost) return false;
    const res = applyNebulaAction(state, action);
    if (res.state === state) return false;
    state = res.state;
    if (action.kind === 'enter_nebula') {
      clearNebulaPromptTimer();
      setNebulaPromptOpen(false);
      setAwaitingFistToEnterNebula(false);
      bypassCameraOnNextEnter = false;
      gestureZoomTracker.reset();
      gestureService.clearGuidedPrompt();
      gestureService.setIdlePrompt(GESTURE_LABELS_ZH.none);
      stage.setNebulaShape('core', true);
      syncNebulaShapeUi('core');
    } else if (action.kind === 'exit_nebula') {
      setAwaitingFistToEnterNebula(false);
      setAwaitingFiveToReleaseTree(false);
      bypassCameraOnNextEnter = false;
      gestureZoomTracker.reset();
      gestureService.clearGuidedPrompt();
      gestureService.setIdlePrompt(GESTURE_LABELS_ZH.none);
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

  /** Bear button (🐻): returns directly to the initial post-load snow-covered realistic scene. */
  const returnToInitialRealisticScene = (): void => {
    if (!isModelReady || !hasEntered || isContextLost) return;
    isAwaitingCameraForNebula = false;
    autoCameraPromptedThisLitCycle = false;
    setAwaitingFistToEnterNebula(false);
    setAwaitingFiveToReleaseTree(false);
    bypassCameraOnNextEnter = false;
    gestureZoomTracker.reset();
    clearNebulaPromptTimer();
    setNebulaPromptOpen(false);
    gestureService.clearGuidedPrompt();
    gestureService.setIdlePrompt(GESTURE_LABELS_ZH.none);
    if (gestureService.getStatus() === 'running' || gestureService.getStatus() === 'loading') {
      gestureService.stop();
    }
    slider.reset();
    slider.setDisabled(false);
    stage.resetParticles();
    state = createStateAtProgress(1, 0, state.elapsedTime);
    sound.handleEvents([{ kind: 'nebula_exited' }]);
    stage.setCameraOrbitDeg(0, 3.5, false);
    stage.render(0, state, 0);
    syncDomHud(state);
  };

  const applyNebulaShapeSelection = (shape: NebulaShapeId): void => {
    if (state.phase !== 'nebula_blooming' && state.phase !== 'nebula_active') return;
    if (awaitingFiveToReleaseTree) {
      setAwaitingFiveToReleaseTree(false);
      gestureService.clearGuidedPrompt();
    }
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

  nebulaEnterBtn.addEventListener('click', async () => {
    if (isAwaitingCameraForNebula || state.phase !== 'lit_complete') return;
    sound.unlock();
    syncMuteButton();

    // Camera already denied, unavailable, or manually closed: enter nebula directly on click
    if (bypassCameraOnNextEnter) {
      bypassCameraOnNextEnter = false;
      setAwaitingFiveToReleaseTree(false);
      if (triggerNebulaAction({ kind: 'enter_nebula', source: 'button' })) {
        showGestureToast('未开启摄像头，可点击下方按钮切换 6 种星云形态', 3600);
      }
      return;
    }

    isAwaitingCameraForNebula = true;
    nebulaEnterBtn.disabled = true;
    nebulaEnterBtn.classList.add('is-authorizing');

    let cameraReady = gestureService.isRunning();
    if (!cameraReady) {
      gestureService.setGuidedPrompt('fist', '握拳凝聚能量 ✊');
      cameraReady = await gestureService.start();
    }

    isAwaitingCameraForNebula = false;
    nebulaEnterBtn.classList.remove('is-authorizing');

    // Re-unlock audio cleanly after iOS Safari / WeChat native camera permission dialog interruption
    sound.unlock();
    syncMuteButton();

    if (state.phase !== 'lit_complete' || !hasEntered || isContextLost) {
      gestureService.clearGuidedPrompt();
      if (cameraReady) {
        gestureService.stop();
      }
      nebulaEnterBtn.disabled = !nebulaPromptOpen;
      return;
    }

    if (cameraReady) {
      enterFistWaitStage();
      return;
    }

    // Camera denied or unavailable: clicking "进入星云" starts the realistic -> nebula transition directly
    gestureService.clearGuidedPrompt();
    setAwaitingFiveToReleaseTree(false);
    if (triggerNebulaAction({ kind: 'enter_nebula', source: 'button' })) {
      showGestureToast('未开启摄像头，可点击下方按钮切换 6 种星云形态', 3600);
    }
  });

  nebulaExitBtn.addEventListener('click', () => {
    returnToInitialRealisticScene();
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

  const syncGestureStatusUi = (status: CameraGestureStatus, message: string): void => {
    if (status !== lastGestureStatusAttr) {
      lastGestureStatusAttr = status;
      appShell.dataset.gestureStatus = status;
    }
    gestureCamPanel.dataset.status = status;
    const panelVisible = status === 'running';
    if (
      !panelVisible &&
      document.activeElement instanceof HTMLElement &&
      gestureCamPanel.contains(document.activeElement)
    ) {
      document.activeElement.blur();
    }
    gestureCamPanel.setAttribute('aria-hidden', String(!panelVisible));
    gestureCloseBtn.disabled = !panelVisible;
    gestureCloseBtn.tabIndex = panelVisible ? 0 : -1;
    if (status === 'idle' || status === 'error') {
      lastGestureHandCx = null;
      lastGestureHandCy = null;
      gestureZoomTracker.reset();
      stage.setNebulaGestureField({ handActive: 0, curl: 0 });
      // If the user closed the camera preview while waiting to clench a fist in lit_complete,
      // restore the "进入星云" button as a direct one-tap fallback so they are never stuck.
      if (awaitingFistToEnterNebula && state.phase === 'lit_complete') {
        setAwaitingFistToEnterNebula(false);
        bypassCameraOnNextEnter = true;
        gestureService.clearGuidedPrompt();
        gestureService.setIdlePrompt(GESTURE_LABELS_ZH.none);
        setNebulaPromptOpen(true);
        showGestureToast('摄像头已关闭，可点击「进入星云」直接进入', 3600);
        return;
      }
      if (awaitingFiveToReleaseTree) {
        setAwaitingFiveToReleaseTree(false);
        gestureService.clearGuidedPrompt();
      }
    }
    if (message) {
      showGestureToast(message, status === 'error' ? 3600 : 2400);
    }
  };

  const handleGestureFrame = (out: GestureOutput): void => {
    if (!isModelReady || !hasEntered || isContextLost) {
      return;
    }

    if (!out.committed) {
      lastGestureHandCx = null;
      lastGestureHandCy = null;
      gestureZoomTracker.reset();
      stage.setNebulaGestureField({ handActive: 0, curl: 0 });
      return;
    }

    // 1. After authorizing camera in lit_complete, clenching a fist (✊) condenses the realistic tree into nebula,
    //    and arms the follow-up "张开五指释放能量" prompt once the condensation transition finishes!
    if (state.phase === 'lit_complete' && awaitingFistToEnterNebula) {
      if (out.label === 'fist') {
        sound.unlock();
        syncMuteButton();
        setAwaitingFiveToReleaseTree(true);
        triggerNebulaAction({ kind: 'enter_nebula', source: 'gesture' });
      }
      lastGestureHandCx = null;
      lastGestureHandCy = null;
      gestureZoomTracker.reset();
      return;
    }

    // 2. At singularity_ready, clenching fist, opening palm, or finger-heart enters nebula directly.
    if (state.phase === 'singularity_ready') {
      if (out.label === 'five' || out.label === 'heart' || out.label === 'fist') {
        sound.unlock();
        syncMuteButton();
        setAwaitingFiveToReleaseTree(out.label === 'fist');
        triggerNebulaAction({ kind: 'enter_nebula', source: 'gesture' });
      }
      lastGestureHandCx = null;
      lastGestureHandCy = null;
      gestureZoomTracker.reset();
      return;
    }

    // 3. Inside 26,000-particle nebula mode:
    //    ✌️ two -> merry (MERRY), ✊ fist -> core (凝聚, default), 🖐 five -> tree (圣诞树),
    //    🫰 heart -> heart (爱心), ☝️ point -> flake (雪花), ◯ circle -> wreath (花环).
    //    All 6 shapes stay 100% geometrically pristine (ZERO particle warping), rotate smoothly 360°,
    //    and zoom smoothly as hand moves closer (enlarge) or farther (shrink).
    if (state.phase === 'nebula_blooming' || state.phase === 'nebula_active') {
      const nx = out.label === 'point' ? out.tipX : out.cx;
      const ny = out.label === 'point' ? out.tipY : out.cy;

      // Smooth 2-axis hand motion rotates the 3D sculpture 360° following the hand 1:1
      if (lastGestureHandCx !== null && lastGestureHandCy !== null) {
        const { deltaAzimuthRad, deltaElevationRad } = computeGestureOrbitDelta(
          nx - lastGestureHandCx,
          ny - lastGestureHandCy,
        );
        if (deltaAzimuthRad !== 0 || deltaElevationRad !== 0) {
          stage.nudgeNebulaOrbitFromGesture(deltaAzimuthRad, deltaElevationRad);
        }
      }
      lastGestureHandCx = nx;
      lastGestureHandCy = ny;

      // Relative smooth hand-distance zoom (closer -> zoom in, farther -> zoom out; re-anchors on gesture switch)
      const zoomMult = gestureZoomTracker.update(out);
      if (zoomMult !== 1) {
        stage.nudgeNebulaZoomFromGesture(zoomMult);
      }

      if (out.label === 'fist') {
        if (lastNebulaShapeAttr !== 'core') syncNebulaShapeUi('core');
        stage.setNebulaGestureField({ shape: 'core', handActive: 0, curl: 0 });
      } else if (out.label === 'five') {
        if (awaitingFiveToReleaseTree) {
          setAwaitingFiveToReleaseTree(false);
          gestureService.clearGuidedPrompt();
          showGestureToast('圣诞树已绽放 ✨ · 试试比心、比耶或圆圈手势', 3200);
        }
        if (lastNebulaShapeAttr !== 'tree') syncNebulaShapeUi('tree');
        stage.setNebulaGestureField({ shape: 'tree', handActive: 0, curl: 0 });
      } else if (out.label === 'two') {
        if (awaitingFiveToReleaseTree) {
          setAwaitingFiveToReleaseTree(false);
          gestureService.clearGuidedPrompt();
        }
        if (lastNebulaShapeAttr !== 'merry') syncNebulaShapeUi('merry');
        stage.setNebulaGestureField({ shape: 'merry', handActive: 0, curl: 0 });
      } else if (out.label === 'heart') {
        if (awaitingFiveToReleaseTree) {
          setAwaitingFiveToReleaseTree(false);
          gestureService.clearGuidedPrompt();
        }
        if (lastNebulaShapeAttr !== 'heart') syncNebulaShapeUi('heart');
        stage.setNebulaGestureField({ shape: 'heart', handActive: 0, curl: 0 });
      } else if (out.label === 'point') {
        if (awaitingFiveToReleaseTree) {
          setAwaitingFiveToReleaseTree(false);
          gestureService.clearGuidedPrompt();
        }
        if (lastNebulaShapeAttr !== 'flake') syncNebulaShapeUi('flake');
        stage.setNebulaGestureField({ shape: 'flake', handActive: 0, curl: 0 });
      } else if (out.label === 'circle') {
        if (awaitingFiveToReleaseTree) {
          setAwaitingFiveToReleaseTree(false);
          gestureService.clearGuidedPrompt();
        }
        if (lastNebulaShapeAttr !== 'wreath') syncNebulaShapeUi('wreath');
        stage.setNebulaGestureField({ shape: 'wreath', handActive: 0, curl: 0 });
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
        // 3D models & BGM are 100% done; silently prefetch MediaPipe network bytes in parallel while
        // the user admires and clicks "打开圣诞礼物" (zero WASM/WebGL compile work during gift wrap).
        void gestureService.prefetchModelAssets().catch(() => {
          // Will retry lazily inside startGestureModelPreload / start() if offline
        });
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

    if (isModelReady && hasEntered) {
      const sample = slider.sample(clampedDt);
      const input = sanitizeSliderInput(sample.position, clampedDt, sample.isDragging);
      const result = stepSimulation(state, input);
      state = result.state;

      if (result.events.length > 0) {
        stage.ingestEvents(result.events, state);
        sound.handleEvents(result.events);
      }
    }

    // While the opaque full-screen gift-box lid covers 100% of the viewport, skip redundant
    // background WebGL frames so 100% of CPU/GPU budget goes to silky ribbon wrapping & model decode.
    const isCoveredByOpaqueGiftLid =
      unwrapLidStillOpaque ||
      (!hasEntered &&
        (loadingState === 'loading' || loadingState === 'ready' || loadingState === 'error'));
    if (!isCoveredByOpaqueGiftLid) {
      stage.render(clampedDt, state, 0);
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

  window.addEventListener('pagehide', () => {
    sound.setPageHidden(true);
    gestureService.stop();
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
          () =>
            state.shakeActivity > 0.15 ||
            state.phase === 'gathering_nebula' ||
            state.phase === 'nebula_blooming' ||
            state.phase === 'nebula_active',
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
