import type { Settings } from '../types';
import { withBgPerSkin } from './bgPerSkin.ts';

let failures = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failures++;
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
};
const S = (p: Partial<Settings>) => ({ skin: 'minimal', tvSkin: 'casino', tvBackground: null, tvBackgroundTone: null, tvBackgroundFocus: null, tvBgBySkin: {}, ...p }) as unknown as Settings;
const step = (prev: Settings, patch: Partial<Settings>) => withBgPerSkin(prev, { ...prev, ...patch }, patch);

console.log('\neach TV look keeps its own background');
{
  const felt = 'data:image/svg+xml,FELT';
  const neon = 'data:image/svg+xml,NEON';
  let s = S({});
  s = step(s, { tvBackground: felt, tvBackgroundTone: 0.18 });
  eq('a background chosen under Casino is remembered for Casino', s.tvBgBySkin?.casino, { kind: 'svg', url: felt, tone: 0.18 });
  s = step(s, { tvSkin: 'scifi' });
  eq('Sci-Fi without a memory asks for its default', s.tvBgPending, { kind: 'default', skin: 'scifi' });
  s = step(s, { tvBackground: neon, tvBackgroundTone: 0.12 });
  eq('…which is then recorded for Sci-Fi', s.tvBgBySkin?.scifi?.kind, 'svg');
  s = step(s, { tvSkin: 'casino' });
  eq('back to Casino brings the felt back', s.tvBackground, felt);
  eq('…with its tone', s.tvBackgroundTone, 0.18);
  s = step(s, { tvSkin: 'scifi' });
  eq('and Sci-Fi gets neon again', s.tvBackground, neon);
  s = step(s, { tvBackground: null });
  s = step(s, { tvSkin: 'casino' });
  s = step(s, { tvSkin: 'scifi' });
  eq('"no picture" is remembered too', s.tvBackground, null);
  const photo = 'data:image/jpeg;base64,' + 'x'.repeat(200);
  s = step(s, { tvBackground: photo });
  s = step(s, { tvSkin: 'casino' });
  s = step(s, { tvSkin: 'scifi' });
  eq('a photo is restored through a lookup, by fingerprint', s.tvBgPending?.kind, 'photo');
  const m = step(S({ tvSkin: 'match', skin: 'casino', tvBackground: felt }), { skin: 'scifi' });
  eq('following the phone look counts as a switch too', m.tvBgPending, { kind: 'default', skin: 'scifi' });
  const same = step(S({ tvSkin: 'casino', skin: 'minimal', tvBackground: felt }), { skin: 'scifi' });
  eq('the phone look changing does not touch a TV with its own look', same.tvBackground, felt);
}

console.log(`\n${failures === 0 ? 'bgPerSkin: all checks passed' : `bgPerSkin: ${failures} FAILED`}`);
if (failures) throw new Error(`${failures} check(s) failed`);
