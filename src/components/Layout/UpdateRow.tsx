/**
 * The FastShaders popover's first row, in the desktop app only (Toolbar.tsx
 * renders it under `__FS_DESKTOP__`, which keeps this module and its Tauri
 * calls out of the web bundle, as WorkFolder is kept): this app's version and
 * ONE button that walks utils/appUpdate.ts's states. Check for updates →
 * Checking... (the dots count up while GitHub is asked) → Up to date, or
 * Update in the accent blue when a newer version is out → Updating 42 % →
 * Restarting…. Under it, one line with the next step or what went wrong.
 *
 * The popover stays open under the press (its dismiss ignores presses inside
 * it); opened again, an Up to date or a failure is Check for updates once
 * more (`AppUpdate.viewed`). The button is never `disabled` while it waits —
 * `aria-disabled` plus a guard — so WebKit (the macOS app) still shows its
 * tooltip.
 */
import { useEffect, useSyncExternalStore } from 'react';
import {
  flushPendingGraphSave,
  installedDesktopAutosave,
} from '@/store/useAppStore';
import { AppUpdate, tauriUpdateBridge, updateLabel, updateNote, updateRowWords, updateTip } from '@/utils/appUpdate';
import type { Language } from '@/i18n';

let shared: AppUpdate | null = null;

/** The app's one updater, made on first use. */
function appUpdate(): AppUpdate {
  shared ??= new AppUpdate(tauriUpdateBridge(), {
    // A failed READ pauses the autosave's writes for the session
    // (desktopAutosaveBoot.ts): the restart would come back without the work since.
    canKeep: () => installedDesktopAutosave()?.writesEnabled !== false,
    // The same two steps as the close's flush (answerDesktopCloseFlush): the
    // pending 300 ms save now, then the file writes it started.
    save: async () => {
      flushPendingGraphSave();
      await installedDesktopAutosave()?.flush();
    },
  });
  return shared;
}

export function UpdateRow({ language }: { language: Language }) {
  const updates = appUpdate();
  useSyncExternalStore(updates.subscribe, () => updates.revision);
  useEffect(() => updates.viewed(), [updates]);

  const inert = updates.busy || updates.state === 'byHand';
  const note = updateNote(updates, language);
  return (
    <div className="toolbar__update" data-state={updates.state}>
      <div className="toolbar__contact-row">
        <span className="toolbar__update-words">{updateRowWords(updates, __APP_VERSION__, language)}</span>
        <button
          type="button"
          className={`toolbar__contact-copy toolbar__update-btn${
            updates.state === 'found' || updates.state === 'unsaved' ? ' toolbar__update-btn--go' : ''
          }`}
          aria-disabled={inert || undefined}
          title={updateTip(updates, language)}
          onClick={() => {
            if (inert) return;
            if (updates.state === 'found') void updates.install();
            else if (updates.state === 'unsaved') void updates.install(true);
            else void updates.check();
          }}
        >
          {updateLabel(updates, language)}
        </button>
      </div>
      {note && (
        <div className="toolbar__update-note" role="status">
          {note}
        </div>
      )}
    </div>
  );
}
