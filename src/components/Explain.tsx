import { useState, type CSSProperties, type ReactNode } from 'react';
import { useT } from '../lib/i18n';

/**
 * A long explanation, shown as two lines until it is asked for.
 *
 * Settings and the setup cards explain themselves in whole paragraphs — right the
 * first time, a wall every time after. Two lines say what it is about; a tap shows
 * the rest. Nothing is removed, so nothing a first-time user needs goes missing.
 */
export default function Explain({ children, style }: { children: ReactNode; style?: CSSProperties }) {
  const [open, setOpen] = useState(false);
  const t = useT();
  return (
    <div className={`explain${open ? ' is-open' : ''}`} style={style}>
      <p className="faint explain-text">{children}</p>
      <button type="button" className="link-btn explain-more" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? t('common.less') : `ⓘ ${t('common.more')}`}
      </button>
    </div>
  );
}
