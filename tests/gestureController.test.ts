import { describe, expect, it } from 'vitest';
import {
  classifyHandLandmarks,
  GestureController,
  type HandLandmarkPoint,
} from '../src/gesture/gestureController';
import { OneEuroFilter } from '../src/gesture/oneEuro';

function makeHand(pose: 'five' | 'fist' | 'point' | 'two' | 'pinch' | 'ok'): HandLandmarkPoint[] {
  // Base wrist & palm knuckles (normalized 0..1 image space, upright hand centered near x=0.5, y=0.65)
  const pts: HandLandmarkPoint[] = new Array(21);
  pts[0] = { x: 0.5, y: 0.78 }; // wrist
  pts[1] = { x: 0.44, y: 0.73 }; // thumb CMC
  pts[2] = { x: 0.4, y: 0.67 }; // thumb MCP
  pts[5] = { x: 0.44, y: 0.56 }; // index MCP
  pts[9] = { x: 0.5, y: 0.54 }; // middle MCP
  pts[13] = { x: 0.56, y: 0.56 }; // ring MCP
  pts[17] = { x: 0.61, y: 0.6 }; // pinky MCP

  const setFinger = (mcp: number, extended: boolean): void => {
    const base = pts[mcp]!;
    if (extended) {
      pts[mcp + 1] = { x: base.x, y: base.y - 0.1 };
      pts[mcp + 2] = { x: base.x, y: base.y - 0.18 };
      pts[mcp + 3] = { x: base.x, y: base.y - 0.26 };
    } else {
      // Curled back toward palm
      pts[mcp + 1] = { x: base.x, y: base.y - 0.04 };
      pts[mcp + 2] = { x: base.x, y: base.y + 0.03 };
      pts[mcp + 3] = { x: base.x, y: base.y + 0.07 };
    }
  };

  if (pose === 'five') {
    pts[3] = { x: 0.34, y: 0.6 };
    pts[4] = { x: 0.28, y: 0.52 };
    setFinger(5, true);
    setFinger(9, true);
    setFinger(13, true);
    setFinger(17, true);
  } else if (pose === 'fist') {
    pts[3] = { x: 0.44, y: 0.65 };
    pts[4] = { x: 0.48, y: 0.64 };
    setFinger(5, false);
    setFinger(9, false);
    setFinger(13, false);
    setFinger(17, false);
  } else if (pose === 'point') {
    pts[3] = { x: 0.44, y: 0.65 };
    pts[4] = { x: 0.47, y: 0.63 };
    setFinger(5, true);
    setFinger(9, false);
    setFinger(13, false);
    setFinger(17, false);
  } else if (pose === 'two') {
    pts[3] = { x: 0.44, y: 0.65 };
    pts[4] = { x: 0.47, y: 0.63 };
    setFinger(5, true);
    setFinger(9, true);
    setFinger(13, false);
    setFinger(17, false);
  } else if (pose === 'pinch') {
    pts[3] = { x: 0.41, y: 0.56 };
    pts[4] = { x: 0.43, y: 0.46 };
    pts[6] = { x: 0.44, y: 0.49 };
    pts[7] = { x: 0.44, y: 0.47 };
    pts[8] = { x: 0.44, y: 0.45 };
    setFinger(9, false);
    setFinger(13, false);
    setFinger(17, false);
  } else {
    // ok: thumb + index pinch while middle/ring/pinky stay extended
    pts[3] = { x: 0.41, y: 0.56 };
    pts[4] = { x: 0.43, y: 0.46 };
    pts[6] = { x: 0.44, y: 0.49 };
    pts[7] = { x: 0.44, y: 0.47 };
    pts[8] = { x: 0.44, y: 0.45 };
    setFinger(9, true);
    setFinger(13, true);
    setFinger(17, true);
  }

  return pts;
}

describe('OneEuroFilter and camera hand gesture classifier + FSM', () => {
  it('smooths stationary jitter while tracking brisk hand motion cleanly', () => {
    const filter = new OneEuroFilter({ minCutoff: 1.0, beta: 2.0, dCutoff: 1.0 });
    let t = 0;
    let maxJitterDeviation = 0;
    for (let i = 0; i < 30; i++) {
      const noisy = 0.5 + (i % 2 === 0 ? 0.015 : -0.015);
      const out = filter.filter(noisy, t);
      if (i > 6) maxJitterDeviation = Math.max(maxJitterDeviation, Math.abs(out - 0.5));
      t += 1 / 30;
    }
    expect(maxJitterDeviation).toBeLessThan(0.008);

    // Rapid jump should converge quickly without lagging behind forever
    let tracked = 0.5;
    for (let i = 0; i < 12; i++) {
      tracked = filter.filter(0.9, t);
      t += 1 / 30;
    }
    expect(tracked).toBeGreaterThan(0.84);
  });

  it('classifies five, fist, point, two, pinch, and ok accurately from 21 hand landmarks', () => {
    expect(classifyHandLandmarks(makeHand('five'), 100).label).toBe('five');
    expect(classifyHandLandmarks(makeHand('fist'), 120).label).toBe('fist');
    expect(classifyHandLandmarks(makeHand('point'), 140).label).toBe('point');
    expect(classifyHandLandmarks(makeHand('two'), 160).label).toBe('two');
    expect(classifyHandLandmarks(makeHand('pinch'), 180).label).toBe('pinch');
    expect(classifyHandLandmarks(makeHand('ok'), 200).label).toBe('ok');
  });

  it('enforces hold-time debounce, cooldown, and clean drop when hand leaves camera frame', () => {
    const ctrl = new GestureController({ enterHoldMs: 150, exitHoldMs: 120, cooldownMs: 200 });
    const fiveHand = makeHand('five');

    // First frame enters CANDIDATE, not yet ACTIVE
    const f0 = ctrl.update(classifyHandLandmarks(fiveHand, 1000));
    expect(f0.state).toBe('CANDIDATE');
    expect(f0.committed).toBe(false);
    expect(f0.justEntered).toBe(false);

    // Holding past enterHoldMs commits cleanly with justEntered=true once
    const f1 = ctrl.update(classifyHandLandmarks(fiveHand, 1180));
    expect(f1.state).toBe('ACTIVE');
    expect(f1.label).toBe('five');
    expect(f1.committed).toBe(true);
    expect(f1.justEntered).toBe(true);

    // Subsequent frame remains ACTIVE with justEntered=false
    const f2 = ctrl.update(classifyHandLandmarks(fiveHand, 1230));
    expect(f2.committed).toBe(true);
    expect(f2.justEntered).toBe(false);

    // Brief 50ms tracking drop does not flicker off
    const l0 = ctrl.lost(1280);
    expect(l0.committed).toBe(true);
    expect(l0.dropped).toBe(false);

    // Sustained tracking drop > exitHoldMs drops cleanly into COOLDOWN
    const l1 = ctrl.lost(1430);
    expect(l1.committed).toBe(false);
    expect(l1.dropped).toBe(true);
    expect(l1.state).toBe('COOLDOWN');
  });
});
