import * as THREE from 'three';
import { createPlazaSnowTexture } from './textures';

export interface HolidayMaterialPalette {
  readonly brushedGold: THREE.MeshStandardMaterial;
  readonly plazaSnow: THREE.MeshPhysicalMaterial;
  readonly mahoganyWood: THREE.MeshPhysicalMaterial;
  dispose(): void;
}

/**
 * Adds physically inspired winter snowfield rendering:
 * - Multi-scale world-space snowdrift wind shading & glacier-blue subsurface shadow troughs
 * - Crisp micro-granular fresh powder snow texture at close inspection
 * - View-dependent diamond-dust frost sparkles (strictly FP16-safe so mobile Safari never blooms)
 */
function patchSnowfieldMaterial(mat: THREE.MeshPhysicalMaterial): void {
  mat.customProgramCacheKey = () => 'plaza-snowfield-powder-v2';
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
        }

        float snowNoise2(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          float a = snowHash31(vec3(i, 1.0));
          float b = snowHash31(vec3(i + vec2(1.0, 0.0), 1.0));
          float c = snowHash31(vec3(i + vec2(0.0, 1.0), 1.0));
          float d = snowHash31(vec3(i + vec2(1.0, 1.0), 1.0));
          return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
        }`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        vec3 sNorm = normalize(vSnowWorldNormal);
        vec3 keyDir = normalize(vec3(0.42, 0.78, 0.52));
        float driftFacing = clamp(dot(sNorm, keyDir), 0.0, 1.0);
        float slopeTilt = clamp(1.0 - sNorm.y, 0.0, 1.0);

        // Wind-carved sastrugi bands + soft pillowy snowbank contrast
        float driftWave = snowNoise2(vSnowWorldPos.xz * 1.45 + vec2(0.4, -0.3)) * 0.65
                        + snowNoise2(vSnowWorldPos.xz * 3.6 + vec2(3.1, 1.7)) * 0.35;
        float heightCrest = smoothstep(0.02, 0.24, vSnowWorldPos.y);

        // Crisp fresh-powder micro-grain (two spatial frequencies so close-ups look genuinely powdery)
        float microGrain = snowHash31(floor(vSnowWorldPos * 58.0));
        float fineGrain = snowHash31(floor(vSnowWorldPos * 136.0));
        float grainMix = (microGrain * 0.60 + fineGrain * 0.40) - 0.5;

        // Glacier-blue subsurface shadow tint in snow troughs & shaded slopes vs pure bright powder on crests
        vec3 shadowIceBlue = vec3(0.58, 0.71, 0.88);
        vec3 brightSnowCrest = vec3(0.95, 0.97, 1.00);
        float troughMask = clamp((1.0 - driftFacing) * 0.55 + slopeTilt * 0.55 + (1.0 - heightCrest) * 0.28 + (0.55 - driftWave) * 0.38, 0.0, 1.0);
        diffuseColor.rgb = mix(brightSnowCrest, shadowIceBlue, troughMask * 0.48);
        diffuseColor.rgb *= 0.97 + heightCrest * 0.06 + grainMix * 0.085;`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        // View-dependent diamond-dust ice-crystal glints twinkling across fresh powder snow
        vec3 snowViewDir = normalize(cameraPosition - vSnowWorldPos);
        vec3 halfVec = normalize(snowViewDir + normalize(vec3(0.42, 0.80, 0.52)));
        vec3 cellA = floor(vSnowWorldPos * 42.0);
        vec3 rndA = snowHash33(cellA);
        vec3 facetNA = normalize(vec3(rndA.x - 0.5, 0.58 + rndA.y * 0.90, rndA.z - 0.5));
        float glintA = pow(max(0.0, dot(facetNA, halfVec)), 52.0) * step(0.89, rndA.x);

        vec3 cellB = floor(vSnowWorldPos * 88.0 + vec3(13.7));
        vec3 rndB = snowHash33(cellB);
        vec3 facetNB = normalize(vec3(rndB.x - 0.5, 0.62 + rndB.y * 0.85, rndB.z - 0.5));
        float glintB = pow(max(0.0, dot(facetNB, snowViewDir)), 44.0) * step(0.92, rndB.y);

        float glintTotal = smoothstep(0.22, 0.82, glintA) * 0.42 + smoothstep(0.28, 0.85, glintB) * 0.28;
        totalEmissiveRadiance += vec3(0.75, 0.86, 1.0) * glintTotal;`,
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
    normalMap: plazaTex.normalMap,
    normalScale: new THREE.Vector2(1.25, 1.25),
    roughnessMap: plazaTex.roughnessMap,
    roughness: 1.0,
    metalness: 0.0,
    clearcoat: 0.0,
    sheen: 0.68,
    sheenRoughness: 0.72,
    sheenColor: new THREE.Color('#dceeff'),
    envMapIntensity: 0.56,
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
    plazaTex.normalMap,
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
