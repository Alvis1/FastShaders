import { useMemo, useSyncExternalStore } from 'react';
import { useAppStore } from '@/store/useAppStore';
import { t } from '@/i18n';
import { isEvalMode } from '@/eval/evalArm';
import {
  armGalea,
  disarmGalea,
  galeaAvailable,
  getGaleaSource,
  getGaleaStatus,
  isGaleaActive,
  subscribeGalea,
} from '@/utils/galeaSession';
import { readGaleaSettings } from '@/utils/galeaOutputs';
import { showGaleaDesktopNotice } from '@/utils/galeaNotice';
import { galeaOnMac, galeaStateLabel, galeaStatusHint } from '@/utils/galeaStatusMessage';
import { GaleaLightGlyph } from './GaleaLightGlyph';

/**
 * The arm light ON the Galea node card — the ONE click path into `armGalea`.
 *
 * It must stay a real click: in this app a node's presence in a graph IS its
 * execution, so the gesture is the whole consent model (utils/galeaSession.ts,
 * SoundNodeButton.tsx). Nothing else starts a stream — not the settings menu,
 * not the preview, not a loaded file.
 *
 * The light is the Sound node's (`.shader-node__sound-btn`), so the two read
 * as one family: GREEN when a stream can start, AMBER while one is starting,
 * blinking RED while armed, orange after a failure.
 *
 * Where the build cannot stream — every web build and the embed — the light is
 * grey and STILL pressable: the click opens a notice saying Galea needs the
 * desktop app, with the download for this computer. In a study session it is
 * disabled outright (the node is not part of a study; a loaded file can still
 * hold one), so nothing there offers a download.
 */
export function GaleaNodeButton({ values }: {
  values: Record<string, string | number> | undefined;
}) {
  const language = useAppStore((s) => s.language);
  const status = useSyncExternalStore(subscribeGalea, getGaleaStatus, getGaleaStatus);
  // Its own subscription: a snapshot that did not change does not re-render,
  // so reading the source at render would show a stale tooltip.
  const source = useSyncExternalStore(subscribeGalea, getGaleaSource, getGaleaSource);
  const settings = useMemo(() => readGaleaSettings(values), [values]);

  const study = isEvalMode();
  const available = galeaAvailable();
  const active = isGaleaActive(status);
  // Armed and connected: the red blink. `silent` is still armed — the session
  // exists and the headset may start sending again.
  const live = status === 'on' || status === 'silent';
  const starting = active && !live;
  const failed = !active && status !== 'off';

  const title = (): string => {
    if (study) return t('Galea is not available in a study session.', language);
    if (!available) return t('Galea needs the FastShaders desktop app. Click to read more.', language);
    if (active) {
      const hint = galeaStatusHint(status, language, galeaOnMac());
      return `${hint ?? galeaStateLabel(status, language)} ${t('Click to disconnect.', language)}`;
    }
    const hint = galeaStatusHint(status, language, galeaOnMac());
    if (hint) return hint;
    return source === 'simulated'
      ? t('Start the simulated signals. Nothing is recorded.', language)
      : t('Connect to the Galea headset. Nothing is recorded, and the downloaded shader does not connect to anything.', language);
  };

  return (
    <button
      type="button"
      // `nodrag` so pressing the button never starts a node drag.
      className={
        'shader-node__sound-btn nodrag galea-node__light' +
        (available || study ? '' : ' galea-node__light--away') +
        (live ? ' is-live' : '') +
        (starting ? ' is-starting' : '') +
        (failed ? ' is-failed' : '')
      }
      disabled={study}
      onClick={(e) => {
        // The card selects the node on click; the light is its own control.
        e.stopPropagation();
        if (study) return;
        if (!available) {
          showGaleaDesktopNotice();
          return;
        }
        if (active) disarmGalea();
        else armGalea(settings);
      }}
      title={title()}
      aria-label={active ? t('Disconnect Galea', language) : t('Connect Galea', language)}
      aria-pressed={active}
    >
      <GaleaLightGlyph />
    </button>
  );
}
