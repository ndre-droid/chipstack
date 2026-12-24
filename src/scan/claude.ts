import { ScanError, type AskFn, type ScanErrorCode } from '../lib/scanRun.ts';

/**
 * What a page inside Claude may do: ask Claude, on the plan of whoever opened it, and
 * keep a little data. Only the parts used here; the platform calls them capabilities,
 * and any of them may be missing (`null`).
 */
interface Sample {
  json(input: string, options: object): Promise<unknown>;
  limits(): Promise<{ images?: { maxCount: number } }>;
}
interface Db {
  doc(path: string): { set(data: object): Promise<unknown> };
}
interface Assets {
  upload(file: Blob): Promise<{ id: string }>;
}
declare global {
  interface Window {
    claude?: { use(name: string): Promise<unknown> };
  }
}
const capability = <T>(name: string): Promise<T | null> =>
  window.claude?.use ? (window.claude.use(name) as Promise<T | null>).catch(() => null) : Promise.resolve(null);

const sample = capability<Sample>('sample');
const db = capability<Db>('db');
const assets = capability<Assets>('assets');

export const MODEL = 'claude-opus-5-6';

/** Can this view ask Claude about a picture at all? */
export async function ready(): Promise<boolean> {
  const s = await sample;
  return !!s && !!(await s.limits().catch(() => null))?.images;
}

const CODES: Record<string, ScanErrorCode> = {
  cancelled: 'stopped',
  image_rejected: 'picture',
  rate_limited: 'busy',
  upstream_error: 'busy',
  queue_overflow: 'busy',
  invalid_json: 'answer',
  empty_completion: 'answer',
};

/** The same questions the app asks through the API, put to the person's own plan. */
export const askPlan: AskFn = async (prompt, picture, { effort, signal }) => {
  const s = await sample;
  if (!s) throw new ScanError('refused');
  try {
    // the model is named because the person asked for this one; the tier is the fallback
    return await s.json(prompt, { model: MODEL, modelTier: 'complex', effort, images: [picture], signal, cache: false });
  } catch (e) {
    const { code = '', reason } = (e ?? {}) as { code?: string; reason?: string };
    throw new ScanError(reason === 'usage_limit' ? 'limit' : (CODES[code] ?? 'refused'));
  }
};

/** Keep the numbers, so that the hit rate with real chips can be looked up. */
export async function note(id: string, data: object) {
  const d = await db;
  await d?.doc(`scans/${id}`).set(data).catch(() => {});
}

/** Keep a photo with its answer, only if the person has asked for it: the phone's own
    count can then be fitted to real chips instead of rendered ones. */
export async function keep(photo: Blob): Promise<string | null> {
  const a = await assets;
  return (await a?.upload(photo).catch(() => null))?.id ?? null;
}
