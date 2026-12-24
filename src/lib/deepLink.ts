import { useEffect } from 'react';
import { parseScanLink, type ScanResult } from './chipScan';

/**
 * Deep-linking so the TV's QR opens the installed ChipStack APP (with full remote
 * control), not just the web page. The QR encodes the normal https URL with `?tv=NNNN`
 * (so any camera can scan it). When that page loads on Android it hands off to the app
 * via the `chipstack://tv/NNNN` custom scheme; if the app isn't installed the web app
 * just keeps working as the host. Inside the app, @capacitor/app delivers the launch /
 * resume URL and we pull the code out of it.
 *
 * The same two doors take a finished photo count: `?scan=…` on the web, and
 * `chipstack://scan/…` into the app (see lib/chipScan.ts for what is inside).
 */

const CODE_RE = /^\d{4}$/;

/** Pull a 4-digit session code out of any deep-link URL we might be opened with:
 *  `https://…/chipstack/?tv=NNNN` or `chipstack://tv/NNNN` (or `chipstack://tv?tv=NNNN`). */
export function parseTvCode(url: string): string | null {
  try {
    const u = new URL(url);
    const q = u.searchParams.get('tv');
    if (q && CODE_RE.test(q)) return q;
    // custom scheme chipstack://tv/NNNN  → host 'tv', pathname '/NNNN'
    if (u.protocol === 'chipstack:') {
      const seg = u.pathname.replace(/\//g, '') || u.host;
      if (CODE_RE.test(seg)) return seg;
    }
  } catch {
    /* not a parseable URL — fall through */
  }
  const m = url.match(/tv[/=](\d{4})\b/);
  return m ? m[1] : null;
}

/** The custom-scheme URL a web page uses to hand off into the installed app. */
export function appSchemeUrl(code: string): string {
  return `chipstack://tv/${code}`;
}

/** The same count, addressed to the installed app instead of the web page. */
export function appScanUrl(webUrl: string): string {
  return `chipstack://scan/${/[?&]scan=([a-z2-7]+)/i.exec(webUrl)?.[1] ?? ''}`;
}

/* Android hands the launch link out again every time the app starts from its icon in
   the same task, so a count that has been taken in once must not come back tomorrow. */
const LAST_SCAN = 'chipstack.scan.last';
function firstTime(url: string): boolean {
  try {
    if (localStorage.getItem(LAST_SCAN) === url) return false;
    localStorage.setItem(LAST_SCAN, url);
  } catch {
    /* no storage: better twice than never */
  }
  return true;
}

/**
 * Native only: when the app is launched or resumed from a `chipstack://` link (or the
 * https App Link), call `onCode` with the session code, or `onScan` with the stacks that
 * were counted elsewhere. No-op on the web, where the plugin import is skipped entirely.
 */
export function useNativeDeepLink(onCode: (code: string) => void, onScan: (results: ScanResult[]) => void) {
  useEffect(() => {
    let cleanup: (() => void) | undefined;
    let active = true;
    (async () => {
      try {
        const { Capacitor } = await import('@capacitor/core');
        if (!Capacitor.isNativePlatform?.()) return;
        const { App } = await import('@capacitor/app');
        const launch = await App.getLaunchUrl();
        if (active && launch?.url) {
          const c = parseTvCode(launch.url);
          const scan = parseScanLink(launch.url);
          if (c) onCode(c);
          else if (scan && firstTime(launch.url)) onScan(scan);
        }
        const sub = await App.addListener('appUrlOpen', (data) => {
          const c = parseTvCode(data.url);
          const scan = parseScanLink(data.url);
          if (c) onCode(c);
          else if (scan) {
            firstTime(data.url); // sent on purpose: always taken, and remembered
            onScan(scan);
          }
        });
        cleanup = () => sub.remove();
      } catch {
        /* plugin unavailable (web) — nothing to do */
      }
    })();
    return () => {
      active = false;
      cleanup?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}
