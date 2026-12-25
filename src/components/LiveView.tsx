import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { IconCheck, IconClose, IconMore } from './Icons';
import { useBackHandler } from '../lib/backHandler';
import { openCamera, setTorch, type Camera } from '../lib/camera';
import { SCAN_COLORS, unitsOf, type ScanChip } from '../lib/chipScan';
import { look, noteLook, wakeEye } from '../lib/eye';
import type { Lang } from '../lib/i18n';
import { LiveCount, type Live } from '../lib/liveCount';
import { fmtMoney } from '../lib/money';
import { openAppSettings } from '../lib/outside';
import { haptic, isNative } from '../lib/platform';
import { pictures, whichChips } from '../lib/scanRun';
import { addPicture, answerColour, colourQuestion, coloursKnown, hasNumbers, openStacks, shotOf, takeCount, takeRest, useShots, useStanding } from '../lib/scanSession';
import { FOCAL } from '../lib/seamEye';
import { HowPicture, type LiveCamera } from './PhotoCount';

const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
/** no more looks per second than this: it is a phone, not a heater */
const EVERY_MS = 110;
/** a look that takes longer than this is given a smaller picture */
const SLOW_MS = 600;
/** turned further than this, it is pointed at somebody else */
const TURNED = 10;
/** the picture kept for checking later is no larger than this */
const KEEP = 2560;
/** has this phone ever counted a stack? Until then it says how to hold it. */
const TAUGHT = 'chipstack.scan.taught';
const taught = () => {
  try {
    return localStorage.getItem(TAUGHT) === '1';
  } catch {
    return true;
  }
};

/** What the screen shows: the part of the camera's picture that is not cut off by its edges. */
function inSight(video: HTMLVideoElement, screen: HTMLElement) {
  const W = video.videoWidth;
  const H = video.videoHeight;
  const k = Math.max(screen.clientWidth / W, screen.clientHeight / H) || 1;
  const w = Math.min(W, Math.round(screen.clientWidth / k));
  const h = Math.min(H, Math.round(screen.clientHeight / k));
  return { x: Math.round((W - w) / 2), y: Math.round((H - h) / 2), w, h, focal: FOCAL * Math.max(W, H) };
}

/**
 * Point the phone at a player's stacks, and they are counted.
 *
 * No button, no photo, no waiting for an answer: the picture stays on, the numbers stand on
 * the stacks, and as soon as they have held still long enough the phone buzzes, writes them
 * down and asks for the next player. A walk round the table with the phone in the hand is
 * the whole count. The button is there for whoever does not want to wait.
 *
 * Everything happens on the phone (lib/eye, lib/liveCount). It works without a connection,
 * and no picture leaves it.
 */
export default function LiveView({
  t, lang, players, first, only, rest, chips, unit, currency, onShot, onClose, onList, onDone,
}: LiveCamera & {
  t: (key: string, vars?: Record<string, string | number>) => string;
  lang: Lang;
  chips: ScanChip[];
  unit: number;
  currency: string;
}) {
  const shots = useShots();
  const standing = useStanding();
  const video = useRef<HTMLVideoElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const row = useRef<HTMLDivElement>(null);
  const camera = useRef<Camera | null>(null);
  const [size, setSize] = useState({ w: 1, h: 1 });
  const [ready, setReady] = useState(false);
  const [trouble, setTrouble] = useState<'camera' | 'eye' | null>(null);
  const [turn, setTurn] = useState(0);
  const [torch, setTorchOn] = useState<boolean | null>(null);
  const [who, setWho] = useState(first);
  const [live, setLive] = useState<{ live: Live; angle: number; size: number; empty: number } | null>(null);
  const [got, setGot] = useState<{ n: number; id: string; name: string; money: string; change: number; open: boolean } | null>(null);
  const [over, setOver] = useState(false);
  const [knows, setKnows] = useState(taught);
  useBackHandler(true, onClose);

  const now = players.find((p) => p.id === who) ?? players[0];
  const at = players.indexOf(now);
  const money = (units: number) => fmtMoney(units * unit, currency, lang);
  const hex = new Map(chips.map((c) => [c.color, c.hex]));

  const count = useRef(new LiveCount(1, coloursKnown));
  const angle = useRef<number | undefined>(undefined);
  /** how far the phone has been turned since the last count, in degrees; null if it cannot tell */
  const turned = useRef<number[] | null>(null);

  /** who comes after this one: the next in the round who has not been counted */
  const after = (id: string) => {
    if (only) return null;
    const i = players.findIndex((p) => p.id === id);
    return [...players.slice(i + 1), ...players.slice(0, i)].find((p) => !hasNumbers(shotOf(p.id))) ?? null;
  };

  /** These numbers are this player's. */
  const take = (l: Live) => {
    if (over || !l.stacks.length || l.state === 'taken') return;
    count.current.take(!!turned.current);
    turned.current = turned.current && [0, 0, 0];
    // Taken by hand. That these are all the stacks, whoever tapped can see on the screen. What
    // is cut off or stands behind another one, they may not have noticed.
    const partly = l.why === 'stray' || l.stacks.some((s) => Math.abs(s.found.top[0] - 500) + s.found.width / 2 > 500);
    takeCount(now.id, partly ? l.stacks.map((s) => ({ ...s, found: { ...s.found, clear: false }, seen: { ...s.seen, clear: false } })) : l.stacks);
    void keepPicture(now.id, l.stacks.length);
    const open = openStacks(shotOf(now.id)) > 0;
    haptic(open ? [25, 60, 25] : 35);
    const units = unitsOf(l.stacks.flatMap((s) => s.parts), chips);
    setGot((g) => ({ n: (g?.n ?? 0) + 1, id: now.id, name: now.name, money: money(units), change: now.before > 0 ? units - now.before : 0, open }));
    onShot?.(players.filter((p) => p.id !== now.id && hasNumbers(shots[p.id])).length + 1, now, open ? undefined : units);
    if (!knows) {
      setKnows(true);
      try {
        localStorage.setItem(TAUGHT, '1');
      } catch {
        /* then it says it again next time */
      }
    }
    const then = after(now.id);
    if (then) setWho(then.id);
    else setOver(true);
  };
  const taking = useRef(take);
  taking.current = take;

  /** A sharp picture of what was just counted, for whoever wants to check it later. */
  const keepPicture = async (id: string, stacks: number) => {
    const v = video.current;
    if (!v?.videoWidth || !stage.current) return;
    const s = inSight(v, stage.current);
    const k = Math.min(1, KEEP / Math.max(s.w, s.h));
    const c = document.createElement('canvas');
    c.width = Math.round(s.w * k);
    c.height = Math.round(s.h * k);
    c.getContext('2d', { willReadFrequently: true })!.drawImage(v, s.x, s.y, s.w, s.h, 0, 0, c.width, c.height);
    const stamp = shotOf(id)?.at ?? 0;
    try {
      const focal = s.focal * k;
      const taken = await look(await createImageBitmap(c), { ...whichChips(chips), focal, angle: angle.current });
      if (taken.stacks.length !== stacks) return;
      const file = await new Promise<Blob | null>((done) => c.toBlob(done, 'image/jpeg', 0.9));
      if (file) addPicture(id, stamp, { file, focal }, { ...(await pictures(c, taken.stacks)), found: taken.stacks.map((x) => x.found) });
    } catch {
      /* the count stands without a picture */
    } finally {
      c.width = c.height = 0;
    }
  };

  // On the way to the next player the phone is turned. Chips that change while it is not are
  // still the last player's.
  useEffect(() => {
    let last = 0;
    const feel = ({ rotationRate: r, timeStamp }: DeviceMotionEvent) => {
      if (r?.alpha == null) return;
      const s = last ? Math.min(0.1, (timeStamp - last) / 1000) : 0;
      last = timeStamp;
      turned.current ??= [0, 0, 0];
      [r.alpha, r.beta ?? 0, r.gamma ?? 0].forEach((v, i) => { turned.current![i] += v * s; });
      if (Math.hypot(...turned.current) > TURNED) count.current.swing();
    };
    window.addEventListener('devicemotion', feel);
    return () => window.removeEventListener('devicemotion', feel);
  }, []);

  // the last one is in: a moment to read how it came out, then on
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    if (!over) return;
    const timer = setTimeout(() => done.current(), 1400);
    return () => clearTimeout(timer);
  }, [over]);

  useEffect(() => {
    const el = stage.current;
    if (!el) return; // it says what went wrong instead
    const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, [trouble]);

  useEffect(() => {
    let on = true;
    const eye = wakeEye();
    eye.catch(() => {}); // looked at below
    const run = async () => {
      let cam: Camera;
      try {
        cam = await openCamera(video.current!);
      } catch {
        if (on) setTrouble('camera');
        return;
      }
      if (!on) {
        cam.stop();
        return;
      }
      camera.current = cam;
      cam.track.addEventListener('ended', again);
      setTorchOn(cam.torch ? false : null);
      try {
        await eye;
      } catch {
        if (on) setTrouble('eye');
        return;
      }
      if (!on) return;
      setReady(true);
      const which = whichChips(chips);
      let tall = 0;
      let shrink = 1;
      let empty: number | null = null;
      let failed = 0;
      for (let n = 0; on; n++) {
        const v = video.current;
        const from = performance.now();
        if (!v || !stage.current || v.readyState < 2 || document.hidden) {
          await pause(120);
          continue;
        }
        const s = inSight(v, stage.current);
        // held the other way round now, or unfolded: everything is somewhere else
        if (Math.abs(s.h / s.w - tall) > 0.01) {
          tall = s.h / s.w;
          count.current = new LiveCount(tall, coloursKnown);
        }
        try {
          const picture = await createImageBitmap(v, s.x, s.y, s.w, s.h,
            shrink < 1 ? { resizeWidth: Math.round(s.w * shrink), resizeHeight: Math.round(s.h * shrink), resizeQuality: 'high' } : {});
          // now and then the angle is worked out from scratch, or one mistake would last all evening
          const taken = await look(picture, { ...which, focal: s.focal * shrink, angle: n % 7 ? angle.current : undefined });
          if (!on) return;
          failed = 0;
          const sure = taken.stacks.length > 0 && taken.stacks.every((x) => (x.seen.counts[0]?.p ?? 0) > 0.7);
          angle.current = sure ? taken.angle : undefined;
          const t1 = performance.now();
          empty = taken.stacks.length ? null : (empty ?? t1);
          const l = count.current.feed(taken, t1);
          setLive({ live: l, angle: taken.angle, size: taken.size, empty: empty === null ? 0 : t1 - empty });
          if (l.state === 'steady') taking.current(l);
          // a chip is about a twelfth as high as it is wide
          if (taken.stacks.length) noteLook({ w: v.videoWidth, h: v.videoHeight, ms: taken.ms, chip: (taken.size * Math.min(s.w, s.h) * shrink) / 12, angle: taken.angle });
          if (taken.ms > SLOW_MS && shrink > 0.5 && angle.current !== undefined) shrink *= 0.8;
        } catch {
          // a frame that could not be read is nothing; ten of them in a row are
          if (++failed > 10) {
            if (on) setTrouble('eye');
            return;
          }
        }
        await pause(Math.max(16, EVERY_MS - (performance.now() - from)));
      }
    };
    /* A call comes in, or another app takes the camera for a moment: the picture stands
       still and does not come back by itself. */
    const again = () => {
      if (on && camera.current?.track.readyState === 'ended' && !document.hidden) setTurn((n) => n + 1);
    };
    document.addEventListener('visibilitychange', again);
    void run();
    return () => {
      on = false;
      document.removeEventListener('visibilitychange', again);
      camera.current?.stop();
      camera.current = null;
    };
    // the camera is opened once, and once more after trouble
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [turn]);

  // whoever is next is in sight, also with nine at the table
  useEffect(() => {
    row.current?.querySelector('.is-now')?.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
  }, [who]);

  const choose = (id: string) => {
    count.current.reset();
    setWho(id);
  };
  const skip = () => {
    count.current.pass(!!turned.current);
    turned.current = turned.current && [0, 0, 0];
    const then = after(now.id);
    if (then) setWho(then.id);
    else onClose();
  };

  const takeWhatIsLeft = () => {
    if (!rest) return;
    takeRest(rest.id, rest.parts);
    haptic(35);
    const p = players.find((x) => x.id === rest.id)!;
    setGot((g) => ({ n: (g?.n ?? 0) + 1, id: p.id, name: p.name, money: money(rest.units), change: 0, open: false }));
    onShot?.(players.length, p, rest.units);
    setOver(true);
  };

  const l = live?.live;
  const units = l ? unitsOf(l.stacks.flatMap((s) => s.parts), chips) : 0;
  const taken = l?.state === 'taken';
  const says = !ready ? t('scan.camWait')
    : !l || l.state === 'empty' ? t((live?.empty ?? 0) > 4000 ? 'live.nothing' : 'live.aim', { name: now.name })
    : taken ? t('live.next', { name: now.name })
    : l.state === 'again' ? t('live.same', { name: now.name })
    : l.why === 'edge' ? t(l.stuck ? 'live.edgeAll' : 'live.edge')
    : live!.size < 0.07 ? t('live.closer')
    : live!.angle > 34 ? t('live.lower')
    : l.why === 'stray' ? t('live.stray')
    : l.why === 'moving' ? t('scan.camStill')
    : l.stuck ? t(l.why === 'colour' ? 'live.colour' : 'live.stuck')
    : t('live.counting');
  const counted = players.filter((p) => hasNumbers(shots[p.id])).length;
  /** the one just counted has a stack that could be of two colours: whoever stands there can see it */
  const asks = got && !over ? colourQuestion(got.id) : null;
  /** nothing to see, and either nobody has said how to hold it or it has been like this for long */
  const lost = !over && (!l || l.state === 'empty') && (!knows || (live?.empty ?? 0) > 4000);

  if (trouble) {
    return (
      <div className="vf lv is-trouble" role="alertdialog" aria-modal="true" aria-label={t('scan.camTitle')}>
        <div className="lv-trouble">
          <h2>{t(trouble === 'camera' ? 'live.noCamera' : 'live.noEye')}</h2>
          <p>{t(trouble === 'camera' ? (isNative() ? 'live.noCameraApp' : 'live.noCameraWeb') : 'live.noEyeNote')}</p>
          <button className="btn btn-primary btn-block" onClick={() => { setTrouble(null); setReady(false); setTurn((n) => n + 1); }}>{t('scan.troubleAgain')}</button>
          {trouble === 'camera' && isNative() && <button className="btn btn-ghost btn-block" onClick={() => void openAppSettings()}>{t('live.settings')}</button>}
          <button className="btn btn-ghost btn-block" onClick={onList}>{t('scan.outOther')}</button>
          <button className="btn btn-ghost btn-block" onClick={onClose}>{t('count.close')}</button>
        </div>
      </div>
    );
  }

  return (
    <div className="vf lv" ref={stage} role="dialog" aria-modal="true" aria-label={t('scan.camTitle')}>
      <video ref={video} className="vf-picture" playsInline muted autoPlay />

      {l && !over && (
        <div className={`lv-marks ${taken ? 'is-taken' : ''}`} aria-hidden>
          {l.stacks.map((s, i) => {
            const w = (s.found.width / 1000) * size.w;
            const top = (s.found.top[1] / 1000) * size.h;
            const x = ((s.found.top[0] + s.found.bottom[0]) / 2000) * size.w;
            return (
              <div key={i} className={`lv-stack ${s.sure ? 'is-sure' : ''}`}
                style={{ width: w, height: Math.max(8, (s.found.bottom[1] / 1000) * size.h - top), transform: `translate(${x - w / 2}px, ${top}px)` }}>
                <b>
                  {s.parts.length ? s.parts.map((p, j) => <span key={j}><i style={{ background: hex.get(p.color) ?? SCAN_COLORS[p.color] }} />{p.n}</span>) : null}
                  {(!s.parts.length || (s.looks > 4 && s.hue < 0.9)) && '?'}
                </b>
              </div>
            );
          })}
        </div>
      )}

      {lost && <figure className="lv-how"><HowPicture label={t('scan.howAlt')} /></figure>}

      <div className="vf-top">
        <div className="vf-who" key={now.id} aria-live="polite">
          <small>{only ? t('live.again') : t('scan.camOf', { i: at + 1, n: players.length })}</small>
          <b>{now.emoji && <span className="vf-emoji">{now.emoji}</span>}{now.name}</b>
        </div>
        <div className="lv-corner">
          <button className="vf-x" onClick={onList} aria-label={t('live.list')}><IconMore size={24} /></button>
          <button className="vf-x" onClick={onClose} aria-label={t('count.close')}><IconClose size={24} /></button>
        </div>
      </div>

      {over ? (
        <div className={`lv-end ${standing.fits ? 'is-right' : ''}`} role="status">
          <IconCheck size={44} />
          <b>{only ? now.name : t(counted === 1 ? 'scan.arrivedOne' : 'scan.arrived', { n: counted })}</b>
          <span>{standing.fits ? t('scan.sumOk') : got?.money}</span>
        </div>
      ) : got && (
        <div className={`lv-got ${got.open ? 'is-open' : ''}`} key={got.n} role="status">
          {got.open ? <em>?</em> : <IconCheck size={30} />}
          <span>
            <small>{got.name}</small>
            <b>{got.money}</b>
            {got.change !== 0 && <small className={got.change > 0 ? 'is-up' : 'is-down'}>{got.change > 0 ? '↑ +' : '↓ −'}{money(Math.abs(got.change))}</small>}
          </span>
        </div>
      )}

      <div className="vf-bottom">
        <div className="lv-sum">{!over && l && !taken && units > 0 ? money(units) : ''}</div>
        {asks ? (
          <div className="lv-ask" role="group" aria-label={t('live.which', { name: got!.name, i: asks.stack + 1 })}>
            <span>{t('live.which', { name: got!.name, i: asks.stack + 1 })}</span>
            {asks.colors.map((c) => (
              <button key={c} onClick={() => { answerColour(got!.id, asks, c); haptic(20); }}>
                <i style={{ background: hex.get(c) ?? SCAN_COLORS[c] }} />{chips.find((x) => x.color === c)?.value ?? c}
              </button>
            ))}
          </div>
        ) : <p aria-live="polite">{over ? '' : says}</p>}
        {!only && players.length > 1 && (
          <div className="lv-row" ref={row} role="group" aria-label={t('live.who')}>
            {players.map((p) => {
              const s = shots[p.id];
              const has = hasNumbers(s);
              return (
                <button key={p.id} className={`${p.id === now.id ? 'is-now' : ''} ${has ? (openStacks(s) ? 'is-open' : 'is-done') : ''}`}
                  onClick={() => choose(p.id)} aria-pressed={p.id === now.id} aria-label={has ? `${p.name}: ${money(unitsOf(s.rows, chips))}` : p.name}>
                  <span className={p.emoji ? '' : 'is-letter'}>{p.emoji || p.name.slice(0, 1).toUpperCase()}</span>
                  <small>{has ? money(unitsOf(s.rows, chips)) : p.name}</small>
                </button>
              );
            })}
          </div>
        )}
        <div className="vf-keys" style={over ? { visibility: 'hidden' } : undefined}>
          {only ? <span className="vf-key" />
            : rest && !over ? <button className="vf-key" onClick={takeWhatIsLeft}>{t('live.rest', { money: money(rest.units) })}</button>
            : <button className="vf-key" onClick={skip}>{t('scan.camSkip')}</button>}
          <button className="vf-shoot lv-shoot" style={{ '--done': l && !taken ? l.progress : 0 } as CSSProperties}
            onClick={() => { if (l) take(l); }} disabled={!l?.stacks.length || taken || over} aria-label={t('live.take', { name: now.name })} />
          {torch === null ? <span className="vf-key" /> : (
            <button className={`vf-key ${torch ? 'is-on' : ''}`} aria-pressed={torch}
              onClick={() => { const on = !torch; setTorchOn(on); void setTorch(camera.current, on); }}>
              {t('scan.camTorch')}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
