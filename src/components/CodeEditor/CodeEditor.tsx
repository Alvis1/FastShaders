import './monacoSetup';
import { contributingOutputs, isIndexSection, materialPartsMirrorPlanAcross, mirrorPlanKey, moduleSettingsOutput, outputMaterials, readModelSignature } from '@/utils/outputMaterials';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Editor, { type OnMount } from '@monaco-editor/react';
import { useAppStore } from '@/store/useAppStore';
import { t } from '@/i18n';
import { registerTSLLanguage } from './tslLanguage';
import { tslToShaderModule, type PropertyInfo } from '@/engine/tslToShaderModule';
import { collectShaderProperties, shaderBaseName } from '@/engine/exportShader';
import { buildAFrameEmbedHTML, bundledModelForPage, readPreviewGeometry, type AFrameBundledModel } from '@/engine/tslToAFrameHTML';
import { exportFormatFor, exportModelChoice, exportModelFile } from '@/engine/exportModel';
import { buildThreeEmbedHTML } from '@/engine/tslToThreeHTML';
import { MARCH_WINDOW_GEOMETRY } from '@/engine/tslToPreviewHTML';
import { marchWindowRadius } from '@/utils/sdfPartition';
import { getUnwrappedEdges } from '@/engine/cpuEvaluator';
import { detectMeshKind } from '@/utils/previewMesh';
import { isSplatKind } from '@/utils/splatSniff';
import { requestPreviewModelLoad } from '@/utils/previewModelDrop';
import { evalLog } from '@/eval/telemetry';
import { isEvalMode } from '@/eval/evalMode';
import { requestShaderImport } from '@/utils/shaderDropRequest';
import { IMPORT_BUTTON_TITLE, IMPORT_FILE_ACCEPT, requestFileImport } from '@/utils/fileImport';
import { GLB_EXPORT_KEYS } from '@/utils/glbExportCopy';
import { fillTemplate } from '@/utils/fillTemplate';
import { importCostJsonText } from '@/utils/costJsonImport';
import { getNodeValues } from '@/types';
import { panelText } from '@/utils/codeDraft';
import type { OutputNodeData } from '@/types';
import { useNodeCodeHighlight } from './useNodeCodeHighlight';
import { AiPromptDialog } from './AiPromptDialog';
import './CodeEditor.css';

/** The tab label's note for a graph with import-built index sections: the
 *  page shows a primitive, where those sections cannot apply. */
const INDEX_SECTIONS_TAB_NOTE =
  "This shader's material sections are built for a glTF model; this page shows a primitive, so they do not apply here.";

type CodeTab = 'tsl' | 'script' | 'three';

const BASE_EDITOR_OPTIONS = {
  minimap: { enabled: false },
  fontSize: 14,
  fontFamily: 'var(--font-mono)',
  lineNumbers: 'on' as const,
  scrollBeyondLastLine: false,
  automaticLayout: true,
  tabSize: 2,
  wordWrap: 'on' as const,
  padding: { top: 12 },
  renderLineHighlight: 'gutter' as const,
  overviewRulerBorder: false,
  // SUGGESTIONS ARE OFFERED, NEVER APPLIED BEHIND YOUR BACK. Monaco's defaults
  // accept the highlighted suggestion on Enter AND on a commit character, which
  // in a panel backed by the TSL type declarations means typing an identifier
  // the editor does not recognise and pressing Enter silently replaces it with
  // one it does. This is a shader editor: property names, node variable names
  // and half-written experiments are all "words Monaco has never heard of", so
  // the editor must not correct them. Tab still accepts a suggestion, which is
  // the deliberate gesture; Enter is a newline again.
  acceptSuggestionOnEnter: 'off' as const,
  acceptSuggestionOnCommitCharacter: false,
};

const READONLY_EDITOR_OPTIONS = { ...BASE_EDITOR_OPTIONS, readOnly: true };

/**
 * How long the generated TSL must hold still before it is pushed into Monaco
 * and re-assembled into the A-Frame page.
 *
 * `code` advances once per graph→code pass, and that pass runs on every
 * DragNumberInput pointermove (useSyncEngine re-runs on any semantically
 * different nodes/edges identity; a scrub rounds to 4 decimals, so consecutive
 * frames essentially always differ). Undebounced, one scrub frame costs:
 * @monaco-editor/react materializing the whole document with `getValue()`,
 * a full-range `executeEdits`, a re-tokenize and one `pushUndoStop` — leaving
 * an undo element per sub-pixel frame, each retaining the superseded document,
 * so Ctrl+Z in the code panel then walks back one scrub frame at a time — plus,
 * with the A-Frame tab open, a whole `tslToShaderModule` rebuild (measured
 * 2–7 ms) and a re-tokenize of the regenerated HTML page.
 *
 * The 3D preview was debounced for exactly this gesture
 * (ShaderPreview's PREVIEW_REBUILD_DEBOUNCE_MS); this surface never was. Same
 * window, so a scrub settles both at once.
 */
const CODE_SETTLE_MS = 200;

export function CodeEditor() {
  // What the panel SHOWS: the text an Apply kept because part of it did not
  // reach the graph (utils/codeDraft.ts), else the graph's own code.
  const code = useAppStore(panelText);
  // While a text is kept, the module the embed tabs read is the store's `code`
  // (the graph's), never the panel's text. It holds still for as long as the
  // hold does, so it needs no settling; null (and stable) otherwise.
  const heldModuleCode = useAppStore((s) => (s.codeDraft ? s.code : null));
  const language = useAppStore((s) => s.language);
  const codeErrors = useAppStore((s) => s.codeErrors);
  const setCode = useAppStore((s) => s.setCode);
  const requestCodeSync = useAppStore((s) => s.requestCodeSync);
  const codeEditorTheme = useAppStore((s) => s.codeEditorTheme);
  // The exported module's file name — what the generated index.html loads.
  // shaderBaseName is the SAME stem buildShaderBundle writes, so the page's
  // `src:` and the downloaded file agree without the user renaming anything.
  const shaderName = useAppStore((s) => s.shaderName);
  const editorRef = useRef<Parameters<OnMount>[0] | null>(null);
  // The selected node's code, marked in the TSL editor (never in a study).
  const attachHighlight = useNodeCodeHighlight();

  // The settled copy of `code` — see CODE_SETTLE_MS. Everything expensive reads
  // THIS one (Monaco's model, the A-Frame module); `code` itself stays live for
  // Apply, for the store and for the empty-editor hint, which must follow the
  // user's own typing frame by frame.
  const [settledCode, setSettledCode] = useState(code);
  // The text Monaco shows — what a keystroke edits, which during the settle
  // window is an OLDER pass than the store's `code` (handleChange's `base`).
  // Child effects run first, so by this one @monaco-editor/react has pushed it.
  const shownRef = useRef(settledCode);
  useEffect(() => { shownRef.current = settledCode; }, [settledCode]);
  useEffect(() => {
    if (code === settledCode) {
      // Nothing to schedule — but the `value` prop can no longer CHANGE from
      // here, and @monaco-editor/react only pushes on a changed prop, so the
      // model would silently keep whatever the user typed. Reachable when an
      // external write (an undo, an import) restores exactly the pre-keystroke
      // text inside the settle window: rare, self-correcting on the next
      // differing write, and this closes it outright.
      const editor = editorRef.current;
      if (editor && editor.getValue() !== code) {
        editor.setValue(code);
        shownRef.current = code;
      }
      return;
    }
    const id = window.setTimeout(() => setSettledCode(code), CODE_SETTLE_MS);
    return () => window.clearTimeout(id);
  }, [code, settledCode]);

  // ── Node-derived inputs, without a whole-array subscription ──────────────
  // `s.nodes` gets a NEW identity on every drag pointermove, so subscribing to
  // it re-rendered this whole panel (both Monaco element trees) at pointer rate
  // AND re-fired the scriptCode memo below, a whole module rebuild per frame for
  // a read-only display tab. Same two conversions the 3D preview already uses.
  //
  // Material settings: a narrow reference selector. A position/selection-only
  // notify replaces the node OBJECT but keeps its `.data` — and therefore its
  // materialSettings — reference, so Object.is bails. (ShaderPreview's
  // `rawMaterialSettings` selector holds the identical dependency on that fact.)
  //
  // `moduleSettingsOutput` (D1): these four keys are written at MODULE level,
  // so an untargeted Output owns them whenever one exists — the same read
  // exportShader's `buildExportModule` makes, or the tab would show a module
  // the download does not produce.
  const rawMaterialSettings = useAppStore(
    (s) =>
      (moduleSettingsOutput(s.nodes)?.data as
        | OutputNodeData
        | undefined)?.materialSettings,
  );
  // While a Raymarch Output drives (Field OR Density wired), the module is
  // double-sided (exportShader's marchMaterialSettings — the march starts at
  // the camera on a back face) and the A-Frame page renders through the march
  // window SPHERE: `<a-sphere radius=…>`, not a box. `getUnwrappedEdges` is the
  // ctx-memoized unwrap (read-only), as in ShaderPreview's identical selector.
  const marchWindow = useAppStore((s) => marchWindowRadius(s.nodes, getUnwrappedEdges(s.nodes, s.edges)));
  const sdfDrives = marchWindow !== null;
  const materialSettings = useMemo(
    () => (sdfDrives ? { ...rawMaterialSettings, side: 'double' as const } : rawMaterialSettings),
    [rawMaterialSettings, sdfDrives],
  );
  const [activeTab, setActiveTab] = useState<CodeTab>('tsl');
  const [copied, setCopied] = useState(false);

  // Declared property list — the cheap-key two-step (as ShaderNode's `edgeKey`):
  // fold every property node's type/name/default into ONE primitive string, in
  // nodes order (the order buildShaderModule's duplicate-name disambiguation
  // and buildHeader's dedupe both walk), then rebuild the array from
  // getState() only when that string changes.
  //
  // This list CANNOT be folded into `code`: renaming the second of two
  // same-named properties from `x` to `x2` leaves the emitted TSL BYTE-
  // IDENTICAL (claimName already emitted `x`/`x2`) while adding an `x2` row to
  // the module's <a-entity> usage header. Pinned by tslToShaderModule.test.ts.
  const propertiesKey = useAppStore((s) => {
    let key = '';
    for (const n of s.nodes) {
      const rt = n.data.registryType;
      if (rt !== 'property_float' && rt !== 'property_color') continue;
      const v = getNodeValues(n);
      // JSON.stringify makes each name/hex span SELF-DELIMITING (it escapes any
      // embedded quote), so the concatenation is unambiguous while staying
      // PRINTABLE. ShaderNode's `edgeKey` folds its key with raw \u0000/\u0001
      // separators; that is deliberately NOT copied here, because a raw NUL byte
      // in a source file makes grep/ripgrep classify it as binary and silently
      // skip the file (SoundNode.tsx/OutputNode.tsx trip exactly that today).
      key += rt === 'property_color'
        ? `c${JSON.stringify(String(v.name ?? 'color1'))}${JSON.stringify(String(v.hex ?? '#ff0000'))}`
        : `f${JSON.stringify(String(v.name ?? 'property1'))}${Number(v.value ?? 1.0)}`;
      // The EMITTED name too: the namer renames a property a driving march or
      // splat would shadow (`bend` → `bend2`) without touching its node.
      key += `${JSON.stringify(s.nodeVarNames[n.id] ?? '')};`;
    }
    return key;
  });
  // The SAME implementation the Download-Shader bundle uses, so the A-Frame tab
  // cannot drift from the file the user actually gets (`collectShaderProperties`
  // — this was a byte-for-byte hand copy of it).
  const properties: PropertyInfo[] = useMemo(
    () => {
      const s = useAppStore.getState();
      return collectShaderProperties(s.nodes, (id) => s.nodeVarNames[id]);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [propertiesKey],
  );

  const handleMount: OnMount = useCallback((editor, monaco) => {
    editorRef.current = editor;
    registerTSLLanguage(monaco);
    attachHighlight(editor, monaco);
  }, [attachHighlight]);

  const handleChange = useCallback(
    (value: string | undefined) => {
      if (value !== undefined) {
        // `base`: the text this edit was made ON, so an Apply reads that
        // text's scope even when a newer pass has not settled into Monaco yet.
        const base = shownRef.current;
        shownRef.current = value;
        setCode(value, 'code', undefined, { base });
      }
    },
    [setCode]
  );

  // Ctrl+S / Cmd+S shortcut. The eval 'code-apply' event lives at these two
  // Apply GESTURES rather than in store.requestCodeSync, because projectImport
  // also calls requestCodeSync on the bare-script import path — logging there
  // would count imports as user Applies.
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 's') {
        e.preventDefault();
        evalLog('code-apply');
        requestCodeSync();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [requestCodeSync]);

  // Only compute export code when that tab is active; catch errors to avoid blank tabs.
  // The module keeps its image PLACEHOLDERS (never inlined here): neither page
  // below shows it — `buildAFrameEmbedHTML` and `buildThreeEmbedHTML` read only
  // its schema rows and its `positionNode:` test, and load the module by file
  // name — and a base64 payload holds no `:`, so inlining could not change
  // either read. It used to inline, which cost 71 ms (three images at the web
  // cap) to 733 ms (desktop) of main thread per settled edit while a tab was
  // open, for bytes nobody saw (threeEmbed.test.ts pins the pages identical
  // either way). With no payload resolved, no nodes are read, so this memo
  // needs no settled {code, nodes} pair (components/Preview/settledPreview.ts).
  // Everything the module reads that the generated code does NOT carry —
  // materialSettings (graphToCode never emits the DEFAULT material's settings;
  // an added material's four keys ride inside `parts` in the code itself) and
  // the declared property list
  // (a duplicate-name rename changes the header with identical TSL) — is a real
  // dep below.
  // The Output's loader-0.6 MIRROR plan (module-only, R7): the index
  // sections' GLTFLoader mesh names ride node data, not the code, so the tab
  // needs them as a real dep. Two-step, like every per-notify read here: a
  // cheap string key, then the plan rebuilt from getState() when it moves.
  const mirrorKey = useAppStore((s) => mirrorPlanKey(materialPartsMirrorPlanAcross(contributingOutputs(s.nodes))));
  // Import-built INDEX sections target a glTF model's materials, while the
  // Three.js tab — and the A-Frame tab whenever it stands on no model at all
  // (`aframeOnModel` null below) — hangs the shader on a PRIMITIVE: the tab
  // label says so, since the page itself carries no comments. (A page on an
  // OBJ gets no note: it is not a primitive, and the sections are dormant on
  // an OBJ in the editor too.) A boolean selector, so an ordinary edit
  // re-renders nothing.
  //
  // Asked of the CONTRIBUTING set, never of the DEFAULT Output: since the
  // Output split the untargeted default carries neither a signature nor an
  // index section (they live on the index NODES), so the old "first Output in
  // array order" read answered false for every import-built shader and the
  // label quietly stopped saying what the tab could not do.
  const hasIndexSections = useAppStore((s) =>
    contributingOutputs(s.nodes).some(
      (n) => readModelSignature(n.data) !== null && outputMaterials(n).some(isIndexSection),
    ),
  );
  const materialPartsMirror = useMemo(
    () => materialPartsMirrorPlanAcross(contributingOutputs(useAppStore.getState().nodes)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mirrorKey],
  );
  const scriptCode = useMemo(() => {
    if (activeTab !== 'script' && activeTab !== 'three') return '';
    try {
      return tslToShaderModule(
        heldModuleCode ?? settledCode,
        materialSettings,
        properties,
        materialPartsMirror,
      );
    } catch (e) {
      return `// Export error: ${e instanceof Error ? e.message : String(e)}`;
    }
    // settledCode, not `code`: this tab is a read-only snapshot, so it can wait
    // out a scrub (CODE_SETTLE_MS) instead of rebuilding the whole module per
    // pointermove.
  }, [settledCode, heldModuleCode, activeTab, materialSettings, properties, materialPartsMirror]);

  // ── The A-Frame tab: a copy-ready index.html, and nothing else ──────────
  //
  // The page follows what the preview SHOWS and which model EXPORT ships, both
  // read live from the store below. Only the fallback — before the pane has
  // reported its shape, and always in a study session, whose page stays what
  // it was — is localStorage-backed (it fires no change event), so that read
  // is a SNAPSHOT taken when the tab is opened (`fallbackGeometry`), and
  // `embedStamp` is what re-takes it.
  const [embedStamp, setEmbedStamp] = useState(0);

  const jsFileName = useMemo(() => `${shaderBaseName(shaderName)}.js`, [shaderName]);
  const glbFileName = useMemo(() => `${shaderBaseName(shaderName)}.glb`, [shaderName]);
  // Which file the EXPORT button would write right now (a string selector, so
  // it is stable): EXPORT is contextual, so with a packable model on screen
  // it is the `.glb` and the A-Frame page hangs the shader on the MODEL.
  const exportFormat = useAppStore((s) => exportFormatFor(s, isEvalMode(), 'primary'));
  // Otherwise, the model the `.zip` ships under models/ (an OBJ on screen) —
  // the page hangs the `.js` on it (tslToAFrameHTML's `bundledModel`). Asked
  // of the SAME decision the EXPORT button builds from, so it follows a model
  // dropped or removed and the Model dropdown live. A string selector
  // (`<kind>|<file>`, or ''; the kind is one of three bare words, so the
  // first `|` splits it), rebuilt into the pair once per change below.
  const bundledModelKey = useAppStore((s) => {
    // A study session asks the same decision with its own export rule (the
    // package's shader follows the document: the loaded model, never a
    // built-in shape) — since 2026-11-10; through the first study round the
    // page stayed a primitive there.
    const choice = exportModelChoice(s, isEvalMode(), 'primary');
    const m = choice && bundledModelForPage(exportModelFile(choice), choice.kind === 'builtin' ? choice.shape : null);
    return m ? `${m.kind}|${m.file}` : '';
  });
  const bundledModel = useMemo<AFrameBundledModel | null>(() => {
    const bar = bundledModelKey.indexOf('|');
    return bar < 0
      ? null
      : { kind: bundledModelKey.slice(0, bar) as AFrameBundledModel['kind'], file: bundledModelKey.slice(bar + 1) };
  }, [bundledModelKey]);
  // The Gaussian splat the document holds, for a splat shader's Three.js page
  // (tslToThreeHTML loads it from models/<name>, where the `.zip` puts it).
  // A string selector (`<kind>|<file>`, or ''), split once per change below.
  const splatFileKey = useAppStore((s) => {
    const choice = exportModelChoice(s, isEvalMode(), 'primary');
    const f = choice && choice.kind === 'dropped' ? exportModelFile(choice) : null;
    return f && isSplatKind(f.kind) ? `${f.kind}|${f.name}` : '';
  });
  const splatFile = useMemo(() => {
    const bar = splatFileKey.indexOf('|');
    return bar < 0 ? null : { kind: splatFileKey.slice(0, bar), name: splatFileKey.slice(bar + 1) };
  }, [splatFileKey]);
  // What the 3D pane RENDERS (ShaderPreview reports it to the store), so the
  // page follows the Model dropdown live. Before the pane has reported, the
  // persisted choice is read instead — the march window while a Raymarch
  // Output drives, the same rule the preview applies.
  const shownGeometry = useAppStore((s) => s.previewShape?.geometry ?? null);
  const fallbackGeometry = useMemo(
    () => (marchWindow !== null ? MARCH_WINDOW_GEOMETRY : readPreviewGeometry()),
    // embedStamp is the deliberate re-read trigger (the tab being opened).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [marchWindow, embedStamp],
  );
  const pageGeometry = shownGeometry ?? fallbackGeometry;
  // Which model the A-Frame page stands on: the `.glb` itself, the bundle's
  // model, or neither (a primitive).
  const aframeOnModel = exportFormat === 'glb' ? 'glb' : bundledModel ? bundledModel.kind : null;

  const embedHtml = useMemo(() => {
    if (activeTab !== 'script') return '';
    try {
      return buildAFrameEmbedHTML(scriptCode, {
        shaderFile: jsFileName,
        ...(exportFormat === 'glb' ? { modelFile: glbFileName } : { bundledModel }),
        title: shaderName,
        geometry: pageGeometry,
        marchWindow: marchWindow ?? 1,
      });
    } catch (e) {
      return `<!-- Export error: ${e instanceof Error ? e.message : String(e)} -->`;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scriptCode, jsFileName, glbFileName, exportFormat, bundledModel, shaderName, activeTab, marchWindow, pageGeometry]);

  // The Three.js drop-in page. Same inputs and the same geometry rule as the
  // A-Frame page above — the same shader, differing only in what host it is
  // wired into — except that it never loads a mesh model: it stays on the
  // primitive. A splat shader's page loads the splat instead (tslToThreeHTML).
  const threeHtml = useMemo(() => {
    if (activeTab !== 'three') return '';
    try {
      return buildThreeEmbedHTML(scriptCode, {
        shaderFile: jsFileName,
        title: shaderName,
        geometry: pageGeometry,
        marchWindow: marchWindow ?? 1,
        splatFile,
      });
    } catch (e) {
      return `<!-- Export error: ${e instanceof Error ? e.message : String(e)} -->`;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scriptCode, jsFileName, shaderName, activeTab, marchWindow, pageGeometry, splatFile]);

  // Whichever embed tab is open — the button sits in a bar shared by both, so
  // copying the A-Frame page from the Three.js tab is the bug this guards.
  const handleCopyEmbed = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(activeTab === 'three' ? threeHtml : embedHtml);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard API is unavailable in insecure contexts; the text is still
      // selectable in the editor, so failing quietly is right here.
    }
  }, [activeTab, embedHtml, threeHtml]);

  const isTSL = activeTab === 'tsl';

  const fileInputRef = useRef<HTMLInputElement>(null);
  // The "?" before the TSL tab: the prompt for another AI (AiPromptDialog).
  const [aiPromptOpen, setAiPromptOpen] = useState(false);
  const closeAiPrompt = useCallback(() => setAiPromptOpen(false), []);

  const handleLoadScript = useCallback(() => {
    fileInputRef.current?.click();
  }, []);

  // A file DROPPED on the code panel. Project/script import logic is shared
  // with the canvas drop (src/engine/projectImport.ts); a dropped shader asks
  // Open or Add (the dialog). The Import BUTTON is not this path: it opens
  // every kind of file through the canvas's router (utils/fileImport.ts), and
  // a picked file is already an instruction to open it, so it never asks.
  const importScriptFile = useCallback((file: File) => {
    // A 3D model is not a script: hand it to the 3D preview's own model path
    // (utils/previewModelDrop.ts), exactly as the canvas does, so every surface
    // validates and announces a model the same way. Before anything else here,
    // since the shader path below would read a .glb as a script.
    if (detectMeshKind(file.name) !== null) {
      requestPreviewModelLoad(file);
      return;
    }
    // A benchmark complexity patch / suggestion .json reprices node costs (adds
    // a measured device profile) — it is NOT a shader script, so handle it
    // before the shader path. Adversarial: the cost parsers validate.
    if (/\.json$/i.test(file.name)) {
      file.text()
        .then((text) => {
          if (!importCostJsonText(text, file.name, language)) {
            window.alert(t('That JSON is not a recognizable complexity patch or bench suggestion.', language));
          }
        })
        .catch(() => window.alert(t('Could not read that file.', language)));
      return;
    }
    // The dropped-shader dialog owns the import and every message about it
    // from here; the tab still switches, but only once something landed.
    requestShaderImport(file, 'dom', (outcome) => { if (outcome === 'imported') setActiveTab('tsl'); });
  }, [language]);

  // Import: every picked file goes to the canvas's router, the one the
  // canvas's own Import button uses.
  const handleFileChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    requestFileImport(files);
  }, []);

  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const dragDepthRef = useRef(0);

  const isFileDrag = (e: React.DragEvent) =>
    Array.from(e.dataTransfer.types).includes('Files');

  const handleDragEnter = useCallback((e: React.DragEvent) => {
    if (!isFileDrag(e)) return;
    e.preventDefault();
    dragDepthRef.current += 1;
    setIsDraggingFile(true);
  }, []);

  const handleDragOver = useCallback((e: React.DragEvent) => {
    if (!isFileDrag(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  }, []);

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    if (!isFileDrag(e)) return;
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setIsDraggingFile(false);
  }, []);

  const handleDrop = useCallback((e: React.DragEvent) => {
    if (!isFileDrag(e)) return;
    e.preventDefault();
    dragDepthRef.current = 0;
    setIsDraggingFile(false);
    const file = e.dataTransfer.files[0];
    if (!file) return;
    // A 3D model is accepted too: importScriptFile hands it to the 3D preview.
    if (detectMeshKind(file.name) === null && !/\.(js|mjs|tsl|zip|json)$/i.test(file.name)) {
      window.alert(
        t('{name} is not a shader script (.js / .mjs / .tsl), a FastShaders .zip, a 3D model (.obj / .glb / .gltf), a Gaussian splat (.splat / .spz / .ply / .ksplat), or a benchmark complexity .json.', language)
          .replace('{name}', () => `“${file.name}”`),
      );
      return;
    }
    importScriptFile(file);
  }, [importScriptFile, language]);

  return (
    <div
      className="code-editor"
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept={IMPORT_FILE_ACCEPT}
        style={{ display: 'none' }}
        onChange={handleFileChange}
      />
      {isDraggingFile && (
        <div className="code-editor__drop-overlay">
          <div className="code-editor__drop-msg">
            <div className="code-editor__drop-title">{t('Drop shader file', language)}</div>
            <div className="code-editor__drop-sub">{t('.js / .mjs / .tsl or FastShaders .zip replaces the shader — or drop a benchmark complexity.json to reprice nodes', language)}</div>
          </div>
        </div>
      )}
      <div className="code-editor__tabbar">
        <div className="code-editor__tabs">
          {/* The "?" leads the row, just before the TSL tab (owner,
              2026-11-26), on every tab so the row never shifts. No frame, and
              never in a study session: a written request to an outside AI is
              the same help the generator is gated off for there
              (docs/dev/eval-mode.md). */}
          {!isEvalMode() && (
            <button
              type="button"
              className="code-editor__help"
              onClick={() => setAiPromptOpen(true)}
              title={t('Write TSL with another AI', language)}
              aria-label={t('Write TSL with another AI', language)}
              aria-haspopup="dialog"
            >
              ?
            </button>
          )}
          {/* `data-label`: each tab reserves its bold width (CodeEditor.css). */}
          <button
            type="button"
            className={`code-editor__tab ${activeTab === 'tsl' ? 'code-editor__tab--active' : ''}`}
            data-label="TSL"
            onClick={() => setActiveTab('tsl')}
          >
            TSL
          </button>
          <button
            type="button"
            className={`code-editor__tab ${activeTab === 'script' ? 'code-editor__tab--active' : ''}`}
            data-label="A-Frame"
            onClick={() => {
              setActiveTab('script');
              setEmbedStamp((n) => n + 1);
            }}
          >
            A-Frame
          </button>
          <button
            type="button"
            className={`code-editor__tab ${activeTab === 'three' ? 'code-editor__tab--active' : ''}`}
            data-label="Three.js"
            onClick={() => {
              setActiveTab('three');
              setEmbedStamp((n) => n + 1);
            }}
          >
            Three.js
          </button>
        </div>
        <div className="code-editor__actions">
          {isTSL && codeErrors.length > 0 && (() => {
            const errorCount = codeErrors.filter(e => e.severity !== 'warning').length;
            const warnCount = codeErrors.filter(e => e.severity === 'warning').length;
            return errorCount > 0 ? (
              <span className="code-editor__badge">
                {errorCount} {t(errorCount > 1 ? 'errors' : 'error', language)}
              </span>
            ) : warnCount > 0 ? (
              <span className="code-editor__badge code-editor__badge--warn">
                {warnCount} {t(warnCount > 1 ? 'warnings' : 'warning', language)}
              </span>
            ) : null;
          })()}
          {isTSL && (
            <button
              className="code-editor__btn code-editor__btn--apply"
              onClick={() => {
                evalLog('code-apply');
                requestCodeSync();
              }}
              title={t('Compile this TSL into the node graph — your work is auto-saved separately', language)}
            >
              {t('Apply', language)}
            </button>
          )}
          {isTSL && (
            <button className="code-editor__btn code-editor__btn--accent" onClick={handleLoadScript} title={t(IMPORT_BUTTON_TITLE, language)}>
              {t('Import', language)}
            </button>
          )}
          {!isTSL && (
            <>
              {/* The tab holds ONE file. This label is the ONLY place the two
                  install facts are stated — put the file beside it, and serve
                  the folder — because the page itself carries no comments and
                  the loader `fetch`es the module, which a double-clicked
                  file:// page silently fails (a plain white default-material
                  primitive, one console line, nothing on screen). Keep them
                  here if the page stays comment-free. In `.glb` mode the
                  A-Frame page loads the MODEL instead (and needs loader 0.8,
                  which it loads itself), while the Three.js page stays on the
                  `.js` export — so each names its own file. In bundle mode
                  with a model the `.zip` ships, the A-Frame page loads that
                  model from models/, so the label names both files. */}
              <span
                className="code-editor__filename"
                title={
                  (activeTab === 'three'
                    ? fillTemplate(
                        t(
                          exportFormat === 'glb'
                            ? GLB_EXPORT_KEYS.tabThreeGlb
                            : 'A ready-to-run Three.js page. Put {file} next to it and serve the folder over http(s) — file:// blocks the shader load.',
                          language,
                        ),
                        { file: jsFileName },
                      )
                    : exportFormat === 'glb'
                      ? fillTemplate(t(GLB_EXPORT_KEYS.tabAFrameGlb, language), { file: glbFileName })
                      : bundledModel
                        ? fillTemplate(
                            t('A ready-to-run VR page on the model the export .zip carries. Put {file} and models/{model} next to it and serve the folder over http(s) — file:// blocks the shader load.', language),
                            { file: jsFileName, model: bundledModel.file },
                          )
                        : fillTemplate(
                            t('A ready-to-run VR page. Put {file} next to it and serve the folder over http(s) — file:// blocks the shader load.', language),
                            { file: jsFileName },
                          )) +
                  // Only for a page that really shows a PRIMITIVE: the .glb and a
                  // bundled glTF/GLB load the MODEL, where the sections apply, and
                  // an OBJ page is no primitive (the note would say it is).
                  (hasIndexSections && (activeTab === 'three' || aframeOnModel === null)
                    ? ' ' + t(INDEX_SECTIONS_TAB_NOTE, language)
                    : '')
                }
              >
                index.html
              </span>
              <button className="code-editor__btn code-editor__btn--accent" onClick={handleCopyEmbed}>
                {copied ? t('Copied', language) : t('Copy', language)}
              </button>
            </>
          )}
        </div>
      </div>
      {isTSL && codeErrors.length > 0 && (() => {
        const errors = codeErrors.filter(e => e.severity !== 'warning');
        const warnings = codeErrors.filter(e => e.severity === 'warning');
        return (
          <div className={errors.length > 0 ? 'code-editor__banner' : 'code-editor__banner code-editor__banner--warn'}>
            {errors.map((err, i) => (
              <div key={`e${i}`} className="code-editor__banner-line">
                {err.line ? t('Line {n}: ', language).replace('{n}', String(err.line)) : ''}{err.message}
              </div>
            ))}
            {warnings.map((err, i) => (
              <div key={`w${i}`} className="code-editor__banner-line code-editor__banner-line--warn">
                {err.line ? t('Line {n}: ', language).replace('{n}', String(err.line)) : ''}{err.message}
              </div>
            ))}
            {errors.length > 0 ? (
              <div className="code-editor__error-hint">{t('Fix the errors above, then press Apply to update the node view.', language)}</div>
            ) : (
              <>
                {/* Only an unknown function is KEPT (ParseError.kept); every
                    other warning quotes code that never reached the graph —
                    dropped code, owner 2026-11-26. Shown in a study session
                    too, by owner decision. */}
                {warnings.some((w) => w.kept) && (
                  <div className="code-editor__error-hint">{t('Unknown functions are preserved as-is in the graph.', language)}</div>
                )}
                {warnings.some((w) => !w.kept) && (
                  <div className="code-editor__error-hint">{t('The code these lines quote did not reach the graph. Write it the way they say and press Apply again.', language)}</div>
                )}
              </>
            )}
          </div>
        );
      })()}
      <div className="code-editor__body">
        {/* TSL editor — always mounted, hidden when not active */}
        <div className="code-editor__pane" style={{ display: isTSL ? 'block' : 'none' }}>
          <Editor
            height="100%"
            defaultLanguage="javascript"
            value={settledCode}
            onChange={handleChange}
            onMount={handleMount}
            theme={codeEditorTheme}
            options={BASE_EDITOR_OPTIONS}
          />
          {isTSL && code.trim() === '' && !isDraggingFile && (
            <div className="code-editor__empty-hint">
              {t('// Drop a .js / .zip shader or a benchmark complexity.json here, or click Import above.', language)}
            </div>
          )}
        </div>
        {/* The A-Frame drop-in page (read-only). `path` gives it its own Monaco
            model so it is tokenized as HTML, not as the TSL editor's JS. */}
        {activeTab === 'script' && (
          <div className="code-editor__pane">
            <Editor
              height="100%"
              path="index.html"
              language="html"
              value={embedHtml}
              theme={codeEditorTheme}
              options={READONLY_EDITOR_OPTIONS}
            />
          </div>
        )}
        {/* The plain-Three.js drop-in page (read-only). Its own Monaco `path`,
            so it gets a model of its own rather than sharing the A-Frame tab's
            — two models with one path would show each other's text. */}
        {activeTab === 'three' && (
          <div className="code-editor__pane">
            <Editor
              height="100%"
              path="three-index.html"
              language="html"
              value={threeHtml}
              theme={codeEditorTheme}
              options={READONLY_EDITOR_OPTIONS}
            />
          </div>
        )}
      </div>
      {aiPromptOpen && <AiPromptDialog onClose={closeAiPrompt} />}
    </div>
  );
}
