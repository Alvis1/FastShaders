import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { placePopover } from '@/components/inputs/colorPickerModel';
import { useAppStore } from '@/store/useAppStore';
import { t, portLabel, type Language } from '@/i18n';
import { getNodeValues } from '@/types';
import { fillTemplate } from '@/utils/fillTemplate';
import { asOneHistoryEntry } from '@/utils/historyGesture';
import {
  GALEA_DEFAULT_SHOWN,
  GALEA_EEG_FILTERS,
  GALEA_EEG_REGIONS,
  GALEA_EMG_MODES,
  GALEA_GROUPS,
  GALEA_MAINS,
  GALEA_OUTPUT_LABELS,
  GALEA_RANGES,
  GALEA_SMOOTHINGS,
  GALEA_SOURCES,
  GALEA_VALUE_KEYS,
  GALEA_BAND_GROUPS,
  GALEA_BAND_PRESETS,
  encodeGaleaShown,
  galeaBandRange,
  galeaDrawnOutputs,
  galeaHzText,
  readGaleaSettings,
  readGaleaShown,
  withGaleaChoice as withChoice,
  type GaleaBand,
  type GaleaBandGroup,
  type GaleaGroupId,
  type GaleaOutput,
} from '@/utils/galeaOutputs';
import {
  GALEA_IP_MAX_LENGTH,
  galeaAvailable,
  galeaIpUsable,
  getGaleaInfo,
  getGaleaIp,
  getGaleaMains,
  getGaleaSource,
  getGaleaStatus,
  isGaleaActive,
  openGaleaView,
  setGaleaIp,
  setGaleaMains,
  setGaleaSource,
  subscribeGalea,
} from '@/utils/galeaSession';
import { isEvalMode } from '@/eval/evalArm';
import { galeaOnMac, galeaStateLabel, galeaStatusHint } from '@/utils/galeaStatusMessage';
import { rowStyle, labelStyle, checkStyle, hintStyle, fieldStyle } from './menuShared';
import { NODE_REGISTRY } from '@/registry/nodeRegistry';
import { isAtDefaultValues, resetNodeValues } from '@/utils/resetNodeValues';

/**
 * The Galea node's settings, as compact as the choices allow:
 *
 *   Source [Galea ▾]  IP [            ]        (desktop app only)
 *   Streaming · 250 packets/s · battery 82 %     [Signals…]
 *   EEG    2 of 6 [▾] [1–40 Hz + blink removal ▾] [All ▾]
 *   EMG    1 of 7 [▾] [20–120 Hz envelope ▾]
 *   EOG    0 of 3 [▾]  10 Hz low-pass
 *   EDA    1 of 2 [▾]  3 Hz low-pass
 *   Pulse  1 of 3 [▾]  0.5–4 Hz
 *   Motion 0 of 1 [▾]
 *   Mains [50 Hz ▾]  Smoothing [Off ▾]  Range [0–1 ▾]
 *
 * The hertz printed are each group's band IN FORCE: its own, or — as
 * `Custom: 2–30 Hz`, the signal page's words — the one chosen on the signal
 * page (`readGaleaBand`, saved with the shader since 2026-12-13). The menu only
 * shows a chosen band; it is chosen on the page.
 *
 * TWO kinds of setting live here, and they are stored in two different places:
 *
 * - The DOCUMENT's: which outputs the node shows, each group's filter, the EEG
 *   region, smoothing and range. They are `node.data.values` — undoable, saved,
 *   portable — written as plain strings and read back through an enum decoder
 *   (`readGaleaSettings`): an unknown string is the default. The default itself
 *   is stored as an ABSENT key, so a node set back to its defaults is the node
 *   that was never touched.
 * - The SESSION's: Source and IP. They say WHERE the app connects, so they are
 *   held by utils/galeaSession.ts and never reach the node, the autosave, the
 *   undo history or a `.fastshader` — no file can name a destination. This
 *   menu therefore calls no `updateNodeData` for them. Mains is this
 *   machine's preference (utils/galeaPrefs.ts), not the document's either.
 *
 * Nothing here can START a stream: a change only reconfigures (or, for Source
 * and IP, redirects) one that the arm light already started. "Signals…" opens
 * the signal page in the web browser (`openGaleaView`; src-tauri/src/
 * galea_view.rs serves it on this computer only): every sensor's trace, each
 * electrode's health and the filters below, which the page can change too. It
 * is drawn where a stream is possible at all (the desktop app, never a study
 * session), and with nothing streaming the page says so and waits. The menu
 * stays open under it: the page is another window, and covers nothing here.
 *
 * "N of M" says how many of a group's outputs the node shows; the ▾ beside it
 * is a button of its own (owner, 2026-12-14), which opens that group's outputs
 * as ordinary checkboxes in a list ON TOP of the menu (`GroupOutputs`), one
 * group at a time. A WIRED output is always drawn and so always ticked;
 * unticking it removes its wires in the same undo entry, as hiding a wired
 * socket does everywhere else.
 */

type Values = Record<string, string | number>;

const SOURCE_LABELS: Record<(typeof GALEA_SOURCES)[number], string> = { galea: 'Galea', simulated: 'Simulated' };
/** `{band}` is the group's band in force (`bandWords`): `1–40 Hz` unless the
 *  signal page chose another. */
const EEG_FILTER_LABELS: Record<(typeof GALEA_EEG_FILTERS)[number], string> = {
  'band-blink': '{band} + blink removal',
  band: '{band}',
};
const EEG_REGION_LABELS: Record<(typeof GALEA_EEG_REGIONS)[number], string> = {
  all: 'All',
  frontal: 'Frontal',
  central: 'Central',
  parietal: 'Parietal',
  occipital: 'Occipital',
};
const EMG_MODE_LABELS: Record<(typeof GALEA_EMG_MODES)[number], string> = {
  envelope: '{band} envelope',
  onoff: 'On-off',
};
const MAINS_LABELS: Record<(typeof GALEA_MAINS)[number], string> = { '50': '50 Hz', '60': '60 Hz', off: 'Off' };
const SMOOTHING_LABELS: Record<(typeof GALEA_SMOOTHINGS)[number], string> = {
  off: 'Off',
  light: 'Light',
  medium: 'Medium',
  heavy: 'Heavy',
};
/** "Light" is already the lamp (`Gaisma`) in lv.json, so the gentle smoothing
 *  preset is translated under a key of its own. */
const SMOOTHING_LV_KEYS: Partial<Record<(typeof GALEA_SMOOTHINGS)[number], string>> = { light: 'Light smoothing' };
const RANGE_LABELS: Record<(typeof GALEA_RANGES)[number], string> = { unit: '0–1', raw: 'Raw units' };

/** The groups whose filter is a single band: printed, not chosen. */
const FIXED_FILTER_GROUPS: ReadonlySet<GaleaGroupId> = new Set<GaleaBandGroup>(['eog', 'eda', 'pulse']);

/** A band in words: `30 Hz low-pass` when it has no lower edge, else `2–30 Hz`. */
function rangeWords([low, high]: GaleaBand, language: Language): string {
  return low === 0
    ? fillTemplate(t('{hz} Hz low-pass', language), { hz: galeaHzText(high) })
    : galeaBandRange([low, high]);
}

/** What a group's band is called, as the signal page calls it: its own band's
 *  words (`1–40 Hz`, `10 Hz low-pass`), or `Custom: 2–30 Hz`. */
function bandWords(bands: readonly GaleaBand[], group: GaleaBandGroup, language: Language): string {
  const band = bands[GALEA_BAND_GROUPS.indexOf(group)];
  return !band || (band[0] === 0 && band[1] === 0)
    ? rangeWords(GALEA_BAND_PRESETS[group], language)
    : fillTemplate(t('Custom: {band}', language), { band: rangeWords(band, language) });
}

const lineStyle: CSSProperties = { ...rowStyle, justifyContent: 'flex-start' };
const groupLabelStyle: CSSProperties = { ...labelStyle, minWidth: 46 };
const selectStyle: CSSProperties = { minWidth: 0 };
const discloseStyle: CSSProperties = { ...fieldStyle, width: 'auto', cursor: 'pointer', whiteSpace: 'nowrap' };
/** "2 of 6": a value, so in the field's ink, and wide enough that the ▾
 *  buttons below one another line up. */
const countStyle: CSSProperties = {
  ...labelStyle,
  color: 'var(--text-primary)',
  minWidth: 38,
  whiteSpace: 'nowrap',
  fontVariantNumeric: 'tabular-nums',
};
/** The ▾ button: a field's box, as tall as the selects beside it. */
const caretStyle: CSSProperties = {
  ...fieldStyle,
  width: 22,
  height: 20,
  padding: 0,
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  flex: 'none',
  cursor: 'pointer',
};
const caretOpenStyle: CSSProperties = { ...caretStyle, border: '1px solid var(--border-default)' };
/** The ▾ itself, drawn (a text ▾ at the menu's size is a speck). */
const caretMarkStyle: CSSProperties = {
  width: 0,
  height: 0,
  borderLeft: '4px solid transparent',
  borderRight: '4px solid transparent',
  borderTop: '5px solid var(--text-secondary)',
};
/** The menu's own checkbox size (ContextMenu.css sizes only boxes INSIDE the
 *  menu, and this list is portalled out of it). */
const popCheckStyle: CSSProperties = { ...checkStyle, width: 14, height: 14 };
const popTextStyle: CSSProperties = { fontSize: 'var(--font-size-xs)', color: 'var(--text-primary)', whiteSpace: 'nowrap' };

/**
 * Show or hide one output socket. Hiding a WIRED one removes its wires in the
 * same undo entry. A call that would change nothing returns before any write
 * (a history bracket clears the redo stack even when its body writes nothing).
 */
export function setGaleaOutputShown(nodeId: string, output: GaleaOutput, on: boolean): void {
  const store = useAppStore.getState();
  const node = store.nodes.find((n) => n.id === nodeId);
  if (!node) return;
  const values = getNodeValues(node) as Values;
  const shown = readGaleaShown(values);
  const listed = shown.includes(output);
  const wires = store.edges.filter((e) => e.source === nodeId && e.sourceHandle === output).map((e) => e.id);
  const nextShown = on ? [...shown, output] : shown.filter((o) => o !== output);
  const patch = () =>
    store.updateNodeData(nodeId, {
      values: withChoice(
        values,
        GALEA_VALUE_KEYS.outputs,
        encodeGaleaShown(nextShown),
        encodeGaleaShown(GALEA_DEFAULT_SHOWN),
      ),
    });
  if (on) {
    if (!listed) patch();
    return;
  }
  if (wires.length === 0) {
    if (listed) patch();
    return;
  }
  asOneHistoryEntry(() => {
    store.removeEdges(wires);
    if (listed) patch();
  });
}

function Choice<T extends string>({ label, options, labels, lvKeys, fill, value, onChange, language, title }: {
  label: string;
  options: readonly T[];
  labels: Record<T, string>;
  /** The slots a label template names, filled after translation. */
  fill?: Record<string, string>;
  /** Options whose English word already means something else in lv.json: the
   *  key their LATVIAN text is looked up under. English shows `labels`. */
  lvKeys?: Partial<Record<T, string>>;
  value: T;
  onChange: (next: T) => void;
  language: Language;
  title?: string;
}) {
  const text = (o: T): string => {
    const lvKey = language === 'lv' ? lvKeys?.[o] : undefined;
    const text = t(lvKey ?? labels[o], language);
    return fill ? fillTemplate(text, fill) : text;
  };
  return (
    <select
      className="context-menu__select nodrag"
      aria-label={label}
      title={title ?? label}
      value={value}
      style={selectStyle}
      onChange={(e) => {
        // The DOM can be handed any string; only a listed option is a choice.
        const next = options.find((o) => o === e.target.value);
        if (next !== undefined && next !== value) onChange(next);
      }}
    >
      {options.map((o) => (
        <option key={o} value={o}>
          {text(o)}
        </option>
      ))}
    </select>
  );
}

/**
 * One group's outputs: "2 of 6" as text and a ▾ button of its own, which opens
 * the group's outputs as checkboxes in a list ON TOP of the menu.
 *
 * The list is the mesh picker's (`MeshTargetPicker`): portalled to the body
 * under its class, `.mesh-picker__pop`, which ContextMenu's outside-press
 * closer, Preview mode's keep list and Firefox's scrollbar rule already know —
 * so a tick in it keeps the menu open. A press outside it or on its ▾ closes
 * it, and Escape closes it alone (capture phase, so the menu stays open) and
 * gives the keyboard back to the ▾. Opened from the keyboard, the first box
 * takes the focus, or Tab could never reach a list that sits at the end of the
 * page.
 */
function GroupOutputs({ nodeId, group, drawn, wired, open, onOpen, language }: {
  nodeId: string;
  group: (typeof GALEA_GROUPS)[number];
  drawn: ReadonlySet<string>;
  wired: ReadonlySet<string>;
  open: boolean;
  onOpen: (open: boolean) => void;
  language: Language;
}) {
  // Placed in a layout effect, so where it starts is never painted.
  const [pos, setPos] = useState({ left: 0, top: 0 });
  const btnRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  // The ▾ was pressed from the keyboard (a click with no pointer: detail 0).
  const fromKeys = useRef(false);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (popRef.current?.contains(target) || btnRef.current?.contains(target)) return;
      onOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      onOpen(false);
      btnRef.current?.focus();
    };
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open, onOpen]);

  // Measured and placed before paint, under the ▾ (above it near the bottom
  // of the window): the MeshTargetPicker rule.
  useLayoutEffect(() => {
    if (!open) return;
    const el = popRef.current;
    const a = btnRef.current?.getBoundingClientRect();
    if (!el || !a) return;
    const r = el.getBoundingClientRect();
    const next = placePopover(
      { left: a.left, top: a.top, bottom: a.bottom },
      { width: r.width, height: r.height },
      { width: window.innerWidth, height: window.innerHeight },
    );
    setPos((prev) => (prev.left === next.left && prev.top === next.top ? prev : next));
    if (fromKeys.current) {
      fromKeys.current = false;
      el.querySelector<HTMLInputElement>('input')?.focus({ preventScroll: true });
    }
  }, [open]);

  const count = group.outputs.filter((o) => drawn.has(o)).length;
  const countText = fillTemplate(t('{n} of {total}', language), { n: count, total: group.outputs.length });
  const groupName = t(group.label, language);

  return (
    <>
      <span style={countStyle}>{countText}</span>
      <button
        ref={btnRef}
        type="button"
        className="nodrag"
        style={open ? caretOpenStyle : caretStyle}
        aria-label={`${groupName}: ${countText}`}
        aria-haspopup="true"
        aria-expanded={open}
        title={t('Choose which of these outputs the node shows as sockets', language)}
        onClick={(e) => {
          fromKeys.current = !open && e.detail === 0;
          onOpen(!open);
        }}
      >
        <span style={caretMarkStyle} aria-hidden="true" />
      </button>
      {open && createPortal(
        <div
          ref={popRef}
          className="mesh-picker__pop nodrag"
          role="group"
          aria-label={groupName}
          style={{ left: pos.left, top: pos.top }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          {group.outputs.map((output) => (
            <label
              key={output}
              className="mesh-picker__row"
              title={wired.has(output) ? t('Unticking removes the wires from this output', language) : undefined}
            >
              <input
                type="checkbox"
                style={popCheckStyle}
                checked={drawn.has(output)}
                onChange={(e) => setGaleaOutputShown(nodeId, output, e.target.checked)}
              />
              <span style={popTextStyle}>{portLabel(GALEA_OUTPUT_LABELS[output], language)}</span>
            </label>
          ))}
        </div>,
        document.body,
      )}
    </>
  );
}

/**
 * Reset's write (GaleaResetButton), read at the click — never the render's
 * copy. ONE `updateNodeData`, so one undo entry, and no write at all when
 * there is nothing to reset: a write that changes nothing would still push an
 * entry and empty the redo stack. True when it wrote.
 */
export function resetGaleaNode(nodeId: string): boolean {
  const store = useAppStore.getState();
  const live = store.nodes.find((n) => n.id === nodeId);
  const def = NODE_REGISTRY.get('galeaNode');
  if (!live || !def || live.data.registryType !== 'galeaNode') return false;
  const current = getNodeValues(live) as Values;
  if (isAtDefaultValues(def, current)) return false;
  store.updateNodeData(nodeId, { values: resetNodeValues(def, current) });
  return true;
}

const resetStyle: CSSProperties = { ...fieldStyle, width: 'auto', cursor: 'pointer', whiteSpace: 'nowrap' };
/** Nothing to reset: dimmed as a disabled menu row is (ContextMenu.css), and no pointer. */
const resetIdleStyle: CSSProperties = { ...resetStyle, opacity: 0.4, cursor: 'default' };

/**
 * "Reset" on the menu's title row, beside the node's name (owner, 2026-12-14:
 * "a reset button (resets the node) at the top settings in the galea
 * settings"). NodeSettingsMenu draws it there for the Galea node only.
 *
 * It is the node menu's own "Reset Values" (utils/resetNodeValues.ts) in ONE
 * undo entry: every document setting goes back to its default — the filters,
 * the EEG region, Smoothing, Range, and the bands, sensors and compensation
 * the signal page chose. The outputs the node shows STAY: they are its socket
 * list, which no reset touches, and they may carry wires. Mains (this
 * computer's) and Source/IP (the session's) are not the node's, so a reset
 * never reaches them, and it never starts or stops a stream — a running one
 * is reconfigured, as by any other setting.
 *
 * The menu stays open, so the reset is seen. `aria-disabled`, never
 * `disabled`, so the tooltip still says why there is nothing to do.
 */
export function GaleaResetButton({ nodeId }: { nodeId: string }) {
  const language = useAppStore((s) => s.language);
  const node = useAppStore((s) => s.nodes.find((n) => n.id === nodeId));
  const def = NODE_REGISTRY.get('galeaNode');
  if (!node || !def) return null;
  const atDefaults = isAtDefaultValues(def, getNodeValues(node) as Values);
  return (
    <button
      type="button"
      className="nodrag"
      style={atDefaults ? resetIdleStyle : resetStyle}
      aria-disabled={atDefaults || undefined}
      title={atDefaults
        ? t('Already at the default values', language)
        : t('Put this node’s settings back to their defaults: the filters, Smoothing, Range, and the bands, sensors and compensation chosen on the signal page. The outputs it shows, Mains and the connection stay', language)}
      onClick={() => resetGaleaNode(nodeId)}
    >
      {'↺ '}
      {t('Reset', language)}
    </button>
  );
}

export function GaleaNodeSettings({ nodeId }: { nodeId: string }) {
  const language = useAppStore((s) => s.language);
  const node = useAppStore((s) => s.nodes.find((n) => n.id === nodeId));
  const updateNodeData = useAppStore((s) => s.updateNodeData);
  // The wired output sockets, as one value-comparable string (GaleaNode's rule).
  const wiredKey = useAppStore((s) => {
    let key = '';
    for (const e of s.edges) {
      if (e.source === nodeId && typeof e.sourceHandle === 'string') key += `${e.sourceHandle},`;
    }
    return key;
  });

  // One subscription per value read: a snapshot that did not change does not
  // re-render, so each of these needs its own.
  const status = useSyncExternalStore(subscribeGalea, getGaleaStatus, getGaleaStatus);
  const info = useSyncExternalStore(subscribeGalea, getGaleaInfo, getGaleaInfo);
  const source = useSyncExternalStore(subscribeGalea, getGaleaSource, getGaleaSource);
  const sessionIp = useSyncExternalStore(subscribeGalea, getGaleaIp, getGaleaIp);
  const mains = useSyncExternalStore(subscribeGalea, getGaleaMains, getGaleaMains);

  const [openGroup, setOpenGroup] = useState<GaleaGroupId | null>(null);
  // The field's own text while it is being typed; null = show the session's.
  const [ipDraft, setIpDraft] = useState<string | null>(null);
  // The browser did not open the signal page (shown until the next try).
  const [viewFailed, setViewFailed] = useState(false);

  if (!node) return null;
  const values = getNodeValues(node) as Values;
  const settings = readGaleaSettings(values);
  const drawn = new Set(galeaDrawnOutputs(readGaleaShown(values), wiredKey.split(',')));
  const wired = new Set(wiredKey.split(','));

  const canStream = galeaAvailable();
  const ipText = ipDraft ?? sessionIp;
  const ipOk = galeaIpUsable(ipText);

  const setChoice = (key: string, value: string, defaultValue: string) =>
    updateNodeData(nodeId, { values: withChoice(values, key, value, defaultValue) });

  const commitIp = () => {
    if (ipDraft === null) return;
    setGaleaIp(ipDraft);
    setIpDraft(null);
  };

  const statusLine = (): string => {
    if (!canStream) {
      return isEvalMode()
        ? t('Galea is not available in a study session.', language)
        : t('Connects only in the FastShaders desktop app. The outputs stay at 0 here.', language);
    }
    const hint = galeaStatusHint(status, language, galeaOnMac());
    if (hint && !isGaleaActive(status)) return hint;
    const parts = [galeaStateLabel(status, language)];
    if (isGaleaActive(status)) {
      if (info.pps > 0) parts.push(fillTemplate(t('{n} packets/s', language), { n: info.pps }));
      if (info.battery !== null) parts.push(fillTemplate(t('battery {n} %', language), { n: info.battery }));
    }
    return parts.join(' · ');
  };

  return (
    <>
      {canStream && (
        <div style={lineStyle}>
          <label style={labelStyle}>{t('Source', language)}</label>
          <Choice
            label={t('Source', language)}
            title={t('Galea reads the headset; Simulated plays made-up signals through the same filters, for trying a shader without one', language)}
            options={GALEA_SOURCES}
            labels={SOURCE_LABELS}
            value={source}
            onChange={setGaleaSource}
            language={language}
          />
          <label style={labelStyle}>{t('IP', language)}</label>
          <input
            type="text"
            className="nodrag"
            aria-label={t('Headset IP address', language)}
            aria-invalid={!ipOk || undefined}
            title={
              ipOk
                ? t('The headset’s address on this network. Leave it empty to search for the headset', language)
                : t('Type a private network address (10.x, 172.16–31.x, 192.168.x or 169.254.x), or leave the field empty to search.', language)
            }
            placeholder={t('search', language)}
            spellCheck={false}
            autoComplete="off"
            inputMode="decimal"
            maxLength={GALEA_IP_MAX_LENGTH}
            disabled={source !== 'galea'}
            value={ipText}
            style={{ ...fieldStyle, width: '104px', ...(ipOk ? null : { borderColor: '#d33' }) }}
            onChange={(e) => setIpDraft(e.target.value)}
            onBlur={commitIp}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                commitIp();
                e.currentTarget.blur();
              } else if (e.key === 'Escape') {
                // Cancel the typed text and leave the field: the menu's NEXT
                // Escape closes it (NumberRow's rule).
                e.stopPropagation();
                setIpDraft(null);
                e.currentTarget.blur();
              }
            }}
          />
        </div>
      )}

      <div style={{ ...rowStyle, ...hintStyle, paddingTop: 0 }} role="status">
        {statusLine()}
      </div>

      {canStream && (
        <div style={{ ...lineStyle, paddingTop: 0 }}>
          <button
            type="button"
            className="nodrag"
            style={discloseStyle}
            title={t('Opens a page in your web browser with every sensor’s signal, how well each electrode sits, and these filters. Opening it connects to nothing', language)}
            onClick={() => {
              setViewFailed(false);
              void openGaleaView(language).then((opened) => setViewFailed(!opened));
            }}
          >
            {t('Signals…', language)}
          </button>
          {viewFailed && (
            <span style={hintStyle} role="status">
              {t('The signal page could not be opened in a web browser.', language)}
            </span>
          )}
        </div>
      )}

      {GALEA_GROUPS.map((group) => {
        const fixed = FIXED_FILTER_GROUPS.has(group.id) ? bandWords(settings.bands, group.id as GaleaBandGroup, language) : null;
        return (
          <div key={group.id}>
            <div style={lineStyle}>
              <span style={groupLabelStyle}>{t(group.label, language)}</span>
              <GroupOutputs
                nodeId={nodeId}
                group={group}
                drawn={drawn}
                wired={wired}
                open={openGroup === group.id}
                onOpen={(on) => setOpenGroup((current) => (on ? group.id : current === group.id ? null : current))}
                language={language}
              />
              {group.id === 'eeg' && (
                <>
                  <Choice
                    label={t('EEG filter', language)}
                    title={t('Blink removal subtracts what the two eye channels explain from the frontal channels, so a blink does not read as brain activity', language)}
                    options={GALEA_EEG_FILTERS}
                    labels={EEG_FILTER_LABELS}
                    fill={{ band: bandWords(settings.bands, 'eeg', language) }}
                    value={settings.eegFilter}
                    onChange={(v) => setChoice(GALEA_VALUE_KEYS.eegFilter, v, GALEA_EEG_FILTERS[0])}
                    language={language}
                  />
                  <Choice
                    label={t('EEG region', language)}
                    title={t('Which electrodes the band outputs are averaged over', language)}
                    options={GALEA_EEG_REGIONS}
                    labels={EEG_REGION_LABELS}
                    value={settings.eegRegion}
                    onChange={(v) => setChoice(GALEA_VALUE_KEYS.eegRegion, v, GALEA_EEG_REGIONS[0])}
                    language={language}
                  />
                </>
              )}
              {group.id === 'emg' && (
                <Choice
                  label={t('EMG filter', language)}
                  title={t('Envelope follows how hard a muscle works; On-off is 1 while it is active and 0 at rest (double threshold, after Kontunen et al. 2018)', language)}
                  options={GALEA_EMG_MODES}
                  labels={EMG_MODE_LABELS}
                  fill={{ band: bandWords(settings.bands, 'emg', language) }}
                  value={settings.emgMode}
                  onChange={(v) => setChoice(GALEA_VALUE_KEYS.emgMode, v, GALEA_EMG_MODES[0])}
                  language={language}
                />
              )}
              {fixed && <span style={labelStyle}>{fixed}</span>}
            </div>
          </div>
        );
      })}

      <div style={lineStyle}>
        {canStream && (
          <>
            <label style={labelStyle}>{t('Mains', language)}</label>
            <Choice
              label={t('Mains', language)}
              title={t('The mains hum to filter out: 50 Hz in Europe, 60 Hz in the Americas. Remembered on this computer, not in the shader', language)}
              options={GALEA_MAINS}
              labels={MAINS_LABELS}
              value={mains}
              onChange={setGaleaMains}
              language={language}
            />
          </>
        )}
        <label style={labelStyle}>{t('Smoothing', language)}</label>
        <Choice
          label={t('Smoothing', language)}
          title={t('Steadies every output except Blink, Beat and Beat phase; heavier is calmer and later', language)}
          options={GALEA_SMOOTHINGS}
          labels={SMOOTHING_LABELS}
          lvKeys={SMOOTHING_LV_KEYS}
          value={settings.smoothing}
          onChange={(v) => setChoice(GALEA_VALUE_KEYS.smoothing, v, GALEA_SMOOTHINGS[0])}
          language={language}
        />
        <label style={labelStyle}>{t('Range', language)}</label>
        <Choice
          label={t('Range', language)}
          title={t('0–1 fits every output to 0…1; Raw units gives microvolts, microsiemens, beats per minute and degrees per second', language)}
          options={GALEA_RANGES}
          labels={RANGE_LABELS}
          value={settings.range}
          onChange={(v) => setChoice(GALEA_VALUE_KEYS.range, v, GALEA_RANGES[0])}
          language={language}
        />
      </div>
    </>
  );
}
