import { createVerifier, challengeFor } from './pkce.js';

export const TOKENS_KEY = 'tapedeck.tokens';
const PENDING_KEY = 'tapedeck.pkce';

const AUTHORIZE_URL = 'https://accounts.spotify.com/authorize';
const TOKEN_URL = 'https://accounts.spotify.com/api/token';
const SCOPES = [
  'streaming',
  'user-read-email',
  'user-read-private',
  'user-read-playback-state',
  'user-modify-playback-state',
  'playlist-read-private',
  'playlist-read-collaborative',
].join(' ');
const REFRESH_MARGIN_MS = 60_000;

export function createSession({ clientId, redirectUri, storage, fetch, navigate }) {
  let refreshing = null;

  function read(key) {
    try {
      return JSON.parse(storage.getItem(key));
    } catch {
      return null;
    }
  }

  function save(body, previousRefreshToken) {
    storage.setItem(TOKENS_KEY, JSON.stringify({
      accessToken: body.access_token,
      refreshToken: body.refresh_token ?? previousRefreshToken,
      expiresAt: Date.now() + body.expires_in * 1000,
    }));
  }

  // Resolves to { ok, body }. ok is false for HTTP errors, network errors and
  // unreadable responses; body is then whatever Spotify said, if anything.
  async function requestToken(params) {
    try {
      const response = await fetch(TOKEN_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ ...params, client_id: clientId }).toString(),
      });
      const body = await response.json();
      return { ok: response.ok, body };
    } catch {
      return { ok: false, body: null };
    }
  }

  async function refresh(used) {
    const { ok, body } = await requestToken({ grant_type: 'refresh_token', refresh_token: used });
    const current = read(TOKENS_KEY);
    // Logged out, or another tab rotated the token while we waited: leave it alone.
    if (current?.refreshToken !== used) return current?.accessToken ?? null;
    if (ok) {
      save(body, used);
      return body.access_token;
    }
    // Only invalid_grant means the refresh token is dead. Anything else
    // (offline, 429, 5xx, bad client ID) is worth retrying later.
    if (body?.error === 'invalid_grant') storage.removeItem(TOKENS_KEY);
    return null;
  }

  return {
    async login() {
      const verifier = createVerifier();
      const state = createVerifier();
      storage.setItem(PENDING_KEY, JSON.stringify({ verifier, state }));
      navigate(`${AUTHORIZE_URL}?${new URLSearchParams({
        client_id: clientId,
        response_type: 'code',
        redirect_uri: redirectUri,
        scope: SCOPES,
        state,
        code_challenge_method: 'S256',
        code_challenge: await challengeFor(verifier),
      })}`);
    },

    async handleCallback(url) {
      const query = new URL(url).searchParams;
      const pending = read(PENDING_KEY);
      if (!pending || query.get('state') !== pending.state) return false;
      storage.removeItem(PENDING_KEY);
      const code = query.get('code');
      if (!code) return false;
      const { ok, body } = await requestToken({
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirectUri,
        code_verifier: pending.verifier,
      });
      if (ok) save(body);
      return ok;
    },

    // rejected is an access token Spotify turned down: if it is still the stored
    // one, it is renewed however long it had left.
    async getToken(rejected) {
      const tokens = read(TOKENS_KEY);
      if (!tokens) return null;
      const fresh = tokens.expiresAt - Date.now() > REFRESH_MARGIN_MS;
      if (fresh && tokens.accessToken !== rejected) return tokens.accessToken;
      refreshing ??= refresh(tokens.refreshToken).finally(() => {
        refreshing = null;
      });
      return refreshing;
    },

    logout() {
      storage.removeItem(TOKENS_KEY);
      storage.removeItem(PENDING_KEY);
    },
  };
}
