import { OneEuroFilter, type OneEuroOptions } from './oneEuro';

export type HandGestureLabel = 'none' | 'fist' | 'five' | 'point' | 'two' | 'heart' | 'circle';
export type GestureFsmState = 'IDLE' | 'CANDIDATE' | 'ACTIVE' | 'COOLDOWN';

export interface HandLandmarkPoint {
  readonly x: number;
  readonly y: number;
  readonly z?: number;
}

export interface ClassifyHandOptions {
  /** Video width / height so normalized (x, y) distances & angles stay isotropic across portrait/landscape. */
  readonly aspectRatio?: number;
  /** Optional MediaPipe metric 3D worldLandmarks (meters) for depth-verified finger-heart crossing. */
  readonly worldLandmarks?: readonly HandLandmarkPoint[] | null;
}

export interface ClassifiedHandSample {
  readonly label: HandGestureLabel;
  readonly conf: number;
  /** Mirrored normalized palm X in [0, 1] (left-to-right matches user's own hand movement). */
  readonly cx: number;
  /** Normalized palm Y in [0, 1] (top-to-bottom). */
  readonly cy: number;
  /** Mirrored index fingertip X in [0, 1]. */
  readonly tipX: number;
  /** Normalized index fingertip Y in [0, 1]. */
  readonly tipY: number;
  /** Thumb-to-index distance normalized by palm scale. */
  readonly pinchD: number;
  /** Normalized palm scale. */
  readonly palm: number;
  /** Timestamp in milliseconds (performance.now). */
  readonly t: number;
}

export interface GestureOutput {
  readonly state: GestureFsmState;
  readonly label: HandGestureLabel;
  readonly conf: number;
  readonly cx: number;
  readonly cy: number;
  readonly tipX: number;
  readonly tipY: number;
  readonly pinchD: number;
  readonly palm: number;
  readonly since: number;
  readonly committed: boolean;
  /** True on the exact frame a new non-'none' gesture commits into ACTIVE. */
  readonly justEntered: boolean;
  /** True on the exact frame an ACTIVE gesture drops back to 'none'. */
  readonly dropped: boolean;
}

export interface GestureControllerOptions {
  readonly enterConf?: number;
  readonly exitConf?: number;
  readonly enterHoldMs?: number;
  readonly exitHoldMs?: number;
  readonly cooldownMs?: number;
  readonly lostResetMs?: number;
  readonly cx?: OneEuroOptions;
  readonly cy?: OneEuroOptions;
}

const DEFAULT_OPTS = {
  enterConf: 0.55,
  exitConf: 0.34,
  enterHoldMs: 170,
  exitHoldMs: 150,
  cooldownMs: 240,
  lostResetMs: 240,
};

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function dist2d(a: HandLandmarkPoint, b: HandLandmarkPoint, aspectX = 1): number {
  return Math.hypot((a.x - b.x) * aspectX, a.y - b.y);
}

function dist3d(a: HandLandmarkPoint, b: HandLandmarkPoint): number {
  return Math.hypot(a.x - b.x, a.y - b.y, (a.z ?? 0) - (b.z ?? 0));
}

function angleDeg(
  a: HandLandmarkPoint,
  b: HandLandmarkPoint,
  c: HandLandmarkPoint,
  aspectX = 1,
): number {
  const abx = (a.x - b.x) * aspectX;
  const aby = a.y - b.y;
  const cbx = (c.x - b.x) * aspectX;
  const cby = c.y - b.y;
  const denom = Math.hypot(abx, aby) * Math.hypot(cbx, cby);
  if (denom < 1e-6) return 180;
  const cos = Math.max(-1, Math.min(1, (abx * cbx + aby * cby) / denom));
  return (Math.acos(cos) * 180) / Math.PI;
}

/** Exact shortest 2D distance between segments p1->p2 and q1->q2 (0 when crossing). */
function segmentDist2d(
  p1: HandLandmarkPoint,
  p2: HandLandmarkPoint,
  q1: HandLandmarkPoint,
  q2: HandLandmarkPoint,
  aspectX = 1,
): number {
  const p1x = p1.x * aspectX;
  const p1y = p1.y;
  const p2x = p2.x * aspectX;
  const p2y = p2.y;
  const q1x = q1.x * aspectX;
  const q1y = q1.y;
  const q2x = q2.x * aspectX;
  const q2y = q2.y;

  const cross = (ox: number, oy: number, ax: number, ay: number, bx: number, by: number): number =>
    (ax - ox) * (by - oy) - (ay - oy) * (bx - ox);
  const c1 = cross(p1x, p1y, p2x, p2y, q1x, q1y);
  const c2 = cross(p1x, p1y, p2x, p2y, q2x, q2y);
  const c3 = cross(q1x, q1y, q2x, q2y, p1x, p1y);
  const c4 = cross(q1x, q1y, q2x, q2y, p2x, p2y);
  if (c1 * c2 <= 0 && c3 * c4 <= 0) {
    // Exclude collinear non-overlapping boxes
    if (
      Math.max(p1x, p2x) >= Math.min(q1x, q2x) &&
      Math.max(q1x, q2x) >= Math.min(p1x, p2x) &&
      Math.max(p1y, p2y) >= Math.min(q1y, q2y) &&
      Math.max(q1y, q2y) >= Math.min(p1y, p2y)
    ) {
      return 0;
    }
  }

  const ptSeg = (px: number, py: number, ax: number, ay: number, bx: number, by: number): number => {
    const dx = bx - ax;
    const dy = by - ay;
    const l2 = dx * dx + dy * dy;
    const t = l2 < 1e-9 ? 0 : clamp01(((px - ax) * dx + (py - ay) * dy) / l2);
    return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
  };

  return Math.min(
    ptSeg(p1x, p1y, q1x, q1y, q2x, q2y),
    ptSeg(p2x, p2y, q1x, q1y, q2x, q2y),
    ptSeg(q1x, q1y, p1x, p1y, p2x, p2y),
    ptSeg(q2x, q2y, p1x, p1y, p2x, p2y),
  );
}

/** Exact shortest 3D Euclidean distance between segments p1->p2 and q1->q2 in metric world space. */
function segmentDist3d(
  p1: HandLandmarkPoint,
  p2: HandLandmarkPoint,
  q1: HandLandmarkPoint,
  q2: HandLandmarkPoint,
): number {
  const ux = p2.x - p1.x;
  const uy = p2.y - p1.y;
  const uz = (p2.z ?? 0) - (p1.z ?? 0);
  const vx = q2.x - q1.x;
  const vy = q2.y - q1.y;
  const vz = (q2.z ?? 0) - (q1.z ?? 0);
  const wx = p1.x - q1.x;
  const wy = p1.y - q1.y;
  const wz = (p1.z ?? 0) - (q1.z ?? 0);

  const a = ux * ux + uy * uy + uz * uz;
  const b = ux * vx + uy * vy + uz * vz;
  const c = vx * vx + vy * vy + vz * vz;
  const d = ux * wx + uy * wy + uz * wz;
  const e = vx * wx + vy * wy + vz * wz;
  const D = a * c - b * b;

  let sN: number;
  let sD = D;
  let tN: number;
  let tD = D;

  if (D < 1e-8) {
    sN = 0;
    sD = 1;
    tN = e;
    tD = c;
  } else {
    sN = b * e - c * d;
    tN = a * e - b * d;
    if (sN < 0) {
      sN = 0;
      tN = e;
      tD = c;
    } else if (sN > sD) {
      sN = sD;
      tN = e + b;
      tD = c;
    }
  }

  if (tN < 0) {
    tN = 0;
    if (-d < 0) {
      sN = 0;
    } else if (-d > a) {
      sN = sD;
    } else {
      sN = -d;
      sD = a;
    }
  } else if (tN > tD) {
    tN = tD;
    if (-d + b < 0) {
      sN = 0;
    } else if (-d + b > a) {
      sN = sD;
    } else {
      sN = -d + b;
      sD = a;
    }
  }

  const sc = Math.abs(sN) < 1e-8 ? 0 : sN / sD;
  const tc = Math.abs(tN) < 1e-8 ? 0 : tN / tD;
  return Math.hypot(wx + sc * ux - tc * vx, wy + sc * uy - tc * vy, wz + sc * uz - tc * vz);
}

/**
 * Pure geometric hand gesture classifier from 21 MediaPipe HandLandmarker normalized landmarks
 * (plus optional aspect-ratio correction and metric 3D worldLandmarks).
 * Mirrors X (`1 - x`) so moving your right hand right moves the 3D force field right.
 */
export function classifyHandLandmarks(
  landmarks: readonly HandLandmarkPoint[],
  timestampMs: number,
  options: ClassifyHandOptions = {},
): ClassifiedHandSample {
  if (landmarks.length < 21) {
    return {
      label: 'none',
      conf: 0,
      cx: 0.5,
      cy: 0.5,
      tipX: 0.5,
      tipY: 0.5,
      pinchD: 1,
      palm: 0,
      t: timestampMs,
    };
  }

  const rawAspect = options.aspectRatio;
  const ax = typeof rawAspect === 'number' && Number.isFinite(rawAspect) && rawAspect > 0.2 && rawAspect < 5
    ? rawAspect
    : 1;

  const wrist = landmarks[0]!;
  const thumbCmc = landmarks[1]!;
  const thumbMcp = landmarks[2]!;
  const thumbIp = landmarks[3]!;
  const thumbTip = landmarks[4]!;
  const indexMcp = landmarks[5]!;
  const indexPip = landmarks[6]!;
  const indexDip = landmarks[7]!;
  const indexTip = landmarks[8]!;
  const middleMcp = landmarks[9]!;
  const middlePip = landmarks[10]!;
  const middleDip = landmarks[11]!;
  const middleTip = landmarks[12]!;
  const ringMcp = landmarks[13]!;
  const ringPip = landmarks[14]!;
  const ringDip = landmarks[15]!;
  const ringTip = landmarks[16]!;
  const pinkyMcp = landmarks[17]!;

  // Robust aspect-corrected palm reference scale (wrist->middle MCP & index->pinky width)
  const palmLen = dist2d(wrist, middleMcp, ax);
  const palmWidth = dist2d(indexMcp, pinkyMcp, ax);
  const sc = Math.max(0.04, Math.max(palmLen, palmWidth));

  // Four non-thumb fingers: [MCP, PIP, DIP, TIP]
  const fingerSpecs: ReadonlyArray<readonly [number, number, number, number]> = [
    [5, 6, 7, 8], // index
    [9, 10, 11, 12], // middle
    [13, 14, 15, 16], // ring
    [17, 18, 19, 20], // pinky
  ];

  const ext = fingerSpecs.map(([mcpIdx, pipIdx, dipIdx, tipIdx]) => {
    const mcp = landmarks[mcpIdx]!;
    const pip = landmarks[pipIdx]!;
    const dip = landmarks[dipIdx]!;
    const tip = landmarks[tipIdx]!;
    const tipDist = dist2d(tip, wrist, ax);
    const pipDist = dist2d(pip, wrist, ax);
    const straighten = angleDeg(mcp, pip, dip, ax);
    return tipDist > pipDist * 1.12 && tipDist / sc > 1.25 && straighten > 132;
  });

  const pinchD = dist2d(thumbTip, indexTip, ax) / sc;
  const thumbW = dist2d(thumbTip, wrist, ax) / sc;
  const idxW = dist2d(indexTip, wrist, ax) / sc;
  const idxPipW = dist2d(indexPip, wrist, ax) / sc;
  const midW = dist2d(middleTip, wrist, ax) / sc;
  const rngW = dist2d(ringTip, wrist, ax) / sc;

  const thumbAway = dist2d(thumbTip, pinkyMcp, ax) / sc;
  const thumbStraight =
    dist2d(thumbTip, wrist, ax) / Math.max(1e-4, dist2d(thumbIp, wrist, ax)) > 1.16;
  const thumbAng = angleDeg(thumbCmc, thumbMcp, thumbTip, ax);
  const thumbSpread =
    thumbAway > 0.92 ||
    (thumbStraight && thumbAng > 142 && dist2d(thumbTip, middleMcp, ax) / sc > 0.72);

  // Single-hand Korean finger-heart (🫰 比心):
  // 1) Back three fingers curled tightly into palm (strictly rejects 👌 OK & ✌️ two & 🖐 five);
  // 2) Both thumb & index project clearly outward above curled middle fingertip (rejects ✊ fist with thumb over index);
  // 3) Distal phalanges (thumb 3->4 and index 6->8) cross or touch closely, verified in 3D world space when available.
  const backThreeCurled = !ext[1] && !ext[2] && !ext[3] && midW < 1.38 && rngW < 1.32;
  const elevatedAboveFist2d =
    thumbW > Math.max(1.18, midW + 0.25) &&
    idxW > Math.max(1.22, midW + 0.24) &&
    idxW > idxPipW * 1.02;
  const distalSegDist2d = segmentDist2d(thumbIp, thumbTip, indexPip, indexTip, ax) / sc;
  const crossJointProxy2d = Math.min(
    pinchD,
    dist2d(thumbTip, indexDip, ax) / sc,
    dist2d(indexTip, thumbIp, ax) / sc,
  );
  const crossed2d =
    (distalSegDist2d < 0.2 && pinchD < 0.78) || (crossJointProxy2d < 0.42 && pinchD < 0.62);

  let verified3d = true;
  const wl = options.worldLandmarks;
  if (wl && wl.length >= 21) {
    const sc3 = Math.max(0.02, Math.max(dist3d(wl[0]!, wl[9]!), dist3d(wl[5]!, wl[17]!)));
    const distalSegDist3d = segmentDist3d(wl[3]!, wl[4]!, wl[6]!, wl[8]!) / sc3;
    const thumbAboveMid3d = (dist3d(wl[4]!, wl[0]!) - dist3d(wl[12]!, wl[0]!)) / sc3;
    const idxAboveMid3d = (dist3d(wl[8]!, wl[0]!) - dist3d(wl[12]!, wl[0]!)) / sc3;
    verified3d = distalSegDist3d < 0.28 && thumbAboveMid3d > 0.22 && idxAboveMid3d > 0.18;
  }

  const isFingerHeart = backThreeCurled && elevatedAboveFist2d && crossed2d && verified3d;

  // Full-hand hollow O-circle gesture (⭕ 圆圈 -> 花环):
  // All 4 fingertips curve forward together to touch thumb tip, forming a large open O-ring
  // cavity (dist(indexPip, thumbIp) > 0.50, mid/ring PIP arch > 85°, tips projected outward from MCP).
  // Cleanly disjoint from both closed fist (collapsed cavity & tucked tips) and finger-heart (back-3 curled).
  const t4m12 = dist2d(thumbTip, middleTip, ax) / sc;
  const t4r16 = dist2d(thumbTip, ringTip, ax) / sc;
  const i8m12 = dist2d(indexTip, middleTip, ax) / sc;
  const loopDiamPipIp = dist2d(indexPip, thumbIp, ax) / sc;
  const loopDiamPipMcp = dist2d(indexPip, thumbMcp, ax) / sc;
  const midPipAng = angleDeg(middleMcp, middlePip, middleDip, ax);
  const rngPipAng = angleDeg(ringMcp, ringPip, ringDip, ax);
  const midTipFromMcp = dist2d(middleTip, middleMcp, ax) / sc;
  const isCircleGesture =
    !isFingerHeart &&
    !ext[0] &&
    !ext[1] &&
    !ext[2] &&
    !ext[3] &&
    pinchD < 0.44 &&
    t4m12 < 0.44 &&
    t4r16 < 0.48 &&
    i8m12 < 0.36 &&
    loopDiamPipIp > 0.5 &&
    loopDiamPipMcp > 0.58 &&
    midPipAng > 85 &&
    rngPipAng > 85 &&
    midTipFromMcp > 0.54 &&
    midW > 1.08 &&
    thumbW > 1.02 &&
    idxW > 1.08;

  // Classic 👌 OK pose (pinch + middle/ring straight) is explicitly ignored so it never triggers heart/circle
  const isOkPoseIgnored = !isFingerHeart && !isCircleGesture && pinchD < 0.48 && ext[1] && ext[2];

  const thumbUp = thumbSpread && !isFingerHeart && !isCircleGesture && !isOkPoseIgnored;
  const extCount = ext.filter(Boolean).length;

  let label: HandGestureLabel = 'none';
  let conf = 0.35;

  if (isFingerHeart) {
    label = 'heart';
    conf = distalSegDist2d < 0.08 ? 0.91 : 0.85;
  } else if (isCircleGesture) {
    label = 'circle';
    conf = 0.9;
  } else if (isOkPoseIgnored) {
    label = 'none';
    conf = 0.2;
  } else if (extCount === 4 && thumbUp) {
    label = 'five';
    conf = 0.86;
  } else if (extCount === 4) {
    // Open palm even when thumb is slightly tucked
    label = 'five';
    conf = 0.76;
  } else if (extCount === 2 && ext[0] && ext[1] && !ext[2] && !ext[3]) {
    label = 'two';
    conf = 0.84;
  } else if (extCount === 1 && ext[0]) {
    label = 'point';
    conf = 0.82;
  } else if (extCount === 0 && !thumbUp) {
    label = 'fist';
    conf = 0.85;
  }

  return {
    label,
    conf,
    cx: clamp01(1 - middleMcp.x),
    cy: clamp01(middleMcp.y),
    tipX: clamp01(1 - indexTip.x),
    tipY: clamp01(indexTip.y),
    pinchD,
    palm: sc,
    t: timestampMs,
  };
}

export const GESTURE_LABELS_ZH: Readonly<Record<HandGestureLabel, string>> = {
  none: '等待手势…',
  two: '✌️ MERRY',
  fist: '✊ 凝聚',
  five: '🖐 圣诞树',
  heart: '🫰 爱心',
  point: '☝️ 雪花',
  circle: '⭕ 花环',
};

/**
 * Hysteresis FSM (IDLE -> CANDIDATE -> ACTIVE -> COOLDOWN) + One Euro landmark smoothing.
 * Prevents gesture flicker at classification boundaries and resets cleanly when tracking drops.
 */
export class GestureController {
  public readonly cfg: {
    readonly enterConf: number;
    readonly exitConf: number;
    readonly enterHoldMs: number;
    readonly exitHoldMs: number;
    readonly cooldownMs: number;
    readonly lostResetMs: number;
  };

  private readonly cxF: OneEuroFilter;
  private readonly cyF: OneEuroFilter;
  private readonly tipXF: OneEuroFilter;
  private readonly tipYF: OneEuroFilter;
  private readonly pinchF: OneEuroFilter;
  private readonly palmF: OneEuroFilter;

  private committed: HandGestureLabel = 'none';
  private committedAt = 0;
  private candidate: HandGestureLabel = 'none';
  private candidateAt = 0;
  private lostAt: number | null = null;
  private cooldownUntil = 0;
  private confEma = 0;

  private outCx = 0.5;
  private outCy = 0.5;
  private outTipX = 0.5;
  private outTipY = 0.5;
  private outPinch = 1;
  private outPalm = 0;

  constructor(opts: GestureControllerOptions = {}) {
    this.cfg = {
      enterConf: opts.enterConf ?? DEFAULT_OPTS.enterConf,
      exitConf: opts.exitConf ?? DEFAULT_OPTS.exitConf,
      enterHoldMs: opts.enterHoldMs ?? DEFAULT_OPTS.enterHoldMs,
      exitHoldMs: opts.exitHoldMs ?? DEFAULT_OPTS.exitHoldMs,
      cooldownMs: opts.cooldownMs ?? DEFAULT_OPTS.cooldownMs,
      lostResetMs: opts.lostResetMs ?? DEFAULT_OPTS.lostResetMs,
    };
    this.cxF = new OneEuroFilter({ minCutoff: 1.2, beta: 2.0, dCutoff: 1.2, ...(opts.cx ?? {}) });
    this.cyF = new OneEuroFilter({ minCutoff: 1.2, beta: 2.0, dCutoff: 1.2, ...(opts.cy ?? {}) });
    this.tipXF = new OneEuroFilter({ minCutoff: 1.4, beta: 2.4, dCutoff: 1.2 });
    this.tipYF = new OneEuroFilter({ minCutoff: 1.4, beta: 2.4, dCutoff: 1.2 });
    this.pinchF = new OneEuroFilter({ minCutoff: 0.9, beta: 0.45, dCutoff: 1.0 });
    this.palmF = new OneEuroFilter({ minCutoff: 0.85, beta: 1.4, dCutoff: 1.1 });
  }

  public reset(): void {
    this.resetFilters();
    this.committed = 'none';
    this.committedAt = 0;
    this.candidate = 'none';
    this.candidateAt = 0;
    this.lostAt = null;
    this.cooldownUntil = 0;
    this.confEma = 0;
    this.outCx = 0.5;
    this.outCy = 0.5;
    this.outTipX = 0.5;
    this.outTipY = 0.5;
    this.outPinch = 1;
    this.outPalm = 0;
  }

  private resetFilters(): void {
    this.cxF.reset();
    this.cyF.reset();
    this.tipXF.reset();
    this.tipYF.reset();
    this.pinchF.reset();
    this.palmF.reset();
  }

  private computeState(t: number): GestureFsmState {
    if (this.committed !== 'none') return 'ACTIVE';
    if (this.candidate !== 'none') return 'CANDIDATE';
    return t < this.cooldownUntil ? 'COOLDOWN' : 'IDLE';
  }

  private snapshot(t: number, justEntered: boolean, dropped: boolean): GestureOutput {
    const state = this.computeState(t);
    const active = this.committed !== 'none';
    return {
      state,
      label: this.committed,
      conf: active ? clamp01(this.confEma) : 0,
      cx: this.outCx,
      cy: this.outCy,
      tipX: this.outTipX,
      tipY: this.outTipY,
      pinchD: this.outPinch,
      palm: this.outPalm,
      since: active ? this.committedAt : 0,
      committed: active,
      justEntered,
      dropped,
    };
  }

  public update(s: ClassifiedHandSample): GestureOutput {
    const t = s.t;
    if (this.lostAt !== null) {
      if (t - this.lostAt >= this.cfg.lostResetMs) this.resetFilters();
      this.lostAt = null;
      this.candidate = 'none';
      this.candidateAt = t;
    }

    const sec = t / 1000;
    this.outCx = this.cxF.filter(s.cx, sec);
    this.outCy = this.cyF.filter(s.cy, sec);
    this.outTipX = this.tipXF.filter(s.tipX, sec);
    this.outTipY = this.tipYF.filter(s.tipY, sec);
    this.outPinch = this.pinchF.filter(s.pinchD, sec);
    this.outPalm = this.palmF.filter(s.palm, sec);

    const confTarget = s.label === 'none' ? 0 : clamp01(s.conf);
    this.confEma = this.confEma === 0 ? confTarget : this.confEma + 0.25 * (confTarget - this.confEma);

    let target: HandGestureLabel;
    if (s.label === 'none') target = 'none';
    else if (s.conf < this.cfg.exitConf) target = this.committed;
    else if (s.conf < this.cfg.enterConf) target = 'none';
    else target = s.label;

    let justEntered = false;
    let dropped = false;

    if (target === this.committed) {
      this.candidate = target;
      this.candidateAt = t;
    } else {
      if (target !== this.candidate) {
        this.candidate = target;
        this.candidateAt = t;
      }
      const hold = target === 'none' ? this.cfg.exitHoldMs : this.cfg.enterHoldMs;
      const cooling = t < this.cooldownUntil;
      if (!cooling && t - this.candidateAt >= hold) {
        const was = this.committed;
        this.committed = target;
        this.committedAt = t;
        this.candidate = target;
        this.candidateAt = t;
        if (target === 'none') {
          this.cooldownUntil = t + this.cfg.cooldownMs;
          dropped = was !== 'none';
        } else {
          justEntered = true;
        }
      }
    }

    return this.snapshot(t, justEntered, dropped);
  }

  public lost(t: number): GestureOutput {
    if (this.lostAt === null) this.lostAt = t;
    const gone = t - this.lostAt;
    let dropped = false;

    if (gone >= this.cfg.exitHoldMs && this.committed !== 'none') {
      this.committed = 'none';
      this.committedAt = t;
      this.candidate = 'none';
      this.candidateAt = t;
      this.cooldownUntil = t + this.cfg.cooldownMs;
      dropped = true;
    }
    if (gone >= this.cfg.lostResetMs) {
      this.resetFilters();
    }

    this.confEma += 0.25 * (0 - this.confEma);
    return this.snapshot(t, false, dropped);
  }
}

export interface GestureOrbitDelta {
  readonly deltaAzimuthRad: number;
  readonly deltaElevationRad: number;
}

/**
 * Maps mirrored hand translation deltas (`dx > 0` = user moved hand right, `dy > 0` = hand down)
 * to camera orbit deltas so the 3D nebula sculpture follows the user's hand naturally 1:1
 * (hand moves right -> camera azimuth decreases -> sculpture front rotates right).
 */
export function computeGestureOrbitDelta(dx: number, dy: number): GestureOrbitDelta {
  const deltaAzimuthRad =
    Number.isFinite(dx) && Math.abs(dx) > 0.002 && Math.abs(dx) < 0.28 ? -dx * 5.2 : 0;
  const deltaElevationRad =
    Number.isFinite(dy) && Math.abs(dy) > 0.0025 && Math.abs(dy) < 0.25 ? dy * 2.2 : 0;
  return { deltaAzimuthRad, deltaElevationRad };
}

export interface GestureZoomOptions {
  /** Minimum valid normalized palm scale; readings below this reset tracking. */
  readonly minPalm?: number;
  /** Hysteresis deadzone in log-scale around anchor (~2.8% palm size change) to suppress idle breathing. */
  readonly deadzoneLog?: number;
  /** Max log-scale zoom increment applied per frame so brisk movement stays silky smooth. */
  readonly maxStepLog?: number;
  /** Single-frame log-scale spike threshold above which we silently re-anchor (e.g. hand flip/occlusion). */
  readonly spikeResetLog?: number;
  /** Sensitivity mapping palm log-ratio to camera distance multiplier (higher = faster zoom). */
  readonly zoomGain?: number;
}

const DEFAULT_ZOOM_OPTS: Required<GestureZoomOptions> = {
  minPalm: 0.045,
  deadzoneLog: 0.028,
  maxStepLog: 0.18,
  spikeResetLog: 0.32,
  zoomGain: 1.25,
};

/**
 * Relative, hysteresis-anchored hand-distance zoom tracker.
 * Hand moving closer to camera -> palm grows -> returns multiplier < 1 (zoom IN / larger sculpture).
 * Hand moving farther from camera -> palm shrinks -> returns multiplier > 1 (zoom OUT / smaller sculpture).
 * Re-anchors silently on gesture switches, tracking drops, or abrupt flips so zoom never jumps.
 */
export class GestureZoomTracker {
  private readonly cfg: Required<GestureZoomOptions>;
  private anchorPalm: number | null = null;
  private prevPalm: number | null = null;
  private activeLabel: HandGestureLabel = 'none';

  constructor(opts: GestureZoomOptions = {}) {
    this.cfg = {
      minPalm: opts.minPalm ?? DEFAULT_ZOOM_OPTS.minPalm,
      deadzoneLog: opts.deadzoneLog ?? DEFAULT_ZOOM_OPTS.deadzoneLog,
      maxStepLog: opts.maxStepLog ?? DEFAULT_ZOOM_OPTS.maxStepLog,
      spikeResetLog: opts.spikeResetLog ?? DEFAULT_ZOOM_OPTS.spikeResetLog,
      zoomGain: opts.zoomGain ?? DEFAULT_ZOOM_OPTS.zoomGain,
    };
  }

  public reset(): void {
    this.anchorPalm = null;
    this.prevPalm = null;
    this.activeLabel = 'none';
  }

  public update(out: Pick<GestureOutput, 'committed' | 'label' | 'palm'>): number {
    if (
      !out.committed ||
      out.label === 'none' ||
      !Number.isFinite(out.palm) ||
      out.palm < this.cfg.minPalm
    ) {
      this.reset();
      return 1;
    }

    if (this.anchorPalm === null || this.prevPalm === null || out.label !== this.activeLabel) {
      this.anchorPalm = out.palm;
      this.prevPalm = out.palm;
      this.activeLabel = out.label;
      return 1;
    }

    const frameJump = Math.abs(Math.log(out.palm / this.prevPalm));
    this.prevPalm = out.palm;
    if (frameJump > this.cfg.spikeResetLog) {
      this.anchorPalm = out.palm;
      return 1;
    }

    const logRatio = Math.log(out.palm / this.anchorPalm);
    if (Math.abs(logRatio) <= this.cfg.deadzoneLog) {
      return 1;
    }

    const sign = Math.sign(logRatio);
    const rawEffective = logRatio - sign * this.cfg.deadzoneLog;
    const effectiveLog = Math.max(-this.cfg.maxStepLog, Math.min(this.cfg.maxStepLog, rawEffective));
    this.anchorPalm *= Math.exp(effectiveLog);

    return Math.exp(-effectiveLog * this.cfg.zoomGain);
  }
}
