export type CameraDragMode = 'orbit' | 'pan';

export interface PanVector3 {
  x: number;
  y: number;
  z: number;
}

export interface PanBounds {
  readonly maxHoriz: number;
  readonly minY: number;
  readonly maxY: number;
}

export interface CameraRigState {
  targetAzimuth: number;
  currentAzimuth: number;
  targetElevation: number;
  currentElevation: number;
  targetZoomScale: number;
  currentZoomScale: number;
  targetPan: PanVector3;
  currentPan: PanVector3;
  idleSinceOrbitSec: number;
  orbitLockedForInspection: boolean;
}

export interface PointerDragGestureInput {
  readonly button: number;
  readonly shiftKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly spacePressed: boolean;
}

export interface SpaceKeyTargetLike {
  readonly tagName?: string;
  readonly isContentEditable?: boolean;
  readonly getAttribute?: (name: string) => string | null;
  readonly closest?: (selector: string) => unknown;
}

export interface ScreenPanDeltaParams {
  readonly dx: number;
  readonly dy: number;
  readonly azimuthRad: number;
  readonly activeDistance: number;
  readonly fovDeg: number;
  readonly viewportHeight: number;
  readonly zoomScale: number;
}

export const MAX_ORBIT_AZIMUTH = (45 * Math.PI) / 180;
export const MIN_ORBIT_ELEVATION = (-4 * Math.PI) / 180;
export const MAX_ORBIT_ELEVATION = (14 * Math.PI) / 180;
export const HOME_ORBIT_ELEVATION = (3.5 * Math.PI) / 180;
export const MIN_ZOOM_SCALE = 0.36;
export const MAX_ZOOM_SCALE = 1.35;
export const ZOOM_PAN_THRESHOLD = 0.94;
export const PAN_ACTIVE_EPSILON = 0.01;
export const ORBIT_IDLE_RETURN_DELAY_SEC = 1.35;

const INTERACTIVE_TAGS = new Set(['BUTTON', 'INPUT', 'TEXTAREA', 'SELECT', 'A', 'SUMMARY']);
const INTERACTIVE_ROLES = new Set([
  'button',
  'slider',
  'link',
  'textbox',
  'combobox',
  'listbox',
  'menuitem',
  'checkbox',
  'radio',
  'switch',
  'tab',
]);
const INTERACTIVE_ANCESTOR_SELECTOR =
  'button, input, textarea, select, a, summary, [contenteditable="true"], [role="button"], [role="slider"], [role="link"], [role="textbox"], [role="combobox"], [role="listbox"], [role="menuitem"], [role="checkbox"], [role="radio"], [role="switch"], [role="tab"]';

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function lerp(start: number, end: number, t: number): number {
  return start + (end - start) * t;
}

export function createInitialCameraRigState(): CameraRigState {
  return {
    targetAzimuth: 0,
    currentAzimuth: 0,
    targetElevation: HOME_ORBIT_ELEVATION,
    currentElevation: HOME_ORBIT_ELEVATION,
    targetZoomScale: 1,
    currentZoomScale: 1,
    targetPan: { x: 0, y: 0, z: 0 },
    currentPan: { x: 0, y: 0, z: 0 },
    idleSinceOrbitSec: 0,
    orbitLockedForInspection: false,
  };
}

export function resolvePointerDragMode(input: PointerDragGestureInput): CameraDragMode {
  if (input.button === 2 || input.button === 1) {
    return 'pan';
  }
  if (
    input.button === 0 &&
    (input.shiftKey || input.ctrlKey || input.metaKey || input.spacePressed)
  ) {
    return 'pan';
  }
  return 'orbit';
}

export function shouldIgnoreSpacePanTarget(
  target: SpaceKeyTargetLike | null | undefined,
): boolean {
  if (!target) return false;
  if (target.isContentEditable) return true;
  if (typeof target.tagName === 'string' && INTERACTIVE_TAGS.has(target.tagName.toUpperCase())) {
    return true;
  }
  const role = target.getAttribute?.('role')?.toLowerCase();
  if (role && INTERACTIVE_ROLES.has(role)) {
    return true;
  }
  if (typeof target.closest === 'function') {
    try {
      if (target.closest(INTERACTIVE_ANCESTOR_SELECTOR)) {
        return true;
      }
    } catch {
      // Ignore synthetic targets whose closest() doesn't support full selectors
    }
  }
  return false;
}

export function computePanBounds(zoomScale: number): PanBounds {
  // Keep ample, natural framing range at default zoom (1.0) and smoothly expand as user zooms in
  const safeZoom = Number.isFinite(zoomScale) ? zoomScale : 1;
  const zoomProgress = clamp((1.0 - safeZoom) / (1.0 - MIN_ZOOM_SCALE), 0, 1);
  return {
    maxHoriz: lerp(3.4, 4.4, zoomProgress),
    minY: lerp(-2.2, -2.6, zoomProgress),
    maxY: lerp(4.6, 5.6, zoomProgress),
  };
}

export function clampPanVector(pan: PanVector3, zoomScale: number): PanVector3 {
  const bounds = computePanBounds(zoomScale);
  return {
    x: clamp(Number.isFinite(pan.x) ? pan.x : 0, -bounds.maxHoriz, bounds.maxHoriz),
    y: clamp(Number.isFinite(pan.y) ? pan.y : 0, bounds.minY, bounds.maxY),
    z: clamp(Number.isFinite(pan.z) ? pan.z : 0, -bounds.maxHoriz, bounds.maxHoriz),
  };
}

export function isPanOffsetActive(pan: PanVector3): boolean {
  return Math.hypot(pan.x, pan.y, pan.z) > PAN_ACTIVE_EPSILON;
}

export function shouldSuppressAutoHomeAndParallax(
  state: Pick<CameraRigState, 'targetZoomScale' | 'targetPan' | 'orbitLockedForInspection'>,
): boolean {
  return (
    state.orbitLockedForInspection ||
    state.targetZoomScale < ZOOM_PAN_THRESHOLD ||
    isPanOffsetActive(state.targetPan)
  );
}

export function applyScreenPanDelta(
  currentPan: PanVector3,
  params: ScreenPanDeltaParams,
): PanVector3 {
  const halfFovRad = (params.fovDeg * 0.5 * Math.PI) / 180;
  const worldPerPixel =
    (2 * params.activeDistance * Math.tan(halfFovRad)) / Math.max(1, params.viewportHeight);
  // Camera horizontal right vector in XZ plane so dragging left/right/up/down tracks screen space 1:1
  const rightX = Math.cos(params.azimuthRad);
  const rightZ = -Math.sin(params.azimuthRad);
  const next: PanVector3 = {
    x: currentPan.x + rightX * (-params.dx * worldPerPixel),
    y: currentPan.y + params.dy * worldPerPixel,
    z: currentPan.z + rightZ * (-params.dx * worldPerPixel),
  };
  return clampPanVector(next, params.zoomScale);
}

export function resetCameraRigToHome(state: CameraRigState): void {
  state.orbitLockedForInspection = false;
  state.targetZoomScale = 1;
  state.targetAzimuth = 0;
  state.targetElevation = HOME_ORBIT_ELEVATION;
  state.targetPan = { x: 0, y: 0, z: 0 };
  state.idleSinceOrbitSec = 0;
}

export function stepCameraRig(
  state: CameraRigState,
  dt: number,
  interaction: {
    readonly isDragging: boolean;
    readonly activePointerCount: number;
    readonly freeOrbit360?: boolean;
  },
): void {
  const safeDt = Math.max(0, dt);
  const suppressHome =
    Boolean(interaction.freeOrbit360) || shouldSuppressAutoHomeAndParallax(state);

  if (!interaction.isDragging && interaction.activePointerCount < 2 && !state.orbitLockedForInspection) {
    state.idleSinceOrbitSec += safeDt;
    if (!suppressHome && state.idleSinceOrbitSec > ORBIT_IDLE_RETURN_DELAY_SEC) {
      const returnFactor = Math.min(1, safeDt * 1.45);
      state.targetAzimuth += (0 - state.targetAzimuth) * returnFactor;
      state.targetElevation += (HOME_ORBIT_ELEVATION - state.targetElevation) * returnFactor;
    }
  }

  // Never force-snap targetPan back to origin on pointer release or default zoom;
  // only explicit resetCameraRigToHome() (double-click / double-tap) resets pan.
  const damping = Math.min(1, safeDt * 9.0);
  state.currentAzimuth += (state.targetAzimuth - state.currentAzimuth) * damping;
  state.currentElevation += (state.targetElevation - state.currentElevation) * damping;
  state.currentZoomScale += (state.targetZoomScale - state.currentZoomScale) * damping;
  state.currentPan = {
    x: state.currentPan.x + (state.targetPan.x - state.currentPan.x) * damping,
    y: state.currentPan.y + (state.targetPan.y - state.currentPan.y) * damping,
    z: state.currentPan.z + (state.targetPan.z - state.currentPan.z) * damping,
  };
}
