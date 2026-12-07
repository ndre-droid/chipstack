import { memo } from 'react';

/**
 * A figure that rolls like an odometer when it changes: every digit is a
 * column 0–9 that slides to its value. Non-digits (".", ",", "%") stand still.
 * Columns are keyed from the right, so 99 → 100 adds a column on the left
 * instead of re-rolling every digit. Screen readers get the plain value.
 */
function RollingNumber({ value, className }: { value: string | number; className?: string }) {
  const text = String(value);
  const chars = [...text];
  return (
    <span className={`roll ${className ?? ''}`} aria-label={text} role="text">
      {chars.map((c, i) => {
        const key = chars.length - i;
        if (c < '0' || c > '9') {
          return (
            <span key={`s${key}`} className="roll-sep" aria-hidden>
              {c}
            </span>
          );
        }
        return (
          <span key={`d${key}`} className="roll-col" aria-hidden>
            <span className="roll-strip" style={{ ['--d' as string]: Number(c) }}>
              {'0123456789'.split('').map((n) => (
                <span key={n}>{n}</span>
              ))}
            </span>
          </span>
        );
      })}
    </span>
  );
}

export default memo(RollingNumber);
