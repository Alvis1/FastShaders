/**
 * The signal page's ONE way into the graph: set one of the Galea node's five
 * document settings (EEG filter, EEG region, EMG filter, smoothing, range) to
 * a listed option, exactly as the node's settings menu does.
 *
 * The page (src-tauri/src/galea_view.rs — a page in the web browser, served on
 * this computer only) asks through the running stream's channel, and
 * utils/galeaSession.ts has already read the request against the closed
 * vocabularies before it calls this. What this file adds is the store, which
 * the session module must not import: it finds the Galea node — the first in
 * array order, the singleton rule's own choice — and writes the one key
 * through `updateNodeData`, the menu's own write, so the change is one undo
 * entry, is saved with the shader, and reaches the running stream by the path
 * every node edit takes (the preview pump's `configureGalea`).
 *
 * It can do nothing else. It takes a setting's NAME and one of its OPTIONS,
 * rechecks both, and writes nothing when the graph holds no Galea node or the
 * node already holds that choice — so a repeated request leaves no undo entry
 * behind. It reads no address and starts no stream: `armGalea` is not imported
 * here (galeaSurfaces.test.ts).
 */
import { useAppStore } from '@/store/useAppStore';
import { getNodeValues } from '@/types';
import { GALEA_NODE_TYPE, galeaValuesWithSetting, type GaleaDocField } from './galeaOutputs';

export function applyGaleaViewSetting(field: GaleaDocField, value: string): void {
  const store = useAppStore.getState();
  const node = store.nodes.find((n) => n.data?.registryType === GALEA_NODE_TYPE);
  if (!node) return;
  const next = galeaValuesWithSetting(getNodeValues(node) as Record<string, string | number>, field, value);
  if (next === null) return;
  store.updateNodeData(node.id, { values: next });
}
