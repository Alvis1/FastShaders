import { useEffect, useRef, useSyncExternalStore } from 'react';
import { useAppStore } from '@/store/useAppStore';
import { t } from '@/i18n';
import { desktopDownloadPlatform, downloadsFor, releaseDownloadUrl } from '@/utils/desktopDownloads';
import { galeaDesktopNoticeOpen, hideGaleaDesktopNotice, subscribeGaleaNotice } from '@/utils/galeaNotice';
import { useModalKeys } from './useModalKeys';
import { useInertOutside } from './useInertOutside';
import './CsvImportModal.css';
import './LimitModal.css';

/**
 * "Galea needs the FastShaders desktop app" — what a click on the Galea node's
 * arm light opens in a build that cannot stream (every web build, the embed).
 *
 * A browser page cannot open the UDP socket the headset speaks on, so the web
 * node is honest about it instead of showing a light that never turns red: one
 * sentence, and the download links for THIS computer (utils/desktopDownloads.ts,
 * the one list the toolbar and DesktopAppNote read). On a platform with no
 * build — an iPad, a phone, a headset, Linux — the sentence stands alone,
 * since a link there would be a download the device cannot run.
 *
 * Never shown in a study session: the light is disabled there (GaleaNodeButton),
 * so nothing raises it. Backdrop click, Escape and OK all close it.
 */
export function GaleaDesktopModal() {
  const open = useSyncExternalStore(subscribeGaleaNotice, galeaDesktopNoticeOpen, galeaDesktopNoticeOpen);
  const language = useAppStore((s) => s.language);
  const panelRef = useRef<HTMLDivElement>(null);
  const inertOutside = useInertOutside();

  useModalKeys(open, (e) => {
    if (e.key === 'Escape') hideGaleaDesktopNotice();
  });

  // Focus moves into the dialog, as in LimitModal: keyboard users land on it
  // and a screen reader announces it.
  useEffect(() => {
    if (open) panelRef.current?.focus();
  }, [open]);

  if (!open) return null;

  const platform =
    typeof navigator === 'undefined'
      ? null
      : desktopDownloadPlatform(navigator.userAgent, navigator.platform, navigator.maxTouchPoints || 0);

  return (
    <div ref={inertOutside} className="csv-import-modal__backdrop" onClick={hideGaleaDesktopNotice}>
      <div
        ref={panelRef}
        className="csv-import-modal__panel"
        role="dialog"
        aria-modal
        aria-labelledby="galea-desktop-title"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="csv-import-modal__title" id="galea-desktop-title">
          {t('Galea needs the desktop app', language)}
        </div>
        <div className="csv-import-modal__message">
          {platform
            ? t('A browser cannot reach the headset. Download FastShaders, open this shader there and press the light again.', language)
            : t('A browser cannot reach the headset. The FastShaders desktop app runs on Windows and macOS.', language)}
        </div>
        {platform && (
          <span className="limit-modal__desktop-links">
            {downloadsFor(platform).map((d) => (
              <a key={d.key} href={releaseDownloadUrl(d.file)}>
                {t(d.detail, language)}
              </a>
            ))}
          </span>
        )}
        <div className="csv-import-modal__buttons">
          <button className="csv-import-modal__button" onClick={hideGaleaDesktopNotice}>
            {t('OK', language)}
          </button>
        </div>
      </div>
    </div>
  );
}
