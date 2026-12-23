import { useCallback } from 'react';
import { useStoreApi, useUpdateNodeInternals } from '@xyflow/react';

/** The ids asked for in this task, per React Flow store (one per canvas). Keyed
 *  on the store's `getState`, because `useStoreApi` hands every component an
 *  object of its own. */
const pendingByStore = new WeakMap<object, Set<string>>();

/**
 * `useUpdateNodeInternals`, with every call of one task sent as ONE.
 *
 * Each card re-measures its sockets when it mounts, and React Flow turns every
 * call into an animation-frame callback of its own with a store write and a pass
 * over all nodes. N cards mounting together (a file opened, a paste, an undo, an
 * Apply) cost N passes. Opening 300 nodes in Chrome took 2.2 s of processor time
 * and 600 took 8.5 s; with one pass it is 0.5 s and 1.0 s (measured 2026-12-23).
 */
export function useRemeasureNode(): (id: string) => void {
  const key = useStoreApi().getState;
  const update = useUpdateNodeInternals();
  return useCallback((id: string) => {
    const waiting = pendingByStore.get(key);
    if (waiting) {
      waiting.add(id);
      return;
    }
    const ids = new Set([id]);
    pendingByStore.set(key, ids);
    queueMicrotask(() => {
      pendingByStore.delete(key);
      update([...ids]);
    });
  }, [key, update]);
}
