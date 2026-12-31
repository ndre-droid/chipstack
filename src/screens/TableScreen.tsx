import { Fragment, memo, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { morph, morphBack } from '../lib/morph';
import { createPortal } from 'react-dom';
import { useStore } from '../store';
import { IconPlay, IconPause, IconReset, IconChevron, IconDice, IconExpand } from '../components/Icons';
import BigScreen from './BigScreen';
import RemoteControl from './RemoteControl';
import ConnectToTv from './ConnectToTv';
import StartingStack from '../components/StartingStack';
import Section from '../components/Section';
/**
 * The big screen's own settings — text size, which panels are shown, the
 * background. Off the boot path, because it carries the whole catalogue of TV
 * backgrounds (32 kB, 9 kB of the gzipped bundle) for a panel that is only ever
 * read on a night when there IS a television in the room, and it sits below the
 * fold of the tab it lives on either way.
 *
 * Lazy rather than conditional: it is still rendered every time, so nothing about
 * when it appears changes — only when its code is fetched, which offline is a
 * read from the service worker's cache.
 */
const TvBroadcast = lazyChunk('tvBroadcast', () => import('../components/TvBroadcast'));
import { lazyChunk } from '../lib/lazyChunk';
import PlayerRoster from '../components/PlayerRoster';
import { TABLE_MAX } from '../lib/tableFit';
import { chip3dSupported } from '../lib/chip3d';
import BlindStepper from '../components/BlindStepper';
import { Toggle } from '../components/Toggle';
import MoneyInput from '../components/MoneyInput';
import { useT } from '../lib/i18n';
import { firebaseConfigured } from '../lib/firebaseConfig';
import { useLocalClock, setLocalClock } from '../lib/localClock';
import { useHostClock } from '../lib/useHostClock';
import { goLevel as clockGoLevel, resetPeriod as clockResetPeriod, secondsLeft, setMinutesPerLevel, togglePlayPause } from '../lib/clockLogic';
import { useWakeLock } from '../lib/useWakeLock';
import { useBackHandler } from '../lib/backHandler';
import ClockFocus from '../components/ClockFocus';
import LevelUpIsland from '../components/LevelUpIsland';
import { startingStackOf } from '../lib/startingStack';
import TableTools from '../components/TableTools';
import JoinRequests from '../components/JoinRequests';
import Support from '../components/Support';
import BreakAt from '../components/BreakAt';
import { haptic } from '../lib/platform';
import {
  askForExactAlerts,
  cancelLevelAlert,
  exactAlertsAllowed,
  levelAlertsAvailable,
  requestLevelAlerts,
  scheduleLevelAlert,
} from '../lib/levelAlert';
import { lateRegState } from '../lib/lateReg';

const fmt = (s: number) => {
  const m = Math.floor(s / 60);
  const sec = s % 60;
  return `${m}:${String(sec).padStart(2, '0')}`;
};

export default function TableScreen() {
  const { state, dispatch } = useStore();
  const t = useT();
  const { blindLevels } = state.session;
  const mins = state.settings.minutesPerLevel;
  // While this phone is hosting a Live Session the TV owns the countdown, so the
  // local timer here would just be a confusing second clock. Hand the whole clock
  // over to the RemoteControl panel, which drives the TV's clock directly.
  const isHost =
    firebaseConfigured && state.settings.liveSessionRole === 'host' && !!state.settings.liveSessionCode;
  const isCash = state.settings.gameMode === 'cash';
  // Cash game with the timer off = no countdown, so the local clock hides. The
  // blinds still move, though — a manual stepper stands in for the clock.
  const showClock = !isHost && (!isCash || state.settings.cashUseTimer);
  const manualBlinds = !isHost && isCash && !state.settings.cashUseTimer;
  const maxIdx = Math.max(0, blindLevels.length - 1);

  /* ONE clock for the whole tab, in both modes: hosting mirrors the TV's clock and
     sends commands, otherwise the phone runs its own. The sticky bar at the top and
     the panels below are two views of the same state — they can't disagree, and the
     local clock survives a tab change because it lives outside React. */
  const local = useLocalClock(mins, maxIdx, !isHost);
  const host = useHostClock(state.settings.liveSessionCode, isHost);
  const clock = isHost ? host.clock : local.clock;
  const seconds = isHost ? secondsLeft(host.clock) : local.seconds;
  const send = isHost ? host.send : setLocalClock;
  const levelIdx = clock.levelIdx;
  const running = clock.running;

  const [tv, setTv] = useState(false);
  const [focus, setFocus] = useState(false);
  /* The time in the strip grows into the table clock: same element name on both
     sides of a view transition, so the browser morphs one into the other. */
  const openFocus = () => morph(() => setFocus(true), document.querySelector('.screen.is-active .ts-time-btn'), 'clock-time');

  /* Scrolled down the roster, the strip folds into a pill at the top — blinds,
     time, play — like an island; tapping the pill brings the page back up. */
  const stripRef = useRef<HTMLDivElement | null>(null);
  const [island, setIsland] = useState(false);
  useEffect(() => {
    const strip = stripRef.current;
    /* In the side column (unfolded Fold) the strip is never an island. The state
       could carry over, though: scrolled on the folded phone, then unfolded, the
       pill stayed a pill in the column — an oval squeezed round the clock, without
       its level and TV button — until the page was scrolled again. */
    if (strip?.closest('.screen-support') && island) setIsland(false);
    const scroller = strip?.closest('.screen') as HTMLElement | null;
    if (!strip || !scroller) return;
    let raf = 0;
    const onScroll = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const inColumn = !!strip.closest('.screen-support');
        setIsland(!inColumn && scroller.scrollTop > 160);
      });
    };
    scroller.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      scroller.removeEventListener('scroll', onScroll);
      cancelAnimationFrame(raf);
    };
  });
  const closeFocus = () => morphBack(() => setFocus(false), () => document.querySelector('.screen.is-active .ts-time-btn'), 'clock-time');
  const [tools, setTools] = useState(false);
  /* Bumped by the big screen's counting button. The round belongs to the roster card
     (it owns the undo offer and the snapshots), so this asks it to open rather than
     growing a second way of counting a table. */
  const [countReq, setCountReq] = useState(0);
  /* Stable on purpose: the roster is memoised because this tab repaints every second
     while the clock runs, and a fresh closure per render would repaint it with the
     clock. See lib/perf notes — the same reason the roster takes `levelIdx` and not
     the clock itself. */
  const backToBigScreen = useCallback(() => setTv(true), []);
  const [alertDenied, setAlertDenied] = useState(false);
  /* Whether the alert will land AT the deadline or merely near it. Undefined until
     asked, so the row says nothing rather than flashing a warning it has not
     checked yet. Re-read when the app comes back to the front, because the only way
     to grant this one is to leave for the system settings and return. */
  const [exactOk, setExactOk] = useState<boolean | undefined>(undefined);
  const [setupOpen, setSetupOpen] = useState(false);

  /* A phone propped up on the table IS the clock when there's no TV, and it went to
     sleep mid-level like any other page. Held only while the countdown runs, so a
     phone left on the Plan tab still dims normally. */
  useWakeLock(running);

  /* The app makes no sound on purpose, and a visual cue only reaches somebody who is
     looking. A notification scheduled at the deadline is the one channel that still
     works with the phone face-down in a pocket — and it survives Android freezing
     the tab, which a JS timer does not. */
  const alerts = state.settings.levelAlerts;
  useEffect(() => {
    if (!alerts || !running || clock.onBreak || !clock.periodEndsAt) {
      void cancelLevelAlert();
      return;
    }
    const upcoming = blindLevels[levelIdx + 1];
    void scheduleLevelAlert(
      clock.periodEndsAt,
      t('alert.levelOver', { n: levelIdx + 1 }),
      upcoming ? t('alert.blindsNow', { blinds: `${upcoming.smallBlind}/${upcoming.bigBlind}` }) : t('alert.lastLevel'),
    );
  }, [alerts, running, clock.onBreak, clock.periodEndsAt, levelIdx, blindLevels, t]);
  useEffect(() => () => void cancelLevelAlert(), []);
  useEffect(() => {
    if (!alerts || !levelAlertsAvailable()) {
      setExactOk(undefined);
      return;
    }
    const read = () => {
      if (document.visibilityState === 'hidden') return;
      void exactAlertsAllowed().then(setExactOk);
    };
    read();
    document.addEventListener('visibilitychange', read);
    return () => document.removeEventListener('visibilitychange', read);
  }, [alerts]);
  // the big screen is a full-screen overlay: back leaves it, it doesn't leave the app
  useBackHandler(tv, () => setTv(false));

  const level = blindLevels[Math.min(levelIdx, blindLevels.length - 1)];
  const next = blindLevels[levelIdx + 1];

  /* The two figures everybody asks for between hands — "how deep are we?" and
     "how many are left?" — used to live only on the big screen. They ride along in
     the sticky bar so the phone answers them without scrolling anywhere. */
  const unit = state.settings.unitValue || 0.01;
  const startCounts = useMemo(() => {
    try {
      return startingStackOf(state.denominations, state.session, unit).counts;
    } catch {
      return null;
    }
  }, [state.denominations, state.session, unit]);
  const inPlay = state.ledger.filter((p) => !p.out);
  const potMoney = isCash
    ? state.ledger.reduce((s, p) => s + (p.buyIn || 0) - (p.cashOut || 0), 0)
    : state.ledger.reduce((s, p) => s + (p.buyIn || 0), 0);
  const lateReg = lateRegState(
    isCash ? 0 : state.settings.lateRegLevels ?? 0,
    levelIdx,
    seconds,
    state.settings.minutesPerLevel,
  );
  const avgBb =
    inPlay.length > 0 && level?.bigBlind
      ? Math.round(Math.max(0, potMoney) / unit / inPlay.length / level.bigBlind)
      : 0;

  // Keep the phone's own clock on the length chosen in Settings. (While hosting the
  // TV holds the length, and the remote pushes changes to it.)
  useEffect(() => {
    if (isHost || local.clock.minutesPerLevel === mins) return;
    setLocalClock(setMinutesPerLevel(local.clock, mins));
  }, [mins, isHost, local.clock]);

  const goLevel = (idx: number) => {
    const clamped = Math.max(0, Math.min(maxIdx, idx));
    send(clockGoLevel(clock, clamped - clock.levelIdx, maxIdx));
  };

  /* Blinds by hand from the table view. Kept stable for the same reason as the callback
     above it: the roster is memoised, and a new closure every second would undo that. */
  const goRef = useRef(goLevel);
  goRef.current = goLevel;
  const atRef = useRef(levelIdx);
  atRef.current = levelIdx;
  const stepBlinds = useCallback((d: number) => goRef.current(atRef.current + d), []);

  const setMins = (v: number) => {
    const n = Math.max(1, Math.min(180, v));
    dispatch({ type: 'UPDATE_SETTINGS', patch: { minutesPerLevel: n } });
    send(setMinutesPerLevel(clock, n));
  };

  // ↺ puts the period back to its full length — a break included, which the old
  // spelling (`setMinutesPerLevel` with the length it already had) could not do.
  const resetPeriod = () => send(clockResetPeriod(clock, state.settings.breakMinutes ?? 5));

  const clockFace = (
    <div className="clock-face">
      <div className="clock-level">{t('table.remoteLevel', { n: levelIdx + 1 })}</div>
      <div className="clock-blinds">
        {level ? `${level.smallBlind} / ${level.bigBlind}` : '—'}
        {level?.ante ? <span className="clock-ante"> · {t('common.ante')} {level.ante}</span> : null}
      </div>
      <div className={`clock-time ${running && seconds <= 30 ? 'urgent' : ''}`}>{fmt(seconds)}</div>
      <div className="clock-next">
        {next ? t('tv.next', { blinds: `${next.smallBlind} / ${next.bigBlind}` }) : t('tv.finalLevel')}
      </div>
    </div>
  );

  /* The bar that stays put while you scroll the roster. During a game the clock is
     the one thing you keep glancing at, and it used to scroll off the top behind
     three cards of setup. Play/pause is right here too, so putting the blinds up
     never means hunting for the clock card. */
  const showSticky = !manualBlinds && (!isCash || state.settings.cashUseTimer);

  /* The table one can touch, if it is switched on (Settings.liveTable). Then the players come
     first: whoever opens this tab wants the table, before the night to sit people down and
     during it for everything else. Off, this tab is what it always was, in the old order.

     It wants every pixel of an open Fold, too. The side column is there for the clock;
     without one it held a single folded line, and the table was drawn small beside a strip of
     nothing. The list has a phone's width either way and keeps it. */
  const [noTable, setNoTable] = useState(false);
  const tableView = !noTable && !!state.settings.liveTable && state.ledger.length <= TABLE_MAX && chip3dSupported();
  const dropTable = useCallback(() => setNoTable(true), []);
  const columnStack = showSticky || !tableView;
  const page: Record<string, React.ReactNode> = {
    /* Connect to the TV — type the code the TV shows, right here on the Table tab */
    tv: <ConnectToTv />,
    /* The stack everyone gets for the buy-in. On a landscape Fold it joins the clock in the
       side column, so the page opens on the players. */
    stack: columnStack ? (
      <Support name="stack" wideOnly>
        <StartingStack levelIdx={levelIdx} />
      </Support>
    ) : (
      <StartingStack levelIdx={levelIdx} />
    ),
    /* Anybody who scanned the code on the TV and typed their own name. */
    join: <JoinRequests />,
    /* Everyone at the table: joining, rebuys, stack counts, cash-outs. */
    roster: (
      <PlayerRoster
        levelIdx={levelIdx}
        countRequest={countReq}
        onCountClosed={backToBigScreen}
        onLevel={manualBlinds ? stepBlinds : undefined}
        noTable={noTable}
        onNoTable={dropTable}
      />
    ),
  };

  return (
    <div className={`table-screen${showSticky ? ' has-clockbar' : ''}`} data-hosting={isHost ? '' : undefined}>
      {/* The clock. On a phone it is a strip stuck to the top of the page, which is
          the most a 412px column can give it. On a window with a side column it
          moves there and stands up: the level and the blinds, the time at the size
          you can read across a table, and the two buttons the night is actually run
          from. Same element, same state, same sticky behaviour — it simply stops
          being a strip. See components/Support.tsx. */}
      {showSticky && (
        <Support name="table">
        <div
          className={`table-sticky ${island ? 'is-island' : ''}`}
          ref={stripRef}
          onClick={(e) => {
            if (!island || (e.target as HTMLElement).closest('button')) return;
            (stripRef.current?.closest('.screen') as HTMLElement | null)?.scrollTo({ top: 0, behavior: 'smooth' });
          }}
        >
          <div className="ts-main">
            <span className="ts-level">
              {clock.onBreak ? t('tv.break') : `${t('plan.level')} ${levelIdx + 1}`}
            </span>
            <span className="ts-blinds">{level ? `${level.smallBlind} / ${level.bigBlind}` : '—'}</span>
          </div>
          <div className="spacer" />
          {lateReg.enabled && (
            <span className={`ts-latereg ${lateReg.open ? '' : 'closed'}`}>
              {!lateReg.open
                ? t('table.lateRegClosed')
                : lateReg.lastLevel
                  ? t('table.lateRegLast')
                  : t('table.lateRegOpen', { mins: lateReg.minutesLeft ?? 0 })}
            </span>
          )}
          {inPlay.length > 0 && (
            <span className="ts-stats">
              {avgBb > 0 && <span>{t('table.avgBb', { n: avgBb })}</span>}
              <span>{t('table.left', { n: inPlay.length })}</span>
            </span>
          )}
          <button
            className={`ts-time ts-time-btn ${running && seconds <= 30 ? 'urgent' : ''}`}
            onClick={openFocus}
            aria-label={t('table.focusMode')}
          >
            {fmt(seconds)}
          </button>
          {/* `display: contents` on a phone, so the two buttons stay where they have
              always been in the strip; a real row only in the side column, where the
              strip is a column and they would otherwise stack. */}
          <div className="ts-actions">
            <button
              className="ts-play"
              onClick={() => send(togglePlayPause(clock))}
              aria-label={running ? t('table.pause') : t('table.play')}
            >
              {running ? <IconPause size={17} /> : <IconPlay size={17} />}
            </button>
            {/* Back onto the stand. The night is a loop — the phone stands on the
                table showing the big screen, gets picked up for a rebuy or a
                counting round, and goes back — and the way back used to be a card
                down the page. Here it is next to the clock, so both halves of that
                loop are one tap. */}
            <button
              className="ts-tv"
              onClick={() => setTv(true)}
              aria-label={t('table.bigScreenShort')}
            >
              <IconExpand size={16} />
            </button>
          </div>
        </div>
        </Support>
      )}

      <>
            {/* With the table on: a TV that IS connected is one line of status and stays on
                top, the way to one stands below. Keyed, so moving them moves them and nothing
                half typed is lost. */}
            {(!tableView ? ['tv', 'stack', 'join', 'roster'] : isHost ? ['tv', 'join', 'roster', 'stack'] : ['join', 'roster', 'stack', 'tv']).map((part) => (
              <Fragment key={part}>{page[part]}</Fragment>
            ))}
            {/* Side pots and colouring up — the two calculations the table argues about. */}
            <button className="btn btn-ghost btn-block btn-sm tools-btn" onClick={() => setTools(true)}>
              🃏 {t('tools.open')}
            </button>

            {showClock && (
              <Section
                id="table.clock"
                title={t('table.blindClock')}
                hint={t('table.perLevel', { n: mins })}
                summary={t('table.clockSummary', { n: levelIdx + 1, m: mins })}
              >

                <div className="card clock-card">
                  {clockFace}
                  <div className="clock-controls">
                    <button className="icon-btn" onClick={() => goLevel(levelIdx - 1)} aria-label={t('table.prevLevel')}>
                      <span style={{ transform: 'rotate(180deg)', display: 'inline-flex' }}>
                        <IconChevron size={20} />
                      </span>
                    </button>
                    <button className="clock-play" onClick={() => send(togglePlayPause(clock))}>
                      {running ? <IconPause size={26} /> : <IconPlay size={26} />}
                    </button>
                    <button className="icon-btn" onClick={resetPeriod} aria-label={t('table.resetTimer')}>
                      <IconReset size={19} />
                    </button>
                    <button className="icon-btn" onClick={() => goLevel(levelIdx + 1)} aria-label={t('table.nextLevelBtn')}>
                      <IconChevron size={20} />
                    </button>
                    <button className="icon-btn" onClick={() => setTv(true)} aria-label={t('table.bigScreenShort')}>
                      <IconExpand size={18} />
                    </button>
                  </div>

                  {/* Native only — the browser has no way to wake a closed tab at a
                      deadline, so offering the switch there would be a promise the app
                      cannot keep. */}
                  {levelAlertsAvailable() && (
                  <div className="row break-at">
                    <div>
                      <div style={{ fontWeight: 600, fontSize: 'var(--text-label)' }}>{t('table.levelAlert')}</div>
                      <div className="faint" style={{ fontSize: 'var(--text-caption)' }}>
                        {alertDenied
                          ? t('table.levelAlertDenied')
                          : alerts && exactOk === false
                            ? t('table.levelAlertInexact')
                            : t('table.levelAlertHint')}
                      </div>
                      {/* Only once the answer is known and it is "no". Granting this
                          means a trip to the system settings, so it is offered where
                          the consequence is written rather than buried in Settings. */}
                      {alerts && exactOk === false && (
                        <button
                          className="link-btn"
                          onClick={() => void askForExactAlerts().then(setExactOk)}
                        >
                          {t('table.levelAlertExact')}
                        </button>
                      )}
                    </div>
                    <div className="spacer" />
                    <Toggle
                      on={alerts}
                      label={t('table.levelAlert')}
                      onChange={async () => {
                        if (alerts) {
                          dispatch({ type: 'UPDATE_SETTINGS', patch: { levelAlerts: false } });
                          void cancelLevelAlert();
                          return;
                        }
                        const ok = await requestLevelAlerts();
                        setAlertDenied(!ok);
                        if (ok) dispatch({ type: 'UPDATE_SETTINGS', patch: { levelAlerts: true } });
                      }}
                    />
                  </div>
                  )}

                  <BreakAt clock={clock} send={send} />

                  <div className="clock-adjust">
                    <button className="adj10" onClick={() => setMins(mins - 10)}>−10</button>
                    <button className="adj1" onClick={() => setMins(mins - 1)}>−1</button>
                    <div className="mpl-center">
                      <b>{mins}</b>
                      <small>{t('table.minPerLevel')}</small>
                    </div>
                    <button className="adj1" onClick={() => setMins(mins + 1)}>+1</button>
                    <button className="adj10" onClick={() => setMins(mins + 10)}>+10</button>
                  </div>
                </div>
              </Section>
            )}

            {/* on the cloth they stand where they are read: once is enough */}
            {manualBlinds && !(tableView && state.ledger.length > 0) && <BlindStepper levels={blindLevels} levelIdx={levelIdx} onStep={(d) => goLevel(levelIdx + d)} />}

            {/* Hosting a Live Session: this panel drives the TV's clock, blinds and moments. */}
            <RemoteControl clock={host.clock} send={host.send} />

            {/* Everything about the big screen in ONE place: open it, and what it
                shows. It used to be three separate entries down this tab. Still a
                top-level fold, not inside setup — it is reached for DURING a night. */}
            <button className="btn btn-primary btn-block" style={{ marginTop: isHost ? 14 : 0 }} onClick={() => setTv(true)}>
              <IconExpand size={18} /> {t('table.bigScreen')}
            </button>
            <p className="faint" style={{ fontSize: 'var(--text-caption)', textAlign: 'center', margin: '8px 8px 0' }}>
              {isHost ? t('table.hostHint') : t('table.castHint')}
            </p>
            <Section
              id="table.tv"
              icon={<span aria-hidden>📺</span>}
              title={t('table.tvSection')}
              summary={isHost ? t('table.tvConnected') : t('table.tvSummary')}
              defaultOpen={false}
            >
              <Suspense fallback={null}>
                <TvBroadcast embedded />
              </Suspense>
            </Section>

            {/* Everything you set once and stop touching, folded away so the running game
                is what fills the screen. Open by default until anybody has sat down. */}
            <SetupSection open={setupOpen || state.ledger.length === 0} onToggle={() => setSetupOpen((v) => !v)}>
              <GameModeCard />
              <DealerAndSeats />
              {!isCash && (
                <p className="faint" style={{ fontSize: 'var(--text-caption)', textAlign: 'center', marginTop: 6 }}>
                  {t('table.ladderHint')}
                </p>
              )}
            </SetupSection>
      </>

      {tools && <TableTools onClose={() => setTools(false)} />}

      {showClock && (
        <LevelUpIsland
          levelIdx={levelIdx}
          levels={blindLevels}
          denominations={state.denominations}
          startCounts={startCounts}
          players={state.ledger.length || state.session.playerCount}
          colourUp={!isCash}
        />
      )}

      {focus && (
        <ClockFocus
          levelIdx={levelIdx}
          level={level}
          next={next}
          seconds={seconds}
          running={running}
          onBreak={clock.onBreak}
          onToggle={() => send(togglePlayPause(clock))}
          onStep={(d) => goLevel(levelIdx + d)}
          onClose={closeFocus}
          total={mins * 60}
        />
      )}

      {/* Portalled to the body on purpose: this screen animates in with a
          transform, and any transformed ancestor becomes the containing block for
          `position: fixed` — the big screen was then laid out inside the ~470px
          card column instead of filling the window. */}
      {tv &&
        createPortal(
          <BigScreen
            onClose={() => setTv(false)}
            /* Down off the stand, count, back on the stand. The big screen closes so
               the counting round has the whole phone, and `onCountClosed` above puts
               it back the moment the round is done. */
            onCount={() => {
              setTv(false);
              setCountReq((n) => n + 1);
            }}
          />,
          document.body,
        )}
    </div>
  );
}

/** The fold that hides one-time setup once the table is running. */
function SetupSection({ open, onToggle, children }: { open: boolean; onToggle: () => void; children: React.ReactNode }) {
  const t = useT();
  return (
    <>
      {/* Same header as every other fold (components/Section) — this one's open
          state follows the game, so it keeps its own. */}
      <button className="section-label collapsible-head fold-head" onClick={onToggle} aria-expanded={open}>
        <span className="fold-title">⚙️ {t('table.setup')}</span>
        <span className="hint">{t('table.setupHint')}</span>
        <span className={`chevron ${open ? 'rot90' : ''}`} aria-hidden>
          <IconChevron size={16} />
        </span>
      </button>
      {open && <div className="setup-body">{children}</div>}
    </>
  );
}

/** Tournament vs cash game — reshapes the plan, the table and the TV.
 *  Memoised: it takes no props and the tab repaints every second while the clock runs. */
const GameModeCard = memo(function GameModeCard() {
  const { state, dispatch } = useStore();
  const t = useT();
  const isCash = state.settings.gameMode === 'cash';

  return (
    <>
      <div className="section-label">{t('table.gameMode')}</div>
      <div className="card">
        <div className="segmented">
          <button
            className={!isCash ? 'active' : ''}
            onClick={() => dispatch({ type: 'UPDATE_SETTINGS', patch: { gameMode: 'tournament' } })}
          >
            {t('table.tournament')}
          </button>
          <button
            className={isCash ? 'active' : ''}
            onClick={() => dispatch({ type: 'UPDATE_SETTINGS', patch: { gameMode: 'cash' } })}
          >
            {t('table.cashGame')}
          </button>
        </div>
        <p className="faint" style={{ fontSize: 'var(--text-caption)', margin: '10px 2px 0', lineHeight: 1.55 }}>
          {isCash ? t('table.gameModeCashDesc') : t('table.gameModeTournDesc')}
        </p>
        {isCash && (
          <div className="row" style={{ marginTop: 12 }}>
            <div>
              <div style={{ fontWeight: 600, fontSize: 'var(--text-label)' }}>{t('table.cashUseTimer')}</div>
              <div className="faint" style={{ fontSize: 'var(--text-caption)' }}>{t('table.cashUseTimerDesc')}</div>
            </div>
            <div className="spacer" />
            <Toggle
              on={state.settings.cashUseTimer}
              label={t('table.cashUseTimer')}
              onChange={() => dispatch({ type: 'UPDATE_SETTINGS', patch: { cashUseTimer: !state.settings.cashUseTimer } })}
            />
          </div>
        )}
        {!isCash && (
          <>
            <div className="divider" style={{ margin: '12px 0' }} />
            {/* "Can I still buy in?" — asked every night, so the answer gets a
                permanent home on the clock bar and the big screen. */}
            <div className="row">
              <div>
                <div style={{ fontWeight: 600, fontSize: 'var(--text-label)' }}>{t('table.lateReg')}</div>
                <div className="faint" style={{ fontSize: 'var(--text-caption)' }}>
                  {state.settings.lateRegLevels
                    ? t('table.lateRegLevels', { n: state.settings.lateRegLevels })
                    : t('table.lateRegHint')}
                </div>
              </div>
              <div className="spacer" />
              <div className="stepper">
                <button
                  onClick={() =>
                    dispatch({ type: 'UPDATE_SETTINGS', patch: { lateRegLevels: Math.max(0, (state.settings.lateRegLevels ?? 0) - 1) } })
                  }
                >
                  −
                </button>
                <span className="val">{state.settings.lateRegLevels || t('table.lateRegOff')}</span>
                <button
                  onClick={() =>
                    dispatch({
                      type: 'UPDATE_SETTINGS',
                      patch: {
                        lateRegLevels: Math.min(state.session.blindLevels.length, (state.settings.lateRegLevels ?? 0) + 1),
                      },
                    })
                  }
                >
                  +
                </button>
              </div>
            </div>
            <div className="divider" style={{ margin: '12px 0' }} />
            <div className="row">
              <div>
                <div style={{ fontWeight: 600, fontSize: 'var(--text-label)' }}>🎯 {t('table.bounty')}</div>
                <div className="faint" style={{ fontSize: 'var(--text-caption)' }}>{t('table.bountyDesc')}</div>
              </div>
              <div className="spacer" />
              <Toggle
                on={!!state.settings.bountyMode}
                label={t('table.bounty')}
                onChange={() => dispatch({ type: 'UPDATE_SETTINGS', patch: { bountyMode: !state.settings.bountyMode } })}
              />
            </div>
            {state.settings.bountyMode && (
              <div className="row" style={{ marginTop: 10 }}>
                <div style={{ fontWeight: 600, fontSize: 'var(--text-label)' }}>{t('table.bountyAmount')}</div>
                <div className="spacer" />
                <div className="input-affix" style={{ maxWidth: 120 }}>
                  <span className="affix">{state.settings.currency}</span>
                  <MoneyInput
                    value={state.settings.bountyAmount}
                    onCommit={(v) => dispatch({ type: 'UPDATE_SETTINGS', patch: { bountyAmount: Math.max(0, v) } })}
                  />
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </>
  );
});

const SUITS = ['♠', '♥', '♦', '♣'];
const RANKS: Record<number, string> = {
  2: '2', 3: '3', 4: '4', 5: '5', 6: '6', 7: '7', 8: '8', 9: '9', 10: '10',
  11: 'J', 12: 'Q', 13: 'K', 14: 'A',
};

/** Memoised for the same reason as GameModeCard: no props, and the clock ticks. */
const DealerAndSeats = memo(function DealerAndSeats() {
  const { state, dispatch } = useStore();
  const t = useT();
  const { ledger } = state;
  const { playerCount } = state.session;
  const [dealerId, setDealerId] = useState<string | null>(null);
  const [showSeats, setShowSeats] = useState(false);
  const [seats, setSeats] = useState<string[] | null>(null);
  const [cards, setCards] = useState<{ id: string; rank: number; label: string }[] | null>(null);

  const pickDealer = () => {
    if (!ledger.length) return;
    setCards(null);
    setDealerId(ledger[Math.floor(Math.random() * ledger.length)].id);
  };

  /* The way a real table does it: everybody gets a card, highest one deals. Slower
     than a spinner and considerably more fun, because everyone watches their own
     card instead of a wheel. Drawn from ONE deck, so no two players can tie. */
  const drawForButton = () => {
    if (!ledger.length) return;
    const deck: { rank: number; label: string }[] = [];
    for (const suit of SUITS) for (let r = 2; r <= 14; r++) deck.push({ rank: r, label: `${RANKS[r]}${suit}` });
    for (let i = deck.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [deck[i], deck[j]] = [deck[j], deck[i]];
    }
    const drawn = ledger.map((p, i) => ({ id: p.id, ...deck[i] }));
    const top = drawn.reduce((best, d) => (d.rank > best.rank ? d : best), drawn[0]);
    setCards(drawn);
    setDealerId(top.id);
    haptic(16);
  };

  const drawSeats = () => {
    const order = ledger.map((p) => p.id);
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    setSeats(order);
  };

  const nameOf = (id: string) => ledger.find((p) => p.id === id)?.name || 'Player';

  return (
    <>
      <div className="section-label" style={{ marginTop: 18 }}>
        {t('table.dealerButton')}
        <span className="hint">{t('table.spinForButton')}</span>
      </div>
      <div className="card">
        {ledger.length === 0 ? (
          <div>
            <div className="empty" style={{ paddingBottom: 12 }}>{t('table.dealerEmpty')}</div>
            <button className="btn btn-ghost btn-block btn-sm" onClick={() => dispatch({ type: 'LEDGER_ADD_MANY', n: playerCount })}>
              {t('table.addNPlayers', { n: playerCount })}
            </button>
          </div>
        ) : (
          <>
            <div className="dealer-list">
              {ledger.map((p) => (
                <div className={`dealer-row ${dealerId === p.id ? 'is-dealer' : ''}`} key={p.id}>
                  {/* names are edited in the player roster above — read-only here */}
                  <span className="dealer-name">{p.emoji ? `${p.emoji} ` : ''}{p.name || 'Player'}</span>
                  {cards && (
                    <span className={`draw-card ${/[♥♦]/.test(cards.find((c) => c.id === p.id)?.label ?? '') ? 'red' : ''}`}>
                      {cards.find((c) => c.id === p.id)?.label}
                    </span>
                  )}
                  {dealerId === p.id && <span className="seat-badge" style={{ position: 'static' }}>D</span>}
                </div>
              ))}
            </div>
            <button className="btn btn-ghost btn-block btn-sm mt12" onClick={drawForButton}>
              🂠 {cards ? t('table.drawAgain') : t('table.drawCards')}
            </button>
            {cards && dealerId && (
              <p className="faint" style={{ fontSize: 'var(--text-caption)', textAlign: 'center', margin: '8px 0 0' }}>
                {t('table.dealsFirst', { name: nameOf(dealerId) })}
              </p>
            )}
            <button className="btn btn-primary btn-block mt12" onClick={pickDealer}>
              <IconDice size={18} /> {t('table.spin')}
            </button>
            {dealerId && (
              <p style={{ textAlign: 'center', marginTop: 10, marginBottom: 0, fontWeight: 700, color: 'var(--color-accent)' }}>
                {t('table.onTheButton', { name: nameOf(dealerId) })}
              </p>
            )}
          </>
        )}
      </div>

      <button className="mins-toggle" style={{ margin: '2px 2px 8px' }} onClick={() => setShowSeats((v) => !v)} aria-expanded={showSeats}>
        <span>{t('table.seatDraw')}</span>
        <span className={`chevron ${showSeats ? 'rot90' : ''}`}>
          <IconChevron size={16} />
        </span>
      </button>
      {showSeats && (
        <div className="card">
          {ledger.length === 0 ? (
            <div className="empty">{t('table.playersFirst')}</div>
          ) : (
            <>
              <button className="btn btn-ghost btn-block btn-sm" onClick={drawSeats}>
                <IconDice size={16} /> {t('table.drawSeats')}
              </button>
              {seats && (
                <div className="seat-grid">
                  {seats.map((id, i) => (
                    <div className="seat" key={id}>
                      <span className="seat-no">{t('table.seat', { n: i + 1 })}</span>
                      <span className="seat-player">{nameOf(id)}</span>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </>
  );
});
