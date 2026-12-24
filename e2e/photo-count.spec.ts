import { expect, test, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';

/**
 * Counting the table by photo, with a stand-in for Claude.
 *
 * What Claude answers is not under test here — it cannot be, there is no key in CI. What
 * is: that a photo goes out as the right questions, that two looks and a third one come
 * together as they should, that the money on the table settles what is left, and that the
 * key never ends up anywhere it could travel from.
 *
 * The picture is a rendered one (docs/live-stacks/scene.py): 14 yellow chips, 9 orange
 * under 3 purple, 19 red under 1 purple.
 */
const PHOTO = fileURLToPath(new URL('./fixtures/stacks.jpg', import.meta.url));
const KEY = 'sk-ant-test-0000000000000000000000';
const WORTH = 14 * 1000 + 9 * 50 + 3 * 500 + 19 * 5 + 500; // 16545 points, €165.45
const FOUND = {
  stacks: [
    { top: [198, 382], bottom: [194, 919], width: 266, color: 'yellow', clear: true },
    { top: [500, 468], bottom: [497, 913], width: 262, color: 'purple', clear: true },
    { top: [820, 146], bottom: [786, 933], width: 266, color: 'red', clear: true },
  ],
};
type Colors = [string, number][];
const strip = (nr: number, colors: Colors) => {
  const n = colors.reduce((sum, [, k]) => sum + k, 0);
  return {
    nr, top: 8, bottom: 90, count: n, sure: true,
    seams: Array.from({ length: n - 1 }, (_, i) => 8 + ((i + 1) * 82) / n),
    colors: colors.map(([color, k]) => ({ color, n: k })),
  };
};
const RIGHT: Colors[] = [[['yellow', 14]], [['purple', 3], ['orange', 9]], [['purple', 1], ['red', 19]]];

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

/** Claude, as far as this test is concerned. `third` is what the second photo's red stack gets. */
async function standIn(page: Page, answers: { looks: (look: number) => Colors[] | number }) {
  const seen: { headers: Record<string, string>; body: { model: string; output_config: { effort: string } } }[] = [];
  let looks = 0;
  await page.route('https://api.anthropic.com/v1/messages', async (route) => {
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 200, headers: cors });
    const body = route.request().postDataJSON();
    seen.push({ headers: route.request().headers(), body });
    const question: string = body.messages[0].content.find((c: { type: string }) => c.type === 'text').text;
    let answer: object = FOUND;
    if (!question.startsWith('The photo shows')) {
      const got = answers.looks(looks++);
      if (typeof got === 'number') {
        return route.fulfill({ status: got, headers: cors, contentType: 'application/json', body: JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }) });
      }
      answer = { strips: got.map((colors, i) => strip(i + 1, colors)) };
    }
    return route.fulfill({
      status: 200, headers: cors, contentType: 'application/json',
      body: JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: JSON.stringify(answer) }], usage: { input_tokens: 2000, output_tokens: 1000 } }),
    });
  });
  return seen;
}
async function openWithKey(page: Page) {
  await page.getByRole('button', { name: 'Stacks by photo' }).click();
  await page.getByRole('button', { name: /Right here in the app/ }).click();
  await page.getByRole('textbox', { name: 'API key' }).fill(KEY);
  await page.getByRole('button', { name: 'Save' }).click();
}
async function snap(page: Page, name: string) {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: `Photo: ${name}` }).click()]);
  await chooser.setFiles(PHOTO);
}

test('two photos become two stacks, and the sum settles a doubt', async ({ page }) => {
  await seat(page, [player('a', 'Ann', WORTH / 100), player('b', 'Ben', WORTH / 100)]);
  // Ben's red stack: 20, then 19, then 19 again — two against one, and still wrong
  const short: Colors[] = [RIGHT[0], RIGHT[1], [['purple', 1], ['red', 18]]];
  const seen = await standIn(page, { looks: (n) => [RIGHT, RIGHT, RIGHT, short, [short[2]]][n] });
  await page.goto('/');
  await openWithKey(page);

  await snap(page, 'Ann');
  await expect(page.getByRole('button', { name: /Ann/ })).toContainText('€165.45');
  await snap(page, 'Ben');
  await expect(page.getByText('The sum is right to the cent.')).toBeVisible();

  // the doubt is gone, and it says why
  await page.getByRole('button', { name: /Ben/ }).click();
  await expect(page.getByText('Confirmed by the sum')).toHaveCount(2); // both colours of that stack
  await page.getByRole('button', { name: 'That is right' }).click();
  await page.getByRole('button', { name: 'Use these stacks' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expectStacks(page, [WORTH, WORTH]);

  expect(seen).toHaveLength(2 + 2 + 2 + 1);
  expect(seen[0].body.model).toBe('claude-opus-5-6');
  expect(seen[0].headers['x-api-key']).toBe(KEY);
  // the key is on this device and in no place that is synced, shared or backed up
  const kept = await page.evaluate(() => Object.entries(localStorage).filter(([, v]) => v.includes('sk-ant-')).map(([k]) => k));
  expect(kept).toEqual([]);

  // and one tap takes it all back
  await page.getByRole('button', { name: 'Undo' }).click();
  await expectStacks(page, [OLD, OLD]);
});

test('a gap is named, a number can be corrected, a refused key says so', async ({ page }) => {
  await seat(page, [player('a', 'Ann', (WORTH + 25) / 100)]);
  await standIn(page, { looks: () => RIGHT });
  await page.goto('/');
  await openWithKey(page);
  await snap(page, 'Ann');
  await expect(page.getByText('€0.25 missing.')).toBeVisible();
  await expect(page.getByText('That is exactly 1 × Green (25).')).toBeVisible();

  // one green chip was lying behind the stacks
  await page.getByRole('button', { name: /Ann/ }).click();
  await page.getByRole('button', { name: 'Add a stack' }).click();
  await page.getByRole('button', { name: 'Green 25' }).click();
  await page.getByRole('button', { name: 'That is right' }).click();
  await expect(page.getByText('The sum is right to the cent.')).toBeVisible();
  await page.getByRole('button', { name: 'Use these stacks' }).click();
  await expectStacks(page, [WORTH + 25]);

  await page.unroute('https://api.anthropic.com/v1/messages');
  await standIn(page, { looks: () => 401 });
  await page.getByRole('button', { name: 'Stacks by photo' }).click();
  await snap(page, 'Ann');
  await expect(page.getByText('The API key was refused.')).toBeVisible();
});

test('photos go on being counted while the game goes on', async ({ page }) => {
  await seat(page, [player('a', 'Ann', WORTH / 100), player('b', 'Ben', 20)]);
  let release = () => {};
  const held = new Promise<void>((done) => { release = done; });
  await standIn(page, { looks: () => RIGHT });
  await page.route('https://api.anthropic.com/v1/messages', async (route) => { await held; await route.fallback(); });
  await page.goto('/');
  await openWithKey(page);
  await snap(page, 'Ann');
  await page.getByRole('button', { name: 'Close' }).click();
  await expect(page.getByText('Photos: 0 of 1 counted')).toBeVisible();
  release();
  await expect(page.getByText('Photos counted')).toBeVisible();
  await page.getByText('Photos counted').click();
  await expect(page.getByRole('button', { name: /Ann/ })).toContainText('€165.45');
  await page.getByRole('button', { name: 'Use 1 stack' }).click();
  await expectStacks(page, [WORTH, OLD]); // nobody photographed Ben: his stack stays
});

test('using the finished stacks does not lose the photo still being counted', async ({ page }) => {
  await seat(page, [player('a', 'Ann', WORTH / 100), player('b', 'Ben', WORTH / 100)]);
  let release = () => {};
  const held = new Promise<void>((done) => { release = done; });
  let questions = 0;
  await standIn(page, { looks: () => RIGHT });
  // the first photo is three questions; everything after that waits
  await page.route('https://api.anthropic.com/v1/messages', async (route) => {
    if (route.request().method() === 'POST' && ++questions > 3) await held;
    await route.fallback();
  });
  await page.goto('/');
  await openWithKey(page);
  await snap(page, 'Ann');
  await expect(page.getByRole('button', { name: /Ann/ })).toContainText('€165.45');
  await snap(page, 'Ben');
  await page.getByRole('button', { name: 'Use 1 stack' }).click();
  await expect(page.getByText('Photos: 0 of 1 counted')).toBeVisible();
  release();
  await page.getByText('Photos counted').click();
  await expect(page.getByRole('button', { name: /Ben/ })).toContainText('€165.45');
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
    await expect(page.getByText('The sum is right to the cent.')).toBeVisible();
    await page.getByRole('button', { name: 'Use these stacks' }).click();
    await expectStacks(page, [100, 250]);
  });

  test.describe('anywhere else', () => {
    test.use({ userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36' });
    test('it opens at the table, but writes nothing by itself', async ({ page }) => {
      await seat(page, [player('a', 'Ann', 1), player('b', 'Ben', 2.5)]);
      await page.goto(link);
      await expect(page.getByRole('dialog', { name: 'Stacks by photo' })).toContainText('2 of 2 counted');
      await page.waitForTimeout(1500); // longer than the app waits before it saves
      await expectStacks(page, [OLD, OLD]);
    });
  });
});
