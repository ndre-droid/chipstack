/**
 * Spotify → the TV's music bubble.
 *
 * The TV itself asks Spotify what is playing on the account — wherever it plays
 * (Xbox, Sonos, phone) — so the phone does not have to stay awake for it. Logging in
 * happens once, on the TV page: Authorization Code with PKCE, the flow Spotify
 * offers for apps that cannot keep a secret. Only the public Client ID lives in the
 * code; the tokens stay in this browser's storage and nowhere else.
 *
 * Redirect URIs registered in the Spotify app (they must match character for
 * character): https://ndre-droid.github.io/chipstack/ and http://127.0.0.1:5173/.
 * Anywhere else (the Android app's WebView, a LAN address) login is not offered.
 */
import { spotifyToNowPlaying, type SpotifyCurrentlyPlaying } from './spotifyCore';
import type { NowPlaying } from '../types';

export const SPOTIFY_CLIENT_ID = 'e647a50b4db04fb4ba9ed7b2268cf046';
const SCOPES = 'user-read-currently-playing user-read-playback-state';
const TOKENS_KEY = 'chipstack.spotify';
const PENDING_KEY = 'chipstack.spotify.pending';
const REGISTERED = ['https://ndre-droid.github.io/chipstack/', 'http://127.0.0.1:5173/'];

interface Tokens {
  access: string;
  refresh: string;
  /** epoch ms */
  expiresAt: number;
}

/** The page's own address without query/hash — what Spotify sends the user back to. */
function redirectUri(): string {
  return `${location.origin}${location.pathname.replace(/[^/]*$/, '')}`;
}

/** Only where Spotify knows this address (see the list above). */
export function spotifyLoginPossible(): boolean {
  try {
    return REGISTERED.includes(redirectUri()) && !!globalThis.crypto?.subtle;
  } catch {
    return false;
  }
}

function readTokens(): Tokens | null {
  try {
    const t = JSON.parse(localStorage.getItem(TOKENS_KEY) || 'null') as Tokens | null;
    return t && t.access && t.refresh ? t : null;
  } catch {
    return null;
  }
}
function writeTokens(t: Tokens | null) {
  try {
    if (t) localStorage.setItem(TOKENS_KEY, JSON.stringify(t));
    else localStorage.removeItem(TOKENS_KEY);
  } catch {
    /* private mode: login simply will not stick */
  }
  window.dispatchEvent(new Event('chipstack-spotify'));
}

export function spotifyConnected(): boolean {
  return !!readTokens();
}

export function spotifyDisconnect() {
  writeTokens(null);
}

const b64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

function randomString(n: number): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const bytes = crypto.getRandomValues(new Uint8Array(n));
  return Array.from(bytes, (b) => chars[b % chars.length]).join('');
}

/** Off to Spotify's login; comes back to this page (see completeSpotifyLogin). */
export async function startSpotifyLogin() {
  const verifier = randomString(64);
  const state = randomString(16);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  try {
    // back to the TV screen (the app tidies ?screen=tv out of the address once it is
    // up, so location.href would lead to the start page instead)
    localStorage.setItem(PENDING_KEY, JSON.stringify({ verifier, state, back: `${redirectUri()}?screen=tv` }));
  } catch {
    return;
  }
  const q = new URLSearchParams({
    response_type: 'code',
    client_id: SPOTIFY_CLIENT_ID,
    scope: SCOPES,
    code_challenge_method: 'S256',
    code_challenge: b64url(new Uint8Array(digest)),
    redirect_uri: redirectUri(),
    state,
  });
  location.assign(`https://accounts.spotify.com/authorize?${q}`);
}

async function tokenRequest(body: Record<string, string>): Promise<Tokens | null> {
  const res = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: SPOTIFY_CLIENT_ID, ...body }),
  });
  if (!res.ok) return null;
  const j = (await res.json()) as { access_token: string; refresh_token?: string; expires_in: number };
  return {
    access: j.access_token,
    refresh: j.refresh_token || body.refresh_token || '',
    expiresAt: Date.now() + (j.expires_in - 60) * 1000,
  };
}

/**
 * Called once at start-up. If this page load is Spotify sending the user back
 * (?code=…&state=…), trade the code for tokens and return to where login started
 * (the TV screen). Returns true while it is navigating away.
 */
export async function completeSpotifyLogin(): Promise<boolean> {
  let params: URLSearchParams;
  try {
    params = new URLSearchParams(location.search);
  } catch {
    return false;
  }
  const code = params.get('code');
  const state = params.get('state');
  const failed = params.get('error');
  if ((!code && !failed) || !state) return false;
  let pending: { verifier: string; state: string; back: string } | null = null;
  try {
    pending = JSON.parse(localStorage.getItem(PENDING_KEY) || 'null');
    localStorage.removeItem(PENDING_KEY);
  } catch {
    /* fall through */
  }
  if (!pending || pending.state !== state) return false;
  if (code) {
    try {
      const t = await tokenRequest({
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirectUri(),
        code_verifier: pending.verifier,
      });
      if (t) writeTokens(t);
    } catch {
      /* no network: the button simply still says "connect" */
    }
  }
  location.replace(pending.back);
  return true;
}

async function accessToken(): Promise<string | null> {
  const t = readTokens();
  if (!t) return null;
  if (Date.now() < t.expiresAt) return t.access;
  const fresh = await tokenRequest({ grant_type: 'refresh_token', refresh_token: t.refresh });
  if (!fresh) {
    // a refresh token Spotify no longer accepts = logged out (revoked, app removed…)
    writeTokens(null);
    return null;
  }
  writeTokens(fresh);
  return fresh.access;
}

export type SpotifyPoll =
  | { kind: 'ok'; np: NowPlaying | null }
  | { kind: 'wait'; ms: number }
  | { kind: 'off' };

/** One look at what the account is playing. */
export async function pollSpotify(): Promise<SpotifyPoll> {
  const token = await accessToken();
  if (!token) return { kind: 'off' };
  const res = await fetch('https://api.spotify.com/v1/me/player/currently-playing?additional_types=episode', {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 204) return { kind: 'ok', np: null };
  if (res.status === 429) return { kind: 'wait', ms: (Number(res.headers.get('Retry-After')) || 30) * 1000 };
  if (res.status === 401) {
    const t = readTokens();
    if (t) writeTokens({ ...t, expiresAt: 0 }); // refresh on the next look
    return { kind: 'ok', np: null };
  }
  if (!res.ok) return { kind: 'ok', np: null };
  return { kind: 'ok', np: spotifyToNowPlaying((await res.json()) as SpotifyCurrentlyPlaying, Date.now()) };
}
