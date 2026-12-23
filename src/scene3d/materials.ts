import * as THREE from 'three';
import { createPlazaSnowTexture } from './textures';

export interface HolidayMaterialPalette {
  readonly brushedGold: THREE.MeshStandardMaterial;
  readonly plazaSnow: THREE.MeshPhysicalMaterial;
  readonly mahoganyWood: THREE.MeshPhysicalMaterial;
  dispose(): void;
}

/**
 * Adds infinite-resolution world-space snow micro-grain and subtle view-dependent diamond-dust
 * ice glints (strictly FP16-safe so mobile Safari never produces bloom artifacts).
 */
function patchSnowfieldMaterial(mat: THREE.MeshPhysicalMaterial): void {
  mat.customProgramCacheKey = () => 'plaza-snowfield-powder-v1';
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vSnowWorldPos;
        varying vec3 vSnowWorldNormal;`,
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vec4 snowWp = modelMatrix * vec4(transformed, 1.0);
        vSnowWorldPos = snowWp.xyz;
        mat3 snowM3 = mat3(modelMatrix);
        vec3 snowInvScaleSq = vec3(
          max(1e-6, dot(snowM3[0], snowM3[0])),
          max(1e-6, dot(snowM3[1], snowM3[1])),
          max(1e-6, dot(snowM3[2], snowM3[2]))
        );
        vSnowWorldNormal = normalize(snowM3 * (objectNormal / snowInvScaleSq));`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vSnowWorldPos;
        varying vec3 vSnowWorldNormal;

        float snowHash31(vec3 p) {
          p = fract(p * 0.1031);
          p += dot(p, p.yzx + 33.33);
          return fract((p.x + p.y) * p.z);
        }

        vec3 snowHash33(vec3 p) {
          p = fract(p * vec3(0.1031, 0.1030, 0.0973));
          p += dot(p, p.yxz + 33.33);
          return fract((p.xxy + p.yxx) * p.zyx);
        }`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        // Fine world-space snow powder grain + cool shadow tint on tilted snowdrift slopes
        float microGrain = snowHash31(floor(vSnowWorldPos * 74.0));
        float fineGrain = snowHash31(floor(vSnowWorldPos * 145.0));
        float grainMix = (microGrain * 0.65 + fineGrain * 0.35) - 0.5;
        vec3 sNorm = normalize(vSnowWorldNormal);
        float slopeCool = clamp(1.0 - sNorm.y, 0.0, 1.0);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.72, 0.81, 0.93), slopeCool * 0.38);
        diffuseColor.rgb *= 1.0 + grainMix * 0.055;`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        // Subtle view-dependent diamond-dust frost sparkles across fresh snow crystals
        vec3 snowViewDir = normalize(cameraPosition - vSnowWorldPos);
        vec3 crystalCell = floor(vSnowWorldPos * 46.0);
        vec3 crystalRnd = snowHash33(crystalCell);
        vec3 crystalNormal = normalize(vec3(crystalRnd.x - 0.5, 0.65 + crystalRnd.y * 0.85, crystalRnd.z - 0.5));
        float glint = pow(max(0.0, dot(crystalNormal, snowViewDir)), 42.0);
        float glintMask = step(0.92, crystalRnd.x) * smoothstep(0.35, 0.85, glint);
        totalEmissiveRadiance += vec3(0.24, 0.27, 0.32) * glintMask;`,
      );
  };
  mat.needsUpdate = true;
}

export function createHolidayMaterialPalette(): HolidayMaterialPalette {
  const plazaTex = createPlazaSnowTexture();

  const brushedGold = new THREE.MeshStandardMaterial({
    color: '#dfb054',
    roughness: 0.28,
    metalness: 0.88,
  });

  const plazaSnow = new THREE.MeshPhysicalMaterial({
    map: plazaTex.colorMap,
    bumpMap: plazaTex.bumpMap,
    bumpScale: 0.055,
    roughnessMap: plazaTex.roughnessMap,
    roughness: 1.0,
    metalness: 0.0,
    clearcoat: 0.0,
    sheen: 0.55,
    sheenRoughness: 0.78,
    sheenColor: new THREE.Color('#dcebff'),
    envMapIntensity: 0.52,
  });
  patchSnowfieldMaterial(plazaSnow);

  const mahoganyWood = new THREE.MeshPhysicalMaterial({
    color: '#4e221b',
    roughness: 0.34,
    metalness: 0.08,
    clearcoat: 0.55,
    clearcoatRoughness: 0.24,
  });

  const allMaterials: THREE.Material[] = [brushedGold, plazaSnow, mahoganyWood];
  const allTextures: THREE.Texture[] = [
    plazaTex.colorMap,
    plazaTex.bumpMap,
    plazaTex.roughnessMap,
  ];

  return {
    brushedGold,
    plazaSnow,
    mahoganyWood,
    dispose() {
      for (const m of allMaterials) m.dispose();
      for (const t of allTextures) t.dispose();
    },
  };
}
