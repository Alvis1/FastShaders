import { Component, type ReactNode } from 'react';
import { DOCUMENT_ID_KEY, currentDocumentId, isStudyDocumentId, readStoredDocumentId } from '@/backup/documentIdentity';
import { stopShaderBackups } from '@/backup/shaderBackups';
import { isEmbedMode } from '@/embed/embedMode';
import { embedProjectState } from '@/engine/fastShadersProject';
import { isEvalMode } from '@/eval/evalArm';
import { t } from '@/i18n';
import { installedDesktopAutosave, setGraphPersistence, useAppStore } from '@/store/useAppStore';
import { downloadBlob } from '@/utils/downloadBlob';
import { safeJsonReviver } from '@/utils/safeJson';

/** The store's own keys (useAppStore). */
const GRAPH_KEY = 'fs:graph';
const NAME_KEY = 'fs:shaderName';
/** What NEW leaves. With no stored graph at all the app boots its example. */
const EMPTY_GRAPH =
  '{"nodes":[{"id":"output1","type":"output","position":{"x":0,"y":0},"data":{"registryType":"output","label":"Output","cost":0}}],"edges":[]}';
/** reset.css takes the border off every button. */
const BUTTON = { border: '1px solid currentColor', padding: '6px 12px', margin: '12px 8px 0 0' };

/** The stored graph as a file Import opens again: the block an export carries.
 *  Text that is no graph at all is saved as it is. */
export function storedGraphFile(stored: string, shaderName: string): { name: string; text: string } {
  try {
    const { nodes, edges, drawings, palettes } = JSON.parse(stored, safeJsonReviver);
    const text = embedProjectState('', {
      version: 1, shaderName, graph: { nodes, edges }, drawings, palettes, preview: {}, ui: {},
    });
    return { name: 'fastshaders-saved-shader.js', text };
  } catch {
    return { name: 'fastshaders-saved-shader.txt', text: stored };
  }
}

/**
 * What shows when a render or an effect throws. Without it React unmounts the
 * whole app, and the 300 ms autosave then stores the graph that did it, so every
 * reload is blank too. The save is switched off FIRST: after a bad import a
 * reload brings back the shader from before.
 *
 * When the STORED graph is the broken one, it can be saved to a file and
 * replaced by an empty canvas. Two buttons, because a browser may still be
 * asking whether this site may download. Offered only where `fs:graph` is this
 * page's own document: embedded it is the work of a full FastShaders tab at the
 * same origin, and the desktop app keeps its graph in a file.
 */
export class CrashScreen extends Component<{ children: ReactNode }, { failed: boolean; saved: boolean }> {
  state = { failed: false, saved: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch() {
    setGraphPersistence(false);
    if (isEmbedMode()) return; // no backups there, and the stored id is another tab's
    const current = currentDocumentId(); // the next line forgets it
    // Their timer would write the graph that crashed over the shader's good copy.
    stopShaderBackups();
    // A file that throws while it is drawn has already replaced the stored
    // shader's tuned values, 3D view and model. The next boot is then a NEW
    // document, so Recent offers to restore that shader; under the old id the
    // first edit after a reload wrote over the one copy that still had them.
    // With nothing being replaced the id stays, or every crash would take one
    // more of Recent's four places. A study's always stays: it is what keeps a
    // participant's shader out of Recent.
    const id = readStoredDocumentId();
    if (current && id && id !== current && !isStudyDocumentId(id)) localStorage.removeItem(DOCUMENT_ID_KEY);
  }

  /** Only a hot reload on the dev server takes this away again: the save comes back with the app. */
  componentWillUnmount() {
    if (this.state.failed && !isEmbedMode()) setGraphPersistence(true);
  }

  private save = () => {
    const { name, text } = storedGraphFile(
      localStorage.getItem(GRAPH_KEY) ?? '',
      localStorage.getItem(NAME_KEY) ?? '',
    );
    downloadBlob(new Blob([text], { type: 'text/plain' }), name);
    this.setState({ saved: true });
  };

  private startEmpty = () => {
    localStorage.setItem(GRAPH_KEY, EMPTY_GRAPH);
    // A study keeps both: the name is the participant code, the id keeps it out of Recent.
    if (!isEvalMode()) {
      localStorage.removeItem(NAME_KEY);
      localStorage.removeItem(DOCUMENT_ID_KEY); // or the first edit writes over the saved shader's copy in Recent
    }
    window.location.reload();
  };

  render() {
    if (!this.state.failed) return this.props.children;
    const { saved } = this.state;
    const lang = useAppStore.getState().language;
    const ownsStored = !isEmbedMode() && !installedDesktopAutosave();
    return (
      <div role="alert" style={{ padding: 32, maxWidth: 520, font: '14px/1.5 sans-serif' }}>
        <h1 style={{ fontSize: 18 }}>{t('FastShaders ran into an error', lang)}</h1>
        <p>{t('Reload to go back to your last saved shader.', lang)}
          {!isEmbedMode() && !isEvalMode() && ` ${t('If something is missing then, look in Recent.', lang)}`}
          {ownsStored && ` ${t('If this screen comes back, that shader is the problem: save it to a file, then start empty.', lang)}`}</p>
        <button type="button" style={BUTTON} onClick={() => window.location.reload()}>{t('Reload', lang)}</button>
        {ownsStored && <button type="button" style={BUTTON} onClick={this.save}>{t('Save it to a file', lang)}</button>}
        {ownsStored && (
          <button type="button" style={{ ...BUTTON, opacity: saved ? 1 : 0.4 }} disabled={!saved} onClick={this.startEmpty}>
            {t('Start empty', lang)}
          </button>
        )}
      </div>
    );
  }
}
