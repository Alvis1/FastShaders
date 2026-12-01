import { describe, expect, it } from 'vitest';
import { readObjModel } from '@/utils/objReader';
import { readGltfModel } from '@/utils/gltfReader';
import { parseGlbContainer } from '@/utils/glbContainer';
import { objPreviewMeshes, objToGlb, retargetObjMeshes } from './objToGlb';
import { makeNode } from '@/test-utils';
import type { AppNode } from '@/types';
import { bareObjArrays } from './builtinModelObj';

const CUBE = `# a cube, two objects
o Top
v -1 1 -1
v 1 1 -1
v 1 1 1
v -1 1 1
f 1 2 3 4
o Bottom
v -1 -1 -1
v 1 -1 -1
v 1 -1 1
v -1 -1 1
f 5 8 7 6
`;

function docOf(bytes: Uint8Array): Record<string, unknown> {
  const p = parseGlbContainer(bytes);
  if (!p.ok) throw new Error('not a glb');
  return JSON.parse(p.chunks.json) as Record<string, unknown>;
}

describe('readObjModel', () => {
  it('reads objects, fans faces and names them as OBJLoader does', () => {
    const r = readObjModel(CUBE);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.model.objects.map((o) => o.name)).toEqual(['Top', 'Bottom']);
    expect(r.model.objects[0].v.length).toBe(6); // a quad → two triangles
    expect(Array.from(r.model.objects[0].v)).toEqual([0, 1, 2, 0, 2, 3]);
    expect(r.model.hasVnLine).toBe(false);
  });

  it('renames the object made before any declaration (startObject)', () => {
    const r = readObjModel('g first\nv 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n');
    expect(r.ok && r.model.objects.map((o) => o.name)).toEqual(['first']);
  });

  it('reads negative indices, CRLF and line continuations', () => {
    const r = readObjModel('v 0 0 0\r\nv 1 0 0\r\nv 0 \\\n1 0\r\nf -3 -2 -1\r\n');
    expect(r.ok && Array.from(r.model.objects[0].v)).toEqual([0, 1, 2]);
  });

  it('skips line/point objects and empty declarations', () => {
    const r = readObjModel('o empty\no lines\nv 0 0 0\nv 1 0 0\nv 0 1 0\nl 1 2\nf 1 2 3\no tri\nf 1 2 3\n');
    expect(r.ok && r.model.objects.map((o) => o.name)).toEqual(['tri']);
  });

  it('refuses what OBJLoader would turn into NaN, never throwing', () => {
    for (const bad of [
      'v 0 0 0\nv 1 0 0\nv 0 1 0\nf 0 1 2\n', // index 0
      'v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 4\n', // past the end
      'v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 x\n',
      'v 0 0 nope\nv 1 0 0\nv 0 1 0\nf 1 2 3\n',
      'vn 0 0 1\nv 0 0 0\nv 1 0 0\nv 0 1 0\nf 1//1 2 3\n', // a corner without the face's vn
      '',
      'v 0 0 0\n',
    ]) {
      const r = readObjModel(bad);
      expect(r.ok).toBe(false);
    }
  });
});

describe('objToGlb', () => {
  it('writes a glb the trusted-side reader opens, one named mesh per object', () => {
    const r = objToGlb(CUBE, 'FastShaders test');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.names).toEqual(['Top', 'Bottom']);
    const read = readGltfModel(r.bytes, 'glb');
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.model.sceneMeshes.map((m) => m.name)).toEqual(['Top', 'Bottom']);
    expect(read.model.sceneMeshesWithUv0).toBe(2);
    expect(docOf(r.bytes).asset).toEqual({ version: '2.0', generator: 'FastShaders test' });
  });

  it('keeps the OBJ\'s own units and place', () => {
    const r = objToGlb('v 10 20 30\nv 12 20 30\nv 10 22 30\nf 1 2 3\n');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const acc = (docOf(r.bytes).accessors as { min?: number[]; max?: number[] }[])[0];
    expect(acc.min).toEqual([10, 20, 30]);
    expect(acc.max).toEqual([12, 22, 30]);
  });

  it('predicts the names GLTFLoader changes (sanitized, de-duplicated)', () => {
    const tri = 'v 0 0 0\nv 1 0 0\nv 0 1 0\n';
    const r = objToGlb(`${tri}o Cube.001\nf 1 2 3\no Twin\nf 1 2 3\no Twin\nf 1 2 3\n`);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const read = readGltfModel(r.bytes, 'glb');
    expect(read.ok && read.model.sceneMeshes.map((m) => m.name)).toEqual(['Cube001', 'Twin', 'Twin_1']);
  });

  it('draws a bare OBJ exactly as the bunny export does (weld, normals, winding, spherical uvs)', () => {
    // bareObjArrays is the preview frame's copy of the same steps (scaled to
    // 1.6); the converter keeps the file's own size — compare in that frame.
    const text = `${CUBE}`.replace(/^o .*$/gm, ''); // one object
    const a = bareObjArrays(text);
    const read = readObjModel(text);
    expect(a && read.ok).toBeTruthy();
    if (!a || !read.ok) return;
    const [m] = objPreviewMeshes(read.model);
    expect(m.indices.length).toBe(a.indices.length);
    expect(m.positions.length).toBe(a.positions.length);
    const scale = 1.6 / 2;
    for (let i = 0; i < m.positions.length; i++) expect(m.positions[i] * scale).toBeCloseTo(a.positions[i], 5);
    for (let i = 0; i < m.normals.length; i++) expect(m.normals[i]).toBeCloseTo(a.normals[i], 5);
    for (let i = 0; i < (m.uvs?.length ?? 0); i++) expect(m.uvs![i]).toBeCloseTo(a.uvs![i], 5);
    expect(Array.from(m.indices)).toEqual(Array.from(a.indices));
  });

  it('keeps authored uvs and normals', () => {
    const r = readObjModel('v 0 0 0\nv 1 0 0\nv 0 1 0\nvt 0.25 0.5\nvt 1 0\nvt 0 1\nvn 0 0 1\nf 1/1/1 2/2/1 3/3/1\n');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const [m] = objPreviewMeshes(r.model);
    expect(Array.from(m.uvs!)).toEqual([0.25, 0.5, 1, 0, 0, 1]);
    expect(Array.from(m.normals)).toEqual([0, 0, 1, 0, 0, 1, 0, 0, 1]);
  });

  it('refuses an unreadable OBJ with the reader\'s reason', () => {
    expect(objToGlb('v 0 0 0\nf 1 1 9\n')).toMatchObject({ ok: false, reason: 'bad-index' });
  });
});

describe('retargetObjMeshes', () => {
  const out = (targets: string[]): AppNode => {
    const n = makeNode('o', 'output');
    Object.assign(n.data as Record<string, unknown>, { meshTargets: targets });
    return n;
  };
  const targetsOf = (n: AppNode) => (n.data as { meshTargets?: string[] }).meshTargets;
  const loaded = (names: string[]) => names.map((name, node) => ({ name, node }));

  it('moves each targeted OBJ name to every loaded name of the objects carrying it', () => {
    const nodes = [out(['Cube.001', 'Twin'])];
    const r = retargetObjMeshes(nodes, ['Cube.001', 'Twin', 'Twin'], loaded(['Cube001', 'Twin', 'Twin_1']));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(targetsOf(r.nodes[0])).toEqual(['Cube001', 'Twin', 'Twin_1']);
    expect(r.renamed).toEqual([{ from: 'Cube.001', to: 'Cube001' }, { from: 'Twin', to: 'Twin_1' }]);
    expect(targetsOf(nodes[0])).toEqual(['Cube.001', 'Twin']); // never mutated
  });

  it('returns the same array when nothing a material targets moves', () => {
    const nodes = [out(['Plain'])];
    const r = retargetObjMeshes(nodes, ['Plain', 'Cube.001'], loaded(['Plain', 'Cube001']));
    expect(r.ok && r.nodes).toBe(nodes);
  });

  it('a name another object takes over is followed, not confused', () => {
    // "Cube 1" sanitizes to Cube_1 first, so the real Cube_1 loads as Cube_1_1.
    const r = retargetObjMeshes([out(['Cube_1'])], ['Cube 1', 'Cube_1'], loaded(['Cube_1', 'Cube_1_1']));
    expect(r.ok && targetsOf(r.nodes[0])).toEqual(['Cube_1_1']);
  });

  it('refuses when the new names would not fit one Output (MAX_PARTS)', () => {
    const names = Array.from({ length: 9 }, (_, i) => `m.${i}`);
    const objNames = names.flatMap((n) => [n, n]);
    const loadedNames = names.flatMap((n) => [n.replace('.', ''), `${n.replace('.', '')}_1`]);
    const r = retargetObjMeshes([out(names)], objNames, loaded(loadedNames));
    expect(r.ok).toBe(false);
  });
});
