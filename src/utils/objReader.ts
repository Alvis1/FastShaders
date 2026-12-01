/**
 * THE trusted-side OBJ reader — the FOURTH documented exception to "model
 * bytes are never parsed on the trusted side" (CLAUDE.md, Dropped models),
 * beside the two JSON-header readers in previewMesh.ts, utils/gltfReader.ts
 * and utils/splatSniff.ts. It exists for ONE caller: EXPORT's `.glb` of a
 * dropped OBJ (engine/objToGlb.ts), which must write the mesh the preview
 * shows into a glTF the repacker can carry.
 *
 * Like gltfReader it is STRICTER than the loader it mirrors (three r184's
 * OBJLoader) and NEVER throws: a value OBJLoader would turn into NaN (an index
 * of 0, `abc`, one past the end, a face whose corners disagree about carrying
 * a normal) refuses the file instead, every count is capped before anything
 * is allocated for it, nothing is resolved (`mtllib`/`usemtl` are skipped)
 * and the report is plain numbers and the object names.
 *
 * WHAT IS MIRRORED, from OBJLoader.js r184:
 *   - `\r\n` → `\n`, a backslash-newline joins two lines, each line
 *     `trimStart`ed, `#` comments skipped;
 *   - `v x y z [r g b]` (colours are read past and dropped: the preview's
 *     regen path drops the colour attribute too), `vn`, `vt u v`;
 *   - `f` fanned from its first corner (`v`, `v/vt`, `v//vn`, `v/vt/vn`,
 *     negative indices relative to the count so far);
 *   - `o name` / `g name` (`/^[og]\s*(.+)?/`) start an object — renaming the
 *     current one while no `o`/`g` has been read yet (`startObject`);
 *   - an object holding an `l` or `p` line is a line/point object, not a Mesh;
 *     one with no geometry is no object at all;
 *   - a corner without a `vn` gets its face's flat normal (`addFaceNormal`),
 *     one without a `vt` gets (0, 0) (`addDefaultUV`), and an object carries
 *     uvs only when some face of it gave one (`hasUVIndices`).
 */

/** Hard limits, checked BEFORE the arrays they would grow. */
export const OBJ_READ_CAPS = {
  /** `v`/`vt`/`vn` records, each. */
  records: 8_000_000,
  /** Triangles after fanning, over the whole file. */
  triangles: 4_000_000,
  /** Objects (`o`/`g`) that end up holding faces. */
  objects: 4096,
  /** One object name, in UTF-16 code units. */
  nameLength: 256,
} as const;

export type ObjReadRefusalReason = 'no-faces' | 'bad-number' | 'bad-index' | 'too-complex';

export interface ObjReadRefusal {
  reason: ObjReadRefusalReason;
  /** 1-based line number the reader stopped on, when there is one. */
  line?: number;
}

/** One OBJLoader Mesh: its triangles' corners, as indices into the file's lists. */
export interface ObjObject {
  /** The object's name as OBJLoader gives its Mesh (`mesh.name`), '' for none. */
  name: string;
  /** Per corner (3 per triangle): the `v` index, 0-based. */
  v: Int32Array;
  /** Per corner: the `vt` index, or -1 (OBJLoader's (0, 0)). */
  vt: Int32Array;
  /** Per corner: the `vn` index, or -1 (the face's flat normal). */
  vn: Int32Array;
  /** Some face of this object gave a `vt` (OBJLoader's `hasUVIndices`). */
  hasUv: boolean;
}

export interface ObjModel {
  positions: Float64Array;
  normals: Float64Array;
  uvs: Float64Array;
  /** Mesh objects in file order (line/point objects and empty ones left out). */
  objects: ObjObject[];
  /**
   * The file has a `vn` line — the preview's test (tslToPreviewHTML.ts drops
   * OBJLoader's invented normals from a file with none), so this, not a
   * per-object flag, decides whether the corners' normals count as AUTHORED.
   */
  hasVnLine: boolean;
}

export type ObjReadResult = { ok: true; model: ObjModel } | { ok: false; refusal: ObjReadRefusal };

const OBJECT_RE = /^[og]\s*(.+)?/;
const INT_RE = /^[+-]?\d+$/;
/** The preview's own test for "this file carries normals" (tslToPreviewHTML.ts). */
const VN_LINE_RE = /^[ \t]*vn[ \t]/m;

class Refused {
  constructor(readonly refusal: ObjReadRefusal) {}
}

/** A growable typed list: OBJ counts are unknown until the end of the file. */
class Grow {
  private buf: Float64Array;
  length = 0;
  constructor(cap = 1024) {
    this.buf = new Float64Array(cap);
  }
  push(x: number): void {
    if (this.length === this.buf.length) {
      const next = new Float64Array(this.buf.length * 2);
      next.set(this.buf);
      this.buf = next;
    }
    this.buf[this.length++] = x;
  }
  done(): Float64Array {
    return this.buf.slice(0, this.length);
  }
}

class GrowInt {
  private buf: Int32Array;
  length = 0;
  constructor(cap = 1024) {
    this.buf = new Int32Array(cap);
  }
  push(x: number): void {
    if (this.length === this.buf.length) {
      const next = new Int32Array(this.buf.length * 2);
      next.set(this.buf);
      this.buf = next;
    }
    this.buf[this.length++] = x;
  }
  done(): Int32Array {
    return this.buf.slice(0, this.length);
  }
}

interface Building {
  name: string;
  fromDeclaration: boolean;
  v: GrowInt;
  vt: GrowInt;
  vn: GrowInt;
  hasUv: boolean;
  /** An `l` or `p` line made it a line/point object (OBJLoader's geometry.type). */
  notMesh: boolean;
  /** Any geometry at all — faces, lines or points (OBJLoader's vertices.length). */
  used: boolean;
}

const newObject = (name: string, fromDeclaration: boolean): Building => ({
  name,
  fromDeclaration,
  v: new GrowInt(),
  vt: new GrowInt(),
  vn: new GrowInt(),
  hasUv: false,
  notMesh: false,
  used: false,
});

/** A finite number, or a refusal (OBJLoader's parseFloat would hand on NaN). */
function num(s: string | undefined, line: number): number {
  const x = s === undefined ? NaN : Number(s);
  if (!Number.isFinite(x)) throw new Refused({ reason: 'bad-number', line });
  return x;
}

/** A 1-based (or negative, relative) index into a list of `count` records → 0-based. */
function index(s: string, count: number, line: number): number {
  if (!INT_RE.test(s)) throw new Refused({ reason: 'bad-index', line });
  const i = Number(s);
  const z = i > 0 ? i - 1 : i < 0 ? count + i : -1;
  if (!(z >= 0 && z < count)) throw new Refused({ reason: 'bad-index', line });
  return z;
}

/** Read an OBJ's text. Pure, never throws. */
export function readObjModel(source: string): ObjReadResult {
  try {
    return { ok: true, model: read(source) };
  } catch (e) {
    if (e instanceof Refused) return { ok: false, refusal: e.refusal };
    // A RangeError from an allocation the caps did not foresee, say.
    return { ok: false, refusal: { reason: 'too-complex' } };
  }
}

function read(source: string): ObjModel {
  let text = source;
  if (text.indexOf('\r\n') !== -1) text = text.replace(/\r\n/g, '\n');
  if (text.indexOf('\\\n') !== -1) text = text.replace(/\\\n/g, '');
  const hasVnLine = VN_LINE_RE.test(text);

  const positions = new Grow();
  const normals = new Grow();
  const uvs = new Grow();
  const objects: Building[] = [];
  let current = newObject('', false);
  objects.push(current);
  let triangles = 0;

  const lines = text.split('\n');
  for (let li = 0; li < lines.length; li++) {
    const lineNo = li + 1;
    const line = lines[li].trimStart();
    if (line.length === 0) continue;
    const c = line.charAt(0);
    if (c === '#') continue;

    if (c === 'v') {
      const data = line.split(/\s+/);
      const kind = data[0];
      if (kind === 'v' || kind === 'vn' || kind === 'vt') {
        const list = kind === 'v' ? positions : kind === 'vn' ? normals : uvs;
        const width = kind === 'vt' ? 2 : 3;
        if (list.length / width >= OBJ_READ_CAPS.records) throw new Refused({ reason: 'too-complex', line: lineNo });
        for (let k = 1; k <= width; k++) list.push(num(data[k], lineNo));
      }
      continue;
    }

    if (c === 'f') {
      const corners = line.slice(1).trim().split(/\s+/).filter((s) => s.length > 0);
      if (corners.length < 3) {
        // OBJLoader draws nothing for one or two corners; neither does this.
        continue;
      }
      const vCount = positions.length / 3;
      const vtCount = uvs.length / 2;
      const vnCount = normals.length / 3;
      const parsed = corners.map((corner) => corner.split('/'));
      // OBJLoader asks the FIRST corner whether the face carries a vt / vn and
      // reads the others the same way, so a corner that lacks one there would
      // be NaN — refused instead.
      const withUv = parsed[0][1] !== undefined && parsed[0][1] !== '';
      const withVn = parsed[0][2] !== undefined && parsed[0][2] !== '';
      const vi: number[] = [];
      const ti: number[] = [];
      const ni: number[] = [];
      for (const p of parsed) {
        vi.push(index(p[0], vCount, lineNo));
        ti.push(withUv ? index(p[1] ?? '', vtCount, lineNo) : -1);
        ni.push(withVn ? index(p[2] ?? '', vnCount, lineNo) : -1);
      }
      triangles += vi.length - 2;
      if (triangles > OBJ_READ_CAPS.triangles) throw new Refused({ reason: 'too-complex', line: lineNo });
      for (let k = 1; k + 1 < vi.length; k++) {
        for (const j of [0, k, k + 1]) {
          current.v.push(vi[j]);
          current.vt.push(ti[j]);
          current.vn.push(ni[j]);
        }
      }
      if (withUv) current.hasUv = true;
      current.used = true;
      continue;
    }

    if (c === 'l' || c === 'p') {
      // A line or point object: OBJLoader builds LineSegments / Points for the
      // WHOLE object, faces included, and fit-bounds bakes only Meshes.
      current.notMesh = true;
      current.used = true;
      continue;
    }

    const m = OBJECT_RE.exec(line);
    if (m) {
      const name = (m[1] ?? '').trim();
      if (name.length > OBJ_READ_CAPS.nameLength) throw new Refused({ reason: 'too-complex', line: lineNo });
      if (!current.fromDeclaration) {
        // OBJLoader's `startObject`: the object made before any o/g line takes
        // the first declaration's name rather than starting another one.
        current.name = name;
        current.fromDeclaration = true;
      } else {
        current = newObject(name, true);
        objects.push(current);
        if (objects.length > OBJ_READ_CAPS.objects * 4) throw new Refused({ reason: 'too-complex', line: lineNo });
      }
    }
    // usemtl, mtllib, s, usemap, anything else: no geometry, nothing to read.
  }

  const meshes: ObjObject[] = [];
  for (const o of objects) {
    if (!o.used || o.notMesh || o.v.length === 0) continue;
    meshes.push({ name: o.name, v: o.v.done(), vt: o.vt.done(), vn: o.vn.done(), hasUv: o.hasUv });
    if (meshes.length > OBJ_READ_CAPS.objects) throw new Refused({ reason: 'too-complex' });
  }
  if (meshes.length === 0) throw new Refused({ reason: 'no-faces' });
  return { positions: positions.done(), normals: normals.done(), uvs: uvs.done(), objects: meshes, hasVnLine };
}
