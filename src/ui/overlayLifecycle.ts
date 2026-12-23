export type LoadingOverlayState = 'loading' | 'ready' | 'unwrapping' | 'error';
export type CameraFocusPreset = 'giant-bear' | 'arch-bear';
export type AssetTierOverride = 'desktop' | 'mobile' | null;

export interface ParsedSceneParams {
  readonly tierOverride: AssetTierOverride;
  readonly angleDeg: number | null;
  readonly focusPreset: CameraFocusPreset | null;
  readonly skipEntryOverlay: boolean;
}

export function parseInspectionUrlParams(search: string): ParsedSceneParams {
  const params = new URLSearchParams(search);
  const rawTier = params.get('tier');
  const tierOverride: AssetTierOverride =
    rawTier === 'mobile' || rawTier === 'desktop' ? rawTier : null;

  const rawAngle = params.get('angle');
  let angleDeg: number | null = null;
  if (rawAngle !== null && rawAngle.trim() !== '') {
    const parsed = Number(rawAngle);
    if (Number.isFinite(parsed)) {
      angleDeg = parsed;
    }
  }

  const rawFocus = params.get('focus');
  const focusPreset: CameraFocusPreset | null =
    rawFocus === 'giant-bear' || rawFocus === 'arch-bear' ? rawFocus : null;

  return {
    tierOverride,
    angleDeg,
    focusPreset,
    skipEntryOverlay: angleDeg !== null || focusPreset !== null,
  };
}

export interface AssetTierInputs {
  readonly tierOverride: AssetTierOverride;
  readonly deviceMemoryGb?: number | null | undefined;
  readonly lowCapabilityGpu: boolean;
}

/**
 * Defaults to the optimized desktop Set A tier on all devices, with automatic fallback to the
 * compact mobile tier only when the device explicitly reports low memory (<= 3 GB) or lacks
 * HalfFloat FBO support. Explicit ?tier=desktop|mobile always overrides.
 */
export function resolveAssetTier(inputs: AssetTierInputs): 'desktop' | 'mobile' {
  if (inputs.tierOverride === 'mobile') return 'mobile';
  if (inputs.tierOverride === 'desktop') return 'desktop';
  if (inputs.lowCapabilityGpu) return 'mobile';
  if (
    typeof inputs.deviceMemoryGb === 'number' &&
    Number.isFinite(inputs.deviceMemoryGb) &&
    inputs.deviceMemoryGb > 0 &&
    inputs.deviceMemoryGb <= 3
  ) {
    return 'mobile';
  }
  return 'desktop';
}

export interface ContextRestoreInputs {
  readonly stateBeforeLoss: LoadingOverlayState;
  readonly isModelReady: boolean;
  readonly hasEntered: boolean;
  readonly skipEntryOverlay: boolean;
}

export type ContextRestoreOutcome =
  | { readonly action: 'hide'; readonly markEntered: boolean }
  | { readonly action: 'show'; readonly state: LoadingOverlayState; readonly fillWrapComplete: boolean };

/**
 * Deterministically resolves overlay recovery after webglcontextrestored so failed loads never
 * deadlock on 0% loading and already-entered sessions resume cleanly without re-prompting.
 */
export function resolveContextRestoredOutcome(
  inputs: ContextRestoreInputs,
): ContextRestoreOutcome {
  if (inputs.stateBeforeLoss === 'error' && !inputs.isModelReady) {
    return { action: 'show', state: 'error', fillWrapComplete: false };
  }
  if (!inputs.isModelReady) {
    return { action: 'show', state: 'loading', fillWrapComplete: false };
  }
  if (inputs.hasEntered || inputs.skipEntryOverlay) {
    return { action: 'hide', markEntered: true };
  }
  return { action: 'show', state: 'ready', fillWrapComplete: true };
}
