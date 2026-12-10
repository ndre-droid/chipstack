import { useId, useState, type ReactNode } from 'react';
import { IconChevron } from './Icons';

/**
 * A screen section that folds.
 *
 * The phone tabs had grown to four or five screens of scrolling on a closed Fold,
 * and the four places that already folded each did it their own way. This is the
 * one way (NN/g on accordions): the caret is the expected icon, several sections
 * may be open at once, and a section stays the way the user left it — remembered
 * per device, per section id. Folded, the header carries a one-line summary so the
 * answer is still on screen ("5 Stufen · 20 min") without opening it.
 */
const KEY = 'chipstack.sections.v1';

function readAll(): Record<string, boolean> {
  try {
    const raw = localStorage.getItem(KEY);
    const v = raw ? JSON.parse(raw) : {};
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}

export function useSectionOpen(id: string, defaultOpen: boolean): [boolean, (v: boolean) => void] {
  const [open, setOpenState] = useState<boolean>(() => {
    const v = readAll()[id];
    return typeof v === 'boolean' ? v : defaultOpen;
  });
  const setOpen = (v: boolean) => {
    setOpenState(v);
    try {
      localStorage.setItem(KEY, JSON.stringify({ ...readAll(), [id]: v }));
    } catch {
      /* storage full or blocked: the section still folds for this visit */
    }
  };
  return [open, setOpen];
}

interface Props {
  /** stable id, e.g. "plan.blinds" — the remembered state is keyed on it */
  id: string;
  title: ReactNode;
  /** shown on the right while open (what the section is for) */
  hint?: ReactNode;
  /** shown on the right while folded (what is inside, in one line) */
  summary?: ReactNode;
  defaultOpen?: boolean;
  icon?: ReactNode;
  style?: React.CSSProperties;
  children: ReactNode;
}

export default function Section({ id, title, hint, summary, defaultOpen = true, icon, style, children }: Props) {
  const [open, setOpen] = useSectionOpen(id, defaultOpen);
  const bodyId = useId();
  return (
    <section className={`fold-section${open ? ' is-open' : ''}`}>
      <button
        className="section-label collapsible-head fold-head"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={() => setOpen(!open)}
        style={style}
      >
        <span className="fold-title">
          {icon}
          {title}
        </span>
        <span className="hint">{open ? hint : summary}</span>
        <span className={`chevron ${open ? 'rot90' : ''}`} aria-hidden>
          <IconChevron size={16} />
        </span>
      </button>
      {open && (
        <div id={bodyId} className="fold-body">
          {children}
        </div>
      )}
    </section>
  );
}
