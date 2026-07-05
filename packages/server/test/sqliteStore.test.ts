import { describe, expect, test } from 'bun:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/app.ts';
import { GameManager } from '../src/gameManager.ts';
import type { Identity } from '../src/gameManager.ts';
import { SqliteStore } from '../src/store/sqliteStore.ts';

const guest = (token: string): Identity => ({ keys: [`guest:${token}`] });

function tempDbPath(): string {
  return join(mkdtempSync(join(tmpdir(), 'wizard-test-')), 'wizard.db');
}

describe('SqliteStore', () => {
  test('migrates legacy code-keyed rows: uuid assigned, state patched, permalink works', async () => {
    const path = tempDbPath();
    // Hand-build the pre-permalink schema with a finished game in it.
    const { Database } = await import('bun:sqlite');
    const legacy = new Database(path, { create: true });
    legacy.exec(`
      CREATE TABLE games (
        code TEXT PRIMARY KEY, phase TEXT NOT NULL, state TEXT NOT NULL,
        secrets TEXT NOT NULL, created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL, finished_at INTEGER
      );
    `);
    const oldState = {
      code: 'TYST', phase: 'finished', bidMode: 'open',
      players: [{ id: 'p1', name: 'Merlin', seat: 0, isHost: true, connected: false }],
      seq: 1, initialDealerId: 'p1', totalRounds: 1, currentRound: 1,
      rounds: [], version: 9, createdAt: 1, finishedAt: 2,
    };
    legacy
      .query(`INSERT INTO games VALUES ('TYST', 'finished', $state, '{}', 1, 2, 2)`)
      .run({ $state: JSON.stringify(oldState) });
    legacy.close();

    const store = new SqliteStore(path);
    await store.init(); // migration runs here
    const byCode = await store.load('TYST');
    expect(byCode).not.toBeNull();
    expect(byCode!.state.id).toMatch(/^[0-9a-f-]{36}$/);
    const byId = await store.loadById(byCode!.state.id);
    expect(byId!.state.code).toBe('TYST');
    store.close();
  });

  test('recycled room codes never overwrite a finished game', async () => {
    const path = tempDbPath();
    const store = new SqliteStore(path);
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
    store.close();
  });

  test('save/load round-trips state and tokens across store instances', async () => {
    const path = tempDbPath();
    const a = new SqliteStore(path);
    await a.init();
    const manager = new GameManager(a);
    await manager.init();
    const created = await manager.create('Merlin', 'secret', guest('token-merlin'));
    if (!created.ok) throw new Error('create failed');
    const code = created.value.code;
    await manager.join(code, guest('token-gandalf'), 'Gandalf');
    a.close();

    const b = new SqliteStore(path);
    await b.init();
    const loaded = await b.load(code);
    expect(loaded).not.toBeNull();
    expect(loaded!.state.bidMode).toBe('secret');
    expect(loaded!.state.players.map((p) => p.name)).toEqual(['Merlin', 'Gandalf']);
    expect(loaded!.tokens).toEqual({ 'guest:token-merlin': 'p1', 'guest:token-gandalf': 'p2' });
    b.close();
  });

  test('loadActive excludes finished/abandoned; a rebooted manager resumes mid-game', async () => {
    const path = tempDbPath();

    // "Before restart": play into round 1, plus one abandoned game.
    {
      const store = new SqliteStore(path);
      await store.init();
      const manager = new GameManager(store);
      await manager.init();
      const created = await manager.create('Merlin', 'open', guest('t-merlin'));
      if (!created.ok) throw new Error('create failed');
      const code = created.value.code;
      await manager.join(code, guest('t-gandalf'), 'Gandalf');
      await manager.join(code, guest('t-dresden'), 'Dresden');
      await manager.act(code, guest('t-merlin'), { type: 'start' });
      await manager.act(code, guest('t-merlin'), { type: 'set_trump', suit: 'hearts' }); // dealer p1
      await manager.act(code, guest('t-merlin'), { type: 'submit_bid', playerId: 'p1', bid: 1 });

      const dead = await manager.create('Sabrina', 'open', guest('t-sabrina'));
      if (!dead.ok) throw new Error('create failed');
      await manager.act(dead.value.code, guest('t-sabrina'), { type: 'abandon' });
      store.close();

      // "After restart": fresh store + manager on the same file.
      const store2 = new SqliteStore(path);
      const manager2 = new GameManager(store2);
      await manager2.init();

      const active = await store2.loadActive();
      expect(active).toHaveLength(1);

      // Gandalf's token still works and the game continues where it left off.
      const view = manager2.view(code, guest('t-gandalf'));
      expect(view.ok).toBe(true);
      if (view.ok) {
        expect(view.value.phase).toBe('bidding');
        expect(view.value.rounds[0]!.hasBid).toEqual({ p1: true, p2: false, p3: false });
        // Everyone reads as disconnected right after boot.
        expect(view.value.players.every((p) => !p.connected)).toBe(true);
      }

      const bid = await manager2.act(code, guest('t-gandalf'), { type: 'submit_bid', playerId: 'p2', bid: 0 });
      expect(bid.ok).toBe(true);
      store2.close();
    }
  });

  test('works over HTTP end to end with the sqlite store', async () => {
    const store = new SqliteStore(tempDbPath());
    const manager = new GameManager(store);
    await manager.init();
    const app = createApp(manager);
    const res = await app.request('/api/games', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-player-token': 't1' },
      body: JSON.stringify({ name: 'Merlin' }),
    });
    expect(res.status).toBe(201);
    store.close();
  });
});
