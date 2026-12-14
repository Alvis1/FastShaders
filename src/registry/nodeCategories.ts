import type { NodeCategory } from '@/types';

export interface CategoryInfo {
  id: NodeCategory;
  label: string;
}

export const CATEGORIES: CategoryInfo[] = [
  { id: 'input', label: 'Inputs' },
  { id: 'type', label: 'Types' },
  { id: 'arithmetic', label: 'Arithmetic' },
  { id: 'math', label: 'Math' },
  { id: 'interpolation', label: 'Interpolation' },
  { id: 'logic', label: 'Logic' },
  { id: 'vector', label: 'Vector' },
  { id: 'sdf', label: 'SDF' },
  { id: 'noise', label: 'Noise' },
  { id: 'dataviz', label: 'DataViz' },
  { id: 'texture', label: 'Textures' },
  { id: 'presets', label: 'Presets' },
  { id: 'presets2', label: 'Presets 2' },
  { id: 'unknown', label: 'Unknown' },
  { id: 'output', label: 'Output' },
];

/**
 * Nodes a palette tab lists BESIDE the nodes of its own category (owner,
 * 2026-12-14: "add the galea node to dataviz section"). The node's own
 * `category` does not change — it is still an Input, coloured and grouped as
 * one everywhere else (the Add-node menu, the overview, the comparison page);
 * only the content browser's tab shows it a second time. A LEAF: the
 * comparison page imports this module and must not reach the registry.
 */
export const ALSO_LISTED_IN: Readonly<Partial<Record<NodeCategory, readonly string[]>>> = {
  // The headset's signals are data to look at, as the DataViz nodes draw data.
  dataviz: ['galeaNode'],
};

/** True when the palette tab `category` lists this node: its own, or ALSO_LISTED_IN. */
export function listedInCategory(def: { type: string; category: NodeCategory }, category: NodeCategory): boolean {
  return def.category === category || (ALSO_LISTED_IN[category]?.includes(def.type) ?? false);
}
