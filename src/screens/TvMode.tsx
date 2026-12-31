import { createPortal } from 'react-dom';
import { memo, startTransition, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { useStore } from '../store';
import type { Denomination, TvFxId } from '../types';
import TvShuffle from '../components/TvShuffle';
import TvSaver, { useBurnInShift } from '../components/TvSaver';
import Chip from '../components/Chip';
import TvHands from '../components/TvHands';
import TvTable from '../components/TvTable';
import { tablePrint } from '../lib/tablePrint';
import TvTableLive, { type WallPrint } from '../components/TvTableLive';
import { wallHolds } from '../lib/tableWall';
import { breakEven, netTrail } from '../lib/chipTrail';
import { hasLeft } from '../lib/left';
import NowPlayingIsland from '../components/NowPlayingIsland';
import { spotifyDisconnect, spotifyLoginPossible, startSpotifyLogin } from '../lib/spotify';
import { useSpotifyConnected, useSpotifyNowPlaying } from '../lib/useSpotifyNowPlaying';
import ChipStackViz from '../components/ChipStackViz';
import { IconPlay, IconPause, IconChevron, IconReset } from '../components/Icons';
import { useT, useFmt } from '../lib/i18n';
import { useQrDataUrl } from '../lib/qr';
import { immersiveAvailable, setImmersive } from '../lib/immersive';
import { firebaseConfigured } from '../lib/firebaseConfig';
import { useBackgroundVideo } from '../lib/tvVideo';
import { hasOwnTable as ownTable } from '../lib/tvRole';
import type { Unsubscribe } from 'firebase/firestore';
import { secondsLeft as clockSecondsLeft, initialClock } from '../lib/clockLogic';
import type { ClockState } from '../lib/clockLogic';
import { queueClock } from '../lib/liveSyncQueue';
import { getLocalClock, setLocalClock } from '../lib/localClock';
import { handoutAmountOf, handoutBlindOf, handoutStack, liveBaseValue, startingStackOf } from '../lib/startingStack';
import { autoTvScale, clampTvScale, tvGpuBudget, TV_SCALE_MIN, TV_SCALE_MAX, TV_SCALE_STEP } from '../lib/tvScale';
import { ageLabel, oldestCountedAt, STALE_MS } from '../lib/countAge';
import {
  TV_COLS,
  TV_MIN_H,
  TV_MIN_W,
  TV_ROWS,
  clampSlot,
  gridAreaOf,
  isDefaultTvLayout,
  normalizeTvLayout,
  normalizeTvTextScale,
  tvTextVars,
  type TvPanelId,
  type TvSlot,
} from '../lib/tvLayout';
import { colorUpEvents } from '../lib/planning';
import { payoutsFor } from '../lib/payouts';
import { lateRegState } from '../lib/lateReg';
import { sinceLastBuyIn } from '../lib/settle';
import type { MomentVotes } from '../lib/liveSession';
import { customAccentVars } from '../lib/color';
import Sparkline from '../components/Sparkline';
import { useBackHandler } from '../lib/backHandler';
import { useWakeLock } from '../lib/useWakeLock';
import { useTvAwake } from '../lib/useTvAwake';
import { useFitRows } from '../lib/useFitRows';
import { fitScale, tvShape, useTvScreen, type TvScreenReport } from '../lib/tvScreen';
import {
  FULLSCREEN_EVENTS,
  enterFullscreen,
  exitFullscreen,
  fullscreenElement,
  fullscreenSupported,
  isIosBrowserChrome,
} from '../lib/fullscreen';
import { quipsFor, penaltiesFor, houseRulesFor } from '../lib/quips';
import TvDial from '../components/TvDial';
import TvLevelUp from '../components/TvLevelUp';
import TvAmbient from '../components/TvAmbient';
import TvFx, { usePulse } from '../components/TvFx';
import TvFps, { fpsWanted } from '../components/TvFps';
import { chip3dSupported, setChipRenderBoost } from '../lib/chip3d';

// The app is intentionally SILENT: on the TV, any sound the browser makes hijacks
// the user's Sonos (the TV grabs the speaker group from their phone). So all cues
// are visual (flash / overlays) + haptic (navigator.vibrate) — never audio.

/** A TV-side choice over a phone-driven setting: see the call sites in TvMode. */
function useTvOverride<T>(remote: T, paired: boolean, save: (v: T) => void): [T, (v: T) => void] {
  const [local, setLocal] = useState<{ v: T; base: T } | null>(null);
  const value = local && Object.is(local.base, remote) ? local.v : remote;
  const set = (v: T) => {
    if (paired) setLocal({ v, base: remote });
    else {
      setLocal(null);
      save(v);
    }
  };
  return [value, set];
}

/** quiet time before the control row fades off the wall */
const TV_CONTROLS_IDLE_MS = 6000;
const fmtClock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

/**
 * Split a ticking number into fixed-advance digit cells (see `.tv-d`). The skinned
 * faces are not all tabular — the casino serif is proportional — so without this the
 * centred clock jumps sideways on every tick.
 */
const digitCells = (text: string) =>
  [...text].map((c, i) =>
    c >= '0' && c <= '9'
      ? <i className="tv-d" key={i}>{c}</i>
      : <i className="tv-d-sep" key={i}>{c}</i>,
  );

/**
 * A value that changes with a little choreography: the old content stays up for the
 * exit (`'out'`), then the new one is swapped in and plays its entrance (`'in'`).
 * Off: a plain cut, as before.
 */
const SWAP_OUT_MS = 330;
const SWAP_IN_MS = 750;
function useSwap<T>(value: T, enabled: boolean): [T, 'out' | 'in' | null] {
  const [shown, setShown] = useState(value);
  const [stage, setStage] = useState<'out' | 'in' | null>(null);
  useEffect(() => {
    if (Object.is(value, shown)) return;
    if (!enabled) {
      setShown(value);
      setStage(null);
      return;
    }
    setStage('out');
    const a = window.setTimeout(() => {
      setShown(value);
      setStage('in');
    }, SWAP_OUT_MS);
    return () => window.clearTimeout(a);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, enabled]);
  useEffect(() => {
    if (stage !== 'in') return;
    const b = window.setTimeout(() => setStage(null), SWAP_IN_MS);
    return () => window.clearTimeout(b);
  }, [stage]);
  return [shown, stage];
}

/* How big a roster row is allowed to get.
   These three are the whole answer to "the player names are too small on the TV".
   The fitter below never makes a row bigger than the space it has, so a cap is only
   ever a ceiling on a roster that HAS room to spare — and the old ceiling
   (1.8% of the short edge, 40px) was hit on every 4K panel with four players on it,
   which is why a half-empty screen still showed small names. A 55" panel reporting a
   1080-class CSS viewport now allows ~35px, which is about 2.2cm of letter on the
   glass: readable from four metres, where 1.2cm was not. */
/**
 * How long the big screen waits before it says the phone is gone.
 *
 * The host beats every 20 seconds, so this is six missed beats. It used to be 90s
 * against a 45s beat — two beats — and that is why a phone the user was holding
 * kept being declared offline: Android throttles a backgrounded tab's timers to
 * about one a minute and freezes them outright once the screen locks, so one
 * lock-screen glance was enough to trip it. Six beats, plus a beat the moment the
 * phone is looked at again (see useLiveHostSync), makes a false accusation cost a
 * genuinely absent phone rather than a pocketed one.
 */
const HOST_STALE_MS = 150_000;

/* Smallest roster row still worth reading across a room; matches the CSS clamp.
   The list is ALWAYS one column now (see `rosterCols`), so a twelve-handed table
   asks this floor for the first time — a second column was what used to absorb
   them, at the cost of two half-width names side by side, each one truncated. */
const ROW_MIN_FS = 11;
/** Hard ceiling in px, for a viewport large enough that the fraction stops binding. */
const ROW_MAX_FS = 52;
/** Ceiling as a fraction of the viewport's short edge — the one that usually binds. */
const ROW_MAX_VMIN = 0.028;

/** One row of the big screen's player list, as the panel needs it. */
export interface TvRosterRow {
  id: string;
  name: string;
  amount: number;
  out: boolean;
  net: number | null;
  since: number | null;
  stackMoney: number | null;
  emoji: string;
  chips: number;
  trail: number[];
  knockouts: number;
}

/**
 * The big screen's player list.
 *
 * Lifted out of the screen and memoised because the clock ticks: every second the
 * countdown repainted TvMode, and this panel — a row per player, each with its own
 * trend line — was half of what that cost. Nothing in here changes with the clock, so
 * now it simply does not run. Everything it needs arrives as props, all of them either
 * primitives or memoised upstream (see `roster`, `sortedRoster`, `chipLeaderId`), or
 * the memo could never hit.
 */
const TvRoster = memo(function TvRoster({
  rows,
  rosterRows,
  rosterCols,
  rowFs,
  hidden,
  amountLabel,
  chipLeaderId,
  showTrend,
  trendSpan,
  bounties,
  currency,
  listRef,
  deal = true,
}: {
  rows: TvRosterRow[];
  rosterRows: number;
  rosterCols: number;
  /** Fitted row font size in px; 0 = not measured yet, the CSS default applies. */
  rowFs: number;
  hidden: number;
  amountLabel: string;
  chipLeaderId: string | null;
  showTrend: boolean;
  trendSpan: number;
  bounties: boolean;
  currency: string;
  listRef: React.RefObject<HTMLDivElement | null>;
  /** a player who sits down mid-game is dealt in like a card (Effects → new player) */
  deal?: boolean;
}) {
  const t = useT();
  const { money } = useFmt();
  /* A change of rank GLIDES: each row is measured before and after the re-sort and
     sent from where it was to where it is (FLIP). Only a transform, and only for the
     600 ms it takes, so the rows are painted crisp again the moment they land. */
  const tops = useRef(new Map<string, number>());
  const order = rows.map((r) => r.id).join('|');
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const next = new Map<string, number>();
    list.querySelectorAll<HTMLElement>('.tv-players-row[data-id]').forEach((el) => {
      const id = el.dataset.id as string;
      const top = el.offsetTop;
      next.set(id, top);
      const was = tops.current.get(id);
      /* someone new at the table (not the first paint of the list): dealt in —
         flipped up from flat and slid in from the side, then left alone */
      if (!calm && deal && was === undefined && tops.current.size > 0 && el.animate) {
        el.animate(
          [
            { transform: 'perspective(600px) translateX(-18%) rotateX(80deg)', opacity: 0 },
            { transform: 'perspective(600px) translateX(2%) rotateX(-8deg)', opacity: 1, offset: 0.7 },
            { transform: 'none', opacity: 1 },
          ],
          { duration: 650, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' },
        );
        el.animate(
          [{ backgroundColor: 'color-mix(in srgb, var(--acc) 22%, transparent)' }, { backgroundColor: 'transparent' }],
          { duration: 1800, delay: 500, easing: 'ease-out' },
        );
      }
      if (!calm && was !== undefined && Math.abs(was - top) > 2 && el.animate) {
        el.animate(
          [{ transform: `translateY(${was - top}px)` }, { transform: 'none' }],
          { duration: 600, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)', delay: 0 },
        );
      }
    });
    tops.current = next;
  }, [order, listRef, deal]);
  return (
    <div
      className="tv-players tv-roster"
      data-dense={rosterRows > 7 ? '' : undefined}
      style={{
        ['--tv-roster-rows']: rosterRows,
        ...(rowFs ? { ['--tv-row-fs']: `${rowFs}px` } : {}),
      } as CSSProperties}
    >
      <div className="tv-players-h">
        <span>{t('tv.players')}</span>
        <span className="tv-players-h-sub">
          {hidden > 0 && <span className="tv-players-more">+{hidden} · </span>}
          {amountLabel}
        </span>
      </div>
      <div className="tv-players-list" data-cols={rosterCols} ref={listRef}>
        {rows.map((p) => (
          <div className={`tv-players-row ${p.out ? 'out' : ''}`} key={p.id} data-id={p.id}>
            {p.emoji && <span className="tv-players-emoji">{p.emoji}</span>}
            {/* Name over a small second line, stack over the profit: both sides of a
                row are two lines tall, so every player takes the same height and the
                list has one rhythm. "Since the rebuy" used to be a THIRD line under
                the money of whoever had rebought, and that row stuck out. */}
            <span className="tv-players-who">
              <span className={`tv-players-name${p.id === chipLeaderId ? ' leader' : ''}`}>{p.name}</span>
              {!p.out && p.since !== null ? (
                <small className={`tv-players-sub ${p.since >= 0 ? 'pos' : 'neg'}`}>
                  {t('tv.sinceBuyIn')} {p.since >= 0 ? '+' : '−'}{money(Math.abs(p.since), currency)}
                </small>
              ) : p.stackMoney !== null || p.out ? (
                <small className="tv-players-sub">{t('tv.buyIn')} {money(p.amount, currency)}</small>
              ) : null}
            </span>
            {showTrend && !p.out && p.trail.length > 1 && (
              // sized off the fitted row so the trail can never be the thing
              // that makes a row too tall to fit
              <Sparkline
                className="tv-spark"
                points={p.trail}
                baseline={0}
                span={trendSpan}
                stretch
                width={Math.round((rowFs || 19) * 3.3)}
                height={Math.round((rowFs || 19) * 1.05)}
              />
            )}
            {bounties && p.knockouts > 0 && (
              <span className="tv-bounty" title={t('tv.bounties')}>🎯{p.knockouts}</span>
            )}
            {p.stackMoney !== null ? (
              // still in, chips counted: what the stack is worth, with the
              // running profit/loss underneath it
              <span className="tv-players-amt tv-stackcell">
                <span className="tv-stack-money">{money(p.stackMoney, currency)}</span>
                {p.net !== null && p.net !== 0 && (
                  <small className={`tv-stack-net ${p.net >= 0 ? 'pos' : 'neg'}`}>
                    {p.net >= 0 ? '+' : '−'}{money(Math.abs(p.net), currency)}
                  </small>
                )}
              </span>
            ) : p.net !== null ? (
              <span className={`tv-players-amt tv-net ${p.net >= 0 ? 'pos' : 'neg'}`}>
                {p.net >= 0 ? '+' : '−'}{money(Math.abs(p.net), currency)}
              </span>
            ) : (
              <span className="tv-players-amt">{money(p.amount, currency)}</span>
            )}
          </div>
        ))}
      </div>
    </div>
  );
});

/**
 * The chip legend.
 *
 * Memoised for the same reason the roster is: the big screen repaints once a second
 * for the countdown, and this panel draws a whole chip per denomination — eight
 * SVGs (or eight rendered bitmaps) rebuilt every tick for a list that changes when
 * somebody edits the chip set, which is to say almost never.
 */
const TvLegend = memo(function TvLegend({
  rows,
  unitValue,
  currency,
  chipSize,
  retiredBelow,
  motion = true,
  swap = null,
  cols = 1,
}: {
  rows: Denomination[];
  unitValue: number;
  currency: string;
  chipSize: number;
  /** two columns when the hand ranking shares the panel's column — see `legendCols` */
  cols?: 1 | 2;
  /** face value of the smallest chip still in play — smaller ones are shown as out */
  retiredBelow: number;
  /** the turning wave and the sheen (Effects → chips) */
  motion?: boolean;
  /** chips ⇄ hands choreography stage (tv-motion.css, "panel swap") */
  swap?: 'out' | 'in' | null;
}) {
  const t = useT();
  const { money } = useFmt();
  const ref = useRef<HTMLDivElement>(null);
  const shown = rows.filter((d) => !(retiredBelow > 0 && d.value < retiredBelow));
  const lines = Math.ceil(shown.length / cols);
  useFitRows(ref, lines, '.tv-legend-h');
  /* every 24 s the chips turn over one after another, for a few seconds only */
  const [wave, setWave] = useState(false);
  useEffect(() => {
    if (!motion) return;
    let off = 0;
    const id = window.setInterval(() => {
      setWave(true);
      off = window.setTimeout(() => setWave(false), 1100 + shown.length * 180 + 200);
    }, 24000);
    return () => {
      window.clearInterval(id);
      window.clearTimeout(off);
    };
  }, [shown.length, motion]);
  /* between the waves, one chip at a time catches the light — a short sheen, then
     the next chip down the list a few seconds later */
  const [glint, setGlint] = useState(-1);
  useEffect(() => {
    if (!shown.length || !motion) return;
    let n = 0;
    let off = 0;
    const id = window.setInterval(() => {
      setGlint(n % shown.length);
      n++;
      off = window.setTimeout(() => setGlint(-1), 1000);
    }, 4200);
    return () => {
      window.clearInterval(id);
      window.clearTimeout(off);
    };
  }, [shown.length, motion]);
  return (
    <div
      className="tv-legend"
      ref={ref}
      data-wave={wave || undefined}
      data-swap={swap ?? undefined}
      data-cols={cols > 1 ? cols : undefined}
      // the row the chip was sized for: without it a row could outgrow its chip and
      // push whatever shares the column off the wall
      style={{ '--legend-cap': `${Math.round(chipSize / 0.74)}px`, '--lines': lines } as CSSProperties}
    >
      <div className="tv-legend-h">{t('tv.chipValues')}</div>
      {/* A retired chip used to stay on the list, greyed out and labelled "out". The
          intent was to explain where it went; the effect was a 5 still drawn on the
          wall at 25/50, which is indistinguishable from the app still offering it. The
          board announces the colour-up when it happens ("Colour up the 25s → 50"), so
          the list can just be the chips that are in play. */}
      {shown.map((d, i) => (
          <div className="tv-legend-row" key={d.id}>
            {/* in its own box so the slow wave of turning chips (tv-motion.css) moves
                the chip alone, never the figures beside it */}
            <span className="tv-legend-chip" data-glint={glint === i && !wave ? '' : undefined} style={{ ['--i' as string]: i, ['--n' as string]: shown.length } as CSSProperties}>
              <Chip value={d.value} color={d.color} accent={d.accent} size={chipSize} shape={d.shape} />
            </span>
            <span className="tv-legend-v">{d.value}</span>
            <span className="tv-legend-m">{money(d.value * unitValue, currency)}</span>
          </div>
        ))}
    </div>
  );
});

/**
 * The side columns of the automatic layout.
 *
 * On the grid they would only get in the way — every panel names its own cell — so
 * `on={false}` hands the children straight through and the cells become direct
 * children of the grid.
 */
function Column({ side, on, children }: { side: 'left' | 'right'; on: boolean; children: React.ReactNode }) {
  if (!on) return <>{children}</>;
  return <aside className={`tv-side${side === 'right' ? ' tv-right' : ''}`}>{children}</aside>;
}

/** What the user is doing to a panel while the screen is being arranged. */
type GrabMode = 'move' | 'resize';

interface Grab {
  id: TvPanelId;
  mode: GrabMode;
  /** the slot the panel had when the finger went down */
  from: TvSlot;
  /** and where it went down, plus how big a grid cell is in screen pixels */
  x: number;
  y: number;
  unitW: number;
  unitH: number;
  /** where it is right now — what the screen draws until the finger lifts */
  slot: TvSlot;
}

/**
 * One panel in its cell of the big screen's grid.
 *
 * While the screen is being arranged it grows a grab bar and a resize corner. Those
 * are the ONLY pointer targets: the panel's own content stays untouched, so nothing
 * has to know it might be dragged.
 */
function TvCell({
  id,
  label,
  slot,
  arranging,
  dragId,
  onGrab,
  placed,
  onHide,
  children,
}: {
  id: TvPanelId;
  label: string;
  slot: TvSlot;
  arranging: boolean;
  /** the panel currently under a finger, if any — it lifts above the rest */
  dragId: TvPanelId | null;
  onGrab: (id: TvPanelId, mode: GrabMode, e: React.PointerEvent) => void;
  /** false while the screen is still on its automatic three-column layout, where the
   *  panels flow rather than sit in named cells */
  placed: boolean;
  /** "take it off the wall" while arranging; absent for the clock, which is the point */
  onHide?: (id: TvPanelId) => void;
  children: React.ReactNode;
}) {
  return (
    <div
      className={`tv-cell tv-cell-${id}${arranging ? ' is-arranging' : ''}${dragId === id ? ' is-dragging' : ''}`}
      style={placed ? { gridArea: gridAreaOf(slot) } : undefined}
    >
      {children}
      {arranging && (
        <>
          <button
            className="tv-cell-grab"
            onPointerDown={(e) => onGrab(id, 'move', e)}
            // the browser's own drag/scroll gestures would fight the pointer maths
            style={{ touchAction: 'none' }}
          >
            ⠿ {label}
          </button>
          {onHide && (
            <button className="tv-cell-hide" onClick={() => onHide(id)} aria-label={`${label} — ${'✕'}`} title="✕">
              ✕
            </button>
          )}
          <button
            className="tv-cell-size"
            onPointerDown={(e) => onGrab(id, 'resize', e)}
            aria-label={`${label} — size`}
            style={{ touchAction: 'none' }}
          />
        </>
      )}
    </div>
  );
}

/**
 * `onCount` is the way back into the app for a counting round, and it is passed ONLY
 * where the big screen is an overlay on the device that owns the game — the Table
 * tab's preview, which on a folding phone is the whole point: the panel stands on
 * the table, gets picked up to take the new stacks, and goes back. A screen that is
 * a television (a browser on the set, or a paired TV device) has no roster of its
 * own to open and nobody standing at it to type, so it is not offered there.
 */
/** Backoff between attempts to claim a pairing code after one has failed. */
const PAIR_RETRY_MS = [2000, 4000, 8000, 15000, 30000];

/**
 * The control row's home. On the TV it sits in the picture, as always. In the
 * phone's mirror the picture is the TV's, shrunk — and the phone's buttons are not
 * part of it: they are portalled into a dock beside/under the picture at the
 * phone's own size, so they neither shrink to nothing nor cover what the room sees.
 * `undefined` = not mirrored (render in place); `null` = dock not mounted yet.
 */
function Dock({ target, children }: { target: HTMLElement | null | undefined; children: ReactNode }) {
  if (target === undefined) return <>{children}</>;
  return target ? createPortal(children, target) : null;
}

export default function TvMode({ onClose, onCount }: { onClose: () => void; onCount?: () => void }) {
  const { state, dispatch } = useStore();
  const t = useT();
  const { money, num } = useFmt();
  const { blindLevels } = state.session;
  const { minutesPerLevel, currency, unitValue, skin, tvSkin, accents, tvQuips, tvCustomQuips, tvShowPlayers, tvRosterSort, tvShowPayouts, tvHands, tvSeats, liveTable, tvShowBustOrder, tvShowNames, tvShowStats, tvStatTiles, tvShowLegend, breakMinutes, breakEvery, tvBackground, tvBackgroundFocus, tvBackgroundTone, tvBackgroundVideo, deviceIsTv, liveSessionCode, liveSessionRole, gameMode, cashUseTimer, tvShowStartStack, tvStartStackHidden, tableFromMirror, bountyMode, bountyAmount, customAccent, tvPenalties, tvHouseRules, showTrend, language } = state.settings;

  /* Display size. Per-device and deliberately NOT part of LiveData: the laptop
     acting as the big screen needs its own zoom, and a phone must not shrink it.
     `null` = never set on this device, so pick a starting point from the device
     itself (a real TV browser keeps 1). */
  /* The phone's preview is a MIRROR of the wall, not a second dashboard: it lays the
     big screen out on a canvas the size of the TV's own viewport, at the TV's own
     zoom, and shows that scaled down (see the wrapper at the bottom and
     lib/tvScreen). Every device that is not itself the big screen previews this
     way; with no TV heard from yet, a 1920x1080 living-room TV is assumed. */
  const mirror = !deviceIsTv && liveSessionRole !== 'tv';
  const tvScreen = useTvScreen();
  const tvScale = mirror ? tvScreen.scale : (state.settings.tvScale ?? autoTvScale());
  const setTvScale = (n: number) =>
    dispatch({ type: 'UPDATE_SETTINGS', patch: { tvScale: clampTvScale(n) } });

  /* Where the panels sit, and how big each piece of text is. Both travel with the
     setup (they are dialled in on the phone and mirrored here), and both are
     normalised on the way in — a layout from an older build, a restored backup or a
     half-written cloud document must never put a panel off a screen nobody can
     scroll. */
  const layout = useMemo(() => normalizeTvLayout(state.settings.tvLayout), [state.settings.tvLayout]);
  const textScale = useMemo(() => normalizeTvTextScale(state.settings.tvTextScale), [state.settings.tvTextScale]);

  /* How tall the layout canvas actually is once the zoom is applied. Below the
     threshold the side panels can't all stand full height, so the stat tiles go
     two-up instead of squeezing the players roster out. A media query can't see
     this — it would only see the untouched viewport. */
  const [win, setWin] = useState(() =>
    typeof window === 'undefined' ? { w: 1920, h: 1080 } : { w: window.innerWidth, h: window.innerHeight },
  );
  useEffect(() => {
    const onResize = () => setWin({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  /* The canvas the big screen is laid out on: this window on the TV, the TV's
     reported viewport in the mirror. Everything that used to read the window —
     the compact switch, the roster's size cap, the --tv-vmin unit, wide vs tall —
     reads this instead, so both ends compute the same picture. */
  /* A browser that really hands out a 4K CSS viewport (a PC on a 4K TV at 100 %,
     some TV browsers) used to get the 1080p layout at half size: every clamp() in
     tv.css tops out at a pixel size tuned for 1920 wide. Above ~2300 CSS px the
     picture is laid out on a 1920-class canvas and zoomed up — text, chips and
     lines are vector and render at the full 4K pixel count, and the phone's
     mirror (which is told this canvas) shows exactly the same picture. */
  const uhdK = mirror ? 1 : Math.min(win.w / 1920, win.h / 1080);
  const hiK = uhdK >= 1.2 ? uhdK : 1;
  /* Chips are bitmaps: draw them at the size they end up on the glass, zoom included
     (set during render so the chips' own effects, which run first, already see it). */
  setChipRenderBoost(mirror ? 1 : hiK * tvScale);
  const canvasW = mirror ? tvScreen.w : win.w / hiK;
  const canvasH = mirror ? tvScreen.h : win.h / hiK;
  const viewportH = canvasH;
  /* The mirror's dock (the phone's own buttons, outside the picture). Standing up
     there is room under a 16:9 picture, so the dock sits below it and the picture
     fits what is left; lying down there is not, so the picture takes the whole
     window and the dock floats over its foot, fading out like the TV's own row. */
  const [dock, setDock] = useState<HTMLDivElement | null>(null);
  const [dockH, setDockH] = useState(0);
  const [arranging, setArranging] = useState(false);
  /* Arranging on the phone: the dock goes UNDER the picture, never over its foot —
     lying over it, it took every touch meant for the bottom row's resize corners —
     and the picture keeps a finger's width from the sides, where Android's back
     gesture starts and swallowed a drag on a right-hand corner. */
  const ARRANGE_GUTTER = 22;
  const dockBelow = mirror && (win.h > win.w || arranging);
  useEffect(() => {
    if (!dock || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => setDockH(dock.offsetHeight));
    ro.observe(dock);
    return () => ro.disconnect();
  }, [dock]);
  /** how far the mirror shrinks the TV canvas to fit this window */
  const mirrorK = mirror
    ? fitScale(tvScreen, win.w - (arranging ? 2 * ARRANGE_GUTTER : 0), dockBelow ? Math.max(120, win.h - dockH - (arranging ? 12 : 0)) : win.h)
    : 1;
  const tvCompact = viewportH / tvScale < 860;
  /* What this screen can afford to paint. A TV stick or a set-top browser has a
     fraction of a laptop's fill rate, and the big screen leans on exactly the two
     things such a chip is worst at: a `backdrop-filter` behind every panel and a
     `drop-shadow` filter around piles of chips that are moving. Both are repainted
     per frame, and at 4K that is what the stutter actually was. Answered once —
     whether this is a TV browser does not change mid-session. */
  const autoGpu = useMemo(() => tvGpuBudget(), []);
  /* The effects switches (Big screen → Effects on the phone, mirrored here). */
  const fxSet = state.settings.tvFx ?? { mode: 'auto' as const, off: [] as TvFxId[] };
  const gpu = fxSet.mode === 'auto' ? autoGpu : fxSet.mode;
  const fxOn = (id: TvFxId) => !fxSet.off.includes(id);
  /* How big a chip may be drawn on the big screen. The row already fills the width on
     its own; this is the height bound, because a pile of eleven plus the room a chip
     falls through is roughly two and a half chips tall. Measured against the SCALED
     viewport: the whole TV is laid out at 100%/--tv-scale and scaled back up. */
  const tvChipSize = Math.round(Math.max(72, Math.min(240, (viewportH / tvScale) * 0.2)));
  /* The legend's place can hold the poker hand ranking instead — for a table with
     newcomers — or both, taking turns every 20 s. */
  const isCash = gameMode === 'cash';
  // Cash game with the timer off = no countdown. There's still a ladder, though:
  // a cash table raises the blinds when it feels like it, not on a clock, so the
  // big screen gets a manual stepper instead of a timer. Nothing to step through
  // with a single level, so the stepper stays hidden then.
  const showTimer = !isCash || cashUseTimer;
  const manualBlinds = !showTimer && state.session.blindLevels.length > 1;
  const breakMins = breakMinutes ?? 5;
  // per-photo smart placement: crop toward the subject, keep it clear, and nudge the
  // clock to the calm side; brighter photos get a stronger scrim so text stays legible.
  /* A gallery video, if this device has one. Device-local and unsynced by nature —
     see Settings.tvBackgroundVideo — so a paired television is unaffected and goes
     on showing the picture below. */
  const bgVideo = useBackgroundVideo(tvBackgroundVideo);
  const focus = bgVideo?.focus ?? tvBackgroundFocus ?? { x: 50, y: 50 };
  const toneOf = bgVideo ? bgVideo.tone : tvBackgroundTone;
  const scrim = toneOf == null ? 0.5 : Math.max(0.32, Math.min(0.74, 0.3 + toneOf * 0.5));
  /* Both paths light the same `has-bg` styling, the same scrim and the same
     subject-aware layout; only the thing behind them differs. */
  const hasBg = !!bgVideo || !!tvBackground;
  const focusV = focus.y < 42 ? 'top' : focus.y > 58 ? 'bottom' : 'mid'; // where the subject sits vertically
  const effTvSkin = (tvSkin ?? 'match') === 'match' ? skin ?? 'minimal' : (tvSkin as Exclude<typeof tvSkin, 'match'>);
  const tvAccent = accents?.[effTvSkin] ?? 'amber';
  const { playerCount, buyIn } = state.session;
  const denominations = state.denominations;
  const ledgerRaw = state.ledger;
  const counting = state.counting;
  /* How current the stacks are — the break banner nudges when they go stale. Read
     off the OLDEST stack in play and off `countedAt`, exactly as the phone's roster
     does, so the two screens cannot disagree about the same table. The trail is the
     wrong source: a count stamps a point onto every playing player, so it reports
     the last belief about a stack rather than the last look. See `lib/countAge.ts`. */
  const oldestCount = oldestCountedAt(ledgerRaw);
  const countAge = oldestCount === null ? null : Math.max(0, Date.now() - oldestCount);
  const countStale = ledgerRaw.length > 0 && (countAge === null || countAge >= STALE_MS);
  const countCue = (() => {
    if (countAge === null) return t('tv.countNever');
    const a = ageLabel(countAge);
    return t(a.unit === 'h' ? 'tv.countAgoH' : 'tv.countAgo', { n: a.n });
  })();

  // Role model:
  //  - isTv:       this device shows a pairing code, owns the clock, mirrors the
  //                phone's data once a phone connects (data present in the doc).
  //  - isHostView: a controlling phone previewing its TV — read-only mirror.
  //  - standalone: no live session — runs entirely on its own local data/clock.
  /* Whether this device has a table of its OWN — the honest test for "is this a
     spare screen or the phone the night is being run on?". Row count alone is not
     that test: a paired TV mirrors the host's roster into its own persisted store
     (LIVE_APPLY_REMOTE below), so every screen that was ever a TV reads as having a
     table. `tableFromMirror` is what separates the two — see lib/tvRole. */
  const hasOwnTable = ownTable({ players: ledgerRaw.length, tableFromMirror });
  const isTv = firebaseConfigured && liveSessionRole === 'tv' && !!liveSessionCode;
  const isHostView = firebaseConfigured && liveSessionRole === 'host' && !!liveSessionCode;
  const synced = isTv || isHostView;
  const ownsClockAdvance = liveSessionRole !== 'host'; // TV + standalone auto-advance; host preview mirrors

  const [levelIdx, setLevelIdx] = useState(0);
  const [seconds, setSeconds] = useState(minutesPerLevel * 60);
  const [running, setRunning] = useState(false);
  /* The period's wall-clock deadline (epoch ms) while it runs, null while paused.
     THIS is the countdown's truth — `seconds` is only what was last painted from
     it. Counting ticks instead loses whatever a throttled timer doesn't deliver,
     and a laptop or TV browser with the tab in the background delivers roughly one
     tick a minute; the big screen then quietly runs minutes behind the table. */
  const deadline = useRef<number | null>(null);
  /* Bumped every time the current period is re-armed. The progress bar is keyed on
     it so a new level snaps the bar back to full instead of sweeping backwards over
     its one-second transition — see the bar in the clock panel. */
  const [periodSeq, setPeriodSeq] = useState(0);
  /* Level-up moments: bumped on every step up, from whichever side moved the level
     (the TV's own clock, the phone, a remote key) — see TvLevelUp. */
  const [luSeq, setLuSeq] = useState(0);
  const [luOn, setLuOn] = useState(false);
  /** the level the last level-up check saw, the level to arrive at without a scene, and
   *  whether the session's clock has been heard */
  const prevLevelRef = useRef(0);
  const quietLevel = useRef<number | null>(null);
  const clockHeard = useRef(false);
  const [onBreak, setOnBreak] = useState(false);
  const [quipIdx, setQuipIdx] = useState(0);
  const [spin, setSpin] = useState<{ name: string; done: boolean; penalty?: string } | null>(null);
  const [paired, setPaired] = useState(false); // a phone has connected (doc has data)
  /* Display toggles pressed ON the TV. While a phone drives this screen, its next
     push would put any setting straight back — the Trend button used to flip and
     flip back within a second. A choice made here therefore holds until the PHONE
     changes that same setting (then the newer instruction wins). Without a phone,
     it is simply saved. */
  const [handsMode, setHandsMode] = useTvOverride(tvHands ?? 'off', paired, (v) =>
    dispatch({ type: 'UPDATE_SETTINGS', patch: { tvHands: v } }),
  );
  const [trendOn, setTrendOn] = useTvOverride(showTrend !== false, paired, (v) =>
    dispatch({ type: 'UPDATE_SETTINGS', patch: { showTrend: v } }),
  );
  const [namesOn, setNamesOn] = useTvOverride(tvShowNames !== false, paired, (v) =>
    dispatch({ type: 'UPDATE_SETTINGS', patch: { tvShowNames: v } }),
  );
  /* Names off: one substitution at the source, so EVERYTHING on this screen that
     names a player — roster, bust order, KO banner, "who drinks", awards — reads
     "Platz 3" instead. Seat = position in the night's roster, which does not move
     when the roster is re-sorted by chips. The emoji stays: people still find
     themselves, the room just does not get a list of names. */
  const ledger = useMemo(
    () => (namesOn ? ledgerRaw : ledgerRaw.map((p, i) => ({ ...p, name: t('tv.seatN', { n: i + 1 }) }))),
    [ledgerRaw, namesOn, t],
  );
  /* Spotify, asked by this screen itself (lib/spotify): logged in once here, the
     bubble shows whatever the account plays. Showing it is a per-screen choice. */
  const spotifyOn = useSpotifyConnected();
  const [spotifyShow, setSpotifyShowState] = useState(() => {
    try { return localStorage.getItem('chipstack.spotify.show2') !== '0'; } catch { return true; }
  });
  const setSpotifyShow = (v: boolean) => {
    setSpotifyShowState(v);
    try { localStorage.setItem('chipstack.spotify.show2', v ? '1' : '0'); } catch { /* private mode */ }
  };
  const spotifyNp = useSpotifyNowPlaying(spotifyOn && spotifyShow);
  const [cyclePhase, setCyclePhase] = useState(false);
  useEffect(() => {
    if (handsMode !== 'cycle') return;
    const id = window.setInterval(() => setCyclePhase((v) => !v), 20000);
    return () => window.clearInterval(id);
  }, [handsMode]);
  const sideShowsHands = handsMode === 'on' || (handsMode === 'cycle' && cyclePhase);
  const [swapShown, swapStage] = useSwap(sideShowsHands, fxOn('panelSwap'));
  const [liveLost, setLiveLost] = useState(false); // the session listener dropped and is re-opening
  const [connectToast, setConnectToast] = useState(false); // brief "phone connected" cue
  /* When the host phone last said anything. Android silently discards a
     backgrounded tab, and the big screen then kept showing a frozen table as if it
     were current — this is what lets it admit the phone is gone. Null means the
     phone has never sent one (an older build), and then nothing is claimed. */
  const [hostSeenLocal, setHostSeenLocal] = useState<number | null>(null);
  const hostSeenServer = useRef<number | null>(null);
  const [staleTick, setStaleTick] = useState(0);
  const prevPaired = useRef(false);
  const tick = useRef<number | null>(null);
  /* Bumped when the session document disappears, to make the pairing effect below
     run again and put it back — and again after a failed attempt, so a screen that
     could not claim a code at boot keeps trying instead of going quiet. */
  const [pairSeq, setPairSeq] = useState(0);
  const pairAttempts = useRef(0);
  /** What the phone last asked for re: the starting-stack overlay; null = never heard. */
  const castWanted = useRef<boolean | null>(null);
  /* The clock exactly as it stands, for the effects that must not depend on it.
     Re-advertising mid-game has to restore THIS, not a fresh level 1. */
  const clockRef = useRef<ClockState>(initialClock(minutesPerLevel));

  // This device is the TV: make sure a pairing code/doc exists and claim the 'tv'
  // role. Reuses the persisted code across reloads so it stays stable on screen.
  useEffect(() => {
    if (!firebaseConfigured || !deviceIsTv) return;
    let cancelled = false;
    let retry: ReturnType<typeof setTimeout> | null = null;
    import('../lib/liveSession')
      .then(({ tvEnsurePairing }) =>
        tvEnsurePairing(liveSessionRole === 'tv' ? liveSessionCode : null, clockRef.current),
      )
      .then((code) => {
        if (cancelled) return;
        pairAttempts.current = 0;
        if (liveSessionRole !== 'tv' || liveSessionCode !== code) {
          dispatch({ type: 'UPDATE_SETTINGS', patch: { liveSessionCode: code, liveSessionRole: 'tv' } });
        }
      })
      .catch(() => {
        /* The comment here used to say "retried on next mount", and nothing ever
           mounted again: this effect only re-runs when `deviceIsTv` or `pairSeq`
           changes, and neither does on its own. So one bad moment at boot — the Wi-Fi
           not up yet, anonymous sign-in refused, a write rejected — left the big
           screen with no code and no 'tv' role for the rest of the night, silently
           showing whatever was already in its store while the phone pushed into a
           session nobody was watching. That is the bug; this is the retry. */
        if (cancelled) return;
        const n = pairAttempts.current++;
        const wait = PAIR_RETRY_MS[Math.min(n, PAIR_RETRY_MS.length - 1)];
        console.warn(`[tv] pairing failed (attempt ${n + 1}) — retrying in ${wait}ms`);
        retry = setTimeout(() => setPairSeq((v) => v + 1), wait);
      });
    return () => {
      cancelled = true;
      if (retry) clearTimeout(retry);
    };
    // `pairSeq` is what re-runs this after the document was swept or deleted — the
    // code is reused, so the same four digits stay on the wall — and after a failed
    // attempt, which is what makes the retry above land
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deviceIsTv, pairSeq]);

  // Subscribe to the shared session: mirror the clock always, and (as the TV)
  // apply the phone's data once it connects. Firebase is only imported here.
  useEffect(() => {
    if (!synced || !liveSessionCode) return;
    let unsub: Unsubscribe | null = null;
    let cancelled = false;
    import('../lib/liveSession').then(({ subscribeSession }) => {
      if (cancelled) return;
      unsub = subscribeSession(
        liveSessionCode,
        (doc) => {
          if (isTv && doc.data) {
            const data = doc.data;
            setPaired(true);
            /* A fresh cast request clears this screen's "put it away". The phone's
               `tvShowStartStack` stays true for as long as the card on the Table tab
               says "Hide from TV", so a TV that merely cleared the flag had it pushed
               back on the host's very next write — see `tvStartStackHidden`. Only the
               phone turning it OFF and ON again counts as asking twice. */
            const wantsCast = !!data.tvShowStartStack;
            if (wantsCast && castWanted.current === false) {
              dispatch({ type: 'UPDATE_SETTINGS', patch: { tvStartStackHidden: false } });
            }
            castWanted.current = wantsCast;
            /* The whole table in one go — roster, stats, payouts, the chip spread —
               and on a set-top box that is the most expensive render this screen
               ever does. It lands every time the phone pushes, which during a drag
               of the chip-mix slider is once a second, right on top of the chips
               that are mid-fall. As a transition React is free to interrupt it for
               the animation frames and to coalesce two pushes that arrive close
               together, so the stacks keep moving while the rest catches up. The
               clock below stays urgent — a second is a second. */
            startTransition(() => {
              dispatch({
                type: 'LIVE_APPLY_REMOTE',
                denominations: data.denominations,
                session: data.session,
                ledger: data.ledger,
                currency: data.currency,
                unitValue: data.unitValue,
                tvBackgroundFocus: data.tvBackgroundFocus ?? null,
                tvBackgroundTone: data.tvBackgroundTone ?? null,
                minutesPerLevel: data.minutesPerLevel,
                skin: data.skin,
                tvSkin: data.tvSkin,
                accents: data.accents,
                tvQuips: data.tvQuips,
                tvCustomQuips: data.tvCustomQuips,
                tvShowPlayers: data.tvShowPlayers,
                tvRosterSort: data.tvRosterSort,
                tvShowPayouts: data.tvShowPayouts,
                tvHands: data.tvHands ?? 'off',
                tvSeats: data.tvSeats ?? 'table',
                liveTable: data.liveTable ?? false,
                tvShowBustOrder: data.tvShowBustOrder,
                tvShowNames: data.tvShowNames ?? true,
                tvShowStats: data.tvShowStats ?? true,
                tvStatTiles: data.tvStatTiles,
                tvShowLegend: data.tvShowLegend ?? true,
                tvFx: data.tvFx,
                tvMusicPos: data.tvMusicPos ?? 'right',
                breakMinutes: data.breakMinutes,
                breakEvery: data.breakEvery,
                language: data.language,
                gameMode: data.gameMode,
                cashUseTimer: data.cashUseTimer,
                tvShowStartStack: data.tvShowStartStack,
                chipArt: data.chipArt,
                bountyMode: data.bountyMode,
                bountyAmount: data.bountyAmount,
                showTrend: data.showTrend ?? true,
                payoutSplit: data.payoutSplit ?? null,
                lateRegLevels: data.lateRegLevels ?? 0,
                customAccent: data.customAccent,
                tvPenalties: data.tvPenalties,
                tvHouseRules: data.tvHouseRules,
                tvLayout: data.tvLayout ?? null,
                tvLayoutAt: data.tvLayoutAt ?? 0,
                tvTextScale: data.tvTextScale ?? undefined,
                moments: data.moments,
                counting: data.counting ?? null,
                nowPlaying: data.nowPlaying ?? null,
              });
            });
          } else if (isTv) {
            setPaired(false);
          }
          /* Recorded against THIS device's clock, not the server stamp: a TV stick
             with a badly set clock would otherwise declare a healthy phone dead.
             The server value is only used to notice that it moved. */
          const seen = doc.hostSeenAt?.toMillis?.();
          if (typeof seen === 'number' && seen !== hostSeenServer.current) {
            hostSeenServer.current = seen;
            setHostSeenLocal(Date.now());
          }
          // guard: a doc can exist with data but no clock (stale/dead code)
          if (doc.clock) {
            /* The first clock says where the night stands. A TV opened (or reloaded)
               at level 5 is catching up, not watching the blinds go up — it used to
               play the whole level-up scene at the room. */
            if (!clockHeard.current) {
              clockHeard.current = true;
              if (doc.clock.levelIdx !== prevLevelRef.current) quietLevel.current = doc.clock.levelIdx;
            }
            setLevelIdx(doc.clock.levelIdx);
            setOnBreak(doc.clock.onBreak);
            setRunning(doc.clock.running);
            const left = clockSecondsLeft(doc.clock);
            setSeconds(left);
            // adopt the sender's deadline so both screens expire at the same instant
            deadline.current = doc.clock.running ? (doc.clock.periodEndsAt ?? Date.now() + left * 1000) : null;
          }
        },
        (connected) => setLiveLost(!connected),
        /* The document this screen is showing has been deleted — the TTL sweep found
           an abandoned session, or another device ended it. A TV that owns the code
           puts it straight back (same four digits, current clock) rather than
           advertising a code nobody can connect to; a host previewing its own TV
           just stops claiming the table is live. */
        () => {
          setPaired(false);
          if (isTv) setPairSeq((n) => n + 1);
          else setLiveLost(true);
        },
      );
    }).catch(() => {
      /* the live-sync chunk is fetched on demand (see vite.config) — if it can't
         be loaded the big screen keeps running on its own data instead of dying. */
      setLiveLost(true);
    });
    return () => {
      cancelled = true;
      unsub?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [synced, liveSessionCode, liveSessionRole]);

  /* The background photo rides in its own document (see liveData.backgroundOf), so
     it needs its own listener — the payoff is that the ledger no longer drags a few
     hundred kB of base64 along on every rename. */
  useEffect(() => {
    if (!synced || !liveSessionCode || !isTv) return;
    let unsub: (() => void) | null = null;
    let cancelled = false;
    import('../lib/liveSession').then(({ subscribeBackground }) => {
      if (cancelled) return;
      unsub = subscribeBackground(liveSessionCode, (image) => {
        dispatch({ type: 'UPDATE_SETTINGS', patch: { tvBackground: image } });
      });
    }).catch(() => {
      /* keep whatever background is already on screen */
    });
    return () => {
      cancelled = true;
      unsub?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [synced, liveSessionCode, isTv]);

  /* What this screen tells the phone about itself, so the phone's mirror is laid out
     on the same canvas: the viewport, the zoom, and — when this screen was arranged
     on itself — that arrangement, so the phone adopts it instead of keeping its own.
     No `undefined` anywhere: Firestore refuses a write that carries one. */
  const ownArr = isTv && state.settings.tvLayoutOwn;
  const screenReport = useRef<TvScreenReport>({ w: canvasW, h: canvasH, scale: tvScale });
  const reportNow: TvScreenReport = {
    w: canvasW,
    h: canvasH,
    scale: tvScale,
    arr: ownArr
      ? (Object.fromEntries(
          Object.entries({
            at: state.settings.tvLayoutAt ?? 0,
            tvLayout: state.settings.tvLayout ?? null,
            tvShowStats: state.settings.tvShowStats,
            tvStatTiles: state.settings.tvStatTiles,
            tvShowPlayers: state.settings.tvShowPlayers,
            tvShowLegend: state.settings.tvShowLegend,
            tvMusicPos: state.settings.tvMusicPos,
            tvShowPayouts: state.settings.tvShowPayouts,
            tvShowBustOrder: state.settings.tvShowBustOrder,
          }).filter(([, v]) => v !== undefined),
        ) as unknown as TvScreenReport['arr'])
      : null,
  };
  screenReport.current = reportNow;
  const reportSig = JSON.stringify(reportNow);
  /* Said at once when it changes (the window resized, the zoom was stepped, the
     panels were dragged with the remote) rather than on the next 25s beat — a
     moment's pause so a resize or a drag is one write, not thirty. */
  useEffect(() => {
    if (!firebaseConfigured || !isTv || !liveSessionCode) return;
    const id = window.setTimeout(() => {
      void import('../lib/liveSession')
        .then(({ tvHeartbeat }) => tvHeartbeat(liveSessionCode, screenReport.current))
        .catch(() => {
          /* the regular beat carries it next time */
        });
    }, 400);
    return () => window.clearTimeout(id);
  }, [reportSig, isTv, liveSessionCode]);

  // This device is the TV: beat a heartbeat into the session doc so the host phone
  // can show a live "● TV connected / ⚠ TV offline" status and know a silent drop.
  useEffect(() => {
    if (!firebaseConfigured || !isTv || !liveSessionCode) return;
    let stopped = false;
    const beat = () =>
      import('../lib/liveSession')
        .then(({ tvHeartbeat }) => {
          if (!stopped) return tvHeartbeat(liveSessionCode, screenReport.current);
        })
        .catch(() => {
          /* transient — the next beat retries */
        });
    beat();
    // 25s: the pill only has to tell a live TV from a dead one, and this is a write
    // to a public document every time — twice a minute is plenty.
    const id = window.setInterval(beat, 25000);
    return () => {
      stopped = true;
      window.clearInterval(id);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isTv, liveSessionCode]);

  /* Keep the snapshot the pairing effect re-advertises from in step with what is
     actually on screen. Written on render rather than in an effect so a re-advertise
     triggered from a listener callback never sees a stale level. */
  clockRef.current = {
    levelIdx,
    onBreak,
    running,
    periodEndsAt: deadline.current,
    remaining: seconds,
    minutesPerLevel,
  };

  /** Start (or re-arm) the current period: the painted seconds and the deadline
   *  they are derived from always move together. */
  const setPeriod = (secs: number, run: boolean, fresh = true) => {
    setSeconds(secs);
    deadline.current = run ? Date.now() + secs * 1000 : null;
    // ±1′ is not a new period: bumping the key there made the ring drain to empty
    // and sweep back on every tap
    if (fresh) setPeriodSeq((n) => n + 1);
  };

  const pushClockIfConnected = (li: number, ob: boolean, run: boolean, secs: number) => {
    if (!synced || !liveSessionCode) return;
    const next: ClockState = {
      levelIdx: li,
      onBreak: ob,
      running: run,
      periodEndsAt: run ? Date.now() + secs * 1000 : null,
      remaining: secs,
      minutesPerLevel,
    };
    queueClock(liveSessionCode, next); // retried on failure; a command too old to be true is dropped
  };

  // Standalone → become the designated TV: App will re-mount this fullscreen and
  // the pairing effect above claims a code.
  const useAsTv = () => dispatch({ type: 'UPDATE_SETTINGS', patch: { deviceIsTv: true } });

  // Deep-link QR: opening this URL on a phone loads the app and auto-connects as
  // host to this code (App reads `?tv=`), so the phone can pair by scanning too.
  const pairUrl = liveSessionCode ? `${window.location.origin}${window.location.pathname}?tv=${liveSessionCode}` : '';
  /* 10px a module, not 6. The big QR overlay is drawn at up to 46vmin, which on a
     4K panel is well over a thousand pixels — a 6px-module bitmap blown up that far
     is soft enough that a phone camera hunts for it. Rendering it larger and letting
     the browser scale DOWN is free (and the small pairing-card copy is crisper for
     it too); the whole image is still a few kB. */
  const pairQr = useQrDataUrl(pairUrl, { cell: 10, margin: 16 });
  /* The same code, on demand. The pairing banner is only up while the screen is
     waiting for its phone, so once someone is driving it there was no way to get a
     second phone (or a re-installed one) connected without leaving TV mode. */
  const [showQr, setShowQr] = useState(false);

  /* ---------------------------------------------------------------- arranging --
     Dragging the panels around the grid. Offered on EVERY big screen, always: it
     used to disappear the moment a phone connected, because the host's next push
     overwrote whatever the TV had just been arranged into — so the button was there
     on a standalone screen and gone on a paired one, with nothing on screen to say
     why. A paired screen that arranges itself now claims its layout instead
     (`tvLayoutOwn`, see store.tsx): its own arrangement stands and the phone's is
     ignored, until "Reset arrangement" hands it back. */
  const [moreOpen, setMoreOpen] = useState(false);
  /* The wall clock must move on a screen whose own clock is stopped (cash game). */
  const [wallTick, setWallTick] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => setWallTick((n) => n + 1), 20000);
    return () => window.clearInterval(id);
  }, []);
  const gridRef = useRef<HTMLDivElement | null>(null);
  const grab = useRef<Grab | null>(null);
  const [draft, setDraft] = useState<{ id: TvPanelId; slot: TvSlot } | null>(null);
  /** A screen the phone is driving keeps its own arrangement rather than pushing one. */
  const arrangesForItself = isTv && paired;

  const commitLayout = (id: TvPanelId, slot: TvSlot) => {
    const nextLayout = { ...layout, [id]: slot };
    // Back at the stock arrangement = nothing to remember, so nothing is stored (or
    // pushed to the TV) — see the migration in store.tsx.
    const tvLayout = isDefaultTvLayout(nextLayout) ? null : nextLayout;
    dispatch({
      type: 'UPDATE_SETTINGS',
      patch: { tvLayout, tvLayoutOwn: arrangesForItself && tvLayout !== null },
    });
  };

  /** Back to the stock three columns — and, on a paired screen, back to following
   *  the phone (which then also decides again which panels are up). */
  const resetLayout = () =>
    dispatch({ type: 'UPDATE_SETTINGS', patch: { tvLayout: null, tvLayoutOwn: false, tvMusicPos: 'right' } });

  /* ---- which panels are on the wall, decided on the wall ----
     ✕ on a panel while arranging takes it off; the tray brings it back. The same
     switches as the phone's "Was der TV zeigt" card, so both stay in step; on a
     screen the phone drives, choosing here claims the arrangement like moving a
     panel does (`tvLayoutOwn`), or the next push would put it straight back. */
  const tiles = tvStatTiles ?? { pot: true, players: true, avg: true, bounty: true };
  const claim = arrangesForItself ? { tvLayoutOwn: true } : {};
  const setTile = (k: keyof typeof tiles, on: boolean) =>
    dispatch({ type: 'UPDATE_SETTINGS', patch: { tvStatTiles: { ...tiles, [k]: on }, ...claim } });
  /* the music pill's corner — part of the arrangement, chosen on the wall with ‹ › */
  const MUSIC_POS = ['left', 'center', 'right'] as const;
  const musicPos = state.settings.tvMusicPos ?? 'right';
  const moveMusic = (step: -1 | 1) => {
    const i = Math.max(0, Math.min(2, MUSIC_POS.indexOf(musicPos) + step));
    dispatch({ type: 'UPDATE_SETTINGS', patch: { tvMusicPos: MUSIC_POS[i], ...claim } });
  };
  const hidePanel = (id: TvPanelId) => {
    const patch: Partial<typeof state.settings> =
      id === 'stats' ? { tvShowStats: false }
      : id === 'roster' ? { tvShowPlayers: false }
      : id === 'bust' ? { tvShowBustOrder: false }
      : id === 'payouts' ? { tvShowPayouts: false }
      : id === 'legend' ? { tvShowLegend: false }
      : {};
    if (id === 'hands') return setHandsMode('off');
    dispatch({ type: 'UPDATE_SETTINGS', patch: { ...patch, ...claim } });
  };

  const onGrab = (id: TvPanelId, mode: GrabMode, e: React.PointerEvent) => {
    const grid = gridRef.current;
    if (!grid) return;
    e.preventDefault();
    const rect = grid.getBoundingClientRect();
    /* The measured rectangle is in the same (already scaled) pixels the pointer
       reports, so `--tv-scale` needs no separate correction here — one cell is
       simply the grid's width over its columns. */
    const from = layout[id];
    grab.current = {
      id,
      mode,
      from,
      x: e.clientX,
      y: e.clientY,
      unitW: rect.width / TV_COLS || 1,
      unitH: rect.height / TV_ROWS || 1,
      slot: from,
    };
    setDraft({ id, slot: from });
  };

  useEffect(() => {
    if (!draft) return;
    const move = (e: PointerEvent) => {
      const g = grab.current;
      if (!g) return;
      const dx = Math.round((e.clientX - g.x) / g.unitW);
      const dy = Math.round((e.clientY - g.y) / g.unitH);
      const slot =
        g.mode === 'move'
          ? clampSlot({ ...g.from, col: g.from.col + dx, row: g.from.row + dy }, g.from)
          : {
              ...g.from,
              // Resizing pins the top-left corner, so the span is what gives way at
              // the edge — clamping the corner instead would slide the panel out
              // from under the finger.
              w: Math.min(TV_COLS - g.from.col + 1, Math.max(TV_MIN_W, g.from.w + dx)),
              h: Math.min(TV_ROWS - g.from.row + 1, Math.max(TV_MIN_H, g.from.h + dy)),
            };
      if (
        slot.col === g.slot.col &&
        slot.row === g.slot.row &&
        slot.w === g.slot.w &&
        slot.h === g.slot.h
      ) {
        return; // still in the same cell — nothing to repaint
      }
      g.slot = slot;
      setDraft({ id: g.id, slot });
    };
    const up = () => {
      const g = grab.current;
      grab.current = null;
      setDraft(null);
      if (g) commitLayout(g.id, g.slot);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
    // Re-bound per grab: the listeners read the live grab through the ref, so only
    // starting and stopping a drag matters here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft?.id]);


  /** The arrangement to draw: the stored one, with the panel under the finger where
   *  the finger currently is. */
  const shownLayout = draft ? { ...layout, [draft.id]: draft.slot } : layout;
  /* Two layouts, and the automatic one is still the default.
     Until somebody actually arranges the screen it flows exactly as it always has —
     three columns that hand their leftover height to the players roster, which is
     tuned around what each panel needs and what a short window does to it. The grid
     takes over the moment there is an arrangement to honour (or while one is being
     made), because THEN the placement is the user's answer, not a guess. */
  /* The phone shows the table one can touch (Settings.liveTable): then so does the wall, and it
     is the same picture, whatever is being played and however the panels of the usual view
     have been arranged. Only what was taken off the wall stays off it. */
  const [noLiveTable, setNoLiveTable] = useState(false);
  const dropLiveTable = useCallback(() => setNoLiveTable(true), []);
  const liveWall = !!liveTable && !arranging && tvShowPlayers && wallHolds(state.ledger.length) && fxOn('table3d') && !noLiveTable && chip3dSupported();
  const placed = arranging || (state.settings.tvLayout !== null && !liveWall);

  /* Arranging on the phone (the Fold's inner screen is nearly square) for a 16:9
     TV: while arranging, the grid is framed at the TV's shape, so what is dragged
     into place here is what the TV shows — the arrangement travels to it live. */
  const framed = arranging && !(isTv || deviceIsTv) && !mirror; // the mirror is already the TV's exact shape
  useLayoutEffect(() => {
    const g = gridRef.current;
    if (!g) return;
    const reset = () => { g.style.width = ''; g.style.height = ''; g.style.alignSelf = ''; g.style.flex = ''; };
    if (!framed) { reset(); return; }
    const fit = () => {
      reset();
      // layout px, not the screen px of getBoundingClientRect: the whole TV is
      // scaled by --tv-scale, and the size set below is in layout px
      const r = { width: g.offsetWidth, height: g.offsetHeight };
      if (!r.width || !r.height) return;
      const ratio = 16 / 9;
      const w = r.width / r.height > ratio ? r.height * ratio : r.width;
      const h = w / ratio;
      g.style.flex = '0 0 auto';
      g.style.alignSelf = 'center';
      g.style.width = `${Math.floor(w)}px`;
      g.style.height = `${Math.floor(h)}px`;
    };
    fit();
    window.addEventListener('resize', fit);
    return () => { window.removeEventListener('resize', fit); reset(); };
  }, [framed]);
  /** What every cell needs to know about the arranging session, in one spread. */
  const cellProps = { arranging, dragId: draft?.id ?? null, onGrab, placed };

  const level = blindLevels[Math.min(levelIdx, blindLevels.length - 1)];
  const next = blindLevels[levelIdx + 1];
  const currentBB = level?.bigBlind ?? 1;

  /* Nothing from the phone for a minute and a half. Only claimed once the phone has
     been heard from at least once, so an older build that never sends a heartbeat is
     never accused of being offline. `staleTick` is what re-evaluates this. */
  void staleTick;
  const hostStale = isTv && paired && hostSeenLocal !== null && Date.now() - hostSeenLocal > HOST_STALE_MS;

  // Keep the big screen awake for the whole session (see lib/useWakeLock.ts —
  // the browser hands the lock back only if you ask again after every hide).
  useWakeLock(true);
  /* …and the panel's own idle timer, which a wake lock cannot reach (see useTvAwake). */
  useTvAwake(true);

  /* The page behind the big screen.
     `.tv` is fixed at 100% of the viewport, but on a TV browser "the viewport" and
     "what you can see" are not always the same thing — a collapsing toolbar, a
     rounding error on a 4K panel scaled to 1080p — and whatever showed through was
     the PHONE app's background, which in the light skins is near-white. That is the
     pale strip across the top of the screen. Painting the page itself in the big
     screen's own ground makes any such sliver invisible instead of a bar. */
  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute('data-tv-full', '');
    return () => root.removeAttribute('data-tv-full');
  }, []);

  /* On the phone, the strip at the top and the pill at the bottom are Android's, not
     the browser's, and no amount of web fullscreen reaches them — see lib/immersive.
     A phone standing in for the television gets the whole panel; the bars come back
     the moment the big screen closes. */
  useEffect(() => {
    if (!immersiveAvailable()) return;
    setImmersive(true);
    return () => setImmersive(false);
  }, []);

  /* …and the honest fix for the other half of it: if that strip IS the browser's own
     chrome, only fullscreen removes it.

     The big screen is MEANT to be fullscreen — there is no reading a URL bar from
     four metres away — but browsers only grant it from inside a real user gesture,
     so this asks immediately (which works where the screen was opened by a tap, and
     on kiosk/TV browsers that allow it) and otherwise arms a one-shot listener: the
     very next touch or click anywhere on the screen takes it fullscreen. Leaving it
     by accident — Esc, or the TV's back key — re-arms it, so the next touch puts it
     back.

     `wantsFull` is what keeps that from becoming a trap. Somebody who asks for the
     window back with the button below means it, and re-grabbing the screen on their
     very next click would be the app arguing with them; the flag disarms the
     listener until they ask for fullscreen again. */
  const [isFull, setIsFull] = useState(false);
  const wantsFull = useRef(true);

  useEffect(() => {
    if (!fullscreenSupported()) return;
    let armed = true;
    const enter = () => {
      if (fullscreenElement() || !wantsFull.current) return;
      enterFullscreen();
    };
    const onGesture = (e: Event) => {
      // …except the way out: asking for fullscreen as the screen closes is both
      // pointless and, on some browsers, a rejected promise mid-unmount. The same
      // goes for the button that deliberately leaves it.
      if (e.target instanceof Element && e.target.closest('.tv-exit, .tv-full')) return;
      enter();
    };
    const arm = () => {
      if (armed) return;
      armed = true;
      document.addEventListener('pointerdown', onGesture, true);
      document.addEventListener('keydown', onGesture, true);
    };
    const onChange = () => {
      const on = !!fullscreenElement();
      setIsFull(on);
      if (on) {
        armed = false;
        document.removeEventListener('pointerdown', onGesture, true);
        document.removeEventListener('keydown', onGesture, true);
      } else {
        arm();
      }
    };
    document.addEventListener('pointerdown', onGesture, true);
    document.addEventListener('keydown', onGesture, true);
    FULLSCREEN_EVENTS.forEach((ev) => document.addEventListener(ev, onChange));
    enter(); // free where the browser allows it; harmless where it doesn't
    return () => {
      document.removeEventListener('pointerdown', onGesture, true);
      document.removeEventListener('keydown', onGesture, true);
      FULLSCREEN_EVENTS.forEach((ev) => document.removeEventListener(ev, onChange));
      if (fullscreenElement()) exitFullscreen();
    };
  }, []);

  /* The button for it. A TV browser that refuses fullscreen from a timer usually
     grants it from a real tap, which is the other half of why this exists: on a set
     that never went fullscreen by itself, this is the way in. Not offered at all
     where the browser has no fullscreen API — an iOS home-screen app is already
     chromeless, and a button that cannot work is worse than no button. */
  const canFullscreen = fullscreenSupported() && !immersiveAvailable();

  /* iOS/iPadOS Safari grants no element fullscreen at all, so an iPad standing in
     for the TV keeps its address bar — unless the page was installed to the home
     screen, where iOS runs it chromeless. That is a one-time instruction, not a
     button, so it is said once and only where it applies. */
  const iosNeedsHomeScreen = !canFullscreen && isIosBrowserChrome();

  const toggleFullscreen = () => {
    if (fullscreenElement()) {
      wantsFull.current = false;
      exitFullscreen();
      return;
    }
    wantsFull.current = true;
    enterFullscreen();
  };

  /* Reload the big screen from the sofa. A TV browser is a machine nobody has a
     keyboard for: when the session has gone strange — a stale render, a link the
     stick dropped, a build the screen is a week behind on — the fix has always been
     to walk over and find the browser's own refresh. The pairing code is persisted,
     so the screen comes back up on the same session.

     A plain reload could not actually deliver the last of those. The app is a PWA and
     the service worker answers from its own precache, so a refresh re-serves the very
     build the viewer is trying to get rid of — the screen stays a week behind however
     often the button is pressed, and there is no address bar on a TV to work around
     it with. So the button now empties the caches and drops the worker first, and only
     then reloads: the next request goes to the network and the screen comes back on
     whatever is actually deployed. It is best-effort by design — an old browser
     without `caches`, or a refused unregister, still gets the ordinary reload it had
     before rather than a button that does nothing. */
  const reloadTv = () => {
    const wipe = async () => {
      try {
        const regs = (await navigator.serviceWorker?.getRegistrations?.()) ?? [];
        await Promise.all(regs.map((r) => r.unregister()));
      } catch {
        /* no worker, or the browser will not let it go — fall through to the reload */
      }
      try {
        const keys = (await window.caches?.keys?.()) ?? [];
        await Promise.all(keys.map((k) => window.caches.delete(k)));
      } catch {
        /* same */
      }
      /* Behind the worker sits the ordinary HTTP cache, and it holds the page itself.
         Dropping the worker alone still came back on the old build once, because the
         reload was answered out of that cache — so re-fetch the document past it,
         which replaces the cached copy, and only then reload. */
      try {
        await fetch(window.location.href, { cache: 'reload', credentials: 'same-origin' });
      } catch {
        /* offline: the reload below still has the precache to fall back on */
      }
    };
    void wipe().finally(() => window.location.reload());
  };


  // main clock — read off the deadline every tick, so a slow or skipped timer can
  // cost at most one repaint instead of accumulating into real drift. Also
  // re-read when the tab comes back, which is when the gap is largest.
  useEffect(() => {
    if (!running) {
      if (tick.current) window.clearInterval(tick.current);
      return;
    }
    const expire = () => {
      // host preview never auto-advances — the TV owns that and pushes it here
      if (!ownsClockAdvance) {
        setSeconds(0);
        return;
      }
      if (onBreak) {
        setOnBreak(false);
        setPeriod(minutesPerLevel * 60, true);
        pushClockIfConnected(levelIdx, false, true, minutesPerLevel * 60);
        return;
      }
      try {
        navigator.vibrate?.([300, 120, 300]);
      } catch {
        /* ignore */
      }
      let nextIdx = levelIdx;
      let stillRunning = true;
      if (levelIdx + 1 < blindLevels.length) {
        nextIdx = levelIdx + 1;
        setLevelIdx(nextIdx);
      } else {
        stillRunning = false;
        setRunning(false);
      }
      // auto-break: take a break after every N levels of play
      if (stillRunning && breakEvery > 0 && (levelIdx + 1) % breakEvery === 0) {
        setOnBreak(true);
        setPeriod(breakMins * 60, true);
        pushClockIfConnected(nextIdx, true, true, breakMins * 60);
        return;
      }
      setPeriod(minutesPerLevel * 60, stillRunning);
      pushClockIfConnected(nextIdx, false, stillRunning, minutesPerLevel * 60);
    };
    const step = () => {
      const end = deadline.current;
      if (end == null) {
        // running without a deadline shouldn't happen; degrade to a plain tick
        setSeconds((s) => Math.max(0, s - 1));
        return;
      }
      const left = Math.max(0, Math.round((end - Date.now()) / 1000));
      if (left > 0) {
        setSeconds(left);
        return;
      }
      expire();
    };
    tick.current = window.setInterval(step, 1000);
    const catchUp = () => {
      if (!document.hidden) step();
    };
    document.addEventListener('visibilitychange', catchUp);
    window.addEventListener('focus', catchUp);
    return () => {
      if (tick.current) window.clearInterval(tick.current);
      document.removeEventListener('visibilitychange', catchUp);
      window.removeEventListener('focus', catchUp);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running, onBreak, blindLevels.length, minutesPerLevel, levelIdx, synced, liveSessionCode, liveSessionRole, ownsClockAdvance, breakEvery, breakMins]);

  // The freshness check needs its own heartbeat: the clock's tick stops when the
  // game is paused, which is exactly when a dead phone is easiest to miss.
  useEffect(() => {
    if (!isTv || !paired) return;
    const id = window.setInterval(() => setStaleTick((n) => n + 1), 20000);
    return () => window.clearInterval(id);
  }, [isTv, paired]);

  /* Standalone big screen (no live session): share the phone's own clock rather
     than start a second one. Opening "Big screen" from the Table tab used to fork a
     fresh countdown, so the bar at the top of the tab and the screen on the wall
     disagreed about the level. Now the state is adopted on the way in and handed
     back on every discrete change. */
  const wroteLocal = useRef(false);
  useEffect(() => {
    if (synced) return;
    const c = getLocalClock();
    // picking the clock up where it stands is not a level going up
    if (c.levelIdx !== prevLevelRef.current) quietLevel.current = c.levelIdx;
    setLevelIdx(c.levelIdx);
    setOnBreak(c.onBreak);
    setRunning(c.running);
    const left = clockSecondsLeft(c);
    setSeconds(left);
    deadline.current = c.running ? (c.periodEndsAt ?? Date.now() + left * 1000) : null;
    wroteLocal.current = false;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [synced]);

  useEffect(() => {
    if (synced) return;
    // skip the pass that runs alongside the adoption above, or it would write the
    // pre-adoption state straight back over the clock it just read
    if (!wroteLocal.current) {
      wroteLocal.current = true;
      return;
    }
    setLocalClock({
      levelIdx,
      onBreak,
      running,
      periodEndsAt: running ? (deadline.current ?? Date.now() + seconds * 1000) : null,
      remaining: seconds,
      minutesPerLevel,
    });
    // `seconds` is deliberately not a dependency: the deadline is the truth, so one
    // write per discrete change is enough and a per-second write is pure noise.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [synced, levelIdx, onBreak, running, minutesPerLevel]);

  // flash a "phone connected" cue on the big screen the moment a phone pairs
  useEffect(() => {
    if (paired && !prevPaired.current) {
      setConnectToast(true);
      const id = window.setTimeout(() => setConnectToast(false), 4000);
      prevPaired.current = true;
      return () => window.clearTimeout(id);
    }
    if (!paired) prevPaired.current = false;
  }, [paired]);

  /* The table votes from their own phones (see GuestView); the big screen is where
     the result belongs. Only shown once somebody has actually voted. */
  const [votes, setVotes] = useState<MomentVotes>({});
  useEffect(() => {
    if (!liveSessionCode || !firebaseConfigured) return;
    let alive = true;
    let stop: (() => void) | null = null;
    void import('../lib/liveSession').then(({ subscribeVotes }) => {
      if (!alive) return;
      stop = subscribeVotes(liveSessionCode, setVotes);
    });
    return () => {
      alive = false;
      stop?.();
    };
  }, [liveSessionCode]);

  const topMoment = useMemo(() => {
    const entries = Object.entries(votes).filter(([, v]) => v.length > 0);
    if (!entries.length) return null;
    const [id, voters] = entries.sort((a, b) => b[1].length - a[1].length)[0];
    const moment = (state.moments ?? []).find((m) => m.id === id);
    return moment ? { text: moment.text, count: voters.length } : null;
  }, [votes, state.moments]);

  // the rotation = logged hand-of-the-night moments (📸) first, then the user's own
  // sayings, then the built-ins
  const quips = useMemo(() => {
    const moments = (state.moments ?? []).map((m) => `📸 ${m.text}`);
    const custom = (tvCustomQuips ?? []).map((q) => q.trim()).filter(Boolean);
    return [...moments, ...custom, ...quipsFor(language)];
  }, [tvCustomQuips, state.moments, language]);

  // rotate quips
  useEffect(() => {
    if (!tvQuips) return;
    const id = window.setInterval(() => setQuipIdx((i) => (i + 1) % quips.length), 11000);
    return () => window.clearInterval(id);
  }, [tvQuips, quips.length]);

  const goLevel = (i: number) => {
    const c = Math.max(0, Math.min(blindLevels.length - 1, i));
    setLevelIdx(c);
    setPeriod(minutesPerLevel * 60, running);
    setOnBreak(false);
    pushClockIfConnected(c, false, running, minutesPerLevel * 60);
  };
  const takeBreak = () => {
    setOnBreak(true);
    setPeriod(breakMins * 60, true);
    setRunning(true);
    pushClockIfConnected(levelIdx, true, true, breakMins * 60);
  };
  const cancelBreak = () => {
    setOnBreak(false);
    setPeriod(minutesPerLevel * 60, running);
    pushClockIfConnected(levelIdx, false, running, minutesPerLevel * 60);
  };
  const togglePlay = () => {
    setRunning((r) => {
      const nr = !r;
      // pausing freezes the remaining seconds; resuming turns them into a deadline
      deadline.current = nr ? Date.now() + seconds * 1000 : null;
      pushClockIfConnected(levelIdx, onBreak, nr, seconds);
      return nr;
    });
  };
  /* ±1 minute without resetting the level — the clock ran on while the table argued
     about a side pot, or the host wants the last level a little longer. */
  const adjustTime = (delta: number) => {
    const secs = Math.max(0, Math.min(99 * 60, seconds + delta));
    setPeriod(secs, running, false);
    pushClockIfConnected(levelIdx, onBreak, running, secs);
  };
  const resetLevel = () => {
    const secs = (onBreak ? breakMins : minutesPerLevel) * 60;
    setPeriod(secs, running);
    pushClockIfConnected(levelIdx, onBreak, running, secs);
  };

  const players = useMemo(
    () => (ledger.length ? ledger.map((p) => p.name || 'Player') : Array.from({ length: playerCount }, (_, i) => t('tv.seatN', { n: i + 1 }))),
    [ledger, playerCount, t],
  );
  const penalties = useMemo(() => {
    const custom = (tvPenalties ?? []).map((p) => p.trim()).filter(Boolean);
    return [...custom, ...penaltiesFor(language)];
  }, [tvPenalties, language]);
  const spinRound = () => {
    if (!players.length) return;
    let n = 0;
    const total = 18 + Math.floor(Math.random() * 8);
    const step = () => {
      setSpin({ name: players[n % players.length], done: false });
      n++;
      if (n < total) {
        setTimeout(step, 60 + n * 12);
      } else {
        const winner = players[Math.floor(Math.random() * players.length)];
        const penalty = penalties[Math.floor(Math.random() * penalties.length)];
        setSpin({ name: winner, done: true, penalty });
        try {
          navigator.vibrate?.(200);
        } catch {
          /* ignore */
        }
        setTimeout(() => setSpin(null), 6000);
      }
    };
    step();
  };

  // standings. Cash game: money on the table = buy-ins − cash-outs (a player who
  // cashes out takes their money and leaves). Tournament: the pool is the fixed total.
  const totalIn = ledger.length ? ledger.reduce((s, p) => s + (p.buyIn || 0), 0) : playerCount * buyIn;
  const totalOut = ledger.reduce((s, p) => s + (p.cashOut || 0), 0);
  const poolMoney = isCash ? Math.max(0, totalIn - totalOut) : totalIn;
  const playersLeft = ledger.length ? Math.max(1, ledger.filter((p) => !p.out && (p.cashOut || 0) === 0).length) : playerCount;
  const poolPoints = unitValue > 0 ? Math.round(poolMoney / unitValue) : 0;
  const avgStack = Math.round(poolPoints / playersLeft);
  const avgBB = currentBB > 0 ? Math.round(avgStack / currentBB) : 0;

  const legend = useMemo(
    () => denominations.filter((d) => d.enabled && d.value > 0).sort((a, b) => a.value - b.value),
    [denominations],
  );
  /* Every step up the blind ladder gets the level-up moment, whoever moved it. A step
     down (a correction) does not, nor does the level the screen opened on. */
  useEffect(() => () => setChipRenderBoost(1), []);
  useEffect(() => {
    if (levelIdx > prevLevelRef.current && levelIdx !== quietLevel.current) setLuSeq((n) => n + 1);
    if (levelIdx === quietLevel.current) quietLevel.current = null;
    prevLevelRef.current = levelIdx;
  }, [levelIdx]);
  /* The chip that spins across: the first one that can pay the new big blind. */
  const luChip = useMemo(() => {
    if (!legend.length) return null;
    const bb = level?.bigBlind ?? 0;
    const d = legend.find((c) => c.value >= bb) ?? legend[legend.length - 1];
    return { value: d.value, color: d.color, accent: d.accent };
  }, [legend, level]);
  /* The legend lists the whole chip set, which stops being the truth an hour in: at
     25/50 a 5 posts nothing and is only clutter on the felt. Same base chip the
     handout builder picks, so the legend and the stack can never disagree. */
  const legendBase = useMemo(
    () => liveBaseValue(denominations, state.session, levelIdx),
    [denominations, state.session, levelIdx],
  );
  // roster shown on the TV — names + amounts, live from the host's ledger. A player
  // who is still in shows what their counted chips are worth in money, plus how far
  // up or down that puts them; one who has left (busted, or cashed out in a cash
  // game) shows their final profit/loss. Without a chip count there's nothing to
  // value, so those rows fall back to the buy-in.
  const roster = useMemo(
    () =>
      ledger.length
        ? ledger.map((p) => {
            const left = hasLeft(p);
            const chips = p.chips || 0;
            // a stack of 0 is a stack (somebody has just lost it all), none at all is unknown
            const stackMoney = !left && (chips > 0 || p.chips === 0) ? chips * unitValue : null;
            const net = left
              ? (p.cashOut || 0) > 0
                ? (p.cashOut || 0) - (p.buyIn || 0)
                : null
              : stackMoney !== null
                ? // everything that came off the table plus what is still in front of
                  // them, minus everything that went on it — the same definition the
                  // settle-up tab uses, cash-outs included
                  stackMoney + (p.cashOut || 0) - (p.buyIn || 0)
                : null;
            /* Anybody who bought in more than once reads deep in the red against
               their TOTAL stake even while the current stake is winning, so the
               honest figure alone is only half the story. Shown only when it says
               something the net doesn't — for a single buy-in the two are equal. */
            const sinceRaw = left ? null : sinceLastBuyIn(p, unitValue);
            const since = net !== null && sinceRaw !== null && Math.abs(sinceRaw - net) > 0.005 ? sinceRaw : null;
            return {
              id: p.id,
              name: p.name || 'Player',
              amount: p.buyIn || 0,
              out: left,
              net,
              since,
              stackMoney,
              emoji: p.emoji || '',
              chips,
              // distance from break-even per count; the dotted line is zero
              trail: netTrail(p.chipHistory, p.chips, breakEven(p, unitValue)),
              knockouts: p.knockouts || 0,
            };
          })
        : Array.from({ length: playerCount }, (_, i) => ({ id: String(i), name: t('tv.seatN', { n: i + 1 }), amount: buyIn, out: false, net: null as number | null, since: null as number | null, stackMoney: null as number | null, emoji: '', chips: 0, trail: [] as number[], knockouts: 0 })),
    [ledger, playerCount, buyIn, unitValue, t],
  );

  // roster order: as entered, or biggest stack / biggest profit first. Players who
  // are out sink to the bottom of a sorted list — the leaderboard is about who's
  // still playing.
  const sortedRoster = useMemo(() => {
    if ((tvRosterSort ?? 'seat') === 'seat') return roster;
    const rank = tvRosterSort === 'chips' ? (p: (typeof roster)[number]) => p.chips : (p: (typeof roster)[number]) => p.net ?? 0;
    return [...roster].sort((a, b) => Number(a.out) - Number(b.out) || rank(b) - rank(a));
  }, [roster, tvRosterSort]);

  /* One scale for every trail on screen. Scaled to itself a trend line always
     fills the row, so a player who drifted 200 chips and one who doubled through
     drew the same picture — "up" or "down" and nothing else. Measured against the
     table's biggest swing, the height of the line is the size of the swing. */
  const trendSpan = useMemo(() => {
    let max = 0;
    for (const p of roster) {
      if (p.out) continue;
      for (const v of p.trail) max = Math.max(max, Math.abs(v));
    }
    return max || 1;
  }, [roster]);

  /* Layout of the roster panel: past eight players the list goes two-up, and the
     rows are sized from the height the panel actually got. A TV has no scrollbar
     anyone can reach, so a list that doesn't fit doesn't merely scroll out of
     sight — it silently drops players (an eight-handed table showed three names).
     Measuring beats guessing in vmin here: the space left for the roster depends
     on which other panels are switched on. Two columns start at seven players —
     one column of eight had to drop to the smallest readable size and still lost
     a row, while two columns of four sit at full size. */
  /* ONE column, always. Two columns fitted more players per screen and got the
     names wrong doing it: half the width each, so anything past about eight
     characters was cut off, and the eye has to read the list in boustrophedon.
     A single column down the left is what the user asked for, and the fitter below
     is what pays for it — twelve players simply arrive smaller. */
  const rosterCols = 1;
  const rosterRows = Math.ceil(sortedRoster.length / rosterCols) || 1;
  /* The stat tiles are the roster's one real competitor for this column, and they
     win by default: three stacked tiles measured 263 of the column's 511px, which
     left a FOUR-player roster 157px and its names at 23px — on a screen with room
     to spare. The tiles go side by side whenever the roster is on screen at all
     now, which is the same designed state a short canvas already used and hands the
     roster back about a third of the column. With the roster switched off there is
     nothing to protect, so the tiles keep their full size. */
  const statsTwoUp = tvCompact || tvShowPlayers;
  const rosterListRef = useRef<HTMLDivElement | null>(null);
  /** the roster's share of the per-role text sizing — see lib/tvLayout */
  const playersScale = textScale.players;
  const [rowFs, setRowFs] = useState(0); // px; 0 = not measured yet, CSS default applies
  const [rosterHidden, setRosterHidden] = useState(0); // players that still didn't fit
  /* Written on render so `fit()` below can tell a real change from a repeat without
     waiting for a re-render to hand it back. */
  const hiddenRef = useRef(0);
  hiddenRef.current = rosterHidden;
  const fontsSeen = useRef(false);
  /* what is written in the rows — a longer name or a bigger stack is a new fit */
  const rosterKey = sortedRoster.map((p) => `${p.name}|${p.stackMoney ?? p.amount}|${p.net ?? ''}|${p.since ?? ''}`).join('/');
  /* The fitter is a feedback loop: it measures the rows, resizes them, and an
     observer measures the result. It used to be stopped by a budget — which the
     font hook at the bottom topped up again on EVERY pass, so a table whose row
     height lands between two pixels hunted A -> B -> A for ever (measured: 370
     rewrites a second, Casino, six players). Every one of those is an urgent render,
     and the phone's pushes arrive as transitions: they never got a turn, and the
     wall stood still under a green "Live" pill.
     So the loop is made to converge instead of being trusted to: a size that did not
     fit is remembered, and nothing at or above it is tried again until something
     real changes (players, looks, the size of the panel). */
  const tooBig = useRef(Infinity);
  const [dropTrail, setDropTrail] = useState(false);
  useEffect(() => {
    tooBig.current = Infinity;
    // deliberately NOT keyed on rowFs: that is the loop's own output
  }, [rosterRows, rosterCols, rosterKey, viewportH, canvasW, tvScale, statsTwoUp, playersScale, effTvSkin]);
  useEffect(() => {
    const el = rosterListRef.current;
    if (!el) {
      setRosterHidden(0);
      return;
    }
    const fit = () => {
      const avail = el.clientHeight;
      const rows = Array.from(el.querySelectorAll<HTMLElement>('.tv-players-row'));
      if (!avail || !rows.length) return;
      const gap = parseFloat(getComputedStyle(el).rowGap) || 0;
      const nameEl = rows[0].querySelector('.tv-players-name') as HTMLElement | null;
      const currentFs = rowFs || (nameEl ? parseFloat(getComputedStyle(nameEl).fontSize) : 0);
      if (!currentFs) return;
      /* Height: ALL rows against ALL the room (offsetHeight and clientHeight are both
         layout px, so the TV's zoom cancels out). One row used to stand in for the
         list, and the last player hung over the edge whenever another row was taller. */
      const used = rows.reduce((h, r) => h + r.offsetHeight, 0);
      const room = avail - gap * (rows.length - 1);
      let next = (currentFs * room) / used;
      /* Width: a name is never cut. Everything in a row grows with the font except its
         gaps and the trend line's minimum, so one division says how big a row may be —
         once without the line and once with it, whether or not it is drawn just now
         (deciding by trying would blink it on and off). */
      const trailMin = Math.max(26, Math.min(110, 0.05 * Math.min(canvasW, canvasH)));
      let bare = Infinity;
      let withTrail = Infinity;
      for (const r of rows) {
        const name = r.querySelector('.tv-players-name') as HTMLElement | null;
        if (!name) continue;
        const cg = parseFloat(getComputedStyle(r).columnGap) || 0;
        const parts = (Array.from(r.children) as Element[]).filter((c) => !c.classList.contains('tv-spark')) as HTMLElement[];
        let scales = 0;
        for (const c of parts) {
          if (c.classList.contains('tv-players-who')) {
            const sub = c.querySelector('.tv-players-sub') as HTMLElement | null;
            scales += Math.max(name.scrollWidth, sub ? sub.scrollWidth : 0);
          } else scales += c.offsetWidth;
        }
        if (scales <= 0) continue;
        const free = r.clientWidth - cg * Math.max(0, parts.length - 1) - 4;
        bare = Math.min(bare, (currentFs * free) / scales);
        if (!r.classList.contains('out')) withTrail = Math.min(withTrail, (currentFs * (free - trailMin - cg)) / scales);
      }
      const fewBoost = 1 + Math.max(0, Math.min(0.7, (10 - rosterRows) * 0.117));
      const cap =
        Math.min(ROW_MAX_FS * fewBoost, ROW_MAX_VMIN * fewBoost * Math.min(canvasW, canvasH)) * playersScale;
      /* The trend line is decoration: when it would cost the names more than a tenth
         of their size it goes, and they keep it. */
      const wish = Math.min(next, bare, cap);
      const drop = withTrail < wish * (dropTrail ? 0.86 : 0.82);
      if (drop !== dropTrail) setDropTrail(drop);
      next = Math.min(next, drop || !trendOn ? bare : withTrail);
      const floor = ROW_MIN_FS * Math.min(1, playersScale);
      const cut = rows.some((r) => {
        const n = r.querySelector('.tv-players-name') as HTMLElement | null;
        return !!n && n.scrollWidth > n.clientWidth + 1;
      });
      if (used > room + 1 || cut) tooBig.current = Math.min(tooBig.current, currentFs);
      next = Math.max(floor, Math.min(cap, next, tooBig.current - 0.35));
      let changed = false;
      if (Math.abs(next - currentFs) > 0.3) {
        setRowFs(next);
        changed = true;
      }
      // Only a roster pinned at the smallest readable size can still lose rows.
      let shown = 0;
      rows.forEach((row) => {
        if (row.offsetTop >= el.offsetTop - 1 && row.offsetTop + row.offsetHeight <= el.offsetTop + avail + 2) shown++;
      });
      const missing = changed ? hiddenRef.current : Math.max(0, sortedRoster.length - shown);
      if (missing !== hiddenRef.current) {
        hiddenRef.current = missing;
        setRosterHidden(missing);
      }
    };
    fit();
    /* The panel keeps moving after this first pass: the display webfont swaps in
       and the stat tiles above grow, which takes height away from the roster. A
       ResizeObserver catches that on a live screen; the timer and the font hook are
       the belt for browsers that deliver observer callbacks lazily. */
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    /* The webfont landing is OUTSIDE news — every width changed under the fitter — so
       it may start over. Once: this effect runs again after each of its own changes. */
    const settle = window.setTimeout(fit, 400);
    if (!fontsSeen.current) {
      document.fonts?.ready
        ?.then(() => {
          fontsSeen.current = true;
          tooBig.current = Infinity;
          fit();
        })
        .catch(() => {});
    }
    return () => {
      window.clearTimeout(settle);
      ro.disconnect();
    };
    // rowFs is a dependency on purpose: re-measuring after the size changed is how
    // this converges. The list's height comes from `flex: 1 1 0`, so it cannot be
    // pushed around by the font size it is being measured for.
  }, [rosterRows, rosterCols, rowFs, rosterKey, dropTrail, trendOn, sortedRoster.length, viewportH, canvasW, canvasH, tvScale, statsTwoUp, playersScale, effTvSkin]);

  // header hint for the right-hand column — it only says "buy-in" while nobody has
  // a counted stack to value.
  const rosterAmountLabel = roster.some((p) => p.stackMoney !== null) ? t('tv.stack') : t('tv.buyIn');

  // the chip leader: the still-in player with the most (host-entered) chips. Marked
  // by the weight + colour of their NAME — a crown beside it sat next to the player's
  // own emoji and read as one more emoji, and it shifted every leader's name across.
  const chipLeaderId = useMemo(() => {
    // A tie is no leader: four equal starting stacks used to crown seat 1.
    let best: string | null = null;
    let bestChips = 0;
    let tied = false;
    for (const p of roster) {
      if (p.out) continue;
      if (p.chips > bestChips) {
        bestChips = p.chips;
        best = p.id;
        tied = false;
      } else if (p.chips === bestChips && bestChips > 0) tied = true;
    }
    return tied ? null : best;
  }, [roster]);

  // The starting stack, mirrored from the host: the exact same helper the phone
  // uses, fed by the synced `session` — including the excluded chips and any
  // hand-tuned counts, which used to be phone-local and never reached the TV.
  const startStack = useMemo(
    () => startingStackOf(denominations, state.session, unitValue),
    [denominations, state.session, unitValue],
  );

  /* …and the stack the phone is actually casting, which is not always that one. The
     card on the Table tab doubles as a handout for any amount (see
     `components/StartingStack`), so the big screen follows whatever it is showing:
     the amount travels in the session, and the chips are built for the level THIS
     screen is on — which is the same level the phone is on, because the clock is
     shared. That is what stops the 5s turning up in a €40 rebuy at 25/50. */
  const castAmount = handoutAmountOf(state.session);
  const castStack = useMemo(
    () => handoutStack(denominations, state.session, unitValue, castAmount, levelIdx),
    [denominations, state.session, unitValue, castAmount, levelIdx],
  );

  // color-up alarm: at the current level, which chips should be raced off?
  const colorUpNow = useMemo(() => {
    if (isCash || !showTimer) return null;
    try {
      const events = colorUpEvents(startStack.counts, denominations, blindLevels, 0, Math.max(1, playerCount));
      const ev = events.find((e) => e.levelIndex === levelIdx);
      if (!ev || !ev.retirements.length) return null;
      return { from: ev.retirements.map((r) => r.fromValue), to: ev.retirements[0].toValue };
    } catch {
      return null;
    }
  }, [isCash, showTimer, levelIdx, denominations, blindLevels, playerCount, startStack]);

  /* The chips that can actually be on the table: what the starting stack is made of,
     what a rebuy is handed out in at these blinds, and what the small ones are being
     coloured up into. The board used to list the whole box — a 5000 worth 50 € on a
     night with 50 € in play — and eight rows had to share the height five could have. */
  const chipsInPlay = useMemo(() => {
    const ids = new Set<number>();
    startStack.denomsUsed.forEach((d) => ids.add(d.value));
    castStack.denomsUsed.forEach((d) => ids.add(d.value));
    try {
      for (const amount of [state.session.buyIn, state.session.lateRebuyAmount]) {
        if (amount > 0) handoutStack(denominations, state.session, unitValue, amount, levelIdx).denomsUsed.forEach((d) => ids.add(d.value));
      }
    } catch { /* an unbuildable amount adds nothing */ }
    if (colorUpNow) ids.add(colorUpNow.to);
    const rows = legend.filter((d) => ids.has(d.value) && !(legendBase > 0 && d.value < legendBase));
    return rows.length ? rows : legend;
  }, [startStack, castStack, colorUpNow, legend, legendBase, denominations, state.session, unitValue, levelIdx]);
  /* …and each as big as the panel allows: fewer chips, bigger chips. When the hand
     ranking or the payouts stand in the same column the chips get their share of it
     (with both of them there it is a quarter: at 0.42 the chips lay on one another). */
  const payoutsToo = !isCash && tvShowPayouts;
  const legendShare = handsMode === 'both' && (showTimer || liveWall) ? (payoutsToo ? 0.26 : 0.42) : payoutsToo ? 0.62 : 1;
  /* seven rows in 42 % of a column were 14 px type on a 65" wall — two columns of four
     are twice as big and still read top to bottom (beside the 3D table the panel is too
     narrow for two) */
  const legendCols: 1 | 2 = handsMode === 'both' && showTimer && !liveWall && chipsInPlay.length > 4 ? 2 : 1;
  const legendRowPx = Math.min(
    0.135 * Math.min(canvasW, canvasH) / tvScale,
    (0.76 * legendShare * viewportH) / tvScale / Math.max(1, Math.ceil(chipsInPlay.length / legendCols)),
  );
  const inPlayChipSize = Math.round(Math.max(26, Math.min(170, legendRowPx * 0.74 * (state.settings.tvTextScale?.legend ?? 1))));

  // prize-pool payout split (auto structure by entrant count)
  // Shared with the phone's payout card (lib/payouts.ts) so the two can never
  // disagree about who gets what — the split is editable now.
  const payouts = useMemo(
    () =>
      payoutsFor(poolMoney, ledger.length || playerCount, state.settings.payoutSplit).map((p) => ({
        place: language === 'en' ? (['1st', '2nd', '3rd'][p.place - 1] ?? `${p.place}th`) : `${p.place}. Platz`,
        amount: p.amount,
      })),
    [ledger.length, playerCount, poolMoney, state.settings.payoutSplit, language],
  );

  // knocked-out / finish order — later busts finish higher
  const bustOrder = useMemo(() => {
    const entrants = ledger.length;
    const outs = ledger
      .map((p, i) => ({ p, i }))
      .filter((x) => x.p.out)
      .sort((a, b) => (a.p.outAt ?? a.i) - (b.p.outAt ?? b.i)); // first bust first
    // place = entrants - bustIndex; show newest bust (best place) first
    return outs
      .map((x, idx) => ({ id: x.p.id, name: x.p.name || 'Player', place: entrants - idx }))
      .reverse();
  }, [ledger]);

  // "next break in N levels" cue
  const levelsToBreak = breakEvery > 0 ? (breakEvery - ((levelIdx + 1) % breakEvery)) % breakEvery : -1;
  /* Wall clock, how long the night has run, and when the structure runs out — the
     three things a big-screen clock in a card room always shows and the table kept
     asking the host. `seconds` ticks every second, so this re-renders with it. */
  const nowMs = Date.now() + wallTick * 0;
  const hhmm = (ms: number) => new Date(ms).toLocaleTimeString(language === 'en' ? 'en-GB' : 'de-DE', { hour: '2-digit', minute: '2-digit' });
  const firstAt = (state.timeline ?? []).reduce((m, ev) => (ev.at && ev.at < m ? ev.at : m), Infinity);
  const elapsedMin = Number.isFinite(firstAt) ? Math.max(0, Math.round((nowMs - firstAt) / 60000)) : null;
  const elapsedTxt = elapsedMin === null ? null : `${Math.floor(elapsedMin / 60)}:${String(elapsedMin % 60).padStart(2, '0')} h`;
  const levelsAfter = Math.max(0, blindLevels.length - 1 - levelIdx);
  const breaksAfter = breakEvery > 0 ? Math.floor((levelIdx + 1 + levelsAfter) / breakEvery) - Math.floor((levelIdx + 1) / breakEvery) : 0;
  const etaMs = !isCash && showTimer
    ? nowMs + (seconds + levelsAfter * minutesPerLevel * 60 + breaksAfter * breakMins * 60 + (onBreak ? minutesPerLevel * 60 : 0)) * 1000
    : null;

  // --- Knockout bounty earnings (tournament) ---
  const bountyAmt = bountyAmount ?? 5;
  const bountyPool = bountyMode && !isCash ? (ledger.length || playerCount) * bountyAmt : 0;

  // --- Elimination flash: fire a full-screen cue when a player is newly busted ---
  const [elim, setElim] = useState<{ name: string; emoji: string; place: number } | null>(null);
  const prevOut = useRef<Set<string>>(new Set());
  const elimInit = useRef(false);
  useEffect(() => {
    if (isCash) return;
    const nowOut = new Set(ledger.filter((p) => p.out).map((p) => p.id));
    if (!elimInit.current) {
      prevOut.current = nowOut; // don't flash for players already out when TV opens
      elimInit.current = true;
      return;
    }
    const fresh = ledger.find((p) => p.out && !prevOut.current.has(p.id));
    prevOut.current = nowOut;
    if (fresh) {
      const place = ledger.length - nowOut.size + 1; // busts leave from the bottom up
      setElim({ name: fresh.name || 'Player', emoji: fresh.emoji || '', place });
      try { navigator.vibrate?.([120, 60, 220]); } catch { /* ignore */ }
      const id = window.setTimeout(() => setElim(null), 4500);
      return () => window.clearTimeout(id);
    }
  }, [ledger, isCash]);

  // --- Winner celebration: one player left in a tournament with >1 entrant ---
  const winner = useMemo(() => {
    if (isCash || ledger.length < 2) return null;
    const alive = ledger.filter((p) => !p.out && (p.cashOut || 0) === 0);
    return alive.length === 1 ? alive[0] : null;
  }, [ledger, isCash]);
  const [celebrate, setCelebrate] = useState(false);

  /* Heads-up: the moment the field is down to two, the screen says so for a few
     seconds — the two names facing each other under a spotlight. */
  const alivePlayers = useMemo(
    () => (isCash ? [] : ledger.filter((p) => !p.out && (p.cashOut || 0) === 0)),
    [ledger, isCash],
  );
  const [headsUp, setHeadsUp] = useState<{ a: { name: string; emoji: string }; b: { name: string; emoji: string } } | null>(null);
  const prevAliveRef = useRef(alivePlayers.length);
  useEffect(() => {
    const n = alivePlayers.length;
    const was = prevAliveRef.current;
    prevAliveRef.current = n;
    if (n === 2 && was > 2) {
      const [a, b] = alivePlayers;
      setHeadsUp({ a: { name: a.name || 'Player', emoji: a.emoji || '' }, b: { name: b.name || 'Player', emoji: b.emoji || '' } });
    }
    // the list itself is read only at the moment the count drops to two
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [alivePlayers.length]);
  const headsUpShown = !!headsUp && !elim;
  useEffect(() => {
    if (!headsUpShown) return;
    const id = window.setTimeout(() => setHeadsUp(null), 5200);
    return () => window.clearTimeout(id);
  }, [headsUpShown]);
  /* chip colours for the bust-out burst and the winner's chip rain */
  const chipPalette = legend.length ? legend.map((d) => d.color) : ['#d4a940', '#c0392b', '#2e86c1', '#1e8449'];
  const wonRef = useRef<string | null>(null);
  useEffect(() => {
    if (winner && wonRef.current !== winner.id) {
      wonRef.current = winner.id;
      setCelebrate(true);
      try { navigator.vibrate?.([200, 80, 200, 80, 400]); } catch { /* ignore */ }
    }
    if (!winner) wonRef.current = null;
  }, [winner]);

  // --- House rule shown on the break (stable for the whole break) ---
  const houseRules = useMemo(() => {
    const custom = (tvHouseRules ?? []).map((r) => r.trim()).filter(Boolean);
    return [...custom, ...houseRulesFor(language)];
  }, [tvHouseRules, language]);
  const [houseRuleIdx, setHouseRuleIdx] = useState(0);
  useEffect(() => {
    if (onBreak) setHouseRuleIdx(Math.floor(Math.random() * Math.max(1, houseRules.length)));
  }, [onBreak, houseRules.length]);

  /* What the ring is a fraction OF. Normally the nominal length — but +1′ past it,
     a level length shortened mid-level, or a phone clock that started on another
     length all leave more seconds than that, and the ring then sat full (or
     clamped) for minutes. The period's own peak covers all three. */
  /* OLED: the board drifts a few pixels every three minutes (TvSaver) */
  const burnShift = useBurnInShift(fxOn('burnIn') && (isTv || deviceIsTv));
  /* the chip leader's name catches the light now and then (tv-motion.css) */
  const leaderShine = usePulse(18_000, 1600, 9000, fxOn('leader'));
  const periodKeyStr = `${levelIdx}:${onBreak}:${periodSeq}`;
  const periodPeak = useRef({ key: '', max: 0 });
  if (periodPeak.current.key !== periodKeyStr) periodPeak.current = { key: periodKeyStr, max: 0 };
  periodPeak.current.max = Math.max(periodPeak.current.max, seconds);
  const periodTotal = Math.max(1, (onBreak ? breakMins : minutesPerLevel) * 60, periodPeak.current.max);
  const pct = Math.max(0, Math.min(100, (seconds / periodTotal) * 100));

  /* ------------------------------------------------------------- quick buy-in --
     Somebody rebuys at level 7 and wants €20 in chips. Everything needed to answer
     that is already here (the same `handoutStack` the phone's roster uses), what was
     missing was a way to ASK from the sofa: the phone is across the table and the
     answer belongs on the wall anyway, where the person counting the chips out can
     see it. Local to this screen and never synced — it is a calculator, not a
     change to the night. */
  const [handout, setHandout] = useState<{ raw: string; mode: 'money' | 'chips' } | null>(null);
  const handoutValue = handout ? Number(handout.raw.replace(',', '.')) : 0;
  /* One number in euros, whichever way it was typed: the chip spread is computed from
     money, so entering a chip total just converts before it gets there. */
  const handoutMoney =
    !handout || !Number.isFinite(handoutValue) || handoutValue <= 0
      ? 0
      : handout.mode === 'money'
        ? handoutValue
        : handoutValue * unitValue;
  /** The level the chips below are built for — printed under them, see the overlay. */
  const handoutBlind = handoutBlindOf(state.session, levelIdx);
  const handoutResult = useMemo(
    () => (handoutMoney > 0 ? handoutStack(denominations, state.session, unitValue, handoutMoney, levelIdx) : null),
    [denominations, state.session, unitValue, handoutMoney, levelIdx],
  );
  /** Buy-in, half of it and double it — the three amounts a rebuy is actually for. */
  const handoutQuick = useMemo(() => {
    const raw = [Math.round((buyIn / 2) * 100) / 100, buyIn, buyIn * 2].filter((a) => a > 0);
    return [...new Set(raw)].sort((a, b) => a - b);
  }, [buyIn]);
  const handoutKey = (k: string) =>
    setHandout((h) => {
      if (!h) return h;
      if (k === 'del') return { ...h, raw: h.raw.slice(0, -1) };
      if (k === '.') return h.mode === 'chips' || h.raw.includes('.') ? h : { ...h, raw: `${h.raw || '0'}.` };
      // seven significant digits is more money than any home game has ever seen, and
      // it is what stops a held-down remote key from building an unbounded string
      if (h.raw.replace('.', '').length >= 7) return h;
      return { ...h, raw: h.raw === '0' ? k : h.raw + k };
    });

  /* The starting-stack overlay: the phone asks for it, THIS screen may refuse. */
  const showStartStack = tvShowStartStack && !tvStartStackHidden;
  const hideStartStack = () =>
    dispatch({ type: 'UPDATE_SETTINGS', patch: { tvStartStackHidden: true, tvShowStartStack: false } });
  const toggleStartStack = () =>
    dispatch({
      type: 'UPDATE_SETTINGS',
      patch: tvStartStackHidden
        ? // back on: a standalone screen also cleared the request itself on the way out
          { tvStartStackHidden: false, tvShowStartStack: true }
        : { tvStartStackHidden: true, tvShowStartStack: false },
    });

  /* Getting an overlay off the screen with a REMOTE.
     Every overlay closes on a click on itself, which is the whole story on a laptop
     and no story at all on a television: a D-pad remote sends key events, never a
     click on the page ground, and the one button that feels like "away" — Back —
     was leaving the page or dropping out of fullscreen instead. So the topmost
     overlay is named here once, and three things close it: a click (as before), the
     back press (through the app's own back stack, which is also the Android
     hardware button), and any key a remote can produce. The quick buy-in is the one
     exception to that last rule — it is a keypad, and digits typed into it must
     reach it — so it closes on Back and on the keys that mean "away". */
  const overlayClose = handout
    ? { close: () => setHandout(null), anyKey: false }
    : showQr
      ? { close: () => setShowQr(false), anyKey: true }
      : celebrate
        ? { close: () => setCelebrate(false), anyKey: true }
        : showStartStack
          ? { close: hideStartStack, anyKey: true }
          : null;
  const overlayCloseRef = useRef(overlayClose);
  overlayCloseRef.current = overlayClose;
  useBackHandler(!!overlayClose, () => overlayCloseRef.current?.close());
  const overlayOpen = !!overlayClose;
  useEffect(() => {
    if (!overlayOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat) return;
      const away = e.key === 'Escape' || e.key === 'Backspace' || e.key === 'GoBack' || e.key === 'BrowserBack';
      if (!away && !overlayCloseRef.current?.anyKey) return;
      /* Never steal a key from something the viewer is actually operating — the
         controls row is focusable and a remote walks through it with the D-pad. */
      const target = e.target as HTMLElement | null;
      if (!away && target?.closest?.('button, input, select, textarea, [contenteditable]')) return;
      e.preventDefault();
      overlayCloseRef.current?.close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [overlayOpen]);

  /* The control row is for the rare moment somebody walks up with the remote; the
     rest of the night it is clutter on the wall (and, on an OLED, the one strip of
     UI that never moves). It fades out after a few quiet seconds and comes back on
     ANY input — Magic Remote pointer, D-pad, a gamepad's cursor, a touch. Focus
     inside it keeps it up (CSS :focus-within), so a remote walking the row with the
     arrow keys never loses sight of where it is. Never while arranging or while an
     overlay is up: both are moments somebody is actively operating the screen. */
  const [idle, setIdle] = useState(false);
  const holdControls = arranging || overlayOpen;
  useEffect(() => {
    if (holdControls) { setIdle(false); return; }
    let timer = 0;
    /* A Magic Remote CLICK leaves the button focused, and focus keeps the row up
       (:focus-within, for D-pad users) — so after one click the row never went away.
       Remember how the last input arrived; when it was a pointer, going idle lets go
       of the focus too. A D-pad user's focus is left exactly where it was. */
    let lastWasPointer = false;
    const wake = (e: Event) => {
      lastWasPointer = e.type !== 'keydown';
      setIdle(false);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (lastWasPointer) {
          const a = document.activeElement as HTMLElement | null;
          if (a && a !== document.body && a.closest?.('.tv-controls')) a.blur();
          setMoreOpen(false);
        }
        setIdle(true);
      }, TV_CONTROLS_IDLE_MS);
    };
    const evs = ['pointermove', 'pointerdown', 'keydown', 'wheel', 'touchstart'] as const;
    evs.forEach((e) => window.addEventListener(e, wake, { passive: true, capture: true }));
    wake(new Event('pointermove'));
    return () => {
      window.clearTimeout(timer);
      evs.forEach((e) => window.removeEventListener(e, wake, { capture: true }));
    };
  }, [holdControls]);

  /* The remote's own buttons. A TV browser gets a handful of keys a page can use:
     OK, the arrows, the media keys and — on LG — four colour keys (403–406). They
     act on the clock only when nothing in the control row has focus, so a D-pad
     walking the row still presses the button it is on. The arrows on an empty
     screen bring the row back and put focus on play, which is where a remote
     user starts. */
  const keyActs = useRef({ togglePlay, takeBreak, cancelBreak, goLevel, adjustTime, spinRound, levelIdx, onBreak, showTimer, handsMode, setHandsMode });
  keyActs.current = { togglePlay, takeBreak, cancelBreak, goLevel, adjustTime, spinRound, levelIdx, onBreak, showTimer, handsMode, setHandsMode };
  useEffect(() => {
    if (overlayOpen || arranging) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest?.('button, input, select, textarea, [contenteditable]')) return;
      const a = keyActs.current;
      const code = e.keyCode;
      const k = e.key;
      let done = true;
      if (k === 'Enter' || k === ' ' || k === 'MediaPlayPause' || k === 'MediaPlay' || k === 'MediaPause' || code === 415 || code === 19 || code === 179 || code === 10252) {
        if (a.showTimer) a.togglePlay(); else done = false;
      } else if (k === 'MediaFastForward' || k === 'MediaTrackNext' || k === 'PageUp' || code === 417 || code === 228 || code === 427) {
        a.goLevel(a.levelIdx + 1);
      } else if (k === 'MediaRewind' || k === 'MediaTrackPrevious' || k === 'PageDown' || code === 412 || code === 227 || code === 428) {
        a.goLevel(a.levelIdx - 1);
      } else if (code === 403 || k === 'ColorF0Red') {
        if (a.onBreak) a.cancelBreak(); else a.takeBreak();
      } else if (code === 404 || k === 'ColorF1Green') {
        a.adjustTime(60);
      } else if (code === 405 || k === 'ColorF2Yellow') {
        a.setHandsMode(a.handsMode === 'on' ? 'off' : 'on');
      } else if (code === 406 || k === 'ColorF3Blue') {
        a.spinRound();
      } else if (k === 'ArrowUp' || k === 'ArrowDown' || k === 'ArrowLeft' || k === 'ArrowRight') {
        const first = document.querySelector<HTMLElement>('.tv-controls .tv-play, .tv-controls button:not([disabled])');
        first?.focus();
      } else done = false;
      if (done) e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [overlayOpen, arranging]);

  // "Can I still buy in?" — the same answer the phone shows, on the wall.
  const lateReg = lateRegState(isCash ? 0 : state.settings.lateRegLevels ?? 0, levelIdx, seconds, minutesPerLevel);

  // custom accent overrides the preset hue on the TV too
  const accentStyle = customAccent && /^#[0-9a-fA-F]{6}$/.test(customAccent) ? customAccentVars(customAccent) : null;

  /* The payout split rides in the right column next to the chip legend: the left
     column carries the stats, the roster and the bust order and used to run out of
     height first, squeezing the players list. */
  const payoutsPanel = !isCash && tvShowPayouts && payouts.length > 0 && poolMoney > 0 && (
    <div className="tv-players">
      <div className="tv-players-h">{t('tv.payouts')}</div>
      <div className="tv-players-list">
        {payouts.map((p) => (
          <div className="tv-players-row" key={p.place}>
            <span className="tv-players-name">{p.place}</span>
            <span className="tv-players-amt">{money(p.amount, currency)}</span>
          </div>
        ))}
      </div>
    </div>
  );
  /* Paired with nobody and no table of its own: there is no game to show yet. The
     board used to stand behind the code all the same — four invented seats, 40 € of
     prize money and a full clock — with the code laid across two of its panels. */
  const waiting = firebaseConfigured && isTv && !paired && !!liveSessionCode && !hasOwnTable;
  const handsCenter = handsMode === 'both' && !showTimer && !placed && !liveWall;
  /** a cash game without a clock: the players sit round a table instead of in a list */
  const tableView = !liveWall && isCash && !showTimer && !placed && !handsCenter && tvShowPlayers && tvSeats !== 'list' && roster.length >= 2 && roster.length <= 10;
  /* the stats panel is only "up" while it has at least one tile to show */
  const bountyTile = tiles.bounty && bountyMode && !isCash && bountyPool > 0;
  const statsShown = tvShowStats !== false && (tiles.pot || tiles.players || tiles.avg || bountyTile);
  const statsStrip = !placed && tvShowPlayers && !bountyTile;
  /** everything the arrange tray can bring back: [key, label] */
  const offWall: [string, string][] = [
    ...(tvShowStats === false ? [['panel:stats', `📊 ${t('tv.modStats')}`] as [string, string]] : []),
    ...(!tiles.pot ? [['tile:pot', `▫ ${isCash ? t('tv.onTable') : t('tv.prizePool')}`] as [string, string]] : []),
    ...(!tiles.players ? [['tile:players', `▫ ${t('tv.playersLeft')}`] as [string, string]] : []),
    ...(!tiles.avg ? [['tile:avg', `▫ ${t('tv.avgStack')}`] as [string, string]] : []),
    ...(!tiles.bounty && bountyMode && !isCash ? [['tile:bounty', `▫ ${t('tv.bountyPool')}`] as [string, string]] : []),
    ...(!tvShowPlayers ? [['panel:roster', `👥 ${t('tv.modPlayers')}`] as [string, string]] : []),
    ...(tvShowLegend === false ? [['panel:legend', `🪙 ${t('tv.panel.legend')}`] as [string, string]] : []),
    ...(handsMode !== 'both' ? [['panel:hands', `🃏 ${t('tv.panel.hands')}`] as [string, string]] : []),
    ...(!isCash && !tvShowPayouts ? [['panel:payouts', `💰 ${t('tv.panel.payouts')}`] as [string, string]] : []),
    ...(!isCash && !tvShowBustOrder ? [['panel:bust', `💀 ${t('tv.panel.bust')}`] as [string, string]] : []),
  ];
  const bringBack = (key: string) => {
    const [kind, k] = key.split(':');
    if (kind === 'tile') {
      dispatch({
        type: 'UPDATE_SETTINGS',
        patch: { tvStatTiles: { ...tiles, [k]: true }, tvShowStats: true, ...claim },
      });
      return;
    }
    if (k === 'hands') return setHandsMode('both');
    const patch: Partial<typeof state.settings> =
      k === 'stats' ? { tvShowStats: true }
      : k === 'roster' ? { tvShowPlayers: true }
      : k === 'legend' ? { tvShowLegend: true }
      : k === 'payouts' ? { tvShowPayouts: true }
      : k === 'bust' ? { tvShowBustOrder: true }
      : {};
    dispatch({ type: 'UPDATE_SETTINGS', patch: { ...patch, ...claim } });
  };

  const bustPanel = !isCash && tvShowBustOrder && bustOrder.length > 0 && (
    <div className="tv-players">
      <div className="tv-players-h">{t('tv.knockedOut')}</div>
      <div className="tv-players-list">
        {bustOrder.map((p) => (
          <div className="tv-players-row" key={p.id}>
            <span className="tv-players-amt" style={{ marginLeft: 0, minWidth: '2.4em' }}>{p.place}.</span>
            <span className="tv-players-name">{p.name}</span>
          </div>
        ))}
      </div>
    </div>
  );

  const screenEl = (
    <div
      className={`tv ${hasBg ? 'has-bg' : ''}`}
      data-tv-skin={effTvSkin}
      data-tv-accent={tvAccent}
      data-tv-focus-v={hasBg ? focusV : undefined}
      data-tv-compact={tvCompact ? '' : undefined}
      data-tv-gpu={gpu}
      data-lu={luOn ? '' : undefined}
      data-shine={leaderShine ? '' : undefined}
      data-idle={idle ? '' : undefined}
      /* a real TV on the wall (not the Fold's table preview): the control row
         floats over the picture instead of taking a quarter of its height */
      data-wall={isTv || deviceIsTv || mirror ? '' : undefined}
      data-waiting={waiting ? '' : undefined}
      data-mirror={mirror ? '' : undefined}
      data-tv-shape={tvShape({ w: canvasW, h: canvasH })}
      style={{
        ['--tv-scale']: tvScale,
        ...(burnShift[0] || burnShift[1] ? { translate: `${burnShift[0]}px ${burnShift[1]}px` } : {}),
        ...(hiK > 1
          ? {
              zoom: hiK,
              ['--tv-vw']: `${canvasW / 100}px`,
              ['--tv-vh']: `${canvasH / 100}px`,
              ['--tv-vmin']: `${Math.min(canvasW, canvasH) / 100}px`,
            }
          : {}),
        ...(mirror
          ? {
              ['--tv-vw']: `${canvasW / 100}px`,
              ['--tv-vh']: `${canvasH / 100}px`,
              ['--tv-vmin']: `${Math.min(canvasW, canvasH) / 100}px`,
              /* the phone's own buttons inside the picture (controls, arranging
                 handles) are grown back to a finger's size — they are not part
                 of what the TV shows, so they may differ */
              ['--tv-mirror-boost']: Math.min(1.8, Math.max(1, 0.45 / (mirrorK * tvScale))),
              /* a finger-sized reach (≈ 26 screen px each way) for the arranging
                 handles, in the TV canvas's own pixels */
              ['--tv-touch']: `${Math.round(26 / Math.max(0.05, mirrorK * tvScale))}px`,
            }
          : {}),
        // per-role text size, on top of whatever the layout already worked out
        ...tvTextVars(textScale),
        ...(accentStyle ?? {}),
        /* The video is an ELEMENT, not a background-image — a `<video>` cannot be
           one — so when it is showing, the painted background is skipped and only
           the shared variables are set. */
        ...(tvBackground && !bgVideo
          ? {
              // Quoted on purpose: the generated SVG presets are data URLs that
              // still contain raw ' characters (encodeURIComponent leaves them),
              // and an UNQUOTED url() with an apostrophe is invalid CSS — the
              // browser drops the whole declaration, so the preset never showed.
              backgroundImage: `url("${tvBackground}")`,
              backgroundPosition: `${focus.x}% ${focus.y}%`,
              ['--tv-focus-x']: `${focus.x}%`,
              ['--tv-focus-y']: `${focus.y}%`,
              ['--tv-scrim']: scrim,
            }
          : {}),
        ...(bgVideo
          ? {
              backgroundPosition: `${focus.x}% ${focus.y}%`,
              ['--tv-focus-x']: `${focus.x}%`,
              ['--tv-focus-y']: `${focus.y}%`,
              ['--tv-scrim']: scrim,
            }
          : {}),
      } as CSSProperties}
    >
      {/* Muted is not a preference, it is the autoplay policy — and it is also the
          app's rule: the big screen never makes a sound, because the television's
          speakers are the room's. `playsInline` keeps iOS from taking it
          fullscreen over the clock. `disablePictureInPicture` and no controls: it
          is scenery, not something to interact with. */}
      {bgVideo && (
        <video
          className="tv-bg-video"
          src={bgVideo.url}
          autoPlay
          muted
          loop
          playsInline
          disablePictureInPicture
          aria-hidden
        />
      )}
      {hasBg && <div className="tv-bg-scrim" />}
      {!arranging && <TvAmbient lite={gpu === 'lite'} skin={effTvSkin} dust={fxOn('particles')} />}
      {!arranging && <TvSaver
          enabled={fxOn('burnIn') && (isTv || deviceIsTv)}
          paused={!running || !showTimer}
          activity={state}
          label={t('tv.saverLabel')}
          hint={t('tv.saverHint')}
          lang={language ?? 'de'}
        />}
      {!arranging && <TvFx skin={effTvSkin} levelUpSeq={luSeq} levelUpActive={luOn} sweep={fxOn('sweep')} scifi={fxOn('scifi')} />}
      {fpsWanted && <TvFps />}

      {/* Corner status row: the music pill sits beside the Live pill, in the same
          dress (panel, hairline, rounded), so it reads as part of the screen rather
          than something laid over it. In the flow, like the Live pill — see tv.css. */}
      {(() => {
        const np = spotifyNp ?? state.nowPlaying;
        const hasPill = firebaseConfigured && (isTv || isHostView);
        if (!hasPill && !np?.playing && !arranging) return null;
        return (
          <div className="tv-topbar" data-np={musicPos}>
            <NowPlayingIsland
              np={np}
              arrange={arranging ? {
                label: t('tv.music'),
                pos: musicPos,
                onMove: moveMusic,
                left: t('tv.musicLeft'),
                right: t('tv.musicRight'),
              } : undefined}
            />
            {firebaseConfigured && isTv && (
              <div className={`tv-connect-pill ${liveLost || hostStale ? 'lost' : paired ? 'live' : ''}`}>
                {liveLost
                  ? `⚠ ${t('tv.connectionLost')}`
                  : hostStale
                    ? `⚠ ${t('tv.phoneOffline')}`
                    : paired
                      ? `● ${t('tv.liveConnected')}`
                      : `${t('connect.code')} ${liveSessionCode}`}
              </div>
            )}
            {firebaseConfigured && isHostView && (
              <div className={`tv-connect-pill ${liveLost ? 'lost' : 'live'}`}>
                {liveLost ? `⚠ ${t('tv.connectionLost')}` : `● ${t('tv.liveConnected')}`}
              </div>
            )}
          </div>
        );
      })()}
      {connectToast && <div className="tv-toast">📱 {t('tv.phoneConnected')}</div>}
      {/* A counting round is running on the phone — show the table how far it got. */}
      {counting && !liveWall && (
        <div className="tv-counting">
          🧮 {t('tv.counting')}
          <b>{counting.emoji && <span className="tv-emoji">{counting.emoji}</span>}{counting.name}</b>
          {counting.amount !== undefined && <b className="tv-counting-sum">{money(counting.amount, currency)}</b>}
          <span className="tv-counting-step">{counting.index}/{counting.total}</span>
        </div>
      )}
      {/* Becoming the table's permanent screen. Offered to any screen that is not
          one already and is not in a session — including a television that WAS
          paired and has since lost the role, which is holding the host's mirrored
          roster and used to be locked out here for exactly that reason: no offer,
          no code, no QR, just last night's table with nothing to explain it.

          The caution the offer used to be replaced by is now printed beside it. On
          the phone the night is run on this really is a dead end (it stops being the
          phone and waits for a second one to drive it) — but that is a thing to say,
          not a reason to remove the only way in. Showing this device's own game with
          no pairing at all is what the Table tab's "Big screen" button is for. */}
      {/* phone-only offer: in the mirror it goes to the dock, so the picture keeps
          the TV's exact geometry (in the TV's flow it would push the grid down) */}
      <Dock target={mirror ? dock : undefined}>
      {firebaseConfigured && !deviceIsTv && !synced && (
        <div className="tv-use-tv-wrap">
          <button className="tv-connect-pill use-tv" onClick={useAsTv}>📺 {t('tv.useAsTv')}</button>
          {hasOwnTable && <div className="tv-use-tv-warn">{t('tv.useAsTvWarn')}</div>}
        </div>
      )}
      </Dock>

      {/* This device is the TV, waiting for a phone — show the code to type on the phone */}
      {firebaseConfigured && isTv && !paired && liveSessionCode && (
        <div className="tv-pair" data-full={waiting ? '' : undefined}>
          {waiting && <div className="tv-pair-ready">{t('tv.ready')}</div>}
          {/* The chip spinning next to the pairing code is the smallest one still in
              play, not the smallest one owned — no retired value gets to be the face
              of the screen. */}
          <div className="tv-pair-idle" aria-hidden>
            {(() => {
              const face = legend.find((d) => d.value >= legendBase) ?? legend[0];
              return (
                <Chip value={face?.value ?? 100} color={face?.color ?? '#0C0C10'} accent={face?.accent ?? '#CBA85A'} size={56} shape={face?.shape} />
              );
            })()}
          </div>
          <div className="tv-pair-lead">
            <div className="tv-pair-title">{t('tv.controlFromPhone')}</div>
            <div className="tv-pair-sub">{t('tv.enterOnPhone')}</div>
          </div>
          <div className="tv-pair-code">
            {liveSessionCode.split('').map((c, i) => (
              <span className="tv-pair-digit" key={i}>{c}</span>
            ))}
          </div>
          {pairQr && (
            <div className="tv-pair-qr">
              <img src={pairQr} alt="" />
              <span>{t('tv.scanToConnect')}</span>
            </div>
          )}
          {/* …and the door back out. A screen with a roster on it is either a TV that
              has been paired before or a phone that took a wrong turn, and the second
              one has no phone coming to connect — so it should be told where the exit
              is rather than left showing a code nobody will ever type. */}
          {hasOwnTable && <div className="tv-pair-wrong">{t('tv.wrongDevice')}</div>}
        </div>
      )}

      {fxOn('levelUp') && <TvLevelUp
        seq={luSeq}
        title={t('tv.blindsUp')}
        blinds={level ? `${level.smallBlind} / ${level.bigBlind}` : ''}
        skin={effTvSkin}
        chip={luChip}
        onActive={setLuOn}
      />}

      <div
        className="tv-grid"
        ref={gridRef}
        data-mode={placed ? 'grid' : 'auto'}
        data-hands={((tvShowLegend !== false && sideShowsHands) || handsMode === 'both') || undefined}
        /* modules switched off leave a column empty: the clock takes the room */
        data-left-empty={!statsShown && !(tvShowPlayers && roster.length > 0) && !bustPanel ? '' : undefined}
        data-right-empty={tvShowLegend === false && !(handsMode === 'both' && !handsCenter) && !payoutsPanel ? '' : undefined}
        data-hands-center={handsCenter ? '' : undefined}
        data-table={tableView || liveWall ? '' : undefined}
        data-live={liveWall ? '' : undefined}
        data-share={handsMode === 'both' && !handsCenter ? '' : undefined}
        data-arranging={arranging ? '' : undefined}
      >
        {/* Automatic layout: the panels still flow in three columns. Arranged: every
            cell names its own place and the wrappers get out of the way. */}
        <Column side="left" on={!placed}>
        {statsShown && (
        <TvCell id="stats" label={t('tv.panel.stats')} slot={shownLayout.stats} onHide={hidePanel} {...cellProps}>
          {/* Wrapped so a short screen (a laptop standing in for the TV) can lay the
              tiles two-up instead of eating the roster's vertical space. */}
          {/* Up to three figures ride in one strip: figure first, label under it. Three
              separate cards spent 210 px of the column on 27 px numbers. */}
          <div className="tv-stats" data-strip={statsStrip ? '' : undefined} data-2up={!statsStrip && statsTwoUp ? '' : undefined}>
            {tiles.pot && (
              <div className="tv-stat">
                <span className="tv-stat-k">{isCash ? t('tv.onTable') : t('tv.prizePool')}</span>
                <span className="tv-stat-v">{money(poolMoney, currency)}</span>
                {arranging && <button className="tv-stat-hide" onClick={() => setTile('pot', false)} aria-label="✕">✕</button>}
              </div>
            )}
            {tiles.players && (
              <div className="tv-stat">
                <span className="tv-stat-k">{t('tv.playersLeft')}</span>
                <span className="tv-stat-v">{playersLeft}{!isCash && ledger.length > playersLeft && <small>/{ledger.length}</small>}</span>
                {arranging && <button className="tv-stat-hide" onClick={() => setTile('players', false)} aria-label="✕">✕</button>}
              </div>
            )}
            {tiles.avg && (
              <div className="tv-stat">
                <span className="tv-stat-k">{statsStrip ? `Ø ${num(avgStack)}` : t('tv.avgStack')}</span>
                <span className="tv-stat-v">{statsStrip ? <>{avgBB}<small> BB</small></> : <>{num(avgStack)}<small> · {avgBB} BB</small></>}</span>
                {arranging && <button className="tv-stat-hide" onClick={() => setTile('avg', false)} aria-label="✕">✕</button>}
              </div>
            )}
            {tiles.bounty && bountyMode && !isCash && bountyPool > 0 && (
              <div className="tv-stat">
                <span className="tv-stat-k">🎯 {t('tv.bountyPool')}</span>
                <span className="tv-stat-v">{money(bountyPool, currency)}<small> · {money(bountyAmt, currency)} {t('tv.each')}</small></span>
                {arranging && <button className="tv-stat-hide" onClick={() => setTile('bounty', false)} aria-label="✕">✕</button>}
              </div>
            )}
          </div>
        </TvCell>
        )}

        {tvShowPlayers && roster.length > 0 && (
          <TvCell id="roster" label={t('tv.panel.roster')} slot={shownLayout.roster} onHide={hidePanel} {...cellProps}>
            <TvRoster
              rows={sortedRoster}
              rosterRows={rosterRows}
              rosterCols={rosterCols}
              rowFs={rowFs}
              hidden={rosterHidden}
              amountLabel={rosterAmountLabel}
              chipLeaderId={chipLeaderId}
              showTrend={trendOn && !dropTrail}
              trendSpan={trendSpan}
              bounties={bountyMode && !isCash}
              currency={currency}
              listRef={rosterListRef}
              deal={fxOn('newPlayer')}
            />
          </TvCell>
        )}

        {bustPanel && (
          <TvCell id="bust" label={t('tv.panel.bust')} slot={shownLayout.bust} onHide={hidePanel} {...cellProps}>
            {bustPanel}
          </TvCell>
        )}

        </Column>

        {/* the clock (or, cash game with timer off, just the fixed blinds) */}
        <TvCell id="clock" label={t('tv.panel.clock')} slot={shownLayout.clock} {...cellProps}>
        <main className={`tv-clock ${showTimer ? '' : 'tv-clock-static'}`}>
          {(() => {
            const levelEl = (
              <div className="tv-level">
                {!showTimer
                  ? manualBlinds
                    ? `${t('tv.cashGame')} · ${t('tv.level', { n: levelIdx + 1 })}`
                    : t('tv.cashGame')
                  : onBreak
                    ? t('tv.break')
                    : t('tv.level', { n: levelIdx + 1 })}
              </div>
            );
            const blindsEl = (
              <div className="tv-blinds" data-long={level && `${level.smallBlind}${level.bigBlind}`.length > 5 ? '' : undefined}>
                {onBreak && showTimer ? t('tv.backSoon') : level ? `${level.smallBlind} / ${level.bigBlind}` : '—'}
                {(!onBreak || !showTimer) && level?.ante ? <span className="tv-ante"> · ante {level.ante}</span> : null}
              </div>
            );
            if (liveWall) {
              /* The words are the phone's (LiveTable); with a clock the time joins them, and
                 what the side column would say stands beside the case. */
              const words: WallPrint = {
                ...tablePrint(t, blindLevels, levelIdx, showTimer),
                ...(onBreak && showTimer ? { top: t('tv.break'), blinds: t('tv.backSoon') } : {}),
                foot: poolMoney <= 0 || showTimer ? '' : t('table3d.pool', { amount: money(poolMoney, currency) }),
                clock: !showTimer ? undefined : {
                  time: fmtClock(seconds),
                  share: Math.max(0, Math.min(1, pct / 100)),
                  tone: onBreak ? 'break' : running && seconds <= 30 ? 'urgent' : running && seconds <= 60 ? 'warn' : 'run',
                },
                counting: counting ? {
                  step: `${t('tv.counting')} ${counting.index}/${counting.total}`,
                  name: counting.name,
                  amount: counting.amount !== undefined ? money(counting.amount, currency) : '',
                } : undefined,
                aside: [
                  ...(showTimer && poolMoney > 0 ? [isCash ? t('table3d.pool', { amount: money(poolMoney, currency) }) : `${money(poolMoney, currency)} ${t('tv.prizePool')}`] : []),
                  ...(!isCash ? [`${playersLeft}/${ledger.length} ${t('tv.playersLeft')}`, `Ø ${num(avgStack)} · ${avgBB} BB`] : []),
                  ...(elapsedTxt ? [t('tv.elapsed', { t: elapsedTxt })] : []),
                  ...(etaMs && levelsAfter > 0 ? [t('tv.endsAround', { t: hhmm(etaMs) })] : []),
                  `🕘 ${hhmm(nowMs)}`,
                ],
              };
              return (
                <TvTableLive
                  ledger={ledger}
                  denominations={denominations}
                  session={state.session}
                  currency={currency}
                  unitValue={unitValue}
                  skin={effTvSkin}
                  least={isCash ? 0 : legendBase}
                  quality={fxSet.mode === 'lite' ? 'still' : gpu === 'full' ? 'full' : 'auto'}
                  code={isTv ? liveSessionCode : null}
                  scale={state.settings.tvTextScale}
                  print={words}
                  onFail={dropLiveTable}
                />
              );
            }
            if (tableView) {
              const pot = roster.reduce((a, r) => a + (r.out ? 0 : r.amount), 0);
              const print = (
                <>
                  {levelEl}
                  {blindsEl}
                  <div className="tv-next">
                    {!manualBlinds ? t('tv.blindsFixed') : next ? t('tv.next', { blinds: `${next.smallBlind} / ${next.bigBlind}` }) : t('tv.topLevel')}
                  </div>
                  <div className="tvt-pot">{money(pot, currency)}<small>{t('tv.onTable')}</small></div>
                  <div className="tv-timeline">
                    <span className="tv-wall">🕘 {hhmm(nowMs)}</span>
                    {elapsedTxt && <span>{t('tv.elapsed', { t: elapsedTxt })}</span>}
                  </div>
                </>
              );
              return <TvTable seats={roster} leaderId={chipLeaderId} chips={chipsInPlay} currency={currency}>{print}</TvTable>;
            }
            if (!showTimer) return <>{levelEl}{blindsEl}</>;
            /* With a clock: level, blinds, countdown and "next" sit inside the ring,
               which empties as the period runs down (TvDial). */
            return (
              <TvDial
                frac={pct / 100}
                periodKey={periodKeyStr}
                phase={onBreak ? 'break' : running && seconds <= 30 ? 'urgent' : running && seconds <= 60 ? 'warn' : 'run'}
                beat={running && !onBreak && seconds > 0 && seconds <= 10}
                glow={fxOn('halo') && running && !onBreak && seconds > 0 && seconds <= 60 ? (60 - seconds) / 60 : 0}
                skin={effTvSkin}
              >
                {onBreak && (
                  <div className="tv-break-art" aria-hidden>
                    <div className="tv-cup">
                      <span className="tv-cup-steam"><i /><i /><i /></span>☕
                    </div>
                    {fxOn('breakScene') && <TvShuffle />}
                  </div>
                )}
                {levelEl}
                {blindsEl}
                <div className={`tv-time ${running && seconds <= 30 ? 'urgent' : ''}`}>
                  {/* sized for 00:00 always: 9:59 is a digit narrower than 10:00, and the
                      ring (measured off this block) shrank and grew at that tick */}
                  <span className="tv-time-sizer" aria-hidden>{digitCells('00:00')}</span>
                  <span className="tv-time-now">{digitCells(fmtClock(seconds))}</span>
                </div>
                <div className="tv-next">{onBreak ? '' : next ? t('tv.next', { blinds: `${next.smallBlind} / ${next.bigBlind}` }) : t('tv.finalLevel')}</div>
                <div className="tv-timeline">
                  <span className="tv-wall">🕘 {hhmm(nowMs)}</span>
                  {elapsedTxt && <span>{t('tv.elapsed', { t: elapsedTxt })}</span>}
                  {etaMs && levelsAfter > 0 && <span>{t('tv.endsAround', { t: hhmm(etaMs) })}</span>}
                </div>
              </TvDial>
            );
          })()}
          {showTimer && (
            <>
              {topMoment && (
                <div className="tv-topmoment">
                  <span className="tv-topmoment-k">🏅 {t('vote.winner')}</span>
                  <span className="tv-topmoment-v">{topMoment.text}</span>
                </div>
              )}
              {lateReg.enabled && lateReg.open && (
                <div className="tv-latereg">
                  {lateReg.lastLevel ? t('table.lateRegLast') : t('table.lateRegOpen', { mins: lateReg.minutesLeft ?? 0 })}
                </div>
              )}
              {!onBreak && colorUpNow && (
                <div className="tv-colorup">
                  🎨 {t('tv.colorUpNow', { from: colorUpNow.from.join(', '), to: colorUpNow.to })}
                </div>
              )}
              {!onBreak && breakEvery > 0 && (
                <div className="tv-break-cue">
                  {levelsToBreak === 0 ? t('tv.breakAfter') : levelsToBreak === 1 ? t('tv.breakInOne') : t('tv.breakIn', { n: levelsToBreak })}
                </div>
              )}
              {/* A break is when everyone is up anyway — the ideal moment to recount. */}
              {onBreak && !counting && countStale && (
                <div className="tv-colorup">
                  🧮 {countCue}
                </div>
              )}
              {onBreak && houseRules.length > 0 && (
                <div className="tv-houserule">
                  <span className="tv-houserule-k">{t('tv.houseRule')}</span>
                  <span className="tv-houserule-v">{houseRules[houseRuleIdx % houseRules.length]}</span>
                </div>
              )}
            </>
          )}
          {!showTimer && !tableView && !liveWall && (
            <div className="tv-timeline">
              <span className="tv-wall">🕘 {hhmm(nowMs)}</span>
              {elapsedTxt && <span>{t('tv.elapsed', { t: elapsedTxt })}</span>}
            </div>
          )}
          {!showTimer && !tableView && !liveWall && (
            <div className="tv-next">
              {!manualBlinds
                ? t('tv.blindsFixed')
                : next
                  ? t('tv.next', { blinds: `${next.smallBlind} / ${next.bigBlind}` })
                  : t('tv.topLevel')}
            </div>
          )}
        </main>
        </TvCell>

        {/* Chips AND hands on a screen without a running clock: the centre has the
            blinds and a lot of nothing under them, and the side column is too narrow
            for ten hands next to seven chips. So the ranking goes under the blinds,
            full width, rule lines and all. (A running clock needs that room.) */}
        {handsCenter && (
          <TvCell id="hands" label={t('tv.panel.hands')} slot={shownLayout.hands} onHide={hidePanel} {...cellProps}>
            <TvHands key="hands-own" />
          </TvCell>
        )}

        <Column side="right" on={!placed}>
        {tvShowLegend !== false && (
        <TvCell id="legend" label={t('tv.panel.legend')} slot={shownLayout.legend} onHide={hidePanel} {...cellProps}>
          {/* chips ⇄ hands: the rows leave in a quick stagger and the new ones come
              in behind them (tv-motion.css, "panel swap") instead of a hard cut */}
          {/* (no wrapper element: the cell's layout rules address the panel as its
              direct child — a wrapper collapsed the chip list on the TV) */}
          {swapShown ? (
            <TvHands key="hands" swap={swapStage} />
          ) : (
            <TvLegend key="chips" rows={chipsInPlay} unitValue={unitValue} currency={currency} chipSize={inPlayChipSize} cols={legendCols} retiredBelow={legendBase} motion={fxOn('chips')} swap={swapStage} />
          )}
        </TvCell>
        )}
        {/* chips AND hands: the ranking gets a panel of its own, under the values
            (with a running clock; without one it sits under the blinds, below) */}
        {handsMode === 'both' && !handsCenter && (
          <TvCell id="hands" label={t('tv.panel.hands')} slot={shownLayout.hands} onHide={hidePanel} {...cellProps}>
            <TvHands key="hands-own" />
          </TvCell>
        )}

        {payoutsPanel && (
          <TvCell id="payouts" label={t('tv.panel.payouts')} slot={shownLayout.payouts} onHide={hidePanel} {...cellProps}>
            {payoutsPanel}
          </TvCell>
        )}
        </Column>
      </div>

      {/* quip ticker */}
      {tvQuips && quips.length > 0 && <div className="tv-quip" key={quipIdx}>{quips[quipIdx % quips.length]}</div>}

      <Dock target={mirror ? dock : undefined}>
      {/* While arranging: everything taken off the wall, one tap to bring it back. */}
      {arranging && offWall.length > 0 && (
        <div className="tv-offwall" role="group" aria-label={t('tv.offWall')}>
          <span className="tv-offwall-k">{t('tv.offWall')}</span>
          {offWall.map(([key, label]) => (
            <button key={key} className="tv-txt" onClick={() => bringBack(key)}>＋ {label}</button>
          ))}
        </div>
      )}


      {/* controls (for the phone holding the session) */}
      <div className={`tv-controls${moreOpen || arranging ? ' is-more' : ''}`}>
        {/* Three groups, in the order somebody walks up for them: the game, what
            the wall shows, the screen itself. Toggles say their state with
            aria-pressed (lit), not with a ✓ in front of the words. */}
        <div className="tv-group" role="group" aria-label={t('tv.groupGame')}>
          {onCount && (
            <button className="tv-txt tv-count" onClick={onCount}>
              🧮 {t('roster.countRound')}
            </button>
          )}
          {manualBlinds && (
            <span className="tv-blindstep" title={t('tv.raiseBlinds')}>
              <button onClick={() => goLevel(levelIdx - 1)} disabled={levelIdx <= 0} aria-label={t('tv.lowerBlinds')}>
                <span style={{ transform: 'rotate(180deg)', display: 'inline-flex' }}><IconChevron size={22} /></span>
              </button>
              <span className="tv-blindstep-v">{level ? `${level.smallBlind} / ${level.bigBlind}` : '—'}</span>
              <button onClick={() => goLevel(levelIdx + 1)} disabled={levelIdx >= blindLevels.length - 1} aria-label={t('tv.raiseBlinds')}>
                <IconChevron size={22} />
              </button>
            </span>
          )}
          {showTimer && (
            <>
              <button onClick={() => goLevel(levelIdx - 1)} aria-label={t('table.prevLevel')}><span style={{ transform: 'rotate(180deg)', display: 'inline-flex' }}><IconChevron size={22} /></span></button>
              <button onClick={resetLevel} aria-label={t('tv.resetLevel')}><IconReset size={20} /></button>
              <button className="tv-play" onClick={togglePlay} aria-label={running ? t('table.pause') : t('table.play')}>{running ? <IconPause size={30} /> : <IconPlay size={30} />}</button>
              <button onClick={() => goLevel(levelIdx + 1)} aria-label={t('table.nextLevelBtn')}><IconChevron size={22} /></button>
              <span className="tv-timeadj" role="group" aria-label={t('tv.adjustTime')}>
                <button onClick={() => adjustTime(-60)} aria-label={t('tv.minusMinute')}>−1′</button>
                <button onClick={() => adjustTime(60)} aria-label={t('tv.plusMinute')}>+1′</button>
              </span>
              {onBreak ? (
                <button className="tv-txt tv-exit" onClick={cancelBreak}>{t('tv.cancelBreak')}</button>
              ) : (
                <button className="tv-txt" onClick={takeBreak}>☕ {t('tv.takeBreak')}</button>
              )}
            </>
          )}
          <button className="tv-txt" onClick={() => setHandout({ raw: '', mode: 'money' })}>
            💶 {t('tv.handout')}
          </button>
          <button className="tv-txt" onClick={spinRound}>🎲 {t('tv.whoDrinks')}</button>
          {/* Everything that is not the game lives one press away: the row a remote
              walks with the D-pad stays one line, even on a 720p browser. */}
          <button className="tv-txt tv-more-btn" aria-expanded={moreOpen} onClick={() => setMoreOpen((v) => !v)}>
            ⚙ {moreOpen ? t('tv.moreClose') : t('tv.more')}
          </button>
        </div>

        {(moreOpen || arranging) && (<div className="tv-more" role="group" aria-label={t('tv.more')}>
        <div className="tv-group" role="group" aria-label={t('tv.groupShow')}>
          {/* what the right-hand panel shows — same three choices as on the phone */}
          <span className="tv-seg" role="radiogroup" aria-label={t('tv.sideShows')}>
            {(
              [
                ['off', '🪙', t('tv.sideChipsShort')],
                ['on', '🃏', t('tv.sideHandsShort')],
                ['cycle', '🔁', t('tv.sideCycleShort')],
                ['both', '➕', t('tv.sideBothShort')],
              ] as const
            ).map(([v, icon, label]) => (
              <button key={v} role="radio" aria-checked={handsMode === v} className="tv-txt" onClick={() => setHandsMode(v)}>
                {icon} {label}
              </button>
            ))}
          </span>
          <button className="tv-txt" aria-pressed={namesOn} onClick={() => setNamesOn(!namesOn)}>
            👤 {t('tv.names')}
          </button>
          {tvShowPlayers && (
            <button className="tv-txt" aria-pressed={trendOn} onClick={() => setTrendOn(!trendOn)}>
              📈 {t('tv.trend')}
            </button>
          )}
          {/* The phone's cast, answered from the sofa. Only here once the phone has
              actually asked for it — or once this screen has said no, which is what
              keeps the way back on screen. */}
          {(tvShowStartStack || tvStartStackHidden) && (
            <button className="tv-txt" aria-pressed={showStartStack} onClick={toggleStartStack}>
              🃏 {t('tv.castShort')}
            </button>
          )}
          {/* Display size — a laptop standing in for the TV needs everything bigger. */}
          {/* The zoom belongs to the screen it is set on — in the mirror it is the
              TV's, reported, and stepping it here would change nothing on the wall. */}
          {!mirror && <span className="tv-zoom" title={t('tv.displaySize')}>
            <button
              onClick={() => setTvScale(tvScale - TV_SCALE_STEP)}
              disabled={tvScale <= TV_SCALE_MIN}
              aria-label={`${t('tv.displaySize')} −`}
            >
              A<sup>−</sup>
            </button>
            <span className="tv-zoom-v">{Math.round(tvScale * 100)}%</span>
            <button
              onClick={() => setTvScale(tvScale + TV_SCALE_STEP)}
              disabled={tvScale >= TV_SCALE_MAX}
              aria-label={`${t('tv.displaySize')} +`}
            >
              A<sup>+</sup>
            </button>
          </span>}
        </div>

        <div className="tv-group" role="group" aria-label={t('tv.groupScreen')}>
          {arranging ? (
            <>
              <button className="tv-txt tv-arrange-btn" onClick={resetLayout} disabled={isDefaultTvLayout(layout) && !state.settings.tvLayoutOwn && musicPos === 'right'}>
                {t('tv.resetLayout')}
              </button>
              <button className="tv-txt tv-arrange-done tv-arrange-btn" onClick={() => setArranging(false)}>
                ✓ {t('tv.arrangeDone')}
              </button>
            </>
          ) : (
            <>
              {/* the same switch as over the players on the phone; a paired screen shows what the phone says */}
              {!(isTv && paired) && chip3dSupported() && wallHolds(state.ledger.length) && (
                <button className="tv-txt" aria-pressed={!!liveTable} onClick={() => dispatch({ type: 'UPDATE_SETTINGS', patch: { liveTable: !liveTable } })}>
                  ♠ {t('tv.fx.table3d')}
                </button>
              )}
              {/* the 3D table finds its own place: there are no panels to move */}
              {!liveWall && <button className="tv-txt" onClick={() => setArranging(true)}>⠿ {t('tv.arrange')}</button>}
            </>
          )}
          {pairQr && <button className="tv-txt" onClick={() => setShowQr(true)}>📱 {t('tv.showQr')}</button>}
          {/* Spotify's song as a bubble on top: connect once on this screen */}
          {spotifyLoginPossible() &&
            (spotifyOn ? (
              <>
                <button className="tv-txt" aria-pressed={spotifyShow} onClick={() => setSpotifyShow(!spotifyShow)}>
                  🎵 Spotify
                </button>
                <button className="tv-txt" onClick={spotifyDisconnect} aria-label={t('tv.spotifyDisconnect')} title={t('tv.spotifyDisconnect')}>
                  ⏏
                </button>
              </>
            ) : (
              <button className="tv-txt" onClick={() => void startSpotifyLogin()}>🎵 {t('tv.spotifyConnect')}</button>
            ))}
          {/* The phone sets the language while it drives the screen, so the switch
              is only offered to a screen running on its own. */}
          {!paired && (
            <span className="tv-seg" role="radiogroup" aria-label={t('tv.toggleLanguage')}>
              {(['de', 'en'] as const).map((l) => (
                <button
                  key={l}
                  role="radio"
                  aria-checked={(state.settings.language ?? 'de') === l}
                  className="tv-txt"
                  onClick={() => dispatch({ type: 'UPDATE_SETTINGS', patch: { language: l } })}
                >
                  {l.toUpperCase()}
                </button>
              ))}
            </span>
          )}
          {/* The two things a TV browser has no keyboard for. */}
          {canFullscreen && (
            <button className="tv-txt tv-full" onClick={toggleFullscreen}>
              {isFull ? `⤡ ${t('tv.exitFullscreen')}` : `⛶ ${t('tv.fullscreen')}`}
            </button>
          )}
          {iosNeedsHomeScreen && <span className="tv-build">{t('tv.iosFullscreen')}</span>}
          <button className="tv-txt" onClick={reloadTv} aria-label={t('tv.refresh')}>
            ⟳ {t('tv.refresh')}
          </button>
          {/* The commit on the screen, next to the button that changes it: the
              difference between "the fix is not working" and "the fix is not on
              this screen yet". */}
          {/* …and the pixels this browser actually paints: a 4K panel showing
              "1920×1080" is a browser rendering at 1080p and the TV upscaling it. */}
          <span className="tv-build" title={t('tv.build')}>
            {__BUILD_ID__} · {t('tv.resPainted', { w: String(Math.round(win.w * (window.devicePixelRatio || 1))), h: String(Math.round(win.h * (window.devicePixelRatio || 1))) })}
            {Math.round(win.h * (window.devicePixelRatio || 1)) >= 2000 ? ' · 4K ✓' : ''}
          </span>
          <button className="tv-txt tv-exit" onClick={onClose}>✕ {deviceIsTv ? t('tv.exitTv') : t('tv.exit')}</button>
        </div>
        <div className="tv-keyhint">{t('tv.keyHint')}</div>
        </div>)}
      </div>
      </Dock>

      {/* pairing QR on demand */}
      {showQr && pairQr && (
        <div className="tv-overlay" onClick={() => setShowQr(false)}>
          <div className="tv-overlay-label">{t('tv.controlFromPhone')}</div>
          <img className="tv-qr-big" src={pairQr} alt="" />
          {liveSessionCode && (
            <div className="tv-pair-code">
              {liveSessionCode.split('').map((c, i) => (
                <span className="tv-pair-digit" key={i}>{c}</span>
              ))}
            </div>
          )}
          <div className="tv-qr-url">{pairUrl}</div>
          <div className="tv-overlay-hint">{t('tv.tapToDismiss')}</div>
        </div>
      )}

      {/* starting-stack overlay — cast from the phone (Table → Starting stack → Show on TV) */}
      {showStartStack && castStack.denomsUsed.length > 0 && (
        <div className="tv-overlay tv-startstack" onClick={hideStartStack}>
          <div className="tv-overlay-label">
            {Math.abs(castAmount - buyIn) < 0.005 ? t('table.startingStack') : t('table.handoutTitle')}
          </div>
          {/* The real pile per denomination, not one chip and a number: the phone's
              chip-mix slider moves these stacks, and the big screen shows the chips
              arriving and leaving as it is dragged. */}
          <div className="tv-startstack-grid">
            <ChipStackViz
              denoms={castStack.denomsUsed}
              counts={castStack.counts}
              surface="tv"
              maxChipSize={tvChipSize}
            />
          </div>
          <div className="tv-startstack-total">
            {t('chips.pieces', { n: castStack.chipCount })} · {t('chips.face', { n: num(castStack.totalValue) })} · {money(castAmount, currency)}
          </div>
          <div className="tv-overlay-hint">{t('tv.tapToDismiss')}</div>
        </div>
      )}

      {/* quick buy-in: type an amount, see the chips to hand over */}
      {handout && (
        <div className="tv-overlay tv-handout">
          <div className="tv-overlay-label">{t('tv.handoutTitle')}</div>
          <div className="tv-handout-body">
            <div className="tv-handout-pad">
              <div className="tv-handout-modes">
                <button
                  className={handout.mode === 'money' ? 'on' : ''}
                  onClick={() => setHandout((h) => (h ? { ...h, mode: 'money' } : h))}
                >
                  {currency} {t('tv.handoutMoney')}
                </button>
                <button
                  className={handout.mode === 'chips' ? 'on' : ''}
                  onClick={() => setHandout((h) => (h ? { ...h, mode: 'chips' } : h))}
                >
                  {t('tv.handoutChips')}
                </button>
              </div>
              <div className="tv-handout-amt">
                {/* the raw keystrokes, not a formatted value: a number that reflows
                    its thousands separators under the finger is impossible to type */}
                <b>
                  {handout.mode === 'money' && <span className="tv-handout-cur">{currency}</span>}
                  {handout.raw || '0'}
                </b>
                <small>
                  {/* the same amount in the OTHER unit — repeating the one just typed
                      says nothing */}
                  {handout.mode === 'money'
                    ? t('chips.face', { n: num(handoutResult?.targetValue ?? 0) })
                    : t('tv.handoutWorth', { amount: money(handoutMoney, currency) })}
                </small>
              </div>
              <div className="tv-handout-quick">
                {handoutQuick.map((a) => (
                  <button key={a} onClick={() => setHandout({ mode: 'money', raw: String(a) })}>
                    {money(a, currency)}
                  </button>
                ))}
              </div>
              <div className="tv-handout-keys">
                {['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', 'del'].map((k) => (
                  <button
                    key={k}
                    className={k === 'del' ? 'tv-handout-del' : undefined}
                    disabled={k === '.' && handout.mode === 'chips'}
                    onClick={() => handoutKey(k)}
                  >
                    {k === 'del' ? '⌫' : k}
                  </button>
                ))}
              </div>
            </div>
            <div className="tv-handout-chips">
              {handoutResult && handoutResult.denomsUsed.length > 0 ? (
                <>
                  <ChipStackViz
                    denoms={handoutResult.denomsUsed}
                    counts={handoutResult.counts}
                    surface="tv"
                    maxChipSize={tvChipSize}
                  />
                  <div className="tv-startstack-total">
                    {t('chips.pieces', { n: handoutResult.chipCount })} · {t('chips.face', { n: num(handoutResult.totalValue) })} ·{' '}
                    {money(handoutResult.totalValue * unitValue, currency)}
                  </div>
                  {/* Which blinds these chips are for. It reads as a detail and it is
                      the answer to the only question this panel can get wrong — the
                      spread depends entirely on the level, and there was no way to see
                      from the sofa which level it had used. */}
                  {handoutBlind && (
                    <div className="tv-handout-for">
                      {t('tv.handoutFor', { blind: `${num(handoutBlind.smallBlind)}/${num(handoutBlind.bigBlind)}` })}
                    </div>
                  )}
                  {/* The inventory really can run out mid-night; saying so beats
                      handing over a stack that is quietly short. */}
                  {!handoutResult.exact && handoutResult.totalValue < handoutResult.targetValue && (
                    <div className="tv-handout-short">
                      {t('tv.handoutShort', {
                        amount: money((handoutResult.targetValue - handoutResult.totalValue) * unitValue, currency),
                      })}
                    </div>
                  )}
                </>
              ) : (
                <div className="tv-handout-empty">{t('tv.handoutNothing')}</div>
              )}
            </div>
          </div>
          <button className="tv-txt tv-handout-close" onClick={() => setHandout(null)}>
            ✓ {t('tv.arrangeDone')}
          </button>
        </div>
      )}

      {/* who-buys spinner overlay */}
      {spin && (
        <div className="tv-overlay">
          <div className="tv-overlay-label">{t('tv.whoDrinksNext')}</div>
          <div className={`tv-overlay-name ${spin.done ? 'won' : ''}`}>{spin.name}</div>
          {spin.done && spin.penalty && <div className="tv-overlay-penalty">{spin.penalty}</div>}
          {spin.done && <div className="tv-overlay-hint">🍻 {t('tv.youreUp')}</div>}
        </div>
      )}

      {/* elimination flash — a player just busted */}
      {elim && (
        <div className="tv-elim">
          <div className="tv-elim-lead">{t('tv.eliminated')}</div>
          <div className="tv-elim-name">{elim.emoji && <span className="tv-emoji">{elim.emoji}</span>}{elim.name}</div>
          <div className="tv-elim-place">{t('tv.finishPlace', { n: elim.place })}</div>
          <div className="tv-elim-chips" aria-hidden>
            {Array.from({ length: 8 }, (_, i) => (
              <i key={i} style={{ ['--i' as string]: i, background: chipPalette[i % chipPalette.length] } as CSSProperties} />
            ))}
          </div>
        </div>
      )}

      {/* heads-up — the last two, facing each other */}
      {headsUp && !elim && (
        <div className="tv-hu" aria-live="polite">
          <div className="tv-hu-spot" />
          <div className="tv-hu-k">{t('tv.headsUp')}</div>
          <div className="tv-hu-row">
            <span className="tv-hu-p l">{headsUp.a.emoji && <span className="tv-emoji">{headsUp.a.emoji}</span>}{headsUp.a.name}</span>
            <span className="tv-hu-vs">vs</span>
            <span className="tv-hu-p r">{headsUp.b.emoji && <span className="tv-emoji">{headsUp.b.emoji}</span>}{headsUp.b.name}</span>
          </div>
        </div>
      )}

      {/* winner celebration — confetti + champion */}
      {celebrate && winner && (
        <div className="tv-overlay tv-celebrate" onClick={() => setCelebrate(false)}>
          {/* chips raining down, in the colours of the night's own set */}
          <div className="tv-confetti tv-chiprain" aria-hidden>
            {Array.from({ length: gpu === 'lite' ? 26 : 48 }, (_, i) => (
              // scattered, not marching: each chip its own speed and start
              <i
                key={i}
                style={{
                  ['--i' as string]: i,
                  background: chipPalette[i % chipPalette.length],
                  animationDuration: `${2.4 + ((i * 53) % 17) / 10}s`,
                  animationDelay: `-${((i * 37) % 29) / 10}s`,
                } as CSSProperties}
              />
            ))}
          </div>
          <div className="tv-champ-spot" />
          <div className="tv-champ-cup">🏆</div>
          <div className="tv-champ-name">{winner.emoji && <span className="tv-emoji">{winner.emoji}</span>}{winner.name || 'Player'}</div>
          <div className="tv-champ-sub">{t('tv.champion')}</div>
          <div className="tv-overlay-hint">{t('tv.tapToDismiss')}</div>
        </div>
      )}
    </div>
  );

  if (!mirror) return screenEl;
  /* The mirror: the big screen at the TV's own size, shrunk to fit this window.
     `.tv` is `position: fixed`, and the transform on the canvas makes the canvas its
     containing block — so it fills the TV-sized box exactly as it fills the TV. */
  return (
    <div className="tv-mirror" data-dock={dockBelow ? 'below' : 'over'} data-arranging={arranging ? '' : undefined}>
      <div
        className="tv-mirror-stage"
        style={{ width: Math.floor(tvScreen.w * mirrorK), height: Math.floor(tvScreen.h * mirrorK) }}
      >
        <div
          className="tv-mirror-canvas"
          style={{ width: tvScreen.w, height: tvScreen.h, transform: `scale(${mirrorK})` }}
        >
          {screenEl}
        </div>
      </div>
      {/* `tv` for the look (skin, accent, the button styles), re-seated by
          .tv-mirror-dock so it is a strip, not a second full screen. */}
      <div
        ref={setDock}
        className="tv tv-mirror-dock"
        data-tv-skin={effTvSkin}
        data-tv-accent={tvAccent}
        data-idle={idle && !dockBelow ? '' : undefined}
        data-arranging={arranging ? '' : undefined}
        style={{ ...tvTextVars(textScale), ...(accentStyle ?? {}) } as CSSProperties}
      />
    </div>
  );
}
