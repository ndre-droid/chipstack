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

## State (2026-12-25, morning)
- `main` is live on Pages and in the APK `android-latest`. New since last night: **the phone
  counts stacks by itself, live, inside the app** (no browser, no Claude, no connection, no
  usage limit). Before that: the table view on the TV, the converging roster, the pairing
  screen, the clock that survives a restart, rebuy-aware trend lines.
- **Not yet seen on the real LG or the real Fold, and not yet tried with his own chips.** He is
  going to try it and report back.

## Counting stacks with the camera
Built and thrown away twice (OpenCV 31.07., Gemini 01.–02.08., deleted 15.08.2026), asked for
again on 24.12.2026. Two documents, read them first, and do not bring the old code back:
- [`2026-12-25-phone-counts-alone.md`](docs/superpowers/specs/2026-12-25-phone-counts-alone.md) —
  how it works **now**, what was measured, what was not
- [`2026-12-24-live-stacks.md`](docs/superpowers/specs/2026-12-24-live-stacks.md) — the night
  before: Claude points, the phone counts. Still in use as the second way.

**The way it is meant to be:** button "Stacks" beside the heading "Players" → the camera is on →
point at the stacks of whoever's name is on the screen → numbers stand on the stacks, the phone
buzzes, the count is **in the table and on the TV at once**, the next name comes up → after the
last one the sum is checked against the money on the table and the sheet closes by itself. One
"Undo" for the whole round. For a single player after a big pot: tap the face, count, close, and
tap who the chips came from (`lib/potMove.ts`): both stacks are right with one count.

Every look: small picture → network finds stacks (`stackFinder`) → closer → `seamEye` counts the
edges → `liveCount` adds up looks until every stack is sure → `chipOdds` weighs all of them with
the money. Nothing is taken by itself while a stack may be cut off, hidden or in motion.
What is not sure is never written, it waits in the list with its picture.

| What | Where |
|---|---|
| The live camera | `components/LiveView.tsx`, `lib/camera.ts` |
| One look at one player (pure, tested) | `lib/phoneEye.ts` |
| The network: reading it, stray chips (pure, tested) | `lib/stackFinder.ts`; engine `src/eye/finder.c` → `finder.wasm`, weights `finder.bin` |
| How it was taught | `docs/live-stacks/finder/` (own ray-caster, no photos of anybody's chips) |
| The worker, and the way to it | `src/eye/eye.worker.ts`, `lib/eye.ts` |
| Many looks, one count; is this still the last player? (pure, tested) | `lib/liveCount.ts` |
| Which colours can be there, and what they look like tonight (pure, tested) | `lib/chipsTonight.ts`, `lib/chipLight.ts` |
| Counting the edges (pure, tested) | `lib/seamEye.ts`; its weights come from `docs/live-stacks/train.py` |
| What to believe: looks, Claude, money (pure, tested) | `lib/chipOdds.ts` |
| The round: who is counted, when to look again, score | `lib/scanSession.ts`, `lib/scanRun.ts` |
| The list and the check screen (store-free, used twice) | `components/PhotoCount.tsx`, `design/photo.css` |
| In the app: writes sure counts down, other ways, key | `components/PhotoRound.tsx`, `lib/claudeApi.ts`, `lib/scanPage.ts` |
| Prompts, reading answers, prices, links (pure, tested) | `lib/chipScan.ts`; pixels of the strips `lib/chipStrip.ts` |
| Out to the browser, Android's settings | `lib/outside.ts`, `OutsidePlugin.java` |
| A result arriving by link | `components/ScanArrival.tsx`, `lib/deepLink.ts`, `useScanCall` in `PlayerRoster` |
| The page inside Claude | `scan.html`, `src/scan/`, `components/Viewfinder.tsx`, `npm run build:scanner` |

**Claude is the second way now** (list → "Count another way"). An app may not spend somebody's
Claude plan, Anthropic allows that to its own apps only. So:
1. *Over the plan* (he has Pro): the private page "Chip-Scanner" inside Claude (`SCANNER_PAGE` in
   `lib/scanPage.ts`). The app opens it **in the browser** with `#scan-…` (players, chips, points on
   the table, last stacks), the page answers with `…/chipstack/?scan=…`, and on an Android phone
   the web app hands that on as `chipstack://scan/…`, unless Android has been allowed to open our
   links in the app. After a change to the shared code: build it and publish
   `dist-scanner/scan.html` as the page's `index.html`. It declares `sample` (images), `camera`,
   `ui`, `db` and `assets`; the last two hold the scores and, only if ticked, the photos.
   It still runs the build of 24.12. (41f3a35): what came after concerns the phone's own eye, which
   the page does not have, and the links there and back have not changed.
2. *With an API key*, straight from the phone to api.anthropic.com: the phone goes on counting,
   Claude only looks at stacks it is not sure of. The key lives in its own localStorage slot,
   never in the app state, so it is in no backup, share code, preset or live session (an e2e test
   holds that). In a browser it is session-only, because github.io storage is shared by all his
   pages. Android's own encrypted device backup does include app storage; the advice is a spend
   limit on the key.

Traps: the app has the CAMERA permission since 25.12.2026 (Capacitor asks for it when the page
calls `getUserMedia`); with it declared, Android demands it for the system camera too, so once it
is refused only the app settings help, and `LiveView` says so. It is not one of the four
permissions Play Protect blocks sideloaded apps for (SMS read/receive, notification listener,
accessibility). Only the player's own row may be counted: a pot 30 cm behind it stands right above it
in the picture and was counted along until `ground` in `stackFinder.ts` (tables with a pot and with
two rows: render them, `docs/live-stacks/scene.py`, whenever that rule is touched). The focal length `seamEye` wants is in **pixels of the picture it gets**. Android
hides the camera app and the browser from an app that does not name them in `<queries>`.
Capacitor never deletes the pictures it takes, `MainActivity.sweepPhotos` does. The viewer inside
the Claude app gives a page no camera, only a browser does. `lib/seamEye.ts` and
`docs/live-stacks/eye.py` are twins: change one, change the other, fit again. `finder.bin` belongs
to exactly one `finder.wasm`: the order of the numbers is the order in `finder.c`.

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
2. Live count: his feedback from the first evenings. The line under the list says how many of the
   proved stacks the phone had right with HIS chips. "Share this picture" in a player's stacks
   sends the photo with the right numbers and what the phone saw in the file name: that is
   training data (`docs/live-stacks/finder/`, `docs/live-stacks/train.py`).
3. Signing: move the key into a GitHub secret. Costs one uninstall + reinstall (export a backup
   first), so the user decides when.
4. `targetSdk` 34 → 35 needs an edge-to-edge pass first (see the archive).
