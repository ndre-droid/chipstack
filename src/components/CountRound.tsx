import { useState } from 'react';
import { IconClose } from './Icons';
import { useBackHandler } from '../lib/backHandler';
import { useStore } from '../store';
import { useT } from '../lib/i18n';
import { useWakeLock } from '../lib/useWakeLock';
import { hasShots } from '../lib/scanSession';
import StackShareRound from './StackShareRound';
import PassAroundRound from './PassAroundRound';
import PhotoRound from './PhotoRound';
import type { PotMove } from '../lib/potMove';
import type { LedgerSnapshot } from '../types';

type Style = 'solo' | 'pass' | 'photo';

/**
 * The way into the counting round — and the one question it asks before it starts.
 *
 * There are three honest ways to count a table and they need different screens, not a
 * setting buried three taps deep: ONE person holds the phone and divides the pot by eye
 * (StackShareRound), the phone goes ROUND and everybody counts their own pile
 * (PassAroundRound), or somebody points the camera at every pile and the phone counts
 * (PhotoRound). A table does the same thing every week, so the answer is asked once and
 * then remembered — with a way back on every screen, because the night one player is
 * missing is the night you swap.
 *
 * The screen also stays awake for as long as the round is open: a phone that goes
 * round the table spends most of the round in nobody's hand.
 */
export default function CountRound({
  levelIdx,
  onClose,
  onUndoable,
  start,
  only,
  onOther,
}: {
  levelIdx?: number | null;
  onClose: () => void;
  onUndoable?: (previous: LedgerSnapshot, label?: string, move?: PotMove) => void;
  /** the button that was pressed already said how */
  start?: Style;
  /** one player, tapped at the table: a photo of these stacks and of nobody else's */
  only?: string;
  /** ...and the way to count them by hand */
  onOther?: () => void;
}) {
  const { state, dispatch } = useStore();
  const t = useT();
  // photos that are counted, or still being counted, are what this was opened for
  const [style, setStyle] = useState<Style | null>(
    () => (only ? 'photo' : start) ?? (hasShots(state.ledger.map((p) => p.id)) ? 'photo' : (state.settings.countStyle ?? null)),
  );

  useWakeLock(true);
  useBackHandler(style === null, onClose);

  const pick = (next: Style) => {
    setStyle(next);
    dispatch({ type: 'UPDATE_SETTINGS', patch: { countStyle: next } });
  };
  const ask = () => setStyle(null);
  const round = { levelIdx, onClose, onUndoable, onSwitchStyle: ask };

  if (style === 'pass') return <PassAroundRound {...round} />;
  if (style === 'solo') return <StackShareRound {...round} />;
  if (style === 'photo') return <PhotoRound only={only} levelIdx={levelIdx} onClose={onClose} onUndoable={onUndoable} onSwitchStyle={(only && onOther) || ask} />;

  return (
    <div className="cr-sheet" role="dialog" aria-modal="true">
      <div className="cr-head">
        <div className="cr-title">{t('count.styleTitle')}</div>
        <button className="cr-x icon-btn" onClick={onClose} aria-label={t('count.close')}><IconClose size={20} /></button>
      </div>

      <div className="cr-body">
        <button className="pass-style" onClick={() => pick('solo')}>
          <span className="pass-style-icon">👤</span>
          <b>{t('count.styleSolo')}</b>
          <span className="faint">{t('count.styleSoloNote')}</span>
        </button>
        <button className="pass-style" onClick={() => pick('pass')}>
          <span className="pass-style-icon">🔁</span>
          <b>{t('count.stylePass')}</b>
          <span className="faint">{t('count.stylePassNote')}</span>
        </button>
        <button className="pass-style" onClick={() => pick('photo')}>
          <span className="pass-style-icon">📷</span>
          <b>{t('count.stylePhoto')}</b>
          <span className="faint">{t('count.stylePhotoNote')}</span>
        </button>
      </div>
    </div>
  );
}
