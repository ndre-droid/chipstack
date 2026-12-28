import { isNative } from './platform.ts';

/**
 * What only Android itself can do: its page about this app (the camera, once refused, can
 * only be allowed there), keeping the screen on, handing a picture to another app. See
 * android/.../OutsidePlugin.java. A browser and an APK older than the plugin have ways of
 * their own, or go without.
 */
type OutsidePlugin = {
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
