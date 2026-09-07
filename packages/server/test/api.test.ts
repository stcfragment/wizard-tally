import { describe, expect, test } from 'bun:test';
import type { PlayerView } from '@wizard/shared';
import { createApp } from '../src/app.ts';
import { GameManager } from '../src/gameManager.ts';
import { MemoryStore } from '../src/store/memoryStore.ts';

async function makeApp() {
  const store = new MemoryStore();
  const manager = new GameManager(store);
  await manager.init();
  return { app: createApp(manager), store };
}

const TOKENS = {
  host: 'token-host',
  ann: 'token-gandalf',
  ben: 'token-ben',
} as const;

async function post(app: Awaited<ReturnType<typeof makeApp>>['app'], path: string, token: string, body: unknown) {
  return app.request(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-player-token': token },
    body: JSON.stringify(body),
  });
}

/** Create a game (host Merlin) and join Gandalf + Dresden. Returns the room code. */
async function threePlayerGame(app: Awaited<ReturnType<typeof makeApp>>['app'], bidMode = 'open') {
  const created = await post(app, '/api/games', TOKENS.host, { name: 'Merlin', bidMode });
  expect(created.status).toBe(201);
  const { code } = (await created.json()) as { code: string };
  expect(code).toMatch(/^[A-Z2-9]{4}$/);
  for (const [token, name] of [[TOKENS.ann, 'Gandalf'], [TOKENS.ben, 'Dresden']] as const) {
    const joined = await post(app, `/api/games/${code}/join`, token, { name });
    expect(joined.status).toBe(200);
  }
  return code;
}

async function act(app: Awaited<ReturnType<typeof makeApp>>['app'], code: string, token: string, action: unknown) {
  return post(app, `/api/games/${code}/actions`, token, { action });
}

describe('game lifecycle over HTTP', () => {
  test('create → join ×2 → start → full round → tally', async () => {
    const { app } = await makeApp();
    const code = await threePlayerGame(app);

    const started = await act(app, code, TOKENS.host, { type: 'start' });
    expect(started.status).toBe(200);
    let view = ((await started.json()) as { view: PlayerView }).view;
    expect(view.phase).toBe('trump_pick');
    expect(view.totalRounds).toBe(20);

    // Dealer (p1 = host) picks trump before bidding.
    const trumped = await act(app, code, TOKENS.host, { type: 'set_trump', suit: 'hearts' });
    view = ((await trumped.json()) as { view: PlayerView }).view;
    expect(view.phase).toBe('bidding');

    for (const [token, playerId, bid] of [
      [TOKENS.host, 'p1', 0],
      [TOKENS.ann, 'p2', 0],
      [TOKENS.ben, 'p3', 1],
    ] as const) {
      const res = await act(app, code, token, { type: 'submit_bid', playerId, bid });
      expect(res.status).toBe(200);
    }

    for (const [token, playerId, tricks] of [
      [TOKENS.host, 'p1', 0],
      [TOKENS.ann, 'p2', 0],
      [TOKENS.ben, 'p3', 1],
    ] as const) {
      const res = await act(app, code, token, { type: 'submit_tricks', playerId, tricks });
      view = ((await res.json()) as { view: PlayerView }).view;
    }
    expect(view.phase).toBe('round_tally');
    expect(view.totals).toEqual({ p1: 20, p2: 20, p3: 30 });

    const confirmed = await act(app, code, TOKENS.host, { type: 'confirm_round' });
    view = ((await confirmed.json()) as { view: PlayerView }).view;
    expect(view.phase).toBe('trump_pick');
    expect(view.currentRound).toBe(2);
  });

  test('room codes are case/whitespace tolerant', async () => {
    const { app } = await makeApp();
    const code = await threePlayerGame(app);
    const res = await app.request(`/api/games/${code.toLowerCase()}`, { headers: { 'x-player-token': TOKENS.ann } });
    expect(res.status).toBe(200);
  });
});

describe('auth & validation', () => {
  test('missing token → 400; unknown game → 404; unknown token → 403', async () => {
    const { app } = await makeApp();
    const code = await threePlayerGame(app);

    expect((await app.request(`/api/games/${code}`)).status).toBe(400);
    expect((await app.request('/api/games/ZZZZ', { headers: { 'x-player-token': TOKENS.host } })).status).toBe(404);
    expect((await app.request(`/api/games/${code}`, { headers: { 'x-player-token': 'stranger' } })).status).toBe(403);
  });

  test('non-host actions are rejected with 403', async () => {
    const { app } = await makeApp();
    const code = await threePlayerGame(app);
    const res = await act(app, code, TOKENS.ann, { type: 'start' });
    expect(res.status).toBe(403);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe('NOT_HOST');
  });

  test('malformed and unknown actions are rejected with 400', async () => {
    const { app } = await makeApp();
    const code = await threePlayerGame(app);
    expect((await act(app, code, TOKENS.host, { type: 'hack_the_planet' })).status).toBe(400);
    expect((await act(app, code, TOKENS.host, 'nope')).status).toBe(400);
    expect(
      (
        await app.request(`/api/games/${code}/actions`, {
          method: 'POST',
          headers: { 'x-player-token': TOKENS.host },
          body: 'not json',
        })
      ).status
    ).toBe(400);
  });

  test('malformed correct_round payloads get a 400, never a 500', async () => {
    const { app } = await makeApp();
    const code = await threePlayerGame(app);
    await act(app, code, TOKENS.host, { type: 'start' });
    for (const action of [
      { type: 'correct_round', round: 1.5, bids: {}, tricks: {} },
      { type: 'correct_round', round: 1 }, // bids/tricks missing entirely
      { type: 'correct_round', round: 1, bids: [], tricks: null },
    ]) {
      const res = await act(app, code, TOKENS.host, action);
      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe('INVALID_ROUND');
    }
  });

  test('guests carry no server avatar — letter avatars are drawn client-side by seat', async () => {
    const { app } = await makeApp();
    const a = (await (await post(app, '/api/games', 'tok-one', { name: 'Merlin' })).json()) as {
      view: { players: Array<{ avatarUrl?: string; seat: number }> };
    };
    expect(a.view.players[0]!.avatarUrl).toBeUndefined();
    expect(a.view.players[0]!.seat).toBe(0);
  });

  test('guest cookie: set from the header, authenticates alone, header wins on conflict', async () => {
    const { app } = await makeApp();
    const created = await post(app, '/api/games', TOKENS.host, { name: 'Merlin' });
    const setCookie = created.headers.get('set-cookie') ?? '';
    expect(setCookie).toContain('wizard_guest=token-host');
    expect(setCookie).toContain('HttpOnly');
    const { code } = (await created.json()) as { code: string };

    // Cookie alone (no header) resolves the seat — this is the SSE path.
    const viaCookie = await app.request(`/api/games/${code}`, {
      headers: { cookie: 'wizard_guest=token-host' },
    });
    expect(viaCookie.status).toBe(200);
    const events = await app.request(`/api/games/${code}/events`, {
      headers: { cookie: 'wizard_guest=token-host', accept: 'text/event-stream' },
    });
    expect(events.status).toBe(200);
    await events.body?.cancel();

    // Header and cookie disagree (e.g. localStorage cleared): the header is
    // the device's live token — it wins, and the cookie gets refreshed.
    const conflicted = await app.request(`/api/games/${code}`, {
      headers: { 'x-player-token': 'token-new', cookie: 'wizard_guest=token-host' },
    });
    expect(conflicted.status).toBe(403); // token-new has no seat: header won
    expect(conflicted.headers.get('set-cookie') ?? '').toContain('wizard_guest=token-new');

    // ?token= is dead — bearer tokens never authenticate from a URL.
    const viaQuery = await app.request(`/api/games/${code}/events?token=token-host`, {
      headers: { accept: 'text/event-stream' },
    });
    expect(viaQuery.status).toBe(400);
  });

  test('history permalink: finished/abandoned games readable by id, no identity needed', async () => {
    const { app } = await makeApp();
    const code = await threePlayerGame(app);
    const viewRes = await app.request(`/api/games/${code}`, {
      headers: { 'x-player-token': TOKENS.host },
    });
    const { view } = (await viewRes.json()) as { view: { id: string } };
    expect(view.id).toMatch(/^[0-9a-f-]{36}$/);

    // Not over yet → permalink 404s (it's for finished games only).
    expect((await app.request(`/api/history/${view.id}`)).status).toBe(404);

    await act(app, code, TOKENS.ann, { type: 'abandon' });
    const history = await app.request(`/api/history/${view.id}`); // no token at all
    expect(history.status).toBe(200);
    const body = (await history.json()) as { view: { code: string; phase: string } };
    expect(body.view.code).toBe(code);
    expect(body.view.phase).toBe('abandoned');

    expect((await app.request(`/api/history/${crypto.randomUUID()}`)).status).toBe(404);
  });

  test('history list is identity-scoped: only games you played in', async () => {
    const { app, store } = await makeApp();
    await store.save({
      state: {
        id: 'hist-1', code: 'OLDG', phase: 'finished', bidMode: 'open',
        players: [
          { id: 'p1', name: 'Merlin', seat: 0, isHost: true, connected: false },
          { id: 'p2', name: 'Gandalf', seat: 1, isHost: false, connected: false },
        ],
        seq: 2, initialDealerId: 'p1', totalRounds: 1, currentRound: 1,
        rounds: [], version: 5, createdAt: 1, finishedAt: 100,
      },
      tokens: { 'guest:token-host': 'p1', 'guest:token-gandalf': 'p2' },
    } as never);

    const mine = await app.request('/api/history', {
      headers: { 'x-player-token': TOKENS.ann },
    });
    const { games } = (await mine.json()) as { games: { id: string; code: string }[] };
    expect(games).toHaveLength(1);
    expect(games[0]).toMatchObject({ id: 'hist-1', code: 'OLDG', you: 'Gandalf' });

    const strangers = await app.request('/api/history', {
      headers: { 'x-player-token': 'nobody' },
    });
    expect(((await strangers.json()) as { games: unknown[] }).games).toHaveLength(0);

    expect((await app.request('/api/history')).status).toBe(400); // identity required
  });

  test('game creation is rate limited per identity', async () => {
    const { app } = await makeApp();
    for (let i = 0; i < 10; i++) {
      expect((await post(app, '/api/games', TOKENS.host, { name: 'Merlin' })).status).toBe(201);
    }
    const rejected = await post(app, '/api/games', TOKENS.host, { name: 'Merlin' });
    expect(rejected.status).toBe(429);
    expect(((await rejected.json()) as { error: { code: string } }).error.code).toBe('RATE_LIMITED');
    // A different identity is unaffected.
    expect((await post(app, '/api/games', TOKENS.ann, { name: 'Gandalf' })).status).toBe(201);
  });

  test('joining twice with the same token is a rejoin, not a duplicate', async () => {
    const { app } = await makeApp();
    const code = await threePlayerGame(app);
    const again = await post(app, `/api/games/${code}/join`, TOKENS.ann, { name: 'Renamed' });
    expect(again.status).toBe(200);
    const { playerId, view } = (await again.json()) as { playerId: string; view: PlayerView };
    expect(playerId).toBe('p2');
    expect(view.players).toHaveLength(3);
  });

  test('a kicked player token stops working', async () => {
    const { app } = await makeApp();
    const code = await threePlayerGame(app);
    await act(app, code, TOKENS.host, { type: 'kick', playerId: 'p2' });
    expect((await app.request(`/api/games/${code}`, { headers: { 'x-player-token': TOKENS.ann } })).status).toBe(403);
  });
});

describe('SSE', () => {
  test('sends the current view immediately on connect', async () => {
    const { app } = await makeApp();
    const code = await threePlayerGame(app);
    const res = await app.request(`/api/games/${code}/events`, { headers: { cookie: `wizard_guest=${TOKENS.ann}` } });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/event-stream');

    const reader = res.body!.getReader();
    const { value } = await reader.read();
    await reader.cancel();
    const chunk = new TextDecoder().decode(value);
    expect(chunk).toContain('event: state');
    const data = JSON.parse(chunk.split('data: ')[1]!.split('\n')[0]!) as PlayerView;
    expect(data.you).toBe('p2');
    expect(data.code).toBe(code);
  });

  test('bad token gets a JSON error, not a stream', async () => {
    const { app } = await makeApp();
    const code = await threePlayerGame(app);
    const res = await app.request(`/api/games/${code}/events`, { headers: { cookie: 'wizard_guest=stranger' } });
    expect(res.status).toBe(403);
  });

  test('secret-mode redaction holds on the wire during play', async () => {
    const { app } = await makeApp();
    const code = await threePlayerGame(app, 'secret');
    await act(app, code, TOKENS.host, { type: 'start' });
    await act(app, code, TOKENS.host, { type: 'set_trump', suit: 'spades' }); // dealer p1
    for (const [token, playerId] of [
      [TOKENS.host, 'p1'],
      [TOKENS.ann, 'p2'],
      [TOKENS.ben, 'p3'],
    ] as const) {
      await act(app, code, token, { type: 'submit_bid', playerId, bid: playerId === 'p3' ? 1 : 0 });
    }
    // Phase is now 'playing' (trump picked, all bids in). Gandalf's stream must not see others' bids.
    const res = await app.request(`/api/games/${code}/events`, { headers: { cookie: `wizard_guest=${TOKENS.ann}` } });
    const reader = res.body!.getReader();
    const { value } = await reader.read();
    await reader.cancel();
    const view = JSON.parse(
      new TextDecoder().decode(value).split('data: ')[1]!.split('\n')[0]!
    ) as PlayerView;
    expect(view.phase).toBe('playing');
    expect(view.rounds[0]!.bids).toEqual({ p1: null, p2: 0, p3: null });
    expect(view.rounds[0]!.hasBid).toEqual({ p1: true, p2: true, p3: true });
  });
});

describe('persistence write-through', () => {
  test('every mutation lands in the store', async () => {
    const { app, store } = await makeApp();
    const code = await threePlayerGame(app);
    await act(app, code, TOKENS.host, { type: 'start' });
    const persisted = await store.load(code);
    expect(persisted).not.toBeNull();
    expect(persisted!.state.phase).toBe('trump_pick');
    expect(Object.keys(persisted!.tokens)).toHaveLength(3);
  });
});

// ---------------- auth integration ----------------

import { AuthService } from '../src/auth.ts';
import { MemoryAuthStore } from '../src/store/memoryAuthStore.ts';

import type { GoogleClaims } from '../src/auth.ts';

const FAKE_USERS: Record<string, GoogleClaims> = {
  'cred-merlin': { sub: 'g-merlin', name: 'Merlin Example', given_name: 'Merlin', picture: 'https://lh3.example/merlin.jpg' },
  'cred-gandalf': { sub: 'g-gandalf', name: 'Gandalf Example', given_name: 'Gandalf', picture: 'https://lh3.example/gandalf.jpg' },
  // No picture claim (private photo / none set) — should fall back to Gravatar.
  'cred-dresden': { sub: 'g-dresden', name: 'Dresden Private', given_name: 'Dresden', email: 'Dresden@Example.com ' },
};

async function makeAuthedApp() {
  const store = new MemoryStore();
  const manager = new GameManager(store);
  await manager.init();
  const auth = new AuthService('test-client-id', new MemoryAuthStore(), async (credential) => {
    const claims = FAKE_USERS[credential];
    if (!claims) throw new Error('bad credential');
    return claims;
  });
  return { app: createApp(manager, { auth }), store, manager };
}

function cookieFrom(res: Response): string {
  const raw = res.headers.get('set-cookie');
  expect(raw).toContain('wizard_session=');
  return raw!.split(';')[0]!;
}

describe('google auth', () => {
  test('missing picture claim falls back to a Gravatar URL (normalized email hash)', async () => {
    const { app } = await makeAuthedApp();
    const signin = await app.request('/api/auth/google', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ credential: 'cred-dresden' }),
    });
    const cookie = cookieFrom(signin);
    const expectedHash = new Bun.CryptoHasher('sha256').update('dresden@example.com').digest('hex');
    const expectedUrl = `https://gravatar.com/avatar/${expectedHash}?s=128&d=404`;

    expect(((await signin.json()) as { user: { picture: string } }).user.picture).toBe(expectedUrl);

    // And it gets stamped onto the seat like any other avatar.
    const created = await app.request('/api/games', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ name: 'Dresden' }),
    });
    const { view } = (await created.json()) as { view: { players: { avatarUrl?: string }[] } };
    expect(view.players[0]!.avatarUrl).toBe(expectedUrl);
  });

  test('sign-in sets a session cookie; /me echoes; logout clears', async () => {
    const { app } = await makeAuthedApp();

    const before = await app.request('/api/auth/me');
    expect(await before.json()).toEqual({ googleClientId: 'test-client-id', user: null, buildId: 'dev' });

    const signin = await app.request('/api/auth/google', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ credential: 'cred-merlin' }),
    });
    expect(signin.status).toBe(200);
    const cookie = cookieFrom(signin);

    const me = await app.request('/api/auth/me', { headers: { cookie } });
    const body = (await me.json()) as { user: { name: string; picture: string } };
    expect(body.user).toMatchObject({ name: 'Merlin Example', givenName: 'Merlin' });

    const out = await app.request('/api/auth/logout', { method: 'POST', headers: { cookie } });
    expect(out.status).toBe(204);
    const after = await app.request('/api/auth/me', { headers: { cookie } });
    expect(((await after.json()) as { user: unknown }).user).toBeNull();
  });

  test('forged credential → 401, no cookie', async () => {
    const { app } = await makeAuthedApp();
    const res = await app.request('/api/auth/google', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ credential: 'forged' }),
    });
    expect(res.status).toBe(401);
    expect(res.headers.get('set-cookie')).toBeNull();
  });

  test('cross-device: same account, different device (no guest token) → same seat', async () => {
    const { app } = await makeAuthedApp();
    const signin = await app.request('/api/auth/google', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ credential: 'cred-merlin' }),
    });
    const cookieA = cookieFrom(signin);

    // Device A creates a game (cookie only, no header).
    const created = await app.request('/api/games', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: cookieA },
      body: JSON.stringify({ name: 'Merlin' }),
    });
    expect(created.status).toBe(201);
    const { code } = (await created.json()) as { code: string };

    // Device B: fresh sign-in (new session) for the same Google account.
    const signinB = await app.request('/api/auth/google', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ credential: 'cred-merlin' }),
    });
    const cookieB = cookieFrom(signinB);
    const view = await app.request(`/api/games/${code}`, {
      headers: { cookie: cookieB, 'x-player-token': 'some-other-device-guest' },
    });
    expect(view.status).toBe(200);
    const { view: v } = (await view.json()) as { view: { you: string; players: { avatarUrl?: string }[] } };
    expect(v.you).toBe('p1');
    // Avatar was stamped at create time.
    expect(v.players[0]!.avatarUrl).toBe('https://lh3.example/merlin.jpg');
  });

  test('guest seat keeps working after signing in mid-game (cookie-first, guest fallback)', async () => {
    const { app } = await makeAuthedApp();
    // Guest joins a game.
    const created = await app.request('/api/games', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-player-token': 'guest-uuid-1' },
      body: JSON.stringify({ name: 'Merlin' }),
    });
    const { code } = (await created.json()) as { code: string };

    // Later they sign in — requests now carry both cookie and header.
    const signin = await app.request('/api/auth/google', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ credential: 'cred-gandalf' }),
    });
    const cookie = cookieFrom(signin);
    const view = await app.request(`/api/games/${code}`, {
      headers: { cookie, 'x-player-token': 'guest-uuid-1' },
    });
    expect(view.status).toBe(200);
    expect(((await view.json()) as { view: { you: string } }).view.you).toBe('p1');
  });

  test('kick locks out a signed-in player for that game; session survives', async () => {
    const { app } = await makeAuthedApp();
    const host = await app.request('/api/games', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-player-token': 'host-guest' },
      body: JSON.stringify({ name: 'Merlin' }),
    });
    const { code } = (await host.json()) as { code: string };

    const signin = await app.request('/api/auth/google', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ credential: 'cred-gandalf' }),
    });
    const cookie = cookieFrom(signin);
    await app.request(`/api/games/${code}/join`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ name: 'Gandalf' }),
    });

    await post(app, `/api/games/${code}/actions`, 'host-guest', {
      action: { type: 'kick', playerId: 'p2' },
    });
    const view = await app.request(`/api/games/${code}`, { headers: { cookie } });
    expect(view.status).toBe(403);
    const me = await app.request('/api/auth/me', { headers: { cookie } });
    expect(((await me.json()) as { user: unknown }).user).not.toBeNull();
  });

  test('join via /actions is rejected (avatar/identity must go through /join)', async () => {
    const { app } = await makeAuthedApp();
    const created = await app.request('/api/games', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-player-token': 'h' },
      body: JSON.stringify({ name: 'Merlin' }),
    });
    const { code } = (await created.json()) as { code: string };
    const res = await post(app, `/api/games/${code}/actions`, 'h', {
      action: { type: 'join', name: 'Sneaky', avatarUrl: 'https://evil.example/x.png' },
    });
    expect(res.status).toBe(400);
  });

  test('auth disabled: /me reports null clientId, auth routes 404, games work', async () => {
    const { app } = await makeApp();
    expect(await (await app.request('/api/auth/me')).json()).toEqual({
      googleClientId: null,
      user: null,
      buildId: 'dev',
    });
    expect((await app.request('/api/auth/google', { method: 'POST', body: '{}' })).status).toBe(404);
    await threePlayerGame(app);
  });

  test('backcompat: legacy raw-UUID secrets still resolve after a reboot', async () => {
    const store = new MemoryStore();
    // Create a real game, then rewrite its persisted secrets to the
    // pre-identity-key format (raw UUID, no guest: prefix).
    const m0 = new GameManager(store);
    await m0.init();
    const created = await m0.create('Old', 'open', { keys: ['guest:tmp'] });
    if (!created.ok) throw new Error('seed failed');
    const loaded = await store.load(created.value.code);
    await store.save({ state: loaded!.state, tokens: { 'legacy-raw-uuid': 'p1' } });

    const manager = new GameManager(store);
    await manager.init();
    const view = manager.view(created.value.code, { keys: ['guest:legacy-raw-uuid'] });
    expect(view.ok).toBe(true);
  });
});

describe('client diagnostics', () => {
  const report = (extra: Record<string, unknown> = {}) => ({
    reason: 'manual',
    buildId: 'abc123',
    ua: 'test-agent',
    connection: {
      status: 'reconnecting',
      readyState: 2,
      errors: 5,
      totalErrors: 5,
      reopens: 1,
      lastStateAt: 1,
      lastVersion: 3,
    },
    entries: [{ t: 1, tag: 'sse', detail: 'error readyState=2 consecutive=5' }],
    ...extra,
  });

  test('a report from a seated player is accepted', async () => {
    const { app } = await makeApp();
    const code = await threePlayerGame(app);
    const res = await post(app, '/api/diag', TOKENS.ann, report({ code }));
    expect(res.status).toBe(204);
  });

  test('anonymous reports are accepted — a broken identity is who we need to hear from', async () => {
    const { app } = await makeApp();
    const res = await app.request('/api/diag', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(report()),
    });
    expect(res.status).toBe(204);
  });

  test('malformed reports are rejected', async () => {
    const { app } = await makeApp();
    const bad: unknown[] = [
      null,
      'nope',
      { entries: 'not-an-array' },
      report({ entries: Array.from({ length: 61 }, () => ({ t: 1, tag: 'x' })) }),
      report({ entries: [{ t: 1 }] }), // entry without a tag
    ];
    for (const body of bad) {
      const res = await post(app, '/api/diag', TOKENS.host, body);
      expect(res.status).toBe(400);
    }
  });
});
