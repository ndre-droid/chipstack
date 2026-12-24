# ChipStack — Handoff

Short on purpose. This file is the state **now** and the rules that still hold; everything
that happened before 2026-12-24, session by session, is in
[`docs/HANDOFF-ARCHIVE.md`](docs/HANDOFF-ARCHIVE.md) (200 kB — search it, do not read it).

## What it is
Poker home-game app: works out starting stacks from the chips the user really owns
(SLOWPLAY Nash ceramic, 1–5000, 39 mm, solid edges), runs the blind clock, the ledger and
settle-up, a season league, and a **big screen on a 65" LG OLED** next to the table. Cash and
tournament. German/English. Installable PWA plus a sideloaded Android APK (Galaxy Z Fold 8).

| | |
|---|---|
| Repo | https://github.com/ndre-droid/chipstack (public, lowercase) |
| Web app + TV | https://ndre-droid.github.io/chipstack/ — deploys from **`main` only** |
| APK | release tag `android-latest`, workflow "Build Android APK", **manual only** |
| Live sync | Firebase project `chipstack-live`, one Firestore document per 4-digit code |

## State (2026-12-24)
- `main` = `66c96b8` = what Pages serves.
- Branch **`feature/tischansicht-und-fixes`** — built, tested, **not merged**. What is in it:
  - TV, cash without a clock: the players sit **round a poker table** (`components/TvTable.tsx`,
    `lib/tableSeats.ts`, `design/tv-table.css`). Switch "Am Pokertisch / Als Liste" in the TV
    card (`settings.tvSeats`, synced).
  - TV roster: two-line rows and a fitter that **converges**. The old one could swing between
    two sizes for ever and froze the big screen (5 of 98 random tables; now 0 of 98) and cut
    long names (56 of 98; now 0).
  - Chip values and hand ranking side by side work again (the ranking was a 96 px stripe),
    legend shows only the chips in play and sizes them to the room there is.
  - Pairing screen: four big digits when the TV waits for a phone.
  - Phone: compact player rows, one-line TV status, balanced clock pill, no overflow at 360 dp.
  - The phone's own clock **survives a restart** (`lib/localClock.ts`, 12 h limit).
  - Trend line and night awards no longer read a **rebuy** as a win (`TrailPoint.base`).
  - Money fields show and take "6,20"; the last English words in the German UI are gone.
- Before merging: look at it on the real LG and the real Fold. Neither can be done here.

## Decisions that stand — ask before touching any of these
- **Never push to `main`, deploy or build the APK without an explicit yes.** Work on a branch,
  show pictures, then `git merge --ff-only`.
- **No notification listener, ever.** Play Protect blocks the sideloaded APK
  (2026-12-10 and 2026-12-12). The music bubble stays as it is on `main`.
- **Firestore rules are written but not deployed, on purpose** ("niemand wird versuchen den Code
  zu knacken"). Do not deploy them on your own initiative; order of steps in the archive.
- **Silent app.** Sound from the TV takes over the Sonos.
- Never read or print anything under `keystore/`. Changing the key costs one reinstall — the
  user decides.
- `androidScheme` / `hostname` in `capacitor.config.ts` stay pinned: changing them empties the
  app's storage on every phone.
- Turned down, do not offer again: rolling countdown digits, two equal columns on the Fold,
  tabletop/book posture layouts, a crown for the leader, the Sci-Fi radar, a dealing assistant,
  stacks above 100 chips and share-as-image in the optimizer.
- The TV link card stays on the phone. Only the host's phone runs the app during a night.
- Stacks are allowed to be roughly right; **anything that stops the game to count is wrong**.

## Counting stacks with a camera
Built and thrown away twice (OpenCV 31.07., Gemini 01.–02.08., deleted 15.08.2026). The user
asked again on 24.12.2026. Measurements and the plan are in
[`docs/superpowers/specs/2026-12-24-live-stacks.md`](docs/superpowers/specs/2026-12-24-live-stacks.md) —
read that first, and do not bring the old geometry/voting code back.

## Run, check, ship
```bash
npm install
npm run dev            # :5173
npx tsc -b && npm test && npx oxlint
npm run build          # dist/
npm run test:e2e       # Playwright, needs a browser
```
- Feature branch → push → (after a yes) `git merge --ff-only` into `main` → Pages deploys itself.
- APK: `gh workflow run "Build Android APK" --ref <branch>`.
- After a deploy the service worker still shows the old build once — reload twice before judging.

## Traps
- **The TV is Chromium 87** (webOS 22): no container query units, no `:has()`, no `color-mix`
  in anything the TV needs. `useFitRows` and data attributes do that job.
- TV font sizes are written by a fitter in `TvMode.tsx`. Anything that changes a row's height
  while it measures can bring the old endless loop back. The e2e test "every name is whole and
  the list comes to rest" catches the cut names; the loop itself only showed up on a *paired*
  TV (LG user agent, dpr 2) with a mocked `liveSession` chunk — 5 of 98 random tables.
- Never send `undefined` to Firestore (`ignoreUndefinedProperties` stays on; `getDb()` is the
  only place an instance is made).
- `.tv-bg-video` is `z-index: 0`, never −1.
- `lib/clockLogic.ts` is pure and shared: the TV owns the countdown in a live session, the phone
  only sends commands.
- Lists that `migrate()` lets through must be filtered: one malformed record used to black out
  every start.
- A sheet that measures something physical (the chip ruler) is never centred like a dialog.

## Where things are
| Area | Files |
|---|---|
| Big screen | `screens/TvMode.tsx`, `components/Tv*.tsx`, `design/tv*.css`, `lib/tvLayout.ts` |
| Phone tabs | `screens/{Plan,Chips,Table,Cash,Optimizer,Settings}Screen.tsx` |
| Players, stacks | `components/PlayerRoster.tsx`, `CountStack.tsx`, `StackShareRound.tsx`, `ChipRuler.tsx` |
| Chip maths | `lib/distribution.ts`, `chipOptimizer.ts`, `planning.ts`, `stackShare.ts` |
| Money | `lib/settle.ts`, `payouts.ts`, `money.ts`, `leagueStats.ts`, `awards.ts` |
| Live sync | `lib/liveSession.ts`, `liveData.ts`, `useLiveHostSync.ts`, `firebase.ts` |
| Clock | `lib/clockLogic.ts`, `localClock.ts`, `useHostClock.ts` |
| Fold layouts | `lib/windowLayout.ts`, `components/Support.tsx`, `design/shell.css` |
| Text | `lib/i18n.ts` (every key in both languages) |

## Open
1. Merge the branch above, then check on the LG and on the Fold.
2. Signing: move the key into a GitHub secret. Costs one uninstall + reinstall (export a backup
   first), so the user decides when.
3. `targetSdk` 34 → 35 needs an edge-to-edge pass first (see the archive).
4. Live stacks: decide which stage to build (spec above).
