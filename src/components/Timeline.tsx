import { useState } from 'react';
import { useStore } from '../store';
import { useT, useFmt } from '../lib/i18n';
import { EVENT_ICON, eventText } from '../lib/eventText';
import { IconChevron } from './Icons';

/**
 * What happened tonight, in order.
 *
 * Settles the two arguments a home game always has — "did I rebuy twice or three
 * times?" and "when did she actually go out?" — without anybody having to keep
 * notes. Collapsed by default: it is for looking something up, not for staring at.
 */
export default function Timeline() {
  const { state } = useStore();
  const t = useT();
  const { money } = useFmt();
  const [open, setOpen] = useState(false);
  const cur = state.settings.currency;
  const unit = state.settings.unitValue || 0.01;

  if (state.timeline.length === 0) return null;

  const time = (at: number) =>
    new Date(at).toLocaleTimeString(state.settings.language === 'de' ? 'de-DE' : 'en-GB', {
      hour: '2-digit',
      minute: '2-digit',
    });

  return (
    <>
      <button className="section-label collapsible-head" onClick={() => setOpen((v) => !v)}>
        {t('timeline.title')}
        <span className="hint">{t('timeline.hint', { n: state.timeline.length })}</span>
        <span className={`chevron ${open ? 'rot90' : ''}`} style={{ marginLeft: 8 }}>
          <IconChevron size={16} />
        </span>
      </button>
      {open && (
        <div className="card">
          <div className="tl-list">
            {[...state.timeline].reverse().map((e) => (
              <div className="tl-row" key={e.id}>
                <span className="tl-time">{time(e.at)}</span>
                <span className="tl-icon">{EVENT_ICON[e.kind] ?? '•'}</span>
                <span className="tl-txt">
                  {e.emoji ? `${e.emoji} ` : ''}
                  {eventText(e, t, money, cur, unit)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
