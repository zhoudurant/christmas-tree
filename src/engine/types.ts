export type TreePhase =
  | 'snow_covered'
  | 'shaking_snow'
  | 'charging_lights'
  | 'lit_complete'
  | 'gathering_nebula'
  | 'singularity_ready'
  | 'nebula_blooming'
  | 'nebula_active';

export type NebulaActionSource = 'button' | 'gesture';

export type NebulaAction =
  | { readonly kind: 'enter_nebula'; readonly source: NebulaActionSource }
  | { readonly kind: 'exit_nebula'; readonly source: NebulaActionSource };

export type SnowPatchId =
  | 'star_cap'
  | 'crown_top'
  | 'crown_upper_left'
  | 'crown_upper_right'
  | 'medallion_ledge'
  | 'belt_top_rim'
  | 'sign_ridge'
  | 'belt_bottom_rim'
  | 'skirt_eaves'
  | 'pavilion_roof'
  | 'side_wings'
  | 'bear_hat_box';

export interface SnowPatchSpec {
  readonly id: SnowPatchId;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  /** Fraction of total snow-clear progress at which this patch begins shedding (0..0.45). */
  readonly startAt: number;
  /** Fraction of total snow-clear progress by which this patch is completely gone (0.45..1.0). */
  readonly endAt: number;
}

export interface SnowPatchState {
  readonly id: SnowPatchId;
  readonly cover: number; // 1 = full thick snow, 0 = completely cleared
  readonly slumpOffset: number; // downward visual slip in SVG units as it sheds
}

export interface LightGroups {
  readonly garland: number; // 0..1 micro fairy strands across foliage
  readonly marquee: number; // 0..1 double bulb rings + Happy Christmas sign
  readonly pavilion: number; // 0..1 GIFT FOR YOU, arch bear spotlight, candy canes, right giant bear
  readonly star: number; // 0..1 8-pointed crowning star & radiant rays
}

export interface SnowBurstEvent {
  readonly kind: 'snow_burst';
  readonly patchId: SnowPatchId;
  readonly x: number;
  readonly y: number;
  readonly spreadWidth: number;
  readonly intensity: number; // 0..1
  readonly lateralVelocity: number; // px/s impulse inherited from sway
}

export interface MilestoneEvent {
  readonly kind:
    | 'snow_cleared'
    | 'circuit_garland'
    | 'circuit_marquee'
    | 'circuit_pavilion'
    | 'circuit_star'
    | 'fully_lit'
    | 'singularity_ready'
    | 'nebula_entered'
    | 'nebula_exited';
}

export interface SparkleBurstEvent {
  readonly kind: 'sparkle_burst';
  readonly intensity: number;
  readonly lateralVelocity: number;
}

export type SimulationEvent = SnowBurstEvent | MilestoneEvent | SparkleBurstEvent;

export interface PhysicsConfig {
  /** Minimum normalized slider speed (units/sec) required to count as active shaking. */
  readonly minShakeSpeed: number;
  /** Minimum normalized travel in one direction before a direction flip grants a reversal bonus. */
  readonly minReversalTravel: number;
  /** Progress weight per unit of excess speed * dt. */
  readonly speedWeight: number;
  /** Extra progress awarded on each crisp direction reversal. */
  readonly reversalBonus: number;
  /** Total shake energy units required to shake off all snow. */
  readonly snowClearEnergy: number;
  /** Total shake energy units required after snow clears to fully light the tree. */
  readonly lightChargeEnergy: number;
  /** Brief beat (seconds) after snow hits 0 before light charge begins accumulating. */
  readonly stageTransitionBeat: number;
  /** Brief beat (seconds) after full illumination before extra shaking begins gathering into the nebula core. */
  readonly litCompleteBeat: number;
  /** Total shake energy units required after full illumination to collapse the scene into the central singularity. */
  readonly nebulaGatherEnergy: number;
  /** Duration (seconds) of the automatic in-place particle dissolve + vortex gather into singularity. */
  readonly nebulaGatherDurationSec: number;
  /** Duration (seconds) of the supernova bloom from singularity core into the 26,000-particle Christmas tree. */
  readonly nebulaBloomDurationSec: number;
  /** Spring stiffness (rad/s^2 equivalent) for tree elastic sway. */
  readonly springStiffness: number;
  /** Viscous damping coefficient for tree sway. */
  readonly springDamping: number;
  /** Velocity-to-torque gain when slider is moved. */
  readonly swayDriveGain: number;
  /** Gentle steady tilt (deg) at full slider deflection. */
  readonly swayOffsetTiltDeg: number;
  /** Hard clamp on crown sway angle (deg). */
  readonly maxSwayDeg: number;
}

export interface SanitizedInput {
  readonly sliderPos: number; // -1..1
  readonly dt: number; // 0..0.05 seconds
  readonly isDragging: boolean;
}

export interface TreeSimulationState {
  readonly phase: TreePhase;
  readonly wasDragging: boolean;
  readonly sliderPos: number;
  readonly sliderVelocity: number;
  readonly lastMotionDir: -1 | 0 | 1;
  readonly travelSinceReversal: number;
  readonly swayAngle: number; // degrees
  readonly swayVelocity: number; // deg/s
  readonly bearSwayAngle: number; // degrees, sympathetic gentle bob on right bear
  readonly snowEnergy: number; // 0..snowClearEnergy
  readonly snowRemaining: number; // 1..0
  readonly transitionCooldown: number; // seconds remaining before light charging unlocks
  readonly lightEnergy: number; // 0..lightChargeEnergy
  readonly lightCharge: number; // 0..1
  readonly lights: LightGroups;
  readonly skyNightProgress: number; // 0 (winter grey) .. 1 (deep starry warm night)
  readonly nebulaGatherEnergy: number; // 0..nebulaGatherEnergy
  readonly nebulaGatherProgress: number; // 0 (full realistic scene) .. 1 (collapsed into center singularity)
  readonly nebulaBloomProgress: number; // 0 (pre-bloom) .. 1 (fully settled 26,000-particle tree)
  readonly nebulaAutoTransition: boolean; // true while auto-dissolving/gathering straight into nebula bloom
  readonly snowPatches: readonly SnowPatchState[];
  readonly shakeActivity: number; // smoothed 0..1 for subtle glow/audio modulation
  readonly elapsedTime: number; // seconds, for breathing glow & star twinkle
  readonly triggeredMilestones: readonly MilestoneEvent['kind'][];
}

export interface StepResult {
  readonly state: TreeSimulationState;
  readonly events: readonly SimulationEvent[];
}
