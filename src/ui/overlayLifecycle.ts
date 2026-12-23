export type LoadingOverlayState = 'loading' | 'ready' | 'unwrapping' | 'error';
export type CameraFocusPreset = 'giant-bear' | 'arch-bear' | 'tree-mid' | 'tree-star';
export type AssetTierOverride = 'desktop' | 'mobile' | null;
export type TreeSourceMode = 'glb' | 'procedural';
export type ArchBearSourceMode = 'glb' | 'procedural';
export type ArchBearFurVariant = 'f1' | 'f2';
export type ProceduralFoliageVariant = 'a1' | 'a2' | 'a3';
export type ProceduralBaroqueVariant = 'hybrid' | 'b1' | 'b2';

export interface ParsedSceneParams {
  readonly tierOverride: AssetTierOverride;
  readonly angleDeg: number | null;
  readonly focusPreset: CameraFocusPreset | null;
  readonly skipEntryOverlay: boolean;
  readonly treeMode: TreeSourceMode;
  readonly foliageVariant: ProceduralFoliageVariant;
  readonly baroqueVariant: ProceduralBaroqueVariant;
  readonly archBearMode: ArchBearSourceMode;
  readonly archBearFurMode: ArchBearFurVariant;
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
    rawFocus === 'giant-bear' ||
    rawFocus === 'arch-bear' ||
    rawFocus === 'tree-mid' ||
    rawFocus === 'tree-star'
      ? rawFocus
      : null;

  const treeMode: TreeSourceMode = params.get('tree') === 'procedural' ? 'procedural' : 'glb';
  const rawFoliage = params.get('foliage');
  const foliageVariant: ProceduralFoliageVariant =
    rawFoliage === 'a1' || rawFoliage === 'a2' || rawFoliage === 'a3' ? rawFoliage : 'a2';
  const rawBaroque = params.get('baroque');
  const baroqueVariant: ProceduralBaroqueVariant =
    rawBaroque === 'hybrid' || rawBaroque === 'b1' || rawBaroque === 'b2' ? rawBaroque : 'hybrid';
  const archBearMode: ArchBearSourceMode =
    params.get('archBear') === 'procedural' ? 'procedural' : 'glb';
  const rawBearFur = params.get('bearFur');
  const archBearFurMode: ArchBearFurVariant = rawBearFur === 'f1' ? 'f1' : 'f2';

  return {
    tierOverride,
    angleDeg,
    focusPreset,
    skipEntryOverlay: angleDeg !== null || focusPreset !== null,
    treeMode,
    foliageVariant,
    baroqueVariant,
    archBearMode,
    archBearFurMode,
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

export interface LoadingPlanInputs extends AssetTierInputs {
  readonly hasCachedDesktopHd: boolean;
}

export interface LoadingPlan {
  readonly rendererLowTier: boolean;
  readonly initialModelTier: 'desktop' | 'mobile';
  readonly shouldUpgradeToDesktop: boolean;
}

/**
 * Progressive loading plan:
 * - Capable devices on cold visit start with the 5.38 MB fast tier so users enter quickly even on
 *   slow links, then seamlessly upgrade to the 16.19 MB Set A HD tier in the background.
 * - Return visits where the current HD model hashes are already cached skip straight to HD.
 * - Low-memory / low-capability devices stay on the fast tier permanently to avoid OOM.
 * - Explicit ?tier=desktop or ?tier=mobile always forces a single fixed tier.
 */
export function resolveLoadingPlan(inputs: LoadingPlanInputs): LoadingPlan {
  if (inputs.tierOverride === 'mobile') {
    return { rendererLowTier: true, initialModelTier: 'mobile', shouldUpgradeToDesktop: false };
  }
  if (inputs.tierOverride === 'desktop') {
    return { rendererLowTier: false, initialModelTier: 'desktop', shouldUpgradeToDesktop: false };
  }
  const targetTier = resolveAssetTier(inputs);
  if (targetTier === 'mobile') {
    return { rendererLowTier: true, initialModelTier: 'mobile', shouldUpgradeToDesktop: false };
  }
  if (inputs.hasCachedDesktopHd) {
    return { rendererLowTier: false, initialModelTier: 'desktop', shouldUpgradeToDesktop: false };
  }
  return { rendererLowTier: false, initialModelTier: 'mobile', shouldUpgradeToDesktop: true };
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
