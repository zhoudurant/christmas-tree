import { describe, expect, it } from 'vitest';
import {
  applyScreenPanDelta,
  clampPanVector,
  computePanBounds,
  createInitialCameraRigState,
  HOME_ORBIT_ELEVATION,
  isPanOffsetActive,
  MAX_ZOOM_SCALE,
  MIN_ZOOM_SCALE,
  resetCameraRigToHome,
  resolvePointerDragMode,
  shouldIgnoreSpacePanTarget,
  shouldSuppressAutoHomeAndParallax,
  stepCameraRig,
} from '../src/scene3d/cameraControls';

describe('Desktop & mobile 3D camera pan/orbit controls', () => {
  it('classifies left drag as orbit and right/middle/Shift/Ctrl/Meta/Space drags as pan', () => {
    expect(
      resolvePointerDragMode({
        button: 0,
        shiftKey: false,
        ctrlKey: false,
        metaKey: false,
        spacePressed: false,
      }),
    ).toBe('orbit');

    expect(
      resolvePointerDragMode({
        button: 2,
        shiftKey: false,
        ctrlKey: false,
        metaKey: false,
        spacePressed: false,
      }),
    ).toBe('pan');

    expect(
      resolvePointerDragMode({
        button: 1,
        shiftKey: false,
        ctrlKey: false,
        metaKey: false,
        spacePressed: false,
      }),
    ).toBe('pan');

    expect(
      resolvePointerDragMode({
        button: 0,
        shiftKey: true,
        ctrlKey: false,
        metaKey: false,
        spacePressed: false,
      }),
    ).toBe('pan');

    expect(
      resolvePointerDragMode({
        button: 0,
        shiftKey: false,
        ctrlKey: true,
        metaKey: false,
        spacePressed: false,
      }),
    ).toBe('pan');

    expect(
      resolvePointerDragMode({
        button: 0,
        shiftKey: false,
        ctrlKey: false,
        metaKey: true,
        spacePressed: false,
      }),
    ).toBe('pan');

    expect(
      resolvePointerDragMode({
        button: 0,
        shiftKey: false,
        ctrlKey: false,
        metaKey: false,
        spacePressed: true,
      }),
    ).toBe('pan');
  });

  it('does not hijack Space key when focus is on buttons, sliders, or editable controls', () => {
    expect(shouldIgnoreSpacePanTarget({ tagName: 'BUTTON' })).toBe(true);
    expect(shouldIgnoreSpacePanTarget({ tagName: 'INPUT' })).toBe(true);
    expect(shouldIgnoreSpacePanTarget({ tagName: 'TEXTAREA' })).toBe(true);
    expect(shouldIgnoreSpacePanTarget({ tagName: 'SELECT' })).toBe(true);
    expect(shouldIgnoreSpacePanTarget({ tagName: 'A' })).toBe(true);
    expect(shouldIgnoreSpacePanTarget({ tagName: 'DIV', isContentEditable: true })).toBe(true);
    expect(
      shouldIgnoreSpacePanTarget({
        tagName: 'DIV',
        getAttribute: (name) => (name === 'role' ? 'slider' : null),
      }),
    ).toBe(true);
    expect(
      shouldIgnoreSpacePanTarget({
        tagName: 'SPAN',
        closest: (selector) => (selector.includes('button') ? { tagName: 'BUTTON' } : null),
      }),
    ).toBe(true);

    // Canvas / body / plain non-interactive containers allow Space-pan
    expect(shouldIgnoreSpacePanTarget(null)).toBe(false);
    expect(shouldIgnoreSpacePanTarget(undefined)).toBe(false);
    expect(shouldIgnoreSpacePanTarget({ tagName: 'BODY' })).toBe(false);
    expect(shouldIgnoreSpacePanTarget({ tagName: 'CANVAS' })).toBe(false);
    expect(
      shouldIgnoreSpacePanTarget({
        tagName: 'DIV',
        getAttribute: () => null,
        closest: () => null,
      }),
    ).toBe(false);
  });

  it('provides generous pan bounds at default zoom (1.0) and expands smoothly when zoomed in', () => {
    const defaultBounds = computePanBounds(1.0);
    const zoomedOutBounds = computePanBounds(MAX_ZOOM_SCALE);
    const midZoomBounds = computePanBounds(0.68);
    const minZoomBounds = computePanBounds(MIN_ZOOM_SCALE);

    // Default zoom is no longer crushed to ±0.48
    expect(defaultBounds.maxHoriz).toBeGreaterThanOrEqual(3.0);
    expect(defaultBounds.minY).toBeLessThanOrEqual(-2.0);
    expect(defaultBounds.maxY).toBeGreaterThanOrEqual(4.5);

    // Zoomed-out view stays consistent rather than collapsing
    expect(zoomedOutBounds).toEqual(defaultBounds);

    // Smooth monotonic expansion when zooming in
    expect(midZoomBounds.maxHoriz).toBeGreaterThan(defaultBounds.maxHoriz);
    expect(minZoomBounds.maxHoriz).toBeGreaterThan(midZoomBounds.maxHoriz);
    expect(minZoomBounds.maxY).toBeGreaterThan(defaultBounds.maxY);
    expect(minZoomBounds.minY).toBeLessThan(defaultBounds.minY);

    // Clamping enforces bounds and sanitizes NaN
    const clamped = clampPanVector({ x: 99, y: -99, z: Number.NaN }, 1.0);
    expect(clamped).toEqual({
      x: defaultBounds.maxHoriz,
      y: defaultBounds.minY,
      z: 0,
    });
  });

  it('applies screen-space pan naturally at zero and rotated camera azimuths', () => {
    // At azimuth = 0: dragging right (dx > 0) shifts targetPan left (x < 0) so tree follows cursor right;
    // dragging down (dy > 0) shifts targetPan up (y > 0) so tree follows cursor down.
    const pannedFront = applyScreenPanDelta(
      { x: 0, y: 0, z: 0 },
      {
        dx: 120,
        dy: 80,
        azimuthRad: 0,
        activeDistance: 19.3,
        fovDeg: 36,
        viewportHeight: 900,
        zoomScale: 1.0,
      },
    );
    expect(pannedFront.x).toBeLessThan(-1.2);
    expect(pannedFront.y).toBeGreaterThan(0.8);
    expect(Math.abs(pannedFront.z)).toBeLessThan(1e-6);

    // At azimuth = +45°: camera right vector is (+cos45, 0, -sin45), so dragging right moves (-cos45, 0, +sin45)
    const az45 = Math.PI / 4;
    const pannedRotated = applyScreenPanDelta(
      { x: 0, y: 0, z: 0 },
      {
        dx: 100,
        dy: 0,
        azimuthRad: az45,
        activeDistance: 19.3,
        fovDeg: 36,
        viewportHeight: 900,
        zoomScale: 1.0,
      },
    );
    expect(pannedRotated.x).toBeLessThan(-0.7);
    expect(pannedRotated.z).toBeGreaterThan(0.7);
    expect(Math.abs(Math.abs(pannedRotated.x) - Math.abs(pannedRotated.z))).toBeLessThan(1e-6);
  });

  it('persists custom pan at default zoom after release without snapping back or fighting user orbit', () => {
    const rig = createInitialCameraRigState();
    rig.targetZoomScale = 1.0;
    rig.currentZoomScale = 1.0;
    rig.targetAzimuth = 0.42;
    rig.currentAzimuth = 0.42;
    rig.targetElevation = 0.16;
    rig.currentElevation = 0.16;
    rig.targetPan = applyScreenPanDelta(rig.targetPan, {
      dx: -160,
      dy: 90,
      azimuthRad: rig.currentAzimuth,
      activeDistance: 19.3,
      fovDeg: 36,
      viewportHeight: 900,
      zoomScale: rig.targetZoomScale,
    });

    const chosenTargetPan = { ...rig.targetPan };
    expect(isPanOffsetActive(chosenTargetPan)).toBe(true);
    expect(shouldSuppressAutoHomeAndParallax(rig)).toBe(true);

    // Simulate 5 full seconds (300 frames) after pointer release at default zoom = 1.0
    for (let i = 0; i < 300; i++) {
      stepCameraRig(rig, 1 / 60, { isDragging: false, activePointerCount: 0 });
    }

    // Center point remains exactly where the user placed it
    expect(rig.targetPan.x).toBeCloseTo(chosenTargetPan.x, 5);
    expect(rig.targetPan.y).toBeCloseTo(chosenTargetPan.y, 5);
    expect(rig.targetPan.z).toBeCloseTo(chosenTargetPan.z, 5);
    expect(rig.currentPan.x).toBeCloseTo(chosenTargetPan.x, 3);
    expect(rig.currentPan.y).toBeCloseTo(chosenTargetPan.y, 3);
    expect(rig.currentPan.z).toBeCloseTo(chosenTargetPan.z, 3);

    // Orbit angle is also preserved instead of being auto-pulled back against the user's framing
    expect(rig.targetAzimuth).toBeCloseTo(0.42, 5);
    expect(rig.currentAzimuth).toBeCloseTo(0.42, 3);
    expect(rig.targetElevation).toBeCloseTo(0.16, 5);
  });

  it('preserves gentle home return when unpanned at default zoom and smoothly resets on double-click', () => {
    // 1. Unpanned at default zoom -> gently returns to home azimuth after idle delay
    const unpanned = createInitialCameraRigState();
    unpanned.targetAzimuth = 0.5;
    unpanned.currentAzimuth = 0.5;
    expect(shouldSuppressAutoHomeAndParallax(unpanned)).toBe(false);

    for (let i = 0; i < 240; i++) {
      stepCameraRig(unpanned, 1 / 60, { isDragging: false, activePointerCount: 0 });
    }
    expect(Math.abs(unpanned.currentAzimuth)).toBeLessThan(0.05);

    // 2. Panned + zoomed + orbited -> resetCameraRigToHome() smoothly restores everything
    const custom = createInitialCameraRigState();
    custom.targetZoomScale = 0.55;
    custom.currentZoomScale = 0.55;
    custom.targetAzimuth = -0.6;
    custom.currentAzimuth = -0.6;
    custom.targetElevation = 0.2;
    custom.currentElevation = 0.2;
    custom.targetPan = { x: 2.2, y: 1.8, z: -1.1 };
    custom.currentPan = { x: 2.2, y: 1.8, z: -1.1 };

    resetCameraRigToHome(custom);
    expect(custom.targetPan).toEqual({ x: 0, y: 0, z: 0 });
    expect(custom.targetZoomScale).toBe(1);
    expect(custom.targetAzimuth).toBe(0);
    expect(custom.targetElevation).toBe(HOME_ORBIT_ELEVATION);

    for (let i = 0; i < 180; i++) {
      stepCameraRig(custom, 1 / 60, { isDragging: false, activePointerCount: 0 });
    }
    expect(Math.hypot(custom.currentPan.x, custom.currentPan.y, custom.currentPan.z)).toBeLessThan(
      0.005,
    );
    expect(custom.currentZoomScale).toBeCloseTo(1, 3);
    expect(Math.abs(custom.currentAzimuth)).toBeLessThan(0.005);
    expect(custom.currentElevation).toBeCloseTo(HOME_ORBIT_ELEVATION, 3);
  });
});
