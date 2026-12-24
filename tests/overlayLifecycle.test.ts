import { describe, expect, it } from 'vitest';
import headersContent from '../public/_headers?raw';
import {
  parseInspectionUrlParams,
  resolveAssetTier,
  resolveContextRestoredOutcome,
  resolveLoadingPlan,
} from '../src/ui/overlayLifecycle';

describe('URL inspection parameter validation', () => {
  it('defaults homepage to procedural baroque tree + Blender rigged arch bear while ignoring invalid angle/focus params', () => {
    expect(parseInspectionUrlParams('')).toEqual({
      tierOverride: null,
      angleDeg: null,
      focusPreset: null,
      skipEntryOverlay: false,
      treeMode: 'procedural',
      foliageVariant: 'a2',
      baroqueVariant: 'hybrid',
      archBearMode: 'blender',
    });
    expect(parseInspectionUrlParams('?angle=&focus=unknown&tier=invalid')).toEqual({
      tierOverride: null,
      angleDeg: null,
      focusPreset: null,
      skipEntryOverlay: false,
      treeMode: 'procedural',
      foliageVariant: 'a2',
      baroqueVariant: 'hybrid',
      archBearMode: 'blender',
    });
    expect(parseInspectionUrlParams('?angle=NaN')).toMatchObject({
      angleDeg: null,
      skipEntryOverlay: false,
    });
  });

  it('accepts valid finite angle, whitelisted focus presets, explicit tier overrides, and legacy GLB/original fallbacks', () => {
    expect(parseInspectionUrlParams('?angle=35&tier=mobile')).toEqual({
      tierOverride: 'mobile',
      angleDeg: 35,
      focusPreset: null,
      skipEntryOverlay: true,
      treeMode: 'procedural',
      foliageVariant: 'a2',
      baroqueVariant: 'hybrid',
      archBearMode: 'blender',
    });
    expect(
      parseInspectionUrlParams(
        '?focus=arch-bear&tier=desktop&tree=procedural&foliage=a2&baroque=b2&archBear=blender',
      ),
    ).toEqual({
      tierOverride: 'desktop',
      angleDeg: null,
      focusPreset: 'arch-bear',
      skipEntryOverlay: true,
      treeMode: 'procedural',
      foliageVariant: 'a2',
      baroqueVariant: 'b2',
      archBearMode: 'blender',
    });
    expect(parseInspectionUrlParams('?tree=glb&archBear=original')).toMatchObject({
      treeMode: 'glb',
      foliageVariant: 'a2',
      baroqueVariant: 'hybrid',
      archBearMode: 'original',
    });
  });
});

describe('Asset tier resolution (default desktop + low-capability safety fallback)', () => {
  it('defaults to desktop when hardware is capable or deviceMemory is unavailable', () => {
    expect(resolveAssetTier({ tierOverride: null, deviceMemoryGb: null, lowCapabilityGpu: false })).toBe('desktop');
    expect(resolveAssetTier({ tierOverride: null, deviceMemoryGb: 8, lowCapabilityGpu: false })).toBe('desktop');
  });

  it('auto-falls back to mobile on low-memory devices (<= 3GB) or GPUs lacking HalfFloat FBO', () => {
    expect(resolveAssetTier({ tierOverride: null, deviceMemoryGb: 2, lowCapabilityGpu: false })).toBe('mobile');
    expect(resolveAssetTier({ tierOverride: null, deviceMemoryGb: 3, lowCapabilityGpu: false })).toBe('mobile');
    expect(resolveAssetTier({ tierOverride: null, deviceMemoryGb: 8, lowCapabilityGpu: true })).toBe('mobile');
  });

  it('always honors explicit ?tier=desktop or ?tier=mobile overrides', () => {
    expect(resolveAssetTier({ tierOverride: 'desktop', deviceMemoryGb: 2, lowCapabilityGpu: true })).toBe('desktop');
    expect(resolveAssetTier({ tierOverride: 'mobile', deviceMemoryGb: 16, lowCapabilityGpu: false })).toBe('mobile');
  });
});

describe('Progressive loading plan (fast 5.38MB first paint + silent Set A HD upgrade)', () => {
  it('starts capable cold visits on fast tier with high-quality renderer and schedules HD upgrade', () => {
    expect(
      resolveLoadingPlan({
        tierOverride: null,
        deviceMemoryGb: 8,
        lowCapabilityGpu: false,
        hasCachedDesktopHd: false,
      }),
    ).toEqual({
      rendererLowTier: false,
      initialModelTier: 'mobile',
      shouldUpgradeToDesktop: true,
    });
  });

  it('jumps directly to HD tier on repeat visits when current HD model hashes are already cached', () => {
    expect(
      resolveLoadingPlan({
        tierOverride: null,
        deviceMemoryGb: 8,
        lowCapabilityGpu: false,
        hasCachedDesktopHd: true,
      }),
    ).toEqual({
      rendererLowTier: false,
      initialModelTier: 'desktop',
      shouldUpgradeToDesktop: false,
    });
  });

  it('keeps low-memory or low-capability devices on fast tier without background HD upgrade', () => {
    expect(
      resolveLoadingPlan({
        tierOverride: null,
        deviceMemoryGb: 3,
        lowCapabilityGpu: false,
        hasCachedDesktopHd: true,
      }),
    ).toEqual({
      rendererLowTier: true,
      initialModelTier: 'mobile',
      shouldUpgradeToDesktop: false,
    });
    expect(
      resolveLoadingPlan({
        tierOverride: null,
        deviceMemoryGb: 8,
        lowCapabilityGpu: true,
        hasCachedDesktopHd: true,
      }),
    ).toEqual({
      rendererLowTier: true,
      initialModelTier: 'mobile',
      shouldUpgradeToDesktop: false,
    });
  });

  it('honors explicit ?tier=desktop and ?tier=mobile overrides without extra switching', () => {
    expect(
      resolveLoadingPlan({
        tierOverride: 'desktop',
        deviceMemoryGb: 8,
        lowCapabilityGpu: false,
        hasCachedDesktopHd: false,
      }),
    ).toEqual({
      rendererLowTier: false,
      initialModelTier: 'desktop',
      shouldUpgradeToDesktop: false,
    });
    expect(
      resolveLoadingPlan({
        tierOverride: 'mobile',
        deviceMemoryGb: 16,
        lowCapabilityGpu: false,
        hasCachedDesktopHd: true,
      }),
    ).toEqual({
      rendererLowTier: true,
      initialModelTier: 'mobile',
      shouldUpgradeToDesktop: false,
    });
  });
});

describe('WebGL context loss / restore overlay recovery state machine', () => {
  it('never deadlocks in loading when context is lost after a failed model load', () => {
    expect(
      resolveContextRestoredOutcome({
        stateBeforeLoss: 'error',
        isModelReady: false,
        hasEntered: false,
        skipEntryOverlay: false,
      }),
    ).toEqual({ action: 'show', state: 'error', fillWrapComplete: false });
  });

  it('hides overlay cleanly without re-prompting when already entered and model is ready', () => {
    expect(
      resolveContextRestoredOutcome({
        stateBeforeLoss: 'unwrapping',
        isModelReady: true,
        hasEntered: true,
        skipEntryOverlay: false,
      }),
    ).toEqual({ action: 'hide', markEntered: true });
  });

  it('returns to ready gift-box state when model finished loading before user entered', () => {
    expect(
      resolveContextRestoredOutcome({
        stateBeforeLoss: 'ready',
        isModelReady: true,
        hasEntered: false,
        skipEntryOverlay: false,
      }),
    ).toEqual({ action: 'show', state: 'ready', fillWrapComplete: true });
  });
});

describe('Static deployment _headers security & cache guardrails', () => {
  const content = headersContent;

  it('uses immutable caching only for hash-versioned /models/* and bounded revalidation for unhashed /basis/* and /mediapipe/*', () => {
    const basisBlock = content.match(/\/basis\/\*[\s\S]*?(?=\n\/|$)/)?.[0] ?? '';
    const mediapipeBlock = content.match(/\/mediapipe\/\*[\s\S]*?(?=\n\/|$)/)?.[0] ?? '';
    const modelsBlock = content.match(/\/models\/\*[\s\S]*?(?=\n\/|$)/)?.[0] ?? '';
    expect(basisBlock).toContain('stale-while-revalidate');
    expect(basisBlock).not.toContain('immutable');
    expect(mediapipeBlock).toContain('stale-while-revalidate');
    expect(modelsBlock).toContain('max-age=31536000, immutable');
  });

  it('includes baseline security headers compatible with KTX2Loader Blob workers, WASM, local camera gestures, and CF beacon', () => {
    expect(content).toContain('X-Content-Type-Options: nosniff');
    expect(content).toContain('Referrer-Policy:');
    expect(content).toContain('X-Frame-Options: DENY');
    expect(content).toContain('Permissions-Policy: camera=(self)');
    expect(content).toContain("worker-src 'self' blob:");
    expect(content).toContain("'unsafe-eval'");
    expect(content).toContain("'wasm-unsafe-eval'");
    expect(content).toContain('https://static.cloudflareinsights.com');
  });
});
