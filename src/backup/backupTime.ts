/**
 * When a backup was kept, as the Recent list prints it: the browser's own
 * relative wording ("5 minutes ago", "pirms 5 minūtēm") in the UI language,
 * and the exact time for the tooltip. Pure, so a test can pin it.
 */
import type { Language } from '@/i18n';

export function relativeBackupTime(savedAt: number, now: number, lang: Language): string {
  const rtf = new Intl.RelativeTimeFormat(lang, { numeric: 'auto' });
  const s = Math.round((savedAt - now) / 1000);
  const abs = Math.abs(s);
  if (abs < 45) return rtf.format(0, 'second');
  if (abs < 45 * 60) return rtf.format(Math.round(s / 60), 'minute');
  if (abs < 22 * 3600) return rtf.format(Math.round(s / 3600), 'hour');
  return rtf.format(Math.round(s / 86400), 'day');
}

export function exactBackupTime(savedAt: number, lang: Language): string {
  return new Date(savedAt).toLocaleString(lang);
}
