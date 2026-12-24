import { useEffect, useMemo, useState } from 'react';
import { IconCamera, IconClose, IconLock } from './Icons';
import PhotoCount, { type PhotoFinish } from './PhotoCount';
import { useBackHandler } from '../lib/backHandler';
import { SCAN_MODELS, scanChips, type ScanModel } from '../lib/chipScan';
import { addToBill, askApi, loadBill, loadKey, loadModel, saveKey, saveModel } from '../lib/claudeApi';
import { useT } from '../lib/i18n';
import { linksOpenHere, openLinkSettings } from '../lib/outside';
import { isNative } from '../lib/platform';
import { goesOverPage, hasComeBack, onTheTable, openScanner, rememberPage, seatedPlayers } from '../lib/scanPage';
import { dropShots, keepScore, loadScores, phoneScore, useShots, wilson, type HowToCount } from '../lib/scanSession';
import { useStore } from '../store';
import type { LedgerSnapshot } from '../types';

const KEYS_PAGE = 'https://platform.claude.com/settings/keys';

/** Counting the table by photo, inside the app: the store on one side, Claude on the other. */
export default function PhotoRound({
  onClose,
  onUndoable,
  onSwitchStyle,
}: {
  onClose: () => void;
  onUndoable?: (previous: LedgerSnapshot) => void;
  /** back to the question of how to count */
  onSwitchStyle: () => void;
}) {
  const { state, dispatch } = useStore();
  const t = useT();
  const shots = useShots();
  const { ledger, settings, denominations } = state;
  const { unitValue, currency } = settings;
  const lang = settings.language ?? 'en';

  const players = useMemo(
    () => seatedPlayers(state).map((p) => ({ id: p.id, name: p.name || 'Player', emoji: p.emoji, before: p.chips || 0 })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ledger],
  );
  const total = onTheTable(state);
  const chips = useMemo(() => scanChips(denominations), [denominations]);

  const [key, setKey] = useState(loadKey);
  const [model, setModel] = useState<ScanModel>(loadModel);
  const [setup, setSetup] = useState(false);
  const [page, setPage] = useState(goesOverPage);
  const how = useMemo<HowToCount | null>(
    () => (key ? { ask: askApi(key, model, (usd) => addToBill(usd)), parallel: 3 } : null),
    [key, model],
  );
  useBackHandler(true, onClose);
  useBackHandler(setup, () => setSetup(false));
  useEffect(() => () => { dispatch({ type: 'COUNTING_SET', progress: null }); }, [dispatch]);

  const commit = ({ results, exact }: PhotoFinish) => {
    onUndoable?.(ledger);
    dispatch({
      type: 'LEDGER_SET_CHIPS_MANY',
      entries: results.map((r) => ({ id: r.id, chips: r.units > 0 ? r.units : undefined })),
    });
    // keep score only of what was proved — see lib/scanSession
    for (const { id } of results) if (exact || shots[id]?.checked) keepScore(model, shots[id]);
    dropShots(results.map((r) => r.id)); // a photo still being counted stays in the queue
    onClose();
  };
  const started = players.some((p) => shots[p.id]);

  if (setup) {
    return (
      <KeySetup
        onClose={() => setSetup(false)}
        onDone={(k, m) => { setKey(k); setModel(m); setSetup(false); }}
      />
    );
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

  if (!how && !started && page) {
    return <OutThere onOpen={() => openScanner(state)} onClose={onClose} onOther={() => { rememberPage(false); setPage(false); }} />;
  }

  if (!how && !started) {
    return (
      <div className="cr-sheet" role="dialog" aria-modal="true" aria-label={t('scan.waysTitle')}>
        <div className="cr-head">
          <div className="cr-step">{t('scan.title')}</div>
          <div className="cr-title">{t('scan.waysTitle')}</div>
          <button className="cr-x icon-btn" onClick={onClose} aria-label={t('count.close')}><IconClose size={20} /></button>
        </div>
        <div className="cr-body">
          <div className="ph-wrap">
            <button className="ph-way is-first" onClick={() => { openScanner(state); setPage(true); }}>
              <IconCamera size={28} />
              <b>{t('scan.viaPlan')}</b>
              <span>{t('scan.viaPlanNote')}</span>
            </button>
            <button className="ph-way" onClick={() => setSetup(true)}>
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
  const score = phoneScore();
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
      viewfinder={!isNative()}
      onClose={onClose}
      onShot={(n, p) => {
        addToBill(0, 1);
        // the big screen follows the walk round the table
        dispatch({ type: 'COUNTING_SET', progress: { index: n, total: players.length, name: p.name, emoji: p.emoji, at: Date.now() } });
      }}
      finish={(f) => (
        <button className={`btn ${f.all && (f.exact || f.over) ? 'btn-primary ph-snap' : 'btn-ghost'}`} onClick={() => commit(f)}>
          {f.all ? t('scan.apply') : f.results.length === 1 ? t('scan.applyOne') : t('scan.applySome', { n: f.results.length })}
        </button>
      )}
      foot={
        <div className="ph-foot">
          {how ? (
            <>
              {SCAN_MODELS[model].name}
              {bill.photos > 0 && <> · {t('scan.bill', { usd: bill.usd.toLocaleString(lang, { minimumFractionDigits: 2, maximumFractionDigits: 2 }), n: bill.photos })}</>}
              {score && <><br />{t('scan.score', { hit: score.hit, n: score.n, pct: Math.round((score.hit / score.n) * 100), lo: wilson(score.hit, score.n)[0], hi: wilson(score.hit, score.n)[1] })}</>}
              <br />
              <button className="link-btn" onClick={() => setSetup(true)}>{t('scan.setup')}</button>
            </>
          ) : (
            <button className="link-btn" onClick={() => openScanner(state)}><IconCamera size={18} />&nbsp;{t('scan.morePhotos')}</button>
          )}
          {!started && (
            <button className="mins-toggle cr-all" onClick={onSwitchStyle}><span>{t('count.otherPhoto')}</span></button>
          )}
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
