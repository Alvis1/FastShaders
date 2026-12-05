import { createPortal } from 'react-dom';
import { useAppStore } from '@/store/useAppStore';
import { t } from '@/i18n';
import { LangSwitch } from './LangSwitch';
import { useStudyDialog } from './studyDialog';
import '@/components/Modals/CsvImportModal.css';
import './eval.css';

/**
 * Eval-mode EXPORT interception. In a study session the EXPORT button is what
 * a participant naturally reaches for when they think they are done, so it
 * asks first instead of quietly downloading a bare shader: Continue (keep
 * working, nothing saved) or Finish (questionnaire, then the one package).
 *
 * There is deliberately ONE download and it happens after the questionnaire:
 * the SUS answers belong INSIDE the package (a study zip without them is not
 * a study package), and a pre-questionnaire zip would leave the researcher
 * with two near-identical files per participant — which `eval-analysis.mjs`
 * would then count twice. The body text promises exactly that sequence.
 *
 * Escape means CONTINUE — the non-destructive choice, and the same "a
 * dismissal is the safe answer" rule the image-import dialog follows. A click
 * OUTSIDE the panel does nothing: no study dialog hides on a stray click (the
 * questionnaire this opens explains why), so the participant answers with one
 * of the two buttons. Like every study dialog it makes the app behind it
 * inert and swallows every other key but Tab (studyDialog.ts): the canvas's
 * window shortcuts (Delete, X, A, ⌘Z) would otherwise edit the graph behind
 * it, and Tab would walk out of the panel into the canvas.
 *
 * It carries its own EN/LV switch, as every study dialog does: it is modal, so
 * the toolbar's button is out of reach behind the backdrop.
 */

interface Props {
  open: boolean;
  onContinue: () => void;
  onFinish: () => void;
}

export function EvalFinishModal({ open, onContinue, onFinish }: Props) {
  const language = useAppStore((s) => s.language);

  const inertOutside = useStudyDialog(open, onContinue);

  if (!open) return null;

  return createPortal(
    <div ref={inertOutside} className="csv-import-modal__backdrop">
      <div
        className="csv-import-modal__panel eval-modal__panel eval-finish__panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="eval-finish-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="eval-consent__head">
          <div className="csv-import-modal__title" id="eval-finish-title">
            {t('Are you finished?', language)}
          </div>
          <LangSwitch />
        </div>
        <div className="csv-import-modal__message">
          {t('Submit opens a short questionnaire. Your shader and the session data are then packed into one file and uploaded to the study server.', language)}
        </div>
        <div className="csv-import-modal__message">
          {t('“Continue working” returns to the editor; nothing is saved or sent.', language)}
        </div>

        <div className="csv-import-modal__buttons">
          <button type="button" className="csv-import-modal__button" onClick={onContinue}>
            {t('Continue working', language)}
          </button>
          <button
            type="button"
            className="csv-import-modal__button csv-import-modal__button--yes"
            onClick={onFinish}
          >
            {t('Submit', language)}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
