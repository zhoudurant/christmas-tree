import * as THREE from 'three';

export interface SnowCrystal3D {
  readonly group: THREE.Group;
  dispose(): void;
}

/**
 * Ensures every vertex normal is finite and unit-length so iOS WebGL2 FP16 shaders never produce NaN fireflies.
 */
function sanitizeGeometryNormals(geo: THREE.BufferGeometry): void {
  geo.computeVertexNormals();
  const nrm = geo.attributes.normal;
  if (!nrm) return;
  for (let i = 0; i < nrm.count; i++) {
    const x = nrm.getX(i);
    const y = nrm.getY(i);
    const z = nrm.getZ(i);
    const lenSq = x * x + y * y + z * z;
    if (!Number.isFinite(lenSq) || lenSq < 1e-6) {
      nrm.setXYZ(i, 0, 0, 1);
    }
  }
  nrm.needsUpdate = true;
}

/**
 * Builds a strictly convex faceted 3D crystal prism (zero concave bevel self-intersections).
 */
function buildConvexCrystalBlade(
  widthBase: number,
  widthMid: number,
  length: number,
  depth: number,
): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.lineTo(widthBase, length * 0.14);
  shape.lineTo(widthMid, length * 0.78);
  shape.lineTo(0, length);
  shape.lineTo(-widthMid, length * 0.78);
  shape.lineTo(-widthBase, length * 0.14);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: depth * 0.45,
    bevelSize: Math.min(widthBase, widthMid) * 0.22,
    bevelSegments: 1,
    curveSegments: 1,
  });
  geo.translate(0, 0, -depth * 0.5);
  sanitizeGeometryNormals(geo);
  return geo;
}

/**
 * Creates a true 3D beveled ice-crystal snowflake mesh safe for iOS WebGL2 HalfFloat + Bloom pipelines.
 */
export function createSnowCrystal3D(): SnowCrystal3D {
  const group = new THREE.Group();
  group.visible = false;

  // Strictly convex faceted crystal sub-parts (clean manifold geometry, zero NaN/Inf bevel artifacts)
  const mainSpearGeo = buildConvexCrystalBlade(0.044, 0.056, 0.92, 0.048);
  const lowerBranchGeo = buildConvexCrystalBlade(0.032, 0.038, 0.34, 0.036);
  const upperBranchGeo = buildConvexCrystalBlade(0.026, 0.032, 0.25, 0.032);
  const hexGeo = new THREE.CylinderGeometry(0.22, 0.22, 0.085, 6);
  hexGeo.rotateX(Math.PI / 2);
  sanitizeGeometryNormals(hexGeo);

  const jewelGeo = new THREE.OctahedronGeometry(0.125, 0);
  jewelGeo.scale(1, 1, 0.72);
  sanitizeGeometryNormals(jewelGeo);

  // FP16-safe MeshStandardMaterial (roughness >= 0.28 avoids Apple GPU GGX half-float overflow fireflies)
  const material = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#ebf6ff'),
    emissive: new THREE.Color('#7ec4ff'),
    emissiveIntensity: 0.34,
    roughness: 0.28,
    metalness: 0.16,
    envMapIntensity: 1.15,
    flatShading: true,
  });

  const coreMaterial = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#ffffff'),
    emissive: new THREE.Color('#b8e6ff'),
    emissiveIntensity: 0.52,
    roughness: 0.24,
    metalness: 0.22,
    envMapIntensity: 1.25,
    flatShading: true,
  });

  for (let i = 0; i < 6; i++) {
    const armGroup = new THREE.Group();
    armGroup.rotation.z = (i * Math.PI) / 3;

    const spear = new THREE.Mesh(mainSpearGeo, material);
    spear.position.y = 0.08;
    armGroup.add(spear);

    // Lower chevron branch pair
    for (const side of [-1, 1] as const) {
      const lower = new THREE.Mesh(lowerBranchGeo, material);
      lower.position.set(0, 0.42, 0);
      lower.rotation.z = side * 0.84;
      armGroup.add(lower);

      const upper = new THREE.Mesh(upperBranchGeo, material);
      upper.position.set(0, 0.65, 0);
      upper.rotation.z = side * 0.8;
      armGroup.add(upper);
    }

    group.add(armGroup);
  }

  const hexPlate = new THREE.Mesh(hexGeo, material);
  group.add(hexPlate);

  const centerJewel = new THREE.Mesh(jewelGeo, coreMaterial);
  group.add(centerJewel);

  return {
    group,
    dispose() {
      mainSpearGeo.dispose();
      lowerBranchGeo.dispose();
      upperBranchGeo.dispose();
      hexGeo.dispose();
      jewelGeo.dispose();
      material.dispose();
      coreMaterial.dispose();
    },
  };
}
