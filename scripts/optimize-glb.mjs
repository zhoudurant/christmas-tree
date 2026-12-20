import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression, KHRTextureBasisu } from '@gltf-transform/extensions';
import { dedup, meshopt, prune, weld } from '@gltf-transform/functions';
import { encodeToKTX2 } from 'ktx2-encoder';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(SCRIPT_DIR, '..');
const RAW_DIR = path.join(PROJECT_ROOT, 'raw-assets');
const PUBLIC_MODELS_DIR = path.join(PROJECT_ROOT, 'public', 'models');
const MOBILE_MODELS_DIR = path.join(PUBLIC_MODELS_DIR, 'mobile');

const TREE_SOURCE_GLB = path.join(RAW_DIR, '20261217134452_f6bd6022_HappyChristmas.glb');
const ARCH_BEAR_SOURCE_GLB = path.join(RAW_DIR, '20261217203048_2d173909.glb');
const GIANT_BEAR_SOURCE_GLB = path.join(RAW_DIR, '20261217204048_f256f2ba.glb');

function countMeshStats(doc) {
  let tris = 0;
  let verts = 0;
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      const pos = prim.getAttribute('POSITION');
      if (pos) verts += pos.getCount();
      const idx = prim.getIndices();
      if (idx) {
        tris += idx.getCount() / 3;
      } else if (pos) {
        tris += pos.getCount() / 3;
      }
    }
  }
  return { tris: Math.round(tris), verts };
}

function sumTextureBytes(doc) {
  return doc
    .getRoot()
    .listTextures()
    .reduce((acc, tex) => acc + (tex.getImage()?.byteLength || 0), 0);
}

function listTextureSlots(doc, texture) {
  const root = doc.getRoot();
  const slots = texture
    .getGraph()
    .listParentEdges(texture)
    .filter((edge) => edge.getParent() !== root)
    .map((edge) => edge.getName());
  return Array.from(new Set(slots));
}

/**
 * Computes world-space bounding box of all meshes in a glTF document.
 */
function computeDocumentBounds(doc) {
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  const tmp = [0, 0, 0];

  for (const node of doc.getRoot().listNodes()) {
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
  return { minX, minY, minZ, maxX, maxY, maxZ };
}

/**
 * Removes from the main Christmas tree Mesh_0:
 * 1) The deformed old archway bear (leaving golden circular pedestal & archway frame intact)
 * 2) The ENTIRE old right-side checkered box + old melted giant bear + old jagged starburst wands
 *    (cleanly separated from the tree by an open air gap at x > 0.94, replaced wholesale by the new giant-bear.glb).
 */
function exciseOldBearsAndRightBoxFromTree(doc) {
  const { minX, minY, minZ, maxX, maxY, maxZ } = computeDocumentBounds(doc);
  const scale = 8.05 / (maxY - minY);
  const cx = (minX + maxX) / 2;
  const cz = (minZ + maxZ) / 2;

  const isInsideRemovedRegion = (wx, wy, wz) => {
    // 1. Old inner archway bear core + outstretched arms & floating ribbon scraps
    if (wx > -1.07 && wx < -0.44 && wy > 0.195 && wy < 0.965 && wz > 1.14 && wz < 1.92) {
      return 'arch';
    }
    if (wx > -1.30 && wx < -0.34 && wy > 0.46 && wy < 0.96 && wz > 1.12 && wz < 1.92) {
      return 'arch';
    }
    // 2. ENTIRE old right-side checkered gift box + melted giant bear + old wands (zero tree foliage overlap!)
    if (wx > 0.94 && wy < 2.35 && wz > 0.25) {
      return 'giantBox';
    }
    // 2b. Lingering old candy cane hook sticking slightly into the air gap beside the baroque wing
    if (wx > 0.84 && wx <= 0.95 && wy > 1.04 && wy < 1.62 && wz > 0.31 && wz < 1.44) {
      return 'giantBox';
    }
    return null;
  };

  for (const node of doc.getRoot().listNodes()) {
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
      let removedGiantBox = 0;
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

        const hit = isInsideRemovedRegion(mx, my, mz);
        if (hit === 'arch') {
          removedArch++;
          continue;
        }
        if (hit === 'giantBox') {
          removedGiantBox++;
          continue;
        }
        kept.push(i0, i1, i2);
      }

      idxAcc.setArray(new Uint32Array(kept));
      console.log(
        `    [tree] excised old geometry: archBear=${removedArch.toLocaleString()} tris, oldRightBox+Bear=${removedGiantBox.toLocaleString()} tris`,
      );
    }
  }
}

/**
 * Surgically extracts ONLY the standalone archway bear from raw-assets/20261217203048_2d173909.glb
 * (stripping the surrounding duplicate archway pediment, columns, front candy canes, and stage floor).
 */
function extractOnlyArchBear(doc) {
  const isInsideArchBear = (x, y, z) => {
    if (y <= 0.104 || y >= 0.555) return false;
    if (z <= -0.078 || z >= 0.138) return false;
    if (y < 0.30) {
      return x > -0.16 && x < 0.18;
    }
    if (y < 0.465) {
      return x > -0.225 && x < 0.185;
    }
    return x > -0.148 && x < 0.165;
  };

  for (const node of doc.getRoot().listNodes()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    const bm = node.getWorldMatrix();

    for (const prim of mesh.listPrimitives()) {
      const idxAcc = prim.getIndices();
      const posAcc = prim.getAttribute('POSITION');
      if (!idxAcc || !posAcc) continue;

      const srcIndices = idxAcc.getArray();
      const kept = [];
      let keptTris = 0;
      let droppedTris = 0;
      const p0 = [0, 0, 0];
      const p1 = [0, 0, 0];
      const p2 = [0, 0, 0];

      const toW = (p) => [
        bm[0] * p[0] + bm[4] * p[1] + bm[8] * p[2] + bm[12],
        bm[1] * p[0] + bm[5] * p[1] + bm[9] * p[2] + bm[13],
        bm[2] * p[0] + bm[6] * p[1] + bm[10] * p[2] + bm[14],
      ];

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

        if (isInsideArchBear(mx, my, mz)) {
          kept.push(i0, i1, i2);
          keptTris++;
        } else {
          droppedTris++;
        }
      }

      idxAcc.setArray(new Uint32Array(kept));
      console.log(
        `    [arch-bear] extracted pure bear: kept=${keptTris.toLocaleString()} tris, stripped frame=${droppedTris.toLocaleString()} tris`,
      );
    }
  }
}

/**
 * Simplifies all eligible meshes in a document while preserving HappyChristmas_3D at 100% fidelity.
 */
function simplifyDocumentMeshes(doc, targetTris, maxError = 0.008) {
  for (const mesh of doc.getRoot().listMeshes()) {
    if (mesh.getName().includes('HappyChristmas')) continue;
    for (const prim of mesh.listPrimitives()) {
      const idxAcc = prim.getIndices();
      const posAcc = prim.getAttribute('POSITION');
      if (!idxAcc || !posAcc) continue;

      const srcIndices = new Uint32Array(idxAcc.getArray());
      const srcPositions = new Float32Array(posAcc.getArray());
      const currentTris = Math.floor(srcIndices.length / 3);
      if (currentTris <= targetTris) continue;

      const targetIndexCount = Math.max(3000, Math.floor(targetTris) * 3);
      const [dstIndices, err] = MeshoptSimplifier.simplify(
        srcIndices,
        srcPositions,
        3,
        targetIndexCount,
        maxError,
      );
      idxAcc.setArray(dstIndices);
      console.log(
        `    simplified ${mesh.getName() || 'Mesh'}: ${currentTris.toLocaleString()} -> ${(dstIndices.length / 3).toLocaleString()} tris (err=${err.toFixed(5)})`,
      );
    }
  }
}

/**
 * Khronos glTF industry-standard hybrid KTX2 compression directly from lossless source images:
 * - baseColorTexture (sRGB): ETC1S max-quality (q=255) + mipmaps -> ~0.5 B/px GPU VRAM (8x smaller than RGBA8) with crisp 4K clarity & compact network size.
 * - normalTexture / metallicRoughnessTexture (linear): UASTC + Zstd + RDO + mipmaps -> ~1 B/px GPU VRAM (ASTC/BC7) with razor-sharp tangent normals & speculars (zero WebP artifacts).
 */
async function compressTexturesToKtx2(doc, opts) {
  const textures = doc.getRoot().listTextures();
  let encodedAny = false;
  let estVramBytes = 0;

  for (const texture of textures) {
    const srcImage = texture.getImage();
    if (!srcImage) continue;

    const slots = listTextureSlots(doc, texture);
    const isNormal = slots.includes('normalTexture');
    const isLinearData =
      isNormal || slots.includes('metallicRoughnessTexture') || slots.includes('occlusionTexture');
    const isColor = !isLinearData;

    const targetSize = isColor ? opts.colorTexMax : opts.dataTexMax;
    const kernel = isNormal ? sharp.kernel.mitchell : sharp.kernel.lanczos3;

    const { data, info } = await sharp(srcImage)
      .resize(targetSize, targetSize, {
        fit: 'inside',
        withoutEnlargement: true,
        kernel,
      })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });

    const rgba = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    const imageDecoder = async () => ({
      width: info.width,
      height: info.height,
      data: rgba,
    });

    const encodeOptions = isColor
      ? {
          isUASTC: false,
          isKTX2File: true,
          generateMipmap: true,
          qualityLevel: opts.etc1sQuality ?? 255,
          compressionLevel: opts.etc1sCompressionLevel ?? 2,
          isPerceptual: true,
          isSetKTX2SRGBTransferFunc: true,
          imageDecoder,
        }
      : {
          isUASTC: true,
          isKTX2File: true,
          needSupercompression: true,
          generateMipmap: true,
          uastcLDRQualityLevel: 1,
          enableRDO: true,
          rdoQualityLevel: isNormal ? opts.normalRdoQuality ?? 1.8 : opts.dataRdoQuality ?? 2.0,
          isNormalMap: isNormal,
          isPerceptual: false,
          isSetKTX2SRGBTransferFunc: false,
          imageDecoder,
        };

    const ktx2Data = await encodeToKTX2(new Uint8Array(1), encodeOptions);

    texture.setImage(ktx2Data);
    texture.setMimeType('image/ktx2');
    encodedAny = true;

    // GPU compressed VRAM: ETC1S -> 0.5 B/px (ETC2/BC1); UASTC -> 1.0 B/px (ASTC 4x4/BC7), x 4/3 for mipmaps
    const bytesPerPixel = isColor ? 0.5 : 1.0;
    estVramBytes += Math.round(info.width * info.height * bytesPerPixel * (4 / 3));

    const slotLabel = slots.join(',') || 'unassigned';
    const codecLabel = isColor ? `ETC1S-q${opts.etc1sQuality ?? 255}` : isNormal ? 'UASTC-normal' : 'UASTC-linear';
    console.log(
      `    [ktx2] ${slotLabel}: ${info.width}x${info.height} (${codecLabel}) -> ${(ktx2Data.byteLength / 1024).toFixed(0)} KB`,
    );
  }

  if (encodedAny) {
    doc.createExtension(KHRTextureBasisu).setRequired(true);
  }
  return estVramBytes;
}

async function optimizeSingleAsset(io, opts) {
  const t0 = Date.now();
  const doc = await io.read(opts.sourcePath);

  if (opts.preProcess) {
    opts.preProcess(doc);
  }

  // Weld coincident vertices before simplification to cut fragmented AI-mesh vertex overhead
  await doc.transform(prune(), weld({ overwrite: false }));

  simplifyDocumentMeshes(doc, opts.targetTris, opts.maxError ?? 0.01);

  await doc.transform(prune(), dedup());
  const estVramBytes = await compressTexturesToKtx2(doc, opts);

  await doc.transform(
    meshopt({
      encoder: MeshoptEncoder,
      level: 'high',
    }),
  );

  doc.createExtension(EXTMeshoptCompression).setRequired(true);
  fs.mkdirSync(path.dirname(opts.outputPath), { recursive: true });
  await io.write(opts.outputPath, doc);

  const outBytes = fs.statSync(opts.outputPath).size;
  const texBytes = sumTextureBytes(doc);
  const { tris, verts } = countMeshStats(doc);
  const sec = ((Date.now() - t0) / 1000).toFixed(1);

  console.log(
    `  ✅ ${opts.label}: ${(outBytes / 1024 / 1024).toFixed(2)} MB (KTX2贴图 ${(texBytes / 1024 / 1024).toFixed(2)} MB | GPU显存约 ${(estVramBytes / 1024 / 1024).toFixed(1)} MB) | ${tris.toLocaleString()} tris / ${verts.toLocaleString()} verts | ${sec}s -> ${path.relative(PROJECT_ROOT, opts.outputPath)}`,
  );
  return { outBytes, estVramBytes, tris, verts };
}

async function main() {
  await MeshoptDecoder.ready;
  await MeshoptEncoder.ready;
  await MeshoptSimplifier.ready;

  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
    'meshopt.decoder': MeshoptDecoder,
    'meshopt.encoder': MeshoptEncoder,
  });

  console.log('=== 1. 构建桌面高清档（KTX2 混合编码：4K主树ETC1S色图 + 2K UASTC法线/MR + 2K大熊 + 1K拱门熊）===');
  const desktopTree = await optimizeSingleAsset(io, {
    label: 'Desktop Tree',
    sourcePath: TREE_SOURCE_GLB,
    outputPath: path.join(PUBLIC_MODELS_DIR, 'happy-christmas.glb'),
    preProcess: exciseOldBearsAndRightBoxFromTree,
    targetTris: 460_000,
    maxError: 0.008,
    colorTexMax: 4096,
    dataTexMax: 2048,
    etc1sQuality: 255,
    etc1sCompressionLevel: 2,
    normalRdoQuality: 1.8,
    dataRdoQuality: 2.0,
  });
  const desktopArch = await optimizeSingleAsset(io, {
    label: 'Desktop Arch Bear',
    sourcePath: ARCH_BEAR_SOURCE_GLB,
    outputPath: path.join(PUBLIC_MODELS_DIR, 'arch-bear.glb'),
    preProcess: extractOnlyArchBear,
    targetTris: 18_000,
    maxError: 0.01,
    colorTexMax: 1024,
    dataTexMax: 1024,
    etc1sQuality: 255,
    etc1sCompressionLevel: 2,
    normalRdoQuality: 1.6,
    dataRdoQuality: 1.8,
  });
  const desktopGiant = await optimizeSingleAsset(io, {
    label: 'Desktop Giant Bear+Box',
    sourcePath: GIANT_BEAR_SOURCE_GLB,
    outputPath: path.join(PUBLIC_MODELS_DIR, 'giant-bear.glb'),
    targetTris: 95_000,
    maxError: 0.012,
    colorTexMax: 2048,
    dataTexMax: 2048,
    etc1sQuality: 255,
    etc1sCompressionLevel: 2,
    normalRdoQuality: 1.6,
    dataRdoQuality: 1.8,
  });

  console.log('\n=== 2. 构建手机轻快档（KTX2 混合编码：2K主树 + 1K法线/MR + 1K双熊）===');
  const mobileTree = await optimizeSingleAsset(io, {
    label: 'Mobile Tree',
    sourcePath: TREE_SOURCE_GLB,
    outputPath: path.join(MOBILE_MODELS_DIR, 'happy-christmas.glb'),
    preProcess: exciseOldBearsAndRightBoxFromTree,
    targetTris: 120_000,
    maxError: 0.018,
    colorTexMax: 2048,
    dataTexMax: 1024,
    etc1sQuality: 220,
    etc1sCompressionLevel: 2,
    normalRdoQuality: 2.2,
    dataRdoQuality: 2.4,
  });
  const mobileArch = await optimizeSingleAsset(io, {
    label: 'Mobile Arch Bear',
    sourcePath: ARCH_BEAR_SOURCE_GLB,
    outputPath: path.join(MOBILE_MODELS_DIR, 'arch-bear.glb'),
    preProcess: extractOnlyArchBear,
    targetTris: 14_000,
    maxError: 0.02,
    colorTexMax: 1024,
    dataTexMax: 512,
    etc1sQuality: 220,
    etc1sCompressionLevel: 2,
    normalRdoQuality: 2.2,
    dataRdoQuality: 2.4,
  });
  const mobileGiant = await optimizeSingleAsset(io, {
    label: 'Mobile Giant Bear+Box',
    sourcePath: GIANT_BEAR_SOURCE_GLB,
    outputPath: path.join(MOBILE_MODELS_DIR, 'giant-bear.glb'),
    targetTris: 30_000,
    maxError: 0.02,
    colorTexMax: 1024,
    dataTexMax: 1024,
    etc1sQuality: 220,
    etc1sCompressionLevel: 2,
    normalRdoQuality: 2.2,
    dataRdoQuality: 2.4,
  });

  const desktopMB = (desktopTree.outBytes + desktopArch.outBytes + desktopGiant.outBytes) / 1024 / 1024;
  const desktopVramMB = (desktopTree.estVramBytes + desktopArch.estVramBytes + desktopGiant.estVramBytes) / 1024 / 1024;
  const mobileMB = (mobileTree.outBytes + mobileArch.outBytes + mobileGiant.outBytes) / 1024 / 1024;
  const mobileVramMB = (mobileTree.estVramBytes + mobileArch.estVramBytes + mobileGiant.estVramBytes) / 1024 / 1024;
  console.log(
    `\n🎉 全部 6 个 KTX2 资产构建完成：` +
      `\n   桌面高清档：磁盘 ${desktopMB.toFixed(2)} MB | GPU 贴图显存约 ${desktopVramMB.toFixed(1)} MB (原 ~384 MB)` +
      `\n   手机轻快档：磁盘 ${mobileMB.toFixed(2)} MB | GPU 贴图显存约 ${mobileVramMB.toFixed(1)} MB`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
