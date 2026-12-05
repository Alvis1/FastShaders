import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useAppStore } from '@/store/useAppStore';
import { t } from '@/i18n';
import { fillTemplate } from '@/utils/fillTemplate';
import {
  listShaderBackups,
  restoreShaderBackup,
  type BackupListing,
  type BackupRestoreOutcome,
} from '@/backup/shaderBackups';
import { exactBackupTime, relativeBackupTime } from '@/backup/backupTime';
import { useModalKeys } from './useModalKeys';
import { useInertOutside } from './useInertOutside';
import './CsvImportModal.css';
import './RecentShadersModal.css';

interface Props {
  open: boolean;
  onClose: () => void;
}

/** What a restore that did not simply succeed says, in the dialog. */
const OUTCOME_TEXT: Record<Exclude<BackupRestoreOutcome, 'restored'>, string> = {
  'restored-without-model': 'Restored, but its 3D model was not kept.',
  unreadable: 'This backup could not be opened.',
  unavailable: 'Backups are not available here.',
};

/**
 * The canvas's Recent button: the last shaders worked on — the one on the
 * canvas plus the three before it — kept in this browser
 * (src/backup/shaderBackups.ts), each with a Restore. The names are DATA
 * (anything on this origin can write the database), rendered as text.
 *
 * A restore replaces the shader on the canvas the way Open does (one undo
 * entry), and the shader it replaces is kept in this list first. A restore
 * whose model was not kept stays open and says so; every other success
 * closes the dialog.
 *
 * Keys: the window capture listener swallows every key but Tab while it is
 * open, as the NEW dialog does — the canvas binds Delete, Cmd+Z and the bare
 * letters on `window`.
 */
export function RecentShadersModal({ open, onClose }: Props) {
  const language = useAppStore((s) => s.language);
  const hasModel = useAppStore((s) => s.previewMesh !== null);
  const panelRef = useRef<HTMLDivElement>(null);
  const inertOutside = useInertOutside();
  const [listing, setListing] = useState<BackupListing | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const reload = useCallback(() => {
    let cancelled = false;
    void listShaderBackups().then((l) => {
      if (!cancelled) setListing(l);
    });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    setListing(null);
    setNotice(null);
    setBusy(false);
    return reload();
  }, [open, reload]);

  useEffect(() => {
    if (open) panelRef.current?.focus();
  }, [open]);

  useModalKeys(
    open,
    (e) => {
      if (e.key === 'Tab') return;
      e.stopPropagation();
      if (e.key === 'Escape' && !busy) onClose();
    },
    true,
  );

  if (!open) return null;

  const restore = async (docId: string) => {
    if (busy) return;
    setBusy(true);
    setNotice(null);
    const outcome = await restoreShaderBackup(docId);
    setBusy(false);
    if (outcome === 'restored') {
      onClose();
      return;
    }
    setNotice(t(OUTCOME_TEXT[outcome], language));
    reload();
  };

  const now = Date.now();
  const entries = listing?.entries ?? [];

  return createPortal(
    <div ref={inertOutside} className="csv-import-modal__backdrop" onClick={() => { if (!busy) onClose(); }}>
      <div
        ref={panelRef}
        className="csv-import-modal__panel recent-shaders"
        role="dialog"
        aria-modal="true"
        aria-labelledby="recent-shaders-title"
        aria-busy={busy || undefined}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="csv-import-modal__title" id="recent-shaders-title">
          {t('Recent shaders', language)}
        </div>
        <div className="csv-import-modal__message">
          {t('The last shaders you worked on, kept in this browser only. Export keeps a real file.', language)}
        </div>
        {listing && !listing.available && (
          <div className="csv-import-modal__message">{t('Backups are not available here.', language)}</div>
        )}
        {listing?.available && entries.length === 0 && (
          <div className="csv-import-modal__message">
            {t('Nothing kept yet. A shader is kept here once you change it.', language)}
          </div>
        )}
        {entries.length > 0 && (
          <ul className="recent-shaders__list">
            {entries.map((e) => {
              const onCanvas = e.docId === listing?.currentId;
              const meta = [fillTemplate(t('Nodes: {n}', language), { n: e.nodeCount })];
              if (e.mesh) {
                meta.push(
                  e.mesh.digest
                    ? fillTemplate(t('Model: {name}', language), { name: e.mesh.name })
                    : t('Model not kept', language),
                );
              }
              return (
                <li key={e.docId} className="recent-shaders__row">
                  <div className="recent-shaders__text">
                    <div className="recent-shaders__name">{e.name || t('Untitled shader', language)}</div>
                    <div className="recent-shaders__meta">
                      <span title={exactBackupTime(e.savedAt, language)}>
                        {relativeBackupTime(e.savedAt, now, language)}
                      </span>
                      {meta.map((m) => ` · ${m}`).join('')}
                    </div>
                  </div>
                  {onCanvas ? (
                    <span className="recent-shaders__current">{t('On the canvas', language)}</span>
                  ) : (
                    <button
                      type="button"
                      className="csv-import-modal__button"
                      title={t(
                        // Undo brings the graph back, never the model (no history
                        // entry holds one): said where this restore changes it.
                        hasModel || e.mesh?.digest
                          ? 'Open this shader in place of the current one. Ctrl+Z / ⌘Z undoes it, except for the 3D model.'
                          : 'Open this shader in place of the current one. Ctrl+Z / ⌘Z undoes it.',
                        language,
                      )}
                      disabled={busy}
                      onClick={() => void restore(e.docId)}
                    >
                      {t('Restore', language)}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {notice && (
          <div className="csv-import-modal__message" role="status">
            {notice}
          </div>
        )}
        <button className="csv-import-modal__cancel" disabled={busy} onClick={onClose}>
          {t('Close', language)}
        </button>
      </div>
    </div>,
    document.body,
  );
}
