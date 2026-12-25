import { describe, expect, it } from 'vitest';
import {
  isValidTaskArchiveBuffer,
  resolvePreferredDelegates,
} from '../src/gesture/cameraGestureService';
import {
  classifyHandLandmarks,
  computeGestureOrbitDelta,
  GESTURE_LABELS_ZH,
  GestureController,
  GestureZoomTracker,
  type HandLandmarkPoint,
} from '../src/gesture/gestureController';
import { OneEuroFilter } from '../src/gesture/oneEuro';

// De-identified numeric 21-point landmarks captured offline from MediaPipe HandLandmarker
// on a real single-hand Korean finger-heart pose (left hand + horizontally mirrored right hand)
const REAL_FINGER_HEART_LEFT_LM: readonly HandLandmarkPoint[] = [
  { x: 0.5058, y: 0.955, z: 0 }, { x: 0.6026, y: 0.8447, z: -0.0186 }, { x: 0.646, y: 0.6924, z: -0.0786 },
  { x: 0.612, y: 0.5568, z: -0.1358 }, { x: 0.6027, y: 0.4502, z: -0.1933 }, { x: 0.8007, y: 0.7276, z: -0.1404 },
  { x: 0.6798, y: 0.5607, z: -0.1964 }, { x: 0.5868, y: 0.4892, z: -0.2108 }, { x: 0.5203, y: 0.4479, z: -0.2221 },
  { x: 0.7053, y: 0.767, z: -0.1686 }, { x: 0.5537, y: 0.5868, z: -0.2095 }, { x: 0.5269, y: 0.6356, z: -0.1866 },
  { x: 0.5584, y: 0.6843, z: -0.1835 }, { x: 0.5935, y: 0.7978, z: -0.1938 }, { x: 0.4511, y: 0.6192, z: -0.225 },
  { x: 0.4429, y: 0.6786, z: -0.1743 }, { x: 0.4898, y: 0.7287, z: -0.1543 }, { x: 0.4803, y: 0.8213, z: -0.2199 },
  { x: 0.3785, y: 0.6694, z: -0.2549 }, { x: 0.3791, y: 0.7137, z: -0.2278 }, { x: 0.4188, y: 0.762, z: -0.2121 },
];

const REAL_FINGER_HEART_LEFT_WL: readonly HandLandmarkPoint[] = [
  { x: -0.0356, y: 0.0422, z: 0.077 }, { x: -0.0143, y: 0.0119, z: 0.0634 }, { x: -0.005, y: -0.0113, z: 0.0542 },
  { x: -0.0085, y: -0.0394, z: 0.0275 }, { x: -0.0079, y: -0.0642, z: 0.0084 }, { x: 0.0153, y: -0.0081, z: 0.0069 },
  { x: 0.0011, y: -0.0337, z: 0.0033 }, { x: -0.0097, y: -0.0547, z: 0.0233 }, { x: -0.0224, y: -0.0687, z: 0.0408 },
  { x: 0.0048, y: -0.001, z: -0.0028 }, { x: -0.0082, y: -0.0271, z: 0.0003 }, { x: -0.0175, y: -0.0259, z: 0.0252 },
  { x: -0.0068, y: -0.0163, z: 0.0524 }, { x: -0.0086, y: 0.0049, z: -0.0047 }, { x: -0.0257, y: -0.0191, z: 0.0014 },
  { x: -0.0304, y: -0.0168, z: 0.0258 }, { x: -0.0182, y: -0.0069, z: 0.0492 }, { x: -0.0287, y: 0.0116, z: 0.0013 },
  { x: -0.0384, y: -0.0118, z: 0.0085 }, { x: -0.0368, y: -0.0147, z: 0.0313 }, { x: -0.032, y: -0.0028, z: 0.0408 },
];

const REAL_FINGER_HEART_RIGHT_LM: readonly HandLandmarkPoint[] = [
  { x: 0.4587, y: 0.9392, z: 0 }, { x: 0.3671, y: 0.845, z: -0.0191 }, { x: 0.3484, y: 0.6924, z: -0.0571 },
  { x: 0.3911, y: 0.5587, z: -0.0888 }, { x: 0.3788, y: 0.4622, z: -0.1148 }, { x: 0.2046, y: 0.7282, z: -0.1492 },
  { x: 0.3208, y: 0.5752, z: -0.2061 }, { x: 0.4104, y: 0.4954, z: -0.2109 }, { x: 0.4781, y: 0.4431, z: -0.2082 },
  { x: 0.2933, y: 0.7652, z: -0.1724 }, { x: 0.4424, y: 0.5801, z: -0.2508 }, { x: 0.4733, y: 0.6287, z: -0.2283 },
  { x: 0.4501, y: 0.6899, z: -0.1974 }, { x: 0.4122, y: 0.7909, z: -0.1908 }, { x: 0.5433, y: 0.6203, z: -0.2452 },
  { x: 0.5583, y: 0.6715, z: -0.1828 }, { x: 0.5283, y: 0.7241, z: -0.1304 }, { x: 0.5298, y: 0.8058, z: -0.2109 },
  { x: 0.6206, y: 0.6673, z: -0.2283 }, { x: 0.6178, y: 0.7095, z: -0.1823 }, { x: 0.5848, y: 0.756, z: -0.148 },
];

const REAL_FINGER_HEART_RIGHT_WL: readonly HandLandmarkPoint[] = [
  { x: 0.0194, y: 0.0545, z: 0.0764 }, { x: -0.0024, y: 0.0254, z: 0.0658 }, { x: -0.0019, y: -0.0064, z: 0.055 },
  { x: 0.0011, y: -0.0376, z: 0.0323 }, { x: -0.0019, y: -0.0687, z: 0.0053 }, { x: -0.0245, y: -0.0128, z: 0.0071 },
  { x: -0.0079, y: -0.0358, z: 0.0036 }, { x: 0.0066, y: -0.0558, z: 0.0195 }, { x: 0.0172, y: -0.0699, z: 0.0379 },
  { x: -0.0062, y: 0.0004, z: -0.001 }, { x: 0.0096, y: -0.0348, z: -0.0016 }, { x: 0.0139, y: -0.0293, z: 0.0288 },
  { x: 0.0044, y: -0.0159, z: 0.0546 }, { x: 0.0146, y: 0.0071, z: -0.0057 }, { x: 0.0283, y: -0.0234, z: -0.0032 },
  { x: 0.0319, y: -0.0203, z: 0.0204 }, { x: 0.0288, y: -0.0056, z: 0.0433 }, { x: 0.0299, y: 0.0161, z: 0.0003 },
  { x: 0.0406, y: -0.01, z: 0.0062 }, { x: 0.0419, y: -0.0094, z: 0.0266 }, { x: 0.0351, y: 0.0018, z: 0.0434 },
];

const REAL_FINGER_HEART_LANDSCAPE_LM: readonly HandLandmarkPoint[] = [
  { x: 0.5051, y: 0.9359, z: 0 }, { x: 0.5592, y: 0.8306, z: -0.0123 }, { x: 0.583, y: 0.6764, z: -0.0417 },
  { x: 0.5604, y: 0.5445, z: -0.0685 }, { x: 0.5486, y: 0.4459, z: -0.0955 }, { x: 0.6658, y: 0.7162, z: -0.0747 },
  { x: 0.5871, y: 0.5521, z: -0.105 }, { x: 0.5409, y: 0.4834, z: -0.1179 }, { x: 0.5127, y: 0.4403, z: -0.1292 },
  { x: 0.6111, y: 0.7538, z: -0.0887 }, { x: 0.5275, y: 0.5773, z: -0.1157 }, { x: 0.5195, y: 0.6237, z: -0.1108 },
  { x: 0.5384, y: 0.6735, z: -0.1142 }, { x: 0.5488, y: 0.784, z: -0.1007 }, { x: 0.4729, y: 0.6133, z: -0.123 },
  { x: 0.4717, y: 0.6673, z: -0.0989 }, { x: 0.4975, y: 0.7138, z: -0.0887 }, { x: 0.4865, y: 0.8082, z: -0.1135 },
  { x: 0.4337, y: 0.6656, z: -0.1373 }, { x: 0.4366, y: 0.7058, z: -0.1245 }, { x: 0.4583, y: 0.7494, z: -0.1164 },
];

const REAL_FINGER_HEART_LANDSCAPE_WL: readonly HandLandmarkPoint[] = [
  { x: -0.0327, y: 0.0379, z: 0.0749 }, { x: -0.0122, y: 0.0092, z: 0.064 }, { x: -0.005, y: -0.0149, z: 0.0514 },
  { x: -0.0087, y: -0.0366, z: 0.0269 }, { x: -0.0082, y: -0.058, z: 0.0037 }, { x: 0.0119, y: -0.0076, z: 0.0067 },
  { x: -0.0029, y: -0.0298, z: 0.0055 }, { x: -0.0105, y: -0.0486, z: 0.0256 }, { x: -0.0194, y: -0.0658, z: 0.0393 },
  { x: 0.0028, y: -0.0005, z: -0.0013 }, { x: -0.0058, y: -0.0241, z: 0 }, { x: -0.0161, y: -0.0249, z: 0.0246 },
  { x: -0.0041, y: -0.0166, z: 0.0526 }, { x: -0.0058, y: 0.004, z: -0.0051 }, { x: -0.0212, y: -0.0153, z: 0.0028 },
  { x: -0.0254, y: -0.0157, z: 0.025 }, { x: -0.0142, y: -0.0077, z: 0.0489 }, { x: -0.0236, y: 0.0101, z: 0.0017 },
  { x: -0.0326, y: -0.0098, z: 0.0082 }, { x: -0.0325, y: -0.013, z: 0.0315 }, { x: -0.0286, y: -0.0025, z: 0.0418 },
];

// De-identified numeric 21-point landmarks captured offline from MediaPipe HandLandmarker
// on a real full-hand hollow O-circle gesture (⭕ 圆圈 -> 花环, original + horizontally mirrored)
const REAL_O_CIRCLE_ORIG_LM: readonly HandLandmarkPoint[] = [
  { x: 0.6586, y: 0.7342, z: 0 }, { x: 0.4556, y: 0.7217, z: 0.0318 }, { x: 0.3412, y: 0.6887, z: 0.0189 },
  { x: 0.2477, y: 0.6648, z: -0.0178 }, { x: 0.1947, y: 0.619, z: -0.0558 }, { x: 0.4442, y: 0.4863, z: 0.088 },
  { x: 0.2781, y: 0.4574, z: 0.0636 }, { x: 0.2167, y: 0.5143, z: 0.0246 }, { x: 0.2019, y: 0.5682, z: -0.0021 },
  { x: 0.4697, y: 0.4752, z: 0.039 }, { x: 0.2526, y: 0.4433, z: 0.0234 }, { x: 0.1871, y: 0.5137, z: -0.0107 },
  { x: 0.1956, y: 0.5757, z: -0.0375 }, { x: 0.4798, y: 0.4812, z: -0.0154 }, { x: 0.274, y: 0.4594, z: -0.0274 },
  { x: 0.2061, y: 0.5246, z: -0.0411 }, { x: 0.2124, y: 0.5869, z: -0.0528 }, { x: 0.4784, y: 0.5043, z: -0.0714 },
  { x: 0.3093, y: 0.4877, z: -0.08 }, { x: 0.2424, y: 0.5251, z: -0.0797 }, { x: 0.2318, y: 0.5686, z: -0.0791 },
];

const REAL_O_CIRCLE_MIRROR_LM: readonly HandLandmarkPoint[] = [
  { x: 0.3669, y: 0.7125, z: 0 }, { x: 0.5468, y: 0.7064, z: 0.1246 }, { x: 0.6582, y: 0.6764, z: 0.1609 },
  { x: 0.7497, y: 0.6675, z: 0.1555 }, { x: 0.786, y: 0.6258, z: 0.1496 }, { x: 0.5721, y: 0.494, z: 0.212 },
  { x: 0.7044, y: 0.4584, z: 0.2074 }, { x: 0.7849, y: 0.5122, z: 0.178 }, { x: 0.8005, y: 0.5717, z: 0.1615 },
  { x: 0.5492, y: 0.4842, z: 0.1217 }, { x: 0.7283, y: 0.4437, z: 0.1061 }, { x: 0.808, y: 0.5182, z: 0.0694 },
  { x: 0.8046, y: 0.5816, z: 0.0537 }, { x: 0.5382, y: 0.4825, z: 0.0299 }, { x: 0.7074, y: 0.4513, z: 0.0272 },
  { x: 0.7911, y: 0.5226, z: 0.0288 }, { x: 0.7892, y: 0.583, z: 0.0353 }, { x: 0.5408, y: 0.5066, z: -0.0569 },
  { x: 0.6921, y: 0.4845, z: -0.0488 }, { x: 0.7636, y: 0.5289, z: -0.0324 }, { x: 0.7758, y: 0.5708, z: -0.0178 },
];

type SyntheticPose =
  | 'five'
  | 'fist'
  | 'fist_thumb_on_index'
  | 'point'
  | 'point_loose_thumb'
  | 'two'
  | 'heart_wide_v'
  | 'heart_tight'
  | 'ok_classic'
  | 'ok_loose';

function makeHand(pose: SyntheticPose): HandLandmarkPoint[] {
  const pts: HandLandmarkPoint[] = new Array(21);
  pts[0] = { x: 0.5, y: 0.78 };
  pts[1] = { x: 0.44, y: 0.73 };
  pts[2] = { x: 0.4, y: 0.67 };
  pts[5] = { x: 0.44, y: 0.56 };
  pts[9] = { x: 0.5, y: 0.54 };
  pts[13] = { x: 0.56, y: 0.56 };
  pts[17] = { x: 0.61, y: 0.6 };

  const setFinger = (mcp: number, extended: boolean): void => {
    const base = pts[mcp]!;
    if (extended) {
      pts[mcp + 1] = { x: base.x, y: base.y - 0.1 };
      pts[mcp + 2] = { x: base.x, y: base.y - 0.18 };
      pts[mcp + 3] = { x: base.x, y: base.y - 0.26 };
    } else {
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
  } else if (pose === 'fist_thumb_on_index') {
    // Hard negative: closed fist with thumb resting tightly over curled index knuckle
    setFinger(9, false);
    setFinger(13, false);
    setFinger(17, false);
    pts[6] = { x: 0.44, y: 0.49 };
    pts[7] = { x: 0.44, y: 0.52 };
    pts[8] = { x: 0.45, y: 0.54 };
    pts[3] = { x: 0.41, y: 0.59 };
    pts[4] = { x: 0.47, y: 0.54 };
  } else if (pose === 'point') {
    pts[3] = { x: 0.44, y: 0.65 };
    pts[4] = { x: 0.47, y: 0.63 };
    setFinger(5, true);
    setFinger(9, false);
    setFinger(13, false);
    setFinger(17, false);
  } else if (pose === 'point_loose_thumb') {
    pts[3] = { x: 0.39, y: 0.58 };
    pts[4] = { x: 0.37, y: 0.48 };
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
  } else if (pose === 'heart_wide_v') {
    // Crossed distal phalanges where thumb & index tips pass past each other in a wide V
    setFinger(9, false);
    setFinger(13, false);
    setFinger(17, false);
    pts[3] = { x: 0.44, y: 0.5 };
    pts[4] = { x: 0.55, y: 0.39 };
    pts[6] = { x: 0.47, y: 0.48 };
    pts[7] = { x: 0.44, y: 0.44 };
    pts[8] = { x: 0.36, y: 0.38 };
  } else if (pose === 'heart_tight') {
    setFinger(9, false);
    setFinger(13, false);
    setFinger(17, false);
    pts[3] = { x: 0.42, y: 0.52 };
    pts[4] = { x: 0.44, y: 0.43 };
    pts[6] = { x: 0.45, y: 0.48 };
    pts[7] = { x: 0.45, y: 0.45 };
    pts[8] = { x: 0.45, y: 0.42 };
  } else if (pose === 'ok_classic') {
    pts[3] = { x: 0.41, y: 0.56 };
    pts[4] = { x: 0.43, y: 0.46 };
    pts[6] = { x: 0.44, y: 0.49 };
    pts[7] = { x: 0.44, y: 0.47 };
    pts[8] = { x: 0.44, y: 0.45 };
    setFinger(9, true);
    setFinger(13, true);
    setFinger(17, true);
  } else {
    // ok_loose: middle & ring extended, pinky curled
    pts[3] = { x: 0.41, y: 0.56 };
    pts[4] = { x: 0.43, y: 0.46 };
    pts[6] = { x: 0.44, y: 0.49 };
    pts[7] = { x: 0.44, y: 0.47 };
    pts[8] = { x: 0.44, y: 0.45 };
    setFinger(9, true);
    setFinger(13, true);
    setFinger(17, false);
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

  it('recognizes real captured single-hand finger-heart across left/right hands and aspect ratios while rejecting OK and fist negatives', () => {
    // Real MediaPipe 2D + 3D finger-heart landmarks across portrait (3:4) left/right hands & landscape (4:3)
    const leftRes = classifyHandLandmarks(REAL_FINGER_HEART_LEFT_LM, 100, {
      aspectRatio: 0.75,
      worldLandmarks: REAL_FINGER_HEART_LEFT_WL,
    });
    expect(leftRes.label).toBe('heart');
    expect(leftRes.conf).toBeGreaterThanOrEqual(0.85);

    const rightRes = classifyHandLandmarks(REAL_FINGER_HEART_RIGHT_LM, 110, {
      aspectRatio: 0.75,
      worldLandmarks: REAL_FINGER_HEART_RIGHT_WL,
    });
    expect(rightRes.label).toBe('heart');
    expect(rightRes.conf).toBeGreaterThanOrEqual(0.85);

    const landscapeRes = classifyHandLandmarks(REAL_FINGER_HEART_LANDSCAPE_LM, 115, {
      aspectRatio: 4 / 3,
      worldLandmarks: REAL_FINGER_HEART_LANDSCAPE_WL,
    });
    expect(landscapeRes.label).toBe('heart');
    expect(landscapeRes.conf).toBeGreaterThanOrEqual(0.85);

    // Wide-V crossed finger-heart & tight finger-heart
    expect(classifyHandLandmarks(makeHand('heart_wide_v'), 120, { aspectRatio: 0.75 }).label).toBe('heart');
    expect(classifyHandLandmarks(makeHand('heart_tight'), 130, { aspectRatio: 0.75 }).label).toBe('heart');

    // Real MediaPipe full-hand O-circle gesture (⭕ 圆圈 -> 花环) across both hands
    const circleOrigRes = classifyHandLandmarks(REAL_O_CIRCLE_ORIG_LM, 135, { aspectRatio: 0.75 });
    expect(circleOrigRes.label).toBe('circle');
    expect(circleOrigRes.conf).toBeGreaterThanOrEqual(0.85);
    const circleMirrorRes = classifyHandLandmarks(REAL_O_CIRCLE_MIRROR_LM, 138, { aspectRatio: 0.75 });
    expect(circleMirrorRes.label).toBe('circle');
    expect(circleMirrorRes.conf).toBeGreaterThanOrEqual(0.85);

    // Classic/loose OK must NOT trigger heart or O-circle; fists & points stay cleanly distinct
    expect(classifyHandLandmarks(makeHand('ok_classic'), 140, { aspectRatio: 0.75 }).label).toBe('none');
    expect(classifyHandLandmarks(makeHand('ok_loose'), 150, { aspectRatio: 0.75 }).label).toBe('none');
    expect(classifyHandLandmarks(makeHand('fist'), 160, { aspectRatio: 0.75 }).label).toBe('fist');
    expect(classifyHandLandmarks(makeHand('fist_thumb_on_index'), 170, { aspectRatio: 0.75 }).label).toBe('fist');
    expect(classifyHandLandmarks(makeHand('point'), 180, { aspectRatio: 0.75 }).label).toBe('point');
    expect(classifyHandLandmarks(makeHand('point_loose_thumb'), 190, { aspectRatio: 0.75 }).label).toBe('point');
    expect(classifyHandLandmarks(makeHand('two'), 200, { aspectRatio: 0.75 }).label).toBe('two');
    expect(classifyHandLandmarks(makeHand('five'), 210, { aspectRatio: 0.75 }).label).toBe('five');
  });

  it('enforces hold-time debounce, cooldown, anti-flicker heart transition, and clean drop when hand leaves camera frame', () => {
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

    // Transitioning from five -> brief 90ms fist curl -> finger-heart must NOT spuriously commit fist
    const tr0 = ctrl.update(classifyHandLandmarks(makeHand('fist'), 1240));
    expect(tr0.label).toBe('five');
    const tr1 = ctrl.update(
      classifyHandLandmarks(REAL_FINGER_HEART_LEFT_LM, 1320, {
        aspectRatio: 0.75,
        worldLandmarks: REAL_FINGER_HEART_LEFT_WL,
      }),
    );
    expect(tr1.label).toBe('five');
    const tr2 = ctrl.update(
      classifyHandLandmarks(REAL_FINGER_HEART_LEFT_LM, 1490, {
        aspectRatio: 0.75,
        worldLandmarks: REAL_FINGER_HEART_LEFT_WL,
      }),
    );
    expect(tr2.label).toBe('heart');
    expect(tr2.justEntered).toBe(true);

    // Brief 50ms tracking drop does not flicker off
    const l0 = ctrl.lost(1540);
    expect(l0.committed).toBe(true);
    expect(l0.dropped).toBe(false);

    // Sustained tracking drop > exitHoldMs drops cleanly into COOLDOWN
    const l1 = ctrl.lost(1690);
    expect(l1.committed).toBe(false);
    expect(l1.dropped).toBe(true);
    expect(l1.state).toBe('COOLDOWN');
  });

  it('tracks relative hand-distance zoom smoothly: closer zooms in, farther zooms out, idle jitter locked, gesture switches never jump', () => {
    const tracker = new GestureZoomTracker();

    // First committed frame sets anchor -> multiplier 1 (no jump)
    expect(tracker.update({ committed: true, label: 'five', palm: 0.2 })).toBe(1);

    // Idle micro-jitter within ±2% stays strictly locked at 1 (no breathing)
    expect(tracker.update({ committed: true, label: 'five', palm: 0.203 })).toBe(1);
    expect(tracker.update({ committed: true, label: 'five', palm: 0.197 })).toBe(1);
    expect(tracker.update({ committed: true, label: 'five', palm: 0.202 })).toBe(1);

    // Slow steady movement closer (+1% per frame) accumulates across anchor deadzone and zooms in (< 1)
    let zoomScale = 1;
    let palm = 0.2;
    for (let i = 0; i < 16; i++) {
      palm *= 1.015;
      zoomScale *= tracker.update({ committed: true, label: 'five', palm });
    }
    expect(zoomScale).toBeLessThan(0.8);

    // Moving hand farther away zooms back out (> 1 per step)
    const zoomedInScale = zoomScale;
    for (let i = 0; i < 16; i++) {
      palm /= 1.015;
      zoomScale *= tracker.update({ committed: true, label: 'five', palm });
    }
    expect(zoomScale).toBeGreaterThan(zoomedInScale * 1.15);

    // Switching gesture (e.g. five -> circle with abruptly different palm projection) re-anchors with multiplier 1
    expect(tracker.update({ committed: true, label: 'circle', palm: 0.14 })).toBe(1);

    // Single-frame occlusion/flip spike (>38% jump in 1 frame) silently re-anchors instead of lurching
    expect(tracker.update({ committed: true, label: 'circle', palm: 0.28 })).toBe(1);

    // Tracking drop resets cleanly and preserves current zoom (returns 1)
    expect(tracker.update({ committed: false, label: 'none', palm: 0 })).toBe(1);
    expect(tracker.update({ committed: true, label: 'heart', palm: 0.22 })).toBe(1);
  });

  it('drives zoom end-to-end from scaled 21-point landmarks through classifyHandLandmarks -> GestureController -> GestureZoomTracker', () => {
    const scaleLandmarks = (
      lm: readonly HandLandmarkPoint[],
      factor: number,
    ): HandLandmarkPoint[] =>
      lm.map((p) => ({
        x: 0.5 + (p.x - 0.5) * factor,
        y: 0.5 + (p.y - 0.5) * factor,
        z: (p.z ?? 0) * factor,
      }));

    const ctrl = new GestureController({ enterHoldMs: 120, exitHoldMs: 120, cooldownMs: 150 });
    const zoom = new GestureZoomTracker();
    const baseFive = makeHand('five');

    let t = 1000;
    let cameraZoom = 1;
    // Commit five gesture at baseline distance (scale = 1.0)
    for (let i = 0; i < 6; i++) {
      const out = ctrl.update(classifyHandLandmarks(scaleLandmarks(baseFive, 1.0), t, { aspectRatio: 0.75 }));
      cameraZoom *= zoom.update(out);
      t += 48;
    }
    expect(cameraZoom).toBeCloseTo(1, 3);

    // Move hand closer smoothly (1.0 -> 1.55) -> cameraZoom drops well below 0.75 (enlarging nebula)
    for (let i = 1; i <= 15; i++) {
      const s = 1.0 + (0.55 * i) / 15;
      const out = ctrl.update(classifyHandLandmarks(scaleLandmarks(baseFive, s), t, { aspectRatio: 0.75 }));
      expect(out.label).toBe('five');
      cameraZoom *= zoom.update(out);
      t += 48;
    }
    const zoomedIn = cameraZoom;
    expect(zoomedIn).toBeLessThan(0.72);

    // Move hand farther smoothly (1.55 -> 0.72) -> cameraZoom expands smoothly above 1.15 (shrinking nebula)
    for (let i = 1; i <= 22; i++) {
      const s = 1.55 - ((1.55 - 0.72) * i) / 22;
      const out = ctrl.update(classifyHandLandmarks(scaleLandmarks(baseFive, s), t, { aspectRatio: 0.75 }));
      expect(out.label).toBe('five');
      cameraZoom *= zoom.update(out);
      t += 48;
    }
    expect(cameraZoom).toBeGreaterThan(1.15);
  });

  it('uses mobile CPU SIMD fast-path delegate and validates decompressed MediaPipe .task ZIP archive buffers', () => {
    expect(resolvePreferredDelegates(true)).toEqual(['CPU']);
    expect(resolvePreferredDelegates(false)).toEqual(['GPU', 'CPU']);

    const validArchive = new Uint8Array(120_000);
    validArchive[0] = 0x50; // 'P'
    validArchive[1] = 0x4b; // 'K'
    validArchive[2] = 0x03;
    validArchive[3] = 0x04;
    expect(isValidTaskArchiveBuffer(validArchive)).toBe(true);

    // Real MediaPipe zipaligned .task files begin with 00 00 PK\x03\x04
    const zipalignedTask = new Uint8Array(120_000);
    zipalignedTask[0] = 0x00;
    zipalignedTask[1] = 0x00;
    zipalignedTask[2] = 0x50;
    zipalignedTask[3] = 0x4b;
    zipalignedTask[4] = 0x03;
    zipalignedTask[5] = 0x04;
    expect(isValidTaskArchiveBuffer(zipalignedTask)).toBe(true);

    const truncated = new Uint8Array(1024);
    truncated[0] = 0x50;
    truncated[1] = 0x4b;
    truncated[2] = 0x03;
    truncated[3] = 0x04;
    expect(isValidTaskArchiveBuffer(truncated)).toBe(false);

    const corrupt = new Uint8Array(120_000);
    corrupt[0] = 0x1f;
    corrupt[1] = 0x8b;
    expect(isValidTaskArchiveBuffer(corrupt)).toBe(false);
  });

  it('rotates the 3D nebula sculpture in the same horizontal direction as user hand motion (hand right -> negative camera azimuth)', () => {
    // Hand moves right (dx > 0) -> camera orbits left (deltaAzimuthRad < 0) so front of sculpture turns right
    const rightMove = computeGestureOrbitDelta(0.05, 0);
    expect(rightMove.deltaAzimuthRad).toBeLessThan(0);
    expect(rightMove.deltaElevationRad).toBe(0);

    // Hand moves left (dx < 0) -> camera orbits right (deltaAzimuthRad > 0) so front of sculpture turns left
    const leftMove = computeGestureOrbitDelta(-0.05, 0);
    expect(leftMove.deltaAzimuthRad).toBeGreaterThan(0);

    // Micro-jitter within deadzone and sudden tracking teleport spikes are ignored
    expect(computeGestureOrbitDelta(0.001, 0.001)).toEqual({
      deltaAzimuthRad: 0,
      deltaElevationRad: 0,
    });
    expect(computeGestureOrbitDelta(0.45, -0.45)).toEqual({
      deltaAzimuthRad: 0,
      deltaElevationRad: 0,
    });

    // Fist gesture label is "✊ 凝聚" and circle uses warm-toned ring glyph (no red ⭕)
    expect(GESTURE_LABELS_ZH.fist).toBe('✊ 凝聚');
    expect(GESTURE_LABELS_ZH.circle).toBe('◯ 花环');
  });
});
