import { isNative } from './platform.ts';

/**
 * Out of the app and back in: the browser for the page inside Claude, Android's switch
 * for opening our own links here, and its page about this app (the camera, once refused,
 * can only be allowed there). See android/.../OutsidePlugin.java for why an
 * ordinary link is not enough. In a browser, and in an APK older than the plugin, a
 * plain new tab does the job.
 */
type OutsidePlugin = {
  open?: (o: { url: string }) => Promise<void>;
  links?: () => Promise<{ state?: string }>;
  linkSettings?: () => Promise<void>;
  appSettings?: () => Promise<void>;
  keepOn?: (o: { on: boolean }) => Promise<void>;
  shareImage?: (o: { data: string; name: string }) => Promise<void>;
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

/** Android's page about this app: permissions and all. */
export async function openAppSettings(): Promise<void> {
  try {
    await bridge()?.appSettings?.();
  } catch {
    /* the phone has no such page */
  }
}

/** The screen stays on while the app is in front. A browser has its own way (lib/useWakeLock). */
export async function keepScreenOn(on: boolean): Promise<void> {
  try {
    await bridge()?.keepOn?.({ on });
  } catch {
    /* an older APK: then the phone's own time runs */
  }
}

/** Hand a picture to another app, or save it where there is nothing to share with. */
export async function shareImage(picture: Blob, name: string): Promise<void> {
  const native = bridge();
  if (native?.shareImage) {
    const bytes = new Uint8Array(await picture.arrayBuffer());
    let raw = '';
    for (let i = 0; i < bytes.length; i += 0x8000) raw += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    await native.shareImage({ data: btoa(raw), name });
    return;
  }
  const file = new File([picture], name, { type: 'image/jpeg' });
  if (navigator.canShare?.({ files: [file] })) {
    await navigator.share({ files: [file] });
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}
