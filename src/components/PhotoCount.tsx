import { useEffect, useRef, useState, type ReactNode } from 'react';
import { IconCamera, IconCheck, IconClose, IconPlus } from './Icons';
import { useBackHandler } from '../lib/backHandler';
import { chipsForGap, SCAN_COLORS, unitsOf, type ScanChip, type ScanColor } from '../lib/chipScan';
import {
  addRow, canRetry, checkShot, editRow, isBusy, openStacks, retryShot, settleTable, takeShot, useShots,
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
  /** the counted money is exactly the money on the table */
  exact: boolean;
}

/**
 * Counting the table by photo: a list of players, a camera button, a sum.
 *
 * It knows nothing about the app's store or about who pays for Claude, because the same
 * screen runs in two places: inside ChipStack (components/PhotoRound) and on the page in
 * Claude that counts on the person's own plan (src/scan). Everything it needs comes in
 * as props; the photos themselves live in lib/scanSession, which goes on counting when
 * this sheet is closed.
 */
export default function PhotoCount({
  t, lang, players, chips, unit, currency, total, how, foot, extra, finish, onClose, onShot,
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
  /** small print under the list */
  foot?: ReactNode;
  /** rows under the player list (the page lets you add a player) */
  extra?: ReactNode;
  /** the button that takes the numbers home */
  finish: (f: PhotoFinish) => ReactNode;
  onClose?: () => void;
  /** a photo was just taken: how many so far, and of whom */
  onShot?: (count: number, player: PhotoPlayer) => void;
}) {
  const shots = useShots();
  const [openId, setOpenId] = useState<string | null>(null);
  const camera = useRef<HTMLInputElement>(null);
  const gallery = useRef<HTMLInputElement>(null);
  /** whose photo the camera is about to bring back */
  const target = useRef<string | null>(null);
  useBackHandler(true, () => onClose?.());
  useBackHandler(openId !== null, () => setOpenId(null));

  const money = (units: number) => fmtMoney(units * unit, currency, lang);
  const next = players.find((p) => !shots[p.id]) ?? null;
  const done = players.filter((p) => shots[p.id]?.state === 'done');
  const all = players.length > 0 && done.length === players.length;
  const counted = unitsOf(done.flatMap((p) => shots[p.id].rows), chips);
  const gap = total === null ? null : Math.round((counted - total) * 1000) / 1000;
  const exact = all && gap === 0;

  /* The last photo is in: if the money on the table leaves only one answer for the
     stacks the looks disagreed about, that is the answer. */
  useEffect(() => {
    if (all && total !== null) settleTable(players.map((p) => p.id), chips, total);
  }, [all, shots, players, chips, total]);

  const pick = (id: string, input: HTMLInputElement | null) => {
    target.current = id;
    input?.click();
  };
  const picked = (input: HTMLInputElement) => {
    const file = input.files?.[0];
    input.value = ''; // the same picture may be chosen twice
    const p = players.find((x) => x.id === target.current);
    if (!file || !p || !how) return;
    const before = Object.keys(shots).filter((id) => id !== p.id && players.some((x) => x.id === id)).length;
    takeShot(p.id, file, how);
    onShot?.(before + 1, p);
  };
  const tap = (p: PhotoPlayer) => {
    const s = shots[p.id];
    if (s?.state === 'done') setOpenId(p.id);
    else if (how && canRetry(p.id)) retryShot(p.id, how);
    else if (how && !isBusy(s)) pick(p.id, camera.current);
  };

  const status = (p: PhotoPlayer, s?: Shot): ReactNode => {
    if (!s) return how ? t('scan.tap') : '';
    if (s.state === 'failed') return <span className="ph-bad">{t(`scan.err.${s.error ?? 'answer'}`)}</span>;
    if (s.state === 'counting') return s.stacks === 1 ? t('scan.countingOne') : t('scan.counting', { n: s.stacks });
    if (s.state === 'checking') return s.stacks === 1 ? t('scan.checkingOne') : t('scan.checking', { n: s.stacks });
    if (s.state !== 'done') return t(`scan.${s.state}`);
    const open = openStacks(s);
    if (open) return <span className="ph-warn">{open === 1 ? t('scan.toCheckOne') : t('scan.toCheck', { n: open })}</span>;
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
  const results: PhotoResult[] = done.map((p) => ({
    id: p.id, name: p.name, units: unitsOf(shots[p.id].rows, chips), rows: shots[p.id].rows,
  }));
  const opened = players.find((p) => p.id === openId);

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
              const state = !s ? (next?.id === p.id ? 'next' : 'todo') : isBusy(s) ? 'busy' : s.state;
              return (
                <button key={p.id} className={`ph-player is-${state}`} onClick={() => tap(p)} disabled={state === 'busy' || (!how && !s)}>
                  <span className={`ph-face ${p.emoji ? '' : 'is-letter'}`}>{p.emoji || p.name.slice(0, 1).toUpperCase() || '?'}</span>
                  <span className="ph-who">
                    <b>{p.name}</b>
                    <small aria-live="polite">{status(p, s)}</small>
                  </span>
                  {s?.state === 'done' ? (
                    <span className="ph-amount">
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
            <div className={`ph-sum ${exact ? 'ok' : all ? 'off' : ''}`}>
              <div className="ph-sum-row">
                <span>{t('count.passCounted')} <b>{money(counted)}</b></span>
                <span>{t('count.passTable')} <b>{money(total)}</b></span>
              </div>
              <div className="ph-track" aria-hidden><i style={{ width: `${Math.min(100, (counted / total) * 100)}%` }} /></div>
              {exact && <p><IconCheck size={18} /> {t('scan.sumOk')}</p>}
              {all && !exact && gap !== null && (
                <p>
                  <b>{t(gap < 0 ? 'scan.sumShort' : 'scan.sumOver', { money: money(Math.abs(gap)) })}</b>
                  {near && <span>{t('scan.gapIs', { n: near.n, chip: `${t(`scan.color.${near.chip.color}`)} (${fmtNum(near.chip.value, lang)})` })}</span>}
                  {gap < 0 && <span>{t('scan.gapPot')}</span>}
                </p>
              )}
            </div>
          )}

          {how && next && (
            <button className="link-btn ph-gallery" onClick={() => pick(next.id, gallery.current)}>{t('scan.gallery')}</button>
          )}
          {foot}
        </div>
      </div>

      <div className="cr-bar ph-bar">
        {done.length > 0 && finish({ results, all, exact })}
        {how && next && (
          <button className="btn btn-primary ph-snap" onClick={() => pick(next.id, camera.current)}>
            <IconCamera size={22} /> <span>{t('scan.snap', { name: next.name })}</span>
          </button>
        )}
      </div>

      <input ref={camera} className="ph-file" type="file" accept="image/*" capture="environment" tabIndex={-1} aria-hidden
        data-testid="scan-camera" onChange={(e) => picked(e.currentTarget)} />
      <input ref={gallery} className="ph-file" type="file" accept="image/*" tabIndex={-1} aria-hidden
        data-testid="scan-gallery" onChange={(e) => picked(e.currentTarget)} />

      {opened && shots[opened.id]?.state === 'done' && (
        <ShotCheck
          t={t}
          lang={lang}
          player={opened}
          shot={shots[opened.id]}
          chips={chips}
          money={money}
          onAgain={how ? () => { setOpenId(null); pick(opened.id, camera.current); } : undefined}
          onClose={() => setOpenId(null)}
        />
      )}
    </div>
  );
}

/** One player's stacks: what was seen, what was counted, and − / + where it is wrong. */
function ShotCheck({
  t, lang, player, shot, chips, money, onAgain, onClose,
}: {
  t: (key: string, vars?: Record<string, string | number>) => string;
  lang: Lang;
  player: PhotoPlayer;
  shot: Shot;
  chips: ScanChip[];
  money: (units: number) => string;
  onAgain?: () => void;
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
    if (r.bySum) return <small className="ph-good">{t('scan.bySum')}</small>;
    if (r.sure) return r.votes.length > 0 ? <small className="ph-good">{t('scan.twice')}</small> : null;
    if (!r.votes.length) return <small className="ph-warn">{t('scan.unseen')}</small>;
    return (
      <small className="ph-warn">
        {r.why === 'votes' ? t('scan.votes', { list: r.votes.join(', ') }) : t(r.why === 'colors' ? 'scan.colorsOpen' : 'scan.viewOpen')}
      </small>
    );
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
            <div className={`ph-row ${r.sure || r.edited ? '' : 'is-open'}`} key={i}>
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
        </div>
      </div>

      <div className="cr-bar ph-bar">
        {onAgain && <button className="btn btn-ghost" onClick={onAgain}>{t('scan.again')}</button>}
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
function HowPicture({ label }: { label: string }) {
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
