import type {
  LightGroups,
  MilestoneEvent,
  NebulaAction,
  PhysicsConfig,
  SanitizedInput,
  SimulationEvent,
  SnowPatchSpec,
  SnowPatchState,
  StepResult,
  TreePhase,
  TreeSimulationState,
} from './types';

export const SNOW_PATCH_SPECS: readonly SnowPatchSpec[] = [
  { id: 'star_cap', x: 375, y: 92, width: 72, startAt: 0.0, endAt: 0.45 },
  { id: 'crown_top', x: 375, y: 185, width: 108, startAt: 0.0, endAt: 0.56 },
  { id: 'crown_upper_left', x: 315, y: 270, width: 96, startAt: 0.04, endAt: 0.65 },
  { id: 'crown_upper_right', x: 435, y: 270, width: 96, startAt: 0.06, endAt: 0.68 },
  { id: 'medallion_ledge', x: 375, y: 348, width: 196, startAt: 0.12, endAt: 0.78 },
  { id: 'belt_top_rim', x: 375, y: 414, width: 242, startAt: 0.18, endAt: 0.85 },
  { id: 'sign_ridge', x: 375, y: 472, width: 230, startAt: 0.22, endAt: 0.9 },
  { id: 'belt_bottom_rim', x: 375, y: 536, width: 292, startAt: 0.28, endAt: 0.94 },
  { id: 'skirt_eaves', x: 375, y: 598, width: 325, startAt: 0.32, endAt: 0.97 },
  { id: 'pavilion_roof', x: 375, y: 652, width: 255, startAt: 0.36, endAt: 1.0 },
  { id: 'side_wings', x: 375, y: 702, width: 390, startAt: 0.38, endAt: 1.0 },
  { id: 'bear_hat_box', x: 688, y: 560, width: 145, startAt: 0.08, endAt: 0.82 },
];

/**
 * Default physics parameters selected via prototype sweep in `scripts/tune-physics.ts`.
 * Tuned so ~6–7 energetic back-and-forth sweeps clear all snow, and ~6–7 more sweeps
 * bring all four light circuits smoothly to full radiance with a natural ~5.5° crown sway.
 */
export const DEFAULT_PHYSICS_CONFIG: PhysicsConfig = {
  minShakeSpeed: 0.55,
  minReversalTravel: 0.14,
  speedWeight: 0.96,
  reversalBonus: 0.28,
  snowClearEnergy: 9.2,
  lightChargeEnergy: 9.4,
  stageTransitionBeat: 0.28,
  litCompleteBeat: 0.45,
  nebulaGatherEnergy: 10.2,
  nebulaGatherDurationSec: 2.35,
  nebulaBloomDurationSec: 2.05,
  springStiffness: 92,
  springDamping: 7.4,
  swayDriveGain: 48,
  swayOffsetTiltDeg: 1.6,
  maxSwayDeg: 6.8,
};

function clamp(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge1 <= edge0) return x >= edge1 ? 1 : 0;
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Boundary sanitizer: validates external pointer/timer inputs before entering pure simulation logic.
 */
export function sanitizeSliderInput(
  rawSliderPos: number,
  rawDtSeconds: number,
  isDragging: boolean,
): SanitizedInput {
  const sliderPos = Number.isFinite(rawSliderPos) ? clamp(rawSliderPos, -1, 1) : 0;
  const dt = Number.isFinite(rawDtSeconds) ? clamp(rawDtSeconds, 0, 0.05) : 0;
  return { sliderPos, dt, isDragging: Boolean(isDragging) };
}

function computeSnowPatches(snowClearedFraction: number): SnowPatchState[] {
  return SNOW_PATCH_SPECS.map((spec) => {
    const localProgress = smoothstep(spec.startAt, spec.endAt, snowClearedFraction);
    const cover = clamp(1 - localProgress, 0, 1);
    const slumpOffset = localProgress * (1 - cover * 0.4) * 9;
    return {
      id: spec.id,
      cover,
      slumpOffset,
    };
  });
}

function computeLightGroups(lightCharge: number): LightGroups {
  return {
    garland: smoothstep(0.02, 0.34, lightCharge),
    marquee: smoothstep(0.22, 0.58, lightCharge),
    pavilion: smoothstep(0.46, 0.8, lightCharge),
    star: smoothstep(0.72, 1.0, lightCharge),
  };
}

function computeSkyNightProgress(snowClearedFraction: number, lightCharge: number): number {
  const clearDusk = smoothstep(0, 1, snowClearedFraction) * 0.22;
  const nightBloom = smoothstep(0, 1, lightCharge) * 0.78;
  return clamp(clearDusk + nightBloom, 0, 1);
}

export function createInitialState(): TreeSimulationState {
  return createStateAtProgress(1, 0, 0);
}

/**
 * Builds a coherent simulation snapshot at arbitrary snowRemaining (0..1) and lightCharge (0..1),
 * used for smooth snowfall re-accumulation transitions without snapping or breaking continuity.
 */
export function createStateAtProgress(
  rawSnowRemaining: number,
  rawLightCharge: number,
  elapsedTime: number,
  config: PhysicsConfig = DEFAULT_PHYSICS_CONFIG,
): TreeSimulationState {
  const snowRemaining = clamp(rawSnowRemaining, 0, 1);
  const snowClearedFraction = 1 - snowRemaining;
  const lightCharge = clamp(rawLightCharge, 0, 1);
  const snowEnergy = snowClearedFraction * config.snowClearEnergy;
  const lightEnergy = lightCharge * config.lightChargeEnergy;
  const lights = computeLightGroups(lightCharge);

  let phase: TreePhase;
  if (lightCharge >= 1) {
    phase = 'lit_complete';
  } else if (snowRemaining <= 0) {
    phase = 'charging_lights';
  } else if (snowEnergy > 0.01) {
    phase = 'shaking_snow';
  } else {
    phase = 'snow_covered';
  }

  return {
    phase,
    wasDragging: false,
    sliderPos: 0,
    sliderVelocity: 0,
    lastMotionDir: 0,
    travelSinceReversal: 0,
    swayAngle: 0,
    swayVelocity: 0,
    bearSwayAngle: 0,
    snowEnergy,
    snowRemaining,
    transitionCooldown: 0,
    lightEnergy,
    lightCharge,
    lights,
    skyNightProgress: computeSkyNightProgress(snowClearedFraction, lightCharge),
    nebulaGatherEnergy: 0,
    nebulaGatherProgress: 0,
    nebulaBloomProgress: 0,
    nebulaAutoTransition: false,
    snowPatches: computeSnowPatches(snowClearedFraction),
    shakeActivity: 0,
    elapsedTime,
    triggeredMilestones: [],
  };
}

/**
 * Unified command bus for entering or exiting the 26,000-particle nebula tree.
 * Both the UI button and future camera hand-gesture adapters call this exact pure transition.
 */
export function applyNebulaAction(
  prev: TreeSimulationState,
  action: NebulaAction,
  config: PhysicsConfig = DEFAULT_PHYSICS_CONFIG,
): StepResult {
  if (action.kind === 'enter_nebula') {
    if (prev.phase === 'lit_complete') {
      // Begin one-shot cinematic sequence: real scene dissolves in-place into particles ->
      // vortex gathers to center singularity -> automatically blooms into 26,000-particle tree.
      const nextState: TreeSimulationState = {
        ...prev,
        phase: 'gathering_nebula',
        nebulaGatherEnergy: 0.08,
        nebulaGatherProgress: clamp(0.08 / config.nebulaGatherEnergy, 0, 1),
        nebulaBloomProgress: 0,
        nebulaAutoTransition: true,
        swayAngle: 0,
        swayVelocity: 0,
        shakeActivity: 0,
      };
      return { state: nextState, events: [] };
    }
    if (prev.phase !== 'singularity_ready') {
      return { state: prev, events: [] };
    }
    const triggered = new Set<MilestoneEvent['kind']>(prev.triggeredMilestones);
    triggered.add('nebula_entered');
    const nextState: TreeSimulationState = {
      ...prev,
      phase: 'nebula_blooming',
      nebulaGatherEnergy: config.nebulaGatherEnergy,
      nebulaGatherProgress: 1,
      nebulaBloomProgress: 0,
      nebulaAutoTransition: false,
      swayAngle: 0,
      swayVelocity: 0,
      shakeActivity: 0,
      triggeredMilestones: Array.from(triggered),
    };
    return { state: nextState, events: [{ kind: 'nebula_entered' }] };
  }

  // exit_nebula: return gracefully to the fully lit night realistic tree
  if (
    prev.phase !== 'nebula_blooming' &&
    prev.phase !== 'nebula_active' &&
    prev.phase !== 'gathering_nebula' &&
    prev.phase !== 'singularity_ready'
  ) {
    return { state: prev, events: [] };
  }
  const triggered = prev.triggeredMilestones.filter(
    (m) => m !== 'singularity_ready' && m !== 'nebula_entered' && m !== 'nebula_exited',
  );
  const nextState: TreeSimulationState = {
    ...prev,
    phase: 'lit_complete',
    nebulaGatherEnergy: 0,
    nebulaGatherProgress: 0,
    nebulaBloomProgress: 0,
    nebulaAutoTransition: false,
    transitionCooldown: config.litCompleteBeat,
    swayAngle: 0,
    swayVelocity: 0,
    shakeActivity: 0,
    triggeredMilestones: triggered,
  };
  return { state: nextState, events: [{ kind: 'nebula_exited' }] };
}

export function stepSimulation(
  prev: TreeSimulationState,
  input: SanitizedInput,
  config: PhysicsConfig = DEFAULT_PHYSICS_CONFIG,
): StepResult {
  const dt = input.dt;
  if (dt <= 0) {
    return { state: prev, events: [] };
  }

  const events: SimulationEvent[] = [];
  // Clicking down at a distant point on the track engages the handle without fabricating a teleport spike.
  const isFreshEngage = input.isDragging && !prev.wasDragging;
  const deltaPos = isFreshEngage ? 0 : input.sliderPos - prev.sliderPos;
  const rawVelocity = deltaPos / dt;
  const sliderVelocity = clamp(rawVelocity, -14, 14);
  const absSpeed = Math.abs(sliderVelocity);

  let lastMotionDir = isFreshEngage ? 0 : prev.lastMotionDir;
  let travelSinceReversal = isFreshEngage ? 0 : prev.travelSinceReversal;
  let didReverse = false;

  if (Math.abs(deltaPos) > 1e-4) {
    const currentDir: -1 | 1 = deltaPos > 0 ? 1 : -1;
    if (lastMotionDir !== 0 && currentDir !== lastMotionDir) {
      if (travelSinceReversal >= config.minReversalTravel && absSpeed >= config.minShakeSpeed) {
        didReverse = true;
      }
      travelSinceReversal = Math.abs(deltaPos);
    } else {
      travelSinceReversal = Math.min(2, travelSinceReversal + Math.abs(deltaPos));
    }
    lastMotionDir = currentDir;
  } else if (!input.isDragging) {
    travelSinceReversal = Math.max(0, travelSinceReversal - dt * 0.4);
  }

  // Sub-stepped damped harmonic oscillator for crisp, frame-rate-independent elastic sway
  let swayAngle = prev.swayAngle;
  let swayVelocity = prev.swayVelocity;
  const subSteps = Math.max(1, Math.ceil(dt / (1 / 120)));
  const subDt = dt / subSteps;
  const targetTilt = input.sliderPos * config.swayOffsetTiltDeg;
  const velocityDrive = clamp(sliderVelocity, -8, 8) * config.swayDriveGain;

  for (let i = 0; i < subSteps; i++) {
    const accel =
      -config.springStiffness * (swayAngle - targetTilt) -
      config.springDamping * swayVelocity +
      velocityDrive;
    swayVelocity += accel * subDt;
    swayAngle += swayVelocity * subDt;
    if (swayAngle > config.maxSwayDeg) {
      swayAngle = config.maxSwayDeg;
      swayVelocity = Math.min(0, swayVelocity * -0.25);
    } else if (swayAngle < -config.maxSwayDeg) {
      swayAngle = -config.maxSwayDeg;
      swayVelocity = Math.max(0, swayVelocity * -0.25);
    }
  }

  // Both bears stay completely stationary while the tree sways
  const bearSwayAngle = 0;

  // Compute meaningful shake work: slow creeping or standing still produces zero work
  const excessSpeed = Math.max(0, absSpeed - config.minShakeSpeed);
  let shakeWork = excessSpeed * dt * config.speedWeight;
  if (didReverse) {
    shakeWork += config.reversalBonus;
  }
  // Cap single-step impulse so synthetic spikes cannot teleport an entire stage in one frame
  shakeWork = Math.min(shakeWork, 0.72);

  const instantActivity = clamp(excessSpeed / 4.2 + (didReverse ? 0.55 : 0), 0, 1);
  const activityDecay = instantActivity > prev.shakeActivity ? 14 : 4.2;
  const shakeActivity = clamp(
    prev.shakeActivity + (instantActivity - prev.shakeActivity) * Math.min(1, dt * activityDecay),
    0,
    1,
  );

  let snowEnergy = prev.snowEnergy;
  let transitionCooldown = Math.max(0, prev.transitionCooldown - dt);
  let lightEnergy = prev.lightEnergy;
  let nebulaGatherEnergy = prev.nebulaGatherEnergy;
  let nebulaBloomProgress = prev.nebulaBloomProgress;
  let nebulaAutoTransition = prev.nebulaAutoTransition;
  let autoEnteredNebulaNow = false;
  const triggered = new Set<MilestoneEvent['kind']>(prev.triggeredMilestones);
  const isInNebulaMode = prev.phase === 'nebula_blooming' || prev.phase === 'nebula_active';

  if (isInNebulaMode) {
    if (prev.phase === 'nebula_blooming') {
      const bloomDur = Math.max(0.1, config.nebulaBloomDurationSec);
      nebulaBloomProgress = clamp(nebulaBloomProgress + dt / bloomDur, 0, 1);
    } else {
      nebulaBloomProgress = 1;
    }
  } else if (prev.snowRemaining > 0) {
    if (shakeWork > 0) {
      snowEnergy = Math.min(config.snowClearEnergy, snowEnergy + shakeWork);
      if (snowEnergy >= config.snowClearEnergy && !triggered.has('snow_cleared')) {
        triggered.add('snow_cleared');
        transitionCooldown = config.stageTransitionBeat;
        events.push({ kind: 'snow_cleared' });
      }
    }
  } else if (prev.lightCharge < 1) {
    if (transitionCooldown <= 0 && shakeWork > 0) {
      lightEnergy = Math.min(config.lightChargeEnergy, lightEnergy + shakeWork);
      if (lightEnergy >= config.lightChargeEnergy && !triggered.has('fully_lit')) {
        transitionCooldown = config.litCompleteBeat;
      }
    }
  } else if (prev.phase === 'gathering_nebula' && nebulaAutoTransition) {
    // Automatic two-stage cinematic gather -> seamless supernova bloom into nebula tree
    const gatherDur = Math.max(0.25, config.nebulaGatherDurationSec);
    nebulaGatherEnergy = Math.min(
      config.nebulaGatherEnergy,
      nebulaGatherEnergy + (config.nebulaGatherEnergy / gatherDur) * dt,
    );
    if (nebulaGatherEnergy >= config.nebulaGatherEnergy) {
      if (!triggered.has('singularity_ready')) {
        triggered.add('singularity_ready');
        events.push({ kind: 'singularity_ready' });
      }
      if (!triggered.has('nebula_entered')) {
        triggered.add('nebula_entered');
        events.push({ kind: 'nebula_entered' });
      }
      nebulaAutoTransition = false;
      nebulaBloomProgress = 0;
      autoEnteredNebulaNow = true;
    }
  } else {
    // Fully illuminated night tree stays peaceful (slider hidden; nebula entered via prompt modal)
    if (shakeWork > 0.06) {
      events.push({
        kind: 'sparkle_burst',
        intensity: clamp(shakeWork / 0.45, 0.2, 1),
        lateralVelocity: clamp(swayVelocity * 4.5, -180, 180),
      });
    }
  }

  const snowClearedFraction = clamp(snowEnergy / config.snowClearEnergy, 0, 1);
  const snowRemaining = clamp(1 - snowClearedFraction, 0, 1);
  const lightCharge = clamp(lightEnergy / config.lightChargeEnergy, 0, 1);
  const nebulaGatherProgress = clamp(nebulaGatherEnergy / config.nebulaGatherEnergy, 0, 1);
  const snowPatches = computeSnowPatches(snowClearedFraction);
  const lights = computeLightGroups(lightCharge);

  // Emit localized snow burst events from every patch that actually lost snow this step
  if (prev.snowRemaining > 0 && snowClearedFraction > 1 - prev.snowRemaining) {
    const lateralVelocity = clamp(swayVelocity * 4.2 + sliderVelocity * 28, -220, 220);
    for (let i = 0; i < SNOW_PATCH_SPECS.length; i++) {
      const spec = SNOW_PATCH_SPECS[i];
      const oldPatch = prev.snowPatches[i];
      const newPatch = snowPatches[i];
      if (!spec || !oldPatch || !newPatch) continue;
      const deltaCover = oldPatch.cover - newPatch.cover;
      if (deltaCover > 0.002) {
        events.push({
          kind: 'snow_burst',
          patchId: spec.id,
          x: spec.x,
          y: spec.y,
          spreadWidth: spec.width,
          intensity: clamp(deltaCover * 18 + (didReverse ? 0.22 : 0), 0.14, 1),
          lateralVelocity,
        });
      }
    }
  }

  // Emit musical milestone events as each lighting circuit comes online
  const checkCircuit = (
    key: MilestoneEvent['kind'],
    level: number,
    threshold: number,
  ): void => {
    if (level >= threshold && !triggered.has(key)) {
      triggered.add(key);
      events.push({ kind: key });
    }
  };

  checkCircuit('circuit_garland', lights.garland, 0.25);
  checkCircuit('circuit_marquee', lights.marquee, 0.25);
  checkCircuit('circuit_pavilion', lights.pavilion, 0.25);
  checkCircuit('circuit_star', lights.star, 0.35);
  checkCircuit('fully_lit', lightCharge, 1.0);

  let phase: TreePhase;
  if (autoEnteredNebulaNow) {
    phase = 'nebula_blooming';
  } else if (isInNebulaMode) {
    phase = nebulaBloomProgress >= 1 ? 'nebula_active' : 'nebula_blooming';
  } else if (lightCharge >= 1) {
    if (nebulaGatherProgress >= 1) {
      phase = 'singularity_ready';
    } else if (nebulaGatherProgress > 0.005) {
      phase = 'gathering_nebula';
    } else {
      phase = 'lit_complete';
    }
  } else if (snowRemaining <= 0) {
    phase = 'charging_lights';
  } else if (snowEnergy > 0.01) {
    phase = 'shaking_snow';
  } else {
    phase = 'snow_covered';
  }

  const freezeMotion = isInNebulaMode || autoEnteredNebulaNow || phase === 'gathering_nebula';

  const nextState: TreeSimulationState = {
    phase,
    wasDragging: input.isDragging,
    sliderPos: input.sliderPos,
    sliderVelocity,
    lastMotionDir,
    travelSinceReversal,
    swayAngle: freezeMotion ? 0 : swayAngle,
    swayVelocity: freezeMotion ? 0 : swayVelocity,
    bearSwayAngle,
    snowEnergy,
    snowRemaining,
    transitionCooldown,
    lightEnergy,
    lightCharge,
    lights,
    skyNightProgress: computeSkyNightProgress(snowClearedFraction, lightCharge),
    nebulaGatherEnergy,
    nebulaGatherProgress,
    nebulaBloomProgress,
    nebulaAutoTransition,
    snowPatches,
    shakeActivity: freezeMotion ? 0 : shakeActivity,
    elapsedTime: prev.elapsedTime + dt,
    triggeredMilestones: Array.from(triggered),
  };

  return { state: nextState, events };
}
