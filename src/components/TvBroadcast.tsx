import { memo, useEffect, useState } from 'react';
import { useStore } from '../store';
import { IconCheck, IconChevron } from './Icons';
import { TV_BACKGROUNDS, backgroundFolders, bgName, groupOfBackground, type TvBackgroundGroup } from '../lib/tvBackgrounds';
import { ACCENT_SWATCHES, SKIN_STYLES, accentColor } from '../lib/skins';
import { addPhoto, addVideo, deletePhoto, deleteVideo, listPhotos, rejectVideo, VIDEO_MAX_BYTES, type SavedPhoto } from '../lib/photoStore';
import { useT } from '../lib/i18n';
import { useQrDataUrl } from '../lib/qr';
import { analyzeBackground } from '../lib/imageAnalysis';
import type { AccentId, Skin, TvTextRole, TvFxId } from '../types';
import { Toggle } from './Toggle';
import { nowPlayingAccess, nowPlayingAvailable, openNowPlayingSettings } from '../lib/nowPlaying';
import {
  DEFAULT_TV_TEXT_SCALE,
  TV_TEXT_MAX,
  TV_TEXT_MIN,
  TV_TEXT_ROLES,
  TV_TEXT_STEP,
  clampTvText,
  isDefaultTvTextScale,
  normalizeTvTextScale,
} from '../lib/tvLayout';

const WEB_URL = 'https://ndre-droid.github.io/chipstack/';
/* The same app, told to open AS the big screen. A TV browser, a laptop or an iPad
   that opens this lands in TV mode directly — no onboarding, no hunting for the
   "use this device as the TV" pill (see `initialBigScreen` in App.tsx). */
const TV_URL = `${WEB_URL}?screen=tv`;

/* The looks and accents come from lib/skins. This file kept a copy of its own, and
   the copy still called the house look "Minimal" with a grey swatch. */

/** The background folder a style belongs to — where the picker opens with nothing picked. */
const GROUP_OF_SKIN: Record<Skin, TvBackgroundGroup> = {
  minimal: 'minimal',
  casino: 'table',
  playful: 'playful',
  scifi: 'scifi',
  // no folder of its own: the skin brings its own damask ground, and the table
  // photos are the closest match if the user does want a picture behind it
  pokernacht: 'table',
};

/**
 * Which panel name to show for a text role. Most roles ARE a panel; the three that
 * make up the clock (its countdown, its blinds, its level line) are sized apart
 * because that is exactly the complaint — the clock is fine and the line under it
 * is not — so they borrow the labels below.
 */
const ROLE_LABEL: Record<TvTextRole, string> = {
  clock: 'clock',
  blinds: 'blinds',
  level: 'level',
  players: 'roster',
  legend: 'legend',
  stats: 'stats',
  quips: 'quips',
};
const roleLabel = (role: TvTextRole) => ROLE_LABEL[role];


/**
 * The big-screen (TV) configuration — style, accent, extras (quips + background photo)
 * and how to show it on the TV. Lives on the Table tab (the session hub) so it's right
 * next to the live controls; while hosting, every change syncs to the TV instantly.
 */
/**
 * Width/quality steps tried in order until the encoded photo fits BG_MAX_CHARS.
 * The first step is what a good photo gets; the rest are the fallbacks for the
 * 12-megapixel one straight off a phone camera.
 */
const BG_STEPS: [number, number][] = [
  [1600, 0.72],
  [1280, 0.68],
  [1024, 0.62],
  [800, 0.55],
];
/** ~150 kB of base64. A Firestore document caps at 1 MiB including everything else. */
const BG_MAX_CHARS = 200_000;

/** `embedded`: the Table tab's "Fernseher" section already folds — no second fold inside it. */
function TvBroadcast({ embedded = false }: { embedded?: boolean }) {
  const { state, dispatch, storageFull } = useStore();
  const t = useT();
  const { settings } = state;

  const [open, setOpen] = useState(false);
  const [npNeedsAccess, setNpNeedsAccess] = useState(false);
  const toggleMusic = async () => {
    const on = !settings.tvNowPlaying;
    dispatch({ type: 'UPDATE_SETTINGS', patch: { tvNowPlaying: on } });
    if (!on) { setNpNeedsAccess(false); return; }
    if (!(await nowPlayingAccess())) {
      setNpNeedsAccess(true);
      await openNowPlayingSettings();
    }
  };
  /* back from Android's settings: is access there now? */
  useEffect(() => {
    if (!npNeedsAccess) return;
    const check = async () => { if (document.visibilityState === 'visible' && (await nowPlayingAccess())) setNpNeedsAccess(false); };
    document.addEventListener('visibilitychange', check);
    return () => document.removeEventListener('visibilitychange', check);
  }, [npNeedsAccess]);
  const [shown, setShownState] = useState(() => {
    try { return localStorage.getItem('chipstack.tvSectionOpen') !== '0'; } catch { return true; }
  });
  const setShown = (v: boolean) => {
    setShownState(v);
    try { localStorage.setItem('chipstack.tvSectionOpen', v ? '1' : '0'); } catch { /* private mode */ }
  };
  const [urlCopied, setUrlCopied] = useState(false);
  const [bgBusy, setBgBusy] = useState(false);
  const [bgError, setBgError] = useState<string | null>(null);
  const [photos, setPhotos] = useState<SavedPhoto[]>([]);
  const [penaltyText, setPenaltyText] = useState('');
  /* Which background folder is open. Starts on the folder holding the current
     background, so the picked one is never behind a closed lid; with nothing picked
     it opens the one drawn for the chosen big-screen style. Only ever one at a time —
     the whole point is that the list is short enough to see past. */
  const [openGroup, setOpenGroup] = useState<TvBackgroundGroup | null>(
    () => groupOfBackground(state.settings.tvBackground) ?? GROUP_OF_SKIN[state.settings.skin ?? 'minimal'],
  );

  // The gallery lives in IndexedDB (see lib/photoStore.ts), so it is read once the
  // panel is actually opened rather than on every Table-tab render.
  useEffect(() => {
    if (!open) return;
    let alive = true;
    // IndexedDB is unavailable in some private modes — no saved photos, no crash
    void listPhotos().then((list) => alive && setPhotos(list)).catch(() => {});
    return () => {
      alive = false;
    };
  }, [open]);
  const [ruleText, setRuleText] = useState('');

  const addToList = (key: 'tvPenalties' | 'tvHouseRules', text: string) => {
    const v = text.trim();
    if (!v) return;
    dispatch({ type: 'UPDATE_SETTINGS', patch: { [key]: [...(settings[key] ?? []), v] } });
  };
  const removeFromList = (key: 'tvPenalties' | 'tvHouseRules', i: number) => {
    dispatch({ type: 'UPDATE_SETTINGS', patch: { [key]: (settings[key] ?? []).filter((_, idx) => idx !== i) } });
  };

  const textScale = normalizeTvTextScale(settings.tvTextScale);
  const setTextScale = (role: TvTextRole, v: number) =>
    dispatch({ type: 'UPDATE_SETTINGS', patch: { tvTextScale: { ...textScale, [role]: clampTvText(v) } } });

  const activeSkin = settings.skin ?? 'minimal';
  const activeStyleBg = SKIN_STYLES.find((s) => s.id === activeSkin)?.bg ?? SKIN_STYLES[0].bg;
  // the accent shown/edited is the effective TV skin's accent (match → phone skin)
  const effTvSkin: Skin = (settings.tvSkin ?? 'match') === 'match' ? activeSkin : (settings.tvSkin as Skin);
  const currentAccent = settings.accents?.[effTvSkin] ?? 'amber';
  const setAccent = (id: AccentId) =>
    dispatch({ type: 'UPDATE_SETTINGS', patch: { accents: { ...settings.accents, [effTvSkin]: id } } });

  /* A tablet is the one big screen with a camera: point it at this and it opens
     the big-screen URL itself, which beats typing a github.io path on a TV remote
     or an on-screen keyboard. Cheap enough to keep next to the link. */
  const tvQr = useQrDataUrl(TV_URL, { cell: 6, margin: 12 });

  const copyUrl = async () => {
    try {
      await navigator.clipboard.writeText(TV_URL);
      setUrlCopied(true);
      setTimeout(() => setUrlCopied(false), 1600);
    } catch {
      setUrlCopied(false);
    }
  };

  /**
   * A video from the gallery, for the big screen on THIS device.
   *
   * Nothing is downscaled or re-encoded: the file goes into IndexedDB as it came
   * off the phone. It has no Firestore document to fit inside, because unlike the
   * photo it is never sent anywhere — see Settings.tvBackgroundVideo.
   *
   * The first frame is still analysed, exactly as a photo is, so the readability
   * scrim and the subject-aware layout behave the same over a video as over a
   * picture. `currentTime = 0.1` rather than 0: a seek to the very start often
   * yields a black or absent frame, and a black frame would report the background
   * as dark and lift the scrim off the text over a clip that is actually bright.
   */
  const onPickVideo = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBgError(null);

    const why = rejectVideo(file);
    if (why) {
      setBgError(
        why === 'size'
          ? t('settings.bgVideoTooBig', { mb: String(Math.round(VIDEO_MAX_BYTES / (1024 * 1024))) })
          : t('settings.bgVideoWrongType'),
      );
      return;
    }

    setBgBusy(true);
    const url = URL.createObjectURL(file);
    const probe = document.createElement('video');
    probe.muted = true;
    probe.preload = 'metadata';

    /* The probe can go quiet: a codec the webview will not decode (8K, some HEVC
       gallery clips) may never fire `seeked` OR `error`, and without a deadline the
       button would sit on "…", disabled, until the screen remounted. A file whose
       size and shape came back is kept with a neutral tone — the <video> element
       gets the final say, as with an empty MIME type; one that did not even yield
       metadata is refused. `settled` because the deadline and a late event can
       both arrive. */
    let settled = false;
    const deadline = window.setTimeout(() => done(probe.videoWidth > 0), 8000);

    const done = (ok: boolean, tone = 0.5, focus = { x: 50, y: 50 }) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(deadline);
      probe.removeAttribute('src');
      URL.revokeObjectURL(url);
      if (!ok) {
        setBgError(t('settings.bgVideoErr'));
        setBgBusy(false);
        return;
      }
      void addVideo({ blob: file, name: file.name, tone, focus })
        .then((id) => {
          if (!id) {
            setBgError(t('settings.bgVideoErr'));
            return;
          }
          dispatch({ type: 'UPDATE_SETTINGS', patch: { tvBackgroundVideo: id } });
        })
        .finally(() => setBgBusy(false));
    };

    /* Sampled on `seeked`, not `loadeddata`: the latter fires for frame 0 — the
       black frame the 0.1s seek exists to avoid. The seek waits for metadata
       because `currentTime` set before it is not reliably honoured, and the
       duration of a recorded webm can be Infinity or NaN. */
    probe.onloadedmetadata = () => {
      const d = probe.duration;
      probe.currentTime = Number.isFinite(d) && d > 0 ? Math.min(0.1, d / 2) : 0.1;
    };
    probe.onseeked = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = Math.min(640, probe.videoWidth || 640);
        canvas.height = Math.round(canvas.width * ((probe.videoHeight || 360) / (probe.videoWidth || 640)));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          done(true);
          return;
        }
        ctx.drawImage(probe, 0, 0, canvas.width, canvas.height);
        const { focus, tone } = analyzeBackground(ctx, canvas.width, canvas.height);
        done(true, tone, focus);
      } catch {
        // a frame we cannot read is not a video we cannot play
        done(true);
      }
    };
    probe.onerror = () => done(false);
    probe.src = url;
  };

  const clearVideo = () => {
    const id = settings.tvBackgroundVideo;
    dispatch({ type: 'UPDATE_SETTINGS', patch: { tvBackgroundVideo: null } });
    if (id) void deleteVideo(id);
  };

  const onPickBackground = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBgError(null);
    setBgBusy(true);
    const img = new Image();
    const reader = new FileReader();
    reader.onload = () => {
      img.onload = () => {
        try {
          /* Downscale until the encoded string is comfortably small. It has to fit
             three budgets: localStorage (a few MB for the WHOLE app state), a
             Firestore document (1 MiB hard limit, and the base64 of a 1600px photo
             can be most of it), and a phone's data plan — the background rides in
             its own document now, but it is still re-sent whenever it changes. */
          const canvas = document.createElement('canvas');
          const ctx = canvas.getContext('2d');
          if (!ctx) throw new Error('canvas unavailable');
          let dataUrl = '';
          let w = 0;
          let h = 0;
          for (const [maxW, quality] of BG_STEPS) {
            const scale = Math.min(1, maxW / img.naturalWidth);
            w = Math.round(img.naturalWidth * scale);
            h = Math.round(img.naturalHeight * scale);
            canvas.width = w;
            canvas.height = h;
            ctx.drawImage(img, 0, 0, w, h);
            dataUrl = canvas.toDataURL('image/jpeg', quality);
            if (dataUrl.length <= BG_MAX_CHARS) break;
          }
          const { focus, tone } = analyzeBackground(ctx, w, h);
          dispatch({ type: 'UPDATE_SETTINGS', patch: { tvBackground: dataUrl, tvBackgroundFocus: focus, tvBackgroundTone: tone } });
          // keep it: picking the same photo again next week should not mean
          // hunting through the camera roll for it
          // the photo is already applied above; keeping it for next week is a bonus
          void addPhoto({ url: dataUrl, tone, focus }).then(() => listPhotos()).then(setPhotos).catch(() => {});
        } catch {
          setBgError(t('settings.bgErrProcess'));
        } finally {
          setBgBusy(false);
        }
      };
      img.onerror = () => {
        setBgError(t('settings.bgErrRead'));
        setBgBusy(false);
      };
      img.src = reader.result as string;
    };
    reader.onerror = () => {
      setBgError(t('settings.bgErrFile'));
      setBgBusy(false);
    };
    reader.readAsDataURL(file);
  };

  return (
    <>
      {/* The whole big-screen section slides in and out under its heading (and stays
          the way it was left, on this phone): on a night where the TV is set up
          once, it is a long stretch of the Table tab to scroll past. Inside, the two
          things changed mid-game stay up top; the look-and-feel drawer below. */}
      {!embedded && (
      <button className="section-label collapsible-head" aria-expanded={shown} onClick={() => setShown(!shown)}>
        {t('table.tvBroadcast')}
        <span className="hint">{t('table.tvBroadcastHint')}</span>
        <span className={`chevron ${shown ? 'rot90' : ''}`} style={{ marginLeft: 8 }}>
          <IconChevron size={16} />
        </span>
      </button>
      )}
      <div className={`tv-bc-body ${shown || embedded ? 'is-open' : ''}`} inert={!(shown || embedded)}>
      <div className="tv-bc-inner">

      {/* Chip values or the hand ranking on the TV — a switch flipped mid-game when
          a newcomer sits down, so it stays out here, big, not inside the drawer. */}
      <div className="card tv-side-pick">
        <div className="tv-side-pick-k">{t('tv.sideShows')}</div>
        <div className="segmented tv-side-seg" role="radiogroup" aria-label={t('tv.sideShows')}>
          {([
            ['off', '🪙', t('tv.sideChips')],
            ['on', '🃏', t('tv.sideHands')],
            ['cycle', '🔁', t('tv.sideCycle')],
            ['both', '➕', t('tv.sideBoth')],
          ] as const).map(([id, ic, label]) => (
            <button
              key={id}
              role="radio"
              aria-checked={(settings.tvHands ?? 'off') === id}
              className={(settings.tvHands ?? 'off') === id ? 'active' : ''}
              onClick={() => dispatch({ type: 'UPDATE_SETTINGS', patch: { tvHands: id } })}
            >
              <span className="tv-side-ic" aria-hidden>{ic}</span>
              {label}
            </button>
          ))}
        </div>
        <div className="faint tv-side-desc">{t('tv.sideDesc')}</div>
      </div>

      {/* Cash without a clock has the middle of the wall to itself: the players sit
          round a table there, or stand in the list they always had. With the 3D table
          on there is nothing to choose: the wall shows that one. */}
      {settings.gameMode === 'cash' && !settings.cashUseTimer && settings.tvShowPlayers !== false && !(settings.liveTable && !settings.tvFx?.off.includes('table3d')) && (
        <div className="card tv-side-pick">
          <div className="tv-side-pick-k">{t('tv.seats')}</div>
          <div className="segmented" role="radiogroup" aria-label={t('tv.seats')}>
            {(['table', 'list'] as const).map((id) => (
              <button
                key={id}
                role="radio"
                aria-checked={(settings.tvSeats ?? 'table') === id}
                className={(settings.tvSeats ?? 'table') === id ? 'active' : ''}
                onClick={() => dispatch({ type: 'UPDATE_SETTINGS', patch: { tvSeats: id } })}
              >
                {t(id === 'table' ? 'tv.seatsTable' : 'tv.seatsList')}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* What the big screen shows, one switch per module. Out here with the side
          panel switch, not in the drawer: hiding the names is something decided at
          the table ("not everybody wants their losses on the wall"). A module
          switched off makes room — an emptied column goes and the clock widens. */}
      <div className="card tv-modules">
        <div className="tv-side-pick-k">{t('tv.modules')}</div>
        {(
          [
            ['tvShowNames', '👤', t('tv.modNames'), t('tv.modNamesDesc'), settings.tvShowNames !== false],
            ['tvShowPlayers', '👥', t('tv.modPlayers'), null, settings.tvShowPlayers !== false],
            ['tvShowStats', '📊', t('tv.modStats'), null, settings.tvShowStats !== false],
            ['tvShowLegend', '🪙', t('tv.modSide'), null, settings.tvShowLegend !== false],
            ['tvShowPayouts', '💰', t('tv.modPayouts'), t('tv.modTournament'), settings.tvShowPayouts !== false],
            ['tvShowBustOrder', '💀', t('tv.modBust'), t('tv.modTournament'), !!settings.tvShowBustOrder],
            ['tvQuips', '💬', t('settings.quips'), null, !!settings.tvQuips],
          ] as const
        ).map(([key, ic, label, desc, on]) => (
          <div className="tv-mod-row" key={key}>
            <span className="tv-mod-ic" aria-hidden>{ic}</span>
            <div className="tv-mod-text">
              <div className="tv-mod-label">{label}</div>
              {desc && <div className="faint tv-mod-desc">{desc}</div>}
            </div>
            <Toggle on={on} label={label} onChange={() => dispatch({ type: 'UPDATE_SETTINGS', patch: { [key]: !on } })} />
            {/* the stats panel's tiles, each on its own */}
            {key === 'tvShowStats' && on && (
              <div className="tv-mod-tiles" role="group" aria-label={t('tv.modTiles')}>
                {(
                  [
                    ['pot', t('tv.onTable')],
                    ['players', t('tv.playersLeft')],
                    ['avg', t('tv.avgStack')],
                    ['bounty', t('tv.bountyPool')],
                  ] as const
                ).map(([k, l]) => {
                  const tiles = settings.tvStatTiles ?? { pot: true, players: true, avg: true, bounty: true };
                  return (
                    <button
                      key={k}
                      className={`chip-toggle ${tiles[k] ? 'on' : ''}`}
                      aria-pressed={tiles[k]}
                      onClick={() => dispatch({ type: 'UPDATE_SETTINGS', patch: { tvStatTiles: { ...tiles, [k]: !tiles[k] } } })}
                    >
                      {tiles[k] ? '✓ ' : ''}{l}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        ))}
        {/* The music bubble on the TV. Android only: the phone reads what Spotify,
            SoundCloud or YouTube is playing from the system's media sessions, which
            needs "notification access" granted once in Android's settings. */}
        {nowPlayingAvailable() && (
          <div className="tv-mod-row">
            <span className="tv-mod-ic" aria-hidden>🎵</span>
            <div className="tv-mod-text">
              <div className="tv-mod-label">{t('tv.modMusic')}</div>
              <div className="faint tv-mod-desc">{npNeedsAccess ? t('tv.modMusicAccess') : t('tv.modMusicDesc')}</div>
            </div>
            <Toggle on={!!settings.tvNowPlaying} label={t('tv.modMusic')} onChange={toggleMusic} />
          </div>
        )}
      </div>

      {/* The big screen's motion: how much, and which. Out here with the modules —
          it is decided looking at the wall ("the sparkles are too much"). */}
      {(() => {
        const fx = settings.tvFx ?? { mode: 'auto' as const, off: [] as TvFxId[] };
        const setFx = (next: Partial<typeof fx>) => dispatch({ type: 'UPDATE_SETTINGS', patch: { tvFx: { ...fx, ...next } } });
        const rows: [TvFxId, string, string, string | null][] = [
          ['levelUp', '🎬', t('tv.fx.levelUp'), null],
          ['sweep', '🔦', t('tv.fx.sweep'), null],
          ['particles', '✨', t('tv.fx.particles'), t('tv.fx.particlesDesc')],
          // only a way out for a television that cannot keep up; the table itself is switched on at the players
          ...(settings.liveTable ? [['table3d', '♠️', t('tv.fx.table3d'), t('tv.fx.table3dDesc')] as [TvFxId, string, string, string | null]] : []),
          ['chips', '🪙', t('tv.fx.chips'), null],
          ['panelSwap', '🔁', t('tv.fx.panelSwap'), null],
          ['leader', '👑', t('tv.fx.leader'), null],
          ['halo', '⏳', t('tv.fx.halo'), null],
          ['newPlayer', '🃏', t('tv.fx.newPlayer'), null],
          ['breakScene', '☕', t('tv.fx.breakScene'), null],
          ['scifi', '🛰️', t('tv.fx.scifi'), null],
          ['burnIn', '🛡️', t('tv.fx.burnIn'), t('tv.fx.burnInDesc')],
        ];
        return (
          <div className="card tv-modules tv-fx-card">
            <div className="tv-side-pick-k">{t('tv.fx')}</div>
            <div className="segmented tv-side-seg" role="radiogroup" aria-label={t('tv.fx')}>
              {([['auto', t('tv.fxAuto')], ['full', t('tv.fxFull')], ['lite', t('tv.fxLite')]] as const).map(([id, label]) => (
                <button key={id} role="radio" aria-checked={fx.mode === id} className={fx.mode === id ? 'active' : ''} onClick={() => setFx({ mode: id })}>
                  {label}
                </button>
              ))}
            </div>
            <div className="faint tv-side-desc">{fx.mode === 'lite' ? t('tv.fxLiteNote') : t('tv.fxDesc')}</div>
            {rows.map(([id, ic, label, desc]) => {
              const on = !fx.off.includes(id);
              return (
                <div className="tv-mod-row" key={id}>
                  <span className="tv-mod-ic" aria-hidden>{ic}</span>
                  <div className="tv-mod-text">
                    <div className="tv-mod-label">{label}</div>
                    {desc && <div className="faint tv-mod-desc">{desc}</div>}
                  </div>
                  <Toggle on={on} label={label} onChange={() => setFx({ off: on ? [...fx.off, id] : fx.off.filter((x) => x !== id) })} />
                </div>
              );
            })}
          </div>
        );
      })()}

      <button className="tv-bc-more" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <span>⚙ {t('tv.moreSettings')}</span>
        <span className={`chevron ${open ? 'rot90' : ''}`}>
          <IconChevron size={16} />
        </span>
      </button>

      {open && (
        <>
          {/* TV style */}
          <div className="card">
            <div className="style-grid">
              {[{ id: 'match' as const, name: t('settings.matchPhone'), bg: activeStyleBg }, ...SKIN_STYLES].map((s) => (
                <button
                  key={s.id}
                  className={`style-opt ${(settings.tvSkin ?? 'match') === s.id ? 'active' : ''}`}
                  onClick={() => dispatch({ type: 'UPDATE_SETTINGS', patch: { tvSkin: s.id } })}
                >
                  <span className="style-swatch" style={{ background: s.bg }}>
                    <span
                      className="sw-dot"
                      style={{ background: s.id === 'match' ? accentColor(currentAccent) : accentColor(settings.accents?.[s.id as Skin] ?? 'amber') }}
                    />
                  </span>
                  <span className="style-name">{s.name}</span>
                </button>
              ))}
            </div>
            <div className="section-label" style={{ margin: '14px 2px 8px', padding: 0 }}>{t('settings.accent')}</div>
            <div className="accent-grid">
              {ACCENT_SWATCHES.map((a) => (
                <button key={a.id} className={`accent-opt ${currentAccent === a.id ? 'active' : ''}`} onClick={() => setAccent(a.id)}>
                  <span className="dot" style={{ background: a.color }} />
                  {t(`accent.${a.id}` as 'accent.amber')}
                </button>
              ))}
            </div>
          </div>

          {/* TV extras: quips + background */}
          <div className="card">
            {/* The trend line lives on the roster on both screens, but it is the TV
                the question gets asked about — twelve rows across a room. */}
            <div className="row">
              <div>
                <div style={{ fontWeight: 600, fontSize: 'var(--text-label)' }}>{t('roster.trendLine')}</div>
                <div className="faint" style={{ fontSize: 'var(--text-caption)' }}>{t('settings.trendDesc')}</div>
              </div>
              <div className="spacer" />
              <Toggle
                on={settings.showTrend !== false}
                label={t('roster.trendLine')}
                onChange={() => dispatch({ type: 'UPDATE_SETTINGS', patch: { showTrend: settings.showTrend === false } })}
              />
            </div>
            <div className="divider" />
            <div style={{ fontWeight: 600, fontSize: 'var(--text-label)', marginBottom: 2 }}>{t('table.rosterSort')}</div>
            <div className="faint" style={{ fontSize: 'var(--text-caption)', marginBottom: 8 }}>{t('table.rosterSortDesc')}</div>
            <div className="segmented">
              {([
                ['seat', t('table.sortSeat')],
                ['chips', t('table.sortChips')],
                ['profit', t('table.sortProfit')],
              ] as const).map(([id, label]) => (
                <button
                  key={id}
                  className={(settings.tvRosterSort ?? 'seat') === id ? 'active' : ''}
                  onClick={() => dispatch({ type: 'UPDATE_SETTINGS', patch: { tvRosterSort: id } })}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="divider" />
            {/* Sizing the big screen's text, piece by piece. The overall zoom is
                per-device and lives on the TV itself (it answers "this laptop is not
                a TV"); these are part of the setup and travel to the screen, because
                the screen has no keyboard to dial them in on. */}
            <div style={{ fontWeight: 600, fontSize: 'var(--text-label)', marginBottom: 2 }}>{t('settings.tvTextSize')}</div>
            <div className="faint" style={{ fontSize: 'var(--text-caption)', marginBottom: 8 }}>{t('settings.tvTextSizeDesc')}</div>
            <div className="tv-text-sizes">
              {TV_TEXT_ROLES.map((role) => (
                <div className="row tv-text-row" key={role}>
                  <div style={{ fontSize: 'var(--text-label)', fontWeight: 600 }}>{t(`tv.panel.${roleLabel(role)}` as 'tv.panel.clock')}</div>
                  <div className="spacer" />
                  <div className="stepper">
                    <button
                      onClick={() => setTextScale(role, textScale[role] - TV_TEXT_STEP)}
                      disabled={textScale[role] <= TV_TEXT_MIN}
                      aria-label="−"
                    >
                      −
                    </button>
                    <span className="val">{Math.round(textScale[role] * 100)}%</span>
                    <button
                      onClick={() => setTextScale(role, textScale[role] + TV_TEXT_STEP)}
                      disabled={textScale[role] >= TV_TEXT_MAX}
                      aria-label="+"
                    >
                      +
                    </button>
                  </div>
                </div>
              ))}
            </div>
            {!isDefaultTvTextScale(textScale) && (
              <button
                className="btn btn-ghost btn-sm mt8"
                onClick={() => dispatch({ type: 'UPDATE_SETTINGS', patch: { tvTextScale: { ...DEFAULT_TV_TEXT_SCALE } } })}
              >
                {t('settings.tvTextReset')}
              </button>
            )}
            <div className="divider" />
            <div style={{ fontWeight: 600, fontSize: 'var(--text-label)', marginBottom: 2 }}>{t('settings.tvLayoutHead')}</div>
            <div className="faint" style={{ fontSize: 'var(--text-caption)', marginBottom: 8 }}>{t('settings.tvLayoutDesc')}</div>
            <div className="row" style={{ gap: 8 }}>
              <span className="faint" style={{ fontSize: 'var(--text-caption)' }}>
                {settings.tvLayout ? t('settings.tvLayoutCustom') : t('settings.tvLayoutDefault')}
              </span>
              <div className="spacer" />
              {settings.tvLayout && (
                <button
                  className="btn btn-ghost btn-sm"
                  onClick={() => dispatch({ type: 'UPDATE_SETTINGS', patch: { tvLayout: null, tvLayoutOwn: false } })}
                >
                  {t('settings.tvLayoutReset')}
                </button>
              )}
            </div>
            <div className="divider" />
            <div style={{ fontWeight: 600, fontSize: 'var(--text-label)', marginBottom: 2 }}>{t('settings.tvBackground')}</div>
            <div className="faint" style={{ fontSize: 'var(--text-caption)', marginBottom: 10 }}>{t('settings.tvBackgroundDesc')}</div>
            {/* One folder per mood, collapsed. There are three dozen of these now, and
                a single grid of them was a wall you had to scroll past to reach
                anything else on the tab. The folder holding the current pick is open,
                so the selection is never hidden behind a closed lid; failing that, the
                one drawn for the chosen big-screen style is. */}
            <div className="bg-folders">
              {backgroundFolders(effTvSkin).map((folder) => {
                const isOpen = openGroup === folder.group;
                const holdsPick = folder.items.some((b) => b.url === settings.tvBackground);
                return (
                  <div className={`bg-folder${isOpen ? ' open' : ''}`} key={folder.group}>
                    <button
                      className="bg-folder-h"
                      aria-expanded={isOpen}
                      onClick={() => setOpenGroup(isOpen ? null : folder.group)}
                    >
                      <span className="bg-folder-caret" aria-hidden>
                        <IconChevron size={14} />
                      </span>
                      <span className="bg-folder-name">{t(`settings.bgGroup.${folder.group}`)}</span>
                      {holdsPick && <span className="bg-folder-dot" aria-hidden />}
                      <span className="faint bg-folder-n">{folder.items.length}</span>
                    </button>
                    {isOpen && (
                      <div className="bg-preset-grid">
                        {folder.items.map((p) => (
                          <button
                            key={p.id}
                            className={`bg-preset ${settings.tvBackground === p.url ? 'active' : ''} ${p.skin === effTvSkin ? 'matches' : ''}`}
                            style={{ backgroundImage: `url("${p.url}")` }}
                            onClick={() => dispatch({ type: 'UPDATE_SETTINGS', patch: { tvBackground: p.url, tvBackgroundFocus: { x: 50, y: 50 }, tvBackgroundTone: p.tone } })}
                            title={p.skin === effTvSkin ? `${bgName(p, settings.language)} — ${t('settings.bgMatches')}` : bgName(p, settings.language)}
                          >
                            <span>{bgName(p, settings.language)}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* The user's own gallery — saved on this device, never synced. */}
            {photos.length > 0 && (
              <>
                <div className="bg-fav-head">
                  {t('settings.myPhotos')}
                  <span className="faint">{t('settings.myPhotosHint')}</span>
                </div>
                <div className="bg-fav-strip">
                  {photos.map((ph) => (
                    <div className={`bg-fav ${settings.tvBackground === ph.url ? 'active' : ''}`} key={ph.id}>
                      <button
                        className="bg-fav-pick"
                        style={{ backgroundImage: `url("${ph.url}")` }}
                        onClick={() =>
                          dispatch({
                            type: 'UPDATE_SETTINGS',
                            patch: { tvBackground: ph.url, tvBackgroundFocus: ph.focus, tvBackgroundTone: ph.tone },
                          })
                        }
                        aria-label={t('settings.myPhotos')}
                      />
                      <button
                        className="bg-fav-x"
                        aria-label={t('settings.removePhoto')}
                        onClick={() => {
                          void deletePhoto(ph.id).then(() => setPhotos((l) => l.filter((x) => x.id !== ph.id))).catch(() => {});
                          if (settings.tvBackground === ph.url)
                            dispatch({ type: 'UPDATE_SETTINGS', patch: { tvBackground: null, tvBackgroundFocus: null, tvBackgroundTone: null } });
                        }}
                      >
                        ×
                      </button>
                    </div>
                  ))}
                </div>
              </>
            )}

            {settings.tvBackground &&
              !TV_BACKGROUNDS.some((p) => p.url === settings.tvBackground) &&
              !photos.some((p) => p.url === settings.tvBackground) && (
                <div className="tv-bg-preview" style={{ backgroundImage: `url("${settings.tvBackground}")` }} />
              )}
            {bgError && <p style={{ color: 'var(--color-danger)', fontSize: 'var(--text-caption)', margin: '0 0 8px' }}>{bgError}</p>}
            {/* The photo was dropped to get the rest of the night saved — say so,
                rather than letting it disappear on the next launch unexplained. */}
            {storageFull && (
              <p style={{ color: 'var(--color-danger)', fontSize: 'var(--text-caption)', margin: '0 0 8px' }}>{t('settings.storageFull')}</p>
            )}
            <div className="row" style={{ gap: 8 }}>
              <label className="btn btn-ghost btn-sm" style={{ flex: 1, cursor: 'pointer' }}>
                {bgBusy ? '…' : settings.tvBackground ? t('settings.replacePhoto') : t('settings.choosePhoto')}
                <input type="file" accept="image/*" onChange={onPickBackground} style={{ display: 'none' }} disabled={bgBusy} />
              </label>
              {settings.tvBackground && (
                <button
                  className="btn btn-ghost btn-sm"
                  onClick={() => dispatch({ type: 'UPDATE_SETTINGS', patch: { tvBackground: null, tvBackgroundFocus: null, tvBackgroundTone: null } })}
                >
                  {t('settings.remove')}
                </button>
              )}
            </div>

            {/* A video plays on the big screen of THIS device only — the phone
                propped on the table, or the laptop running big-screen mode. It
                cannot reach a paired television: the live session travels in a
                document that caps at 1 MiB and a video is tens of megabytes. Said
                plainly under the button, because "why is it not on the telly" is
                the obvious next question. */}
            <div className="row" style={{ gap: 8, marginTop: 8 }}>
              <label className="btn btn-ghost btn-sm" style={{ flex: 1, cursor: 'pointer' }}>
                {bgBusy ? '…' : settings.tvBackgroundVideo ? t('settings.replaceVideo') : t('settings.chooseVideo')}
                <input type="file" accept="video/*" onChange={onPickVideo} style={{ display: 'none' }} disabled={bgBusy} />
              </label>
              {settings.tvBackgroundVideo && (
                <button className="btn btn-ghost btn-sm" onClick={clearVideo}>
                  {t('settings.remove')}
                </button>
              )}
            </div>
            <p className="faint" style={{ fontSize: 'var(--text-caption)', margin: '6px 2px 0', lineHeight: 1.5 }}>
              {settings.tvBackgroundVideo ? t('settings.bgVideoOnHint') : t('settings.bgVideoHint')}
            </p>
          </div>

          {/* Fun extras: penalty spinner entries + break house rules */}
          <div className="card">
            <div style={{ fontWeight: 600, fontSize: 'var(--text-label)', marginBottom: 2 }}>🎡 {t('table.penalties')}</div>
            <div className="faint" style={{ fontSize: 'var(--text-caption)', marginBottom: 8 }}>{t('table.penaltiesDesc')}</div>
            <div className="row" style={{ gap: 8 }}>
              <input
                className="input" style={{ flex: 1 }} value={penaltyText} maxLength={60}
                placeholder={t('table.penaltyPlaceholder')}
                onChange={(e) => setPenaltyText(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') { addToList('tvPenalties', penaltyText); setPenaltyText(''); } }}
              />
              <button className="btn btn-primary btn-sm" disabled={!penaltyText.trim()} onClick={() => { addToList('tvPenalties', penaltyText); setPenaltyText(''); }}>{t('table.addSaying')}</button>
            </div>
            {(settings.tvPenalties ?? []).length > 0 && (
              <div className="chip-list mt8">
                {(settings.tvPenalties ?? []).map((p, i) => (
                  <span className="chip-list-item" key={i}>{p}<button onClick={() => removeFromList('tvPenalties', i)} aria-label={t('common.remove')}>×</button></span>
                ))}
              </div>
            )}
            <div className="divider" />
            <div style={{ fontWeight: 600, fontSize: 'var(--text-label)', marginBottom: 2 }}>📜 {t('table.houseRules')}</div>
            <div className="faint" style={{ fontSize: 'var(--text-caption)', marginBottom: 8 }}>{t('table.houseRulesDesc')}</div>
            <div className="row" style={{ gap: 8 }}>
              <input
                className="input" style={{ flex: 1 }} value={ruleText} maxLength={80}
                placeholder={t('table.rulePlaceholder')}
                onChange={(e) => setRuleText(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') { addToList('tvHouseRules', ruleText); setRuleText(''); } }}
              />
              <button className="btn btn-primary btn-sm" disabled={!ruleText.trim()} onClick={() => { addToList('tvHouseRules', ruleText); setRuleText(''); }}>{t('table.addSaying')}</button>
            </div>
            {(settings.tvHouseRules ?? []).length > 0 && (
              <div className="chip-list mt8">
                {(settings.tvHouseRules ?? []).map((p, i) => (
                  <span className="chip-list-item" key={i}>{p}<button onClick={() => removeFromList('tvHouseRules', i)} aria-label={t('common.remove')}>×</button></span>
                ))}
              </div>
            )}
          </div>

          {/* Show on TV — open this URL on whatever is playing the big screen: a
              TV browser typed by hand, or a tablet/laptop that can scan the code.
              (The pairing QR — scan to CONTROL the screen — is a different one and
              lives on the TV itself.) */}
          <div className="card">
            <div style={{ fontWeight: 600, fontSize: 'var(--text-label)', marginBottom: 6 }}>{t('table.showOnTvHere')}</div>
            <p className="faint" style={{ fontSize: 'var(--text-caption)', margin: '0 0 10px', lineHeight: 1.6 }}>
              {t('table.castHint')}
            </p>
            {tvQr && (
              <div className="tv-url-qr">
                <img src={tvQr} alt="" width={132} height={132} />
                <span className="faint" style={{ fontSize: 'var(--text-caption)', lineHeight: 1.5 }}>{t('table.castScan')}</span>
              </div>
            )}
            <div className="url-box">{TV_URL}</div>
            <button className="btn btn-ghost btn-block btn-sm mt8" onClick={copyUrl}>
              {urlCopied ? (
                <>
                  <IconCheck size={16} /> {t('settings.copied')}
                </>
              ) : (
                t('settings.copyLink')
              )}
            </button>
          </div>
        </>
      )}
      </div>
      </div>
    </>
  );
}

/* Wrapped in `memo` because it takes no props: the Table tab repaints once a second
   while the blind clock runs, and without this every tick rebuilt this whole subtree
   for a countdown that lives somewhere else entirely. Store changes still reach it —
   it reads the store itself, and context goes straight past `memo`. */
export default memo(TvBroadcast);
