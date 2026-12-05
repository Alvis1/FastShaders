import { useEffect, useRef, useState, type ComponentType } from 'react';
import { createPortal } from 'react-dom';
import { useAppStore } from '@/store/useAppStore';
import { t } from '@/i18n';
import { fillTemplate } from '@/utils/fillTemplate';
import { useModalKeys } from '@/components/Modals/useModalKeys';
import { useInertOutside } from '@/components/Modals/useInertOutside';
import { SearchScene } from './SearchScene';
import { ConnectScene } from './ConnectScene';
import { ValuesScene } from './ValuesScene';
import { LabelsScene } from './LabelsScene';
import { InsertScene } from './InsertScene';
import { BudgetScene } from './BudgetScene';
import { ImageScene } from './ImageScene';
import { FolderScene } from './FolderScene';
import { CodeScene } from './CodeScene';
import { ExposeScene } from './ExposeScene';
import { DrawScene } from './DrawScene';
import { OrganizeScene } from './OrganizeScene';
import { PreviewScene } from './PreviewScene';
import { UniformScene } from './UniformScene';
import { ModelScene } from './ModelScene';
import { MeshesScene } from './MeshesScene';
import { KeysTab } from './KeysTab';
import { ShaderTab } from './ShaderTab';
import { EXPLAINER_TITLE } from './shaderExplainerText';
import { introHidden, setIntroHidden, type IntroVia } from './introGate';
import { LangSwitch } from '@/eval/LangSwitch';
import { closeSettingMenu } from '@/components/inputs/SettingButton';
import { evalLog } from '@/eval/telemetry';
import { evalTask, introShowsBudget } from '@/eval/evalTask';
import '@/components/Modals/CsvImportModal.css';
import './IntroWindow.css';

/** The slides, in order: a live scene and the line under it. `id` names the
 *  slide in a study session's log (`intro-slide`), stable across reorders. */
const SLIDES: ReadonlyArray<{ id: string; Scene: ComponentType; caption: string }> = [
  {
    id: 'search',
    Scene: SearchScene,
    caption: 'Press Space, or right-click an empty spot, to open the node search. Type a name such as noise and click a result to add the node.',
  },
  {
    id: 'connect',
    Scene: ConnectScene,
    caption: 'Drag a node onto another node to connect them. It plugs into the main socket.',
  },
  {
    id: 'values',
    Scene: ValuesScene,
    caption: 'Click a wire to see what it carries: a number, or a range from lowest to highest, one line per channel. When Time drives the wire, the numbers keep changing.',
  },
  {
    id: 'labels',
    Scene: LabelsScene,
    caption: 'Double-click a node, or double-tap it on a touch screen, to see the names of all its sockets. Click an empty spot to hide them.',
  },
  {
    id: 'insert',
    Scene: InsertScene,
    caption: 'Right-click a wire to insert a node into it. Delete the node and the wire joins up again.',
  },
  {
    id: 'preview',
    Scene: PreviewScene,
    caption: 'Alt/⌥-click a node to see it in the 3D view in place of Color; click anywhere else to stop. Ctrl/⌘-click it to attach it to the Output for good.',
  },
  {
    id: 'budget',
    Scene: BudgetScene,
    caption: 'FastShaders uses points to estimate how hard a shader works your target device. Only nodes wired to the Output count; when the total goes over the device’s budget, the numbers turn red.',
  },
  {
    id: 'image',
    Scene: ImageScene,
    caption: 'Drop an image on the canvas. Say Yes and FastShaders stores it as WebP, scaled to the size your target device needs.',
  },
  {
    id: 'expose',
    Scene: ExposeScene,
    caption: 'Right-click a node and tick a setting to make it an input socket. The Output’s menu adds channels such as Emissive the same way.',
  },
  {
    id: 'organize',
    Scene: OrganizeScene,
    caption: 'Drag a box around nodes to select them, then right-click and pick Organize: they are laid out in the order the wires run.',
  },
  {
    id: 'code',
    Scene: CodeScene,
    caption: 'Type TSL in the code panel and press Apply: the graph is built from it.',
  },
  {
    id: 'uniform',
    Scene: UniformScene,
    caption: 'A Property node is a uniform: the 3D view gives it a slider that changes the shader as you drag. Set as default writes the value into the node.',
  },
  {
    id: 'model',
    Scene: ModelScene,
    caption: 'Drop your own model on the 3D view, animated ones too. The same graph shades each one: here Vertex Wave moves the surface and Checker colours it.',
  },
  {
    id: 'folder',
    Scene: FolderScene,
    caption: 'In the desktop app, pick a Work folder once. Its shaders are listed under the arrow: open one, change it, and Save writes it back to its file.',
  },
  {
    id: 'draw',
    Scene: DrawScene,
    caption: 'Turn on Draw to draw by hand, and right-click to add a note.',
  },
  {
    id: 'meshes',
    Scene: MeshesScene,
    caption: 'A model made of several meshes can wear several shaders. Add another Output, open its mesh list and tick meshes: they take that Output’s shader, and the rest keep the first one’s.',
  },
];

/**
 * The window FastShaders opens with (`introGate.ts` decides; App.tsx mounts it
 * lazily; in a study session only after Agree). Three tabs, Intro first and
 * always the one it opens on:
 *  - INTRO: slides of live scenes drawn with the real node cards, stepped with
 *    the arrows beside the stage, the boxes under it, or ← / →. Only the shown
 *    slide is mounted, so only its animation runs — and none on another tab.
 *  - KEYS ("Taustiņi"): every shortcut, as a static table (`KeysTab`, data in
 *    `introKeys.ts`).
 *  - WHAT IS A SHADER? (`ShaderTab`, owner 2026-11-26): what a shader is, in
 *    plain words, with three drawn spheres, the first lesson as the next step
 *    and five pages to read on.
 * Keys and What is a shader? keep the Intro page's height, measured as the
 * tab switches away from it, so the window does not jump; they scroll inside.
 *
 * The shared dialog chrome (CsvImportModal.css): the tabs as a strip along
 * the top in the asset bar's tab look (owner, 2026-11-26), with the language
 * switch at its right end (the study dialogs' own `LangSwitch` — the
 * toolbar's is behind the backdrop), the page, Start and "Don't show this
 * again" centred under it. There is no ✕: Escape, the backdrop and Start
 * close it, and closing writes "Don't show this again" whichever way it went.
 * `aria-modal` is what stands the canvas's shortcuts down behind it, and
 * everything outside it is INERT while it is open (`useInertOutside` on its
 * backdrop, the one stack every dialog shares), so Tab stays in the window —
 * it walked from Start out into the toolbar and the canvas. The backdrop swallows a dropped file, so it never navigates away.
 */
/**
 * The slides a STUDY session shows (every entry — `introInStudy`): all of
 * them but the Work folder (a desktop-app feature the study's web build does
 * not have) and, where the cost bar is hidden, the point budget — teaching the
 * budget would hand that condition the feedback it removes.
 */
function studySlides(): typeof SLIDES {
  const budget = introShowsBudget(evalTask());
  return SLIDES.filter((s) => s.id !== 'folder' && (budget || s.id !== 'budget'));
}

type IntroTab = 'intro' | 'keys' | 'shader';
const TABS: ReadonlyArray<{ id: IntroTab; label: string }> = [
  { id: 'intro', label: 'Intro' },
  { id: 'keys', label: 'Keys' },
  { id: 'shader', label: EXPLAINER_TITLE },
];
const tabId = (tab: IntroTab) => `fs-intro-tab-${tab}`;

/**
 * In a study session (`study`) the window is part of what is measured: its
 * opening (`via`: Agree or the toolbar's "i"), every slide shown and its close
 * are logged, and it writes nothing — "Don't show this again" is not offered,
 * as no study session ever opens it at boot. A tab switch rides `intro-slide`
 * (the disclosure's "intro slides used"): `{tab: 'keys'}` and
 * `{tab: 'shader'}` carry no `slide`, so the summary's `introSlidesSeen` still
 * counts slides only, and the way back names the slide shown again; a close
 * on another tab than Intro adds that `tab`.
 */
export function IntroWindow({ onClose, via = 'boot', study = false }: { onClose: () => void; via?: IntroVia; study?: boolean }) {
  const language = useAppStore((s) => s.language);
  const startRef = useRef<HTMLButtonElement>(null);
  const [slides] = useState(() => (study ? studySlides() : SLIDES));
  const [index, setIndex] = useState(0);
  const [tab, setTab] = useState<IntroTab>('intro');
  const [dontShow, setDontShow] = useState(introHidden);
  // The points paragraph on What is a shader? follows the budget slide's rule.
  const showCost = !study || introShowsBudget(evalTask());
  // The Intro page's height, read as another tab opens, so the window keeps its size.
  const pageRef = useRef<HTMLDivElement>(null);
  const [pageHeight, setPageHeight] = useState<number | null>(null);
  const tabRefs = useRef<Partial<Record<IntroTab, HTMLButtonElement | null>>>({});
  const last = slides.length - 1;
  const seen = useRef(new Set<number>([0]));
  const go = (i: number) => {
    const to = Math.max(0, Math.min(last, i));
    if (to === index) return;
    seen.current.add(to);
    if (study) evalLog('intro-slide', { slide: slides[to].id, n: to + 1 });
    setIndex(to);
  };

  const showTab = (to: IntroTab) => {
    if (to === tab) return;
    if (tab === 'intro' && pageRef.current) setPageHeight(pageRef.current.offsetHeight);
    if (study) evalLog('intro-slide', to !== 'intro' ? { tab: to } : { tab: to, slide: slides[index].id, n: index + 1 });
    setTab(to);
  };

  const close = () => {
    if (study) {
      evalLog('intro-close', {
        slide: slides[index].id,
        seen: seen.current.size,
        of: slides.length,
        ...(tab !== 'intro' ? { tab } : {}),
      });
    } else {
      setIntroHidden(dontShow);
    }
    onClose();
  };

  // Mount = opened. `slide` is the first one shown, so a session that never
  // pages still records which slide it saw. Once per mount (the window is
  // unmounted on close): the ref keeps StrictMode's dev re-run of the effect
  // from logging a second open.
  const openLogged = useRef(false);
  useEffect(() => {
    if (!study || openLogged.current) return;
    openLogged.current = true;
    evalLog('intro-open', { via, slide: slides[0].id, of: slides.length });
  }, [study, via, slides]);

  const inertOutside = useInertOutside();

  useModalKeys(true, (e) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      // An open setting list (the language button's) closes first.
      if (!closeSettingMenu()) close();
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      const left = e.key === 'ArrowLeft';
      // On a focused tab the arrows move between the tabs (the ARIA tabs
      // pattern); elsewhere they page the slides, on the Intro tab only.
      const onTab = (e.target as Element | null)?.closest?.('[role="tab"]');
      if (!onTab && tab !== 'intro') return;
      e.stopPropagation();
      e.preventDefault();
      if (onTab) {
        const to = TABS[(TABS.findIndex((x) => x.id === tab) + (left ? TABS.length - 1 : 1)) % TABS.length].id;
        showTab(to);
        tabRefs.current[to]?.focus();
      } else {
        go(index + (left ? -1 : 1));
      }
    }
  }, true);

  useEffect(() => startRef.current?.focus(), []);

  const { Scene, caption } = slides[index];
  const slideName = (i: number) =>
    fillTemplate(t('Hint {n} of {total}', language), { n: String(i + 1), total: String(slides.length) });

  return createPortal(
    <div
      ref={inertOutside}
      className="csv-import-modal__backdrop"
      onClick={close}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => e.preventDefault()}
    >
      <div
        className="csv-import-modal__panel fs-intro__panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby={tabId(tab)}
        aria-describedby={tab === 'intro' ? 'fs-intro-caption' : undefined}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="fs-intro__head">
          <div className="fs-intro__tabs" role="tablist">
            {TABS.map(({ id, label }) => (
              <button
                key={id}
                ref={(el) => {
                  tabRefs.current[id] = el;
                }}
                type="button"
                role="tab"
                id={tabId(id)}
                aria-selected={tab === id}
                aria-controls="fs-intro-page"
                tabIndex={tab === id ? 0 : -1}
                className={`fs-intro__tab${tab === id ? ' fs-intro__tab--on' : ''}`}
                data-label={t(label, language)}
                onClick={() => showTab(id)}
              >
                {t(label, language)}
              </button>
            ))}
          </div>
          <LangSwitch named />
        </div>

        <div
          ref={pageRef}
          className={`fs-intro__page${tab !== 'intro' ? ' fs-intro__page--scroll' : ''}`}
          id="fs-intro-page"
          role="tabpanel"
          aria-labelledby={tabId(tab)}
          // Focusable while it scrolls, so the keyboard can scroll it.
          tabIndex={tab !== 'intro' ? 0 : undefined}
          style={tab !== 'intro' && pageHeight ? { height: pageHeight } : undefined}
        >
          {tab === 'keys' ? (
            <KeysTab language={language} />
          ) : tab === 'shader' ? (
            <ShaderTab language={language} showCost={showCost} />
          ) : (
            <>
              <div className="fs-intro__body">
                {/* Each arrow keeps its column when it has nowhere to go, so the
                    stage never shifts between slides. */}
                <button
                  className="fs-intro__arrow"
                  style={{ visibility: index > 0 ? 'visible' : 'hidden' }}
                  title={t('Previous hint', language)}
                  aria-label={t('Previous hint', language)}
                  onClick={() => go(index - 1)}
                >
                  ‹
                </button>
                <div className="fs-intro__slide">
                  <Scene key={index} />
                </div>
                <button
                  className="fs-intro__arrow"
                  style={{ visibility: index < last ? 'visible' : 'hidden' }}
                  title={t('Next hint', language)}
                  aria-label={t('Next hint', language)}
                  onClick={() => go(index + 1)}
                >
                  ›
                </button>
              </div>

              <div className="fs-intro__dots" role="group" aria-label={slideName(index)}>
                {slides.map((_, i) => (
                  <button
                    key={i}
                    className={`fs-intro__dot${i === index ? ' fs-intro__dot--on' : ''}`}
                    title={slideName(i)}
                    aria-label={slideName(i)}
                    aria-current={i === index ? 'step' : undefined}
                    onClick={() => go(i)}
                  />
                ))}
              </div>

              <div className="csv-import-modal__message fs-intro__caption" id="fs-intro-caption">
                {t(caption, language)}
              </div>
            </>
          )}
        </div>

        <div className="fs-intro__actions">
          <button ref={startRef} className="csv-import-modal__button csv-import-modal__button--yes fs-intro__start" onClick={close}>
            {t('Start', language)}
          </button>
          {!study && (
            <label className="fs-intro__again">
              <input type="checkbox" checked={dontShow} onChange={(e) => setDontShow(e.target.checked)} />
              {t('Don’t show this again', language)}
            </label>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
