import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { IconCheck, IconClose, IconMore } from './Icons';
import StackMarks, { type Mark } from './StackMarks';
import { useBackHandler } from '../lib/backHandler';
import { openCamera, setTorch, type Camera } from '../lib/camera';
import { readyLight } from '../lib/chipNames';
import { rungsOf, SCAN_COLORS, unitsOf, type ScanChip, type ScanColor } from '../lib/chipScan';
import { look, noteLook, wakeEye } from '../lib/eye';
import type { Lang } from '../lib/i18n';
import { LiveCount, type Live } from '../lib/liveCount';
import { fmtMoney, fmtNum } from '../lib/money';
import { openAppSettings } from '../lib/outside';
import { haptic, isNative } from '../lib/platform';
import { pictures, whichChips } from '../lib/scanRun';
import {
  addPicture, answerColour, answerNumber, coloursKnown, coloursOf, dropShots, hasNumbers, openStacks, questionOf, shotOf, takeCount, takeRest, useShots, useStanding,
  type Question,
} from '../lib/scanSession';
import { FOCAL } from '../lib/seamEye';
import { HowPicture, type LiveCamera } from './PhotoCount';

const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
/** no more looks per second than this: it is a phone, not a heater */
const EVERY_MS = 110;
/** a look that takes longer than this is given a smaller picture */
const SLOW_MS = 600;
/** turned further than this, it is pointed at somebody else */
const TURNED = 10;
/** the picture that is kept is no larger than this */
const KEEP = 2560;
/** pressed before it has seen enough: so many looks more, or so long at most */
const LOOKS = 4;
const WAIT_MS = 1200;
/** how long the picture of a clear count stands before the camera goes on */
const SHOW_MS = 1100;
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

/** The picture that was taken when the button was pressed. */
interface Still {
  id: string;
  name: string;
  before: number;
  /** `look`: being looked at; `ask`: something is open; `done`: it is in the table */
  phase: 'look' | 'ask' | 'done';
  marks: { found: Mark['found']; rungs: number[][] }[];
  angle: number;
  /** somebody has said "later" about what is open */
  later?: boolean;
}

/**
 * Point the phone at a player's stacks, see what it counts, press the button.
 *
 * The picture stays on and the numbers stand on the stacks while the phone is held there;
 * beside a stack of many colours every chip has its mark. Nothing is written down until
 * somebody presses. Then the picture stops, and the count is in the table. If one thing is
 * open, a colour or a number, the chips it is about are shown large and one tap settles it.
 *
 * Everything happens on the phone (lib/eye, lib/liveCount). It works without a connection,
 * and no picture leaves it.
 */
export default function LiveView({
  t, lang, players, first, only, alone, rest, chips, unit, currency, onShot, onClose, onList, onDone,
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
  const frozen = useRef<HTMLCanvasElement>(null);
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
  const [still, setStill] = useState<Still | null>(null);
  /** the button has been pressed, and it is still looking */
  const [armed, setArmed] = useState(false);
  const [over, setOver] = useState(false);
  const [knows, setKnows] = useState(taught);

  const now = players.find((p) => p.id === who) ?? players[0];
  const at = players.indexOf(now);
  const money = (units: number) => fmtMoney(units * unit, currency, lang);
  const hex = useMemo(() => new Map(chips.map((c) => [c.color, c.hex])), [chips]);
  const paint = (c: ScanColor) => hex.get(c) ?? SCAN_COLORS[c];

  const count = useRef(new LiveCount(chips, 1, coloursKnown));
  const angle = useRef<number | undefined>(undefined);
  /** the picture is standing: no looks meanwhile */
  const standstill = useRef(false);
  const pressed = useRef<number | null>(null);
  const latest = useRef<Live | null>(null);
  /** how far the phone has been turned since the last count, in degrees; null if it cannot tell */
  const turned = useRef<number[] | null>(null);
  useBackHandler(true, () => (still?.phase === 'ask' ? again() : onClose()));

  /** who comes after this one: the next in the round who has not been counted */
  const after = (id: string) => {
    if (only) return null;
    const i = players.findIndex((p) => p.id === id);
    return [...players.slice(i + 1), ...players.slice(0, i)].find((p) => !hasNumbers(shotOf(p.id))) ?? null;
  };

  /* ------------------------------------------------------- the button -- */

  /** Whoever presses wants this picture. If it has hardly looked yet, it looks a moment longer. */
  const press = () => {
    const l = latest.current;
    if (standstill.current || over || !l?.stacks.length || l.state === 'taken') return;
    if (Math.min(...l.stacks.map((s) => s.looks)) >= LOOKS) void shoot();
    else {
      pressed.current = performance.now();
      setArmed(true);
    }
  };

  /** The picture stops, is looked at once more, and what all looks say together is written down. */
  const shoot = async () => {
    const v = video.current;
    const c = frozen.current;
    if (!v?.videoWidth || !stage.current || !c || standstill.current) return;
    standstill.current = true;
    pressed.current = null;
    setArmed(false);
    const s = inSight(v, stage.current);
    const k = Math.min(1, KEEP / Math.max(s.w, s.h));
    c.width = Math.round(s.w * k);
    c.height = Math.round(s.h * k);
    c.getContext('2d', { willReadFrequently: true })!.drawImage(v, s.x, s.y, s.w, s.h, 0, 0, c.width, c.height);
    const { id, name, before } = now;
    setStill({ id, name, before, phase: 'look', marks: [], angle: angle.current ?? 15 });
    haptic(20);
    let l = latest.current;
    let marks = l?.stacks.map(({ found, rungs }) => ({ found, rungs })) ?? [];
    let deg = angle.current ?? 15;
    let same = false;
    const focal = s.focal * k;
    try {
      const taken = await look(await createImageBitmap(c), { ...whichChips(chips), focal, angle: angle.current });
      const l2 = count.current.feed(taken, performance.now());
      // a moment of blur in just this picture: then what was seen before it stands
      if (taken.stacks.length && l2.stacks.length === taken.stacks.length) {
        l = l2;
        same = true;
        marks = l2.stacks.map(({ found, rungs }) => ({ found, rungs }));
        deg = taken.angle;
      }
    } catch {
      /* the looks before it are enough */
    }
    if (!stage.current) return; // closed in the meantime
    if (!l?.stacks.length) {
      goOn(null);
      return;
    }
    count.current.take(!!turned.current);
    turned.current = turned.current && [0, 0, 0];
    // That these are all the stacks, whoever pressed can see on the screen. A stack the edge
    // of the picture runs through has been counted all the same, but nobody should rely on it.
    takeCount(id, l.stacks.map(({ found, seen }) => {
      const clear = Math.abs(found.top[0] - 500) + found.width / 2 < 510;
      return { found: { ...found, clear }, seen: { ...seen, clear } };
    }));
    if (!knows) {
      setKnows(true);
      try {
        localStorage.setItem(TAUGHT, '1');
      } catch {
        /* then it says it again next time */
      }
    }
    kept.current = same ? { focal, marks } : null;
    const open = questionOf(id);
    setStill({ id, name, before, phase: open ? 'ask' : 'done', marks, angle: deg });
    if (open) haptic([25, 60, 25]);
    else counted(id);
  };
  const shooting = useRef(shoot);
  shooting.current = shoot;
  /** where the stacks stand in the frozen picture, if it is worth keeping */
  const kept = useRef<{ focal: number; marks: Still['marks'] } | null>(null);

  /** A player is through: tell the big screen, show it for a moment, go on to the next one. */
  const counted = (id: string) => {
    const p = players.find((x) => x.id === id)!;
    const s = shotOf(id);
    haptic(35);
    onShot?.(players.filter((x) => x.id !== id && hasNumbers(shotOf(x.id))).length + 1, p, openStacks(s) || !hasNumbers(s) ? undefined : unitsOf(s.rows, chips));
    void keepPicture(id);
    later.current = setTimeout(() => goOn(id), SHOW_MS);
  };
  const later = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(later.current), []);
  /** The camera runs again; `done`: this one has been counted, the next one is up. */
  const goOn = (done: string | null) => {
    clearTimeout(later.current);
    setStill(null);
    standstill.current = false;
    if (!done) return;
    const then = after(done);
    if (then) setWho(then.id);
    else if (alone) onDone(); // the number has just been read, and it is the only one
    else setOver(true);
  };
  /** Not like this: the same player once more. */
  const again = () => {
    if (!still) return;
    dropShots([still.id]);
    count.current.reset();
    latest.current = null;
    setLive(null);
    goOn(null);
  };
  /** One answer. There may be another question behind it. */
  const answer = (tell: () => void) => {
    if (!still) return;
    tell();
    haptic(20);
    if (questionOf(still.id)) return;
    setStill({ ...still, phase: 'done' });
    counted(still.id);
  };

  /** The picture as it was counted, for whoever wants to check it later. */
  const keepPicture = async (id: string) => {
    const c = frozen.current;
    const k = kept.current;
    if (!c?.width || !k) return;
    const stamp = shotOf(id)?.at ?? 0;
    const copy = document.createElement('canvas');
    copy.width = c.width;
    copy.height = c.height;
    copy.getContext('2d', { willReadFrequently: true })!.drawImage(c, 0, 0);
    try {
      const file = await new Promise<Blob | null>((done) => copy.toBlob(done, 'image/jpeg', 0.92));
      if (file) addPicture(id, stamp, { file, focal: k.focal }, { ...(await pictures(copy, k.marks, coloursOf(id))), found: k.marks.map((m) => m.found) });
    } catch {
      /* the count stands without a picture */
    } finally {
      copy.width = copy.height = 0;
    }
  };

  /* ------------------------------------------------------- the camera -- */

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
        const opening = openCamera(video.current!);
        setTimeout(() => readyLight(chips), 60); // nobody notices it now, and everybody would later
        cam = await opening;
      } catch {
        if (on) setTrouble('camera');
        return;
      }
      if (!on) {
        cam.stop();
        return;
      }
      camera.current = cam;
      cam.track.addEventListener('ended', reopen);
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
        if (!v || !stage.current || v.readyState < 2 || document.hidden || standstill.current) {
          await pause(60);
          continue;
        }
        const s = inSight(v, stage.current);
        // held the other way round now, or unfolded: everything is somewhere else
        if (Math.abs(s.h / s.w - tall) > 0.01) {
          tall = s.h / s.w;
          count.current = new LiveCount(chips, tall, coloursKnown);
        }
        try {
          const picture = await createImageBitmap(v, s.x, s.y, s.w, s.h,
            shrink < 1 ? { resizeWidth: Math.round(s.w * shrink), resizeHeight: Math.round(s.h * shrink), resizeQuality: 'high' } : {});
          // now and then the angle is worked out from scratch, or one mistake would last all evening
          const taken = await look(picture, { ...which, focal: s.focal * shrink, angle: n % 7 ? angle.current : undefined });
          if (!on) return;
          failed = 0;
          if (standstill.current) continue; // the button was faster: this one is part of the past
          const sure = taken.stacks.length > 0 && taken.stacks.every((x) => (x.seen.counts[0]?.p ?? 0) > 0.7);
          angle.current = sure ? taken.angle : undefined;
          const t1 = performance.now();
          empty = taken.stacks.length ? null : (empty ?? t1);
          const l = count.current.feed(taken, t1);
          latest.current = l;
          setLive({ live: l, angle: taken.angle, size: taken.size, empty: empty === null ? 0 : t1 - empty });
          // pressed a moment ago, and now it has seen enough
          if (pressed.current !== null && l.stacks.length && (Math.min(...l.stacks.map((x) => x.looks)) >= LOOKS || t1 - pressed.current > WAIT_MS)) void shooting.current();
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
    const reopen = () => {
      if (on && camera.current?.track.readyState === 'ended' && !document.hidden) setTurn((n) => n + 1);
    };
    document.addEventListener('visibilitychange', reopen);
    void run();
    return () => {
      on = false;
      document.removeEventListener('visibilitychange', reopen);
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
    if (still) goOn(null);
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
    onShot?.(players.length, p, rest.units);
    setOver(true);
  };

  /* ------------------------------------------------------- the screen -- */

  const l = live?.live;
  const units = l ? unitsOf(l.stacks.flatMap((s) => s.parts), chips) : 0;
  const taken = l?.state === 'taken';
  const steady = l?.state === 'steady';
  const says = !ready ? t('scan.camWait')
    : armed ? t('scan.camStill')
    : !l || l.state === 'empty' ? t((live?.empty ?? 0) > 4000 ? 'live.nothing' : 'live.aim', { name: now.name })
    : taken ? t('live.next', { name: now.name })
    : l.state === 'again' ? t('live.same', { name: now.name })
    : steady ? t('live.ready')
    : l.why === 'edge' ? t(l.stuck ? 'live.edgeAll' : 'live.edge')
    : live!.size < 0.07 ? t('live.closer')
    : live!.angle > 34 ? t('live.lower')
    : l.why === 'stray' ? t('live.stray')
    : l.why === 'moving' ? t('scan.camStill')
    : l.stuck ? t(l.why === 'colour' ? 'live.colour' : 'live.stuck')
    : t('live.counting');
  const through = players.filter((p) => hasNumbers(shots[p.id])).length;
  /** nothing to see, and either nobody has said how to hold it or it has been like this for long */
  const lost = !over && !still && (!l || l.state === 'empty') && (!knows || (live?.empty ?? 0) > 4000);

  const shot = still ? shots[still.id] : undefined;
  const ask: Question | null = still?.phase === 'ask' ? questionOf(still.id) : null;
  const marks: Mark[] = still
    ? still.marks.map((m, i) => {
        const rows = shot?.rows.filter((r) => r.stack === i) ?? [];
        const line = shot?.lines?.[i] ?? [];
        return { ...m, line, rungs: rungsOf(m.rungs, line.length), parts: rows, sure: rows.length > 0 && rows.every((r) => r.sure || r.edited), doubt: rows.some((r) => !r.sure && !r.edited) };
      })
    : over ? [] : (l?.stacks ?? []).map((s) => ({ found: s.found, rungs: rungsOf(s.rungs, s.line.length), line: s.line, parts: s.parts, sure: s.sure, doubt: !s.parts.length || (s.looks > LOOKS && !s.sure) }));
  /** how many chips the lines are for that are drawn on the stack in question */
  const drawn = ask ? marks[ask.stack].line.length : 0;
  const got = still && hasNumbers(shot) ? unitsOf(shot.rows, chips) : null;
  const change = still && got !== null && still.before > 0 ? got - still.before : 0;

  if (trouble) {
    return (
      <div className="vf lv is-trouble" role="alertdialog" aria-modal="true" aria-label={t('scan.camTitle')}>
        <div className="lv-trouble">
          <h2>{t(trouble === 'camera' ? 'live.noCamera' : 'live.noEye')}</h2>
          <p>{t(trouble === 'camera' ? (isNative() ? 'live.noCameraApp' : 'live.noCameraWeb') : 'live.noEyeNote')}</p>
          <button className="btn btn-primary btn-block" onClick={() => { setTrouble(null); setReady(false); setTurn((n) => n + 1); }}>{t('scan.troubleAgain')}</button>
          {trouble === 'camera' && isNative() && <button className="btn btn-ghost btn-block" onClick={() => void openAppSettings()}>{t('live.settings')}</button>}
          <button className="btn btn-ghost btn-block" onClick={() => onList(trouble === 'camera')}>{t('live.list')}</button>
          <button className="btn btn-ghost btn-block" onClick={onClose}>{t('count.close')}</button>
        </div>
      </div>
    );
  }

  return (
    <div className={`vf lv ${ask ? 'is-asking' : ''}`} ref={stage} role="dialog" aria-modal="true" aria-label={t('scan.camTitle')}>
      <StackMarks size={size} marks={marks} angle={still ? still.angle : live?.angle ?? 15} paint={paint} faded={taken && !still} still={!!still}
        spot={ask ? { stack: ask.stack, chips: ask.about === 'colour' ? ask.chips : null } : null}>
        <video ref={video} className="vf-picture" playsInline muted autoPlay />
        <canvas ref={frozen} className="vf-picture" hidden={!still} />
      </StackMarks>
      {still?.phase === 'look' && <i className="vf-flash" aria-hidden />}

      {lost && <figure className="lv-how"><HowPicture label={t('scan.howAlt')} /></figure>}

      <div className="vf-top">
        <div className="vf-who" key={now.id} aria-live="polite">
          <small>{alone ? t('live.single') : only ? t('live.again') : t('scan.camOf', { i: at + 1, n: players.length })}</small>
          <b>{now.emoji && <span className="vf-emoji">{now.emoji}</span>}{now.name}</b>
        </div>
        <div className="lv-corner">
          <button className="vf-x" onClick={() => onList()} aria-label={t('live.list')}><IconMore size={24} /></button>
          <button className="vf-x" onClick={onClose} aria-label={t('count.close')}><IconClose size={24} /></button>
        </div>
      </div>

      {over ? (
        <div className={`lv-end ${standing.fits ? 'is-right' : ''}`} role="status">
          <IconCheck size={44} />
          <b>{only ? now.name : t(through === 1 ? 'scan.arrivedOne' : 'scan.arrived', { n: through })}</b>
          <span>{standing.fits ? t('scan.sumOk') : hasNumbers(shots[now.id]) ? money(unitsOf(shots[now.id].rows, chips)) : ''}</span>
        </div>
      ) : null}

      {ask ? (
        <div className="vf-bottom lv-question" key={`${ask.stack}-${ask.about}-${ask.about === 'colour' ? ask.chips.join() : ''}`}>
          <h3>{ask.about === 'number' ? t('live.howMany') : t(ask.chips.length === 1 ? 'live.whichOne' : 'live.which', { n: ask.chips.length })}</h3>
          {ask.about === 'number' && drawn > 0 && <p>{t('live.drawn', { n: drawn })}</p>}
          <div className={`lv-ask ${ask.about === 'number' || ask.colors.length > 2 ? 'is-few' : ''}`} role="group">
            {ask.about === 'number'
              ? ask.numbers.map((n) => <button key={n} className={n === drawn ? 'is-drawn' : ''} onClick={() => answer(() => answerNumber(ask, n))}>{n}</button>)
              : ask.colors.map((c) => (
                <button key={c} onClick={() => answer(() => answerColour(ask, c))} aria-label={t(`scan.color.${c}`)}>
                  <i style={{ background: paint(c) }} />{fmtNum(chips.find((x) => x.color === c)?.value ?? 0, lang)}
                </button>
              ))}
          </div>
          {ask.about === 'colour' && (
            // it may be none of these: every other chip of the set, small
            <div className="lv-ask is-rest" role="group" aria-label={t('live.others')}>
              {chips.filter((c) => !ask.colors.includes(c.color)).map((c) => (
                <button key={c.color} onClick={() => answer(() => answerColour(ask, c.color))} aria-label={t(`scan.color.${c.color}`)}><i style={{ background: c.hex }} /></button>
              ))}
            </div>
          )}
          <div className="lv-other">
            <button onClick={again}>{t('live.redo')}</button>
            <button onClick={() => { setStill({ ...still!, phase: 'done', later: true }); counted(still!.id); }}>{t('live.later')}</button>
          </div>
        </div>
      ) : (
        <div className="vf-bottom">
          {still?.phase === 'done' && got !== null ? (
            <div className={`lv-got ${openStacks(shot) ? 'is-open' : ''}`} role="status">
              {openStacks(shot) ? <em>?</em> : <IconCheck size={30} />}
              <span>
                <small>{still.name}</small>
                <b>{money(got)}</b>
                {change !== 0 && <small>{change > 0 ? '↑ +' : '↓ −'}{money(Math.abs(change))}</small>}
              </span>
            </div>
          ) : (
            <>
              <div className="lv-sum">{!over && l && !taken && units > 0 ? money(units) : ''}</div>
              <p aria-live="polite">{over || still ? '' : says}</p>
            </>
          )}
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
          <div className="vf-keys" style={over || still ? { visibility: 'hidden' } : undefined}>
            {only ? <span className="vf-key" />
              : rest && !over ? <button className="vf-key" onClick={takeWhatIsLeft}>{t('live.rest', { money: money(rest.units) })}</button>
              : <button className="vf-key" onClick={skip}>{t('scan.camSkip')}</button>}
            <button className={`vf-shoot lv-shoot ${steady ? 'is-ready' : ''} ${armed ? 'is-busy' : ''}`} style={{ '--done': l && !taken ? l.progress : 0 } as CSSProperties}
              onClick={press} disabled={!l?.stacks.length || taken || over} aria-label={t('live.take', { name: now.name })} />
            {torch === null ? <span className="vf-key" /> : (
              <button className={`vf-key ${torch ? 'is-on' : ''}`} aria-pressed={torch}
                onClick={() => { const on = !torch; setTorchOn(on); void setTorch(camera.current, on); }}>
                {t('scan.camTorch')}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
