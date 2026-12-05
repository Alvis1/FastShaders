/* bench-driver — shared WebGPU measurement driver for the multi-pass
 * benches (bench-static, bench-microplane). Replaces the per-bench copies
 * of initRenderer / benchmarkOne / runBenchmark / results-popup / boot
 * wiring, which were ~220 verbatim-identical lines before extraction.
 *
 * The bench page owns everything scene-shaped (geometry, camera, material
 * class, sizing policy) plus its config/report text, and hands the driver
 * a spec:
 *   log             — makeLogger(...) instance. The bench installs the
 *                     error overlay + logger itself, BEFORE building its
 *                     scene, so scene-construction failures still surface.
 *   registry        — buildBenchRegistry(TSL, THREE) result. An entry may
 *                     carry `copies` (an integer > 1: the per-fetch texture
 *                     atoms); it is copied onto the result so bench-stats
 *                     prices ONE instance (marginalPoints ÷ copies).
 *   defaults        — settings defaults (wireSettings)
 *   settingsKey / pickerKey / defaultGroups — persistence namespaces
 *   render(renderer)          — exactly one render pass
 *   setInitialSize(renderer)  — idle sizing, called before renderer.init()
 *   extraInitLogs?            — strings logged 'ok' after the GPU line
 *   afterInit?(renderer)      — after successful boot (e.g. idle render)
 *   readConfig()    — returns cfg; MUST carry frames/passes/warmup/stride,
 *                     MAY carry duration (ms cap per shader's measurement
 *                     loop; absent = SHADER_TIME_BOX_MS). Whole cfg lands
 *                     verbatim in the export's metadata.config.
 *   beforeRun?(cfg, renderer) / afterRun?(cfg, renderer)
 *                   — snap to / restore from measurement state
 *   applyShader(shaderDef)    — build + assign the material; returns it
 *                     (driver disposes). A throw (bad TSL build) is logged
 *                     as FAIL and the shader is skipped.
 *   frameT(i, elapsedMs)      — value for the exported frames[].t axis
 *   onPair?({lo, hi, passesLo, passesHi}) — per lo/hi batch pair, for
 *                     bench-specific HUD extras (driver owns hud-ft)
 *   onResult(shaderDef, stats, out) — per-shader completion log line
 *                     (+ any state capture, e.g. the baseline ms)
 *   report          — { bench, tool, filename, popupTitle, notes,
 *                       subtitleSuffix?, resolution(cfg) → {width, height,
 *                       label} } — resolution drives the annotator's pixel
 *                       count, the metadata block, and the log/popup text
 *   gate            — { title, subtitle, buttonLabel } for createStartGate
 *
 * Measurement semantics: one render timed alone sizes every batch under
 * MAX_BATCH_MS (bench-timing), a time-boxed warmup, per-shader two-level
 * calibration, then interleaved lo/hi batches (ABAB) so thermal drift hits
 * both slope levels symmetrically instead of biasing one — for at most
 * SHADER_TIME_BOX_MS (or the bench's `duration`), never under MIN_PAIRS. */

import { WebGPURenderer } from 'three';
import {
  statsFromTwoLevelRun, annotateMarginalCost, exportResults, exportProfile, storeBenchResult,
} from './bench-stats.js';
import { createBenchTimer, CALIBRATE_TARGET_MS, MAX_BATCH_MS } from './bench-timing.js';
import {
  buildPicker, getSelectedIds, wireSettings,
  createStartGate, showDonePopup, currentHeadset,
} from './bench-ui.js';

/* How long one shader may hold the bench. A slow shader is the EASY one to
 * time — its price settles within a few pairs (on the Galaxy XR every heavy
 * shader was within 3% of its final price after 5 of 60) — while only a cheap
 * one needs many pairs, and a cheap one finishes its 60 well inside this box.
 * MicroPlane had no box at all: a sixteen-Voronoi shader ran ~6 minutes. A
 * bench's own `cfg.duration` (Static's) replaces it; MIN_PAIRS holds under
 * either, so a slow shader is never priced from two pairs. */
export const SHADER_TIME_BOX_MS = 6000;
export const MIN_PAIRS = 8;
/** Warmup is time-boxed too: five batches at the floor were five multi-second
 *  blocks on the heaviest shader before a single pair was measured. */
export const WARMUP_MAX_MS = 1000;
/** Hand the browser a frame after this much back-to-back GPU work, so a
 *  headset keeps drawing its view between batches instead of freezing. */
const YIELD_EVERY_MS = 50;

/** Next animation frame, or 50 ms when none comes (a hidden tab never runs rAF). */
function yieldFrame() {
  return new Promise(r => {
    const t = setTimeout(r, 50);
    requestAnimationFrame(() => { clearTimeout(t); r(); });
  });
}

// Falls back to the parent document when the iframe lookup misses —
// covers the case where the ShaderCarousel launcher has re-parented
// #controls / #hud / #shader-picker / #log into its sidebar by the time
// a click handler fires. See the matching comment in bench-inout/bench.js.
export const $ = id => {
  const el = document.getElementById(id);
  if (el) return el;
  if (window.parent !== window) {
    try { return window.parent.document.getElementById(id); } catch { /* cross-origin */ }
  }
  return null;
};

export function createBenchDriver(spec) {
  const { log, registry } = spec;

  let renderer, timer, gpuInfo = 'unknown', adapterInfo = null;
  let running = false;

  async function initRenderer() {
    log('Initializing WebGPU renderer…');
    renderer = new WebGPURenderer({
      canvas: $('canvas'),
      antialias: false,
      powerPreference: 'high-performance',
      trackTimestamp: true, // three degrades this to false when the adapter lacks 'timestamp-query'
    });
    renderer.setPixelRatio(1);
    spec.setInitialSize(renderer);
    await renderer.init();

    timer = createBenchTimer({
      renderer,
      renderFn: () => spec.render(renderer),
      log,
    });

    try {
      if (navigator.gpu) {
        const a = await navigator.gpu.requestAdapter();
        const i = a?.info;
        if (i) adapterInfo = { vendor: i.vendor, architecture: i.architecture, device: i.device, description: i.description };
        gpuInfo = [i?.vendor, i?.architecture, i?.device, i?.description]
          .filter(Boolean).join(' / ') || 'unknown';
      }
    } catch { /* no WebGPU adapter */ }
    log(`GPU: ${gpuInfo}`, 'ok');
    for (const line of spec.extraInitLogs ?? []) log(line, 'ok');

    spec.render(renderer);
    log('Ready', 'ok');
  }

  // ── Measurement loop ─────────────────────────────────────────────────────
  async function benchmarkOne(shaderDef, cfg) {
    let mat;
    try { mat = spec.applyShader(shaderDef); }
    catch (e) { log(`FAIL ${shaderDef.label}: ${e.message}`, 'err'); return null; }

    // Size every batch BEFORE any long one runs: one render's cost decides
    // how many passes fit MAX_BATCH_MS. The user's `passes` stays the minimum
    // for every shader cheap enough to take it under that ceiling.
    const ceiling = timer.batchCeiling(await timer.perRenderMs());

    // Warmup (compile + first-frame texture upload spikes), time-boxed.
    const warmStart = performance.now();
    for (let i = 0; i < cfg.warmup && running && (performance.now() - warmStart) < WARMUP_MAX_MS; i++) {
      await timer.measure(Math.min(cfg.passes, ceiling));
      await yieldFrame();
    }
    if (!running) { mat.dispose(); return null; }

    // Per-shader pass calibration: bench-timing bumps a cheap shader up until
    // each batch spans CALIBRATE_TARGET_MS, holds a slow one under the
    // ceiling, and returns the two slope levels (N and 2N).
    const { passesLo, passesHi } = await timer.calibrate(cfg.passes, ceiling);
    if (passesLo !== cfg.passes) {
      log(`  calibrated ${shaderDef.label} → ${passesLo}/${passesHi} passes per lo/hi batch`, 'info');
    }

    // Interleaved lo/hi batches (ABAB) so thermal drift hits both slope
    // levels symmetrically instead of biasing one.
    const frames = [];
    const loTotals = [], hiTotals = [];
    const durationCap = cfg.duration ?? SHADER_TIME_BOX_MS;
    const start = performance.now();
    let lastYield = start;
    let i = 0;
    while (i < cfg.frames && running && (i < MIN_PAIRS || (performance.now() - start) < durationCap)) {
      const lo = await timer.measure(passesLo);
      if (!running) break; // Stop lands between blocks, not after the pair
      const hi = await timer.measure(passesHi);
      loTotals.push(lo.totalMs);
      hiTotals.push(hi.totalMs);
      if ((i % cfg.stride) === 0) {
        const t = spec.frameT(i, performance.now() - start);
        frames.push({ t, passes: passesLo, totalMs: +lo.totalMs.toFixed(4), gpuMs: lo.gpuMs != null ? +lo.gpuMs.toFixed(4) : null, frameTime: +(lo.totalMs / passesLo).toFixed(4) });
        frames.push({ t, passes: passesHi, totalMs: +hi.totalMs.toFixed(4), gpuMs: hi.gpuMs != null ? +hi.gpuMs.toFixed(4) : null, frameTime: +(hi.totalMs / passesHi).toFixed(4) });
      }
      $('hud-ft').textContent = (hi.totalMs / passesHi).toFixed(4) + ' ms';
      spec.onPair?.({ lo, hi, passesLo, passesHi });
      i++;
      if (performance.now() - lastYield >= YIELD_EVERY_MS) {
        await yieldFrame();
        lastYield = performance.now();
      }
    }

    mat.dispose();
    return { frames, loTotals, hiTotals, passesLo, passesHi };
  }

  async function runBenchmark() {
    running = true;
    $('btn-start').disabled = true; $('btn-stop').disabled = false;

    const cfg = spec.readConfig();
    spec.beforeRun?.(cfg, renderer);

    // Honour the user's selection — baseline defaults on but is toggleable.
    // If unticked, the export's marginal-cost columns fall back to raw ms.
    const selectedIds = new Set(getSelectedIds(refs.pickList));
    const shaders = registry.filter(s => selectedIds.has(s.id) && !s.disabled);
    // If selected, baseline runs first so subsequent shaders can subtract.
    shaders.sort((a, b) => (a.id === 'ref_baseline' ? -1 : b.id === 'ref_baseline' ? 1 : 0));

    const res = spec.report.resolution(cfg);
    log(`Running ${shaders.length} shaders @ ${res.width}×${res.height}, ${cfg.passes} passes × ${cfg.frames} frames`);

    const results = [];
    for (let i = 0; i < shaders.length; i++) {
      if (!running) break;
      const s = shaders[i];
      $('hud-shader').textContent = s.label;
      $('hud-progress').textContent = `${i + 1}/${shaders.length}`;
      $('progress-bar').style.width = `${((i + 1) / shaders.length * 100).toFixed(1)}%`;
      $('hud-phase').textContent = 'measuring';
      log(`[${i + 1}/${shaders.length}] ${s.label}…`);

      const out = await benchmarkOne(s, cfg);
      if (!out || out.hiTotals.length < 2) {
        if (out) log(`  skipped ${s.label}: only ${out.hiTotals.length} measurement pair(s) — need ≥2`, 'warn');
        continue;
      }
      const stats = statsFromTwoLevelRun(out);
      $('hud-pts').textContent = stats.points;
      results.push({ id: s.id, label: s.label, category: s.category, ...(s.copies > 1 ? { copies: s.copies } : {}), stats, frames: out.frames });
      spec.onResult(s, stats, out);
    }

    spec.afterRun?.(cfg, renderer);

    $('hud-phase').textContent = 'done';
    $('progress-bar').style.width = '100%';
    log(`Complete: ${results.length} shaders`, 'ok');
    running = false;
    $('btn-start').disabled = false; $('btn-stop').disabled = true;

    showResultsPopup(results, cfg);
  }

  function showResultsPopup(results, cfg) {
    const res = spec.report.resolution(cfg);
    // Shared annotator (idempotent — exportResults runs it again): adds
    // marginalMs / marginalMsAtRef / marginalPoints from the slope-based
    // per-pass costs, normalized to the reference pixel count.
    annotateMarginalCost(results, { pixels: res.width * res.height });
    // Marginal ms is shown PER NODE, like the points beside it: a copies atom
    // (16 fetches) exports whole-shader marginalMs + `copies` in the CSV, but
    // its marginalPoints are already ÷ copies, so a whole-shader ms here read
    // 16× the price it sits next to.
    const rows = results.map(r => {
      const marginal = r.stats.marginalMsAtRef ?? r.stats.marginalMs;
      return {
        label: r.label,
        medianMs: r.stats.msPerPass ?? r.stats.medianFt,
        marginalMs: marginal == null ? marginal : marginal / (r.stats.copies ?? 1),
        points: r.stats.marginalPoints,
      };
    });

    const payload = {
      metadata: {
        schemaVersion: 2,
        bench: spec.report.bench,
        tool: spec.report.tool,
        resolution: res,
        date: new Date().toISOString(),
        userAgent: navigator.userAgent,
        // The headset the user named (bench-ui headset picker). The browser
        // cannot tell: a Galaxy XR, a Steam Frame and a Quest 3 all report the
        // same adapter, and the first two a desktop-Linux user agent.
        headset: currentHeadset(),
        gpu: gpuInfo,
        adapterInfo,
        timingMethod: timer.timingMethod,
        quantized: timer.quantized(),
        clockPinned: null,
        stereo: false,
        config: cfg,
        calibration: {
          targetMs: CALIBRATE_TARGET_MS, maxPasses: timer.maxPasses(), method: 'two-level slope',
          maxBatchMs: MAX_BATCH_MS, shaderTimeBoxMs: cfg.duration ?? SHADER_TIME_BOX_MS, minPairs: MIN_PAIRS,
        },
        notes: spec.report.notes,
      },
      shaders: results,
    };

    // Same-browser handoff: store the profile so a FastShaders tab on this
    // origin offers it with one click in the points box — no file needed.
    // Driver benches only (static/microplane price nodes; InOut never can).
    const stored = storeBenchResult(payload);

    showDonePopup({
      title: spec.report.popupTitle,
      subtitle: `${results.length} shaders @ ${res.width}×${res.height} on ${gpuInfo} (${timer.timingMethod}${spec.report.subtitleSuffix ?? ''})`,
      rows,
      hint: stored
        ? 'FastShaders on this browser now offers this run in its points box (one click). On another device: download the profile and drag it onto the points box.'
        : 'Download the profile and drag it onto the points box (cost bar) in FastShaders — it becomes this device’s measured profile.',
      downloadLabel: '⬇ Device profile (.json)',
      onDownload: () => exportProfile(payload, spec.report.filename),
      onDownloadResearch: () => exportResults(payload, spec.report.filename),
      onRunAgain: () => { gateApi.show(); },
    });
  }

  // ── Boot ─────────────────────────────────────────────────────────────────
  //
  // IMPORTANT: cache DOM refs and wire all event listeners + the picker
  // SYNCHRONOUSLY, *before* any `await` — createBenchDriver is called from
  // the bench module's top level, and the launcher (../index.html) moves
  // #hud / #controls / #shader-picker / #log out of the iframe into its
  // sidebar on the iframe's `load` event. Module execution finishes before
  // `load`, so cached refs taken now resolve correctly — and adopted nodes
  // keep their identity, so the cached references keep working after the
  // launcher re-parents them. If we queried `document.getElementById`
  // after an `await`, it would return null because the nodes no longer
  // live in the iframe's document.
  const refs = {
    pickList:     $('pick-list'),
    shaderPicker: $('shader-picker'),
    log:          $('log'),
    btnStart:     $('btn-start'),
    btnStop:      $('btn-stop'),
    btnShaders:   $('btn-shaders'),
    btnLog:       $('btn-log'),
    btnReset:     $('btn-reset'),
  };

  let gateApi;
  buildPicker(registry, refs.pickList, spec.pickerKey, spec.defaultGroups);
  const settings = wireSettings(spec.defaults, spec.settingsKey);

  refs.btnStart  .addEventListener('click', () => { gateApi?.hide(); runBenchmark(); });
  refs.btnStop   .addEventListener('click', () => { running = false; });
  refs.btnShaders.addEventListener('click', () => refs.shaderPicker.classList.toggle('visible'));
  refs.btnLog    .addEventListener('click', () => refs.log.classList.toggle('visible'));
  refs.btnReset  .addEventListener('click', () => { settings.reset(); log('Settings reset to defaults', 'ok'); });

  gateApi = createStartGate({
    title: spec.gate.title,
    subtitle: spec.gate.subtitle,
    buttonLabel: spec.gate.buttonLabel,
    headsetPicker: true,
    onStart: runBenchmark,
  });

  (async () => {
    try {
      await initRenderer();
      spec.afterInit?.(renderer);
      // Readiness flag for the launcher's "Benchmark this device" auto-start:
      // the parent polls this (same-origin) before clicking the gate, because
      // runBenchmark dereferences `renderer` and a click during init would
      // throw into the error overlay instead of starting the run.
      window.__benchReady = true;
    } catch (e) {
      log(`Init failed: ${e.message}`, 'err');
      console.error(e);
    }
  })();
}
