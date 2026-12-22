import { describe, expect, it } from 'vitest';
import {
  createInitialGiftWrapState,
  evaluateGiftWrapChannels,
  stepGiftWrapProgress,
} from '../src/ui/giftWrapProgress';

describe('giftWrapProgress state machine', () => {
  it('starts at 0% with all ribbons and bow hidden', () => {
    const initial = createInitialGiftWrapState();
    const ch = evaluateGiftWrapChannels(initial);
    expect(ch.displayPercent).toBe(0);
    expect(ch.verticalRibbon).toBe(0);
    expect(ch.horizontalRibbon).toBe(0);
    expect(ch.bowTails).toBe(0);
    expect(ch.bowLoops).toBe(0);
    expect(ch.bowKnot).toBe(0);
    expect(ch.isWrapComplete).toBe(false);
  });

  it('never reaches 100% or completes while model is still compiling even if download hits 1.0', () => {
    let state = createInitialGiftWrapState();
    for (let i = 0; i < 600; i++) {
      state = stepGiftWrapProgress(state, 1.0, false, 1 / 60);
    }
    const ch = evaluateGiftWrapChannels(state);
    expect(ch.isWrapComplete).toBe(false);
    expect(ch.displayPercent).toBeLessThanOrEqual(95);
    expect(ch.displayPercent).toBeGreaterThanOrEqual(88);
    expect(ch.verticalRibbon).toBe(1);
    expect(ch.horizontalRibbon).toBe(1);
    expect(ch.bowKnot).toBeLessThan(1);
  });

  it('unfolds smoothly over ~1.1-1.6s on instant warm-cache loads instead of flashing immediately', () => {
    let state = createInitialGiftWrapState();
    const dt = 1 / 60;
    let completionSec = -1;
    let prevVisual = 0;
    let sawVerticalBeforeHorizontal = false;
    let sawHorizontalBeforeBow = false;

    for (let i = 1; i <= 180; i++) {
      state = stepGiftWrapProgress(state, 1.0, true, dt);
      const ch = evaluateGiftWrapChannels(state);
      expect(ch.visualProgress).toBeGreaterThanOrEqual(prevVisual);
      prevVisual = ch.visualProgress;

      if (ch.verticalRibbon > 0.3 && ch.horizontalRibbon === 0) {
        sawVerticalBeforeHorizontal = true;
      }
      if (ch.horizontalRibbon > 0.3 && ch.bowLoops === 0) {
        sawHorizontalBeforeBow = true;
      }
      if (ch.isWrapComplete && completionSec < 0) {
        completionSec = i * dt;
        break;
      }
    }

    expect(sawVerticalBeforeHorizontal).toBe(true);
    expect(sawHorizontalBeforeBow).toBe(true);
    expect(completionSec).toBeGreaterThanOrEqual(1.1);
    expect(completionSec).toBeLessThanOrEqual(1.7);

    const done = evaluateGiftWrapChannels(state);
    expect(done.displayPercent).toBe(100);
    expect(done.verticalRibbon).toBe(1);
    expect(done.horizontalRibbon).toBe(1);
    expect(done.bowTails).toBe(1);
    expect(done.bowLoops).toBe(1);
    expect(done.bowKnot).toBe(1);
  });

  it('stays strictly monotonic even when raw progress fluctuates or resets transiently', () => {
    let state = createInitialGiftWrapState();
    const noisy = [0.1, 0.35, 0.2, 0.6, 0.45, 0.85, 0.5, 1.0];
    let prevVisual = 0;
    let prevPct = 0;
    for (const raw of noisy) {
      for (let k = 0; k < 15; k++) {
        state = stepGiftWrapProgress(state, raw, false, 1 / 60);
        const ch = evaluateGiftWrapChannels(state);
        expect(ch.visualProgress).toBeGreaterThanOrEqual(prevVisual);
        expect(ch.displayPercent).toBeGreaterThanOrEqual(prevPct);
        prevVisual = ch.visualProgress;
        prevPct = ch.displayPercent;
      }
    }
    // Finish once ready
    for (let k = 0; k < 60; k++) {
      state = stepGiftWrapProgress(state, 1.0, true, 1 / 60);
    }
    const ch = evaluateGiftWrapChannels(state);
    expect(ch.isWrapComplete).toBe(true);
    expect(ch.displayPercent).toBe(100);
  });
});
