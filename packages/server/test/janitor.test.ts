import { describe, expect, test } from 'bun:test';
import { GameManager } from '../src/gameManager.ts';
import type { Identity } from '../src/gameManager.ts';
import { MemoryStore } from '../src/store/memoryStore.ts';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

function guest(token: string): Identity {
  return { keys: [`guest:${token}`] };
}

async function makeManager() {
  const store = new MemoryStore();
  const manager = new GameManager(store);
  await manager.init();
  return { manager, store };
}

/** Create a game with 3 players, ready to start. Returns the code. */
async function threePlayers(manager: GameManager): Promise<string> {
  const created = await manager.create('Merlin', 'open', guest('host'));
  if (!created.ok) throw new Error(created.error.message);
  const { code } = created.value;
  await manager.join(code, guest('ann'), 'Gandalf');
  await manager.join(code, guest('ben'), 'Dresden');
  return code;
}

describe('janitor sweep', () => {
  test('an idle lobby is abandoned and evicted after a day; a fresh one survives', async () => {
    const { manager, store } = await makeManager();
    const code = await threePlayers(manager);
    const now = Date.now();

    await manager.sweep(now + 23 * HOUR);
    expect(manager.view(code, guest('host')).ok).toBe(true);

    await manager.sweep(now + 25 * HOUR);
    expect(manager.view(code, guest('host')).ok).toBe(false); // gone from memory
    expect((await store.load(code))?.state.phase).toBe('abandoned'); // persisted as abandoned
  });

  test('an active game rides out two idle weeks, then is abandoned', async () => {
    const { manager, store } = await makeManager();
    const code = await threePlayers(manager);
    await manager.act(code, guest('host'), { type: 'start' });
    const now = Date.now();

    await manager.sweep(now + 13 * DAY);
    expect(manager.view(code, guest('host')).ok).toBe(true);

    await manager.sweep(now + 15 * DAY);
    expect(manager.view(code, guest('host')).ok).toBe(false);
    expect((await store.load(code))?.state.phase).toBe('abandoned');
  });

  test('eviction closes SSE streams', async () => {
    const { manager } = await makeManager();
    const code = await threePlayers(manager);
    let closed = false;
    const sub = manager.subscribe(code, guest('ann'), () => {}, () => (closed = true));
    expect(sub.ok).toBe(true);

    await manager.sweep(Date.now() + 25 * HOUR);
    expect(closed).toBe(true);
  });

  test('abandoned rows are purged from the store after 30 days', async () => {
    const { manager, store } = await makeManager();
    const code = await threePlayers(manager);
    await manager.act(code, guest('host'), { type: 'abandon' });
    const now = Date.now();

    await manager.sweep(now + 2 * DAY); // evicted from memory, row kept
    expect((await store.load(code))?.state.phase).toBe('abandoned');

    await manager.sweep(now + 31 * DAY);
    expect(await store.load(code)).toBeNull();
  });

  test('a straggling unsubscribe after eviction leaves no presence state behind', async () => {
    const { manager } = await makeManager();
    const code = await threePlayers(manager);
    const sub = manager.subscribe(code, guest('ann'), () => {});
    if (!sub.ok) throw new Error('subscribe failed');

    await manager.sweep(Date.now() + 25 * HOUR);
    sub.value(); // client disconnect arrives after the game is gone
    // No throw and no resurrection: the code stays unknown.
    expect(manager.view(code, guest('ann')).ok).toBe(false);
  });
});

describe('avatar refresh', () => {
  test('a seat joined as a guest catches up once its identity carries an avatar', async () => {
    const { manager } = await makeManager();
    const code = await threePlayers(manager); // all guests — no avatars stamped

    // Ann signs in mid-game: the guest key still resolves her seat, and the
    // identity now carries her Google photo.
    const signedIn: Identity = {
      keys: ['google:sub-ann', 'guest:ann'],
      avatarUrl: 'https://lh3.example/ann.jpg',
    };
    expect(manager.subscribe(code, signedIn, () => {}).ok).toBe(true);

    const view = manager.view(code, guest('host'));
    if (!view.ok) throw new Error('view failed');
    const ann = view.value.players.find((p) => p.name === 'Gandalf');
    expect(ann?.avatarUrl).toBe('https://lh3.example/ann.jpg');
  });
});

describe('caps', () => {
  test('a 5th stream for a seat displaces the oldest instead of being refused', async () => {
    const { manager } = await makeManager();
    const code = await threePlayers(manager);
    const closed: number[] = [];
    for (let i = 0; i < 4; i++) {
      expect(manager.subscribe(code, guest('ann'), () => {}, () => closed.push(i)).ok).toBe(true);
    }
    expect(manager.streamInfo(code, guest('ann'))).toEqual({ streams: 4, max: 4 });

    // A reconnect is never locked out: it lands, and the oldest stream is closed.
    // (On Cloud Run the oldest is almost always a zombie the server can't detect.)
    const fifth = manager.subscribe(code, guest('ann'), () => {}, () => closed.push(4));
    expect(fifth.ok).toBe(true);
    expect(closed).toEqual([0]);
    expect(manager.streamInfo(code, guest('ann'))).toEqual({ streams: 4, max: 4 });

    // Other players are unaffected.
    expect(manager.subscribe(code, guest('ben'), () => {}).ok).toBe(true);
  });

  test('a stream whose write fails is reaped on broadcast, freeing its slot', async () => {
    const { manager } = await makeManager();
    const code = await threePlayers(manager);

    // Fill Ann's four slots. One stream's connection will die; its send then throws.
    let annDead = false;
    expect(
      manager.subscribe(code, guest('ann'), () => {
        if (annDead) throw new Error('connection gone');
      }).ok
    ).toBe(true);
    for (let i = 0; i < 3; i++) {
      expect(manager.subscribe(code, guest('ann'), () => {}).ok).toBe(true);
    }
    expect(manager.streamInfo(code, guest('ann'))).toEqual({ streams: 4, max: 4 });

    // A state change broadcasts to every stream; the dead one throws and is reaped.
    annDead = true;
    await manager.join(code, guest('dora'), 'Dora'); // 3 -> 4 players triggers a broadcast
    await Promise.resolve(); // settle the microtask that reaps async rejections

    expect(manager.streamInfo(code, guest('ann'))).toEqual({ streams: 3, max: 4 });
    expect(manager.streamInfo(code, guest('stranger'))).toBeNull();
  });

  test('one identity holds at most 10 active games; finished ones stop counting', async () => {
    const { manager } = await makeManager();
    const codes: string[] = [];
    for (let i = 0; i < 10; i++) {
      const created = await manager.create('Merlin', 'open', guest('host'));
      if (!created.ok) throw new Error(created.error.message);
      codes.push(created.value.code);
    }
    const eleventh = await manager.create('Merlin', 'open', guest('host'));
    expect(eleventh.ok).toBe(false);
    if (!eleventh.ok) expect(eleventh.error.code).toBe('TOO_MANY');

    // Abandoning one frees a slot.
    await manager.join(codes[0]!, guest('a2'), 'Gandalf');
    await manager.join(codes[0]!, guest('a3'), 'Dresden');
    await manager.act(codes[0]!, guest('host'), { type: 'abandon' });
    expect((await manager.create('Merlin', 'open', guest('host'))).ok).toBe(true);
  });
});
