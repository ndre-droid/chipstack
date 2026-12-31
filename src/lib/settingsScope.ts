import type { Settings } from '../types';

/**
 * Which settings belong to THIS DEVICE and this moment, and must therefore never
 * travel inside a preset, a share code or a backup restored onto another phone.
 *
 * The bug this exists to stop: `Settings` is one flat object, and both the preset
 * ("save this setup") and the CS1 share code copied ALL of it. So the code you sent
 * a friend carried your live pairing code, your guest name, and — if you had ever
 * picked a big-screen photo — a few hundred kB of base64, which is what made the
 * share QR impossible to scan. Worse in the other direction: importing such a code
 * could set `deviceIsTv` on a phone (booting it straight into the big screen) or
 * drop it into a session it has no business hosting, and loading a preset saved
 * before a session started would silently disconnect a running one.
 *
 * The rule is the same in every direction: a setup is chips, blinds, money and
 * looks. Who this device is, and what it is currently connected to, is not part of
 * the setup.
 */
export const DEVICE_LOCAL_SETTINGS = [
  // identity + live session
  'deviceIsTv',
  'liveSessionCode',
  'liveSessionRole',
  'guestName',
  'guestEmoji',
  'onboardedAt',
  // per-device display / input preferences (the big screen's zoom, list order,
  // how a stack is typed, whether this device may raise a notification)
  'tvScale',
  // a big screen that was arranged on itself keeps its own arrangement, and one
  // that was told to put the cast stack away keeps THAT too
  'tvLayoutOwn',
  'tvLayoutAt',
  'tvStartStackHidden',
  // whether the roster in this store was mirrored from a host phone (see lib/tvRole)
  'tableFromMirror',
  'rosterSort',
  // the table one can touch, or the interface as it was: switched on and off by whoever holds
  // this phone, not by loading a setup (its own TV hears of it in LiveData)
  'liveTable',
  'countMode',
  // whether the phone goes round the table, and whether that flow has been seen once
  'countStyle',
  'countPassHintSeen',
  // how the colour count is entered on this phone, and what one chip measures on
  // this screen — both facts about the device in your hand, not about the night
  'countBigOnly',
  'chipRuler',
  'chipRulerCals',
  'countHaptics',
  'levelAlerts',
  // how chips are drawn: a weak phone and a TV stick want different answers, and
  // the 3D renderer needs WebGL this device may not have
  'chipStyle',
  // whether chips are allowed to move: taste, and what this phone can afford
  'chipAnim',
  // a break armed for tonight at 21:30 means nothing to anyone else
  'breakAt',
  // the big-screen photo is per-device by design (see lib/photoStore) and is by
  // far the largest thing in here
  'tvBackground',
  'tvBackgroundFocus',
  'tvBackgroundTone',
  // and the video is the extreme case of the same rule: an id into THIS device's
  // IndexedDB, meaningless anywhere else, so it must never ride along in a preset
  // or a backup restored onto another phone
  'tvBackgroundVideo',
] as const satisfies readonly (keyof Settings)[];

type DeviceLocalKey = (typeof DEVICE_LOCAL_SETTINGS)[number];

/** The part of a settings object that is safe to save, share and hand to another device. */
export function shareableSettings(s: Settings): Omit<Settings, DeviceLocalKey> {
  const out = { ...s } as Partial<Settings>;
  for (const k of DEVICE_LOCAL_SETTINGS) delete out[k];
  return out as Omit<Settings, DeviceLocalKey>;
}

/**
 * Apply settings that arrived from somewhere else (a preset, a scanned setup code)
 * on top of what this device already holds — keeping every device-local field as it
 * is, whether or not the incoming object happens to carry one.
 */
export function applySharedSettings(current: Settings, incoming: Partial<Settings>): Settings {
  const merged = { ...current, ...incoming } as Settings;
  return { ...merged, ...pinned(current) };
}

/**
 * The device-local half of a settings object, ready to be spread back over a merge.
 *
 * Built by walking DEVICE_LOCAL_SETTINGS rather than listing the keys a second time.
 * The hand-written version was one list pretending to be two, and it drifted exactly
 * as you would expect: `countStyle` and `countPassHintSeen` were declared device-local
 * and then quietly not pinned, so an imported preset could still overwrite them. The
 * compiler could not see it — both are OPTIONAL on `Settings`, and a `Pick` of an
 * optional key is satisfied by leaving it out.
 *
 * Copying a key the current settings do not have writes `undefined` over whatever
 * arrived, which is the same answer: this device did not have one, so it still does
 * not.
 */
function pinned(s: Settings): Pick<Settings, DeviceLocalKey> {
  const out = {} as Record<string, unknown>;
  for (const key of DEVICE_LOCAL_SETTINGS) out[key] = s[key];
  return out as Pick<Settings, DeviceLocalKey>;
}
