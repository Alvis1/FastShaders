/**
 * The signal page's ONE way into the graph: edit the Galea node exactly as its
 * settings menu does — set one of its five document settings (EEG filter, EEG
 * region, EMG filter, smoothing, range) to a listed option, show and hide its
 * UNWIRED output sockets, choose the sensors its outputs are made from, give
 * one of five groups a frequency band of its own, or set the compensation of
 * electrode channels (a share of other signals mixed in before any filter).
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
 * It can do nothing else. It rechecks what it is handed, and writes nothing
 * when the graph holds no Galea node or the node already holds that choice —
 * so a repeated request leaves no undo entry behind. It touches no edge: a
 * wired socket keeps what the node held for it (`galeaValuesWithSockets`), so
 * the page can neither hide one nor remove a wire. It reads no address and
 * starts no stream: `armGalea` is not imported here (galeaSurfaces.test.ts).
 */
import { useAppStore } from '@/store/useAppStore';
import { getNodeValues } from '@/types';
import {
  GALEA_NODE_TYPE,
  galeaValuesWithBand,
  galeaValuesWithCompensation,
  galeaValuesWithSensors,
  galeaValuesWithSetting,
  galeaValuesWithSockets,
  galeaWiredMask,
  type GaleaNodeAsk,
} from './galeaOutputs';

export function applyGaleaViewAsk(ask: GaleaNodeAsk): void {
  const store = useAppStore.getState();
  const node = store.nodes.find((n) => n.data?.registryType === GALEA_NODE_TYPE);
  if (!node) return;
  const values = getNodeValues(node) as Record<string, string | number>;
  let next: Record<string, string | number> | null = null;
  if (ask.kind === 'setting') next = galeaValuesWithSetting(values, ask.field, ask.value);
  else if (ask.kind === 'sockets') next = galeaValuesWithSockets(values, ask.shown, galeaWiredMask(store.edges, node.id));
  else if (ask.kind === 'sensors') next = galeaValuesWithSensors(values, ask.off);
  else if (ask.kind === 'band') next = galeaValuesWithBand(values, ask.group, ask.band);
  else if (ask.kind === 'compensation') next = galeaValuesWithCompensation(values, ask.channels, ask.terms);
  if (next === null) return;
  store.updateNodeData(node.id, { values: next });
}
