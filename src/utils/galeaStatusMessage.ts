import { t, type Language } from '@/i18n';
import type { GaleaStatus } from './galeaSession';

/**
 * The ONE wording for the Galea stream's states, shared by the node's arm
 * light (its tooltip) and the settings menu's status line — so the two cannot
 * describe one state differently (soundStatusMessage.ts is its twin).
 *
 * Every failure names the cause AND the next step: a stream that silently
 * does nothing is indistinguishable from a bug. Every word here is the app's
 * own: nothing the headset sends is ever shown as text.
 */

/** The short state for the status line: a few words, no instruction. */
export function galeaStateLabel(status: GaleaStatus, language: Language): string {
  switch (status) {
    case 'off':
      return t('Not connected', language);
    case 'starting':
      return t('Starting…', language);
    case 'searching':
      return t('Searching for the headset…', language);
    case 'connecting':
      return t('Connecting…', language);
    case 'on':
      return t('Streaming', language);
    case 'silent':
      return t('No data arriving', language);
    case 'bad-address':
      return t('Not a private network address', language);
    case 'not-found':
      return t('No headset found', language);
    case 'not-ready':
      return t('The headset is not ready', language);
    case 'failed':
      return t('Connection failed', language);
  }
}

/**
 * What to do about a state that needs the user, or null when nothing does.
 * `mac` adds the one cause only macOS has: its Local Network permission, which
 * the system asks for once and then refuses silently.
 */
export function galeaStatusHint(status: GaleaStatus, language: Language, mac: boolean): string | null {
  switch (status) {
    case 'silent':
      return t('Connected, but no data is arriving. Check the headset’s battery and Wi-Fi.', language);
    case 'bad-address':
      return t('Type a private network address (10.x, 172.16–31.x, 192.168.x or 169.254.x), or leave the field empty to search.', language);
    case 'not-found':
      return mac
        ? t('No headset answered. Join its Wi-Fi network or type its IP address, and allow FastShaders under System Settings → Privacy & Security → Local Network.', language)
        : t('No headset answered. Join its Wi-Fi network, or type its IP address.', language);
    case 'not-ready':
      return t('The headset answered but is not ready. Wait a moment, then press the light again.', language);
    case 'failed':
      return mac
        ? t('The connection could not be opened. Allow FastShaders under System Settings → Privacy & Security → Local Network, then press the light again.', language)
        : t('The connection could not be opened. Check the network, then press the light again.', language);
    default:
      return null;
  }
}

/** Is this a Mac, as far as a hint needs to know? */
export function galeaOnMac(): boolean {
  return typeof navigator !== 'undefined' && /Mac/.test(navigator.platform || navigator.userAgent || '');
}
