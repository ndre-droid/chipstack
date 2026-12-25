import { useEffect, useMemo, useRef, useState } from 'react';
import { IconCamera, IconClose, IconLock } from './Icons';
import LiveView from './LiveView';
import PhotoCount, { type PhotoFinish } from './PhotoCount';
import { useBackHandler } from '../lib/backHandler';
import { hasCamera } from '../lib/camera';
import { chipsTonight } from '../lib/chipsTonight';
import { SCAN_MODELS, unitsOf, type ScanModel } from '../lib/chipScan';
import { addToBill, askApi, loadBill, loadKey, loadModel, saveKey, saveModel } from '../lib/claudeApi';
import { canLook, eyeStats, look } from '../lib/eye';
import { useT } from '../lib/i18n';
import { linksOpenHere, openLinkSettings, shareImage } from '../lib/outside';
import { isNative } from '../lib/platform';
import type { PotMove } from '../lib/potMove';
import { hasComeBack, onTheTable, openScanner, seatedPlayers } from '../lib/scanPage';
import { dropShots, hasNumbers, keepScore, loadScores, openStacks, phoneScore, useShots, wilson, type HowToCount } from '../lib/scanSession';
import { useStore } from '../store';
import type { LedgerSnapshot } from '../types';

const KEYS_PAGE = 'https://platform.claude.com/settings/keys';

/**
 * Counting the table with the camera, inside the app.
 *
 * It opens with the camera on (components/LiveView): pointing the phone at a player's
 * stacks counts them, and what is beyond doubt is in the table that very moment, so the
 * big screen follows the walk round the table. Nothing has to be confirmed at the end;
 * the way back is the one "undo" for the whole round. Only what the phone is not sure of
 * waits in the list (components/PhotoCount) for somebody to look at it.
 *
 * The phone does all of this alone. Claude is a second opinion for whoever wants one: over
 * the page that counts on the person's own plan, or here with an API key.
 */
export default function PhotoRound({
  levelIdx,
  onClose,
  onUndoable,
  onSwitchStyle,
}: {
  /** the blinds being played, in a tournament: rebuys are paid out in other chips later on */
  levelIdx?: number | null;
  onClose: () => void;
  onUndoable?: (previous: LedgerSnapshot, label?: string, move?: PotMove) => void;
  /** back to the question of how to count */
  onSwitchStyle: () => void;
}) {
  const { state, dispatch } = useStore();
  const t = useT();
  const shots = useShots();
  const { ledger, settings, denominations } = state;
  const { unitValue, currency } = settings;
  const lang = settings.language ?? 'en';

  /** what everybody had when this round began: the table is being written to as it goes on */
  const [start] = useState(() => new Map(ledger.map((p) => [p.id, p.chips || 0])));
  const players = useMemo(
    () => seatedPlayers(state).map((p) => ({ id: p.id, name: p.name || 'Player', emoji: p.emoji, before: start.get(p.id) ?? 0 })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ledger],
  );
  const total = onTheTable(state);
  // what was handed out does not change while it is being counted
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const chips = useMemo(() => chipsTonight(state, levelIdx), [denominations, levelIdx]);

  const [key, setKey] = useState(loadKey);
  const [model, setModel] = useState<ScanModel>(loadModel);
  const [screen, setScreen] = useState<'count' | 'ways' | 'key' | 'page'>('count');
  const [eye] = useState(canLook);
  const live = eye && hasCamera();
  const how = useMemo<HowToCount | null>(() => {
    const ask = key ? askApi(key, model, (usd) => addToBill(usd)) : null;
    return ask || eye ? { ask, eye: eye ? look : undefined, parallel: 3 } : null;
  }, [key, model, eye]);
  /** what this round has written into the table, and what the table was before it */
  const book = useRef<{ before: LedgerSnapshot; at: number; units: Map<string, number>; exact: boolean } | null>(null);
  const write = (entries: { id: string; units: number }[]) => {
    const fresh = entries.filter((e) => book.current?.units.get(e.id) !== e.units);
    if (!fresh.length) return;
    book.current ??= { before: ledger, at: Date.now(), units: new Map(), exact: false };
    for (const e of fresh) book.current.units.set(e.id, e.units);
    dispatch({
      type: 'LEDGER_SET_CHIPS_MANY',
      entries: fresh.map((e) => ({ id: e.id, chips: e.units > 0 ? e.units : undefined })),
      since: book.current.at,
    });
  };
  // What the phone has counted without a doubt goes straight into the table. Numbers that
  // came back from the page in Claude have been counted elsewhere: those are shown first.
  useEffect(() => {
    write(players
      .filter(({ id }) => hasNumbers(shots[id]) && (shots[id].seen || shots[id].rest) && !openStacks(shots[id]))
      .map(({ id }) => ({ id, units: unitsOf(shots[id].rows, chips) })));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shots, chips]);

  // however this sheet is closed: one way back for the whole round
  const leaving = useRef(() => {});
  leaving.current = () => {
    dispatch({ type: 'COUNTING_SET', progress: null });
    const b = book.current;
    if (!b) return;
    book.current = null;
    // a single stack after a big pot: then only one question is left, who the chips came from
    const [[id, units]] = b.units;
    const move = b.units.size === 1 && !b.exact && start.get(id) ? { id, units: units - start.get(id)!, since: b.at } : undefined;
    onUndoable?.(b.before, b.exact ? t('scan.savedExact') : t(b.units.size === 1 ? 'scan.savedOne' : 'scan.saved', { n: b.units.size }), move);
    dropShots([...b.units.keys()].filter((id) => !openStacks(shots[id])));
  };
  useEffect(() => () => leaving.current(), []);

  /** That was it: what is still open is taken as it stands, because somebody has said so. */
  const finish = ({ results, exact }: PhotoFinish) => {
    write(results.map((r) => ({ id: r.id, units: r.units })));
    if (book.current) book.current.exact = exact;
    // keep score only of what was proved — see lib/scanSession
    for (const { id } of results) if ((exact || shots[id]?.checked) && !shots[id]?.rest) keepScore(model, shots[id]);
    dropShots(results.map((r) => r.id)); // a photo still being counted stays in the queue
    onClose();
  };
  const started = players.some((p) => shots[p.id]);
  // the list and the camera have a way back of their own
  const listed = screen === 'count' && players.length > 0 && chips.length > 0 && (!!how || started);
  useBackHandler(!listed, () => (screen === 'count' ? onClose() : setScreen('count')));

  if (screen === 'key') {
    return <KeySetup onClose={() => setScreen('count')} onDone={(k, m) => { setKey(k); setModel(m); setScreen('count'); }} />;
  }

  if (players.length === 0 || chips.length === 0) {
    return (
      <div className="cr-sheet" role="dialog" aria-modal="true">
        <div className="cr-body">
          <div className="empty">{t('count.noPlayers')}</div>
          <button className="btn btn-primary btn-block" onClick={onClose}>{t('count.close')}</button>
        </div>
      </div>
    );
  }

  if (screen === 'page' && !started) {
    return <OutThere onOpen={() => openScanner(state)} onClose={onClose} onOther={() => setScreen('ways')} />;
  }

  if (screen === 'ways' || (!how && !started)) {
    return (
      <div className="cr-sheet" role="dialog" aria-modal="true" aria-label={t('scan.waysTitle')}>
        <div className="cr-head">
          <div className="cr-step">{t('scan.title')}</div>
          <div className="cr-title">{t('scan.waysTitle')}</div>
          <button className="cr-x icon-btn" onClick={onClose} aria-label={t('count.close')}><IconClose size={20} /></button>
        </div>
        <div className="cr-body">
          <div className="ph-wrap">
            {how?.eye && (
              <button className="ph-way is-first" onClick={() => setScreen('count')}>
                <IconCamera size={28} />
                <b>{t('scan.viaPhone')}</b>
                <span>{t('scan.viaPhoneNote')}</span>
              </button>
            )}
            <button className={`ph-way ${how?.eye ? '' : 'is-first'}`} onClick={() => { openScanner(state); setScreen('page'); }}>
              <IconCamera size={26} />
              <b>{t('scan.viaPlan')}</b>
              <span>{t('scan.viaPlanNote')}</span>
            </button>
            <button className="ph-way" onClick={() => setScreen('key')}>
              <IconLock size={26} />
              <b>{t('scan.viaKey')}</b>
              <span>{t('scan.viaKeyNote')}</span>
            </button>
            <button className="mins-toggle cr-all" onClick={onSwitchStyle}><span>{t('count.otherPhoto')}</span></button>
          </div>
        </div>
      </div>
    );
  }

  const bill = loadBill();
  const score = phoneScore(eye);
  const eyes = eyeStats();
  return (
    <PhotoCount
      t={t}
      lang={lang}
      players={players}
      chips={chips}
      unit={unitValue}
      currency={currency}
      total={total > 0 ? total : null}
      how={how}
      viewfinder
      live={live ? (to) => <LiveView {...to} t={t} lang={lang} chips={chips} unit={unitValue} currency={currency} /> : undefined}
      onClose={onClose}
      onShot={(n, p, units) => {
        if (key) addToBill(0, 1);
        // the big screen follows the walk round the table
        dispatch({ type: 'COUNTING_SET', progress: { index: n, total: players.length, name: p.name, emoji: p.emoji, at: Date.now(), ...(units === undefined ? {} : { amount: units * unitValue }) } });
      }}
      onShare={(photo, name) => void shareImage(photo, name).catch(() => {})}
      onWalked={finish}
      finish={(f) => {
        const waiting = f.results.filter((r) => book.current?.units.get(r.id) !== r.units).length;
        const label = !waiting ? t('scan.finished') : f.all ? t('scan.apply') : f.results.length === 1 ? t('scan.applyOne') : t('scan.applySome', { n: f.results.length });
        return <button className={`btn ${f.all && (f.exact || f.over) ? 'btn-primary ph-snap' : 'btn-ghost'}`} onClick={() => finish(f)}>{label}</button>;
      }}
      foot={
        <div className="ph-foot">
          {key && (
            <>
              {t('scan.helper', { model: SCAN_MODELS[model].name })}
              {bill.usd > 0 && <> · {t('scan.bill', { usd: bill.usd.toLocaleString(lang, { minimumFractionDigits: 2, maximumFractionDigits: 2 }), n: bill.photos })}</>}
              <br />
            </>
          )}
          {score && <>{t('scan.score', { hit: score.hit, n: score.n, pct: Math.round((score.hit / score.n) * 100), lo: wilson(score.hit, score.n)[0], hi: wilson(score.hit, score.n)[1] })}<br /></>}
          {eyes && <>{t('live.stats', { w: eyes.w, h: eyes.h, ms: Math.round(eyes.ms), px: Math.round(eyes.chip), deg: Math.round(eyes.angle) })}<br /></>}
          <button className="link-btn" onClick={() => setScreen('ways')}>{t('scan.waysTitle')}</button>
        </div>
      }
    />
  );
}

/** The counting is happening on the page in the browser: what to do there, and the way back. */
function OutThere({ onOpen, onClose, onOther }: { onOpen: () => void; onClose: () => void; onOther: () => void }) {
  const t = useT();
  /** Android could hand the result straight to the app, but has not been told to */
  const [detour, setDetour] = useState(false);
  useEffect(() => {
    const look = () => void linksOpenHere().then((here) => setDetour(here === false));
    look();
    // back from the settings page: see what was done there
    const back = () => { if (document.visibilityState === 'visible') look(); };
    document.addEventListener('visibilitychange', back);
    return () => document.removeEventListener('visibilitychange', back);
  }, []);
  return (
    <div className="cr-sheet" role="dialog" aria-modal="true" aria-label={t('scan.title')}>
      <div className="cr-head">
        <div className="cr-step">{t('scan.title')}</div>
        <div className="cr-title">{t('scan.outTitle')}</div>
        <button className="cr-x icon-btn" onClick={onClose} aria-label={t('count.close')}><IconClose size={20} /></button>
      </div>
      <div className="cr-body ph-arrive">
        <div className="ph-wrap" style={{ width: '100%' }}>
          <p>{t('scan.outNote')}</p>
          {!hasComeBack() && <p className="ph-first">{t('scan.outFirst')}</p>}
          <button className="btn btn-primary btn-block" onClick={onOpen}><IconCamera size={20} /> {t('scan.outAgain')}</button>
          {detour && (
            <div className="ph-detour">
              <p>{t('scan.linksOff')}</p>
              <button className="btn btn-ghost btn-block" onClick={() => void openLinkSettings()}>{t('scan.linksOpen')}</button>
            </div>
          )}
          <button className="mins-toggle cr-all" onClick={onOther}><span>{t('scan.outOther')}</span></button>
        </div>
      </div>
    </div>
  );
}

/** The person's own key, typed in by them, kept on this phone only. */
function KeySetup({ onClose, onDone }: { onClose: () => void; onDone: (key: string, model: ScanModel) => void }) {
  const t = useT();
  const had = loadKey();
  const [text, setText] = useState('');
  const [model, setModel] = useState<ScanModel>(loadModel);
  const [bad, setBad] = useState(false);
  const scores = loadScores();
  const [before, after] = t('scan.keyWhere1').split('{link}');
  const notes: Record<ScanModel, string> = {
    'claude-opus-5-6': 'scan.modelOpus',
    'claude-sonnet-5-6': 'scan.modelSonnet',
    'claude-haiku-5-5': 'scan.modelHaiku',
  };

  const save = () => {
    if (text.trim() && !saveKey(text)) {
      setBad(true);
      return;
    }
    saveModel(model);
    onDone(loadKey(), model);
  };

  return (
    <div className="cr-sheet" role="dialog" aria-modal="true" aria-label={t('scan.keyTitle')}>
      <div className="cr-head">
        <div className="cr-step">{t('scan.title')}</div>
        <div className="cr-title">{t('scan.keyTitle')}</div>
        <button className="cr-x icon-btn" onClick={onClose} aria-label={t('count.close')}><IconClose size={20} /></button>
      </div>
      <div className="cr-body">
        <div className="ph-wrap">
          <ol className="ph-steps">
            <li>{before}<a href={KEYS_PAGE} target="_blank" rel="noreferrer">platform.claude.com</a>{after}</li>
            <li>{t('scan.keyWhere2')}</li>
            <li>{t('scan.keyWhere3')}</li>
            <li>{t('scan.keyCredit')}</li>
          </ol>
          <label className="ph-field">
            {t('scan.keyLabel')}
            <input
              className="input"
              type="password"
              name="claude-api-key"
              autoComplete="off"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              placeholder={had ? '••••••••••••••••' : 'sk-ant-…'}
              value={text}
              aria-invalid={bad}
              onChange={(e) => { setText(e.target.value); setBad(false); }}
            />
          </label>
          {bad && <p className="ph-foot is-bad" role="alert">{t('scan.keyBad')}</p>}
          <p className="ph-foot">{t('scan.keySafe')}{!isNative() && ` ${t('scan.keyTab')}`}</p>

          <fieldset className="ph-models">
            <legend>{t('scan.model')}</legend>
            {(Object.keys(SCAN_MODELS) as ScanModel[]).map((m) => {
              const s = scores.find((x) => x.by === m);
              return (
                <label key={m}>
                  <input type="radio" name="scan-model" checked={model === m} onChange={() => setModel(m)} />
                  <b>{SCAN_MODELS[m].name}</b>
                  <small>{s ? `${s.hit}/${s.n} (${Math.round((s.hit / s.n) * 100)} %)` : t(notes[m])}</small>
                </label>
              );
            })}
          </fieldset>
          {had && (
            <button className="link-btn danger-text" onClick={() => { saveKey(''); onDone('', model); }}>{t('scan.keyForget')}</button>
          )}
        </div>
      </div>
      <div className="cr-bar ph-bar">
        <button className="btn btn-primary ph-snap" disabled={!had && !text.trim()} onClick={save}>{t('scan.keySave')}</button>
      </div>
    </div>
  );
}
