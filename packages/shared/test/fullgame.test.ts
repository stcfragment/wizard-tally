import { describe, expect, test } from 'bun:test';
import type { GameState } from '../src/index.ts';
import { cumulativeTotals } from '../src/index.ts';
import { allBidAndTrump, allTricks, must, started } from './helpers.ts';

/**
 * Scripted 4-player game, all 15 rounds, checked against independently
 * hand-computed arithmetic (not scoreForBid, to avoid circular testing).
 *
 * Script per round r (players p1..p4, dealer rotates from p1):
 *   - p1 bids r and takes all r tricks            → exact: 20 + 10r
 *   - p2 bids 0 and takes 0                       → exact: 20
 *   - p3 bids 1 and takes 0                       → miss by 1: −10
 *   - p4 bids min(2, r) and takes 0               → miss: −10·min(2, r)
 */
describe('full 4-player game', () => {
  test('15 rounds, hand-computed final totals', () => {
    let state: GameState = started(['Gandalf', 'Dresden', 'Cly']); // p1..p4, 15 rounds
    expect(state.totalRounds).toBe(15);

    for (let r = 1; r <= 15; r++) {
      // The final round skips the pick: every card is dealt, trump is 'none'.
      expect(state.phase).toBe(r === 15 ? 'bidding' : 'trump_pick');
      if (r === 15) expect(state.rounds[14]!.trump).toBe('none');
      expect(state.rounds[r - 1]!.round).toBe(r);
      state = allBidAndTrump(state, { p1: r, p2: 0, p3: 1, p4: Math.min(2, r) });
      state = allTricks(state, { p1: r, p2: 0, p3: 0, p4: 0 });
      expect(state.phase).toBe('round_tally');
      state = must(state, { type: 'confirm_round' }, 'p1');
    }

    expect(state.phase).toBe('finished');

    // Hand-computed:
    // p1: Σ(20+10r) for r=1..15 = 15·20 + 10·(15·16/2) = 300 + 1200 = 1500
    // p2: 15 exact zero-bids                       = 15·20 = 300
    // p3: 15 misses by 1                           = 15·(−10) = −150
    // p4: round 1 miss by 1 (−10), rounds 2–15 miss by 2 (14·−20 = −280) = −290
    expect(cumulativeTotals(state)).toEqual({ p1: 1500, p2: 300, p3: -150, p4: -290 });
  });

  test('final round: undo from auto-no-trump bidding returns to round 14 tally', () => {
    let state: GameState = started(['Gandalf', 'Dresden', 'Cly']);
    for (let r = 1; r <= 14; r++) {
      state = allBidAndTrump(state, { p1: r, p2: 0, p3: 1, p4: Math.min(2, r) });
      state = allTricks(state, { p1: r, p2: 0, p3: 0, p4: 0 });
      state = must(state, { type: 'confirm_round' }, 'p1');
    }
    expect(state.phase).toBe('bidding');
    expect(state.currentRound).toBe(15);
    expect(state.rounds[14]!.trump).toBe('none');

    state = must(state, { type: 'undo' }, 'p2');
    expect(state.phase).toBe('round_tally');
    expect(state.currentRound).toBe(14);

    state = must(state, { type: 'confirm_round' }, 'p3');
    expect(state.phase).toBe('bidding');
    expect(state.rounds[14]!.trump).toBe('none');
  });

  test('mid-game correction ripples into final totals', () => {
    let state: GameState = started(['Gandalf', 'Dresden', 'Cly']);
    for (let r = 1; r <= 15; r++) {
      state = allBidAndTrump(state, { p1: r, p2: 0, p3: 1, p4: Math.min(2, r) });
      state = allTricks(state, { p1: r, p2: 0, p3: 0, p4: 0 });
      state = must(state, { type: 'confirm_round' }, 'p1');
    }
    // Fix round 3: p3 actually took 1 trick (bid 1 → exact 30, was −10);
    // p1 took only 2 of 3 (bid 3 → miss −10, was 50).
    state = must(
      state,
      {
        type: 'correct_round',
        round: 3,
        bids: { p1: 3, p2: 0, p3: 1, p4: 2 },
        tricks: { p1: 2, p2: 0, p3: 1, p4: 0 },
      },
      'p1'
    );
    expect(cumulativeTotals(state)).toEqual({
      p1: 1500 - 50 - 10,
      p2: 300,
      p3: -150 + 10 + 30,
      p4: -290,
    });
  });
});
