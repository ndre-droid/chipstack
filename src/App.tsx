import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ScreenStore, StoreProvider, useStore } from './store';
import PlanScreen from './screens/PlanScreen';
import ChipsScreen from './screens/ChipsScreen';
import TableScreen from './screens/TableScreen';
import CashScreen from './screens/CashScreen';
import OptimizerScreen from './screens/OptimizerScreen';
import SettingsScreen from './screens/SettingsScreen';
import BigScreen from './screens/BigScreen';
import { firebaseConfigured } from './lib/firebaseConfig';
import { IconPlan, IconChips, IconTable, IconCash, IconSettings, IconOptimizer } from './components/Icons';
import { useT } from './lib/i18n';
import { useLiveHostSync } from './lib/useLiveHostSync';
import { useTvBgRestore } from './lib/useTvBgRestore';
import { flushLiveSync, queueData } from './lib/liveSyncQueue';
import { useNativeDeepLink, appSchemeUrl, appScanUrl } from './lib/deepLink';
import { matchPlayers, parseScanLink, scanChips, type ScanResult } from './lib/chipScan';
import { receiveShots } from './lib/scanSession';
import { noteComeBack } from './lib/scanPage';
import { runBackHandlers } from './lib/backHandler';
import { isNative } from './lib/platform';
import { warmChip3d } from './lib/chip3d';
import { useVisualViewportHeight } from './lib/viewport';
import { useWindowLayout } from './lib/windowLayout';
import { installDragDismiss } from './lib/dragDismiss';
import GuestView from './screens/GuestView';
import { SupportSlot } from './components/Support';
import ScanArrival from './components/ScanArrival';
import { useNowPlaying } from './lib/nowPlaying';
import type { NowPlaying } from './types';

type Tab = 'plan' | 'chips' | 'table' | 'cash' | 'optimizer';
type View = Tab | 'settings';

const TABS: { id: Tab; key: string; icon: (p: { size?: number }) => React.ReactNode }[] = [
  { id: 'plan', key: 'nav.plan', icon: IconPlan },
  { id: 'chips', key: 'nav.chips', icon: IconChips },
  { id: 'table', key: 'nav.table', icon: IconTable },
  { id: 'cash', key: 'nav.cash', icon: IconCash },
  { id: 'optimizer', key: 'nav.optimizer', icon: IconOptimizer },
];

const VIEWS: View[] = ['plan', 'chips', 'table', 'cash', 'optimizer', 'settings'];
const VIEW_KEY = 'chipstack.view';

/* Built once, at module scope, and NOT rebuilt per render on purpose: a screen that
   is not on top only skips its re-render while the element handed to it stays the
   same object (see ScreenStore). These take no props, so there is nothing to rebuild. */
const SCREENS: Record<View, React.ReactNode> = {
  plan: <PlanScreen />,
  chips: <ChipsScreen />,
  table: <TableScreen />,
  cash: <CashScreen />,
  optimizer: <OptimizerScreen />,
  settings: <SettingsScreen />,
};

// Token ring — matches the app icon: accent tile, ring + centre dot in the on-accent
// colour. Minimal, themeable (follows the active skin's accent).
function LogoMark() {
  return (
    <svg className="logo-mark" viewBox="0 0 24 24" aria-hidden>
      <rect width="24" height="24" rx="7" fill="var(--color-accent)" />
      <circle cx="12" cy="12" r="6.2" fill="none" stroke="var(--color-on-accent)" strokeWidth="1.8" />
      <circle cx="12" cy="12" r="2.1" fill="var(--color-on-accent)" />
    </svg>
  );
}

// Captured once at load (before React), so it survives StrictMode's double-mount
// even after the effect strips the URL — a phone opening the TV's QR pairs reliably.
const initialTvCode: string | null = (() => {
  try {
    const c = new URLSearchParams(window.location.search).get('tv');
    return c && /^\d{4}$/.test(c) ? c : null;
  } catch {
    return null;
  }
})();

/** `?scan=…`: stacks that were counted on the page in Claude and are on their way here.
 *  Read once, like the TV code above; the raw link is kept for handing it to the app. */
const initialScanUrl = typeof window === 'undefined' ? '' : window.location.href;
const initialScan: ScanResult[] | null = parseScanLink(initialScanUrl);

/* `?screen=tv` (or a plain `#tv`): THIS device is the big screen.
   Opening that one URL on an iPad, a laptop or a TV browser boots straight into
   TV mode — no onboarding wizard first, no three taps through the phone app to
   find the "Use this device as the TV" pill. Read before React so the very first
   paint is already the big screen, and adopted into `deviceIsTv` (which persists)
   so the device stays the TV across reloads. */
const initialBigScreen: boolean = (() => {
  try {
    const u = new URL(window.location.href);
    return u.searchParams.get('screen') === 'tv' || u.hash === '#tv';
  } catch {
    return false;
  }
})();

/** The tab this device was last on — unlocking the phone mid-game should not land
 *  on the planning screen two taps away from the table. */
const storedView = (): Tab | null => {
  try {
    const v = localStorage.getItem(VIEW_KEY);
    return v && v !== 'settings' && VIEWS.includes(v as View) ? (v as Tab) : null;
  } catch {
    return null;
  }
};

export default function App() {
  /* `?crash=1` throws on purpose, so the recovery screen can be SEEN on the device it
     was written for. A phone on the felt and a TV on the wall both have no devtools
     and no way to stage a real crash — the same reason the build stamp exists (see
     vite.config.ts). Costs one query-string read; ships because the thing it proves
     only matters in the hands. */
  if (new URLSearchParams(window.location.search).has('crash')) {
    throw new Error('ChipStack: deliberate crash (?crash=1) — this is the recovery screen.');
  }
  return (
    <StoreProvider>
      <AppShell />
    </StoreProvider>
  );
}

function AppShell() {
  const { state, dispatch } = useStore();
  const [view, setView] = useState<View>(() => storedView() ?? (state.ledger.length > 0 ? 'table' : 'plan'));
  const lastTab = useRef<Tab>(view === 'settings' ? 'plan' : view);
  const { appearance, skin, deviceIsTv, liveSessionCode, liveSessionRole } = state.settings;
  const t = useT();
  useLiveHostSync();
  useTvBgRestore();
  /* The live state, for the effects that must send it without depending on it. */
  const stateRef = useRef(state);
  stateRef.current = state;
  useVisualViewportHeight();
  useWindowLayout();
  useEffect(() => installDragDismiss(), []);
  // the music bubble on the TV: the phone looks at what is playing (Android only)
  const setNowPlaying = useCallback((np: NowPlaying | null) => dispatch({ type: 'NOW_PLAYING_SET', np }), [dispatch]);
  useNowPlaying(!!state.settings.tvNowPlaying, state.nowPlaying, setNowPlaying);

  /* A scanned code no longer means "take over the table". One person is running the
     game and everybody else is a player, so the code asks which one this phone is —
     otherwise every guest who scanned the TV became a second host. */
  const [pendingCode, setPendingCode] = useState<string | null>(initialTvCode);
  /* Carries the `?screen=tv` boot until the store has it; cleared by the effect
     below, so leaving TV mode later is not re-entered on the next render. */
  const [bootBigScreen, setBootBigScreen] = useState(initialBigScreen);
  const asTv = deviceIsTv || bootBigScreen;
  const connectAsHost = (code: string) =>
    dispatch({ type: 'UPDATE_SETTINGS', patch: { liveSessionCode: code, liveSessionRole: 'host', deviceIsTv: false } });
  const connectAsGuest = (code: string) =>
    dispatch({ type: 'UPDATE_SETTINGS', patch: { liveSessionCode: code, liveSessionRole: 'guest', deviceIsTv: false } });
  /** a photo count that came in as a link and is not in the table yet */
  const [scanIn, setScanIn] = useState<ScanResult[] | null>(initialScan);
  // Native app: opened via chipstack://tv/NNNN or chipstack://scan/… (or the https App Link).
  useNativeDeepLink(setPendingCode, setScanIn);

  // On the WEB, a phone that scanned the QR can hand off into the installed app.
  const isAndroidWeb = typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent);
  const [openAppBar, setOpenAppBar] = useState(!!initialTvCode && isAndroidWeb);
  const [toast, setToast] = useState<string | null>(null);

  const HEADER_SUB: Record<View, string> = {
    plan: t('header.plan'),
    chips: t('header.chips'),
    table: t('header.table'),
    cash: t('header.cash'),
    optimizer: t('header.optimizer'),
    settings: t('header.settings'),
  };

  // Deep link from the TV's QR: `?tv=NNNN` connects this phone as the host of
  // that session (the TV already created the doc), then strips the param so a
  // reload doesn't re-trigger it. Runs once on load.
  useEffect(() => {
    if (!initialTvCode && !initialScan) return;
    const url = window.location.origin + window.location.pathname + window.location.hash;
    window.history.replaceState(null, '', url);
  }, []);

  /* Adopt `?screen=tv` / `#tv` into the persisted flag, then take it out of the
     address bar: the device stays the big screen across reloads, and "Exit TV" is
     not undone by the next refresh re-reading the same URL. `bootBigScreen` is
     what carries the very first render, before the store has been told. */
  useEffect(() => {
    if (!bootBigScreen) return;
    if (!deviceIsTv) dispatch({ type: 'UPDATE_SETTINGS', patch: { deviceIsTv: true } });
    setBootBigScreen(false);
    try {
      window.history.replaceState(null, '', window.location.origin + window.location.pathname);
    } catch {
      /* a browser that refuses the rewrite still has the flag */
    }
  }, [bootBigScreen, deviceIsTv, dispatch]);

  /* One design, light or dark (dark by default). The phone no longer has skins;
     the TV keeps its own (phase 2), set on the .tv element, not on <html>. */
  useEffect(() => {
    const root = document.documentElement;
    // Three styles: Filz & Gold (light/dark), Casino Felt and Sci-Fi (both dark).
    const styled = skin === 'scifi' || skin === 'casino';
    if (styled) root.setAttribute('data-skin', skin);
    else root.removeAttribute('data-skin');
    root.setAttribute('data-theme', styled ? 'dark' : (appearance ?? 'dark'));
    /* The browser paints Android's status bar in `theme-color`; take it from the
       background that is actually on screen. */
    const meta = document.querySelector('meta[name="theme-color"]');
    const bg = getComputedStyle(root).getPropertyValue('--color-bg').trim();
    if (meta && bg) meta.setAttribute('content', bg);
  }, [appearance, skin]);

  /* The renderer and the chip model are code-split, so the first screen would
     otherwise wait on a download before it could draw a chip. Started at boot, on
     idle — see warmChip3d. */
  const chipStyle = state.settings.chipStyle;
  useEffect(() => {
    if (chipStyle === 'render3d') warmChip3d();
  }, [chipStyle]);

  /* Keep <html lang> honest: it drives how a screen reader pronounces the page and
     how the browser hyphenates it, and the app ships German text under lang="en"
     otherwise. */
  useEffect(() => {
    document.documentElement.lang = state.settings.language ?? 'en';
  }, [state.settings.language]);

  /* Every screen stays mounted once it has been opened, so switching tabs no longer
     throws away what you were doing — a half-open disclosure, the pins in the
     fine-tune editor, an inline editor mid-edit. `display:none` does drop the
     scroll offset, so it is saved and restored by hand here. */
  const [visited, setVisited] = useState<View[]>([view]);
  const scrollRefs = useRef<Partial<Record<View, HTMLElement | null>>>({});

  /* Where each screen's side column renders, once the element exists. Held in
     state rather than a ref because a portal target has to be known during a
     render to be used in one, and the element is not there on the first pass —
     a ref would leave the column empty until something else happened to
     re-render. Written through an identity check, so the ref callback settles
     after exactly one extra render per screen and never loops. */
  const [supportSlots, setSupportSlots] = useState<Partial<Record<View, HTMLElement | null>>>({});
  /* One callback per screen, kept for the life of the app. An inline arrow here is
     an infinite loop and not a subtle one: React detaches a ref whose identity
     changed and re-attaches the new one, so a fresh arrow every render means
     null -> element -> render -> null -> element, which is exactly the "Maximum
     update depth exceeded" this first shipped as. */
  const slotRefs = useRef<Partial<Record<View, (el: HTMLElement | null) => void>>>({});
  const slotRef = (v: View) => {
    const made = slotRefs.current[v];
    if (made) return made;
    const fn = (el: HTMLElement | null) =>
      setSupportSlots((prev) => (prev[v] === el ? prev : { ...prev, [v]: el }));
    slotRefs.current[v] = fn;
    return fn;
  };
  const scrollTops = useRef<Partial<Record<View, number>>>({});

  // Recorded as it happens, NOT when the tab changes: `display: none` has already
  // zeroed scrollTop by the time an effect could read it back.
  const rememberScroll = (v: View, el: HTMLElement) => {
    scrollTops.current[v] = el.scrollTop;
  };

  useLayoutEffect(() => {
    const entering = scrollRefs.current[view];
    if (entering) entering.scrollTop = scrollTops.current[view] ?? 0;
  }, [view]);

  const go = useCallback((next: View) => {
    setVisited((v) => (v.includes(next) ? v : [...v, next]));
    setView(next);
    if (next !== 'settings') {
      lastTab.current = next;
      try {
        localStorage.setItem(VIEW_KEY, next);
      } catch {
        /* private mode — the tab just won't be remembered */
      }
    }
  }, []);

  /* Put a count that came in as a link in front of the host: matched to the people at
     the table, open in the photo round, one tap away from the TV — but not written to
     the ledger behind their back. */
  const seated = state.ledger.filter((p) => !p.out && !(p.cashOut > 0));
  const takeScan = () => {
    if (!scanIn) return;
    const ids = matchPlayers(scanIn, seated);
    receiveShots(scanIn.flatMap((r, i) => (ids[i] ? [{ id: ids[i], stacks: r.stacks }] : [])));
    noteComeBack();
    setScanIn(null);
    go('table');
  };
  /* On an Android browser the link has only come half way: the table lives in the app. */
  const handScanOver = isAndroidWeb && !isNative();
  const takeScanRef = useRef(takeScan);
  takeScanRef.current = takeScan;
  const scanCanLand = !!scanIn && seated.length > 0 && !handScanOver;
  useEffect(() => {
    if (scanCanLand) takeScanRef.current();
  }, [scanCanLand]);

  const toSettings = () => go(view === 'settings' ? lastTab.current : 'settings');
  const goTab = (tab: Tab) => go(tab);

  /* ---------------------------------------------------------------
     Android back button. Order: close whatever is on top (sheets and
     dialogs register themselves via useBackHandler), then leave the
     settings screen, then press again to exit. Without this, back
     closed the whole app from anywhere — including with a sheet open.
     --------------------------------------------------------------- */
  const exitArmed = useRef(0);
  const onBack = useCallback((): 'handled' | 'exit' => {
    if (runBackHandlers()) return 'handled';
    if (view === 'settings') {
      go(lastTab.current);
      return 'handled';
    }
    if (Date.now() - exitArmed.current < 2500) return 'exit';
    exitArmed.current = Date.now();
    setToast(t('app.backAgainToExit'));
    window.setTimeout(() => setToast(null), 2500);
    return 'handled';
  }, [view, go, t]);

  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;

  useEffect(() => {
    if (isNative()) {
      let remove: (() => void) | undefined;
      import('@capacitor/app')
        .then(({ App: CapApp }) =>
          CapApp.addListener('backButton', () => {
            if (onBackRef.current() === 'exit') void CapApp.exitApp();
          }),
        )
        .then((handle) => {
          remove = () => void handle.remove();
        })
        .catch(() => {
          /* not running natively after all */
        });
      return () => remove?.();
    }
    // Web / installed PWA: keep one spare history entry to consume. When nothing
    // wants the press we let it through, and the NEXT press really does leave.
    const guard = { chipstack: true };
    window.history.pushState(guard, '');
    const onPop = () => {
      if (onBackRef.current() !== 'exit') window.history.pushState(guard, '');
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  /* Scanning the code again while this phone is ALREADY the host of it: the chooser
     further down is skipped (nothing to choose), and re-dispatching the same settings is a
     no-op — so the state signature never changes, the host-sync effect never fires,
     and the one recovery the user is told to reach for did literally nothing. It is
     also exactly when it is reached for: the big screen is stale. Send the table. */
  useEffect(() => {
    if (!pendingCode || !firebaseConfigured) return;
    if (liveSessionCode !== pendingCode || liveSessionRole !== 'host') return;
    queueData(pendingCode, () => stateRef.current);
    flushLiveSync();
    setPendingCode(null);
  }, [pendingCode, liveSessionCode, liveSessionRole]);

  /* This phone belongs to somebody who is just playing: their own read-only view of
     the table, and the one thing they can do — put their name in. */
  /* The active-tab pill is one element that glides to the active icon — along the
     bottom bar on a phone, down the rail on an unfolded Fold. Measured, so it
     follows whatever the layout puts where. */
  const navRef = useRef<HTMLElement | null>(null);
  const indicatorRef = useRef<HTMLSpanElement | null>(null);
  useLayoutEffect(() => {
    const place = () => {
      const nav = navRef.current;
      const ind = indicatorRef.current;
      if (!nav || !ind) return;
      const tab = view === 'settings' ? lastTab.current : view;
      const idx = TABS.findIndex((x) => x.id === tab);
      const icon = nav.querySelectorAll('.nav-item')[idx]?.querySelector('svg');
      if (!icon) return;
      const n = nav.getBoundingClientRect();
      const r = icon.getBoundingClientRect();
      ind.style.setProperty('--ix', `${r.left + r.width / 2 - n.left - nav.clientLeft}px`);
      ind.style.setProperty('--iy', `${r.top + r.height / 2 - n.top - nav.clientTop}px`);
    };
    place();
    window.addEventListener('resize', place);
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(place) : null;
    if (ro && navRef.current) ro.observe(navRef.current);
    return () => {
      window.removeEventListener('resize', place);
      ro?.disconnect();
    };
  }, [view]);

  if (liveSessionRole === 'guest' && liveSessionCode && !asTv) {
    return (
      <GuestView
        onLeave={() =>
          dispatch({ type: 'UPDATE_SETTINGS', patch: { liveSessionRole: null, liveSessionCode: null } })
        }
      />
    );
  }

  if (pendingCode && liveSessionCode !== pendingCode && !asTv) {
    return (
      <RoleChoice
        code={pendingCode}
        onHost={() => {
          connectAsHost(pendingCode);
          setPendingCode(null);
        }}
        onGuest={() => {
          connectAsGuest(pendingCode);
          setPendingCode(null);
        }}
        onCancel={() => setPendingCode(null)}
      />
    );
  }

  // This device is the designated TV: boot straight into the big screen. Exiting
  // clears the flag (and any live session) and returns to the normal phone app.
  if (asTv) {
    return (
      <BigScreen
        onClose={() => {
          // The pairing code is public and guessable, so the document goes when the
          // big screen does instead of lingering until the TTL sweep finds it.
          const code = liveSessionRole === 'tv' ? liveSessionCode : null;
          if (code && firebaseConfigured) {
            import('./lib/liveSession')
              .then(({ endSession }) => endSession(code))
              .catch(() => {
                /* offline — the TTL policy cleans it up */
              });
          }
          dispatch({ type: 'UPDATE_SETTINGS', patch: { deviceIsTv: false, liveSessionRole: null, liveSessionCode: null } });
        }}
      />
    );
  }

  return (
    <div className="app">
      {openAppBar && initialTvCode && (
        <div className="openapp-banner">
          <span className="openapp-txt">{t('app.openInApp')}</span>
          <a className="btn btn-primary btn-sm" href={appSchemeUrl(initialTvCode)}>{t('app.openApp')}</a>
          <button className="openapp-x" onClick={() => setOpenAppBar(false)} aria-label={t('app.stayWeb')}>×</button>
        </div>
      )}
      <header className="app-header">
        <LogoMark />
        <span className="wordmark">
          Chip<b>Stack</b>
        </span>
        <span className="header-sub">{HEADER_SUB[view]}</span>
        <button
          className={`header-gear ${view === 'settings' ? 'on' : ''}`}
          onClick={toSettings}
          aria-label={t('header.settings')}
          aria-pressed={view === 'settings'}
        >
          <IconSettings size={19} />
        </button>
      </header>

      {visited.map((v) => (
        <main
          key={v}
          className={`screen ${v === view ? 'is-active' : ''}`}
          ref={(el) => {
            scrollRefs.current[v] = el;
          }}
          onScroll={(e) => rememberScroll(v, e.currentTarget)}
          aria-hidden={v !== view}
        >
          {/* Always wrapped, never conditionally — swapping the element type here
              would remount the screen and throw away exactly what keeping it mounted
              was for. See ScreenStore. */}
          <SupportSlot.Provider value={supportSlots[v] ?? null}>
            <ScreenStore live={v === view}>{SCREENS[v]}</ScreenStore>
          </SupportSlot.Provider>
          {/* The side column this screen's `<Support>` renders into on a window wide
              enough for one. Empty on a phone, and an empty aside takes no space
              (`:empty`), so this costs the phone nothing. See components/Support.tsx. */}
          <aside className="screen-support" ref={slotRef(v)} />
        </main>
      ))}

      {scanIn && !scanCanLand && (
        <ScanArrival
          results={scanIn}
          chips={scanChips(state.denominations)}
          appUrl={handScanOver ? appScanUrl(initialScanUrl) : null}
          onHere={seated.length > 0 ? takeScan : undefined}
          onClose={() => setScanIn(null)}
        />
      )}

      {toast && <div className="snackbar app-toast">{toast}</div>}

      {/* The tabs, plus the two pieces the RAIL needs and the bottom bar does not.
          On a phone they are `display: none` and the header carries the mark and the
          gear as it always has; once the window is wide the rail takes both — a
          column with a job at each end instead of four items and a long empty
          strip — and the header's copies are hidden instead. Two elements, never
          two visible at once; see design/shell.css. */}
      <nav className="bottom-nav" ref={navRef}>
        <span className="rail-logo" aria-hidden>
          <LogoMark />
        </span>
        <span className="rail-fill" aria-hidden />
        <span className={`nav-indicator ${view === 'settings' ? 'is-off' : ''}`} ref={indicatorRef} aria-hidden />
        {TABS.map((tab) => {
          const Icon = tab.icon;
          return (
            <button key={tab.id} className={`nav-item ${view === tab.id ? 'active' : ''}`} onClick={() => goTab(tab.id)}>
              <Icon size={22} />
              {t(tab.key)}
            </button>
          );
        })}
        <span className="rail-fill" aria-hidden />
        <button
          className={`rail-gear ${view === 'settings' ? 'on' : ''}`}
          onClick={toSettings}
          aria-label={t('header.settings')}
          aria-pressed={view === 'settings'}
        >
          <IconSettings size={19} />
        </button>
      </nav>
    </div>
  );
}

/**
 * Which phone is this? Shown once, right after a code is scanned or typed.
 *
 * The old flow made every scanner the host, which is fine for the one person
 * running the night and wrong for the five who are only playing.
 */
function RoleChoice({
  code,
  onHost,
  onGuest,
  onCancel,
}: {
  code: string;
  onHost: () => void;
  onGuest: () => void;
  onCancel: () => void;
}) {
  const t = useT();
  return (
    <div className="onb role-choice">
      <div className="onb-top">
        <span className="onb-step">{t('guest.chooseSub', { code })}</span>
        <div className="spacer" />
        <button className="btn btn-ghost btn-sm" onClick={onCancel}>{t('onboard.skip')}</button>
      </div>
      <div className="onb-body">
        <h2 className="onb-h">{t('guest.choose')}</h2>
        <button className="role-opt" onClick={onGuest}>
          <span className="role-opt-ic">🪑</span>
          <span>
            <b>{t('guest.beGuest')}</b>
            <i>{t('guest.beGuestSub')}</i>
          </span>
        </button>
        <button className="role-opt" onClick={onHost}>
          <span className="role-opt-ic">🎛️</span>
          <span>
            <b>{t('guest.beHost')}</b>
            <i>{t('guest.beHostSub')}</i>
          </span>
        </button>
      </div>
    </div>
  );
}
