import { useEffect, useMemo, useState } from 'react';
import { IconCamera, IconClose, IconLock } from './Icons';
import PhotoCount, { type PhotoFinish } from './PhotoCount';
import { useBackHandler } from '../lib/backHandler';
import { packOrder, SCAN_MODELS, scanChips, type ScanModel } from '../lib/chipScan';
import { addToBill, askApi, loadBill, loadKey, loadModel, saveKey, saveModel } from '../lib/claudeApi';
import { moneyToUnits } from '../lib/distribution';
import { useT } from '../lib/i18n';
import { isNative } from '../lib/platform';
import { dropShots, keepScore, loadScores, useShots, wilson, type HowToCount } from '../lib/scanSession';
import { useStore } from '../store';
import type { LedgerSnapshot } from '../types';

/**
 * The page inside Claude that counts on the person's own plan (src/scan).
 *
 * An app may not sign in to somebody's Claude plan and spend it — Anthropic allows that
 * to its own apps only, everybody else needs an API key. A page that runs INSIDE Claude
 * may: every question it asks counts towards the plan of whoever opened it. So the
 * counting can go there and come back as a link. The page is private: it opens for the
 * account it belongs to.
 */
const SCANNER_PAGE = 'https://claude.ai/artifact/G52g4hCAMoHsEKhJhG9EVS';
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
    () => ledger
      .filter((p) => !p.out && !(p.cashOut > 0))
      .map((p) => ({ id: p.id, name: p.name || 'Player', emoji: p.emoji, before: p.chips || 0 })),
    [ledger],
  );
  const total = moneyToUnits(ledger.reduce((s, p) => s + (p.buyIn || 0) - (p.cashOut || 0), 0), unitValue);
  const chips = useMemo(() => scanChips(denominations), [denominations]);

  const [key, setKey] = useState(loadKey);
  const [model, setModel] = useState<ScanModel>(loadModel);
  const [setup, setSetup] = useState(false);
  const how = useMemo<HowToCount | null>(
    () => (key ? { ask: askApi(key, model, (usd) => addToBill(usd)), chips, parallel: 2 } : null),
    [key, model, chips],
  );
  useBackHandler(true, onClose);
  useBackHandler(setup, () => setSetup(false));
  useEffect(() => () => { dispatch({ type: 'COUNTING_SET', progress: null }); }, [dispatch]);

  const pageLink = `${SCANNER_PAGE}${packOrder({ names: players.map((p) => p.name), chips, unit: unitValue, total })}`;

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
            <a className="ph-way is-first" href={pageLink} target="_blank" rel="noreferrer">
              <IconCamera size={28} />
              <b>{t('scan.viaPlan')}</b>
              <span>{t('scan.viaPlanNote')}</span>
            </a>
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
  const score = loadScores().find((s) => s.by === model);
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
      onClose={onClose}
      onShot={(n, p) => {
        addToBill(0, 1);
        // the big screen follows the walk round the table
        dispatch({ type: 'COUNTING_SET', progress: { index: n, total: players.length, name: p.name, emoji: p.emoji, at: Date.now() } });
      }}
      finish={(f) => (
        <button className={`btn ${f.all ? 'btn-primary ph-snap' : 'btn-ghost'}`} onClick={() => commit(f)}>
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
            <a className="link-btn" href={pageLink} target="_blank" rel="noreferrer"><IconCamera size={18} />&nbsp;{t('scan.again')}: {t('scan.viaPlan')}</a>
          )}
          {!started && (
            <button className="mins-toggle cr-all" onClick={onSwitchStyle}><span>{t('count.otherPhoto')}</span></button>
          )}
        </div>
      }
    />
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
