import { describe, expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { GameManager } from '../src/gameManager.ts';
import type { Identity } from '../src/gameManager.ts';
import { LibsqlAuthStore, LibsqlStore } from '../src/store/libsqlStore.ts';
import type { LibsqlClientLike } from '../src/store/libsqlStore.ts';

const guest = (token: string): Identity => ({ keys: [`guest:${token}`] });

/**
 * @libsql/client stand-in over bun:sqlite — the SQL dialect is identical
 * (libSQL is a SQLite fork), so this exercises the driver's real statements
 * and row mapping without a Turso server.
 */
class FakeLibsqlClient implements LibsqlClientLike {
  db = new Database(':memory:');

  async execute({ sql, args }: { sql: string; args: Array<string | number | null> }) {
    const q = this.db.query(sql);
    if (/^\s*select/i.test(sql)) {
      return { rows: q.all(...(args as never[])) as Array<Record<string, unknown>>, rowsAffected: 0 };
    }
    const res = q.run(...(args as never[]));
    return { rows: [], rowsAffected: res.changes };
  }

  async executeMultiple(sql: string) {
    this.db.exec(sql);
  }
}

describe('LibsqlStore', () => {
  test('recycled room codes never overwrite a finished game', async () => {
    const store = new LibsqlStore(new FakeLibsqlClient());
    await store.init();
    const base = {
      id: 'old-id', code: 'ABCD', phase: 'finished', bidMode: 'open', players: [],
      seq: 1, initialDealerId: null, totalRounds: 1, currentRound: 1, rounds: [],
      version: 1, createdAt: 1, finishedAt: 2,
    };
    await store.save({ state: base, tokens: {} } as never);
    await store.save({
      state: { ...base, id: 'new-id', phase: 'lobby', finishedAt: null },
      tokens: {},
    } as never); // same code, different game
    expect((await store.loadById('old-id'))!.state.phase).toBe('finished');
    expect((await store.load('ABCD'))!.state.id).toBe('new-id'); // live one wins by code
  });

  test('save/load round-trips state and tokens; loadActive excludes finished/abandoned', async () => {
    const client = new FakeLibsqlClient();
    const store = new LibsqlStore(client);
    await store.init();
    const manager = new GameManager(store);
    await manager.init();
    const created = await manager.create('Merlin', 'secret', guest('token-merlin'));
    if (!created.ok) throw new Error('create failed');
    const code = created.value.code;
    await manager.join(code, guest('token-gandalf'), 'Gandalf');

    const dead = await manager.create('Sabrina', 'open', guest('t-sabrina'));
    if (!dead.ok) throw new Error('create failed');
    await manager.act(dead.value.code, guest('t-sabrina'), { type: 'abandon' });

    // "Reboot": a fresh store + manager over the same database.
    const store2 = new LibsqlStore(client);
    const manager2 = new GameManager(store2);
    await manager2.init();
    expect(await store2.loadActive()).toHaveLength(1);
    const loaded = await store2.load(code);
    expect(loaded!.state.players.map((p) => p.name)).toEqual(['Merlin', 'Gandalf']);
    expect(loaded!.tokens).toEqual({ 'guest:token-merlin': 'p1', 'guest:token-gandalf': 'p2' });
    const view = manager2.view(code, guest('token-gandalf'));
    expect(view.ok).toBe(true);
  });

  test('listFinishedGames orders newest first; deleteAbandonedBefore reports count', async () => {
    const store = new LibsqlStore(new FakeLibsqlClient());
    await store.init();
    const mk = (id: string, phase: string, finishedAt: number | null) => ({
      state: {
        id, code: id.toUpperCase(), phase, bidMode: 'open', players: [], seq: 1,
        initialDealerId: null, totalRounds: 1, currentRound: 1, rounds: [],
        version: 1, createdAt: 1, finishedAt,
      },
      tokens: {},
    });
    await store.save(mk('aaaa', 'finished', 100) as never);
    await store.save(mk('bbbb', 'finished', 200) as never);
    await store.save(mk('cccc', 'abandoned', null) as never);
    const finished = await store.listFinishedGames(10);
    expect(finished.map((g) => g.state.id)).toEqual(['bbbb', 'aaaa']);
    expect(await store.deleteAbandonedBefore(Date.now() + 1)).toBe(1);
    expect(await store.deleteAbandonedBefore(Date.now() + 1)).toBe(0);
  });
});

describe('LibsqlAuthStore', () => {
  test('upsert + session lifecycle round-trips', async () => {
    const store = new LibsqlAuthStore(new FakeLibsqlClient());
    await store.init();
    const user = {
      sub: 'g-123', name: 'Merlin Test', givenName: 'Merlin',
      picture: 'https://example.com/p.png', email: 'merlin@example.com',
    };
    expect(await store.upsertUser(user, 1000)).toBe(true); // first sight = sign-up
    expect(await store.upsertUser(user, 1001)).toBe(false);
    await store.createSession('hash-1', 'g-123', 1000, 5000);

    const hit = await store.sessionUser('hash-1', 2000);
    expect(hit).not.toBeNull();
    expect(hit!.user).toEqual(user);
    expect(hit!.expiresAt).toBe(5000);

    // Expired and unknown sessions miss.
    expect(await store.sessionUser('hash-1', 5000)).toBeNull();
    expect(await store.sessionUser('nope', 2000)).toBeNull();

    await store.touchSession('hash-1', 9000);
    expect((await store.sessionUser('hash-1', 5000))!.expiresAt).toBe(9000);

    await store.deleteExpired(9000);
    expect(await store.sessionUser('hash-1', 2000)).toBeNull();
  });

  test('upsert updates profile fields in place', async () => {
    const store = new LibsqlAuthStore(new FakeLibsqlClient());
    await store.init();
    await store.upsertUser(
      { sub: 's', name: 'Old', givenName: null, picture: null, email: null },
      1
    );
    await store.upsertUser(
      { sub: 's', name: 'New', givenName: 'N', picture: 'p', email: 'e' },
      2
    );
    await store.createSession('h', 's', 2, 100);
    const hit = await store.sessionUser('h', 3);
    expect(hit!.user).toEqual({ sub: 's', name: 'New', givenName: 'N', picture: 'p', email: 'e' });
  });
});

describe('LibsqlStore version guard', () => {
  const state = (version: number, extra: Record<string, unknown> = {}) => ({
    id: 'g1', code: 'WXYZ', phase: 'playing', bidMode: 'open', players: [],
    seq: 1, initialDealerId: null, totalRounds: 12, currentRound: 8, rounds: [],
    version, createdAt: 1, finishedAt: null, ...extra,
  });

  test('a stale (lower-version) save never overwrites a newer row', async () => {
    const store = new LibsqlStore(new FakeLibsqlClient());
    await store.init();
    // The live instance finishes the game at version 260.
    await store.save({ state: state(260, { phase: 'finished', currentRound: 12, finishedAt: 5 }) as never, tokens: {} });
    // A superseded instance, torn down late with round 8 still in memory,
    // persists on a presence flip at version 151. It must lose.
    await store.save({ state: state(151) as never, tokens: {} });
    const row = await store.loadById('g1');
    expect(row?.state.version).toBe(260);
    expect(row?.state.phase).toBe('finished');
    expect(row?.state.currentRound).toBe(12);
  });

  test('equal or newer versions still save (normal forward progress, idempotent re-save)', async () => {
    const store = new LibsqlStore(new FakeLibsqlClient());
    await store.init();
    await store.save({ state: state(10) as never, tokens: {} });
    await store.save({ state: state(10, { currentRound: 9 }) as never, tokens: {} }); // same version: allowed
    expect((await store.loadById('g1'))?.state.currentRound).toBe(9);
    await store.save({ state: state(11, { currentRound: 10 }) as never, tokens: {} });
    expect((await store.loadById('g1'))?.state.version).toBe(11);
    expect((await store.loadById('g1'))?.state.currentRound).toBe(10);
  });
});
