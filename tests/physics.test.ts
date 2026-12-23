import { describe, expect, it } from 'vitest';
import {
  applyNebulaAction,
  createInitialState,
  createStateAtProgress,
  DEFAULT_PHYSICS_CONFIG,
  sanitizeSliderInput,
  stepSimulation,
} from '../src/engine/physics';
import type { SimulationEvent, TreeSimulationState } from '../src/engine/types';

function runFrames(
  initial: TreeSimulationState,
  frameCount: number,
  posAtFrame: (frame: number, t: number) => number,
  isDragging = true,
): { state: TreeSimulationState; events: SimulationEvent[] } {
  const dt = 1 / 60;
  let state = initial;
  const allEvents: SimulationEvent[] = [];
  for (let i = 0; i < frameCount; i++) {
    const pos = posAtFrame(i, i * dt);
    const res = stepSimulation(state, sanitizeSliderInput(pos, dt, isDragging));
    state = res.state;
    allEvents.push(...res.events);
  }
  return { state, events: allEvents };
}

describe('Christmas tree shake-to-clear and shake-to-light behavior', () => {
  it('starts fully covered in snow with all light circuits off and daylight sky', () => {
    const initial = createInitialState();
    expect(initial.phase).toBe('snow_covered');
    expect(initial.snowRemaining).toBe(1);
    expect(initial.lightCharge).toBe(0);
    expect(initial.lights).toEqual({ garland: 0, marquee: 0, pavilion: 0, star: 0 });
    expect(initial.skyNightProgress).toBe(0);
    expect(initial.snowPatches.every((p) => p.cover === 1)).toBe(true);
  });

  it('does NOT shed snow when stationary or creeping slowly in one direction', () => {
    // 1. Stationary for 3 seconds
    const idle = runFrames(createInitialState(), 180, () => 0, false);
    expect(idle.state.snowRemaining).toBe(1);
    expect(idle.state.phase).toBe('snow_covered');

    // 2. Very slow creep from -0.8 to +0.8 over 5 seconds (~0.32 units/s < minShakeSpeed)
    const slow = runFrames(createInitialState(), 300, (i) => -0.8 + (1.6 * i) / 299, true);
    expect(slow.state.snowRemaining).toBe(1);
    expect(slow.state.lightCharge).toBe(0);
    expect(slow.events.filter((e) => e.kind === 'snow_burst')).toHaveLength(0);
  });

  it('sheds snow progressively during back-and-forth shaking without prematurely lighting main circuits', () => {
    const dt = 1 / 60;
    let state = createInitialState();
    let sawPartialSnow = false;
    let sawSnowBurst = false;
    let snowClearedEventSeen = false;

    for (let i = 0; i < 420; i++) {
      const t = i * dt;
      const pos = Math.sin(t * Math.PI * 2 * 1.45) * 0.72;
      const res = stepSimulation(state, sanitizeSliderInput(pos, dt, true));
      state = res.state;

      if (res.events.some((e) => e.kind === 'snow_burst')) {
        sawSnowBurst = true;
      }
      if (res.events.some((e) => e.kind === 'snow_cleared')) {
        snowClearedEventSeen = true;
      }

      if (state.snowRemaining > 0) {
        // Strict invariant: main lighting never charges before all snow is cleared
        expect(state.lightCharge).toBe(0);
        expect(state.lights.garland).toBe(0);
        expect(state.lights.marquee).toBe(0);
        expect(state.lights.pavilion).toBe(0);
        expect(state.lights.star).toBe(0);
        if (state.snowRemaining < 0.9 && state.snowRemaining > 0.1) {
          sawPartialSnow = true;
        }
      } else {
        break;
      }
    }

    expect(sawPartialSnow).toBe(true);
    expect(sawSnowBurst).toBe(true);
    expect(snowClearedEventSeen).toBe(true);
    expect(state.snowRemaining).toBe(0);
    expect(state.snowPatches.every((p) => p.cover === 0)).toBe(true);
    expect(state.phase).toBe('charging_lights');
  });

  it('activates light circuits in staged order and transitions sky to night after snow clears', () => {
    const dt = 1 / 60;
    let state = createInitialState();
    const milestoneOrder: string[] = [];

    for (let i = 0; i < 900; i++) {
      const t = i * dt;
      const pos = Math.sin(t * Math.PI * 2 * 1.5) * 0.75;
      const res = stepSimulation(state, sanitizeSliderInput(pos, dt, true));
      state = res.state;

      for (const ev of res.events) {
        if (
          ev.kind === 'snow_cleared' ||
          ev.kind === 'circuit_garland' ||
          ev.kind === 'circuit_marquee' ||
          ev.kind === 'circuit_pavilion' ||
          ev.kind === 'circuit_star' ||
          ev.kind === 'fully_lit'
        ) {
          milestoneOrder.push(ev.kind);
        }
      }

      if (state.phase === 'lit_complete') break;
    }

    expect(milestoneOrder).toEqual([
      'snow_cleared',
      'circuit_garland',
      'circuit_marquee',
      'circuit_pavilion',
      'circuit_star',
      'fully_lit',
    ]);
    expect(state.phase).toBe('lit_complete');
    expect(state.lightCharge).toBe(1);
    expect(state.lights).toEqual({ garland: 1, marquee: 1, pavilion: 1, star: 1 });
    expect(state.skyNightProgress).toBe(1);
  });

  it('stays bounded, finite, and stable under extreme inputs and emits sparkles when shaking after lit', () => {
    // Feed NaN, Infinity, huge dt, and violent rapid oscillation
    let state = createInitialState();
    const wildInputs: readonly [number, number][] = [
      [Number.NaN, 0.016],
      [Number.POSITIVE_INFINITY, 99],
      [-999, -5],
      [999, 0.5],
    ];
    for (const [pos, dt] of wildInputs) {
      state = stepSimulation(state, sanitizeSliderInput(pos, dt, true)).state;
      expect(Number.isFinite(state.swayAngle)).toBe(true);
      expect(Math.abs(state.swayAngle)).toBeLessThanOrEqual(DEFAULT_PHYSICS_CONFIG.maxSwayDeg);
      expect(state.snowRemaining).toBeGreaterThanOrEqual(0);
      expect(state.snowRemaining).toBeLessThanOrEqual(1);
      expect(state.lightCharge).toBeGreaterThanOrEqual(0);
      expect(state.lightCharge).toBeLessThanOrEqual(1);
    }

    // Reach full lit state cleanly, then keep shaking to verify sparkle_burst & nebula gathering progression
    const dt = 1 / 60;
    let litState = createInitialState();
    for (let i = 0; i < 900; i++) {
      const t = i * dt;
      litState = stepSimulation(
        litState,
        sanitizeSliderInput(Math.sin(t * Math.PI * 2 * 1.6) * 0.8, dt, true),
      ).state;
      if (litState.phase === 'lit_complete') break;
    }
    expect(litState.phase).toBe('lit_complete');

    const extra = runFrames(litState, 60, (_, t) => Math.sin(t * Math.PI * 2 * 1.8) * 0.7);
    expect(['lit_complete', 'gathering_nebula']).toContain(extra.state.phase);
    expect(extra.events.some((e) => e.kind === 'sparkle_burst')).toBe(true);

    // Releasing slider settles sway back near 0
    const settled = runFrames(extra.state, 180, () => 0, false);
    expect(Math.abs(settled.state.swayAngle)).toBeLessThan(0.2);
  });

  it('builds coherent clamped snapshots via createStateAtProgress across all phases', () => {
    const initial = createStateAtProgress(1, 0, 5);
    expect(initial.phase).toBe('snow_covered');
    expect(initial.snowRemaining).toBe(1);
    expect(initial.lightCharge).toBe(0);
    expect(initial.elapsedTime).toBe(5);

    const midSnow = createStateAtProgress(0.5, 0, 10);
    expect(midSnow.phase).toBe('shaking_snow');
    expect(midSnow.snowRemaining).toBe(0.5);
    expect(midSnow.snowPatches.some((p) => p.cover < 1)).toBe(true);

    const charging = createStateAtProgress(0, 0.5, 12);
    expect(charging.phase).toBe('charging_lights');
    expect(charging.snowRemaining).toBe(0);
    expect(charging.lightCharge).toBe(0.5);
    expect(charging.lights.garland).toBe(1);

    const clamped = createStateAtProgress(-2, 5, 20);
    expect(clamped.phase).toBe('lit_complete');
    expect(clamped.snowRemaining).toBe(0);
    expect(clamped.lightCharge).toBe(1);
    expect(clamped.skyNightProgress).toBe(1);
  });

  it('ignores initial pointer-down position jump without fabricating a shake spike', () => {
    const initial = createInitialState();
    const dt = 1 / 60;
    const engaged = stepSimulation(initial, sanitizeSliderInput(0.95, dt, true));
    expect(engaged.state.wasDragging).toBe(true);
    expect(engaged.state.sliderPos).toBe(0.95);
    expect(engaged.state.sliderVelocity).toBe(0);
    expect(engaged.state.snowRemaining).toBe(1);
    expect(engaged.events).toHaveLength(0);
  });

  it('keeps bearSwayAngle strictly at 0 while the tree sways vigorously', () => {
    const dt = 1 / 60;
    let state = createInitialState();
    let maxAbsTreeSway = 0;
    for (let i = 0; i < 180; i++) {
      const t = i * dt;
      const pos = Math.sin(t * Math.PI * 2 * 1.6) * 0.85;
      const res = stepSimulation(state, sanitizeSliderInput(pos, dt, true));
      state = res.state;
      maxAbsTreeSway = Math.max(maxAbsTreeSway, Math.abs(state.swayAngle));
      expect(state.bearSwayAngle).toBe(0);
    }
    expect(maxAbsTreeSway).toBeGreaterThan(2.5);
  });

  it('gathers the lit tree to center singularity on continued sliding and enters/exits nebula via button or gesture', () => {
    const dt = 1 / 60;
    // 1. Pre-lit states must never enter nebula or gather energy
    const notLit = createStateAtProgress(0, 0.8, 4);
    expect(notLit.nebulaGatherProgress).toBe(0);
    const blockedEnter = applyNebulaAction(notLit, { kind: 'enter_nebula', source: 'gesture' });
    expect(blockedEnter.state.phase).toBe('charging_lights');
    expect(blockedEnter.events).toHaveLength(0);

    // 2. Start from full night lit_complete and keep sliding back-and-forth until singularity_ready
    let state = createStateAtProgress(0, 1, 10);
    let sawGathering = false;
    let singularityEventCount = 0;

    for (let i = 0; i < 600; i++) {
      const t = i * dt;
      const pos = Math.sin(t * Math.PI * 2 * 1.55) * 0.78;
      const res = stepSimulation(state, sanitizeSliderInput(pos, dt, true));
      state = res.state;
      if (state.phase === 'gathering_nebula') {
        sawGathering = true;
        // Premature enter while still gathering must be ignored
        expect(applyNebulaAction(state, { kind: 'enter_nebula', source: 'button' }).state.phase).toBe(
          'gathering_nebula',
        );
      }
      for (const ev of res.events) {
        if (ev.kind === 'singularity_ready') singularityEventCount++;
      }
      if (state.phase === 'singularity_ready') break;
    }

    expect(sawGathering).toBe(true);
    expect(singularityEventCount).toBe(1);
    expect(state.phase).toBe('singularity_ready');
    expect(state.nebulaGatherProgress).toBe(1);

    // 3. Continuing to shake at singularity_ready stays stably pinned without duplicate milestone
    const hold = runFrames(state, 45, (_, t) => Math.sin(t * Math.PI * 2 * 1.6) * 0.75);
    expect(hold.state.phase).toBe('singularity_ready');
    expect(hold.state.nebulaGatherProgress).toBe(1);
    expect(hold.events.filter((e) => e.kind === 'singularity_ready')).toHaveLength(0);

    // 4. Trigger enter via simulated camera gesture (identical path to UI button)
    const entered = applyNebulaAction(hold.state, { kind: 'enter_nebula', source: 'gesture' });
    expect(entered.state.phase).toBe('nebula_blooming');
    expect(entered.state.nebulaBloomProgress).toBe(0);
    expect(entered.events).toEqual([{ kind: 'nebula_entered' }]);

    // 5. Advance frames through bloom duration -> settles into nebula_active
    const bloomed = runFrames(entered.state, 180, () => 0, false);
    expect(bloomed.state.phase).toBe('nebula_active');
    expect(bloomed.state.nebulaBloomProgress).toBe(1);

    // 6. Exit nebula returns cleanly to lit_complete so user can gather again
    const exited = applyNebulaAction(bloomed.state, { kind: 'exit_nebula', source: 'button' });
    expect(exited.state.phase).toBe('lit_complete');
    expect(exited.state.nebulaGatherProgress).toBe(0);
    expect(exited.state.nebulaBloomProgress).toBe(0);
    expect(exited.events).toEqual([{ kind: 'nebula_exited' }]);

    // 7. Snow reset snapshot cleanly clears all nebula progress back to snow_covered
    const reset = createStateAtProgress(1, 0, bloomed.state.elapsedTime);
    expect(reset.phase).toBe('snow_covered');
    expect(reset.nebulaGatherProgress).toBe(0);
    expect(reset.nebulaBloomProgress).toBe(0);
  });
});
