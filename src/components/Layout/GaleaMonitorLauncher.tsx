/**
 * Opens the Galea signal window (components/Modals/GaleaMonitorModal.tsx)
 * while utils/galeaMonitor.ts says it is open — a flag only "Signals…" in the
 * Galea node's menu raises, through `openGaleaMonitor`, which refuses wherever
 * the build cannot stream (every web build, the embed) and in a study session.
 * The window and its drawing are one `lazyOr` chunk, so the boot wave carries
 * only this file.
 */
import { Suspense, useSyncExternalStore } from 'react';
import { useAppStore } from '@/store/useAppStore';
import { t } from '@/i18n';
import { lazyOr } from '@/utils/lazyOr';
import { galeaMonitorOpen, subscribeGaleaMonitor } from '@/utils/galeaMonitor';
import { closeGaleaMonitor } from '@/utils/galeaSession';
import { useModalKeys } from '@/components/Modals/useModalKeys';
import { useInertOutside } from '@/components/Modals/useInertOutside';
import '@/components/Modals/CsvImportModal.css';

interface DialogProps {
  onClose: () => void;
}

/** What shows when the window's chunk cannot be fetched — the app has no error boundary. */
function GaleaMonitorUnavailable({ onClose }: DialogProps) {
  const language = useAppStore((s) => s.language);
  const inertOutside = useInertOutside();
  useModalKeys(true, (e) => {
    if (e.key === 'Escape') { e.stopPropagation(); onClose(); return; }
    if (e.key !== 'Tab') e.stopPropagation();
  }, true);
  return (
    <div ref={inertOutside} className="csv-import-modal__backdrop" onClick={onClose}>
      <div className="csv-import-modal__panel" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <div className="csv-import-modal__message">
          {t('The signal window could not be loaded. Restart FastShaders and try again.', language)}
        </div>
        <div className="csv-import-modal__buttons">
          <button type="button" className="csv-import-modal__button" onClick={onClose}>{t('Close', language)}</button>
        </div>
      </div>
    </div>
  );
}

const GaleaMonitorModal = lazyOr<DialogProps>(
  () => import('@/components/Modals/GaleaMonitorModal').then((m) => m.GaleaMonitorModal),
  GaleaMonitorUnavailable,
);

export function GaleaMonitorLauncher() {
  const open = useSyncExternalStore(subscribeGaleaMonitor, galeaMonitorOpen, galeaMonitorOpen);
  if (!open) return null;
  return (
    <Suspense fallback={null}>
      <GaleaMonitorModal onClose={closeGaleaMonitor} />
    </Suspense>
  );
}
