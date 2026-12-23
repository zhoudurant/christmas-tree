import * as THREE from 'three';

export interface GlbEffectUniforms {
  readonly uSwayRad: { value: number };
  readonly uSnowCover: { value: number };
  readonly uLightGarland: { value: number };
  readonly uLightMarquee: { value: number };
  readonly uLightPavilion: { value: number };
  readonly uLightStar: { value: number };
  readonly uTime: { value: number };
  readonly uDissolve: { value: number };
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
    uSnowCover: { value: 1 },
    uLightGarland: { value: 0 },
    uLightMarquee: { value: 0 },
    uLightPavilion: { value: 0 },
    uLightStar: { value: 0 },
    uTime: { value: 0 },
    uDissolve: { value: 0 },
    uTreeAxis: { value: new THREE.Vector2(treeAxisX, treeAxisZ) },
    uTreeHeight: { value: treeHeight },
    uBearZoneX: { value: bearZoneX },
  };
}

const VERTEX_SWAY_CORE = /* glsl */ `
uniform float uSwayRad;
uniform float uSnowCover;
uniform vec2 uTreeAxis;
uniform float uTreeHeight;
uniform float uBearZoneX;

vec3 applyHolidaySway(vec3 worldPos) {
  float h = clamp(worldPos.y / max(uTreeHeight, 0.001), 0.0, 1.0);
  vec3 p = worldPos;

  // Main tree articulated elastic flex: rock-solid base, supple bending crown & slight 3D twist
  float bend = pow(h, 1.55);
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

vec3 applyHolidaySwayNormal(vec3 worldPos, vec3 worldNormal) {
  float h = clamp(worldPos.y / max(uTreeHeight, 0.001), 0.0, 1.0);
  vec3 n = worldNormal;

  float bend = pow(h, 1.55);
  float angleZ = -uSwayRad * bend * 0.92;
  float cz = cos(angleZ);
  float sz = sin(angleZ);
  n.xy = vec2(n.x * cz - n.y * sz, n.x * sz + n.y * cz);

  float angleY = uSwayRad * bend * 0.18;
  float cy = cos(angleY);
  float sy = sin(angleY);
  n.xz = vec2(n.x * cy - n.z * sy, n.x * sy + n.z * cy);

  return normalize(n);
}
`;

const VERTEX_SWAY_DECLARATIONS = /* glsl */ `
${VERTEX_SWAY_CORE}
varying vec3 vCustomWorldPos;
varying vec3 vCustomWorldNormal;
`;

const FRAGMENT_NOISE_HELPERS = /* glsl */ `
uniform float uSnowCover;
uniform float uLightGarland;
uniform float uLightMarquee;
uniform float uLightPavilion;
uniform float uLightStar;
uniform float uTime;
uniform float uDissolve;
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

export type HolidayMaterialRole = 'tree-body' | 'plush-bear' | 'text' | 'ornament' | 'foliage-cards';

export interface GlbMaterialPatchOptions {
  readonly enableSnow: boolean;
  readonly enableTextureLights: boolean;
  readonly enableSway?: boolean; // true for tree/ornaments, false for stationary bears
  readonly snowStrength: number; // 1.0 for main tree Mesh_0, 0.30 for subtle frost cap on HappyChristmas_3D
  readonly cacheKey: string;
  readonly materialRole?: HolidayMaterialRole;
}

/**
 * Creates a shared MeshDepthMaterial with identical vertex sway deformation so cast shadows
 * on the snowy plaza sway in exact 1:1 lockstep with the tree.
 */
export function createHolidayDepthMaterial(uniforms: GlbEffectUniforms): THREE.MeshDepthMaterial {
  const depthMat = new THREE.MeshDepthMaterial({
    depthPacking: THREE.RGBADepthPacking,
  });
  depthMat.customProgramCacheKey = () => 'glb-holiday-sway-depth-v2';
  depthMat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VERTEX_SWAY_CORE}`)
      .replace(
        '#include <project_vertex>',
        `
        vec4 rawWorldPos = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          rawWorldPos = instanceMatrix * rawWorldPos;
        #endif
        rawWorldPos = modelMatrix * rawWorldPos;

        vec3 swayedWorld = applyHolidaySway(rawWorldPos.xyz);
        vec4 mvPosition = viewMatrix * vec4(swayedWorld, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        `,
      );
  };
  depthMat.needsUpdate = true;
  return depthMat;
}

/**
 * Injects synchronized 3D elastic bending, world-normal volumetric snow accumulation/shedding,
 * per-zone commercial PBR material separation (gold/glass/spruce/plush), and texture-guided micro-bulb HDR glow
 * into a Three.js MeshStandardMaterial or MeshPhysicalMaterial.
 */
export function patchGlbMaterialWithHolidayEffects(
  material: THREE.MeshStandardMaterial,
  uniforms: GlbEffectUniforms,
  options: GlbMaterialPatchOptions,
): void {
  const role: HolidayMaterialRole = options.materialRole ?? 'ornament';
  const enableSway = options.enableSway !== false;
  material.customProgramCacheKey = () => `${options.cacheKey}-${enableSway ? 'sway' : 'static'}`;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);

    // 1. Vertex shader: compute true pre-sway world coords (for stable snow/light masks),
    //    optionally apply elastic 3D sway to position + lighting normal, and feed worldPosition into shadowmap_vertex.
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>\n${VERTEX_SWAY_DECLARATIONS}`,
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
        vec3 invScaledObjNormal = objectNormal;
        #ifdef USE_INSTANCING
          mat3 instM3 = mat3(instanceMatrix);
          vec3 instScaleSq = vec3(
            max(1e-6, dot(instM3[0], instM3[0])),
            max(1e-6, dot(instM3[1], instM3[1])),
            max(1e-6, dot(instM3[2], instM3[2]))
          );
          invScaledObjNormal = instM3 * (invScaledObjNormal / instScaleSq);
        #endif
        mat3 worldM3 = mat3(modelMatrix);
        vec3 worldScaleSq = vec3(
          max(1e-6, dot(worldM3[0], worldM3[0])),
          max(1e-6, dot(worldM3[1], worldM3[1])),
          max(1e-6, dot(worldM3[2], worldM3[2]))
        );
        vCustomWorldNormal = normalize(worldM3 * (invScaledObjNormal / worldScaleSq));

        vec3 swayedWorld = ${enableSway ? 'applyHolidaySway(rawWorldPos.xyz)' : 'rawWorldPos.xyz'};

        // Rotate lighting normal with the bend so directional lighting & specular stay physically accurate
        #ifndef FLAT_SHADED
          vec3 swayedWorldNormal = ${enableSway ? 'applyHolidaySwayNormal(rawWorldPos.xyz, vCustomWorldNormal)' : 'vCustomWorldNormal'};
          vNormal = normalize((viewMatrix * vec4(swayedWorldNormal, 0.0)).xyz);
        #endif

        vec4 mvPosition = viewMatrix * vec4(swayedWorld, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        `,
      )
      .replace(
        '#include <worldpos_vertex>',
        `
        #if defined( USE_ENVMAP ) || defined( DISTANCE ) || defined ( USE_SHADOWMAP ) || defined ( USE_TRANSMISSION ) || NUM_SPOT_LIGHT_COORDS > 0
          vec4 worldPosition = vec4(swayedWorld, 1.0);
        #endif
        `,
      );

    // 2. Fragment shader: volumetric world-normal snow + commercial-grade PBR material zones + texture-guided tree bulbs + stardust dissolve
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${FRAGMENT_NOISE_HELPERS}`)
      .replace(
        '#include <dithering_fragment>',
        `
        if (uDissolve > 0.002) {
          float dNoise = fbmSnow(vCustomWorldPos * 2.15 + vec3(0.0, uTime * 0.12, 0.0));
          float hFracD = clamp(vCustomWorldPos.y / max(uTreeHeight, 0.001), 0.0, 1.0);
          // Dissolve organically from outer tips & crown downward into glowing stardust
          float dissolveField = dNoise * 0.62 + (1.0 - hFracD) * 0.38;
          float cut = uDissolve * 1.18;
          if (dissolveField < cut) discard;
          float rim = 1.0 - smoothstep(cut, cut + 0.14, dissolveField);
          gl_FragColor.rgb += vec3(1.45, 1.15, 0.58) * rim * (0.65 + 0.65 * uDissolve);
        }
        #include <dithering_fragment>
        `,
      );

    const pbrZoneInit =
      role === 'tree-body'
        ? `
          // Per-pixel PBR material zone classification from pre-snow albedo (separates gold, glossy red ornaments & matte pine needles)
          float zoneLuma = dot(baseAlbedoPreSnow, vec3(0.299, 0.587, 0.114));
          float zoneGold = smoothstep(0.05, 0.18, baseAlbedoPreSnow.r - baseAlbedoPreSnow.b) *
                           smoothstep(0.03, 0.14, baseAlbedoPreSnow.g - baseAlbedoPreSnow.b) *
                           smoothstep(0.16, 0.42, zoneLuma) *
                           (1.0 - smoothstep(0.24, 0.42, baseAlbedoPreSnow.r - baseAlbedoPreSnow.g));
          float zoneRedGlass = smoothstep(0.14, 0.30, baseAlbedoPreSnow.r - max(baseAlbedoPreSnow.g, baseAlbedoPreSnow.b));
          float zonePine = smoothstep(-0.02, 0.08, baseAlbedoPreSnow.g - baseAlbedoPreSnow.r * 0.92) *
                           smoothstep(0.02, 0.10, baseAlbedoPreSnow.g - baseAlbedoPreSnow.b) *
                           (1.0 - zoneGold);
          float microDetail = valueNoise3(vCustomWorldPos * 34.0);
          `
        : role === 'plush-bear'
          ? `
          float plushFuzz = valueNoise3(vCustomWorldPos * 62.0);
          `
          : '';

    if (options.enableSnow) {
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          vec3 baseAlbedoPreSnow = diffuseColor.rgb;
          ${pbrZoneInit}
          float holidaySnowMask = 0.0;
          if (uSnowCover > 0.002 && vCustomWorldPos.y > 0.06) {
            vec3 wn = normalize(vCustomWorldNormal);
            if (wn.y > -0.09) {
              float hFrac = clamp(vCustomWorldPos.y / max(uTreeHeight, 0.001), 0.0, 1.0);
              float nSnow = fbmSnow(vCustomWorldPos * 2.85);

              // Upward-facing surfaces catch lush, unmistakably visible winter snowdrifts
              float groundGate = smoothstep(0.06, 0.34, vCustomWorldPos.y);
              ${
                role === 'foliage-cards'
                  ? `
              // Lush winter snow pillows resting on top faces of evergreen pine needle boughs
              float facingUp = gl_FrontFacing ? 1.0 : 0.12;
              float slopeMask = smoothstep(0.18 + (1.0 - uSnowCover) * 0.58, 0.62, wn.y + (nSnow - 0.50) * 0.44) * facingUp;
              float patchOrder = clamp((1.0 - hFrac) * 0.28 + nSnow * 0.72, 0.02, 0.98);
              float shedMask = smoothstep(1.0 - uSnowCover - 0.22, 1.0 - uSnowCover + 0.20, patchOrder);
              float coverEnvelope = smoothstep(0.0, 0.16, uSnowCover);
              float boughBlanket = smoothstep(0.28, 0.72, wn.y) * smoothstep(0.45, 0.98, uSnowCover) * (0.28 + 0.42 * nSnow) * groundGate * facingUp;
              holidaySnowMask = clamp(max(slopeMask * shedMask * groundGate * coverEnvelope, boughBlanket) * ${options.snowStrength.toFixed(2)}, 0.0, 1.0);
              `
                  : `
              float slopeMask = smoothstep(0.10 + (1.0 - uSnowCover) * 0.52, 0.56, wn.y + (nSnow - 0.5) * 0.36);

              // Progressive organic shedding with wider soft feathering for fluid cascading melt/slump
              float patchOrder = clamp((1.0 - hFrac) * 0.32 + nSnow * 0.68, 0.02, 0.98);
              float shedMask = smoothstep(1.0 - uSnowCover - 0.22, 1.0 - uSnowCover + 0.22, patchOrder);
              float coverEnvelope = smoothstep(0.0, 0.18, uSnowCover);

              // Extra light frost dusting on upper cone facets at full snow cover for dramatic before/after contrast
              float frostDust = smoothstep(0.02, 0.45, wn.y) * smoothstep(0.55, 1.0, uSnowCover) * (0.22 + 0.18 * nSnow) * groundGate;
              holidaySnowMask = clamp(max(slopeMask * shedMask * groundGate * coverEnvelope, frostDust) * ${options.snowStrength.toFixed(2)}, 0.0, 1.0);
              `
              }

              // Crisp powdery winter snow (linear luminance stays < 0.95 so daylight snow never blooms)
              float sparkle = step(0.95, hash31(floor(vCustomWorldPos * 56.0)));
              vec3 snowCol = mix(vec3(0.76, 0.83, 0.92), vec3(0.94, 0.96, 1.0), clamp(wn.y * 0.85 + 0.15, 0.0, 1.0));
              snowCol += vec3(0.06, 0.07, 0.08) * sparkle;
              diffuseColor.rgb = mix(diffuseColor.rgb, snowCol, holidaySnowMask * 0.97);
            }
          }
          `,
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
          ${
            role === 'tree-body'
              ? `
          roughnessFactor = mix(roughnessFactor, 0.23 + microDetail * 0.08, zoneGold * 0.82);
          roughnessFactor = mix(roughnessFactor, 0.16 + microDetail * 0.06, zoneRedGlass * 0.85);
          roughnessFactor = mix(roughnessFactor, 0.62 + microDetail * 0.24, zonePine * 0.72);
          `
              : role === 'plush-bear'
                ? `
          roughnessFactor = mix(roughnessFactor, 0.78 + plushFuzz * 0.16, 0.75);
          `
                : ''
          }
          roughnessFactor = mix(roughnessFactor, 0.64, holidaySnowMask * 0.85);
          `,
        )
        .replace(
          '#include <metalnessmap_fragment>',
          `#include <metalnessmap_fragment>
          ${
            role === 'tree-body'
              ? `
          metalnessFactor = mix(metalnessFactor, 0.86, zoneGold * 0.85);
          metalnessFactor = mix(metalnessFactor, 0.28, zoneRedGlass * 0.55);
          metalnessFactor = mix(metalnessFactor, 0.02, zonePine * 0.90);
          `
              : role === 'plush-bear'
                ? `
          metalnessFactor *= 0.2;
          `
                : ''
          }
          metalnessFactor = mix(metalnessFactor, 0.0, holidaySnowMask * 0.95);
          `,
        );

      if (role === 'tree-body') {
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <lights_physical_fragment>',
          `#include <lights_physical_fragment>
          #ifdef USE_CLEARCOAT
            material.clearcoat *= clamp(zoneRedGlass * 0.95 + zoneGold * 0.32 + 0.04, 0.0, 1.0) * (1.0 - holidaySnowMask * 0.95);
            material.clearcoatRoughness = clamp(mix(0.24, 0.09, zoneRedGlass), 0.045, 1.0);
          #endif
          `,
        );
      }
    } else if (role === 'plush-bear') {
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          vec3 baseAlbedoPreSnow = diffuseColor.rgb;
          float holidaySnowMask = 0.0;
          float plushFuzz = valueNoise3(vCustomWorldPos * 62.0);
          `,
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
          roughnessFactor = mix(roughnessFactor, 0.78 + plushFuzz * 0.16, 0.75);
          `,
        )
        .replace(
          '#include <metalnessmap_fragment>',
          `#include <metalnessmap_fragment>
          metalnessFactor *= 0.2;
          `,
        );
    } else if (options.enableTextureLights) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        vec3 baseAlbedoPreSnow = diffuseColor.rgb;
        float holidaySnowMask = 0.0;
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

            // 4. Crowning 8-pointed Bethlehem star (body spans y=6.9..8.035, hub centered at y≈7.35)
            float starBand = smoothstep(6.88, 7.18, yPos);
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

const SKIN_SAFE_DISSOLVE_NOISE = /* glsl */ `
uniform float uDissolve;
uniform float uTime;
uniform float uTreeHeight;
varying vec3 vDissolveWorldPos;

float hash31D(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}

float valueNoise3D(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(
      mix(hash31D(i + vec3(0,0,0)), hash31D(i + vec3(1,0,0)), f.x),
      mix(hash31D(i + vec3(0,1,0)), hash31D(i + vec3(1,1,0)), f.x),
      f.y
    ),
    mix(
      mix(hash31D(i + vec3(0,0,1)), hash31D(i + vec3(1,0,1)), f.x),
      mix(hash31D(i + vec3(0,1,1)), hash31D(i + vec3(1,1,1)), f.x),
      f.y
    ),
    f.z
  );
}

float fbmDissolve(vec3 p) {
  return 0.58 * valueNoise3D(p)
       + 0.28 * valueNoise3D(p * 2.17 + vec3(7.1, 3.4, 5.2))
       + 0.14 * valueNoise3D(p * 4.53 + vec3(1.9, 9.7, 2.3));
}
`;

/**
 * Skinning-safe stardust dissolve shader patch for rigged SkinnedMesh bears and the snowy
 * music-box plinth. Leaves Three.js native USE_SKINNING and project_vertex untouched while
 * dissolving the mesh in exact lockstep with the tree during nebula gathering.
 */
export function patchMaterialWithStardustDissolve(
  material: THREE.MeshStandardMaterial,
  uniforms: GlbEffectUniforms,
  cacheKey: string,
): void {
  material.customProgramCacheKey = () => cacheKey;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vDissolveWorldPos;`)
      .replace(
        '#include <project_vertex>',
        `
        vec4 dissolveWp = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          dissolveWp = instanceMatrix * dissolveWp;
        #endif
        dissolveWp = modelMatrix * dissolveWp;
        vDissolveWorldPos = dissolveWp.xyz;
        #include <project_vertex>
        `,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${SKIN_SAFE_DISSOLVE_NOISE}`)
      .replace(
        '#include <dithering_fragment>',
        `
        if (uDissolve > 0.002) {
          float dNoise = fbmDissolve(vDissolveWorldPos * 2.15 + vec3(0.0, uTime * 0.12, 0.0));
          float hFracD = clamp(max(0.0, vDissolveWorldPos.y) / max(uTreeHeight, 0.001), 0.0, 1.0);
          float dissolveField = dNoise * 0.62 + (1.0 - hFracD) * 0.38;
          float cut = uDissolve * 1.18;
          if (dissolveField < cut) discard;
          float rim = 1.0 - smoothstep(cut, cut + 0.14, dissolveField);
          gl_FragColor.rgb += vec3(1.45, 1.15, 0.58) * rim * (0.65 + 0.65 * uDissolve);
        }
        #include <dithering_fragment>
        `,
      );
  };
  material.needsUpdate = true;
}
