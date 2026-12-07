import { optimize, optimizeAllSb, unpayableBets, colorUps, betLadder, CLASSIC, BIG_CHIP_MAX_BB, feelLabel, handsUntilBroke, tourneyLevels, minutesUntilShort } from './chipOptimizer.ts';
import type { OptChip } from './chipOptimizer.ts';

let failures = 0;
const check = (label: string, ok: boolean, detail = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${detail ? ' — ' + detail : ''}`);
  if (!ok) failures++;
};
const chip = (value: number, count: number): OptChip => ({ id: String(value), value, count });
const show = (lines: { value: number; count: number }[]) => lines.map((l) => `${l.count}×${l.value}`).join(' ');

// --- the original spec case, scored with the original weights (CLASSIC) ---
{
  const chips = [chip(5, 100), chip(25, 100), chip(100, 100), chip(500, 50)];
  const r = optimize({ chips, players: 2, maxPerPlayer: 14, sb: 5, targetBB: 150, weights: CLASSIC });
  r.top.forEach((d, i) => console.log(`   #${i + 1} ${show(d.lines)} = ${d.total} (${d.stackBB} BB) score ${d.score.toFixed(4)}`));
  const hit = r.top.some((d) => show(d.lines) === '4×5 4×25 4×100 2×500' && d.total === 1520 && d.stackBB === 152);
  check('4×5 4×25 4×100 2×500 (1520, 152 BB) in top 3', hit);
  check('top 3 returned', r.top.length === 3);
}

// --- playable default: no chip above 20 BB, small chips favoured ---
{
  const nash = [chip(1, 100), chip(5, 100), chip(10, 80), chip(25, 100), chip(50, 60), chip(100, 100), chip(500, 50), chip(1000, 40), chip(5000, 25)];
  for (const [players, target] of [[2, 40], [3, 40], [2, 100]]) {
    const r = optimize({ chips: nash, players, maxPerPlayer: Math.floor(30 / players), sb: 5, targetBB: target });
    const d = r.top[0];
    console.log(`   playable p=${players} target=${target}: ${show(d.lines)} = ${d.stackBB} BB, big chip ${d.bigChipBB} BB`);
    check(`playable p=${players}: biggest chip ≤ ${BIG_CHIP_MAX_BB} BB`, d.bigChipBB <= BIG_CHIP_MAX_BB);
    check(`playable p=${players}: ≥ 4 small chips`, d.lines[0].count >= 4);
  }
}

// --- BB-only mode ---
{
  const chips = [chip(5, 100), chip(25, 100), chip(100, 100)];
  const r = optimize({ chips, players: 2, maxPerPlayer: 15, sb: 5, targetBB: 40, blindMode: 'bb' });
  const d = r.top[0];
  console.log(`   bb-only: ${show(d.lines)} = ${d.stackBB} BB`);
  check('bb-only: BB = smallest chip', r.bb === 5 && d.stackBB === d.total / 5);
  check('bb-only: ladder 2..20 BB in BB steps', betLadder(5, 'bb').length === 19 && betLadder(5, 'bb')[0] === 10);
  check('bb-only: hands until broke = stack / (BB / players)', Math.abs(handsUntilBroke(200, 5, 2, 'bb') - 80) < 1e-9);
  check('bb-only: levels double the BB', tourneyLevels(200, 5, 3, 'bb').map((l) => l.bb).join() === '5,10,20');
}

// --- hard constraints hold for every result ---
{
  const chips = [chip(1, 100), chip(5, 100), chip(10, 80), chip(25, 100), chip(50, 60), chip(100, 100), chip(500, 50), chip(1000, 40), chip(5000, 25)];
  for (const sb of [1, 5, 25]) {
    const r = optimize({ chips, players: 6, maxPerPlayer: 20, sb, targetBB: 100 });
    for (const d of r.top) {
      const vals = d.lines.map((l) => l.value);
      check(`sb ${sb}: smallest = SB, ≥4 of it`, vals[0] === sb && d.lines[0].count >= 4, show(d.lines));
      check(`sb ${sb}: ≤4 sorts, ≤20 chips`, d.lines.length <= 4 && d.chips <= 20);
      check(`sb ${sb}: factor ≤5`, vals.every((v, i) => i === 0 || v / vals[i - 1] <= 5));
      check(`sb ${sb}: inventory`, d.lines.every((l) => l.count * 6 <= chips.find((c) => c.value === l.value)!.count));
    }
  }
}

// --- locks ---
{
  const chips = [chip(5, 100), chip(25, 100), chip(100, 100), chip(500, 50)];
  const r = optimize({ chips, players: 2, maxPerPlayer: 14, sb: 5, targetBB: 150, locks: { '500': 1 } });
  check('lock 1×500 respected', r.top.length > 0 && r.top.every((d) => d.lines.find((l) => l.value === 500)?.count === 1));
  const r0 = optimize({ chips, players: 2, maxPerPlayer: 14, sb: 5, targetBB: 150, locks: { '500': 0 } });
  check('lock 0×500 excludes it', r0.top.every((d) => !d.lines.some((l) => l.value === 500)));
}

// --- infeasibility messages name the constraint ---
{
  const r = optimize({ chips: [chip(5, 6), chip(25, 100)], players: 2, maxPerPlayer: 14, sb: 5, targetBB: 150 });
  check('too few SB chips is named', r.top.length === 0 && r.reasons.some((m) => m.includes('Zu wenige 5er') && m.includes('2 Spieler')), r.reasons.join(' | '));
  const r2 = optimize({ chips: [chip(5, 100), chip(500, 100)], players: 2, maxPerPlayer: 14, sb: 5, targetBB: 150, locks: { '500': 2 } });
  check('factor gap to a lock is named', r2.top.length === 0 && r2.reasons.some((m) => m.includes('Faktor')), r2.reasons.join(' | '));
  const r3 = optimize({ chips: [chip(5, 100)], players: 2, maxPerPlayer: 3, sb: 5, targetBB: 150 });
  check('max per person < 4 is named', r3.reasons.some((m) => m.includes('Max. 3')), r3.reasons.join(' | '));
  const r4 = optimize({ chips: [chip(5, 6), chip(25, 100)], players: 2, maxPerPlayer: 14, sb: 5, targetBB: 150, lang: 'en' });
  check('reasons in English when asked', r4.reasons.some((m) => m.includes('Too few 5s') && m.includes('2 players')), r4.reasons.join(' | '));
}

// --- helpers ---
check('unpayable: only 5s ×4 cannot pay 25+', unpayableBets([{ id: 'a', value: 5, count: 4 }], 5)[0] === 25);
check('feel labels', feelLabel(19) === 'Push/Fold' && feelLabel(20) === 'Mittel' && feelLabel(60) === 'Solide' && feelLabel(100) === 'Solide' && feelLabel(101) === 'Tief');
check('hands until broke', Math.abs(handsUntilBroke(1520, 5, 2) - 1520 / (15 / 2)) < 1e-9);
check('tourney levels double', tourneyLevels(1520, 5).map((l) => l.bb).join() === '10,20,40,80,160');
check('minutes until <10 BB', minutesUntilShort(152, 20) === 4 * 20);

// --- colour-up + bet ladder ---
{
  const lines = [5, 25, 100, 500].map((v) => ({ id: String(v), value: v, count: 1 }));
  // SB 5,10,20,40,80: 25 never divides those -> 5s stay; 100 never; 500 never
  check('colour-up: 5/25 stack never sheds 5s within 5 doublings', colorUps(lines, 5).length === 0);
  const l2 = [25, 100, 500].map((v) => ({ id: String(v), value: v, count: 1 }));
  // SB 25,50,100 -> 25s go at level 3 (SB 100 % 100 == 0)
  const cu = colorUps(l2, 25);
  check('colour-up: 25s leave at level 3', cu[0]?.value === 25 && cu[0]?.level === 3, JSON.stringify(cu));
  check('bet ladder 2..20 BB', betLadder(5).length === 37 && betLadder(5)[0] === 20 && betLadder(5)[36] === 200);
}

// --- auto SB + timing ---
{
  const chips = [chip(1, 100), chip(5, 100), chip(10, 80), chip(25, 100), chip(50, 60), chip(100, 100), chip(500, 50), chip(1000, 40), chip(5000, 25)];
  for (const [p, max] of [[2, 14], [2, 50], [2, 100]]) {
    const t0 = performance.now();
    const rows = optimizeAllSb({ chips, players: p, maxPerPlayer: max, targetBB: 150 });
    const ms = performance.now() - t0;
    const ev = rows.reduce((s, r) => s + r.result.evaluated, 0);
    console.log(`   auto-SB p=${p} max=${max}: ${ev} stacks in ${ms.toFixed(0)} ms, best SB ${rows[0].sb}: ${show(rows[0].result.top[0].lines)}`);
  }
}

if (failures) throw new Error(`${failures} chipOptimizer check(s) failed`);
console.log('chipOptimizer: all checks passed');
