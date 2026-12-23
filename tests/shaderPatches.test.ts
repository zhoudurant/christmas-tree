import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  createGlbEffectUniforms,
  createHolidayDepthMaterial,
  patchGlbMaterialWithHolidayEffects,
} from '../src/scene3d/glbShaders';

function compileMaterialShaders(
  mat: THREE.Material,
  baseVertex: string,
  baseFragment: string,
): { vertexShader: string; fragmentShader: string } {
  const fakeShader = {
    uniforms: {} as Record<string, THREE.IUniform>,
    vertexShader: baseVertex,
    fragmentShader: baseFragment,
  };
  mat.onBeforeCompile(
    fakeShader as unknown as THREE.WebGLProgramParametersWithUniforms,
    {} as THREE.WebGLRenderer,
  );
  return {
    vertexShader: fakeShader.vertexShader,
    fragmentShader: fakeShader.fragmentShader,
  };
}

describe('GLB holiday shader patches (Three.js r187 compatibility & seam safety)', () => {
  const uniforms = createGlbEffectUniforms(-0.88, 0.3, 8.05, 0.77);

  it('patches Three.js r187 physical shaders cleanly without tearing UV seams along normals', () => {
    const mat = new THREE.MeshPhysicalMaterial({ clearcoat: 1 });
    patchGlbMaterialWithHolidayEffects(mat, uniforms, {
      enableSnow: true,
      enableTextureLights: true,
      snowStrength: 1.0,
      cacheKey: 'test-tree-body',
      materialRole: 'tree-body',
    });

    const out = compileMaterialShaders(
      mat,
      THREE.ShaderLib.physical.vertexShader,
      THREE.ShaderLib.physical.fragmentShader,
    );

    // Vertex: uses inverse-squared-scale normal transform & zero per-normal vertex displacement (prevents UV seam cracks)
    expect(out.vertexShader).toContain('worldScaleSq');
    expect(out.vertexShader).toContain('instScaleSq');
    expect(out.vertexShader).not.toContain('swayedWorld += vCustomWorldNormal *');
    expect(out.vertexShader).not.toContain('snowHeightGate');

    // Fragment: snow, PBR zone overrides, clearcoat, and texture lights all injected
    expect(out.fragmentShader).toContain('holidaySnowMask');
    expect(out.fragmentShader).toContain('zoneGold');
    expect(out.fragmentShader).toContain('material.clearcoat *=');
    expect(out.fragmentShader).toContain('garlandGlow');
  });

  it('declares baseAlbedoPreSnow and holidaySnowMask even when enableSnow=false & enableTextureLights=true', () => {
    const mat = new THREE.MeshStandardMaterial();
    patchGlbMaterialWithHolidayEffects(mat, uniforms, {
      enableSnow: false,
      enableTextureLights: true,
      snowStrength: 0,
      cacheKey: 'test-lights-only',
      materialRole: 'ornament',
    });

    const out = compileMaterialShaders(
      mat,
      THREE.ShaderLib.standard.vertexShader,
      THREE.ShaderLib.standard.fragmentShader,
    );

    expect(out.fragmentShader).toContain('vec3 baseAlbedoPreSnow = diffuseColor.rgb;');
    expect(out.fragmentShader).toContain('float holidaySnowMask = 0.0;');
    expect(out.fragmentShader).toContain('totalEmissiveRadiance +=');
  });

  it('patches MeshDepthMaterial sway cleanly against Three.js r187 depth shader chunks', () => {
    const depthMat = createHolidayDepthMaterial(uniforms);
    const out = compileMaterialShaders(
      depthMat,
      THREE.ShaderLib.depth.vertexShader,
      THREE.ShaderLib.depth.fragmentShader,
    );
    expect(out.vertexShader).toContain('applyHolidaySway(rawWorldPos.xyz)');
  });

  it('inverse-squared-scale normal formula preserves upward normals on flattened 6.5x snow mounds', () => {
    // Reproduces the exact GLSL math used in materials.ts and glbShaders.ts for scale (0.92, 0.14, 0.72)
    const sx = 0.92;
    const sy = 0.14;
    const sz = 0.72;
    const objN = new THREE.Vector3(0.4, 0.82, 0.4).normalize();

    const naive = new THREE.Vector3(objN.x * sx, objN.y * sy, objN.z * sz).normalize();
    const corrected = new THREE.Vector3(
      (objN.x / (sx * sx)) * sx,
      (objN.y / (sy * sy)) * sy,
      (objN.z / (sz * sz)) * sz,
    ).normalize();

    // Naive mat3(modelMatrix) * n collapses Y to ~0.22 (wrong steep vertical wall); corrected stays >0.98
    expect(naive.y).toBeLessThan(0.3);
    expect(corrected.y).toBeGreaterThan(0.98);
  });
});
