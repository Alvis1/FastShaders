import { useState, useRef, useCallback, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useAppStore } from '@/store/useAppStore';
import { t, type Language } from '@/i18n';
import { fillTemplate } from '@/utils/fillTemplate';
import { beginDragChrome } from '@/utils/dragChrome';
import { NumberField } from '@/components/inputs/NumberField';
import { fullscreenElement } from '@/components/inputs/colorPickerModel';
import { clampFieldNumber, formatFieldNumber, parseFieldNumber } from '@/utils/numberField';
import { isTypingTarget } from '@/utils/isTypingTarget';
import { arrowNumberStep, dragOffset, dragRate, dragStepAt, formatDragStep, stepDecimals, type DragRate } from './dragNumberStep';
import { hoverNumberBox, leaveNumberBox, type HoveredNumberBox } from './hoveredNumber';
import { DRAG_PX_PER_RIDGE, PRESS_TURN, ridgeFractions } from './drumRidges';
import { plateText } from './numberPlate';
import './DragNumberInput.css';

interface DragNumberInputProps {
  value: number;
  onChange: (value: number) => void;
  step?: number;
  compact?: boolean;
  /** A CHROME roller narrower than a settings menu's — the 3D view's uniform
   *  bounds, the Fly menu: the node's narrow sides in the chrome's colours, as
   *  wide as the site's own cell. */
  small?: boolean;
  className?: string;
  /** The most places this field's numbers need: a drag rounds to at least 4,
   *  or this. What the plate PRINTS is numberPlate.ts's rule — one decimal at
   *  rest, and the places of a nonzero value that one would print as zero (an
   *  SDF Output's epsilon). */
  decimals?: number;
  /** The field's range. Every write — a drag, a side press, a typed number —
   *  is held inside it, and a press at a bound writes nothing. */
  min?: number;
  max?: number;
  /** 'none' on a PREFERENCE site (the 3D view's uniform bounds, the Fly menu,
   *  the intro's display copies): a drag there must not open the graph's
   *  history bracket, which empties the redo stack. Default 'bracket'. */
  history?: 'bracket' | 'none';
  /** What the field is (a uniform bound's "Min"): its tooltip — joined by the
   *  exact value when the plate rounds — and the edit box's name. */
  title?: string;
  'aria-label'?: string;
  /** A display copy (the intro window's 3D-view panel): drawn as the switch,
   *  but nothing reacts — no edit box, no drag, no step — and neither side
   *  takes the focus, nor does Tab hand an edit to it. */
  inert?: boolean;
}

const DRAG_THRESHOLD = 3; // px before drag starts

/** A run of arrow presses closer together than this is ONE undo entry — the
 *  safety net that closes the bracket if no keyup ever arrives. */
const KEY_RUN_IDLE_MS = 600;

/** Sent to a field's root to open its edit box — Tab's hand-off (below). */
const OPEN_EDIT_EVENT = 'fs-drag-num-edit';

/**
 * The fields Tab walks, in document order: every visible one on the same
 * node card (or in the same menu). None outside both — the intro's and the
 * asset cards' display-only copies have nowhere to go. A typed-only field
 * (`drag-num--typed`, the LUT editors' — lutEditorGestures.tsx) is its own
 * input and answers no hand-off, so Tab never lands on one; nor on an `inert`
 * display copy (`drag-num--inert`), which opens no edit box.
 */
function tabFields(root: HTMLElement | null): HTMLElement[] {
  const scope = root?.closest('.react-flow__node, .context-menu');
  if (!scope) return [];
  return Array.from(scope.querySelectorAll<HTMLElement>('.drag-num:not(.drag-num--typed):not(.drag-num--inert)')).filter(
    (el) => el.getClientRects().length > 0,
  );
}

/** Ctrl drags coarse on every platform and ⌘ does too, so an Apple keyboard
 *  is told both; elsewhere ⌘ is the Windows key and goes unmentioned. */
function coarseKeyLabel(): string {
  const nav = typeof navigator !== 'undefined' ? navigator : undefined;
  return nav && /Mac|iPhone|iPad|iPod/.test(nav.platform || nav.userAgent || '') ? 'Ctrl/⌘' : 'Ctrl';
}

/**
 * The readout above a dragged number: the step it moves by now and, on a
 * plain drag, what Ctrl and Shift would make it (a whole-number field has no
 * finer step, so it names Ctrl alone), in the field's language.
 */
function stepChipText(step: number | undefined, rate: DragRate, lang: Language): string {
  const now = dragStepAt(step, rate);
  const n = formatDragStep(now);
  if (rate !== 'plain') return fillTemplate(t('Step {n}', lang), { n });
  const coarse = formatDragStep(dragStepAt(step, 'coarse'));
  const fine = dragStepAt(step, 'fine');
  if (fine === now) return fillTemplate(t('Step {n} · {key}: {coarse}', lang), { n, key: coarseKeyLabel(), coarse });
  return fillTemplate(t('Step {n} · {key}: {coarse} · Shift: {fine}', lang), {
    n,
    key: coarseKeyLabel(),
    coarse,
    fine: formatDragStep(fine),
  });
}

interface StepChip {
  /** Viewport px: the field's top centre (the chip sits above it). */
  x: number;
  y: number;
  text: string;
  /** Decimals the value is shown with while it drags: enough for the step,
   *  so a Shift drag's hundredths are seen moving. */
  decimals: number;
}

function roundTo(v: number, decimals: number): number {
  const f = 10 ** decimals;
  return Math.round(v * f) / f;
}

/** A percentage attribute, short (an svg line's x is a percentage of its band). */
const pct = (f: number) => `${Math.round(f * 10000) / 100}%`;

/**
 * One side of the rolling switch (drumRidges.ts): the drum's ridges where they
 * are at this turn. Decoration only — the press belongs to the button around
 * it — and the plate's edge is the PLATE's own border, so a ridge reaching it
 * slips behind the plate.
 */
function DrumRidges({ side, turn }: { side: -1 | 1; turn: number }) {
  return (
    <svg className="drag-num__ridges" aria-hidden="true" focusable="false">
      {ridgeFractions(turn, side).map((f, i) => (
        <line key={i} x1={pct(f)} x2={pct(f)} y1="0" y2="100%" />
      ))}
    </svg>
  );
}

/**
 * A side of the drum: a band of ridges, and the step button the ◂ ▸ arrow was
 * (owner, 2026-12-04). Shared with the LUT editors' typed field
 * (lutEditorGestures.tsx), which wears the same switch.
 *
 * `language` is the caller's SUBSCRIBED one: its name must follow a switch of
 * the UI language, and a memoized card (MathPreviewNode) never re-renders for
 * one — a read of the store during render kept the old name there.
 */
export function DrumSide({
  side,
  turn,
  language,
  onPress,
  inert = false,
}: {
  side: -1 | 1;
  turn: number;
  language: Language;
  onPress: (e: React.PointerEvent) => void;
  /** A display copy's side (DragNumberInput's `inert`): no press, out of the Tab order. */
  inert?: boolean;
}) {
  return (
    <button
      className={`drag-num__side drag-num__side--${side < 0 ? 'dec' : 'inc'}`}
      onPointerDown={inert ? undefined : onPress}
      type="button"
      tabIndex={inert ? -1 : undefined}
      aria-label={t(side < 0 ? 'Decrease' : 'Increase', language)}
    >
      <DrumRidges side={side} turn={turn} />
    </button>
  );
}

/**
 * The shadow the drum casts on whatever it stands on: a hard-edged curve in
 * the node shadow's ink, edge to edge under the box — the drum's own round
 * bottom seen from just above (owner, 2026-12-04: "shallower and edge to
 * edge"). Drawn OUTSIDE the box, which is why the box itself never clips.
 */
export function DrumShadow() {
  return (
    <svg className="drag-num__shadow" viewBox="0 0 100 10" preserveAspectRatio="none" aria-hidden="true" focusable="false">
      <path d="M0 0A50 10 0 0 0 100 0Z" />
    </svg>
  );
}

export function DragNumberInput({
  value,
  onChange: onChangeProp,
  step = 0.1,
  decimals = 2,
  compact = false,
  small = false,
  className = '',
  min,
  max,
  history = 'bracket',
  title,
  'aria-label': ariaLabel,
  inert = false,
}: DragNumberInputProps) {
  // Subscribed, ONE per field: the sides' names and the step readout follow
  // a switch of the UI language, inside a memoized card too (DrumSide).
  const language = useAppStore((s) => s.language);
  const [editing, setEditing] = useState(false);
  const [editText, setEditText] = useState('');
  const [dragging, setDragging] = useState(false);
  // The step readout, shown only while a drag is moving the value.
  const [stepChip, setStepChip] = useState<StepChip | null>(null);
  // How far the rolling switch's drum is turned, in ridge pitches. Decoration
  // only, never stored: THIS box turns it (a drag, a press on a side) and
  // nothing else does — an undo or a typed value changes the number, not the
  // drum, so a graph-wide change never sets a canvas of drums rolling.
  const [turn, setTurn] = useState(0);
  const turnRef = useRef(0);
  turnRef.current = turn;
  // The places a press on a side shows until the pointer leaves the box (owner,
  // 2026-12-04: "show the extra decimal after a press until the pointer
  // leaves"): at rest one decimal would print 0.5 − 0.05 as `0.5` again, and
  // the press would seem to do nothing. Null at rest.
  const [pressPlaces, setPressPlaces] = useState<number | null>(null);

  // EVERY write goes through the field's range: a drag, a side press, a typed
  // number. A field with no range writes what it was handed.
  const onChange = useCallback(
    (v: number) => onChangeProp(clampFieldNumber(v, min, max)),
    [onChangeProp, min, max],
  );

  // `bracketed` is this widget's OWN record that it called `beginInteraction`
  // and has not balanced it yet — the same ownership token useHistoryBracket
  // keeps in `openedRef`. The store's bracket is a global nesting counter with
  // no notion of who owns a depth, so an unpaired end closes whatever bracket
  // another gesture is riding.
  //
  // `startX`/`startValue` are where the current RATE began (the press, or the
  // last Ctrl/⌘/Shift press or release — dragNumberStep.ts), `pressX` where
  // the press was (the click-vs-drag threshold), `lastValue` the last value
  // sent, `turnAtPress` where the drum stood at the press (it turns with the
  // pointer's whole travel since then, whatever the rate).
  const dragRef = useRef({
    startX: 0, startValue: 0, moved: false, isDown: false, bracketed: false,
    pressX: 0, rate: 'plain' as DragRate, lastValue: 0, turnAtPress: 0,
  });
  // The document-wide drag chrome (utils/dragChrome.ts) a press holds until
  // its gesture ends: no text selection, and every IFRAME out of hit-testing.
  // Without it a drag carried over the 3D view lost its release there — the
  // opaque-origin preview takes the pointer from this page's capture — and
  // the box kept scrubbing under a pointer with no press (owner report,
  // 2026-12-04; reproduced in Chrome).
  const endChromeRef = useRef<(() => void) | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const rootRef = useRef<HTMLSpanElement>(null);
  // The text the open edit box started with, or null when no edit is open: a
  // commit of untouched text changes nothing (and pushes no undo entry — Tab
  // walks through fields), and a second commit of one edit (Enter, then the
  // box's blur) is a no-op.
  const openTextRef = useRef<string | null>(null);

  // Enter edit mode. The box opens in the plate's own place and grows with
  // what is typed — only the plate, never the roller (owner, 2026-12-04).
  const startEdit = useCallback(() => {
    // A dot whatever the locale, 4 places (ParamRow's EDIT_DECIMALS guard
    // knows this rounding); a junk value opens EMPTY rather than as "NaN".
    openTextRef.current = formatFieldNumber(value, 4);
    setEditText(formatFieldNumber(value, 4));
    setEditing(true);
    setPressPlaces(null);
  }, [value]);

  // Commit edit — `.` or `,` typed (utils/numberField.ts). Once per edit, only
  // when the text changed, and only a number the value is not already once
  // held in range: `0.50` over 0.5, or a 2 typed where the max 0.99 already
  // stands, writes nothing — as a press at a bound does, since an undo entry
  // that restores nothing would empty the redo stack.
  const commitEdit = useCallback(() => {
    const opened = openTextRef.current;
    openTextRef.current = null;
    setEditing(false);
    if (opened === null || editText === opened) return;
    const num = parseFieldNumber(editText);
    if (num === null) return;
    const next = clampFieldNumber(num, min, max);
    if (next !== value) onChange(next);
  }, [editText, value, min, max, onChange]);

  // Cancel edit
  const cancelEdit = useCallback(() => {
    openTextRef.current = null;
    setEditing(false);
  }, []);

  // TAB commits this field and opens the NEXT one on the same card (Shift+Tab
  // the previous; the last wraps to the first) — a node's numbers typed in one
  // pass. With no other field it just commits. The next field is told by an
  // event on its root (OPEN_EDIT_EVENT), so no field needs to know another.
  const onTab = useCallback(
    (e: React.KeyboardEvent<HTMLInputElement>) => {
      e.preventDefault();
      const root = rootRef.current;
      const fields = tabFields(root);
      commitEdit();
      const i = root ? fields.indexOf(root) : -1;
      if (i < 0 || fields.length < 2) return;
      fields[(i + (e.shiftKey ? fields.length - 1 : 1)) % fields.length].dispatchEvent(new CustomEvent(OPEN_EDIT_EVENT));
    },
    [commitEdit],
  );
  const startEditRef = useRef(startEdit);
  startEditRef.current = startEdit;
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const open = () => startEditRef.current();
    el.addEventListener(OPEN_EDIT_EVENT, open);
    return () => el.removeEventListener(OPEN_EDIT_EVENT, open);
  }, []);

  // Balance exactly the one `beginInteraction` this widget opened, once. An
  // unpaired end would close another gesture's bracket (a settings-menu
  // rename's idle bracket, a second finger's scrub) — and useHistoryBracket
  // never re-opens after that, so the rest of that gesture pushes a full-graph
  // structuredClone per frame and evicts undo. Must stay the ONLY place in
  // this file that ends an interaction (pinned by dragNumberBracket.test.ts).
  const endBracket = useCallback(() => {
    if (!dragRef.current.bracketed) return;
    dragRef.current.bracketed = false;
    useAppStore.getState().endInteraction();
  }, []);

  // Snapshot the state before a gesture's FIRST change, ONCE, so the whole
  // gesture — a drag, a run of arrow presses — collapses to a single undo step
  // and the graph isn't deep-cloned on every frame. Never on a preference site.
  const openBracket = useCallback(() => {
    if (dragRef.current.bracketed || history !== 'bracket') return;
    useAppStore.getState().beginInteraction();
    dragRef.current.bracketed = true;
  }, [history]);

  // The arrow keys' run (hoveredNumber.ts): it ends on an arrow's release, the
  // pointer leaving, a press, the window's blur, or KEY_RUN_IDLE_MS of quiet.
  const keyIdleRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const endKeyRun = useCallback(() => {
    if (keyIdleRef.current) {
      clearTimeout(keyIdleRef.current);
      keyIdleRef.current = null;
    }
    endBracket();
  }, [endBracket]);

  // The press's drag chrome, released once (beginDragChrome's end is idempotent).
  const endChrome = useCallback(() => {
    endChromeRef.current?.();
    endChromeRef.current = null;
  }, []);

  // Focus input when entering edit mode
  useEffect(() => {
    if (editing && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [editing]);

  // Drag handlers. The pointer is captured on the plate's SLOT (currentTarget)
  // — the press may land on the plate inside it.
  const onPointerDown = useCallback(
    (e: React.PointerEvent) => {
      // A press in the open edit box is the box's own (its caret, a word); a
      // display copy takes no press at all.
      if (editing || inert) return;
      e.preventDefault();
      // A key run still open is over: the press starts a gesture of its own.
      endKeyRun();
      e.currentTarget.setPointerCapture(e.pointerId);
      // A drag prints its own places and rounds back when it is released.
      setPressPlaces(null);
      // Synchronously, before any move: the first move may already be over
      // the preview (controls.css, "Drag-in-flight document state").
      endChromeRef.current?.();
      endChromeRef.current = beginDragChrome(null);
      dragRef.current = {
        startX: e.clientX,
        startValue: value,
        moved: false,
        isDown: true,
        bracketed: false,
        pressX: e.clientX,
        rate: dragRate(e),
        lastValue: value,
        turnAtPress: turnRef.current,
      };
    },
    [value, editing, inert, endKeyRun],
  );

  // A cancelled gesture (pointer stolen, touch interrupted) never fires
  // pointerup, so close the history bracket here too — leaving it open would
  // silently stop recording undo for the rest of the session. A press whose
  // release never reached this page (lost capture, a release outside the
  // window — below) ends here as well.
  const onPointerCancel = useCallback((e: React.PointerEvent) => {
    const el = e.currentTarget as HTMLElement;
    if (el.hasPointerCapture?.(e.pointerId)) el.releasePointerCapture(e.pointerId);
    dragRef.current.isDown = false;
    dragRef.current.moved = false;
    setDragging(false);
    setStepChip(null);
    endBracket();
    endChrome();
  }, [endBracket, endChrome]);

  const onPointerMove = useCallback(
    (e: React.PointerEvent) => {
      const d = dragRef.current;
      if (editing || !d.isDown) return;
      // No button is held any more: the release happened where this page
      // never heard it. The press is OVER — a pointer coming back over the
      // roller must never scrub without one (owner report, 2026-12-04).
      if (e.buttons === 0) {
        onPointerCancel(e);
        return;
      }
      if (!d.moved && Math.abs(e.clientX - d.pressX) < DRAG_THRESHOLD) return;
      if (!d.moved) {
        d.moved = true;
        setDragging(true);
      }
      // The drum rolls with the pointer between the value's steps too, so the
      // drag reads as turning a wheel rather than as a number ticking.
      setTurn(d.turnAtPress + (e.clientX - d.pressX) / DRAG_PX_PER_RIDGE);
      // Whole STEPS, at a constant rate; Ctrl/⌘ ×10, Shift ÷10
      // (dragNumberStep.ts). A modifier pressed or released mid-drag starts the
      // new rate from HERE, so the value never jumps.
      const rate = dragRate(e);
      if (rate !== d.rate) {
        d.rate = rate;
        d.startX = e.clientX;
        d.startValue = d.lastValue;
      }
      // The readout: placed over the field once per drag (it does not move
      // while dragged; viewport px, so the canvas zoom never scales the
      // text), its text set only when the step changes.
      const stepNow = dragStepAt(step, d.rate);
      const text = stepChipText(step, d.rate, language);
      const shown = stepDecimals(stepNow, 0);
      setStepChip((prev) => {
        if (prev?.text === text && prev.decimals === shown) return prev;
        if (prev) return { ...prev, text, decimals: shown };
        const r = rootRef.current?.getBoundingClientRect();
        return r ? { x: r.left + r.width / 2, y: r.top, text, decimals: shown } : null;
      });
      const off = dragOffset(e.clientX - d.startX, step, d.rate);
      const next = clampFieldNumber(
        off === 0 ? d.startValue : roundTo(d.startValue + off, stepDecimals(stepNow, Math.max(4, decimals))),
        min,
        max,
      );
      if (Object.is(next, d.lastValue)) return;
      // Deliberately not on pointerdown (a press that turns out to be a
      // click-to-edit would push a no-op entry), nor before the drag reaches
      // its first step: opening the bracket empties the redo stack.
      openBracket();
      d.lastValue = next;
      onChange(next);
    },
    [onChange, onPointerCancel, openBracket, editing, decimals, step, min, max, language],
  );

  const onPointerUp = useCallback(
    (e: React.PointerEvent) => {
      // Only the release of a press THIS slot took. The edit box sits inside
      // the slot, so a click in it (to place the caret, a double-click on a
      // word) releases here too — and a release can land with no press of its
      // own (a pan slides the node under the pointer). Neither is a click on
      // the number: reopening the box there threw away what was typed.
      if (!dragRef.current.isDown) return;
      const el = e.currentTarget as HTMLElement;
      if (el.hasPointerCapture?.(e.pointerId)) el.releasePointerCapture(e.pointerId);
      dragRef.current.isDown = false;
      setDragging(false);
      setStepChip(null);
      endBracket();
      endChrome();

      // If no significant movement, treat as click → edit mode
      if (!dragRef.current.moved) {
        startEdit();
      }
    },
    [startEdit, endBracket, endChrome],
  );

  // The capture went (the slot left the page, the browser took it): if the
  // press had not ended, it ends now. After an ordinary release this arrives
  // with the gesture already over, and does nothing.
  const onLostPointerCapture = useCallback(
    (e: React.PointerEvent) => {
      if (dragRef.current.isDown) onPointerCancel(e);
    },
    [onPointerCancel],
  );

  // Same guarantee if this unmounts mid-drag (e.g. the node is deleted).
  useEffect(() => endBracket, [endBracket]);
  useEffect(() => () => {
    if (keyIdleRef.current) clearTimeout(keyIdleRef.current);
  }, []);
  useEffect(() => endChrome, [endChrome]);

  // A press on a side of the drum steps once, the job the ◂ ▸ arrows had
  // (owner, 2026-12-04: the arrows became the switch's ridged sides), and
  // turns the drum a third of a ridge that way, and the plate shows the step's
  // places until the pointer leaves. At a bound nothing moves: no write (an
  // undo entry that restores nothing would empty the redo stack), no turn, and
  // no extra places. An arrow key over the box steps the same way (below), by
  // its own amount, inside its run's bracket.
  const pressSide = useCallback(
    (dir: 1 | -1, amount: number = step, bracket = false) => {
      const next = clampFieldNumber(roundTo(value + dir * amount, stepDecimals(amount, 4)), min, max);
      if (next === value) return;
      setTurn((tn) => tn + dir * PRESS_TURN);
      setPressPlaces(stepDecimals(step, 0));
      if (bracket) openBracket();
      onChange(next);
    },
    [value, step, min, max, onChange, openBracket],
  );

  // ARROW KEYS while the mouse is over the box (owner, 2026-12-07): → ← one
  // step, ↑ ↓ ten (dragNumberStep.ts `arrowNumberStep`). Bare arrows only —
  // Shift, Ctrl/⌘ and Alt+Arrow keep their canvas meanings — and never while
  // the box is being edited or dragged, while a text control has the focus
  // (the search, the code panel, a slider: their arrows are their own), or
  // under a dialog the box is not in. The box is registered while hovered
  // (hoveredNumber.ts); the handlers read the latest render through a ref.
  const keyStateRef = useRef({ editing, inert, pressSide, step, endKeyRun });
  keyStateRef.current = { editing, inert, pressSide, step, endKeyRun };
  const keyBoxRef = useRef<HoveredNumberBox | null>(null);
  if (!keyBoxRef.current) {
    keyBoxRef.current = {
      wants: (e) => {
        const k = keyStateRef.current;
        if (k.editing || k.inert || dragRef.current.isDown) return false;
        if (e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return false;
        if (arrowNumberStep(e.key, k.step) === null) return false;
        if (isTypingTarget(e.target, { anyInputType: true })) return false;
        const root = rootRef.current;
        if (!root?.isConnected) return false;
        const dialogs = document.querySelectorAll('[role="dialog"][aria-modal="true"]');
        return dialogs.length === 0 || dialogs[dialogs.length - 1].contains(root);
      },
      take: (e) => {
        const k = keyStateRef.current;
        const amount = arrowNumberStep(e.key, k.step);
        if (amount === null) return;
        if (keyIdleRef.current) clearTimeout(keyIdleRef.current);
        keyIdleRef.current = setTimeout(() => keyStateRef.current.endKeyRun(), KEY_RUN_IDLE_MS);
        k.pressSide(amount < 0 ? -1 : 1, Math.abs(amount), true);
      },
      keyUp: () => keyStateRef.current.endKeyRun(),
    };
  }
  useEffect(() => {
    const box = keyBoxRef.current!;
    // A held key loses its release to a blur, and an unclosed bracket silently
    // stops history recording for the rest of the session.
    const onBlur = () => keyStateRef.current.endKeyRun();
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('blur', onBlur);
      leaveNumberBox(box);
    };
  }, []);
  const onRootEnter = useCallback(
    (e: React.PointerEvent) => {
      if (e.pointerType !== 'touch' && !inert) hoverNumberBox(keyBoxRef.current!);
    },
    [inert],
  );

  // The press's places end when the pointer leaves the box. A finger cannot
  // hover, so it "leaves" the moment it lifts: on touch they last until the
  // next press anywhere else instead (the effect below), which ends them for a
  // mouse too. The arrow keys leave with the pointer.
  const onRootLeave = useCallback((e: React.PointerEvent) => {
    leaveNumberBox(keyBoxRef.current!);
    endKeyRun();
    if (e.pointerType !== 'touch') setPressPlaces(null);
  }, [endKeyRun]);
  useEffect(() => {
    if (pressPlaces === null) return;
    const onPressElsewhere = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setPressPlaces(null);
    };
    window.addEventListener('pointerdown', onPressElsewhere, true);
    return () => window.removeEventListener('pointerdown', onPressElsewhere, true);
  }, [pressPlaces]);

  // At rest the plate prints "0.0" (numberPlate.ts) and the exact number is
  // the tooltip; while a drag runs, and after a press until the pointer
  // leaves, at least as many places as the step moves by.
  const plate = plateText(value, step, stepChip ? stepChip.decimals : pressPlaces ?? 0);
  const tip = editing || dragging
    ? undefined
    : plate.rounded
      ? (title ? `${title}: ${plate.exact}` : plate.exact)
      : title;

  // Ctrl/⌘ belongs to the drag here, never to the node under it: macOS turns
  // Ctrl+press into a context menu (NodeEditor opens the Attach list for a
  // Ctrl/⌘ one), and the click that ends a Ctrl/⌘ drag would reach the
  // node's own Ctrl/⌘+click — Attach again.
  const keepModifiedPress = useCallback((e: React.MouseEvent) => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    e.stopPropagation();
  }, []);

  // A click on the slot is the drag's or the edit box's, never a label's: in a
  // row that is a <label> (the Fly menu's) it would be handed on to the row's
  // first control — the slider — and take the focus from the edit box this
  // very press opened. Never skipped while the box is open: the click that
  // OPENED it arrives after the render that mounted the box, so a test of
  // `editing` here would hand that very click to the label.
  const onSlotClick = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      keepModifiedPress(e);
    },
    [keepModifiedPress],
  );

  const variant = (compact ? ' drag-num--compact' : small ? ' drag-num--small' : '') + (inert ? ' drag-num--inert' : '');
  return (
    <span ref={rootRef} className={`drag-num nodrag${variant} ${className}`} title={tip} onPointerEnter={onRootEnter} onPointerLeave={onRootLeave}>
      {/* The drum's left side: a press steps down. */}
      <DrumSide side={-1} turn={turn} language={language} inert={inert} onPress={() => pressSide(-1)} />

      {/* The plate's SLOT: a fixed width, so the roller never grows. The plate
          in it (or the edit box) is the only thing that widens, in front of
          the drum, while its number needs the room. */}
      <span
        className={`drag-num__value ${dragging ? 'drag-num__value--dragging' : ''}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onLostPointerCapture={onLostPointerCapture}
        onContextMenu={keepModifiedPress}
        onClick={onSlotClick}
      >
        {editing ? (
          // The app's number field (components/inputs/NumberField.tsx): a dot
          // whatever the locale, arrows step the draft by `step`, and a focused
          // field steps on the wheel only where nothing else takes it — on a node
          // the wheel still zooms the canvas. Enter and blur commit; Escape
          // cancels (the unmount commits nothing). As wide as its text (a
          // monospace `ch` each, and one for the caret).
          <NumberField
            ref={inputRef}
            className="drag-num__plate drag-num__edit"
            style={{ width: `calc(${editText.length + 1}ch + 6px)` }}
            text={editText}
            onText={setEditText}
            value={value}
            step={step}
            min={min}
            max={max}
            aria-label={ariaLabel ?? title}
            onEnter={commitEdit}
            onEscape={cancelEdit}
            onTab={onTab}
            onBlur={commitEdit}
          />
        ) : (
          <span className="drag-num__plate">{plate.text}</span>
        )}
      </span>

      {/* The drum's right side: a press steps up. */}
      <DrumSide side={1} turn={turn} language={language} inert={inert} onPress={() => pressSide(1)} />

      <DrumShadow />

      {stepChip &&
        createPortal(
          <div className="drag-num__step" style={{ left: stepChip.x, top: stepChip.y }} aria-hidden="true">
            {stepChip.text}
          </div>,
          fullscreenElement() ?? document.body,
        )}
    </span>
  );
}
