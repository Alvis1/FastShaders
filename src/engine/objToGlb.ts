/**
 * A dropped OBJ as ONE plain `.glb` — the mesh EXPORT's single-GLB path
 * (engine/exportSingleGlb.ts) packs when an OBJ is on screen (owner,
 * 2026-12-01: "when an obj is imported … make by default that it a glb").
 *
 * The file holds the geometry the PREVIEW DRAWS, not the raw OBJ corners:
 * each OBJLoader Mesh goes through the steps the preview's `fit-bounds`
 * regen path (tslToPreviewHTML.ts) runs on a dropped OBJ — weld by position
 * at its quantum, smooth area-weighted normals, the inside-out winding check,
 * the authored normals and uvs split back in (`splitByAuthored`), spherical
 * uvs with the seam split where the object has none. A glTF is drawn through
 * the PRESERVE path (regen:false), which keeps every one of those, so the
 * `.glb` dropped back into FastShaders shows what was exported, and the
 * shader reads the same `uv()` and normals in any page.
 *
 * Positions stay in the OBJ's own units and place (the preview's centring is
 * undone): a dropped model keeps its own size (keepScale), every other export
 * writes the model where its file put it, and fit-bounds centres a reload
 * anyway. uvs are written as three reads them (v up), exactly the values the
 * preview's `uv()` saw — the module's Image nodes keep their own orientation,
 * so the look is unchanged; only a plain glTF viewer, which shows no shader,
 * would read them upside down, and the file carries no material textures.
 *
 * NAMES. One node per OBJ object, carrying the object's name; the mesh itself
 * is unnamed, so GLTFLoader gives the Mesh the node's reserved name
 * (utils/gltfNaming.ts step 5). That is the OBJ name unless three's
 * sanitizer or its de-duplication changes it — and then the export
 * re-targets the shader's per-mesh Outputs at the new names
 * (`retargetObjMeshes`) and says so in its report.
 *
 * Pure and synchronous; reads only through utils/objReader.ts.
 */
import { buildGlbContainer, pad4 } from '@/utils/glbContainer';
import { readObjModel, type ObjModel, type ObjObject, type ObjReadRefusalReason } from '@/utils/objReader';
import { PREVIEW_FRAME_SIZE, sphericalUvs, splitUvSeam, vertexNormals, type MeshArrays } from './builtinModelObj';
import { materialTargetNames, outputMaterials } from '@/utils/outputMaterials';
import type { AppNode } from '@/types';

/** One converted mesh, positions back in the OBJ's units. */
export interface ObjGlbMesh extends MeshArrays {
  name: string;
}

export type ObjToGlbResult =
  | { ok: true; bytes: Uint8Array<ArrayBuffer>; names: string[] }
  | { ok: false; reason: ObjReadRefusalReason; line?: number };

/**
 * The OBJ's Meshes as the preview's fit-bounds draws them (see the header).
 */
export function objPreviewMeshes(model: ObjModel): ObjGlbMesh[] {
  const P = model.positions;

  // fit-bounds measures the union box of every Mesh's corners (OBJLoader's
  // geometry is non-indexed, so exactly the vertices a face uses).
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (const o of model.objects) {
    for (let j = 0; j < o.v.length; j++) {
      const p = o.v[j] * 3;
      for (let k = 0; k < 3; k++) {
        const x = P[p + k];
        if (x < lo[k]) lo[k] = x;
        if (x > hi[k]) hi[k] = x;
      }
    }
  }
  const center = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2];
  const longest = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) || 1;
  // `mergeByPosition(src, 1e4 * fitScale / s)` with s = 1 (keepScale).
  const precision = (1e4 * PREVIEW_FRAME_SIZE) / longest;

  return model.objects.map((o) => {
    const m = processObject(model, o, center, precision);
    // Back to the file's own place.
    for (let i = 0; i < m.positions.length; i += 3) {
      for (let k = 0; k < 3; k++) m.positions[i + k] = m.positions[i + k] + center[k];
    }
    return { name: o.name, ...m };
  });
}

/** One Mesh through fit-bounds' regen steps, in the centred frame. */
function processObject(model: ObjModel, o: ObjObject, center: number[], precision: number): MeshArrays {
  const P = model.positions;
  const corners = o.v.length;

  // mergeByPosition: corners welded on the quantised centred position, in
  // corner order (first occurrence keeps its exact value).
  const lookup = new Map<string, number>();
  const welded: number[] = [];
  const indices = new Uint32Array(corners);
  for (let j = 0; j < corners; j++) {
    const p = o.v[j] * 3;
    const x = Math.fround(P[p] - center[0]);
    const y = Math.fround(P[p + 1] - center[1]);
    const z = Math.fround(P[p + 2] - center[2]);
    const key = `${Math.round(x * precision)}_${Math.round(y * precision)}_${Math.round(z * precision)}`;
    let id = lookup.get(key);
    if (id === undefined) {
      id = welded.length / 3;
      lookup.set(key, id);
      welded.push(x, y, z);
    }
    indices[j] = id;
  }
  const wP = new Float32Array(welded);
  let wN = vertexNormals(wP, indices);

  // The winding check: the welded box's centre, ~200 sampled vertices.
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < wP.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      if (wP[i + k] < lo[k]) lo[k] = wP[i + k];
      if (wP[i + k] > hi[k]) hi[k] = wP[i + k];
    }
  }
  const c = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2];
  const count = wP.length / 3;
  const step = Math.max(1, Math.floor(count / 200));
  let inward = 0;
  let sampled = 0;
  for (let v = 0; v < count; v += step) {
    const dot =
      (wP[v * 3] - c[0]) * wN[v * 3] + (wP[v * 3 + 1] - c[1]) * wN[v * 3 + 1] + (wP[v * 3 + 2] - c[2]) * wN[v * 3 + 2];
    if (dot < 0) inward++;
    sampled++;
  }
  const flipped = sampled > 0 && inward * 2 > sampled;
  if (flipped) {
    for (let t = 0; t + 2 < indices.length; t += 3) {
      const b = indices[t + 1];
      indices[t + 1] = indices[t + 2];
      indices[t + 2] = b;
    }
    wN = vertexNormals(wP, indices);
  }

  let mesh: MeshArrays = { positions: wP, normals: wN, uvs: null, indices };
  const hadUv = o.hasUv;
  const hadNormal = model.hasVnLine;
  if (hadUv || hadNormal) mesh = splitByAuthored(model, o, mesh, flipped, hadUv, hadNormal);
  if (!hadUv) mesh = splitUvSeam({ ...mesh, uvs: sphericalUvs(mesh.positions, c) });
  return mesh;
}

/** OBJLoader's `addFaceNormal` for the triangle holding corner `j` (raw positions). */
function faceNormal(P: Float64Array, o: ObjObject, j: number): [number, number, number] {
  const t = j - (j % 3);
  const a = o.v[t] * 3, b = o.v[t + 1] * 3, cc = o.v[t + 2] * 3;
  const cbx = P[cc] - P[b], cby = P[cc + 1] - P[b + 1], cbz = P[cc + 2] - P[b + 2];
  const abx = P[a] - P[b], aby = P[a + 1] - P[b + 1], abz = P[a + 2] - P[b + 2];
  const nx = cby * abz - cbz * aby, ny = cbz * abx - cbx * abz, nz = cbx * aby - cby * abx;
  const len = Math.hypot(nx, ny, nz);
  return len > 0 ? [nx / len, ny / len, nz / len] : [0, 0, 0];
}

/**
 * fit-bounds' `splitByAuthored`: one vertex per distinct (welded position,
 * authored uv, authored normal), corner j of the weld being corner j of the
 * source except that a flipped triangle swapped corners 1 and 2.
 */
function splitByAuthored(
  model: ObjModel,
  o: ObjObject,
  welded: MeshArrays,
  flipped: boolean,
  hadUv: boolean,
  hadNormal: boolean,
): MeshArrays {
  const { positions: wP, normals: wN, indices: idx } = welded;
  const keyOf = new Map<string, number>();
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const out = new Uint32Array(idx.length);
  for (let j = 0; j < idx.length; j++) {
    let jj = j;
    if (flipped) {
      const r = j % 3;
      if (r === 1) jj = j + 1;
      else if (r === 2) jj = j - 1;
    }
    const w = idx[j];
    let u = 0;
    let v = 0;
    if (hadUv && o.vt[jj] >= 0) {
      u = Math.fround(model.uvs[o.vt[jj] * 2]);
      v = Math.fround(model.uvs[o.vt[jj] * 2 + 1]);
    }
    let nx: number, ny: number, nz: number;
    if (hadNormal) {
      if (o.vn[jj] >= 0) {
        const n = o.vn[jj] * 3;
        nx = Math.fround(model.normals[n]);
        ny = Math.fround(model.normals[n + 1]);
        nz = Math.fround(model.normals[n + 2]);
      } else {
        [nx, ny, nz] = faceNormal(model.positions, o, jj);
      }
    } else {
      nx = wN[w * 3];
      ny = wN[w * 3 + 1];
      nz = wN[w * 3 + 2];
    }
    const key = `${w}|${Math.round(u * 1e5)},${Math.round(v * 1e5)}|${Math.round(nx * 1e4)},${Math.round(ny * 1e4)},${Math.round(nz * 1e4)}`;
    let id = keyOf.get(key);
    if (id === undefined) {
      id = positions.length / 3;
      keyOf.set(key, id);
      positions.push(wP[w * 3], wP[w * 3 + 1], wP[w * 3 + 2]);
      normals.push(nx, ny, nz);
      uvs.push(u, v);
    }
    out[j] = id;
  }
  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    uvs: hadUv ? new Float32Array(uvs) : null,
    indices: out,
  };
}

// ── writing ───────────────────────────────────────────────────────────────────

const FLOAT = 5126;
const UNSIGNED_SHORT = 5123;
const UNSIGNED_INT = 5125;
const ARRAY_BUFFER = 34962;
const ELEMENT_ARRAY_BUFFER = 34963;

/** The meshes as one glTF 2.0 binary: one node + one single-primitive mesh each, no materials. */
export function writeMeshesGlb(meshes: readonly ObjGlbMesh[], generator?: string): Uint8Array<ArrayBuffer> {
  const views: { byteOffset: number; byteLength: number; target: number }[] = [];
  const accessors: Record<string, unknown>[] = [];
  const parts: Uint8Array[] = [];
  let offset = 0;
  const addView = (bytes: Uint8Array, target: number): number => {
    views.push({ byteOffset: offset, byteLength: bytes.length, target });
    parts.push(bytes);
    const padded = pad4(bytes.length);
    if (padded > bytes.length) parts.push(new Uint8Array(padded - bytes.length));
    offset += padded;
    return views.length - 1;
  };
  const addFloat = (a: Float32Array, size: 2 | 3, bounds: boolean): number => {
    const view = addView(new Uint8Array(a.buffer, a.byteOffset, a.byteLength), ARRAY_BUFFER);
    const acc: Record<string, unknown> = {
      bufferView: view,
      componentType: FLOAT,
      count: a.length / size,
      type: size === 3 ? 'VEC3' : 'VEC2',
    };
    if (bounds) {
      const min = [Infinity, Infinity, Infinity].slice(0, size);
      const max = [-Infinity, -Infinity, -Infinity].slice(0, size);
      for (let i = 0; i < a.length; i += size) {
        for (let k = 0; k < size; k++) {
          if (a[i + k] < min[k]) min[k] = a[i + k];
          if (a[i + k] > max[k]) max[k] = a[i + k];
        }
      }
      acc.min = min;
      acc.max = max;
    }
    accessors.push(acc);
    return accessors.length - 1;
  };

  const gltfMeshes: Record<string, unknown>[] = [];
  const nodes: Record<string, unknown>[] = [];
  meshes.forEach((m, i) => {
    const attributes: Record<string, number> = {
      POSITION: addFloat(m.positions, 3, true),
      NORMAL: addFloat(m.normals, 3, false),
    };
    if (m.uvs) attributes.TEXCOORD_0 = addFloat(m.uvs, 2, false);
    const vertexCount = m.positions.length / 3;
    const small = vertexCount < 65536;
    const idx = small ? Uint16Array.from(m.indices) : m.indices;
    const view = addView(new Uint8Array(idx.buffer, idx.byteOffset, idx.byteLength), ELEMENT_ARRAY_BUFFER);
    accessors.push({ bufferView: view, componentType: small ? UNSIGNED_SHORT : UNSIGNED_INT, count: m.indices.length, type: 'SCALAR' });
    gltfMeshes.push({ primitives: [{ attributes, indices: accessors.length - 1, mode: 4 }] });
    nodes.push(m.name ? { name: m.name, mesh: i } : { mesh: i });
  });

  const bin = new Uint8Array(offset);
  let at = 0;
  for (const p of parts) {
    bin.set(p, at);
    at += p.length;
  }
  const doc = {
    asset: { version: '2.0', ...(generator ? { generator } : {}) },
    scene: 0,
    scenes: [{ nodes: nodes.map((_, i) => i) }],
    nodes,
    meshes: gltfMeshes,
    accessors,
    bufferViews: views.map((v) => ({ buffer: 0, ...v })),
    buffers: [{ byteLength: bin.length }],
  };
  return buildGlbContainer(JSON.stringify(doc), bin);
}

/** An OBJ's text as one `.glb` of what the preview draws (see the header). Never throws. */
export function objToGlb(text: string, generator?: string): ObjToGlbResult {
  const read = readObjModel(text);
  if (!read.ok) return { ok: false, reason: read.refusal.reason, ...(read.refusal.line ? { line: read.refusal.line } : {}) };
  try {
    const meshes = objPreviewMeshes(read.model);
    return { ok: true, bytes: writeMeshesGlb(meshes, generator), names: meshes.map((m) => m.name) };
  } catch {
    // An allocation past what the reader's caps foresaw, or the u32 length.
    return { ok: false, reason: 'too-complex' };
  }
}

/** One OBJ object the `.glb` names differently, which a material targeted. */
export interface ObjMeshRename {
  from: string;
  to: string;
}

export type ObjRetarget =
  | { ok: true; nodes: AppNode[]; renamed: ObjMeshRename[] }
  | { ok: false; name: string; renamed: string };

/**
 * The export graph's per-mesh Outputs RE-TARGETED at the names GLTFLoader
 * gives the converted file's meshes. The module's `parts` name meshes as
 * OBJLoader does (`Cube.001`), the `.glb`'s are GLTFLoader's (sanitized
 * `Cube001`; a second `Twin` becomes `Twin_1`), so each targeted OBJ name
 * becomes the loaded name of EVERY object that carried it — the caller then
 * regenerates the module from these nodes.
 *
 * `objNames[i]` is node i's OBJ name, `loaded` the reader's predicted Meshes
 * of the file. Returns the SAME array when no target moves. Refuses (the
 * first mesh that would lose or gain a material) when re-targeting cannot
 * keep every Output shading exactly the objects it shaded: a folded node
 * with several materials, more names than an Output holds (`MAX_PARTS`), or
 * an untargeted object the loader hands a targeted name.
 */
export function retargetObjMeshes(
  nodes: AppNode[],
  objNames: readonly string[],
  loaded: readonly { name: string; node: number }[],
): ObjRetarget {
  const loadedName: string[] = objNames.map(() => '');
  const seen = new Set<number>();
  for (const m of loaded) {
    if (m.node >= 0 && m.node < objNames.length && !seen.has(m.node)) {
      seen.add(m.node);
      loadedName[m.node] = m.name;
    }
  }
  const changed = objNames.some((n, i) => n !== loadedName[i]);
  if (!changed) return { ok: true, nodes, renamed: [] };

  const renamed: ObjMeshRename[] = [];
  let out: AppNode[] | null = null;
  for (let k = 0; k < nodes.length; k++) {
    const n = nodes[k];
    const mats = outputMaterials(n);
    if (mats.length === 0) continue;
    const old = materialTargetNames(mats[0]);
    // Which objects this Output shades in the preview (OBJ names) …
    const before = objNames.map((name) => old.includes(name));
    if (mats.length > 1 && mats.slice(1).some((m) => materialTargetNames(m).length > 0)) {
      const i = before.findIndex(Boolean);
      return { ok: false, name: i >= 0 ? objNames[i] : old[0] ?? '', renamed: i >= 0 ? loadedName[i] : '' };
    }
    if (old.length === 0) continue;
    const next: string[] = [];
    for (const t of old) {
      const owners = objNames.flatMap((name, i) => (name === t ? [i] : []));
      // A target naming no object here stays as it was (dormant, as in the preview).
      if (owners.length === 0 && !next.includes(t)) next.push(t);
      for (const i of owners) {
        if (!next.includes(loadedName[i])) next.push(loadedName[i]);
        const to = loadedName[i];
        if (to !== t && !renamed.some((r) => r.from === t && r.to === to)) renamed.push({ from: t, to });
      }
    }
    const same = next.length === old.length && next.every((x, j) => x === old[j]);
    let node = n;
    if (!same) {
      // The legacy single `meshTarget` goes: the list now says everything.
      const { meshTarget: _legacy, ...data } = n.data as Record<string, unknown>;
      void _legacy;
      node = { ...n, data: { ...data, meshTargets: next } } as unknown as AppNode;
    }
    // … and in the .glb, by the loaded names: the same objects, or refuse.
    const now = materialTargetNames(outputMaterials(node)[0]);
    const after = loadedName.map((name) => now.includes(name));
    const lost = before.findIndex((b, i) => b !== after[i]);
    if (lost >= 0) return { ok: false, name: objNames[lost], renamed: loadedName[lost] };
    if (!same) {
      out ??= nodes.slice();
      out[k] = node;
    }
  }
  return { ok: true, nodes: out ?? nodes, renamed };
}
