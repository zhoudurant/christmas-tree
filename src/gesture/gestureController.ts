import { OneEuroFilter, type OneEuroOptions } from './oneEuro';

export type HandGestureLabel = 'none' | 'fist' | 'five' | 'point' | 'two' | 'pinch' | 'ok';
export type GestureFsmState = 'IDLE' | 'CANDIDATE' | 'ACTIVE' | 'COOLDOWN';

export interface HandLandmarkPoint {
  readonly x: number;
  readonly y: number;
  readonly z?: number;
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

function dist2d(a: HandLandmarkPoint, b: HandLandmarkPoint): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function angleDeg(a: HandLandmarkPoint, b: HandLandmarkPoint, c: HandLandmarkPoint): number {
  const abx = a.x - b.x;
  const aby = a.y - b.y;
  const cbx = c.x - b.x;
  const cby = c.y - b.y;
  const denom = Math.hypot(abx, aby) * Math.hypot(cbx, cby);
  if (denom < 1e-6) return 180;
  const cos = Math.max(-1, Math.min(1, (abx * cbx + aby * cby) / denom));
  return (Math.acos(cos) * 180) / Math.PI;
}

/**
 * Pure geometric hand gesture classifier from 21 MediaPipe HandLandmarker normalized landmarks.
 * Mirrors X (`1 - x`) so moving your right hand right moves the 3D force field right.
 */
export function classifyHandLandmarks(
  landmarks: readonly HandLandmarkPoint[],
  timestampMs: number,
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

  const wrist = landmarks[0]!;
  const thumbCmc = landmarks[1]!;
  const thumbMcp = landmarks[2]!;
  const thumbIp = landmarks[3]!;
  const thumbTip = landmarks[4]!;
  const indexMcp = landmarks[5]!;
  const middleMcp = landmarks[9]!;
  const pinkyMcp = landmarks[17]!;
  const indexTip = landmarks[8]!;

  // Robust palm reference scale (wrist->middle MCP & index->pinky width)
  const palmLen = dist2d(wrist, middleMcp);
  const palmWidth = dist2d(indexMcp, pinkyMcp);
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
    const tipDist = dist2d(tip, wrist);
    const pipDist = dist2d(pip, wrist);
    const straighten = angleDeg(mcp, pip, dip);
    return tipDist > pipDist * 1.12 && tipDist / sc > 1.25 && straighten > 132;
  });

  const pinchD = dist2d(thumbTip, indexTip) / sc;
  const thumbAway = dist2d(thumbTip, pinkyMcp) / sc;
  const thumbStraight = dist2d(thumbTip, wrist) / Math.max(1e-4, dist2d(thumbIp, wrist)) > 1.16;
  const thumbAng = angleDeg(thumbCmc, thumbMcp, thumbTip);
  const thumbSpread =
    thumbAway > 0.92 || (thumbStraight && thumbAng > 142 && dist2d(thumbTip, middleMcp) / sc > 0.72);

  // Pinch: thumb & index tips touch while neither is curled deep into the palm (excludes fist)
  const pinching =
    pinchD < 0.52 &&
    dist2d(thumbTip, wrist) / sc > 0.85 &&
    dist2d(indexTip, wrist) / sc > 0.98;
  const thumbUp = thumbSpread && !pinching;
  const extCount = ext.filter(Boolean).length;

  let label: HandGestureLabel = 'none';
  let conf = 0.35;

  if (pinching && ext[1] && ext[2] && ext[3]) {
    label = 'ok';
    conf = 0.88;
  } else if (pinching) {
    label = 'pinch';
    conf = 0.82;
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
  fist: '✊ 握拳 · 星核形态',
  five: '🖐 张开 · 圣诞树形态',
  two: '✌️ 比耶 · 旋涡银河',
  pinch: '👌 捏合 · 立体爱心',
  ok: '👌 OK · 立体爱心',
  point: '☝️ 单指 · 冰晶雪花',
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
    this.palmF = new OneEuroFilter({ minCutoff: 0.6, beta: 0.3, dCutoff: 1.0 });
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
