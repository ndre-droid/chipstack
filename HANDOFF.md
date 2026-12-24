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

## State (2026-12-24, night)
- `main` is live on Pages and in the APK `android-latest`: the table view on the TV, the converging
  roster, the pairing screen, the clock that survives a restart, rebuy-aware trend lines, and
  since tonight **counting stacks by photo**. **Not yet seen on the real LG or the real Fold, and
  not yet tried with the real chips.** He is going to try it and report back.

## Counting stacks by photo
Built and thrown away twice (OpenCV 31.07., Gemini 01.–02.08., deleted 15.08.2026), asked for
again on 24.12.2026. Measurements, reasons and the next stages are in
[`docs/superpowers/specs/2026-12-24-live-stacks.md`](docs/superpowers/specs/2026-12-24-live-stacks.md) —
read that first, and do not bring the old geometry/voting code back.

One photo per player → **one question to Claude**: where do the stacks stand, which colours →
**the phone counts them itself** → all stacks at once against the money on the table → only what
is still open goes back to Claude as enlarged strips, four to a question → a result that is right
to the cent is written with an "Undo", anything else is shown first. Photos are counted in the
background; the sheet can be closed. The way in is the camera button beside the heading
"Players": among the buttons under the list it was off the screen from five players on.

| What | Where |
|---|---|
| Prompts, reading answers, prices, links (pure, tested) | `lib/chipScan.ts` |
| The phone's own count (pure, tested) | `lib/seamEye.ts`; its weights come from `docs/live-stacks/train.py` |
| What to believe: phone, Claude, money (pure, tested) | `lib/chipOdds.ts` |
| Pixels: photo, strips, ticks | `lib/chipStrip.ts` |
| The two questions | `lib/scanRun.ts` |
| The round: queue, when to look again, score | `lib/scanSession.ts` |
| The screen (store-free, used twice) | `components/PhotoCount.tsx`, `design/photo.css` |
| Camera inside a page | `components/Viewfinder.tsx`, `lib/camera.ts` |
| In the app, key setup, "it is open in the browser" | `components/PhotoRound.tsx`, `lib/claudeApi.ts`, `lib/scanPage.ts` |
| Out to the browser, Android's link switch | `lib/outside.ts`, `OutsidePlugin.java` |
| A result arriving by link | `components/ScanArrival.tsx`, `lib/deepLink.ts`, `useScanCall` in `PlayerRoster` |
| The page inside Claude | `scan.html`, `src/scan/`, `npm run build:scanner` |

**Two ways to pay, one screen.** An app may not spend somebody's Claude plan, Anthropic allows
that to its own apps only. So:
1. *Over the plan, no extra cost* (he has Pro, so this is HIS way; it uses the plan's normal
   five-hour and weekly limit): the private page "Chip-Scanner" inside Claude (`SCANNER_PAGE` in
   `lib/scanPage.ts`). The app opens it **in the browser** with `#scan-…` (players, chips, points on
   the table, last stacks), the page answers with `…/chipstack/?scan=…`, and on an Android phone
   the web app hands that on as `chipstack://scan/…`, unless Android has been allowed to open our
   links in the app. After a change to the shared code: build it and publish
   `dist-scanner/scan.html` as the page's `index.html`. It declares `sample` (images), `camera`,
   `ui`, `db` and `assets`; the last two hold the scores and, only if ticked, the photos.
2. *In the app:* the user's own API key, straight from the phone to api.anthropic.com. The key
   lives in its own localStorage slot, never in the app state, so it is in no backup, share code,
   preset or live session (an e2e test holds that). In a browser it is session-only, because
   github.io storage is shared by all his pages. Android's own encrypted device backup does
   include app storage; the advice is a spend limit on the key.

Traps: Android hides the camera app and the browser from an app that does not name them in
`<queries>`; no CAMERA permission, or the system camera demands it too; Capacitor never deletes the
pictures it takes, `MainActivity.sweepPhotos` does. The viewer inside the Claude app gives a page no
camera, only a browser does. `lib/seamEye.ts` and `docs/live-stacks/eye.py` are twins: change one,
change the other, fit again.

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

## Run, check, ship
```bash
npm install
npm run dev            # :5173
npx tsc -b && npm test && npx oxlint
npm run build          # dist/
npm run test:e2e       # Playwright, needs a browser
npm run build:scanner  # dist-scanner/scan.html, the page inside Claude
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
- GitHub's test runner has no graphics card and draws the 1080p big screen in software; on a slow
  evening that took longer than five seconds and kept a good build offline. So the tests wait
  longer there, and only there (`playwright.config.ts`).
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
1. Look at `main` on the LG and on the Fold.
2. Photo count: his feedback from the first evenings. Look at the page's collection `scans` (what
   the phone counted, what Claude counted, what it was) and at the photos if he has ticked them;
   with about thirty real ones run `docs/live-stacks/train.py` again.
3. Signing: move the key into a GitHub secret. Costs one uninstall + reinstall (export a backup
   first), so the user decides when.
4. `targetSdk` 34 → 35 needs an edge-to-edge pass first (see the archive).
