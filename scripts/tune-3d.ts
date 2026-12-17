import { BALANCED_3D_QUALITY, type Scene3DQualityConfig } from '../src/scene3d/treeParts';

interface QualityCandidate {
  readonly name: string;
  readonly summary: string;
  readonly config: Scene3DQualityConfig;
}

const candidates: readonly QualityCandidate[] = [
  {
    name: 'A_mobile_lite',
    summary: '轻量省电档（松针稀疏度 0.55，阴影 512，近看轮廓略显空洞）',
    config: {
      foliageDensityScale: 0.55,
      shadowMapSize: 512,
      bloomStrengthMax: 0.48,
      bloomThreshold: 1.05,
      bloomRadius: 0.45,
    },
  },
  {
    name: 'B_balanced_pbr',
    summary: '均衡高质感档（推荐：~1,200 簇松针分 2 次实例化绘制，1024 软阴影，HDR 阈值 1.18 护白雪与字缘清晰）',
    config: BALANCED_3D_QUALITY,
  },
  {
    name: 'C_ultra_heavy',
    summary: '重度高密档（松针 1.9x + 2048 阴影，移动 GPU 显存和片元压力翻倍且过亮阈值易糊白雪）',
    config: {
      foliageDensityScale: 1.9,
      shadowMapSize: 2048,
      bloomStrengthMax: 0.95,
      bloomThreshold: 0.72,
      bloomRadius: 0.75,
    },
  },
];

function estimateFoliageInstances(densityScale: number): number {
  let total = 0;
  const totalTiers = 26;
  for (let tier = 0; tier < totalTiers; tier++) {
    const frac = tier / (totalTiers - 1);
    for (const layer of [0, 1] as const) {
      total += Math.max(
        7,
        Math.round((layer === 0 ? 18 : 30) * (0.28 + 0.95 * (1 - frac * 0.78)) * densityScale),
      );
    }
  }
  return total;
}

console.log('=== 3D 圣诞树渲染配置原型对比实验 ===');
for (const c of candidates) {
  const fronds = estimateFoliageInstances(c.config.foliageDensityScale);
  const frondTris = fronds * 15; // 3 sprigs * 5 tris each
  const shadowMb = ((c.config.shadowMapSize * c.config.shadowMapSize * 4) / (1024 * 1024)).toFixed(2);
  const snowBloomRisk = c.config.bloomThreshold < 1.0 ? '高（白雪会泛灰糊雾）' : '低（仅 HDR 灯光触发辉光）';

  console.log(`\n[${c.name}] ${c.summary}`);
  console.log(`  松针枝簇实例数: ${fronds} 簇 (InstancedMesh 2 Draw Calls)`);
  console.log(`  松针三角面数: ${frondTris.toLocaleString()} tris`);
  console.log(`  阴影贴图: ${c.config.shadowMapSize}x${c.config.shadowMapSize} (~${shadowMb} MB)`);
  console.log(`  Bloom 阈值 / 峰值强度: ${c.config.bloomThreshold} / ${c.config.bloomStrengthMax} -> 白雪过曝风险: ${snowBloomRisk}`);
}
