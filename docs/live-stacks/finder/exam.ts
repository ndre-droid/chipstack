// the app of today on the tables of exam.py or lineup.py: node --experimental-strip-types exam.ts <folder> [how many] [looks] [other weights.bin]
import { readFileSync, readdirSync } from 'node:fs'; import { loadFinder } from '../../../src/lib/stackFinder.ts'; import { lookAt, type Frame } from '../../../src/lib/phoneEye.ts'; import { LiveCount, type Live } from '../../../src/lib/liveCount.ts'; import { isClear } from '../../../src/lib/chipOdds.ts'; import { scanChips, type ScanColor } from '../../../src/lib/chipScan.ts'; import { CHIP_SET_PRESETS } from '../../../src/lib/chipSetPresets.ts'; import { resample } from './frame.ts';
const [dir, many = '1e9', LOOKS = '1', bin = '../../../src/eye/finder.bin'] = process.argv.slice(2); const buf = (f: string) => { const b = readFileSync(f); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer; }; const finder = await loadFinder(buf('../../../src/eye/finder.wasm'), buf(bin));
const ALL: ScanColor[] = ['white', 'red', 'cyan', 'blue', 'green', 'orange', 'yellow', 'brown', 'purple', 'pink', 'grey', 'black'];
// the smaller chips are what is played with; the three large ones are possible, and less likely
const chips = scanChips(CHIP_SET_PRESETS.find((p) => p.id === 'nash')!.chips.map((c, i) => ({ id: `d${i}`, enabled: true, ...c }))).map((c) => ({ ...c, odds: ['purple', 'yellow', 'brown'].includes(c.color) ? 0.1 : 1 }));
const recs = readdirSync(dir).filter((f) => f.endsWith('.jsonl')).flatMap((f) => readFileSync(`${dir}/${f}`, 'utf8').trim().split('\n').map((l) => JSON.parse(l))).slice(0, +many); const same = (a: string[], b: string[]) => [...a].sort().join() === [...b].sort().join();
let all = 0, found = 0, number = 0, whole = 0, seen = 0, right = 0, sure = 0, sureRight = 0; const wrong = new Map<string, number>();
for (const r of recs) {
  let d: Buffer; try { d = readFileSync(`${dir}/${r.k}.rgb`); } catch { continue; } const S = r.s; let hand = { x: 0, y: 0, k: 1 }; let seed = 7; const rnd = () => ((seed = (seed * 48271) % 2147483647) / 2147483647) * 2 - 1; all += r.a.length;
  const frame: Frame = { width: S, height: S, grab: (x, y, w, h, tw, th) => resample(d, S, S, 3, (x - S / 2) * hand.k + S / 2 + hand.x, (y - S / 2) * hand.k + S / 2 + hand.y, w * hand.k, h * hand.k, tw, th) };
  const live = new LiveCount(chips); let l: Live | null = null;
  for (let k = 0; k < +LOOKS; k++) { if (k) hand = { x: 8 * rnd(), y: 8 * rnd(), k: 1 + 0.03 * rnd() }; l = live.feed(await lookAt(frame, finder, { colors: chips.map((c) => c.color), focal: (r.wpx * r.D) / 0.039 }), k * 180); }
  const at = (p: number[]) => p.map((v) => ((v / 1000) * S - S / 2) * hand.k + S / 2); const used = new Set<number>();
  for (const s of l?.stacks ?? []) {
    const [a, b, w] = [at(s.found.top), at(s.found.bottom), (s.found.width / 1000) * S * hand.k]; let best = -1, least = 0.4 * w;
    r.a.forEach((q: { t: number[]; b: number[] }, j: number) => { const e = Math.hypot((q.t[0] + q.b[0] - a[0] - b[0]) / 2 - hand.x, (q.t[1] + q.b[1] - a[1] - b[1]) / 2 - hand.y); if (e < least && !used.has(j)) { least = e; best = j; } }); if (best < 0) continue; used.add(best); found++;
    const truth = [...r.a[best].seq].reverse().map((k: number) => ALL[k]); const ok = same(s.line, truth); if (ok) whole++; if (isClear(s.p)) { sure++; if (ok) sureRight++; } if (s.line.length !== truth.length) continue; number++;
    truth.forEach((c, i) => { seen++; if (s.line[i] === c) right++; else wrong.set(`${c} as ${s.line[i]}`, (wrong.get(`${c} as ${s.line[i]}`) ?? 0) + 1); });
  }
}
const pc = (a: number, b: number) => `${a} of ${b} (${((100 * a) / Math.max(1, b)).toFixed(1)} %)`;
console.log(`${recs.length} tables, ${LOOKS} look(s): stacks found ${pc(found, all)}; number right ${pc(number, found)}; colour of a chip right ${pc(right, seen)}; whole stacks right ${pc(whole, found)}; sure of ${pc(sure, found)}, right in ${pc(sureRight, sure)}`);
console.log([...wrong].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([k, v]) => `${k}: ${v}`).join(', '));
