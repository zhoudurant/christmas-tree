import * as THREE from 'three';

export interface GlbEffectUniforms {
  readonly uSwayRad: { value: number };
  readonly uBearSwayRad: { value: number };
  readonly uSnowCover: { value: number };
  readonly uLightGarland: { value: number };
  readonly uLightMarquee: { value: number };
  readonly uLightPavilion: { value: number };
  readonly uLightStar: { value: number };
  readonly uTime: { value: number };
  readonly uTreeAxis: { value: THREE.Vector2 };
  readonly uTreeHeight: { value: number };
  readonly uBearZoneX: { value: number };
}

export function createGlbEffectUniforms(
  treeAxisX: number,
  treeAxisZ: number,
  treeHeight: number,
  bearZoneX: number,
): GlbEffectUniforms {
  return {
    uSwayRad: { value: 0 },
    uBearSwayRad: { value: 0 },
    uSnowCover: { value: 1 },
    uLightGarland: { value: 0 },
    uLightMarquee: { value: 0 },
    uLightPavilion: { value: 0 },
    uLightStar: { value: 0 },
    uTime: { value: 0 },
    uTreeAxis: { value: new THREE.Vector2(treeAxisX, treeAxisZ) },
    uTreeHeight: { value: treeHeight },
    uBearZoneX: { value: bearZoneX },
  };
}

const VERTEX_SWAY_DECLARATIONS = /* glsl */ `
uniform float uSwayRad;
uniform float uBearSwayRad;
uniform float uSnowCover;
uniform vec2 uTreeAxis;
uniform float uTreeHeight;
uniform float uBearZoneX;
varying vec3 vCustomWorldPos;
varying vec3 vCustomWorldNormal;

vec3 applyHolidaySway(vec3 worldPos) {
  float h = clamp(worldPos.y / max(uTreeHeight, 0.001), 0.0, 1.0);
  vec3 p = worldPos;

  // Right-side giant bear upper body gets sympathetic gentle bob while gift box stays firmly grounded
  float bearMask = smoothstep(uBearZoneX - 0.15, uBearZoneX + 0.35, worldPos.x) *
                   smoothstep(1.15, 1.55, worldPos.y) *
                   (1.0 - smoothstep(2.55, 3.05, worldPos.y));
  if (bearMask > 0.001) {
    vec2 bearPivot = vec2(uBearZoneX + 1.15, 1.32);
    float bAng = -uBearSwayRad * 0.72 * bearMask;
    float cb = cos(bAng);
    float sb = sin(bAng);
    vec2 rel = vec2(p.x - bearPivot.x, p.y - bearPivot.y);
    p.x = bearPivot.x + rel.x * cb - rel.y * sb;
    p.y = bearPivot.y + rel.x * sb + rel.y * cb;
  }

  // Main tree articulated elastic flex: rock-solid base, supple bending crown & slight 3D twist
  float treeMask = 1.0 - smoothstep(uBearZoneX - 0.25, uBearZoneX + 0.35, worldPos.x) *
                         (1.0 - smoothstep(2.45, 3.05, worldPos.y));
  float bend = pow(h, 1.55) * treeMask;
  float angleZ = -uSwayRad * bend * 0.92;
  float cz = cos(angleZ);
  float sz = sin(angleZ);

  vec2 relXY = vec2(p.x - uTreeAxis.x, p.y);
  p.x = uTreeAxis.x + relXY.x * cz - relXY.y * sz;
  p.y = relXY.x * sz + relXY.y * cz;

  // Subtle torsional 3D twist around tree centerline while shaking
  float angleY = uSwayRad * bend * 0.18;
  float cy = cos(angleY);
  float sy = sin(angleY);
  vec2 relXZ = vec2(p.x - uTreeAxis.x, p.z - uTreeAxis.y);
  p.x = uTreeAxis.x + relXZ.x * cy - relXZ.y * sy;
  p.z = uTreeAxis.y + relXZ.x * sy + relXZ.y * cy;

  return p;
}
`;

const FRAGMENT_NOISE_HELPERS = /* glsl */ `
uniform float uSnowCover;
uniform float uLightGarland;
uniform float uLightMarquee;
uniform float uLightPavilion;
uniform float uLightStar;
uniform float uTime;
uniform vec2 uTreeAxis;
uniform float uTreeHeight;
uniform float uBearZoneX;
varying vec3 vCustomWorldPos;
varying vec3 vCustomWorldNormal;

float hash31(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}

float valueNoise3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(
      mix(hash31(i + vec3(0,0,0)), hash31(i + vec3(1,0,0)), f.x),
      mix(hash31(i + vec3(0,1,0)), hash31(i + vec3(1,1,0)), f.x),
      f.y
    ),
    mix(
      mix(hash31(i + vec3(0,0,1)), hash31(i + vec3(1,0,1)), f.x),
      mix(hash31(i + vec3(0,1,1)), hash31(i + vec3(1,1,1)), f.x),
      f.y
    ),
    f.z
  );
}

float fbmSnow(vec3 p) {
  float v = 0.0;
  v += 0.58 * valueNoise3(p);
  v += 0.28 * valueNoise3(p * 2.17 + vec3(7.1, 3.4, 5.2));
  v += 0.14 * valueNoise3(p * 4.53 + vec3(1.9, 9.7, 2.3));
  return v;
}
`;

export interface GlbMaterialPatchOptions {
  readonly enableSnow: boolean;
  readonly enableTextureLights: boolean;
  readonly snowStrength: number; // 1.0 for main tree Mesh_0, 0.32 for subtle frost cap on HappyChristmas_3D
  readonly cacheKey: string;
  /** Shell-texture plush fur: rendered on an InstancedMesh where each instance is one shell layer. */
  readonly furShell?: { readonly layers: number; readonly length: number; readonly density: number };
}

/**
 * Injects synchronized 3D elastic bending, world-normal volumetric snow accumulation/shedding,
 * and texture-guided micro-bulb HDR glow into a Three.js MeshStandardMaterial.
 */
export function patchGlbMaterialWithHolidayEffects(
  material: THREE.MeshStandardMaterial,
  uniforms: GlbEffectUniforms,
  options: GlbMaterialPatchOptions,
): void {
  material.customProgramCacheKey = () => options.cacheKey;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);

    // 1. Vertex shader: compute true pre-sway world coords (for stable snow/light masks) + apply elastic 3D sway
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>\n${VERTEX_SWAY_DECLARATIONS}\n${options.furShell ? 'varying vec3 vFurBase;\nvarying float vFurLayer;' : ''}`,
      )
      .replace(
        '#include <project_vertex>',
        `
        vec4 rawWorldPos = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          rawWorldPos = instanceMatrix * rawWorldPos;
        #endif
        rawWorldPos = modelMatrix * rawWorldPos;

        vCustomWorldPos = rawWorldPos.xyz;
        mat3 normMat = mat3(modelMatrix);
        #ifdef USE_INSTANCING
          normMat = normMat * mat3(instanceMatrix);
        #endif
        vCustomWorldNormal = normalize(normMat * objectNormal);

        ${
          options.furShell
            ? `
        vFurBase = rawWorldPos.xyz;
        vFurLayer = float(gl_InstanceID + 1) / ${options.furShell.layers.toFixed(1)};
        rawWorldPos.xyz += vCustomWorldNormal * (${options.furShell.length.toFixed(4)} * vFurLayer);
        rawWorldPos.y -= ${(options.furShell.length * 0.35).toFixed(4)} * vFurLayer * vFurLayer;
        `
            : ''
        }
        vec3 swayedWorld = applyHolidaySway(rawWorldPos.xyz);

        // Subtle tactile upward snow thickness puff on upward-facing upper ledges
        ${
          options.enableSnow
            ? `
        float snowHeightGate = smoothstep(0.28, 0.72, rawWorldPos.y);
        float snowUp = smoothstep(0.36, 0.85, vCustomWorldNormal.y);
        swayedWorld += vCustomWorldNormal * (0.016 * snowUp * snowHeightGate * uSnowCover * ${options.snowStrength.toFixed(2)});
        `
            : ''
        }

        vec4 mvPosition = viewMatrix * vec4(swayedWorld, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        `,
      );

    // 2. Fragment shader: volumetric world-normal snow + texture-guided tree bulb wake-up
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <common>',
      `#include <common>\n${FRAGMENT_NOISE_HELPERS}\n${options.furShell ? 'varying vec3 vFurBase;\nvarying float vFurLayer;' : ''}`,
    );

    if (options.furShell) {
      // Strands: each micro cell is one tuft whose length is its hash; it survives only on shells below that length.
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        {
          // Rotate the strand lattice off-axis + jitter each tuft centre so no concentric contour rings appear
          mat3 furRot = mat3(0.788, -0.346, 0.509, 0.553, 0.731, -0.400, -0.234, 0.588, 0.774);
          vec3 cellPos = furRot * vFurBase * ${options.furShell.density.toFixed(1)};
          vec3 cell = floor(cellPos);
          vec3 jitter = vec3(hash31(cell + 3.1), hash31(cell + 7.7), hash31(cell + 11.3)) - 0.5;
          vec3 local = fract(cellPos) - 0.5 - jitter * 0.45;
          float strandLen = 0.35 + 0.65 * hash31(cell);
          float radius = 0.62 * (1.0 - vFurLayer / strandLen);
          if (vFurLayer > strandLen || length(local) > radius) discard;
          float tipTint = hash31(cell + 17.0);
          diffuseColor.rgb *= mix(0.8, 1.06, vFurLayer) * (0.92 + 0.14 * tipTint);
        }
        `,
      );
    }

    if (options.enableSnow) {
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          vec3 baseAlbedoPreSnow = diffuseColor.rgb;
          float holidaySnowMask = 0.0;
          if (uSnowCover > 0.002) {
            float hFrac = clamp(vCustomWorldPos.y / max(uTreeHeight, 0.001), 0.0, 1.0);
            float nSnow = fbmSnow(vCustomWorldPos * 2.85);
            vec3 wn = normalize(vCustomWorldNormal);

            // Upward-facing surfaces catch lush, unmistakably visible winter snowdrifts
            float groundGate = smoothstep(0.06, 0.34, vCustomWorldPos.y);
            float slopeMask = smoothstep(0.10 + (1.0 - uSnowCover) * 0.52, 0.56, wn.y + (nSnow - 0.5) * 0.36);

            // Progressive organic shedding: upper ridges & noisy edges shed earlier, sheltered pockets last
            float patchOrder = clamp((1.0 - hFrac) * 0.32 + nSnow * 0.68, 0.02, 0.98);
            float shedMask = smoothstep(1.0 - uSnowCover - 0.16, 1.0 - uSnowCover + 0.16, patchOrder);
            float coverEnvelope = smoothstep(0.0, 0.18, uSnowCover);

            // Extra light frost dusting on upper cone facets at full snow cover for dramatic before/after contrast
            float frostDust = smoothstep(0.02, 0.45, wn.y) * smoothstep(0.55, 1.0, uSnowCover) * (0.22 + 0.18 * nSnow) * groundGate;
            holidaySnowMask = clamp(max(slopeMask * shedMask * groundGate * coverEnvelope, frostDust) * ${options.snowStrength.toFixed(2)}, 0.0, 1.0);

            // Crisp powdery winter snow (linear luminance stays < 0.95 so daylight snow never blooms)
            float sparkle = step(0.95, hash31(floor(vCustomWorldPos * 56.0)));
            vec3 snowCol = mix(vec3(0.74, 0.81, 0.90), vec3(0.92, 0.95, 0.99), clamp(wn.y * 0.85 + 0.15, 0.0, 1.0));
            snowCol += vec3(0.06, 0.07, 0.08) * sparkle;
            diffuseColor.rgb = mix(diffuseColor.rgb, snowCol, holidaySnowMask * 0.96);
          }
          `,
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
          roughnessFactor = mix(roughnessFactor, 0.64, holidaySnowMask * 0.85);
          `,
        )
        .replace(
          '#include <metalnessmap_fragment>',
          `#include <metalnessmap_fragment>
          metalnessFactor = mix(metalnessFactor, 0.0, holidaySnowMask * 0.95);
          `,
        );
    }

    if (options.enableTextureLights) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        {
          float anyLight = uLightGarland + uLightMarquee + uLightPavilion + uLightStar;
          if (anyLight > 0.002) {
            float yPos = vCustomWorldPos.y;
            float hFrac = clamp(yPos / max(uTreeHeight, 0.001), 0.0, 1.0);
            vec2 toAxis = vCustomWorldPos.xz - uTreeAxis;
            float radialDist = length(toAxis);

            // Strictly mask out the right-side checkered gift box & bear so white checks NEVER glow!
            float notBearBox = 1.0 - smoothstep(uBearZoneX - 0.18, uBearZoneX + 0.14, vCustomWorldPos.x) *
                                     (1.0 - smoothstep(2.45, 2.85, yPos));

            // Approximate conical envelope of the tree & star
            float maxTreeRad = mix(2.35, 0.42, pow(hFrac, 0.85)) + 0.28;
            float insideTree = (1.0 - smoothstep(maxTreeRad - 0.15, maxTreeRad + 0.25, radialDist)) * notBearBox;

            vec3 albedo = baseAlbedoPreSnow;
            float luma = dot(albedo, vec3(0.299, 0.587, 0.114));
            float notPureRed = 1.0 - smoothstep(0.12, 0.30, albedo.r - max(albedo.g, albedo.b));

            // Keep the dark pine/berry backdrop directly behind HappyChristmas_3D rich & un-blown so letters pop crisply!
            float behindSign =
              (1.0 - smoothstep(0.72, 1.02, abs(vCustomWorldPos.x - uTreeAxis.x))) *
              smoothstep(2.15, 2.38, yPos) *
              (1.0 - smoothstep(3.18, 3.42, yPos)) *
              smoothstep(0.25, 0.65, vCustomWorldPos.z - uTreeAxis.y);
            float signContrastGuard = 1.0 - behindSign * 0.82;

            // Fine sparkle twinkle per spatial micro-bulb cell
            float cellHash = hash31(floor(vCustomWorldPos * 24.0));
            float twinkle = 0.72 + 0.28 * sin(uTime * 3.6 + cellHash * 21.0);

            // 1. Garland micro-lights: ONLY wake up true pinpoint bright light beads (high luma) preserving dark spruce & red berries!
            float foliageBand = smoothstep(1.75, 2.15, yPos) * (1.0 - smoothstep(6.95, 7.3, yPos));
            float microBulb = smoothstep(0.56, 0.86, luma) * notPureRed;
            float garlandGlow = foliageBand * microBulb * insideTree * signContrastGuard * uLightGarland * 0.72 * twinkle;

            // 2. Double marquee golden bulb bands cleanly above & below Happy Christmas
            float upperMarqueeLine = exp(-pow((yPos - 3.40) * 6.5, 2.0));
            float lowerMarqueeLine = exp(-pow((yPos - 2.26) * 6.5, 2.0));
            float marqueeBand = clamp(upperMarqueeLine + lowerMarqueeLine, 0.0, 1.0);
            float marqueeBead = smoothstep(0.46, 0.78, luma) * notPureRed;
            float marqueeGlow = marqueeBand * marqueeBead * insideTree * uLightMarquee * 0.82 * twinkle;

            // 3. Pavilion gold filigree gentle warm accent (strictly left of giant bear box)
            float pavBand = smoothstep(0.25, 0.55, yPos) * (1.0 - smoothstep(1.85, 2.18, yPos));
            float pavGold = smoothstep(0.58, 0.88, luma) * notPureRed;
            float pavGlow = pavBand * pavGold * insideTree * uLightPavilion * 0.42;

            // 4. Crowning 8-pointed Bethlehem star (y > 7.10)
            float starBand = smoothstep(7.05, 7.42, yPos);
            float starGlow = starBand * smoothstep(0.30, 0.68, luma) * insideTree * uLightStar * 1.38 * (0.88 + 0.12 * sin(uTime * 2.6));

            // Suppress bulb emission where snow still covers the surface
            float uncovered = 1.0 - holidaySnowMask * 0.90;
            // Rich 2700K golden-amber bulb warmth (never washes out into pale white fog)
            vec3 warmAmber = vec3(1.0, 0.67, 0.22);
            vec3 starGold = vec3(1.0, 0.88, 0.56);
            vec3 warmColor = mix(warmAmber, starGold, clamp(starBand, 0.0, 1.0));
            totalEmissiveRadiance += warmColor * (garlandGlow + marqueeGlow + pavGlow + starGlow) * uncovered;
          }
        }
        `,
      );
    }
  };

  material.needsUpdate = true;
}
