import { useEffect, useRef, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useAppStore } from '@/store/useAppStore';
import { glbDialogCopy, type GlbDialogCopy } from '@/utils/glbImportCopy';
import type { GlbDialogPlan, GlbImportFacts } from '@/utils/glbImportGate';
import { useModalKeys } from './useModalKeys';
import { useInertOutside } from './useInertOutside';
import './CsvImportModal.css';
import './GlbImportModal.css';

export type GlbImportChoice = 'build' | 'model' | 'cancel' | 'restore';

interface Props {
  /** `facts` is null for a restore of a model the reader refused; `fileName` is sanitized. */
  request: { facts: GlbImportFacts | null; plan: GlbDialogPlan; fileName: string } | null;
  phase: 'ask' | 'building';
  progress: { done: number; total: number } | null;
  /** Where to portal: the preview's fullscreen element when it holds the
   *  anchor, else `document.body` (`pickPortalHost`). */
  portalHost: HTMLElement | null;
  onChoose: (c: GlbImportChoice) => void;
}

/**
 * The dropped-model dialog: the model's FILE NAME, what it holds (textures
 * and their memory, materials), then ONE question — "Import" — with two equal
 * answers and a red Cancel below (the owner's layout, 2026-09-19).
 *
 *   · Only Mesh — the model alone; its materials and textures are discarded.
 *     The caller's own model drop over bytes it has already read, so this
 *     branch writes nothing and fires nothing.
 *   · Mesh with Materials — the model's materials REPLACE the graph (the
 *     nodes, wires and board drawings) and the shader takes the model's name;
 *     palettes and tuned values stay (engine/projectImport.ts'
 *     `commitGlbImport`, the ONE commit path).
 *
 * There are TWO buttons whatever the plan says. The texture-budget case folds
 * its reduced resolution INTO the second label ("Mesh with Materials
 * (1024 px)") rather than standing as a third answer — a dialog that grows a
 * button in the one case the user is least equipped to judge is the wrong
 * shape. A file carrying a FastShaders shader asks a DIFFERENT question with
 * two answers of its own (the owner, 2026-12-07): "Open" — accented, the
 * shader-drop dialog's verb, replacing the project with the code stored in
 * the model — and "Import only 3D model"; nothing of the build is offered
 * beside them, and the plates are the width of their words.
 * There is deliberately NO checkbox, no "don't ask again" and no localStorage:
 * rewiring a shader is never remembered.
 *
 * WHAT each answer DOES is a `title` on the answer itself, never a paragraph
 * in the panel: the body keeps only WARNINGS (`copy.lines` is filtered to
 * them) — the things about THIS model that change what an answer will do.
 * The refusal reason still outranks the Only Mesh tooltip when it cannot be
 * pressed.
 *
 * Focus starts on Only Mesh (when it can be pressed), so Enter still means the
 * answer that cannot surprise; it never starts on the build. Escape is Cancel;
 * every other key but Tab is swallowed in the CAPTURE phase, the
 * NewShaderModal rule (the canvas binds its shortcuts on `window`). The
 * backdrop is Cancel only while asking — a click during a build is ignored —
 * and it swallows drag/drop so a file dropped on the dialog never navigates
 * the page. The words come from `glbDialogCopy`; nothing here branches on the
 * plan.
 */
export function GlbImportModal({ request, phase, progress, portalHost, onChoose }: Props) {
  const language = useAppStore((s) => s.language);
  const hasModel = useAppStore((s) => s.previewMesh !== null);
  const panelRef = useRef<HTMLDivElement>(null);
  const modelOnlyRef = useRef<HTMLButtonElement>(null);
  const inertOutside = useInertOutside();
  const open = request !== null;

  useModalKeys(open, (e) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      onChoose('cancel');
      return;
    }
    if (e.key !== 'Tab') e.stopPropagation();
  }, true);

  // Initial focus: Model only when it can be pressed, else the panel — never
  // the primary, so Enter cannot replace the shader by reflex.
  useEffect(() => {
    if (!open) return;
    const btn = modelOnlyRef.current;
    if (btn && btn.getAttribute('aria-disabled') !== 'true') btn.focus();
    else panelRef.current?.focus();
  }, [open, portalHost]);

  if (!request) return null;
  const { facts, plan, fileName } = request;
  const copy = glbDialogCopy(plan, facts, { hasModel, phase, progress, fileName }, language);
  const building = phase === 'building';

  return createPortal(
    <div
      ref={inertOutside}
      className="csv-import-modal__backdrop"
      onClick={() => { if (!building) onChoose('cancel'); }}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => e.preventDefault()}
    >
      <GlbImportPanel
        copy={copy}
        building={building}
        busy={building}
        panelRef={panelRef}
        modelOnlyRef={modelOnlyRef}
        onChoose={onChoose}
      />
    </div>,
    portalHost ?? document.body,
  );
}

/**
 * The question's panel, from its copy (`glbDialogCopy`): the dialog above, and
 * the intro window's stage (intro/ModelScene.tsx), which draws it inert over
 * its 3D view for a model the real plan offers.
 */
export function GlbImportPanel({
  copy, building, busy, panelRef, modelOnlyRef, onChoose, inert = false,
}: {
  copy: GlbDialogCopy;
  building: boolean;
  busy: boolean;
  panelRef?: RefObject<HTMLDivElement>;
  modelOnlyRef?: RefObject<HTMLButtonElement>;
  onChoose: (c: GlbImportChoice) => void;
  /** A picture of the dialog: no dialog role, nothing focusable. */
  inert?: boolean;
}) {
  const modelOnlyBlocked = copy.modelOnlyDisabledReason !== null;
  const tab = inert ? -1 : undefined;
  const restoring = copy.restoreLabel !== null;
  const modelOnly = (className: string) => (
    <button
      ref={modelOnlyRef}
      tabIndex={tab}
      className={className}
      // `aria-disabled`, never `disabled`, for the refused case: a truly
      // disabled control drops its native `title` in WebKit, and the
      // title is the only place the refusal is explained.
      aria-disabled={modelOnlyBlocked || undefined}
      title={copy.modelOnlyTitle}
      disabled={building}
      onClick={() => { if (!modelOnlyBlocked) onChoose('model'); }}
    >
      {copy.modelOnlyLabel}
    </button>
  );
  return (
    <div
      ref={panelRef}
      className="csv-import-modal__panel glb-import-modal__panel"
      role={inert ? undefined : 'dialog'}
      aria-modal={inert ? undefined : true}
      aria-labelledby={inert ? undefined : 'glb-import-modal-title'}
      aria-describedby={inert ? undefined : 'glb-import-modal-facts'}
      aria-busy={busy || undefined}
      tabIndex={-1}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="csv-import-modal__title csv-import-modal__file" id={inert ? undefined : 'glb-import-modal-title'}>
        {copy.title}
      </div>
      {copy.facts.length > 0 && (
        <div className="glb-import-modal__facts" id={inert ? undefined : 'glb-import-modal-facts'}>
          {copy.facts.map((line, i) => (
            <div key={i} className="csv-import-modal__message">{line}</div>
          ))}
        </div>
      )}
      {copy.lines.map((line, i) =>
        line.tone === 'heading' ? (
          <div key={i} className="glb-import-modal__subtitle">{line.text}</div>
        ) : (
          <div key={i} className={'csv-import-modal__message' + (line.tone === 'warn' ? ' glb-import-modal__warn' : '')}>
            {line.text}
          </div>
        ),
      )}
      {copy.progress && (
        <div className="glb-import-modal__progress" aria-live="polite">{copy.progress}</div>
      )}
      {copy.importHeading && <div className="csv-import-modal__heading">{copy.importHeading}</div>}
      {/* DOM order IS visual order, and Cancel — the one that changes
          nothing — is last. A stored shader (restore) asks Open, accented,
          then "Import only 3D model", as two plates the width of their words
          (the owner, 2026-12-07); otherwise the two EQUAL import answers. */}
      {restoring ? (
        <div className="csv-import-modal__choices glb-import-modal__choices--compact">
          <button
            tabIndex={tab}
            className="csv-import-modal__button csv-import-modal__button--yes glb-import-modal__answer"
            title={copy.restoreTitle ?? undefined}
            disabled={building}
            onClick={() => onChoose('restore')}
          >
            {copy.restoreLabel}
          </button>
          {modelOnly('csv-import-modal__button glb-import-modal__answer')}
        </div>
      ) : (
        <div className="csv-import-modal__choices">
          {modelOnly('csv-import-modal__button csv-import-modal__button--yes csv-import-modal__choice')}
          {copy.primaryLabel && (
            <button
              tabIndex={tab}
              className="csv-import-modal__button csv-import-modal__button--yes csv-import-modal__choice"
              title={copy.primaryTitle}
              disabled={building}
              onClick={() => onChoose('build')}
            >
              {copy.primaryLabel}
            </button>
          )}
        </div>
      )}
      <button className="csv-import-modal__cancel" tabIndex={tab} disabled={building} onClick={() => onChoose('cancel')}>
        {copy.cancelLabel}
      </button>
    </div>
  );
}
