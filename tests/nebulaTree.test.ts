import { describe, expect, it } from 'vitest';
import {
  buildNebulaParticleAttributes,
  NEBULA_PARTICLE_COUNT,
} from '../src/scene3d/nebulaTree3d';

describe('26,000-particle Christmas nebula tree geometry guardrails', () => {
  it('generates exactly 26,000 finite particles with all 6 semantic layers in target ratios', () => {
    const data = buildNebulaParticleAttributes();
    expect(data.count).toBe(26000);
    expect(NEBULA_PARTICLE_COUNT).toBe(26000);
    expect(data.aCore.length).toBe(26000 * 3);
    expect(data.aTree.length).toBe(26000 * 3);
    expect(data.aMerry.length).toBe(26000 * 3);
    expect(data.aHeart.length).toBe(26000 * 3);
    expect(data.aFlake.length).toBe(26000 * 3);
    expect(data.aWreath.length).toBe(26000 * 3);
    expect(data.aColor.length).toBe(26000 * 3);
    expect(data.aSize.length).toBe(26000);
    expect(data.aSeed.length).toBe(26000);
    expect(data.aKind.length).toBe(26000);

    // Every generated coordinate & color component across all 6 shapes must be finite
    for (let i = 0; i < data.aTree.length; i++) {
      expect(Number.isFinite(data.aCore[i])).toBe(true);
      expect(Number.isFinite(data.aTree[i])).toBe(true);
      expect(Number.isFinite(data.aMerry[i])).toBe(true);
      expect(Number.isFinite(data.aHeart[i])).toBe(true);
      expect(Number.isFinite(data.aFlake[i])).toBe(true);
      expect(Number.isFinite(data.aWreath[i])).toBe(true);
      expect(Number.isFinite(data.aColor[i])).toBe(true);
    }

    // Verify all 6 categories match classic Christmas stardust tree distribution
    const canopy = data.kindCounts[0] ?? 0;
    const spirals = data.kindCounts[1] ?? 0;
    const ornaments = data.kindCounts[2] ?? 0;
    const star = data.kindCounts[3] ?? 0;
    const trunk = data.kindCounts[4] ?? 0;
    const rims = data.kindCounts[5] ?? 0;
    expect(canopy + spirals + ornaments + star + trunk + rims).toBe(26000);
    expect(canopy / 26000).toBeGreaterThan(0.71);
    expect(canopy / 26000).toBeLessThan(0.77);
    expect(spirals / 26000).toBeGreaterThan(0.11);
    expect(spirals / 26000).toBeLessThan(0.14);
    expect(ornaments / 26000).toBeGreaterThan(0.065);
    expect(ornaments / 26000).toBeLessThan(0.095);
    expect(star).toBeGreaterThan(500);
    expect(trunk).toBeGreaterThan(180);
    expect(rims).toBeGreaterThan(450);

    // Verify framing bounds align cleanly with our 3D camera stage (y in [-0.4, 8.2])
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < data.count; i++) {
      const y = data.aTree[i * 3 + 1]!;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    expect(minY).toBeGreaterThan(-0.5);
    expect(minY).toBeLessThan(0.2);
    expect(maxY).toBeGreaterThan(7.4);
    expect(maxY).toBeLessThan(8.2);
  });
});
