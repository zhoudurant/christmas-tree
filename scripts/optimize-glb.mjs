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

class UnionFind {
  constructor(n) {
    this.p = new Int32Array(n);
    for (let i = 0; i < n; i++) this.p[i] = i;
  }
  find(x) {
    while (this.p[x] !== x) {
      this.p[x] = this.p[this.p[x]];
      x = this.p[x];
    }
    return x;
  }
  union(a, b) {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.p[rb] = ra;
  }
}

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
 * Welds coincident world positions to identify disconnected triangle islands and strips floating scraps.
 */
function keepConnectedComponents(prim, worldMatrix, keepRankPred) {
  const pos = prim.getAttribute('POSITION');
  const idxAcc = prim.getIndices();
  if (!pos || !idxAcc) return { removedComps: 0, removedTris: 0 };

  const nV = pos.getCount();
  const idx = idxAcc.getArray();
  const nT = Math.floor(idx.length / 3);
  const wx = new Float32Array(nV);
  const wy = new Float32Array(nV);
  const wz = new Float32Array(nV);
  const tmp = [0, 0, 0];
  let minX = Infinity, maxX = -Infinity;
  let minY = Infinity, maxY = -Infinity;
  let minZ = Infinity, maxZ = -Infinity;

  for (let i = 0; i < nV; i++) {
    pos.getElement(i, tmp);
    wx[i] = worldMatrix[0] * tmp[0] + worldMatrix[4] * tmp[1] + worldMatrix[8] * tmp[2] + worldMatrix[12];
    wy[i] = worldMatrix[1] * tmp[0] + worldMatrix[5] * tmp[1] + worldMatrix[9] * tmp[2] + worldMatrix[13];
    wz[i] = worldMatrix[2] * tmp[0] + worldMatrix[6] * tmp[1] + worldMatrix[10] * tmp[2] + worldMatrix[14];
    if (wx[i] < minX) minX = wx[i];
    if (wx[i] > maxX) maxX = wx[i];
    if (wy[i] < minY) minY = wy[i];
    if (wy[i] > maxY) maxY = wy[i];
    if (wz[i] < minZ) minZ = wz[i];
    if (wz[i] > maxZ) maxZ = wz[i];
  }

  const step = (Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) || 1) * 1e-5;
  const map = new Map();
  const wid = new Int32Array(nV);
  let wc = 0;
  for (let i = 0; i < nV; i++) {
    const k = `${Math.round(wx[i] / step)},${Math.round(wy[i] / step)},${Math.round(wz[i] / step)}`;
    let id = map.get(k);
    if (id === undefined) {
      id = wc++;
      map.set(k, id);
    }
    wid[i] = id;
  }

  const uf = new UnionFind(wc);
  for (let t = 0; t < nT; t++) {
    uf.union(wid[idx[t * 3]], wid[idx[t * 3 + 1]]);
    uf.union(wid[idx[t * 3 + 1]], wid[idx[t * 3 + 2]]);
  }

  const cnt = new Map();
  for (let t = 0; t < nT; t++) {
    const r = uf.find(wid[idx[t * 3]]);
    cnt.set(r, (cnt.get(r) || 0) + 1);
  }
  const sorted = Array.from(cnt.entries()).sort((a, b) => b[1] - a[1]);
  const keep = new Set();
  let removedComps = 0;
  let removedTris = 0;
  sorted.forEach(([r, c], rank) => {
    if (keepRankPred(c, rank)) {
      keep.add(r);
    } else {
      removedComps++;
      removedTris += c;
    }
  });

  const out = [];
  for (let t = 0; t < nT; t++) {
    if (keep.has(uf.find(wid[idx[t * 3]]))) {
      out.push(idx[t * 3], idx[t * 3 + 1], idx[t * 3 + 2]);
    }
  }
  idxAcc.setArray(new Uint32Array(out));
  return { removedComps, removedTris };
}

/**
 * Removes from the main Christmas tree Mesh_0:
 * 1) The deformed old archway bear (leaving golden circular pedestal & archway frame intact)
 * 2) The entire old right-side checkered box + old melted giant bear + old wands
 * 3) All floating excision scraps (retaining main tree #0 and raw original ornament #1)
 */
function exciseOldBearsAndRightBoxFromTree(doc) {
  const { minX, minY, minZ, maxX, maxY, maxZ } = computeDocumentBounds(doc);
  const scale = 8.05 / (maxY - minY);
  const cx = (minX + maxX) / 2;
  const cz = (minZ + maxZ) / 2;

  const isInsideRemovedRegion = (wx, wy, wz) => {
    if (wx > -1.07 && wx < -0.44 && wy > 0.195 && wy < 0.965 && wz > 1.14 && wz < 1.92) {
      return 'arch';
    }
    if (wx > -1.30 && wx < -0.34 && wy > 0.46 && wy < 0.96 && wz > 1.12 && wz < 1.92) {
      return 'arch';
    }
    if (wx > 0.94 && wy < 2.35 && wz > 0.25) {
      return 'giantBox';
    }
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
        const hit = isInsideRemovedRegion(
          (w0[0] + w1[0] + w2[0]) / 3,
          (w0[1] + w1[1] + w2[1]) / 3,
          (w0[2] + w1[2] + w2[2]) / 3,
        );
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
      const island = keepConnectedComponents(prim, bm, (_c, rank) => rank <= 1);
      console.log(
        `    [tree] excised old geometry: archBear=${removedArch.toLocaleString()}, oldRightBox=${removedGiantBox.toLocaleString()}, floatingIslands=${island.removedComps} (${island.removedTris.toLocaleString()} tris)`,
      );
    }
  }
}

/**
 * Surgically extracts ONLY the standalone archway bear from raw-assets/20261217203048_2d173909.glb
 * and removes all floating archway ceiling/column fragments.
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
        if (
          isInsideArchBear(
            (w0[0] + w1[0] + w2[0]) / 3,
            (w0[1] + w1[1] + w2[1]) / 3,
            (w0[2] + w1[2] + w2[2]) / 3,
          )
        ) {
          kept.push(i0, i1, i2);
          keptTris++;
        } else {
          droppedTris++;
        }
      }

      idxAcc.setArray(new Uint32Array(kept));
      const island = keepConnectedComponents(prim, bm, (_c, rank) => rank === 0);
      console.log(
        `    [arch-bear] extracted pure bear: kept=${(keptTris - island.removedTris).toLocaleString()} tris, stripped frame=${droppedTris.toLocaleString()}, floatingIslands=${island.removedComps} (${island.removedTris.toLocaleString()} tris)`,
      );
    }
  }
}

function compactPrimitiveVertices(prim) {
  const idxAcc = prim.getIndices();
  const posAcc = prim.getAttribute('POSITION');
  if (!idxAcc || !posAcc) return;
  const srcIdx = idxAcc.getArray();
  const nV = posAcc.getCount();
  const remap = new Int32Array(nV).fill(-1);
  let newCount = 0;
  for (let i = 0; i < srcIdx.length; i++) {
    const v = srcIdx[i];
    if (remap[v] === -1) remap[v] = newCount++;
  }
  const newIdx = new Uint32Array(srcIdx.length);
  for (let i = 0; i < srcIdx.length; i++) newIdx[i] = remap[srcIdx[i]];
  idxAcc.setArray(newIdx);
  for (const sem of prim.listSemantics()) {
    const acc = prim.getAttribute(sem);
    const es = acc.getElementSize();
    const srcArr = acc.getArray();
    const dstArr = new srcArr.constructor(newCount * es);
    for (let ov = 0; ov < nV; ov++) {
      const nv = remap[ov];
      if (nv === -1) continue;
      for (let k = 0; k < es; k++) dstArr[nv * es + k] = srcArr[ov * es + k];
    }
    acc.setArray(dstArr);
  }
}

/**
 * Simplifies eligible meshes with LockBorder so excised silhouettes never cave in.
 * Preserves HappyChristmas_3D at 100% fidelity.
 */
function simplifyDocumentMeshes(doc, targetTris, maxError = 0.012) {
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
        ['LockBorder'],
      );
      idxAcc.setArray(dstIndices);
      console.log(
        `    simplified ${mesh.getName() || 'Mesh'} (LockBorder): ${currentTris.toLocaleString()} -> ${(dstIndices.length / 3).toLocaleString()} tris (err=${err.toFixed(5)})`,
      );
    }
  }
}

function renormalizeNormalRgba(buf) {
  for (let i = 0; i < buf.length; i += 4) {
    const nx = (buf[i] / 255) * 2 - 1;
    const ny = (buf[i + 1] / 255) * 2 - 1;
    const nz = Math.max(0.001, (buf[i + 2] / 255) * 2 - 1);
    const len = Math.hypot(nx, ny, nz) || 1;
    buf[i] = Math.max(0, Math.min(255, Math.round(((nx / len) * 0.5 + 0.5) * 255)));
    buf[i + 1] = Math.max(0, Math.min(255, Math.round(((ny / len) * 0.5 + 0.5) * 255)));
    buf[i + 2] = Math.max(0, Math.min(255, Math.round(((nz / len) * 0.5 + 0.5) * 255)));
    buf[i + 3] = 255;
  }
}

function sampleBox(buf, W, H, sx0, sy0, sx1, sy1, out) {
  const x0 = Math.max(0, Math.floor(sx0));
  const y0 = Math.max(0, Math.floor(sy0));
  const x1 = Math.min(W - 1, Math.floor(sx1));
  const y1 = Math.min(H - 1, Math.floor(sy1));
  let r = 0, g = 0, b = 0, cnt = 0;
  for (let y = y0; y <= y1; y++) {
    const row = y * W;
    for (let x = x0; x <= x1; x++) {
      const i = (row + x) * 4;
      r += buf[i];
      g += buf[i + 1];
      b += buf[i + 2];
      cnt++;
    }
  }
  if (cnt === 0) {
    out[0] = out[1] = out[2] = 0;
    return;
  }
  out[0] = r / cnt;
  out[1] = g / cnt;
  out[2] = b / cnt;
}

function tryPackCharts(charts, atlasSize, scale, pad) {
  const items = charts.map((ch, idx) => {
    const rw = Math.max(1, Math.ceil((ch.maxU - ch.minU) * 4096 * scale));
    const rh = Math.max(1, Math.ceil((ch.maxV - ch.minV) * 4096 * scale));
    return { idx, rw, rh, pw: rw + pad * 2, ph: rh + pad * 2 };
  });
  items.sort((a, b) => b.ph - a.ph || b.pw - a.pw);
  let curX = 0, curY = 0, shelfH = 0;
  const placements = new Array(charts.length);
  for (const it of items) {
    if (it.pw > atlasSize || it.ph > atlasSize) return null;
    if (curX + it.pw > atlasSize) {
      curX = 0;
      curY += shelfH;
      shelfH = 0;
    }
    if (curY + it.ph > atlasSize) return null;
    placements[it.idx] = { dstX: curX + pad, dstY: curY + pad, rw: it.rw, rh: it.rh };
    curX += it.pw;
    if (it.ph > shelfH) shelfH = it.ph;
  }
  return { placements };
}

function dilateAtlas(rgba, mask, W, H, iters) {
  const cur = new Uint8Array(mask);
  const next = new Uint8Array(W * H);
  for (let it = 0; it < iters; it++) {
    next.set(cur);
    for (let y = 0; y < H; y++) {
      const row = y * W;
      for (let x = 0; x < W; x++) {
        const idx = row + x;
        if (cur[idx]) continue;
        let r = 0, g = 0, b = 0, c = 0;
        if (x > 0 && cur[idx - 1]) { const p = (idx - 1) * 4; r += rgba[p]; g += rgba[p + 1]; b += rgba[p + 2]; c++; }
        if (x + 1 < W && cur[idx + 1]) { const p = (idx + 1) * 4; r += rgba[p]; g += rgba[p + 1]; b += rgba[p + 2]; c++; }
        if (y > 0 && cur[idx - W]) { const p = (idx - W) * 4; r += rgba[p]; g += rgba[p + 1]; b += rgba[p + 2]; c++; }
        if (y + 1 < H && cur[idx + W]) { const p = (idx + W) * 4; r += rgba[p]; g += rgba[p + 1]; b += rgba[p + 2]; c++; }
        if (c > 0) {
          const p = idx * 4;
          rgba[p] = Math.round(r / c);
          rgba[p + 1] = Math.round(g / c);
          rgba[p + 2] = Math.round(b / c);
          rgba[p + 3] = 255;
          next[idx] = 1;
        }
      }
    }
    cur.set(next);
  }
}

/**
 * Repacks arch-bear UV charts into a compact atlas directly sampled from the lossless 4K sources
 * with gutter dilation to prevent mipmap bleeding, eliminating ~95.6% dead archway pixels.
 */
async function repackArchBearAtlases(doc, atlasSize = 1024, pad = 4) {
  const prim = doc.getRoot().listMeshes()[0].listPrimitives()[0];
  compactPrimitiveVertices(prim);
  const uvAcc = prim.getAttribute('TEXCOORD_0');
  const idx = prim.getIndices().getArray();
  const nV = uvAcc.getCount();
  const nT = Math.floor(idx.length / 3);

  const rawMaps = {};
  for (const tex of doc.getRoot().listTextures()) {
    const slots = listTextureSlots(doc, tex);
    const { data } = await sharp(tex.getImage()).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const u8 = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    if (slots.includes('normalTexture')) rawMaps.normal = u8;
    else if (slots.includes('metallicRoughnessTexture')) rawMaps.mr = u8;
    else rawMaps.color = u8;
  }

  const uf = new UnionFind(nV);
  for (let t = 0; t < nT; t++) {
    uf.union(idx[t * 3], idx[t * 3 + 1]);
    uf.union(idx[t * 3 + 1], idx[t * 3 + 2]);
  }
  const chartMap = new Map();
  const uv = [0, 0];
  for (let t = 0; t < nT; t++) {
    const r = uf.find(idx[t * 3]);
    let ch = chartMap.get(r);
    if (!ch) {
      ch = { tris: [], verts: new Set(), minU: Infinity, maxU: -Infinity, minV: Infinity, maxV: -Infinity };
      chartMap.set(r, ch);
    }
    ch.tris.push(t);
    for (let k = 0; k < 3; k++) {
      const vi = idx[t * 3 + k];
      ch.verts.add(vi);
      uvAcc.getElement(vi, uv);
      if (uv[0] < ch.minU) ch.minU = uv[0];
      if (uv[0] > ch.maxU) ch.maxU = uv[0];
      if (uv[1] < ch.minV) ch.minV = uv[1];
      if (uv[1] > ch.maxV) ch.maxV = uv[1];
    }
  }
  const charts = Array.from(chartMap.values());

  let lo = 0.05, hi = 1.0, bestScale = 0.1, bestPack = null;
  for (let it = 0; it < 24; it++) {
    const mid = (lo + hi) * 0.5;
    const res = tryPackCharts(charts, atlasSize, mid, pad);
    if (res) {
      bestScale = mid;
      bestPack = res;
      lo = mid;
    } else {
      hi = mid;
    }
  }

  const makeFilled = (r, g, b) => {
    const arr = new Uint8Array(atlasSize * atlasSize * 4);
    for (let i = 0; i < arr.length; i += 4) {
      arr[i] = r;
      arr[i + 1] = g;
      arr[i + 2] = b;
      arr[i + 3] = 255;
    }
    return arr;
  };
  const outColor = makeFilled(145, 95, 72);
  const outNormal = makeFilled(128, 128, 255);
  const outMR = makeFilled(0, 209, 0);
  const mask = new Uint8Array(atlasSize * atlasSize);
  const invScale = 1 / bestScale;
  const tmpC = [0, 0, 0], tmpN = [0, 0, 0], tmpM = [0, 0, 0];
  const srcUv = uvAcc.getArray();
  const newUv = new Float32Array(srcUv.length);

  for (let ci = 0; ci < charts.length; ci++) {
    const ch = charts[ci];
    const pl = bestPack.placements[ci];
    const srcX0 = ch.minU * 4096;
    const srcY0 = ch.minV * 4096;
    for (const vi of ch.verts) {
      newUv[vi * 2] = (pl.dstX + (srcUv[vi * 2] * 4096 - srcX0) * bestScale) / atlasSize;
      newUv[vi * 2 + 1] = (pl.dstY + (srcUv[vi * 2 + 1] * 4096 - srcY0) * bestScale) / atlasSize;
    }
    const localW = pl.rw;
    const localH = pl.rh;
    const localMask = new Uint8Array(localW * localH);
    for (const t of ch.tris) {
      const i0 = idx[t * 3], i1 = idx[t * 3 + 1], i2 = idx[t * 3 + 2];
      const x0 = newUv[i0 * 2] * atlasSize - pl.dstX, y0 = newUv[i0 * 2 + 1] * atlasSize - pl.dstY;
      const x1 = newUv[i1 * 2] * atlasSize - pl.dstX, y1 = newUv[i1 * 2 + 1] * atlasSize - pl.dstY;
      const x2 = newUv[i2 * 2] * atlasSize - pl.dstX, y2 = newUv[i2 * 2 + 1] * atlasSize - pl.dstY;
      const bx0 = Math.max(0, Math.floor(Math.min(x0, x1, x2)) - 1);
      const bx1 = Math.min(localW - 1, Math.ceil(Math.max(x0, x1, x2)) + 1);
      const by0 = Math.max(0, Math.floor(Math.min(y0, y1, y2)) - 1);
      const by1 = Math.min(localH - 1, Math.ceil(Math.max(y0, y1, y2)) + 1);
      const denom = (y1 - y2) * (x0 - x2) + (x2 - x1) * (y0 - y2);
      if (Math.abs(denom) < 1e-6) {
        for (let py = by0; py <= by1; py++) {
          for (let px = bx0; px <= bx1; px++) localMask[py * localW + px] = 1;
        }
        continue;
      }
      const invD = 1 / denom;
      for (let py = by0; py <= by1; py++) {
        const cy = py + 0.5;
        for (let px = bx0; px <= bx1; px++) {
          const cx = px + 0.5;
          const a = ((y1 - y2) * (cx - x2) + (x2 - x1) * (cy - y2)) * invD;
          const b = ((y2 - y0) * (cx - x2) + (x0 - x2) * (cy - y2)) * invD;
          if (a >= -0.25 && b >= -0.25 && 1 - a - b >= -0.25) localMask[py * localW + px] = 1;
        }
      }
    }
    for (let ly = 0; ly < localH; ly++) {
      const sy0 = srcY0 + ly * invScale;
      const sy1 = srcY0 + (ly + 1) * invScale;
      const dy = pl.dstY + ly;
      for (let lx = 0; lx < localW; lx++) {
        if (!localMask[ly * localW + lx]) continue;
        const sx0 = srcX0 + lx * invScale;
        const sx1 = srcX0 + (lx + 1) * invScale;
        const dx = pl.dstX + lx;
        const p = (dy * atlasSize + dx) * 4;
        mask[dy * atlasSize + dx] = 1;
        sampleBox(rawMaps.color, 4096, 4096, sx0, sy0, sx1, sy1, tmpC);
        outColor[p] = Math.round(tmpC[0]);
        outColor[p + 1] = Math.round(tmpC[1]);
        outColor[p + 2] = Math.round(tmpC[2]);
        sampleBox(rawMaps.normal, 4096, 4096, sx0, sy0, sx1, sy1, tmpN);
        outNormal[p] = Math.round(tmpN[0]);
        outNormal[p + 1] = Math.round(tmpN[1]);
        outNormal[p + 2] = Math.round(tmpN[2]);
        sampleBox(rawMaps.mr, 4096, 4096, sx0, sy0, sx1, sy1, tmpM);
        outMR[p] = 0;
        outMR[p + 1] = Math.round(tmpM[1]);
        outMR[p + 2] = Math.round(tmpM[2]);
      }
    }
  }
  uvAcc.setArray(newUv);
  dilateAtlas(outColor, mask, atlasSize, atlasSize, pad);
  dilateAtlas(outNormal, mask, atlasSize, atlasSize, pad);
  dilateAtlas(outMR, mask, atlasSize, atlasSize, pad);
  renormalizeNormalRgba(outNormal);

  console.log(
    `    [arch-bear] repacked ${charts.length} UV charts into ${atlasSize}x${atlasSize} (equiv ${Math.round(4096 * bestScale)}px source, ${(bestScale / 0.25).toFixed(2)}x density vs old 1K)`,
  );
  return {
    atlasSize,
    maps: { color: outColor, normal: outNormal, mr: outMR },
  };
}

/**
 * Khronos glTF hybrid KTX2 compression directly from lossless source images:
 * - baseColorTexture (sRGB): ETC1S + mipmaps
 * - normalTexture (linear): lanczos3 + per-pixel renormalization + UASTC + Zstd + RDO
 * - metallicRoughnessTexture (linear): zero unused R channel + UASTC + Zstd + RDO
 */
async function compressTexturesToKtx2(doc, opts, prebuiltRawAtlases = null) {
  const textures = doc.getRoot().listTextures();
  let encodedAny = false;
  let estVramBytes = 0;

  for (const texture of textures) {
    const srcImage = texture.getImage();
    if (!srcImage) continue;

    const slots = listTextureSlots(doc, texture);
    const isNormal = slots.includes('normalTexture');
    const isMR = slots.includes('metallicRoughnessTexture');
    const isLinearData = isNormal || isMR || slots.includes('occlusionTexture');
    const isColor = !isLinearData;

    const key = isNormal ? 'normal' : isMR ? 'mr' : 'color';
    const targetSize = isColor ? opts.colorTexMax : isNormal ? opts.normalTexMax : opts.mrTexMax;

    let rgba;
    let width;
    let height;
    if (prebuiltRawAtlases) {
      const srcSz = prebuiltRawAtlases.atlasSize;
      rgba = prebuiltRawAtlases.maps[key];
      width = height = srcSz;
      if (targetSize < srcSz) {
        const res = await sharp(rgba, { raw: { width: srcSz, height: srcSz, channels: 4 } })
          .resize(targetSize, targetSize, { kernel: sharp.kernel.lanczos3 })
          .raw()
          .toBuffer();
        rgba = new Uint8Array(res.buffer, res.byteOffset, res.byteLength);
        width = height = targetSize;
        if (isNormal) renormalizeNormalRgba(rgba);
        if (isMR) for (let i = 0; i < rgba.length; i += 4) rgba[i] = 0;
      }
    } else {
      const { data, info } = await sharp(srcImage)
        .resize(targetSize, targetSize, {
          fit: 'inside',
          withoutEnlargement: true,
          kernel: sharp.kernel.lanczos3,
        })
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      rgba = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
      width = info.width;
      height = info.height;
      if (isNormal) renormalizeNormalRgba(rgba);
      if (isMR) for (let i = 0; i < rgba.length; i += 4) rgba[i] = 0;
    }

    const imageDecoder = async () => ({ width, height, data: rgba });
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
          rdoQualityLevel: isNormal ? opts.normalRdoQuality ?? 2.2 : opts.mrRdoQuality ?? 2.0,
          isNormalMap: isNormal,
          isPerceptual: false,
          isSetKTX2SRGBTransferFunc: false,
          imageDecoder,
        };

    const ktx2Data = await encodeToKTX2(new Uint8Array(1), encodeOptions);

    texture.setImage(ktx2Data);
    texture.setMimeType('image/ktx2');
    encodedAny = true;

    const bytesPerPixel = isColor ? 0.5 : 1.0;
    estVramBytes += Math.round(width * height * bytesPerPixel * (4 / 3));

    const slotLabel = slots.join(',') || 'unassigned';
    const codecLabel = isColor
      ? `ETC1S-q${opts.etc1sQuality ?? 255}`
      : isNormal
        ? 'UASTC-normal-renorm'
        : 'UASTC-MR-R0';
    console.log(
      `    [ktx2] ${slotLabel}: ${width}x${height} (${codecLabel}) -> ${(ktx2Data.byteLength / 1024).toFixed(0)} KB`,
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

  await doc.transform(prune(), weld({ overwrite: false }));

  simplifyDocumentMeshes(doc, opts.targetTris, opts.maxError ?? 0.012);

  await doc.transform(prune(), dedup());

  let prebuiltAtlases = null;
  if (opts.repackArchUvSize) {
    prebuiltAtlases = await repackArchBearAtlases(doc, opts.repackArchUvSize, opts.repackArchUvPad ?? 4);
  }

  const estVramBytes = await compressTexturesToKtx2(doc, opts, prebuiltAtlases);

  await doc.transform(
    meshopt({
      encoder: MeshoptEncoder,
      level: 'high',
      quantizePosition: opts.quantizePosition ?? 13,
      quantizeTexcoord: opts.quantizeTexcoord ?? 12,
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

  console.log('=== 1. 构建桌面高清档（Set A：清孤岛 + LockBorder + 拱门熊UV重排 + 法线重单位化 + MR去噪）===');
  const desktopTree = await optimizeSingleAsset(io, {
    label: 'Desktop Tree',
    sourcePath: TREE_SOURCE_GLB,
    outputPath: path.join(PUBLIC_MODELS_DIR, 'happy-christmas.glb'),
    preProcess: exciseOldBearsAndRightBoxFromTree,
    targetTris: 360_000,
    maxError: 0.01,
    quantizePosition: 13,
    quantizeTexcoord: 12,
    colorTexMax: 4096,
    normalTexMax: 2048,
    mrTexMax: 1024,
    etc1sQuality: 255,
    normalRdoQuality: 2.4,
    mrRdoQuality: 2.0,
  });
  const desktopArch = await optimizeSingleAsset(io, {
    label: 'Desktop Arch Bear',
    sourcePath: ARCH_BEAR_SOURCE_GLB,
    outputPath: path.join(PUBLIC_MODELS_DIR, 'arch-bear.glb'),
    preProcess: extractOnlyArchBear,
    repackArchUvSize: 1024,
    repackArchUvPad: 4,
    targetTris: 18_000,
    maxError: 0.015,
    quantizePosition: 13,
    quantizeTexcoord: 12,
    colorTexMax: 1024,
    normalTexMax: 1024,
    mrTexMax: 512,
    etc1sQuality: 255,
    normalRdoQuality: 1.8,
    mrRdoQuality: 2.2,
  });
  const desktopGiant = await optimizeSingleAsset(io, {
    label: 'Desktop Giant Bear+Box',
    sourcePath: GIANT_BEAR_SOURCE_GLB,
    outputPath: path.join(PUBLIC_MODELS_DIR, 'giant-bear.glb'),
    targetTris: 75_000,
    maxError: 0.012,
    quantizePosition: 13,
    quantizeTexcoord: 12,
    colorTexMax: 2048,
    normalTexMax: 2048,
    mrTexMax: 1024,
    etc1sQuality: 255,
    normalRdoQuality: 2.2,
    mrRdoQuality: 2.0,
  });

  console.log('\n=== 2. 构建低内存保底轻快档（mobile：UV重排 + 清孤岛 + 法线重单位化 + 512/256 MR）===');
  const mobileTree = await optimizeSingleAsset(io, {
    label: 'Mobile Tree',
    sourcePath: TREE_SOURCE_GLB,
    outputPath: path.join(MOBILE_MODELS_DIR, 'happy-christmas.glb'),
    preProcess: exciseOldBearsAndRightBoxFromTree,
    targetTris: 120_000,
    maxError: 0.018,
    quantizePosition: 13,
    quantizeTexcoord: 12,
    colorTexMax: 2048,
    normalTexMax: 1024,
    mrTexMax: 512,
    etc1sQuality: 220,
    normalRdoQuality: 2.2,
    mrRdoQuality: 2.4,
  });
  const mobileArch = await optimizeSingleAsset(io, {
    label: 'Mobile Arch Bear',
    sourcePath: ARCH_BEAR_SOURCE_GLB,
    outputPath: path.join(MOBILE_MODELS_DIR, 'arch-bear.glb'),
    preProcess: extractOnlyArchBear,
    repackArchUvSize: 512,
    repackArchUvPad: 3,
    targetTris: 14_000,
    maxError: 0.02,
    quantizePosition: 13,
    quantizeTexcoord: 12,
    colorTexMax: 512,
    normalTexMax: 512,
    mrTexMax: 256,
    etc1sQuality: 220,
    normalRdoQuality: 2.2,
    mrRdoQuality: 2.4,
  });
  const mobileGiant = await optimizeSingleAsset(io, {
    label: 'Mobile Giant Bear+Box',
    sourcePath: GIANT_BEAR_SOURCE_GLB,
    outputPath: path.join(MOBILE_MODELS_DIR, 'giant-bear.glb'),
    targetTris: 30_000,
    maxError: 0.02,
    quantizePosition: 13,
    quantizeTexcoord: 12,
    colorTexMax: 1024,
    normalTexMax: 1024,
    mrTexMax: 512,
    etc1sQuality: 220,
    normalRdoQuality: 2.2,
    mrRdoQuality: 2.4,
  });

  const desktopMB = (desktopTree.outBytes + desktopArch.outBytes + desktopGiant.outBytes) / 1024 / 1024;
  const desktopVramMB = (desktopTree.estVramBytes + desktopArch.estVramBytes + desktopGiant.estVramBytes) / 1024 / 1024;
  const mobileMB = (mobileTree.outBytes + mobileArch.outBytes + mobileGiant.outBytes) / 1024 / 1024;
  const mobileVramMB = (mobileTree.estVramBytes + mobileArch.estVramBytes + mobileGiant.estVramBytes) / 1024 / 1024;
  console.log(
    `\n🎉 全部 6 个 KTX2 资产构建完成：` +
      `\n   桌面高清档 (Set A)：磁盘 ${desktopMB.toFixed(2)} MB | GPU 贴图显存约 ${desktopVramMB.toFixed(1)} MB` +
      `\n   低内存轻快档 (mobile)：磁盘 ${mobileMB.toFixed(2)} MB | GPU 贴图显存约 ${mobileVramMB.toFixed(1)} MB`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
