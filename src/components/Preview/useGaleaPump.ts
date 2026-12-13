import { useEffect, useRef, useSyncExternalStore } from 'react';
import {
  configureGalea,
  disarmGalea,
  galeaArmIntent,
  getGaleaStatus,
  isGaleaActive,
  readGaleaValues,
  setGaleaAskSink,
  setGaleaWired,
  subscribeGalea,
  type GaleaStatus,
} from '@/utils/galeaSession';
import { applyGaleaViewAsk } from '@/utils/galeaViewEdit';
import { GALEA_OUTPUTS, galeaOutputOf, type GaleaDocSettings } from '@/utils/galeaOutputs';

/**
 * The pump's targets for a list of emitted uniform names: `[name, index into
 * the session's value array]`. A name that is not a Galea uniform is dropped,
 * so a caller's mistake can never post at somebody else's uniform.
 */
export function galeaPumpTargets(names: readonly string[]): Array<readonly [string, number]> {
  const targets: Array<readonly [string, number]> = [];
  for (const name of names) {
    const output = galeaOutputOf(name);
    if (output) targets.push([name, GALEA_OUTPUTS.indexOf(output)]);
  }
  return targets;
}

/**
 * The number posted for one reading. A non-finite one is 0, and under Range
 * 0–1 it is clamped HERE as well as in Rust: the canvas labels every Galea
 * wire 0…1 then, and that promise is this side's to keep.
 */
export function galeaPumpValue(raw: number, unit: boolean): number {
  if (!Number.isFinite(raw)) return 0;
  return unit ? Math.min(1, Math.max(0, raw)) : raw;
}

/**
 * Drive the Galea node's uniforms from the live stream session.
 *
 * The SESSION — the one arm path, the frames from Rust, where it connects —
 * lives in `utils/galeaSession.ts`. What lives HERE is what needs the
 * preview's context: the iframe to post into and the uniform names the
 * current shader declares. useSoundPump.ts is this hook's twin, and its three
 * rules hold here for the same reasons:
 *
 * 1. It posts `fs:uniform` DIRECTLY and never goes through the Uniforms
 *    overlay's handlers: those commit React state and write localStorage, and
 *    a stream-derived value must never be persisted.
 * 2. Targets come from the GENERATED CODE, not the graph: after a code-panel
 *    Apply every node id is fresh, but `galea1_alpha` still names its output.
 * 3. The session lives in the PARENT document, so it survives the iframe's
 *    rebuilds: a fresh document boots at 0 and the next frame overwrites it.
 *
 * This hook can never START a stream: `armGalea` is not imported here. It
 * reconfigures a running one when the node's settings change, zeroes the
 * uniforms when the stream stops, and disarms when the graph no longer holds
 * the node. It is also where the signal page's requests meet the graph: the
 * session hands each one to `applyGaleaViewAsk`, which edits the node as its
 * menu does — and the effect below then reconfigures the stream.
 */
export function useGaleaPump(opts: {
  iframeRef: React.RefObject<HTMLIFrameElement | null>;
  /**
   * Emitted Galea uniform names in the current shader (`galea1_alpha`, …). The
   * CALLER filters them: only it can tell an emitted uniform from a user
   * property that happens to carry the same name.
   */
  galeaUniformNames: string[];
  /** Does the graph hold a Galea node at all? */
  hasGaleaNode: boolean;
  /** The first Galea node's stored settings. */
  settings: GaleaDocSettings;
  /** Which of its outputs carry a wire, as a mask (`galeaWiredMask`). */
  wired: number;
}): { status: GaleaStatus; armed: boolean } {
  const { iframeRef, galeaUniformNames, hasGaleaNode, settings, wired } = opts;
  const status = useSyncExternalStore(subscribeGalea, getGaleaStatus, getGaleaStatus);

  // rAF-loop inputs live in refs, so the loop restarts only with `live`.
  // Each target is resolved ONCE per name list: [uniform name, value index].
  const targetsRef = useRef<Array<readonly [string, number]>>([]);
  const iframeRefRef = useRef(iframeRef);
  const unitRef = useRef(settings.range === 'unit');
  useEffect(() => {
    targetsRef.current = galeaPumpTargets(galeaUniformNames);
  }, [galeaUniformNames]);
  useEffect(() => { iframeRefRef.current = iframeRef; }, [iframeRef]);

  // A settings change reconfigures the RUNNING stream in place; with none
  // running this does nothing (configureGalea), so it is safe in an effect.
  useEffect(() => {
    unitRef.current = settings.range === 'unit';
    configureGalea(settings);
  }, [settings]);

  // The wired outputs, which the signal page shows locked on. Kept by the
  // session whether or not a stream runs; it too only reconfigures one.
  useEffect(() => {
    setGaleaWired(wired);
  }, [wired]);

  // The signal page's requests are written by the store-aware half (the
  // session module imports no store). Registered for as long as the preview
  // is mounted, which is as long as a settings change reaches a stream.
  useEffect(() => {
    setGaleaAskSink(applyGaleaViewAsk);
    return () => setGaleaAskSink(null);
  }, []);

  // The pump: only while values are arriving.
  const live = status === 'on';
  useEffect(() => {
    if (!live) return;
    let raf = 0;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const win = iframeRefRef.current.current?.contentWindow;
      if (!win) return;
      const values = readGaleaValues();
      const unit = unitRef.current;
      for (const [name, index] of targetsRef.current) {
        win.postMessage({ type: 'fs:uniform', name, value: galeaPumpValue(values[index], unit) }, '*');
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [live]);

  // Leaving the streaming state must ZERO the uniforms, or the shader holds the
  // last reading — which reads as "still connected" after disconnecting.
  const wasLiveRef = useRef(false);
  useEffect(() => {
    if (wasLiveRef.current && !live) {
      const win = iframeRefRef.current.current?.contentWindow;
      if (win) {
        for (const [name] of targetsRef.current) {
          win.postMessage({ type: 'fs:uniform', name, value: 0 }, '*');
        }
      }
    }
    wasLiveRef.current = live;
  }, [live]);

  // A stream with no node left to show or stop it is pure downside: the
  // headset keeps sending for a graph that has no light to turn it off with.
  // Gated on INTENT, so it also catches a start still on its way.
  useEffect(() => {
    if (!hasGaleaNode && galeaArmIntent()) disarmGalea();
  }, [hasGaleaNode]);

  return { status, armed: isGaleaActive(status) };
}
