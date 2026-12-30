import { useEffect, useState } from 'react';

/** Is the app in its light dress? The attribute App.tsx writes, and the system behind "auto". */
export function useLight(): boolean {
  const read = () => {
    const th = document.documentElement.getAttribute('data-theme');
    return th === 'light' || (th === 'system' && window.matchMedia('(prefers-color-scheme: light)').matches);
  };
  const [light, setLight] = useState(read);
  useEffect(() => {
    const on = () => setLight(read());
    on();
    const mo = new MutationObserver(on);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    const mq = window.matchMedia('(prefers-color-scheme: light)');
    mq.addEventListener?.('change', on);
    return () => {
      mo.disconnect();
      mq.removeEventListener?.('change', on);
    };
  }, []);
  return light;
}
