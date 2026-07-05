import { describe, expect, test } from 'bun:test';
import {
  DEMO_FINISHED_ID,
  DEMO_MIDGAME_CODE,
  DEMO_TOKENS,
  seedDemo,
} from '../src/devSeed.ts';
import { GameManager } from '../src/gameManager.ts';
import { MemoryStore } from '../src/store/memoryStore.ts';

/**
 * The demo fixture (demo-fixture.json) is a frozen snapshot: if this suite
 * fails after a GameState/store change, the old snapshot no longer loads —
 * regenerate it deliberately with `bun run fixture` and refresh the README
 * screenshots with `bun run screenshots`.
 */
describe('demo fixture', () => {
  test('loads, resumes the mid-game, and serves the showcase permalink', async () => {
    const store = new MemoryStore();
    const info = await seedDemo(store);
    expect(info.midgameCode).toBe(DEMO_MIDGAME_CODE);

    const manager = new GameManager(store);
    await manager.init();

    // Mid-game: round 7 bidding from Dresden's seat, and it's still playable.
    const dresden = { keys: [`guest:${DEMO_TOKENS.Dresden}`] };
    const view = manager.view(DEMO_MIDGAME_CODE, dresden);
    expect(view.ok).toBe(true);
    if (view.ok) {
      expect(view.value.phase).toBe('bidding');
      expect(view.value.currentRound).toBe(7);
      const bid = await manager.act(DEMO_MIDGAME_CODE, dresden, {
        type: 'submit_bid',
        playerId: view.value.you,
        bid: 1,
      });
      expect(bid.ok).toBe(true);
    }

    // Showcase permalink: finished, four distinct podium-friendly totals.
    const finished = await manager.history(DEMO_FINISHED_ID);
    expect(finished.ok).toBe(true);
    if (finished.ok) {
      const totals = Object.values(finished.value.totals).sort((a, b) => b - a);
      expect(totals).toHaveLength(4);
      expect(new Set(totals.slice(0, 3)).size).toBe(3); // distinct top three
    }

    // History list: every player identity sees the finished games.
    const games = await manager.historyFor({ keys: [`guest:${DEMO_TOKENS.Merlin}`] }, 500);
    expect(games.length).toBeGreaterThanOrEqual(13);
  });
});
