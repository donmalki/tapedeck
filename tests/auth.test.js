import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { createVerifier, challengeFor } from '../src/auth/pkce.js';
import { createSession } from '../src/auth/session.js';

const REDIRECT = 'http://127.0.0.1:5173/callback';

function fakeStorage() {
  const data = new Map();
  return {
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => data.set(k, String(v)),
    removeItem: (k) => data.delete(k),
  };
}

const reply = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });

let storage, fetch, navigate, session;

const seed = (tokens) => storage.setItem('tapedeck.tokens', JSON.stringify({
  accessToken: 'old-access', refreshToken: 'old-refresh', expiresAt: Date.now() + 30_000, ...tokens,
}));
const stored = () => JSON.parse(storage.getItem('tapedeck.tokens'));
const body = () => Object.fromEntries(new URLSearchParams(fetch.mock.calls[0][1].body));

beforeEach(() => {
  storage = fakeStorage();
  fetch = vi.fn().mockResolvedValue(reply({ access_token: 'new-access', refresh_token: 'new-refresh', expires_in: 3600 }));
  navigate = vi.fn();
  session = createSession({ clientId: 'cid', redirectUri: REDIRECT, storage, fetch, navigate });
});

test('challenge is the base64url SHA-256 of the verifier', async () => {
  const v = createVerifier();
  expect(v).toMatch(/^[A-Za-z0-9_-]{64}$/);
  expect(await challengeFor(v)).toBe(createHash('sha256').update(v).digest('base64url'));
});

describe('login and callback', () => {
  async function startLogin() {
    await session.login();
    return new URL(navigate.mock.calls[0][0]);
  }

  test('login sends the user to Spotify with a PKCE challenge and all scopes', async () => {
    const url = await startLogin();
    expect(url.origin + url.pathname).toBe('https://accounts.spotify.com/authorize');
    const q = Object.fromEntries(url.searchParams);
    expect(q).toMatchObject({ client_id: 'cid', response_type: 'code', redirect_uri: REDIRECT, code_challenge_method: 'S256' });
    expect(q.scope).toBe('streaming user-read-email user-read-private user-read-playback-state user-modify-playback-state playlist-read-private playlist-read-collaborative');
    expect(q.state.length).toBeGreaterThan(20);
    expect(q).not.toHaveProperty('client_secret');
  });

  test('a valid callback exchanges the code and stores the tokens', async () => {
    const url = await startLogin();
    const ok = await session.handleCallback(`${REDIRECT}?code=abc&state=${url.searchParams.get('state')}`);
    expect(ok).toBe(true);
    expect(fetch.mock.calls[0][0]).toBe('https://accounts.spotify.com/api/token');
    expect(body()).toMatchObject({ grant_type: 'authorization_code', code: 'abc', redirect_uri: REDIRECT, client_id: 'cid' });
    expect(await challengeFor(body().code_verifier)).toBe(url.searchParams.get('code_challenge'));
    expect(await session.getToken()).toBe('new-access');
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  test('callback with a wrong state is rejected and no token request is made', async () => {
    await startLogin();
    expect(await session.handleCallback(`${REDIRECT}?code=x&state=bad`)).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
  });

  test('callback without a login in progress is rejected', async () => {
    expect(await session.handleCallback(`${REDIRECT}?code=x`)).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
  });

  test('a denied authorization is rejected', async () => {
    const url = await startLogin();
    expect(await session.handleCallback(`${REDIRECT}?error=access_denied&state=${url.searchParams.get('state')}`)).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
  });

  test('a failed code exchange stores nothing', async () => {
    const url = await startLogin();
    fetch.mockRejectedValue(new TypeError('offline'));
    expect(await session.handleCallback(`${REDIRECT}?code=abc&state=${url.searchParams.get('state')}`)).toBe(false);
    expect(stored()).toBeNull();
  });
});

describe('getToken', () => {
  test('returns the stored token while more than 60 s remain', async () => {
    seed({ expiresAt: Date.now() + 120_000 });
    expect(await session.getToken()).toBe('old-access');
    expect(fetch).not.toHaveBeenCalled();
  });

  test('refreshes when under 60 s remain', async () => {
    seed();
    expect(await session.getToken()).toBe('new-access');
    expect(body()).toEqual({ grant_type: 'refresh_token', refresh_token: 'old-refresh', client_id: 'cid' });
    expect(stored().refreshToken).toBe('new-refresh');
  });

  // What the API client passes after a 401.
  test('a token Spotify turned down is renewed however long it had left', async () => {
    seed({ expiresAt: Date.now() + 3_600_000 });
    expect(await session.getToken('old-access')).toBe('new-access');
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  test('a turned down token that has been replaced already is not renewed again', async () => {
    seed({ expiresAt: Date.now() + 3_600_000 });
    expect(await session.getToken('older-access')).toBe('old-access');
    expect(fetch).not.toHaveBeenCalled();
  });

  test('concurrent getToken calls refresh once', async () => {
    seed();
    await Promise.all([session.getToken(), session.getToken()]);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  test('keeps the old refresh token when the response omits it', async () => {
    seed();
    fetch.mockResolvedValue(reply({ access_token: 'new-access', expires_in: 3600 }));
    await session.getToken();
    expect(stored().refreshToken).toBe('old-refresh');
  });

  test('a failed refresh clears tokens', async () => {
    seed();
    fetch.mockResolvedValue(reply({ error: 'invalid_grant' }, 400));
    expect(await session.getToken()).toBeNull();
    expect(storage.getItem('tapedeck.tokens')).toBeNull();
  });

  test('a network error keeps the tokens, and a later call retries', async () => {
    seed();
    fetch.mockRejectedValueOnce(new TypeError('offline'));
    expect(await session.getToken()).toBeNull();
    expect(stored().refreshToken).toBe('old-refresh');
    expect(await session.getToken()).toBe('new-access');
  });

  test.each([
    [429, {}],
    [503, {}],
    [400, { error: 'invalid_client' }],
  ])('a %i response that is not invalid_grant keeps the tokens', async (status, payload) => {
    seed();
    fetch.mockResolvedValue(reply(payload, status));
    expect(await session.getToken()).toBeNull();
    expect(stored().refreshToken).toBe('old-refresh');
  });

  test('logout during a refresh stays logged out', async () => {
    seed();
    const pending = session.getToken();
    session.logout();
    expect(await pending).toBeNull();
    expect(stored()).toBeNull();
  });

  test('a rejected old refresh token does not erase newer tokens from another tab', async () => {
    seed();
    fetch.mockImplementation(async () => {
      seed({ accessToken: 'tab-access', refreshToken: 'tab-refresh', expiresAt: Date.now() + 3_600_000 });
      return reply({ error: 'invalid_grant' }, 400);
    });
    expect(await session.getToken()).toBe('tab-access');
    expect(stored().refreshToken).toBe('tab-refresh');
  });

  test('is null when logged out or when storage is corrupt', async () => {
    expect(await session.getToken()).toBeNull();
    storage.setItem('tapedeck.tokens', '{oops');
    expect(await session.getToken()).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });
});
