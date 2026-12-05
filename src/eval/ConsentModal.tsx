import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useAppStore } from '@/store/useAppStore';
import { t } from '@/i18n';
import { EVAL_DPO_CONTACT, EVAL_RETENTION_PERIOD, linkParticipantCode, warnIfConsentIncomplete } from './evalMode';
import { asksAge, evalTask } from './evalTask';
import { DataDisclosureModal } from './DataDisclosureModal';
import { LangSwitch } from './LangSwitch';
import { useStudyDialog } from './studyDialog';
import '@/components/Modals/CsvImportModal.css';
import './eval.css';

/**
 * Eval-mode consent screen — shown at boot, BEFORE any logging starts.
 * Content follows the Horizon Europe "Ethics and Data Protection" consent
 * checklist: controller identity + contact, specific purpose, exactly what is
 * collected, retention, withdrawal and complaint rights (see EVAL_MODE_PLAN.md
 * §2.6). Deliberately NOT dismissible by backdrop click or Escape — the only
 * ways out are the two explicit choices, so consent is an affirmative act.
 *
 * The participant field asks for a CODE, not a name (GDPR data minimisation;
 * pseudonymisation is the Horizon Europe default) — the researcher assigns
 * P01, P02, … and keeps the code→name key on the paper consent form, apart
 * from the data. A link may carry the code in its fragment
 * (`…/evalpro#P0101`): the dialog then shows it as "Your code: P0101" and
 * offers no field — the researcher assigned it, so it cannot be changed.
 */

/*
 * TWO THINGS ARE STILL MISSING and the text is written to survive their absence
 * rather than to paper over it: `EVAL_DPO_CONTACT` and `EVAL_RETENTION_PERIOD`
 * in evalMode.ts. While they are empty this dialog OMITS the data-protection-
 * officer sentence and falls back to "for the duration of the research
 * project" — consent-2 instead promised "you can also contact the university's
 * data protection officer" with no name, address or route, which is a promise
 * the app could not keep. Fill the constants in and both sentences appear.
 * `warnIfConsentIncomplete()` shouts at the researcher on every study boot until
 * then; the participant sees nothing untrue either way.
 *
 * THE SUMMARY IS SHORT ON PURPOSE, AND THE DETAILS BUTTON IS WHY IT CAN BE. A consent
 * screen nobody finishes reading is not consent, but "what do you collect" has a
 * page-long honest answer. `DataDisclosureModal` holds the literal walk of the
 * package; these five bullets have to be true, not complete.
 */

/*
 * THE AGE CONFIRMATION (consent-10) is asked in every arm but the professional
 * one: `/eval` and `/evalp` are handed to students, some of whom may be under
 * 18, while `/evalpro` participants are working professionals. Agree stays
 * disabled until it is ticked, and the tick rides the consent record
 * (`ageConfirmed`) so a package shows the participant affirmed it.
 */
const ASKS_AGE = asksAge(evalTask());

interface Props {
  onAgree: (participant: string, ageConfirmed: boolean) => void;
  onDecline: () => void;
}

export function ConsentModal({ onAgree, onDecline }: Props) {
  const language = useAppStore((s) => s.language);
  // From the link's fragment (`/evalpro#P0101`, stored by the redirector):
  // FIXED when present — shown, never editable, and what Agree records.
  const [linkCode] = useState(linkParticipantCode);
  const [participant, setParticipant] = useState(linkCode);
  const [adult, setAdult] = useState(false);
  const [showDisclosure, setShowDisclosure] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(warnIfConsentIncomplete, []);

  // Not dismissible by Escape either, so it only swallows (studyDialog.ts):
  // the app behind it is inert — Tab from here used to walk out to EXPORT, and
  // Enter there opened the questionnaire before Agree, so a package with no
  // consent record was downloaded and uploaded — and every key but Tab stops
  // before the canvas's window shortcuts. The Details dialog registers its own
  // listener later on the same target, so it still sees Escape.
  const inertOutside = useStudyDialog(true);

  // While Details is open, this panel is inert as well: Details is a separate
  // portal AFTER it, so Shift+Tab from Details' first control landed on the
  // hidden "I agree", and Enter recorded consent on a button nobody could see.
  useEffect(() => {
    if (panelRef.current) panelRef.current.inert = showDisclosure;
  }, [showDisclosure]);

  return createPortal(
    <div ref={inertOutside} className="csv-import-modal__backdrop">
      <div
        ref={panelRef}
        className="csv-import-modal__panel eval-modal__panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="eval-consent-title"
      >
        {/* The panel carries its OWN language switch: this dialog is modal, so
            the toolbar's button is unreachable behind the backdrop — and a
            consent form nobody can read in their language is not consent. */}
        <div className="eval-consent__head">
          <div className="csv-import-modal__title" id="eval-consent-title">
            {t('FastShaders user study', language)}
          </div>
          <LangSwitch />
        </div>

        <div className="eval-consent__section">
          {t('You are invited to a usability study of the FastShaders visual shader editor.', language)}{' '}
          <strong>{t('Data controller: Vidzeme University of Applied Sciences (ViA).', language)}</strong>{' '}
          {EVAL_DPO_CONTACT
            ? `${t('Contact: alvis.misjuns@va.lv.', language)} ${t('Data protection officer:', language)} ${EVAL_DPO_CONTACT}`
            : t('Contact (including data protection): alvis.misjuns@va.lv.', language)}
        </div>

        {/* A LAYERED notice: one sentence naming the categories, with the
            complete field-by-field list one click away behind "Details". The
            long list used to sit here in full, which made the dialog a page
            of prose nobody reads — the categories are what informs the
            decision, the detail is what answers a question about it. */}
        <div className="eval-consent__section">
          <div className="eval-consent__what-head">
            <strong>{t('What is recorded:', language)}</strong>
            <button
              type="button"
              className="eval-consent__help"
              onClick={() => setShowDisclosure(true)}
              title={t('What exactly is collected', language)}
            >
              {t('Details', language)}
            </button>
          </div>
          {t('Editor actions (never typed text), questionnaire answers, your shader with a preview image, and basic device info.', language)}
        </div>

        <div className="eval-consent__section">
          {t('Nothing is sent while you work. On submit, one ZIP file is saved locally and uploaded to ViA\'s study server imgame.va.lv.', language)}
        </div>

        <div className="eval-consent__section">
          {EVAL_RETENTION_PERIOD
            ? `${t('Data is stored under your participant code (not your name), used only for this research, and kept', language)} ${EVAL_RETENTION_PERIOD}.`
            : t('Data is stored under your participant code (not your name), used only for this research, and deleted when the project ends.', language)}{' '}
          {ASKS_AGE && `${t('Only people aged 18 or older can take part.', language)} `}
          {t('Participation is voluntary. Close this tab at any time to quit without saving. You may request deletion using your participant code or lodge a complaint with the Data State Inspectorate (Datu valsts inspekcija).', language)}
        </div>

        <div className="eval-consent__section">
          <strong>{t('When finished, click EXPORT in the toolbar and choose “Submit”.', language)}</strong>
        </div>

        {ASKS_AGE && (
          <label className="eval-consent__age-row">
            <input type="checkbox" checked={adult} onChange={(e) => setAdult(e.target.checked)} />
            <strong>{t('I confirm that I am 18 years of age or older.', language)}</strong>
          </label>
        )}

        {linkCode ? (
          <div className="eval-consent__code-row">
            <span>{t('Your code:', language)}</span>
            <strong className="eval-consent__code-fixed">{linkCode}</strong>
          </div>
        ) : (
          <div className="eval-consent__code-row">
            <label htmlFor="eval-participant">{t('Participant code (from the researcher):', language)}</label>
            <input
              id="eval-participant"
              type="text"
              value={participant}
              maxLength={40}
              placeholder="P01"
              onChange={(e) => setParticipant(e.target.value)}
              autoFocus
            />
          </div>
        )}

        <div className="csv-import-modal__buttons">
          <button type="button" className="csv-import-modal__button" onClick={onDecline}>
            {t('No thanks — open the normal app', language)}
          </button>
          <button
            type="button"
            className="csv-import-modal__button csv-import-modal__button--yes"
            disabled={ASKS_AGE && !adult}
            onClick={() => {
              if (ASKS_AGE && !adult) return;
              onAgree(linkCode || participant.trim(), ASKS_AGE && adult);
            }}
          >
            {t('I agree — start the session', language)}
          </button>
        </div>
      </div>
      {showDisclosure && <DataDisclosureModal onClose={() => setShowDisclosure(false)} />}
    </div>,
    document.body,
  );
}
