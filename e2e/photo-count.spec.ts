import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { behindFrame, type Box } from '../src/lib/camera.ts';

/**
 * Counting the table with the camera.
 *
 * First the way it is meant to be: a camera that is pointed at the stacks, and a phone that
 * finds and counts them all by itself - for real, with the network that ships.
 *
 * Then the ways around it, for a device that cannot do that (`blind`), with a stand-in for
 * Claude. What Claude answers is not under test here — it cannot be, there is no key in CI.
 * What is: that a photo goes out as one question, that the phone then counts the stacks
 * itself, that the money on the table settles what it can, that only the rest is asked
 * about again, and that the key never ends up anywhere it could travel from.
 *
 * The pictures are rendered ones (docs/live-stacks/scene.py). For the ways around it: a
 * single turquoise chip, 14 orange ones, 18 black under 1 purple; where the stacks stand is
 * what Claude Opus 5.6 answered when it was shown that picture. For the camera: 12
 * turquoise ones, 10 green, 5 orange, 5 purple.
 */
const PHOTO = fileURLToPath(new URL('./fixtures/stacks.jpg', import.meta.url));
const KEY = 'sk-ant-test-0000000000000000000000';
const WORTH = 10 + 14 * 50 + 18 * 100 + 500; // 3010 points, €30.10
const ROUND = fileURLToPath(new URL('./fixtures/round.jpg', import.meta.url));
const HELD = 12 * 10 + 10 * 25 + 5 * 50 + 5 * 500; // 3120 points, €31.20
type Point = [number, number];
interface Stack { top: Point; bottom: Point; width: number; colors: string[]; n: number; clear: boolean }
const FOUND: Stack[] = [
  { top: [213.6, 707.5], bottom: [213.6, 734.2], width: 218.1, colors: ['cyan'], n: 1, clear: true },
  { top: [488.8, 349.9], bottom: [470.9, 766.7], width: 224.8, colors: ['orange'], n: 14, clear: true },
  { top: [771.8, 269.6], bottom: [729.3, 852.8], width: 234.9, colors: ['purple', 'black'], n: 18, clear: true },
];
/** the last stack, with the upper point two chips too low: the phone counts one short */
const TOO_LOW: Stack[] = [FOUND[0], FOUND[1], { ...FOUND[2], top: [771.8, 329.6] }];
type Colors = [string, number][];
const strip = (nr: number, colors: Colors) => {
  const n = colors.reduce((sum, [, k]) => sum + k, 0);
  return {
    nr, top: 8, bottom: 90, count: n, sure: true,
    seams: Array.from({ length: n - 1 }, (_, i) => 8 + ((i + 1) * 82) / n),
    colors: colors.map(([color, k]) => ({ color, n: k })),
  };
};
const RIGHT: Colors[] = [[['cyan', 1]], [['orange', 14]], [['purple', 1], ['black', 18]]];

/** everybody starts on a stack nobody would count, so that a number that did not move shows */
const OLD = 777;
const player = (id: string, name: string, buyIn: number) => ({ id, name, emoji: '🦊', buyIn, cashOut: 0, chips: OLD });
async function seat(page: Page, ledger: object[]) {
  await page.addInitScript((people) => {
    if (localStorage.getItem('chipstack.state.v1')) return;
    localStorage.setItem('chipstack.state.v1', JSON.stringify({
      settings: { language: 'en', gameMode: 'cash', unitValue: 0.01, currency: '€', onboardedAt: 1 },
      session: { playerCount: people.length, buyIn: 100 },
      ledger: people,
    }));
    localStorage.setItem('chipstack.view', 'table');
  }, ledger);
}
/** The stacks as they are saved — which the app does a moment after they change. */
const expectStacks = (page: Page, want: number[]) =>
  expect
    .poll(() => page.evaluate(() => (JSON.parse(localStorage.getItem('chipstack.state.v1')!).ledger as { chips: number }[]).map((p) => p.chips)))
    .toEqual(want);

/**
 * Claude, as far as this test is concerned: `finds` is what it says about each photo, and
 * on the strips it counts what is really there (which stack a strip shows can be told from
 * how high the app expects a chip to be on it). A number instead is an error code.
 */
async function standIn(page: Page, { finds = () => FOUND, looks = () => null }: { finds?: (photo: number) => Stack[] | number; looks?: (look: number) => number | null } = {}) {
  const seen: { headers: Record<string, string>; find: boolean; body: { model: string; output_config: { effort: string } } }[] = [];
  let photos = 0;
  let asked = 0;
  await page.route('https://api.anthropic.com/v1/messages', async (route) => {
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 200, headers: cors });
    const body = route.request().postDataJSON();
    const question: string = body.messages[0].content.find((c: { type: string }) => c.type === 'text').text;
    const find = question.startsWith('The photo shows');
    seen.push({ headers: route.request().headers(), find, body });
    const got = find ? finds(photos++) : looks(asked++);
    if (typeof got === 'number') {
      return route.fulfill({ status: got, headers: cors, contentType: 'application/json', body: JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }) });
    }
    // the taller a stack, the smaller its chips on the strip: 1, 14 and 19 of them
    const which = (chip: number) => (chip > 7 ? 0 : chip > 5.2 ? 1 : 2);
    const answer = find ? { stacks: got } : { strips: [...question.matchAll(/strip \d+: (\d+(?:\.\d+)?)/g)].map((m, i) => strip(i + 1, RIGHT[which(Number(m[1]))])) };
    return route.fulfill({
      status: 200, headers: cors, contentType: 'application/json',
      body: JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: JSON.stringify(answer) }], usage: { input_tokens: 2000, output_tokens: 1000 } }),
    });
  });
  return seen;
}
/** a browser from before the phone could look for itself */
const blind = (page: Page) => page.addInitScript(() => { delete (window as { OffscreenCanvas?: unknown }).OffscreenCanvas; });
async function openWithKey(page: Page) {
  await page.getByRole('button', { name: 'Count the stacks' }).click();
  await page.getByRole('button', { name: /with an API key/ }).click();
  await page.getByRole('textbox', { name: 'API key' }).fill(KEY);
  await page.getByRole('button', { name: 'Save' }).click();
}
/** There is no camera here, so the button falls back to the phone's own: a file input. */
async function snap(page: Page, name: string) {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: `Photo: ${name}` }).click()]);
  await chooser.setFiles(PHOTO);
}

/**
 * A camera that is carried round the table: whoever's name is on the screen, their stacks
 * swing into the picture. Ben has the same chips as Ann, only the other way round.
 */
async function carryCamera(page: Page) {
  await page.addInitScript((src) => {
    const c = document.createElement('canvas');
    c.width = 1080;
    c.height = 1920;
    const g = c.getContext('2d')!;
    const img = new Image();
    img.src = src;
    let name = '';
    let since = 0;
    const draw = () => {
      const now = document.querySelector('.lv .vf-who b')?.textContent ?? '';
      if (now !== name) { name = now; since = performance.now(); }
      const t = performance.now();
      const way = Math.max(0, 1 - (t - since) / 2000); // slowly: the runner has to see it move
      g.fillStyle = '#ab9070';
      g.fillRect(0, 0, c.width, c.height);
      if (img.complete && name) {
        g.save();
        g.translate(540 + way * 1500 + 4 * Math.sin(t / 300), 800 + 3 * Math.sin(t / 470));
        if (name.includes('Ben')) g.scale(-1, 1);
        g.drawImage(img, -390, -157, 780, 314); // with room beside them, or it asks for some
        g.restore();
      }
      requestAnimationFrame(draw);
    };
    draw();
    navigator.mediaDevices.getUserMedia = async () => c.captureStream(20);
  }, `data:image/jpeg;base64,${readFileSync(ROUND).toString('base64')}`);
}

/** The colours of these chips are known from the round before (lib/chipLight). */
const seenBefore = (page: Page) =>
  page.addInitScript(() => localStorage.setItem('chipstack.scan.light', JSON.stringify({
    at: Date.now(),
    known: [{ color: 'cyan', tone: [0.473, 1.159, 1.069] }, { color: 'green', tone: [0.636, 1.38, 0.605] }, { color: 'orange', tone: [1.588, 0.832, 0.283] }, { color: 'purple', tone: [1.119, 0.531, 1.018] }],
  })));

test('pointed at the stacks, the phone counts them, writes them down and asks for the next player', async ({ page }) => {
  test.slow(); // the runner looks at a picture for as long as a phone looks at five
  await seenBefore(page);
  await seat(page, [player('a', 'Ann', HELD / 100), player('b', 'Ben', HELD / 100)]);
  await carryCamera(page);
  const asked: string[] = [];
  page.on('request', (r) => { if (!r.url().startsWith('http://localhost') && !r.url().startsWith('data:') && !r.url().startsWith('blob:')) asked.push(r.url()); });
  await page.goto('/');
  await page.getByRole('button', { name: 'Count the stacks' }).click();
  const camera = page.getByRole('dialog', { name: 'Camera for the stacks' });
  await expect(camera).toContainText('1 of 2');
  // nobody touches anything from here on
  await expect(camera.getByRole('button', { name: 'Ann: €31.20' })).toBeVisible({ timeout: 80_000 });
  await expect(camera).toContainText('2 of 2');
  await expectStacks(page, [HELD, OLD]); // the big screen has Ann's already
  await expect(camera.getByText('The sum is right to the cent.')).toBeVisible({ timeout: 80_000 });
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expectStacks(page, [HELD, HELD]);
  // one point in the trail for the whole round
  expect(await page.evaluate(() => (JSON.parse(localStorage.getItem('chipstack.state.v1')!).ledger as { chipHistory: unknown[] }[]).map((p) => p.chipHistory.length))).toEqual([1, 1]);
  await expect(page.getByText('All counted, right to the cent')).toBeVisible();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expectStacks(page, [OLD, OLD]);
  expect(asked.filter((u) => /anthropic|claude/.test(u))).toEqual([]); // no picture has left the phone
});

test('one player after a big pot: count, close, done', async ({ page }) => {
  test.slow();
  await seenBefore(page);
  await seat(page, [player('a', 'Ann', 50), player('b', 'Ben', 50), player('c', 'Cem', 50)]);
  await carryCamera(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Count the stacks' }).click();
  const camera = page.getByRole('dialog', { name: 'Camera for the stacks' });
  await camera.getByRole('button', { name: 'Ben' }).click();
  await expect(camera.getByRole('button', { name: 'Ben: €31.20' })).toBeVisible({ timeout: 80_000 });
  await camera.getByRole('button', { name: 'Close' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByText('1 stack counted')).toBeVisible();
  await expectStacks(page, [OLD, HELD, OLD]);
});

test('a big pot: count the winner, tap who it came from', async ({ page }) => {
  test.slow();
  await seenBefore(page);
  await seat(page, [{ ...player('a', 'Ann', 50), chips: 4000 }, { ...player('b', 'Ben', 50), chips: 2000 }, { ...player('c', 'Cem', 50), chips: 900 }]);
  await carryCamera(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Count the stacks' }).click();
  const camera = page.getByRole('dialog', { name: 'Camera for the stacks' });
  await camera.getByRole('button', { name: 'Ben' }).click();
  await expect(camera.getByRole('button', { name: 'Ben: €31.20' })).toBeVisible({ timeout: 80_000 });
  await camera.getByRole('button', { name: 'Close' }).click();
  const asks = page.getByRole('status').filter({ hasText: 'Ben has €11.20 more. From whom?' });
  await expect(asks.getByRole('button', { name: /Cem/ })).toHaveCount(0); // he did not have that much
  await asks.getByRole('button', { name: /Ann/ }).click();
  await expect(page.getByText('€11.20 from Ann to Ben')).toBeVisible();
  await expectStacks(page, [4000 - 1120, HELD, 900]);
  // both of them are one moment: one point in the trail, and one way back
  expect(await page.evaluate(() => (JSON.parse(localStorage.getItem('chipstack.state.v1')!).ledger as { chipHistory: unknown[] }[]).map((q) => q.chipHistory.length))).toEqual([1, 1, 1]);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expectStacks(page, [4000, 2000, 900]);
});

test('the last one does not have to be counted: the rest is theirs, with one tap', async ({ page }) => {
  test.slow();
  await seenBefore(page);
  await seat(page, [player('a', 'Ann', HELD / 100), player('b', 'Ben', 12.4)]);
  await carryCamera(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Count the stacks' }).click();
  const camera = page.getByRole('dialog', { name: 'Camera for the stacks' });
  await camera.getByRole('button', { name: 'Rest: €12.40' }).click({ timeout: 80_000 });
  await expect(camera.getByText('The sum is right to the cent.')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expectStacks(page, [HELD, 1240]);
});

test('a photo from the gallery is counted on the phone as well', async ({ page }) => {
  test.slow();
  await seat(page, [player('a', 'Ann', WORTH / 100)]);
  await page.goto('/');
  await page.getByRole('button', { name: 'Count the stacks' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Count another way' }).click(); // no camera here
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: /Photos from the gallery/ }).click()]);
  await chooser.setFiles(PHOTO);
  await expect(page.getByText('The sum is right to the cent.')).toBeVisible({ timeout: 40_000 });
  await expectStacks(page, [WORTH]);
});

test('one question per photo, the phone counts, and the sum agrees', async ({ page }) => {
  await blind(page);
  await seat(page, [player('a', 'Ann', WORTH / 100), player('b', 'Ben', WORTH / 100)]);
  const seen = await standIn(page);
  await page.goto('/');
  await openWithKey(page);

  await snap(page, 'Ann');
  await expect(page.getByRole('button', { name: /Ann/ })).toContainText('€30.10');
  await snap(page, 'Ben');
  await expect(page.getByText('The sum is right to the cent.')).toBeVisible();

  // every stack can be looked at, with a tick at every chip
  await page.getByRole('button', { name: /Ben/ }).click();
  await expect(page.getByText('The sum agrees')).toHaveCount(4); // three stacks, one of them with two colours
  await page.getByRole('button', { name: 'That is right' }).click();
  // what is beyond doubt is in the table already
  await expectStacks(page, [WORTH, WORTH]);
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  expect(seen).toHaveLength(2);
  expect(seen[0].body.model).toBe('claude-opus-5-6');
  expect(seen[0].headers['x-api-key']).toBe(KEY);
  // the key is on this device and in no place that is synced, shared or backed up
  const kept = await page.evaluate(() => Object.entries(localStorage).filter(([, v]) => v.includes('sk-ant-')).map(([k]) => k));
  expect(kept).toEqual([]);

  // and one tap takes it all back
  await page.getByRole('button', { name: 'Undo' }).click();
  await expectStacks(page, [OLD, OLD]);
});

test('a stack the phone is not sure of gets a closer look, and only that one', async ({ page }) => {
  await blind(page);
  await seat(page, [player('a', 'Ann', WORTH / 100), player('b', 'Ben', WORTH / 100)]);
  const seen = await standIn(page, { finds: (photo) => (photo ? TOO_LOW : FOUND) });
  await page.goto('/');
  await openWithKey(page);
  await snap(page, 'Ann');
  await snap(page, 'Ben');
  await expect(page.getByText('The sum is right to the cent.')).toBeVisible();
  await page.getByRole('button', { name: /Ben/ }).click();
  await expect(page.getByText('Counted again by Claude')).toHaveCount(2); // both colours of that stack
  await expect(page.getByText('The sum agrees')).toHaveCount(2); // and nobody had to look at the others
  await page.getByRole('button', { name: 'That is right' }).click();
  await page.getByRole('button', { name: 'Done' }).click();
  await expectStacks(page, [WORTH, WORTH]);
  expect(seen.map((q) => q.find)).toEqual([true, true, false]);
});

test('a gap is named, a number can be corrected, a refused key says so', async ({ page }) => {
  await blind(page);
  await seat(page, [player('a', 'Ann', (WORTH + 25) / 100)]);
  await standIn(page);
  await page.goto('/');
  await openWithKey(page);
  await snap(page, 'Ann');
  // Claude has looked as well by now, and nobody has bent a stack to make it fit
  await expect(page.getByText('€0.25 missing.')).toBeVisible();
  await expect(page.getByText('That is exactly 1 × Green (25).')).toBeVisible();

  // one green chip was lying behind the stacks
  await page.getByRole('button', { name: /Ann/ }).click();
  await page.getByRole('button', { name: 'Add a stack' }).click();
  await page.getByRole('button', { name: 'Green 25' }).click();
  await page.getByRole('button', { name: 'That is right' }).click();
  await expect(page.getByText('The sum is right to the cent.')).toBeVisible();
  await page.getByRole('button', { name: 'Done' }).click();
  await expectStacks(page, [WORTH + 25]);

  await page.unroute('https://api.anthropic.com/v1/messages');
  await standIn(page, { finds: () => 401 });
  await page.getByRole('button', { name: 'Count the stacks' }).click();
  await snap(page, 'Ann');
  await expect(page.getByText('The API key was refused.')).toBeVisible();
});

test('no closer look to be had: the phone\'s numbers stay, and say so', async ({ page }) => {
  await blind(page);
  await seat(page, [player('a', 'Ann', (WORTH + 25) / 100)]);
  let refuse = true;
  await standIn(page, { looks: () => (refuse ? 401 : null) });
  await page.goto('/');
  await openWithKey(page);
  await snap(page, 'Ann');
  await expect(page.getByText('Claude could not take a closer look.')).toBeVisible();
  await expect(page.getByRole('button', { name: /Ann/ })).toContainText('€30.10');
  await expect(page.getByRole('button', { name: /Ann/ })).toContainText('to check');
  refuse = false;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText('€0.25 missing.')).toBeVisible();
  await expect(page.getByRole('button', { name: /Ann/ })).not.toContainText('to check');
});

test('several photos from the gallery go round the table', async ({ page }) => {
  await blind(page);
  await seat(page, [player('a', 'Ann', WORTH / 100), player('b', 'Ben', WORTH / 100), player('c', 'Cem', 5)]);
  await standIn(page);
  await page.goto('/');
  await openWithKey(page);
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: /Photos from the gallery/ }).click()]);
  expect(chooser.isMultiple()).toBe(true);
  await chooser.setFiles([PHOTO, PHOTO]);
  await expect(page.getByRole('button', { name: /Ann/ })).toContainText('€30.10');
  await expect(page.getByRole('button', { name: /Ben/ })).toContainText('€30.10');
  await expect(page.getByRole('button', { name: 'Photo: Cem' })).toBeVisible();
});

test('with a camera in the page it is one tap per player', async ({ page }) => {
  await blind(page);
  await seat(page, [player('a', 'Ann', WORTH / 100), player('b', 'Ben', WORTH / 100)]);
  // a camera that sees the table: the picture lies where the frame on the screen is
  await page.addInitScript((src) => {
    const c = document.createElement('canvas');
    c.width = 1440;
    c.height = 2560;
    const img = new Image();
    img.src = src;
    const draw = () => {
      const g = c.getContext('2d')!;
      g.fillStyle = '#332d2b';
      g.fillRect(0, 0, c.width, c.height);
      if (img.complete) g.drawImage(img, 120, 800, 1200, 702);
      requestAnimationFrame(draw);
    };
    draw();
    Object.defineProperty(window, 'ImageCapture', { value: undefined });
    navigator.mediaDevices.getUserMedia = async () => c.captureStream(20);
  }, `data:image/jpeg;base64,${readFileSync(PHOTO).toString('base64')}`);
  let kept: Box | null = null;
  // Claude is shown the frame only: say where the stacks are in that
  const inFrame = () => FOUND.map((s) => {
    const at = ([x, y]: Point): Point => [((120 + x * 1.2 - kept!.x) / kept!.w) * 1000, ((800 + y * 0.702 - kept!.y) / kept!.h) * 1000];
    return { ...s, top: at(s.top), bottom: at(s.bottom), width: (s.width * 1.2 * 1000) / kept!.w };
  });
  const seen = await standIn(page, { finds: inFrame });
  await page.goto('/');
  await openWithKey(page);
  await page.getByRole('button', { name: 'Photo: Ann' }).click();
  const camera = page.getByRole('dialog', { name: 'Camera for the stacks' });
  await expect(camera).toContainText('1 of 2');
  await expect(camera.getByRole('button', { name: 'Photo: Ann' })).toBeEnabled();
  kept = behindFrame(...await page.evaluate(() => {
    const box = (e: Element) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; };
    const video = document.querySelector<HTMLVideoElement>('.vf-picture')!;
    return [{ w: video.videoWidth, h: video.videoHeight }, box(video), box(document.querySelector('.vf-frame')!), 0.1] as const;
  }) as [{ w: number; h: number }, Box, Box, number]);
  await camera.getByRole('button', { name: 'Photo: Ann' }).click();
  await expect(camera).toContainText('2 of 2');
  await camera.getByRole('button', { name: 'Photo: Ben' }).click();
  await expect(camera).toHaveCount(0);
  await expect(page.getByText('The sum is right to the cent.')).toBeVisible();
  await page.getByRole('button', { name: 'Done' }).click();
  await expectStacks(page, [WORTH, WORTH]);
  expect(seen).toHaveLength(2);
});

test('photos go on being counted while the game goes on', async ({ page }) => {
  await blind(page);
  await seat(page, [player('a', 'Ann', WORTH / 100), player('b', 'Ben', 20)]);
  let release = () => {};
  const held = new Promise<void>((done) => { release = done; });
  await standIn(page);
  await page.route('https://api.anthropic.com/v1/messages', async (route) => { await held; await route.fallback(); });
  await page.goto('/');
  await openWithKey(page);
  await snap(page, 'Ann');
  await page.getByRole('button', { name: 'Close' }).click();
  await expect(page.getByText('0 of 1 counted')).toBeVisible();
  release();
  await expect(page.getByText('Counted, not finished yet')).toBeVisible();
  await page.getByText('Counted, not finished yet').click();
  await expect(page.getByRole('button', { name: /Ann/ })).toContainText('€30.10');
  await page.getByRole('button', { name: 'Done' }).click();
  await expectStacks(page, [WORTH, OLD]); // nobody photographed Ben: his stack stays
});

test('using the finished stacks does not lose the photo still being counted', async ({ page }) => {
  await blind(page);
  await seat(page, [player('a', 'Ann', WORTH / 100), player('b', 'Ben', WORTH / 100)]);
  let release = () => {};
  const held = new Promise<void>((done) => { release = done; });
  let questions = 0;
  await standIn(page);
  // the first photo is one question; everything after that waits
  await page.route('https://api.anthropic.com/v1/messages', async (route) => {
    if (route.request().method() === 'POST' && ++questions > 1) await held;
    await route.fallback();
  });
  await page.goto('/');
  await openWithKey(page);
  await snap(page, 'Ann');
  await expect(page.getByRole('button', { name: /Ann/ })).toContainText('€30.10');
  await snap(page, 'Ben');
  await page.getByRole('button', { name: 'Use 1 stack' }).click();
  await expect(page.getByText('0 of 1 counted')).toBeVisible();
  release();
  await page.getByText('Counted, not finished yet').click();
  await expect(page.getByRole('button', { name: /Ben/ })).toContainText('€30.10');
  await expectStacks(page, [WORTH, OLD]);
});

test.describe('a count that comes back from the page in Claude', () => {
  // "Ben|r10k2" and "Ann|g4", in the page's own packing
  const link = '/?scan=aijsw47dsgeygwmqkifxg47dhgq';

  test('on an Android browser it is handed to the app', async ({ page }) => {
    await seat(page, [player('a', 'Ann', 1), player('b', 'Ben', 2.5)]);
    await page.goto(link);
    await expect(page.getByText('2 players counted')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Open in the ChipStack app' })).toHaveAttribute('href', 'chipstack://scan/aijsw47dsgeygwmqkifxg47dhgq');
    expect(new URL(page.url()).search).toBe('');
    await page.getByRole('button', { name: 'Use them in this browser' }).click();
    await expect(page.getByText('Stacks are in the table')).toBeVisible();
    await expectStacks(page, [100, 250]);
  });

  test.describe('anywhere else', () => {
    test.use({ userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36' });
    test('right to the cent, it goes straight into the table, with a way back', async ({ page }) => {
      await seat(page, [player('a', 'Ann', 1), player('b', 'Ben', 2.5)]);
      await page.goto(link);
      await expect(page.getByText('Stacks are in the table')).toBeVisible();
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expectStacks(page, [100, 250]);
      await page.getByRole('button', { name: 'Undo' }).click();
      await expectStacks(page, [OLD, OLD]);
    });
    test('anything else opens at the table, and writes nothing by itself', async ({ page }) => {
      await seat(page, [player('a', 'Ann', 1), player('b', 'Ben', 3)]);
      await page.goto(link);
      await expect(page.getByRole('dialog', { name: 'Count the stacks' })).toContainText('2 of 2 counted');
      await page.waitForTimeout(1500); // longer than the app waits before it saves
      await expectStacks(page, [OLD, OLD]);
    });
  });
});

test('the camera button is on the screen without scrolling, however many sit there', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await seat(page, ['Ann', 'Ben', 'Cem', 'Dora', 'Elif', 'Finn', 'Gül', 'Hugo'].map((name, i) => player(`p${i}`, name, 10)));
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Count the stacks' })).toBeInViewport({ ratio: 1 });
});

test('the way over the page in Claude is still there, and carries the table along', async ({ page }) => {
  await seat(page, [player('a', 'Ann', 1), player('b', 'Ben', 2.5)]);
  await page.addInitScript(() => {
    window.open = ((url: string) => { (window as unknown as { opened: string[] }).opened = [...((window as unknown as { opened?: string[] }).opened ?? []), url]; return null; }) as typeof window.open;
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Count the stacks' }).click();
  // no camera here: that is said, and there is a way on
  await expect(page.getByText('The camera does not open')).toBeVisible();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Count another way' }).click();
  await page.getByRole('button', { name: 'Count another way' }).click();
  await page.getByRole('button', { name: /Claude counts, on your plan/ }).click();
  await expect(page.getByText('The Chip-Scanner is open in the browser')).toBeVisible();
  await expect(page.getByText('The first time: sign in to Claude there')).toBeVisible();
  const opened = await page.evaluate(() => (window as unknown as { opened?: string[] }).opened ?? []);
  expect(opened).toHaveLength(1);
  expect(opened[0]).toMatch(/^https:\/\/claude\.ai\/artifact\/\w+#scan-100-nash-350-777x777-P-Ann-Ben$/);
});
