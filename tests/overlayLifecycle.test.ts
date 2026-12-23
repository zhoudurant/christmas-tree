import { describe, expect, it } from 'vitest';
import headersContent from '../public/_headers?raw';
import {
  parseInspectionUrlParams,
  resolveAssetTier,
  resolveContextRestoredOutcome,
} from '../src/ui/overlayLifecycle';

describe('URL inspection parameter validation', () => {
  it('ignores empty or invalid angle/focus params instead of skipping the gift overlay', () => {
    expect(parseInspectionUrlParams('')).toEqual({
      tierOverride: null,
      angleDeg: null,
      focusPreset: null,
      skipEntryOverlay: false,
    });
    expect(parseInspectionUrlParams('?angle=&focus=unknown&tier=invalid')).toEqual({
      tierOverride: null,
      angleDeg: null,
      focusPreset: null,
      skipEntryOverlay: false,
    });
    expect(parseInspectionUrlParams('?angle=NaN')).toMatchObject({
      angleDeg: null,
      skipEntryOverlay: false,
    });
  });

  it('accepts valid finite angle, whitelisted focus presets, and explicit tier overrides', () => {
    expect(parseInspectionUrlParams('?angle=35&tier=mobile')).toEqual({
      tierOverride: 'mobile',
      angleDeg: 35,
      focusPreset: null,
      skipEntryOverlay: true,
    });
    expect(parseInspectionUrlParams('?focus=arch-bear&tier=desktop')).toEqual({
      tierOverride: 'desktop',
      angleDeg: null,
      focusPreset: 'arch-bear',
      skipEntryOverlay: true,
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

  it('never applies immutable caching to unhashed /basis/* or /models/* paths', () => {
    const basisBlock = content.match(/\/basis\/\*[\s\S]*?(?=\n\/|$)/)?.[0] ?? '';
    const modelsBlock = content.match(/\/models\/\*[\s\S]*?(?=\n\/|$)/)?.[0] ?? '';
    expect(basisBlock).toContain('must-revalidate');
    expect(basisBlock).not.toContain('immutable');
    expect(modelsBlock).toContain('must-revalidate');
    expect(modelsBlock).not.toContain('immutable');
  });

  it('includes baseline security headers compatible with KTX2Loader Blob workers & WASM', () => {
    expect(content).toContain('X-Content-Type-Options: nosniff');
    expect(content).toContain('Referrer-Policy:');
    expect(content).toContain('X-Frame-Options: DENY');
    expect(content).toContain("worker-src 'self' blob:");
    expect(content).toContain("'unsafe-eval'");
    expect(content).toContain("'wasm-unsafe-eval'");
  });
});
