import { packOrder, scanChips } from './chipScan.ts';
import { moneyToUnits } from './distribution.ts';
import { openOutside } from './outside.ts';
import type { AppState } from '../types.ts';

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

/** everybody whose stack can be photographed, in seating order */
export const seatedPlayers = (state: AppState) => state.ledger.filter((p) => !p.out && !(p.cashOut > 0));
/** what has to be on the table, in chip points */
export const onTheTable = ({ ledger, settings }: AppState) =>
  moneyToUnits(ledger.reduce((s, p) => s + (p.buyIn || 0) - (p.cashOut || 0), 0), settings.unitValue);

/** The page, and in its address who is playing with what. */
export const scannerLink = (state: AppState) =>
  `${SCANNER_PAGE}${packOrder({
    names: seatedPlayers(state).map((p) => p.name || 'Player'),
    before: seatedPlayers(state).map((p) => p.chips || 0),
    chips: scanChips(state.denominations),
    unit: state.settings.unitValue,
    total: onTheTable(state),
  })}`;

/* How this phone counts photos: over the page, or here with a key. Asked once. */
const WAY = 'chipstack.scan.way';
export const goesOverPage = () => {
  try {
    return localStorage.getItem(WAY) === 'page';
  } catch {
    return false;
  }
};
export function rememberPage(yes: boolean) {
  try {
    if (yes) localStorage.setItem(WAY, 'page');
    else localStorage.removeItem(WAY);
  } catch {
    /* it will be asked again */
  }
}

/* Has a result ever come back from there? Until then the waiting screen explains the
   first visit: signing in loses the end of the link, and with it who is playing. */
const BACK = 'chipstack.scan.back';
export const hasComeBack = () => {
  try {
    return localStorage.getItem(BACK) === '1';
  } catch {
    return false;
  }
};
export function noteComeBack() {
  try {
    localStorage.setItem(BACK, '1');
  } catch {
    /* the explanation stays */
  }
}

/** Off to the page. Straight from the tap, or a browser will not open a new tab. */
export function openScanner(state: AppState) {
  rememberPage(true);
  void openOutside(scannerLink(state));
}
