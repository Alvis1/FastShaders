/**
 * The Galea node's ONE per-machine preference: the mains frequency the notch
 * filter removes. A LEAF.
 *
 * It is a fact about the ROOM the headset is in (50 Hz in Europe, 60 Hz in the
 * Americas), not about a shader — so it is a preference under `fs:galeaMains`
 * and deliberately not a key of `node.data.values`: a `.fastshader` made in
 * Riga and opened in Boston must not bring Riga's mains with it.
 *
 * Validated, never coerced: only the exact strings of `GALEA_MAINS` are read,
 * and anything else is the default (the first entry). Inventory:
 * docs/dev/storage-and-limits.md.
 */
import { GALEA_MAINS, decodeGaleaChoice, type GaleaMains } from './galeaOutputs';

export const GALEA_MAINS_KEY = 'fs:galeaMains';

/** The stored choice, or the default when absent, unreadable or unknown. */
export function readStoredGaleaMains(): GaleaMains {
  try {
    return decodeGaleaChoice(GALEA_MAINS, localStorage.getItem(GALEA_MAINS_KEY));
  } catch {
    return GALEA_MAINS[0];
  }
}

/** Store the choice. A storage failure (private mode, quota) is not an error:
 *  the session keeps the value for as long as the tab lives. */
export function writeStoredGaleaMains(value: GaleaMains): void {
  try {
    localStorage.setItem(GALEA_MAINS_KEY, decodeGaleaChoice(GALEA_MAINS, value));
  } catch {
    /* kept in memory only */
  }
}
