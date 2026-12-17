import {
  createInitialState,
  DEFAULT_PHYSICS_CONFIG,
  sanitizeSliderInput,
  stepSimulation,
} from '../src/engine/physics';
import type { PhysicsConfig } from '../src/engine/types';

interface CandidateProfile {
  readonly name: string;
  readonly description: string;
  readonly config: PhysicsConfig;
}

const candidates: readonly CandidateProfile[] = [
  {
    name: 'A_sensitive_soft',
    description: '超灵敏轻摇（偏松软弹簧，3–4 次来回即清雪）',
    config: {
      ...DEFAULT_PHYSICS_CONFIG,
      minShakeSpeed: 0.3,
      snowClearEnergy: 5.0,
      lightChargeEnergy: 5.0,
      springStiffness: 75,
      springDamping: 6.5,
      swayDriveGain: 22,
      maxSwayDeg: 9.5,
    },
  },
  {
    name: 'B_balanced_musicbox',
    description: '均衡八音盒手感（推荐：6–7 次清晰来回清雪，6–7 次渐进亮灯，弹性利落不晕）',
    config: DEFAULT_PHYSICS_CONFIG,
  },
  {
    name: 'C_heavy_workout',
    description: '偏重阻力手感（需大幅猛搓 11–12 次，手腕偏累）',
    config: {
      ...DEFAULT_PHYSICS_CONFIG,
      minShakeSpeed: 0.95,
      snowClearEnergy: 15.5,
      lightChargeEnergy: 15.5,
      springStiffness: 170,
      springDamping: 18,
      swayDriveGain: 10,
      maxSwayDeg: 4.5,
    },
  },
];

function evaluateCandidate(profile: CandidateProfile): void {
  const dt = 1 / 60;

  // Scenario 1: Slow creep across entire track in 5 seconds (should NOT clear snow)
  let slowState = createInitialState();
  for (let i = 0; i < 300; i++) {
    const pos = -0.8 + (1.6 * i) / 299;
    slowState = stepSimulation(slowState, sanitizeSliderInput(pos, dt, true), profile.config).state;
  }

  // Scenario 2: Natural rhythmic human shaking (1.4 Hz, amplitude 0.72)
  let state = createInitialState();
  let clearSec = -1;
  let fullLitSec = -1;
  let peakSway = 0;
  let totalBursts = 0;

  for (let step = 0; step < 60 * 18; step++) {
    const t = step * dt;
    const pos = Math.sin(t * Math.PI * 2 * 1.4) * 0.72;
    const res = stepSimulation(state, sanitizeSliderInput(pos, dt, true), profile.config);
    state = res.state;
    peakSway = Math.max(peakSway, Math.abs(state.swayAngle));
    totalBursts += res.events.filter((e) => e.kind === 'snow_burst').length;
    if (clearSec < 0 && state.snowRemaining === 0) clearSec = t;
    if (fullLitSec < 0 && state.phase === 'lit_complete') {
      fullLitSec = t;
      break;
    }
  }

  // Scenario 3: Settling time after releasing from peak sway
  let settleSec = 0;
  for (let step = 0; step < 180; step++) {
    state = stepSimulation(state, sanitizeSliderInput(0, dt, false), profile.config).state;
    if (Math.abs(state.swayAngle) > 0.25) {
      settleSec = (step + 1) * dt;
    }
  }

  const clearHalfSwings = clearSec > 0 ? (clearSec * 2.8).toFixed(1) : 'N/A';
  const lightHalfSwings =
    clearSec > 0 && fullLitSec > 0 ? ((fullLitSec - clearSec) * 2.8).toFixed(1) : 'N/A';

  console.log(`\n[${profile.name}] ${profile.description}`);
  console.log(`  慢拖5秒残留雪量: ${(slowState.snowRemaining * 100).toFixed(1)}% (理想为 100%)`);
  console.log(`  清雪耗时 / 单程摆次: ${clearSec.toFixed(2)}s / ~${clearHalfSwings} 次`);
  console.log(`  亮灯耗时 / 单程摆次: ${(fullLitSec - clearSec).toFixed(2)}s / ~${lightHalfSwings} 次`);
  console.log(`  树冠最大摆角: ${peakSway.toFixed(2)}° | 松手回稳: ${settleSec.toFixed(2)}s | 落雪触发批数: ${totalBursts}`);
}

console.log('=== 圣诞树交互物理参数原型对比实验 ===');
for (const candidate of candidates) {
  evaluateCandidate(candidate);
}
