import { useEffect, useRef, useState, type ReactNode } from 'react';
import { IconCamera, IconCheck, IconClose, IconPlus, IconShare } from './Icons';
import Viewfinder from './Viewfinder';
import { useBackHandler } from '../lib/backHandler';
import { cameraWorthTrying } from '../lib/camera';
import { chipsFor, chipsForGap, SCAN_COLORS, unitsOf, type Part, type ScanChip, type ScanColor } from '../lib/chipScan';
import type { Photo } from '../lib/scanRun';
import {
  addRow, canRetry, checkShot, editRow, hasNumbers, holdRound, isBusy, lookAgain, openRound, openStacks, photoOf, retryShot, takeShot, useShots, useStanding,
  type HowToCount, type Shot, type ShotRow,
} from '../lib/scanSession';
import { fmtMoney, fmtNum } from '../lib/money';
import type { Lang } from '../lib/i18n';

export interface PhotoPlayer {
  id: string;
  name: string;
  emoji?: string;
  /** the last known stack, in chip points */
  before: number;
}
export interface PhotoResult {
  id: string;
  name: string;
  units: number;
  rows: ShotRow[];
}
export interface PhotoFinish {
  results: PhotoResult[];
  /** everybody at the table has been counted */
  all: boolean;
  /** the counted money is exactly the money on the table, and nothing is in doubt */
  exact: boolean;
  /** nothing more will change by itself */
  over: boolean;
}

/** The numbers of a photo as a file name: what it is, and what the phone took it for. */
const whatItIs = (s: Shot) => {
  const name = (rows: { color: ScanColor; n: number }[]) => rows.map((r) => `${r.color}${r.n}`).join('+');
  const stacks = [...new Set(s.rows.map((r) => r.stack))].sort((a, b) => a - b);
  const saw = (s.seen ?? []).map((x) => name((x.counts[0]?.runs ?? []).map((n, i) => ({ color: x.colors[i], n }))));
  return `chips_${stacks.map((k) => name(s.rows.filter((r) => r.stack === k))).join('_')}__saw_${saw.join('_')}.jpg`;
};

/** What a camera that counts by itself has to know. */
export interface LiveCamera {
  /** everybody at the table, in seating order */
  players: PhotoPlayer[];
  /** whose stacks come first */
  first: string;
  /** just this one, again */
  only: boolean;
  /** one player is left and everybody else is beyond doubt: this is what must be theirs */
  rest: { id: string; units: number; parts: Part[] } | null;
  /** a player has been counted: how many so far, who, and how much it is */
  onShot?: (count: number, player: PhotoPlayer, units?: number) => void;
  onClose: () => void;
  /** show the numbers so far, and the other ways of counting */
  onList: () => void;
  /** nobody is left */
  onDone: () => void;
}

/**
 * Counting the table by photo: a list of players, a camera button, a sum.
 *
 * It knows nothing about the app's store or about who pays for Claude, because the same
 * screen runs in two places: inside ChipStack (components/PhotoRound) and on the page in
 * Claude that counts on the person's own plan (src/scan). Everything it needs comes in
 * as props; the photos themselves live in lib/scanSession, which goes on counting when
 * this sheet is closed.
 *
 * There are three cameras. In the app the picture stays on and is counted while the phone
 * is pointed at the stacks (`live`, components/LiveView); on the page in Claude a viewfinder
 * takes a photo per tap (components/Viewfinder); where neither works, the phone's own
 * camera app does it.
 */
export default function PhotoCount({
  t, lang, players, chips, unit, currency, total, how, live, viewfinder = false, foot, extra, finish, onClose, onShot, onShare, onWalked,
}: {
  t: (key: string, vars?: Record<string, string | number>) => string;
  lang: Lang;
  players: PhotoPlayer[];
  chips: ScanChip[];
  /** what one chip point is worth */
  unit: number;
  currency: string;
  /** chip points on the table, if known: the check-sum */
  total: number | null;
  /** null: there is nobody to ask here, only results to look at */
  how: HowToCount | null;
  /** a camera that counts by itself while it is pointed at the stacks; then this list is
      only what comes after it */
  live?: (to: LiveCamera) => ReactNode;
  /** this place may show the camera itself */
  viewfinder?: boolean;
  /** small print under the list */
  foot?: ReactNode;
  /** rows under the player list (the page lets you add a player) */
  extra?: ReactNode;
  /** the button that takes the numbers home */
  finish: (f: PhotoFinish) => ReactNode;
  onClose?: () => void;
  /** a photo was just taken: how many so far, of whom, and what it came to if that is known */
  onShot?: (count: number, player: PhotoPlayer, units?: number) => void;
  /** a photo that was counted wrong is worth more than a hundred that were not */
  onShare?: (photo: Blob, name: string) => void;
  /** The walk with the live camera is over and there is nothing left to look at. */
  onWalked?: (f: PhotoFinish) => void;
}) {
  const shots = useShots();
  const standing = useStanding();
  const [openId, setOpenId] = useState<string | null>(null);
  /** whose stacks the camera is asking for; null: it is closed */
  const [aim, setAim] = useState<PhotoPlayer[] | null>(() => (live && players.length && !players.some((p) => shots[p.id]) ? players : null));
  /** ...only this one, again */
  const [again, setAgain] = useState(false);
  /** the live camera has just been closed: is there anything left to do here? */
  const [walked, setWalked] = useState(false);
  const [own, setOwn] = useState(() => viewfinder && cameraWorthTrying());
  const camera = useRef<HTMLInputElement>(null);
  const gallery = useRef<HTMLInputElement>(null);
  /** whose photo the camera is about to bring back */
  const target = useRef<string | null>(null);
  useBackHandler(aim === null, () => onClose?.()); // the camera has a way back of its own
  useBackHandler(openId !== null, () => setOpenId(null));

  const money = (units: number) => fmtMoney(units * unit, currency, lang);
  const open = players.filter((p) => !shots[p.id]);
  const next = open[0] ?? null;
  const done = players.filter((p) => hasNumbers(shots[p.id]));
  const all = players.length > 0 && done.length === players.length;
  const counted = unitsOf(done.flatMap((p) => shots[p.id].rows), chips);
  const gap = total === null ? null : Math.round((counted - total) * 1000) / 1000;
  const over = standing.phase === 'over';
  const doubts = done.reduce((n, p) => n + openStacks(shots[p.id]), 0);
  const exact = all && gap === 0 && !doubts;

  useEffect(() => {
    openRound({ ids: players.map((p) => p.id), before: players.map((p) => p.before), chips, total, how });
  }, [players, chips, total, how]);
  useEffect(() => { if (aim) holdRound(true); }, [aim]);
  useEffect(() => () => holdRound(false), []);

  /** hand the phone over to the camera: for this player, and then for whoever is left */
  const shoot = (p: PhotoPlayer, others: PhotoPlayer[] = []) => {
    setAgain(!others.length && hasNumbers(shots[p.id]));
    if (own || live) setAim([p, ...others.filter((o) => o.id !== p.id)]);
    else pick(p.id, camera.current);
  };
  const lower = (over = false) => {
    setAim(null);
    holdRound(false, over);
  };
  const pick = (id: string, input: HTMLInputElement | null) => {
    target.current = id;
    input?.click();
  };
  const take = (p: PhotoPlayer, photo: Photo, already = 0) => {
    if (!how) return;
    const before = players.filter((x) => x.id !== p.id && shots[x.id]).length;
    takeShot(p.id, photo, how);
    onShot?.(before + already + 1, p);
  };
  const picked = (input: HTMLInputElement) => {
    // several at once were taken one after the other, round the table
    const files = [...(input.files ?? [])].sort((a, b) => a.lastModified - b.lastModified);
    input.value = ''; // the same picture may be chosen twice
    const first = players.find((x) => x.id === target.current);
    if (!files.length || !first) return;
    const order = [first, ...open.filter((p) => p.id !== first.id)];
    files.slice(0, order.length).forEach((file, i) => take(order[i], { file }, i));
  };
  const tap = (p: PhotoPlayer) => {
    const s = shots[p.id];
    if (hasNumbers(s) && !s.rest) setOpenId(p.id);
    else if (s?.rest) shoot(p);
    else if (how && canRetry(p.id)) retryShot(p.id, how);
    else if (how && !isBusy(s)) shoot(p, open);
  };

  const status = (p: PhotoPlayer, s?: Shot): ReactNode => {
    if (!s) return how ? t(live ? 'live.tap' : 'scan.tap') : '';
    if (s.state === 'failed') return <span className="ph-bad">{t(`scan.err.${s.error ?? 'answer'}`)}</span>;
    if (s.state === 'counting') return s.stacks === 1 ? t('scan.countingOne') : t('scan.counting', { n: s.stacks });
    if (!hasNumbers(s)) return t(`scan.${s.state}`);
    if (s.state === 'checking') return t('scan.checking');
    if (s.rest) return t('live.wasRest');
    const unsure = openStacks(s);
    if (unsure && over) return <span className="ph-warn">{unsure === 1 ? t('scan.toCheckOne') : t('scan.toCheck', { n: unsure })}</span>;
    const units = unitsOf(s.rows, chips);
    const delta = units - p.before;
    return (
      <>
        {t('scan.chips', { n: fmtNum(s.rows.reduce((n, r) => n + r.n, 0), lang) })}
        {p.before > 0 && delta !== 0 && (
          <> <span className={delta > 0 ? 'ph-up' : 'ph-down'}>{delta > 0 ? '↑ +' : '↓ −'}{money(Math.abs(delta))}</span></>
        )}
      </>
    );
  };

  const near = gap ? chipsForGap(gap, chips) : null;
  const suspected = players.find((p) => p.id === standing.suspect);
  const results: PhotoResult[] = done.map((p) => ({
    id: p.id, name: p.name, units: unitsOf(shots[p.id].rows, chips), rows: shots[p.id].rows,
  }));
  const opened = players.find((p) => p.id === openId);

  const left = total === null ? -1 : total - counted;
  const restIs = open.length === 1 && done.length === players.length - 1 && done.length > 0 && !doubts && left >= 0 ? chipsFor(left, chips) : null;

  /* The camera has been put down. If every stack is beyond doubt, this list has nothing to
     say that is not in the table already, and nobody should have to close it. */
  const home = useRef({ onWalked, onClose });
  home.current = { onWalked, onClose };
  useEffect(() => {
    if (!walked || !over) return;
    setWalked(false);
    if (!done.length) home.current.onClose?.();
    else if (!doubts && !(all && gap !== 0 && gap !== null)) home.current.onWalked?.({ results, all, exact, over });
    // everything it reads belongs to the same picture of the round
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [walked, over, shots]);

  return (
    <div className="cr-sheet ph-sheet" role="dialog" aria-modal="true" aria-label={t('scan.title')}>
      <div className="cr-head">
        <div className="cr-step">{t('count.passProgress', { done: done.length, total: players.length })}</div>
        <div className="cr-title">{t('scan.title')}</div>
        {onClose && <button className="cr-x icon-btn" onClick={onClose} aria-label={t('count.close')}><IconClose size={20} /></button>}
      </div>

      <div className="cr-body">
        <div className="ph-wrap">
          {how && !Object.keys(shots).length && (
            <figure className="ph-how">
              <HowPicture label={t('scan.howAlt')} />
              <figcaption>{t('scan.tip')}</figcaption>
            </figure>
          )}

          <div className="ph-list">
            {players.map((p) => {
              const s = shots[p.id];
              const state = !s ? (next?.id === p.id ? 'next' : 'todo') : isBusy(s) ? 'busy' : s.state === 'checking' ? 'done is-busy' : s.state;
              return (
                <button key={p.id} className={`ph-player is-${state}`} onClick={() => tap(p)} disabled={state === 'busy' || (!how && !s)}>
                  <span className={`ph-face ${p.emoji ? '' : 'is-letter'}`}>{p.emoji || p.name.slice(0, 1).toUpperCase() || '?'}</span>
                  <span className="ph-who">
                    <b>{p.name}</b>
                    <small aria-live="polite">{status(p, s)}</small>
                  </span>
                  {hasNumbers(s) ? (
                    <span className={`ph-amount ${openStacks(s) ? 'is-first' : ''}`}>
                      {money(unitsOf(s.rows, chips))}
                      {!openStacks(s) && <i><IconCheck size={16} /></i>}
                    </span>
                  ) : (
                    !s && how && <span className="ph-cam"><IconCamera size={22} /></span>
                  )}
                </button>
              );
            })}
          </div>
          {extra}

          {done.length > 0 && total !== null && total > 0 && (
            <div className={`ph-sum ${exact ? 'ok' : all && over && gap !== 0 ? 'off' : ''}`}>
              <div className="ph-sum-row">
                <span>{t('count.passCounted')} <b>{money(counted)}</b></span>
                <span>{t('count.passTable')} <b>{money(total)}</b></span>
              </div>
              <div className="ph-track" aria-hidden><i style={{ width: `${Math.min(100, (counted / total) * 100)}%` }} /></div>
              {all && gap === 0 && (exact || over) && <p className="ph-tick"><IconCheck size={18} /> <span>{t('scan.sumOk')}</span></p>}
              {!all && over && standing.fits && <p className="ph-tick ph-good"><IconCheck size={18} /> <span>{t('scan.partOk')}</span></p>}
              {standing.phase === 'looking' && <p role="status">{t(standing.looking === 1 ? 'scan.lookingOne' : 'scan.looking', { n: standing.looking })}</p>}
              {all && over && gap !== null && gap !== 0 && (
                <p>
                  <b>{t(gap < 0 ? 'scan.sumShort' : 'scan.sumOver', { money: money(Math.abs(gap)) })}</b>
                  {near && <span>{t('scan.gapIs', { n: near.n, chip: `${t(`scan.color.${near.chip.color}`)} (${fmtNum(near.chip.value, lang)})` })}</span>}
                  {gap < 0 && <span>{t('scan.gapPot')}</span>}
                  {suspected && <button className="link-btn" onClick={() => setOpenId(suspected.id)}>{t('scan.suspect', { name: suspected.name })}</button>}
                </p>
              )}
            </div>
          )}

          {standing.trouble && doubts > 0 && (
            <p className="ph-foot is-bad" role="alert">
              {t(standing.trouble === 'limit' ? 'scan.troubleLimit' : 'scan.trouble')}{' '}
              <button className="link-btn" onClick={lookAgain}>{t('scan.troubleAgain')}</button>
            </p>
          )}

          {how && next && (
            <button className="link-btn ph-gallery" onClick={() => pick(next.id, gallery.current)}>{t('scan.gallery')}</button>
          )}
          {foot}
        </div>
      </div>

      <div className="cr-bar ph-bar">
        {done.length > 0 && finish({ results, all, exact, over })}
        {how && next && (
          <button className="btn btn-primary ph-snap" onClick={() => shoot(next, open)}>
            <IconCamera size={22} /> <span>{t(live ? 'live.go' : 'scan.snap', { name: next.name })}</span>
          </button>
        )}
      </div>

      <input ref={camera} className="ph-file" type="file" accept="image/*" capture="environment" tabIndex={-1} aria-hidden
        data-testid="scan-camera" onChange={(e) => picked(e.currentTarget)} />
      <input ref={gallery} className="ph-file" type="file" accept="image/*" multiple tabIndex={-1} aria-hidden
        data-testid="scan-gallery" onChange={(e) => picked(e.currentTarget)} />

      {aim && live && live({
        players,
        first: aim[0].id,
        only: again,
        rest: restIs && { id: open[0].id, units: left, parts: restIs },
        onShot,
        onList: () => lower(),
        onDone: () => { lower(true); setWalked(!again); },
        // nothing has been counted: this was a tap on the wrong button
        onClose: () => { if (again || players.some((p) => shots[p.id])) { lower(true); setWalked(!again); } else onClose?.(); },
      })}

      {aim && !live && (
        <Viewfinder
          t={t}
          sitters={aim}
          onShot={(id, photo) => take(players.find((p) => p.id === id)!, photo)}
          onClose={() => lower()}
          onNone={(atOnce) => {
            lower();
            setOwn(false);
            if (atOnce) pick(aim[0].id, camera.current);
          }}
        />
      )}

      {opened && hasNumbers(shots[opened.id]) && (
        <ShotCheck
          t={t}
          lang={lang}
          player={opened}
          shot={shots[opened.id]}
          chips={chips}
          money={money}
          over={over}
          fits={standing.fits}
          onAgain={how ? () => { setOpenId(null); shoot(opened); } : undefined}
          again={t(live ? 'live.again' : 'scan.again')}
          onShare={onShare && photoOf(opened.id) ? () => onShare(photoOf(opened.id)!.file, whatItIs(shots[opened.id])) : undefined}
          onClose={() => setOpenId(null)}
        />
      )}
    </div>
  );
}

/** One player's stacks: what was seen, what was counted, and − / + where it is wrong. */
function ShotCheck({
  t, lang, player, shot, chips, money, over, fits, onAgain, again, onShare, onClose,
}: {
  t: (key: string, vars?: Record<string, string | number>) => string;
  lang: Lang;
  player: PhotoPlayer;
  shot: Shot;
  chips: ScanChip[];
  money: (units: number) => string;
  /** everybody who could look has looked; until then a doubt is nothing to worry about */
  over: boolean;
  fits: boolean;
  onAgain?: () => void;
  again: string;
  /** hand the photo on, with the right numbers in its name */
  onShare?: () => void;
  onClose: () => void;
}) {
  const [zoom, setZoom] = useState<number | null>(null);
  const [colorOf, setColorOf] = useState<number | null>(null);
  useBackHandler(zoom !== null, () => setZoom(null));
  const value = new Map(chips.map((c) => [c.color, c.value]));
  const hex = new Map(chips.map((c) => [c.color, c.hex]));
  const paint = (c: ScanColor) => hex.get(c) ?? SCAN_COLORS[c];
  const label = (c: ScanColor) => `${t(`scan.color.${c}`)} ${value.has(c) ? fmtNum(value.get(c)!, lang) : '—'}`;

  const says = (r: ShotRow) => {
    if (r.edited) return <small className="ph-yours">{t(r.stack < 0 ? 'scan.byHand' : 'scan.byYou')}</small>;
    const good = (key: string) => <small className="ph-good"><IconCheck size={14} /> {t(key)}</small>;
    if (r.bySum) return good('scan.bySum');
    const n = shot.rows.filter((x) => x.stack === r.stack).reduce((sum, x) => sum + x.n, 0);
    if (r.sure) {
      if (r.phone === null && !r.looks.length) return null; // counted elsewhere
      if (!r.looks.length) return good(fits ? 'scan.byPhoneSum' : 'scan.byPhone');
      return good(r.phone === n ? 'scan.byBoth' : 'scan.byClaude');
    }
    if (!over) return <small className="ph-yours">{t('scan.byPhone')}</small>;
    if (r.phone === null && !r.looks.length) return <small className="ph-warn">{t('scan.unseen')}</small>;
    if (r.why === 'number') {
      return (
        <small className="ph-warn">
          {r.looks.length ? t('scan.numbers', { phone: r.phone ?? '–', list: r.looks.join(', ') }) : t('scan.phoneOpen')}
        </small>
      );
    }
    return <small className="ph-warn">{t(r.why === 'colors' ? 'scan.colorsOpen' : 'scan.viewOpen')}</small>;
  };
  const stepper = (r: ShotRow, i: number) => (
    <span className="ph-step">
      <button onClick={() => editRow(player.id, i, { n: r.n - 1 })} aria-label={t('scan.less')}>−</button>
      <output>{r.n}</output>
      <button onClick={() => editRow(player.id, i, { n: r.n + 1 })} aria-label={t('scan.more')}>+</button>
    </span>
  );
  const zoomed = zoom !== null ? shot.rows[zoom] : undefined;

  return (
    <div className="cr-sheet ph-sheet ph-check" role="dialog" aria-modal="true" aria-label={player.name}>
      <div className="cr-head">
        <div className="cr-step">{player.emoji ? `${player.emoji} ` : ''}{player.name}</div>
        <div className="cr-title ph-check-sum">{money(unitsOf(shot.rows, chips))}</div>
        <button className="cr-x icon-btn" onClick={onClose} aria-label={t('count.close')}><IconClose size={20} /></button>
      </div>

      <div className="cr-body">
        <div className="ph-wrap">
          {shot.picture && <img className="ph-photo" src={shot.picture} alt={player.name} />}
          {shot.rows.map((r, i) => (
            <div className={`ph-row ${r.sure || r.edited || !over ? '' : 'is-open'}`} key={i}>
              {shot.strips?.[r.stack] ? (
                <button className="ph-strip" onClick={() => setZoom(i)} aria-label={t('scan.zoom', { n: r.stack + 1 })}>
                  <img src={shot.strips[r.stack]} alt="" />
                  <i>{r.stack + 1}</i>
                </button>
              ) : (
                <span className="ph-strip is-empty" style={{ background: paint(r.color) }} />
              )}
              <span className="ph-what">
                <button className="ph-color" onClick={() => setColorOf(colorOf === i ? null : i)} aria-expanded={colorOf === i}
                  aria-label={`${t('scan.pickColor', { n: i + 1 })}: ${label(r.color)}`}>
                  <i style={{ background: paint(r.color) }} /> {label(r.color)}
                </button>
                {says(r)}
              </span>
              {stepper(r, i)}
              {colorOf === i && (
                <span className="ph-colors">
                  {chips.map((c) => (
                    <button key={c.id} className={c.color === r.color ? 'on' : ''} style={{ background: c.hex }}
                      onClick={() => { editRow(player.id, i, { color: c.color }); setColorOf(null); }}
                      aria-label={label(c.color)} title={label(c.color)} />
                  ))}
                </span>
              )}
            </div>
          ))}
          {chips.length > 0 && (
            <button className="link-btn" onClick={() => { addRow(player.id, chips[0].color); setColorOf(shot.rows.length); }}>
              <IconPlus size={16} />&nbsp;{t('scan.addStack')}
            </button>
          )}
          {onShare && (
            <p className="ph-foot">
              <button className="link-btn" onClick={onShare}><IconShare size={16} />&nbsp;{t('scan.share')}</button>
              <br />{t('scan.shareNote')}
            </p>
          )}
        </div>
      </div>

      <div className="cr-bar ph-bar">
        {onAgain && <button className="btn btn-ghost" onClick={onAgain}>{again}</button>}
        <button className="btn btn-primary ph-snap" onClick={() => { checkShot(player.id); onClose(); }}>{t('scan.right')}</button>
      </div>

      {zoomed && zoom !== null && (
        <div className="ph-zoom" role="dialog" aria-modal="true" aria-label={t('scan.zoom', { n: zoomed.stack + 1 })}>
          <img src={shot.strips?.[zoomed.stack]} alt="" onClick={() => setZoom(null)} />
          <div className="ph-zoom-bar">
            <span className="ph-color"><i style={{ background: paint(zoomed.color) }} /> {label(zoomed.color)}</span>
            {stepper(zoomed, zoom)}
            <button className="icon-btn" onClick={() => setZoom(null)} aria-label={t('count.close')}><IconClose size={20} /></button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Where to hold the phone, drawn: level with the table, looking at the chips' edges. */
export function HowPicture({ label }: { label: string }) {
  const stacks: [ScanColor, number, number][] = [['red', 7, 196], ['cyan', 10, 244], ['green', 5, 292], ['orange', 8, 340]];
  return (
    <svg viewBox="0 0 400 150" role="img" aria-label={label}>
      <path className="ph-how-view" d="M78 84 L372 22 V126 L78 100 Z" />
      <rect className="ph-how-table" x="0" y="126" width="400" height="24" />
      <g transform="rotate(-3 60 92)">
        <rect className="ph-how-phone" x="50" y="56" width="17" height="66" rx="5" />
        <circle className="ph-how-lens" cx="68.5" cy="72" r="3.6" />
      </g>
      {stacks.map(([color, n, x]) =>
        Array.from({ length: n }, (_, i) => (
          <rect key={`${x}-${i}`} x={x - 20 + ((i * 7) % 3) - 1} y={126 - (i + 1) * 9} width="40" height="8" rx="2" fill={SCAN_COLORS[color]}
            stroke="var(--color-surface-sunken)" strokeWidth="1" />
        )),
      )}
    </svg>
  );
}
