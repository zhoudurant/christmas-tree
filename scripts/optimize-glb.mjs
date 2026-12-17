import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { dedup, meshopt, prune, textureCompress } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(SCRIPT_DIR, '..');

const SOURCE_GLB =
  process.argv[2] ||
  path.join(PROJECT_ROOT, 'raw-assets', '20261217134452_f6bd6022_HappyChristmas.glb');
const OUTPUT_GLB =
  process.argv[3] ||
  path.join(PROJECT_ROOT, 'public', 'models', 'happy-christmas.glb');

function countMeshTriangles(mesh) {
  let tris = 0;
  for (const prim of mesh.listPrimitives()) {
    const idx = prim.getIndices();
    if (idx) {
      tris += idx.getCount() / 3;
    } else {
      const pos = prim.getAttribute('POSITION');
      if (pos) tris += pos.getCount() / 3;
    }
  }
  return Math.round(tris);
}

function sumTextureBytes(doc) {
  return doc
    .getRoot()
    .listTextures()
    .reduce((acc, tex) => acc + (tex.getImage()?.byteLength || 0), 0);
}

/**
 * Surgically removes ONLY the two deformed AI-generated bears from Mesh_0
 * (leaving the tree, baroque pediment, golden archway pedestal, curtains, front candy canes,
 * checkered gift box, and right white starburst wands 100% intact).
 */
function exciseMeltedBearsFromBodyMesh(doc) {
  const nodes = doc.getRoot().listNodes();
  let minX = 9, minY = 9, minZ = 9, maxX = -9, maxY = -9, maxZ = -9;
  const tmp = [0, 0, 0];

  for (const node of nodes) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    const m = node.getWorldMatrix();
    for (const prim of mesh.listPrimitives()) {
      const acc = prim.getAttribute('POSITION');
      if (!acc) continue;
      for (let i = 0; i < acc.getCount(); i++) {
        acc.getElement(i, tmp);
        const x = m[0] * tmp[0] + m[4] * tmp[1] + m[8] * tmp[2] + m[12];
        const y = m[1] * tmp[0] + m[5] * tmp[1] + m[9] * tmp[2] + m[13];
        const z = m[2] * tmp[0] + m[6] * tmp[1] + m[10] * tmp[2] + m[14];
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        if (z < minZ) minZ = z;
        if (z > maxZ) maxZ = z;
      }
    }
  }

  const scale = 8.05 / (maxY - minY);
  const cx = (minX + maxX) / 2;
  const cz = (minZ + maxZ) / 2;

  const isInsideMeltedBear = (wx, wy, wz) => {
    // 1. Inner archway bear core (above golden circular pedestal y=0.195, in front of rear curtain z=1.14)
    if (wx > -1.07 && wx < -0.44 && wy > 0.195 && wy < 0.965 && wz > 1.14 && wz < 1.92) {
      return 'arch';
    }
    // 1b. Inner archway bear outstretched arms & floating mangled candy cane / red ribbon scraps
    if (wx > -1.30 && wx < -0.34 && wy > 0.46 && wy < 0.96 && wz > 1.12 && wz < 1.92) {
      return 'arch';
    }
    // 2. Right giant bear popping out above checkered gift box rim (y > 1.005, clear of right wands x > 2.41)
    if (wx > 1.08 && wx < 2.41 && wy > 1.005 && wy < 2.20 && wz > 0.36 && wz < 1.56) {
      return 'giant';
    }
    // 2b. Right giant bear's mangled left candy cane arm reaching toward tree (cleanly forward of baroque wing)
    if (wx > 0.84 && wx <= 1.12 && wy > 1.04 && wy < 1.62 && wz > 0.72 && wz < 1.44) {
      return 'giant';
    }
    // 2c. Lingering rear half of the old curved candy cane hook floating in the air gap beside the baroque wing
    if (wx > 0.86 && wx <= 1.16 && wy > 1.18 && wy < 1.54 && wz > 0.31 && wz <= 0.75) {
      return 'giant';
    }
    // 2d. Shallow interior cavity strictly INSIDE the rotated checkered box walls (clears old brown arm sliver at y=0.91..1.01)
    if (wy > 0.91 && wy <= 1.01 && wx > 1.20 && wx < 2.48 && wz > 0.55 && wz < 1.65) {
      const dx = wx - 1.84;
      const dz = wz - 1.08;
      const cosR = Math.cos(0.32);
      const sinR = Math.sin(0.32);
      const lx = dx * cosR + dz * sinR;
      const lz = -dx * sinR + dz * cosR;
      if (lx > -0.46 && lx < 0.48 && lz > -0.34 && lz < 0.34) {
        return 'giant';
      }
    }
    return null;
  };

  for (const node of nodes) {
    const mesh = node.getMesh();
    if (!mesh || mesh.getName().includes('HappyChristmas')) continue;
    const bm = node.getWorldMatrix();

    for (const prim of mesh.listPrimitives()) {
      const idxAcc = prim.getIndices();
      const posAcc = prim.getAttribute('POSITION');
      if (!idxAcc || !posAcc) continue;

      const srcIndices = idxAcc.getArray();
      const kept = [];
      let removedArch = 0;
      let removedGiant = 0;

      const p0 = [0, 0, 0];
      const p1 = [0, 0, 0];
      const p2 = [0, 0, 0];

      const toW = (p) => {
        const rx = bm[0] * p[0] + bm[4] * p[1] + bm[8] * p[2] + bm[12];
        const ry = bm[1] * p[0] + bm[5] * p[1] + bm[9] * p[2] + bm[13];
        const rz = bm[2] * p[0] + bm[6] * p[1] + bm[10] * p[2] + bm[14];
        return [(rx - cx) * scale, (ry - minY) * scale - 0.015, (rz - cz) * scale];
      };

      for (let i = 0; i < srcIndices.length; i += 3) {
        const i0 = srcIndices[i];
        const i1 = srcIndices[i + 1];
        const i2 = srcIndices[i + 2];
        posAcc.getElement(i0, p0);
        posAcc.getElement(i1, p1);
        posAcc.getElement(i2, p2);

        const w0 = toW(p0);
        const w1 = toW(p1);
        const w2 = toW(p2);
        const mx = (w0[0] + w1[0] + w2[0]) / 3;
        const my = (w0[1] + w1[1] + w2[1]) / 3;
        const mz = (w0[2] + w1[2] + w2[2]) / 3;

        const hit = isInsideMeltedBear(mx, my, mz);
        if (hit === 'arch') {
          removedArch++;
          continue;
        }
        if (hit === 'giant') {
          removedGiant++;
          continue;
        }
        kept.push(i0, i1, i2);
      }

      idxAcc.setArray(new Uint32Array(kept));
      console.log(
        `    excised melted bears from ${mesh.getName()}: arch=${removedArch.toLocaleString()} tris, giant=${removedGiant.toLocaleString()} tris`,
      );
    }
  }
}

/**
 * Surgically simplifies ONLY dense body meshes (e.g. Mesh_0) using MeshoptSimplifier,
 * leaving sculpted text meshes (`HappyChristmasCurve`) 100% untouched!
 */
function simplifyBodyMeshOnly(doc, ratio, maxError) {
  for (const mesh of doc.getRoot().listMeshes()) {
    if (mesh.getName().includes('HappyChristmas')) continue;
    for (const prim of mesh.listPrimitives()) {
      const idxAcc = prim.getIndices();
      const posAcc = prim.getAttribute('POSITION');
      if (!idxAcc || !posAcc) continue;

      const srcIndices = idxAcc.getArray();
      const srcPos = posAcc.getArray();
      if (!(srcIndices instanceof Uint32Array || srcIndices instanceof Uint16Array)) continue;
      if (!(srcPos instanceof Float32Array)) continue;

      const indices32 = srcIndices instanceof Uint32Array ? srcIndices : new Uint32Array(srcIndices);
      const targetIndexCount = Math.max(3, Math.floor((indices32.length * ratio) / 3) * 3);

      const [dstIndices, achievedError] = MeshoptSimplifier.simplify(
        indices32,
        srcPos,
        3,
        targetIndexCount,
        maxError,
      );

      idxAcc.setArray(dstIndices);
      console.log(
        `    simplified ${mesh.getName()}: ${(indices32.length / 3).toLocaleString()} -> ${(dstIndices.length / 3).toLocaleString()} tris (err=${achievedError.toFixed(5)})`,
      );
    }
  }
}

async function runProfile(io, srcBytes, profile) {
  const t0 = performance.now();
  const doc = await io.readBinary(srcBytes);

  exciseMeltedBearsFromBodyMesh(doc);

  if (profile.simplifyRatio < 1) {
    simplifyBodyMeshOnly(doc, profile.simplifyRatio, profile.simplifyError);
  }

  await doc.transform(
    dedup(),
    prune(),
    textureCompress({
      encoder: sharp,
      targetFormat: 'webp',
      resize: [profile.maxTexSize, profile.maxTexSize],
      quality: profile.webpQuality,
    }),
    meshopt({
      encoder: MeshoptEncoder,
      level: 'high',
    }),
  );

  doc.createExtension(EXTMeshoptCompression).setRequired(true);

  const outBytes = await io.writeBinary(doc);
  const elapsedSec = ((performance.now() - t0) / 1000).toFixed(1);
  const meshBreakdown = doc.getRoot().listMeshes().map((m) => `${m.getName()}:${countMeshTriangles(m).toLocaleString()}`);
  const totalTris = doc
    .getRoot()
    .listMeshes()
    .reduce((acc, m) => acc + countMeshTriangles(m), 0);

  return {
    name: profile.name,
    summary: profile.summary,
    outBytes,
    fileMB: +(outBytes.byteLength / (1024 * 1024)).toFixed(2),
    texMB: +(sumTextureBytes(doc) / (1024 * 1024)).toFixed(2),
    triangles: totalTris,
    meshBreakdown,
    elapsedSec,
  };
}

async function main() {
  if (!fs.existsSync(SOURCE_GLB)) {
    throw new Error(`Source GLB not found: ${SOURCE_GLB}`);
  }

  await MeshoptDecoder.ready;
  await MeshoptEncoder.ready;
  await MeshoptSimplifier.ready;

  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({
      'meshopt.decoder': MeshoptDecoder,
      'meshopt.encoder': MeshoptEncoder,
    });

  const srcBytes = new Uint8Array(fs.readFileSync(SOURCE_GLB));
  const srcMB = (srcBytes.byteLength / (1024 * 1024)).toFixed(2);
  console.log(`原始模型: ${SOURCE_GLB} (${srcMB} MB)`);
  console.log('=== GLB 高保真网页轻量化原型对比实验（HappyChristmas_3D 100% 原精度保留）===');

  const profiles = [
    {
      name: 'P1_ultra_4k_850k',
      summary: '极限细节档（4K WebP + 42% 保形减面 + 字牌 100% 原始精度）',
      simplifyRatio: 0.42,
      simplifyError: 0.002,
      maxTexSize: 4096,
      webpQuality: 90,
    },
    {
      name: 'P2_high_4k_550k',
      summary: '高保真推荐档（4K WebP + ~55 万面流畅保形 + 字牌 100% 原始精度）',
      simplifyRatio: 0.27,
      simplifyError: 0.003,
      maxTexSize: 4096,
      webpQuality: 88,
    },
    {
      name: 'P3_fast_3k_360k',
      summary: '轻快高质档（3K WebP + ~36 万面 + 字牌 100% 原始精度）',
      simplifyRatio: 0.18,
      simplifyError: 0.004,
      maxTexSize: 3072,
      webpQuality: 86,
    },
  ];

  const results = [];
  for (const p of profiles) {
    const res = await runProfile(io, srcBytes, p);
    results.push(res);
    console.log(
      `\n[${res.name}] ${res.summary}\n` +
        `  体积: ${res.fileMB} MB (其中贴图 ${res.texMB} MB) | 总三角面: ${res.triangles.toLocaleString()} (${res.meshBreakdown.join(', ')}) | 耗时: ${res.elapsedSec}s`,
    );
  }

  const chosen =
    results.find((r) => r.name === 'P2_high_4k_550k' && r.fileMB >= 9 && r.fileMB <= 20) ||
    results.find((r) => r.fileMB <= 20) ||
    results[results.length - 1];

  fs.mkdirSync(path.dirname(OUTPUT_GLB), { recursive: true });
  fs.writeFileSync(OUTPUT_GLB, chosen.outBytes);
  console.log(`\n✅ 已选定 [${chosen.name}] 写入网页资产: ${OUTPUT_GLB} (${chosen.fileMB} MB)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
