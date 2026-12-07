import { useState } from 'react';
import { createPortal } from 'react-dom';
import type { BlindLevel } from '../types';
import { IconChevron, IconClose, IconPause, IconPlay } from './Icons';
import { useT } from '../lib/i18n';
import { useBackHandler } from '../lib/backHandler';
import { useWakeLock } from '../lib/useWakeLock';

interface Props {
  levelIdx: number;
  level: BlindLevel | undefined;
  next: BlindLevel | undefined;
  seconds: number;
  running: boolean;
  onBreak?: boolean;
  onToggle: () => void;
  onStep: (delta: number) => void;
  onClose: () => void;
  /** seconds in a full level, for the progress bar */
  total?: number;
}

const MIRROR_KEY = 'chipstack.clockMirror';
const readMirror = () => {
  try {
    return localStorage.getItem(MIRROR_KEY) !== '0';
  } catch {
    return true;
  }
};

const fmt = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

/**
 * The phone laid flat in the middle of the table, being the clock.
 *
 * TV mode is built for a landscape big screen across the room; this is the same
 * job at arm's length on a phone that may be in either orientation. Reachable by
 * tapping the time in the sticky bar, which is where you were already looking.
 */
export default function ClockFocus({ levelIdx, level, next, seconds, running, onBreak, onToggle, onStep, onClose, total }: Props) {
  const t = useT();
  useBackHandler(true, onClose);
  useWakeLock(true);

  /* Lying in the middle of the table, half the players read it upside down. The
     mirrored half repeats the figures turned 180°, so both sides of the table get
     a right-way-up clock. Remembered per device. */
  const [mirror, setMirror] = useState(readMirror);
  const toggleMirror = () => {
    setMirror((m) => {
      try {
        localStorage.setItem(MIRROR_KEY, m ? '0' : '1');
      } catch {
        /* private mode */
      }
      return !m;
    });
  };
  const pct = total && total > 0 ? Math.max(0, Math.min(1, seconds / total)) : null;
  const urgent = running && seconds <= 30;

  const face = (copy: boolean) => (
    <div className={`cf-face ${copy ? 'cf-face-copy' : ''}`} aria-hidden={copy || undefined}>
      <div className="cf-level">{onBreak ? t('tv.break') : `${t('plan.level')} ${levelIdx + 1}`}</div>
      <div className="cf-blinds">
        {level ? `${level.smallBlind} / ${level.bigBlind}` : '—'}
        {level?.ante ? <span className="cf-ante"> · {t('common.ante')} {level.ante}</span> : null}
      </div>
      <div className={`cf-time ${urgent ? 'urgent' : ''}`} style={copy ? undefined : { viewTransitionName: 'clock-time' }}>
        {fmt(seconds)}
      </div>
      {pct !== null && (
        <div className="cf-progress">
          <i style={{ transform: `scaleX(${pct})` }} />
        </div>
      )}
      <div className="cf-next">{next ? `${t('table.nextLevel')} ${next.smallBlind} / ${next.bigBlind}` : t('tv.finalLevel')}</div>
    </div>
  );

  return createPortal(
    <div className={`clock-focus ${mirror ? 'is-mirrored' : ''}`} role="dialog" aria-modal="true" aria-label={t('table.focusMode')}>
      {mirror && face(true)}
      <div className="cf-main">
        {face(false)}
        <div className="cf-controls">
          <button className="icon-btn" onClick={() => onStep(-1)} aria-label={t('table.prevLevel')}>
            <span style={{ transform: 'rotate(180deg)', display: 'inline-flex' }}>
              <IconChevron size={22} />
            </span>
          </button>
          <button className="cf-play" onClick={onToggle} aria-label={running ? t('table.pause') : t('table.play')}>
            {running ? <IconPause size={30} /> : <IconPlay size={30} />}
          </button>
          <button className="icon-btn" onClick={() => onStep(1)} aria-label={t('table.nextLevelBtn')}>
            <IconChevron size={22} />
          </button>
        </div>
      </div>
      <div className="cf-tools">
        <button className={`cf-mirror ${mirror ? 'on' : ''}`} onClick={toggleMirror} aria-pressed={mirror}>
          ⇅ {t('focus.mirror')}
        </button>
        <button className="cf-close icon-btn" onClick={onClose} aria-label={t('count.close')}><IconClose size={20} /></button>
      </div>
    </div>,
    document.body,
  );
}
