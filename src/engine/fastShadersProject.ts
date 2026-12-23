import type { AppNode, AppEdge } from '@/types';
import type { DrawStroke } from '@/utils/drawings';
import type { Palette } from '@/utils/palettes';
import { safeJsonReviver } from '@/utils/safeJson';
import { bareGraph, isRenderableNode, isUsableEdge } from '@/utils/graphShape';

/**
 * Snapshot of FastShaders editor state embedded into a downloaded `.js` shader
 * so the file round-trips: external A-Frame / Three.js consumers see only a
 * plain TSL module (the snapshot lives in a leading block comment they
 * ignore), while dragging the same file back into FastShaders restores node
 * positions, groups, preview/iframe settings, and UI prefs.
 */
export interface FastShadersProject {
  version: 1;
  shaderName: string;
  selectedHeadsetId?: string;
  graph: { nodes: AppNode[]; edges: AppEdge[] };
  /** Board drawings (freehand ink) — visual-only, sanitized on import. */
  drawings?: DrawStroke[];
  /**
   * The shader's own colour palettes — visual-only, sanitized on import.
   *
   * Deliberately NO version bump: the parser below reads fields BY NAME and
   * ignores everything it doesn't know, so the field is safe in both
   * directions. An old file opened by a new build has no key and restores `[]`;
   * a new file opened by an OLD build parses fine, keeps its graph, and simply
   * never sees the palettes. Bumping `version` would instead make every older
   * build REJECT the whole block (`project.version !== 1` returns null) and
   * silently degrade a full project to a bare script import — losing node
   * positions, groups and prefs to gain nothing.
   */
  palettes?: Palette[];
  /**
   * Payload refs for Image nodes whose `values.imageB64` this block OMITS
   * (node id → `img1-<fnv>-<len36>`, the utils/imagePayloadRefs.ts format).
   * `applyProjectToStore` recovers each payload from the module's own `data:`
   * literals (engine/projectImageRefs.ts). ADDITIVE, no version bump. But an
   * OLD build (0.3.33 and older) reads pixels only from `imageB64`, so such a
   * block opens there with those images black. That is why nothing writes it
   * while EXPORT_IMAGE_REFS is false.
   */
  imageRefs?: Record<string, string>;
  preview: {
    geometry?: string;
    lighting?: string;
    subdivision?: number;
    bgColor?: string;
    playing?: boolean;
    uniformValues?: Record<string, number>;
    uniformBounds?: Record<string, unknown>;
    cameraPos?: { x: number; y: number; z: number } | null;
    rotation?: { x: number; y: number; z: number } | null;
  };
  ui: {
    nodeEditorBgColor?: string;
    codeEditorTheme?: 'vs' | 'vs-dark';
    costColorLow?: string;
    costColorHigh?: string;
  };
}

// Exported for the single-GLB contract's pin only (engine/glbShaderContract.ts
// restates them as FS_PROJECT_BEGIN/END, and the reader checks a GLB's project
// view against them); the writer still goes through embedProjectState.
export const BEGIN_MARKER = '/* FASTSHADERS_PROJECT_V1';
export const END_MARKER = 'END_FASTSHADERS_PROJECT */';

// Append a FastShaders project snapshot as a trailing block comment.
//
// Placed AFTER the shader code so anyone opening the file in an editor sees
// the actual TSL module first; the metadata sits at the bottom out of the
// way. JSON.stringify does not escape the comment terminator inside string
// values, so a node label containing it would close the comment early and
// corrupt the module. We replace any literal terminator with its
// JSON-equivalent unicode escape (*/); JSON.parse decodes that back on the
// receiving side, so the data round-trips losslessly while the comment
// terminator stays unique.
export function embedProjectState(scriptCode: string, project: FastShadersProject): string {
  const json = JSON.stringify(project, null, 2).replace(/\*\//g, '*\\u002F');
  const sep = scriptCode.endsWith('\n') ? '' : '\n';
  return `${scriptCode}${sep}\n${BEGIN_MARKER}\n${json}\n${END_MARKER}\n`;
}

/**
 * Find and parse a FastShaders project snapshot from arbitrary `.js` text.
 *
 * Returns the parsed project plus `stripped`, the original text with the
 * snapshot removed — that stripped form is what gets passed to `scriptToTSL`
 * so the resulting TSL doesn't carry the metadata comment.
 *
 * Returns null when no snapshot is present or it fails to parse (older format,
 * truncated file, malformed JSON) — callers should fall back to treating the
 * file as a plain TSL shader module.
 */
export function extractProjectState(
  text: string,
): { project: FastShadersProject; stripped: string } | null {
  const beginIdx = text.indexOf(BEGIN_MARKER);
  if (beginIdx < 0) return null;
  const endIdx = text.indexOf(END_MARKER, beginIdx + BEGIN_MARKER.length);
  if (endIdx < 0) return null;

  const jsonStart = beginIdx + BEGIN_MARKER.length;
  const json = text.slice(jsonStart, endIdx).trim();

  let project: FastShadersProject;
  try {
    project = JSON.parse(json, safeJsonReviver) as FastShadersProject;
  } catch {
    return null;
  }
  if (!project || project.version !== 1) return null;
  if (!project.graph || !Array.isArray(project.graph.nodes) || !Array.isArray(project.graph.edges)) {
    return null;
  }
  // Element-shape gate: applyProjectToStore dereferences `node.data` and
  // `edge.source`/`edge.target` before the graph reaches the store, so a
  // crafted block with null or data-less entries would throw mid-apply —
  // after the shader name and preview prefs were already written. Reject the
  // block here instead; the caller then degrades to importing the file as a
  // plain shader script.
  // `position` is part of the gate: React Flow's commit path dereferences
  // `node.position.x` unguarded and there is no error boundary above the
  // canvas, so a block carrying a node with a missing or non-finite position
  // blanks the app — after the shader name and preview prefs have already been
  // written. `isRenderableNode` is the shared statement of that shape; this
  // path REJECTS rather than repairs (the caller falls back to importing the
  // file as a plain shader script), because a foreign file has no claim on
  // being fixed up.
  const validNodes = project.graph.nodes.every(isRenderableNode);
  const validEdges = project.graph.edges.every(isUsableEdge);
  if (!validNodes || !validEdges) return null;
  // …and only the fields this app writes survive on them: React Flow spreads some
  // of the others onto the elements it draws (utils/graphShape.ts NODE_FIELDS).
  project.graph = { ...project.graph, ...bareGraph(project.graph.nodes, project.graph.edges) };

  const blockEnd = endIdx + END_MARKER.length;
  // Strip the block and any whitespace that bracketed it: leading newlines if
  // it sat at the top of an old-format file, trailing ones now that it lives
  // at the bottom.
  const stripped = (text.slice(0, beginIdx) + text.slice(blockEnd))
    .replace(/\s+$/, '\n')
    .replace(/^\s*\n/, '');
  return { project, stripped };
}
