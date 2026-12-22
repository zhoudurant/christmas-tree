export interface GiftWrapProgressState {
  /** Smoothed visual progress in [0, 1] used to drive ribbons, bow, and percentage readout. */
  readonly visualProgress: number;
  /** Highest raw download progress reported by the loader in [0, 1]. */
  readonly rawDownloadProgress: number;
  /** Whether models, materials, and WebGL shaders have finished compiling. */
  readonly isModelReady: boolean;
  /** Elapsed time spent in the current loading attempt (seconds). */
  readonly elapsedSec: number;
}

export interface GiftWrapChannels {
  readonly visualProgress: number;
  readonly displayPercent: number;
  readonly verticalRibbon: number;
  readonly horizontalRibbon: number;
  readonly bowTails: number;
  readonly bowLoops: number;
  readonly bowKnot: number;
  readonly isWrapComplete: boolean;
}

/**
 * Pure monotonic state machine that maps raw 3-GLB network progress + model compile completion
 * into a smooth, top-down luxury gift-wrapping timeline:
 *   0% - 44%  : vertical champagne ribbon unfurls & tightens
 *   34% - 76% : horizontal champagne ribbon crosses & tightens over the vertical band
 *   66% - 100%: central twin-loop bow + ribbon tails bloom and cinch shut with warm glow
 *
 * Handles both extremes cleanly:
 * - Warm cache (instant load in ~100ms): caps slew rate so the wrapping ritual still unfolds
 *   gracefully over ~1.25s instead of flashing past invisibly.
 * - Slow network / shader-compile stall: caps visual progress at <=95% until `isModelReady`
 *   is genuinely true, so the button never appears prematurely and the readout never freezes dead.
 */
const DOWNLOAD_CEILING = 0.88;
const PRE_READY_CREEP_CEILING = 0.95;
const MAX_RATE_LOADING_PER_SEC = 0.72;
const MAX_RATE_FINISHING_PER_SEC = 0.84;
const PRE_READY_CREEP_RATE = 0.035;
const COMPLETE_EPSILON = 0.9985;

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  if (v < min) return min;
  if (v > max) return max;
  return v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge1 <= edge0) return x >= edge1 ? 1 : 0;
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export function createInitialGiftWrapState(): GiftWrapProgressState {
  return {
    visualProgress: 0,
    rawDownloadProgress: 0,
    isModelReady: false,
    elapsedSec: 0,
  };
}

export function stepGiftWrapProgress(
  prev: GiftWrapProgressState,
  rawDownloadInput: number,
  isModelReady: boolean,
  dtSeconds: number,
): GiftWrapProgressState {
  const dt = clamp(dtSeconds, 0, 0.08);
  const rawDownloadProgress = Math.max(prev.rawDownloadProgress, clamp(rawDownloadInput, 0, 1));
  const ready = prev.isModelReady || isModelReady;
  const elapsedSec = prev.elapsedSec + dt;

  let target: number;
  if (ready) {
    target = 1;
  } else {
    // Map raw download 0..1 into 0..0.88; once near/at download end while GPU compiles,
    // allow a gentle asymptotic creep toward 0.95 so the ribbon stays alive without ever hitting 100%.
    const mappedDownload = rawDownloadProgress * DOWNLOAD_CEILING;
    const baselineKick = Math.min(0.06, elapsedSec * 0.14);
    const compileCreep =
      rawDownloadProgress >= 0.85
        ? (PRE_READY_CREEP_CEILING - DOWNLOAD_CEILING) *
          (1 - Math.exp(-Math.max(0, elapsedSec - 0.5) * PRE_READY_CREEP_RATE * 10))
        : 0;
    target = Math.min(PRE_READY_CREEP_CEILING, Math.max(mappedDownload, baselineKick) + compileCreep);
  }

  let visualProgress = prev.visualProgress;
  if (target > visualProgress) {
    const gap = target - visualProgress;
    const maxRate = ready ? MAX_RATE_FINISHING_PER_SEC : MAX_RATE_LOADING_PER_SEC;
    // Responsive exponential ease capped by maxRate so instant cache hits take ~1.25s smoothly,
    // while the final tail reaches 1.0 cleanly without hanging at 99%.
    const easedStep = ready
      ? Math.max(gap * 4.4, 0.42) * dt
      : Math.max(gap * 3.8, rawDownloadProgress > 0.05 ? 0.12 : 0.05) * dt;
    const step = Math.min(gap, maxRate * dt, easedStep);
    visualProgress = Math.min(target, visualProgress + step);
  }

  if (!ready) {
    visualProgress = Math.min(visualProgress, PRE_READY_CREEP_CEILING);
  } else if (visualProgress >= COMPLETE_EPSILON) {
    visualProgress = 1;
  }

  // Monotonic guarantee
  visualProgress = Math.max(prev.visualProgress, clamp(visualProgress, 0, 1));

  return {
    visualProgress,
    rawDownloadProgress,
    isModelReady: ready,
    elapsedSec,
  };
}

export function evaluateGiftWrapChannels(state: GiftWrapProgressState): GiftWrapChannels {
  const p = state.visualProgress;
  const isWrapComplete = state.isModelReady && p >= 1;
  const displayPercent = isWrapComplete
    ? 100
    : Math.min(state.isModelReady ? 99 : 95, Math.floor(p * 100));

  return {
    visualProgress: p,
    displayPercent,
    verticalRibbon: smoothstep(0.02, 0.44, p),
    horizontalRibbon: smoothstep(0.34, 0.76, p),
    bowTails: smoothstep(0.66, 0.9, p),
    bowLoops: smoothstep(0.72, 0.97, p),
    bowKnot: smoothstep(0.84, 1.0, p),
    isWrapComplete,
  };
}
