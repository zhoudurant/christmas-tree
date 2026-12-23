import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createGlbEffectUniforms, createHolidayDepthMaterial } from '../src/scene3d/glbShaders';
import { buildProceduralArchBear } from '../src/scene3d/procedural/proceduralArchBear';
import { buildProceduralTreeOrnaments } from '../src/scene3d/procedural/treeOrnaments';

describe('Procedural Christmas tree 3D geometric collision guardrails', () => {
  it('guarantees zero overlap between gold bows, blown-glass baubles, spiral bulbs, and architectural belts', () => {
    const metrics = {
      axisX: -0.88,
      axisZ: -0.45,
      baseY: 1.52,
      topY: 6.56,
      baseRadius: 1.48,
      topRadius: 0.20,
    };
    const uniforms = createGlbEffectUniforms(metrics.axisX, metrics.axisZ, 8.05, metrics.axisX + 1.65);
    const depthMat = createHolidayDepthMaterial(uniforms);
    const ornaments = buildProceduralTreeOrnaments(metrics, uniforms, depthMat, false);

    // Collect instanced meshes by their material / geometry traits
    const instanced: THREE.InstancedMesh[] = [];
    ornaments.group.traverse((obj) => {
      if (obj instanceof THREE.InstancedMesh) {
        instanced.push(obj);
      }
    });

    const garlandMesh = instanced.find((m) => m.material === ornaments.garlandBulbMat);
    const baubleMesh = instanced.find(
      (m) => m.material instanceof THREE.MeshPhysicalMaterial && m.material.clearcoat === 1.0,
    );
    const bowMesh = instanced.find(
      (m) => m.material instanceof THREE.MeshPhysicalMaterial && m.material.sheen > 0.5,
    );

    expect(garlandMesh).toBeDefined();
    expect(baubleMesh).toBeDefined();
    expect(bowMesh).toBeDefined();

    const mat4 = new THREE.Matrix4();
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const scl = new THREE.Vector3();

    // Extract baubles (center + physical radius 0.064 * scale)
    const baubles: Array<{ x: number; y: number; z: number; r: number }> = [];
    for (let i = 0; i < baubleMesh!.count; i++) {
      baubleMesh!.getMatrixAt(i, mat4);
      mat4.decompose(pos, quat, scl);
      baubles.push({ x: pos.x, y: pos.y, z: pos.z, r: 0.064 * scl.x });
    }
    expect(baubles.length).toBeGreaterThan(80);

    // Extract bow multi-sphere collider envelopes
    const bowLocalColliders: ReadonlyArray<readonly [number, number, number, number]> = [
      [0, 0, 0.015, 0.05],
      [-0.085, 0.012, 0.015, 0.065],
      [0.085, 0.012, 0.015, 0.065],
      [-0.052, -0.115, 0.012, 0.052],
      [0.052, -0.115, 0.012, 0.052],
    ];
    const bowSpheres: Array<{ x: number; y: number; z: number; r: number }> = [];
    const tmp = new THREE.Vector3();
    for (let i = 0; i < bowMesh!.count; i++) {
      bowMesh!.getMatrixAt(i, mat4);
      mat4.decompose(pos, quat, scl);
      for (const [lx, ly, lz, lr] of bowLocalColliders) {
        tmp.set(lx, ly, lz).applyMatrix4(mat4);
        bowSpheres.push({ x: tmp.x, y: tmp.y, z: tmp.z, r: lr * scl.x });
      }
    }
    expect(bowMesh!.count).toBeGreaterThan(20);

    // 1. Bauble-vs-Bauble zero intersection check
    for (let i = 0; i < baubles.length; i++) {
      const a = baubles[i]!;
      // No bauble should intersect marquee belts (2.24, 3.40) or diamond belt (4.04)
      expect(a.y + a.r < 2.16 || a.y - a.r > 2.33).toBe(true);
      expect(a.y + a.r < 3.31 || a.y - a.r > 3.49).toBe(true);
      expect(a.y + a.r < 3.58 || a.y - a.r > 4.51).toBe(true);

      for (let j = i + 1; j < baubles.length; j++) {
        const b = baubles[j]!;
        const d = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
        expect(d).toBeGreaterThanOrEqual(a.r + b.r);
      }

      // 2. Bauble-vs-Bow zero intersection check
      for (const bs of bowSpheres) {
        const d = Math.hypot(a.x - bs.x, a.y - bs.y, a.z - bs.z);
        expect(d).toBeGreaterThanOrEqual(a.r + bs.r);
      }
    }

    // 3. Garland micro-bulb vs Bauble & Bow zero intersection check
    for (let i = 0; i < garlandMesh!.count; i++) {
      garlandMesh!.getMatrixAt(i, mat4);
      mat4.decompose(pos, quat, scl);
      const br = 0.026 * scl.x;
      for (const a of baubles) {
        const d = Math.hypot(pos.x - a.x, pos.y - a.y, pos.z - a.z);
        expect(d).toBeGreaterThanOrEqual(br + a.r);
      }
      for (const bs of bowSpheres) {
        const d = Math.hypot(pos.x - bs.x, pos.y - bs.y, pos.z - bs.z);
        expect(d).toBeGreaterThanOrEqual(br + bs.r);
      }
    }

    ornaments.dispose();
    depthMat.dispose();
  });

  it('builds procedural arch bear (F1 & F2) within exact stage height, foot grounding, and arch clearance', () => {
    // Provide minimal canvas 2D mock in pure Node Vitest runtime so texture generators run deterministically
    const origDoc = globalThis.document;
    const fakeCtx = {
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      lineCap: 'round',
      save() {},
      restore() {},
      translate() {},
      rotate() {},
      fillRect() {},
      beginPath() {},
      moveTo() {},
      lineTo() {},
      arc() {},
      stroke() {},
      fill() {},
      createRadialGradient() {
        return { addColorStop() {} };
      },
      createImageData(w: number, h: number) {
        return { data: new Uint8ClampedArray(w * h * 4), width: w, height: h };
      },
      getImageData(_x: number, _y: number, w: number, h: number) {
        return { data: new Uint8ClampedArray(w * h * 4), width: w, height: h };
      },
      putImageData() {},
    };
    if (typeof globalThis.document === 'undefined') {
      (globalThis as unknown as { document: unknown }).document = {
        createElement: () => ({ width: 256, height: 256, getContext: () => fakeCtx }),
      };
    }

    try {
      for (const mode of ['f1', 'f2'] as const) {
        const bear = buildProceduralArchBear(mode, 0.84);
        // 1. Exact target height & grounded standing foot (min.y === 0)
        expect(bear.boundingSize.y).toBeCloseTo(0.84, 2);
        expect(Math.abs(bear.localBounds.min.y)).toBeLessThan(0.015);
        // 2. Width & depth stay comfortably inside the front arch clearance (curtains ±0.66, canes ±0.45 @ z=+0.30)
        expect(bear.boundingSize.x).toBeLessThan(0.92);
        expect(bear.boundingSize.z).toBeLessThan(0.55);
        // 3. Articulated animation tick runs cleanly across day, blink window, and full lit state
        expect(() => {
          bear.update(0.0, 0.0, 0.0);
          bear.update(4.0, 0.5, 0.5);
          bear.update(8.2, 1.0, 1.0);
        }).not.toThrow();
        bear.dispose();
      }
    } finally {
      if (typeof origDoc === 'undefined') {
        delete (globalThis as unknown as { document?: unknown }).document;
      }
    }
  });
});
