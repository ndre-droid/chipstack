import { isNative } from './platform.ts';

/**
 * Out of the app and back in: the browser for the page inside Claude, and Android's
 * switch for opening our own links here. See android/.../OutsidePlugin.java for why an
 * ordinary link is not enough. In a browser, and in an APK older than the plugin, a
 * plain new tab does the job.
 */
type OutsidePlugin = {
  open?: (o: { url: string }) => Promise<void>;
  links?: () => Promise<{ state?: string }>;
  linkSettings?: () => Promise<void>;
};

const bridge = (): OutsidePlugin | undefined => {
  try {
    if (!isNative()) return undefined;
    return (globalThis as unknown as { Capacitor?: { Plugins?: { Outside?: OutsidePlugin } } }).Capacitor?.Plugins?.Outside;
  } catch {
    return undefined;
  }
};

/** Call it straight from the tap: a browser only opens a new tab for a finger. */
export async function openOutside(url: string): Promise<void> {
  const native = bridge();
  if (native?.open) {
    try {
      await native.open({ url });
      return;
    } catch {
      /* no browser by that name: let the system find one */
    }
  }
  window.open(url, '_blank', 'noopener');
}

/** Do links to the web app open this app at once? `null` where there is nothing to switch. */
export async function linksOpenHere(): Promise<boolean | null> {
  try {
    const state = (await bridge()?.links?.())?.state;
    return state === 'on' ? true : state === 'off' ? false : null;
  } catch {
    return null;
  }
}

export async function openLinkSettings(): Promise<void> {
  try {
    await bridge()?.linkSettings?.();
  } catch {
    /* the phone has no such page */
  }
}
