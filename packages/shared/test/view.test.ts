import { describe, expect, test } from 'bun:test';
import { historySummary, viewFor } from '../src/index.ts';
import { allBid, allBidAndTrump, allTricks, must, pickTrump, started } from './helpers.ts';

describe('bid visibility', () => {
  test('during bidding, both modes hide others\' bids but show hasBid', () => {
    for (const mode of ['open', 'secret'] as const) {
      let state = pickTrump(started(['Gandalf', 'Dresden'], mode));
      state = must(state, { type: 'submit_bid', playerId: 'p2', bid: 1 }, 'p2');
      const p1View = viewFor(state, 'p1');
      const p2View = viewFor(state, 'p2');
      expect(p1View.rounds[0]!.bids).toEqual({ p1: null, p2: null, p3: null });
      expect(p1View.rounds[0]!.hasBid).toEqual({ p1: false, p2: true, p3: false });
      expect(p2View.rounds[0]!.bids['p2']).toBe(1); // own bid always visible
    }
  });

  test('open mode reveals all bids once bidding closes', () => {
    const state = allBidAndTrump(started(['Gandalf', 'Dresden'], 'open'), { p1: 0, p2: 1, p3: 0 });
    expect(state.phase).toBe('playing');
    expect(viewFor(state, 'p1').rounds[0]!.bids).toEqual({ p1: 0, p2: 1, p3: 0 });
  });

  test('secret mode keeps others\' bids hidden through playing, reveals at tally', () => {
    let state = allBidAndTrump(started(['Gandalf', 'Dresden'], 'secret'), { p1: 0, p2: 1, p3: 0 });
    expect(state.phase).toBe('playing');
    const during = viewFor(state, 'p1').rounds[0]!;
    expect(during.bids).toEqual({ p1: 0, p2: null, p3: null });
    expect(during.hasBid).toEqual({ p1: true, p2: true, p3: true });

    state = allTricks(state, { p1: 0, p2: 1, p3: 0 });
    expect(state.phase).toBe('round_tally');
    expect(viewFor(state, 'p1').rounds[0]!.bids).toEqual({ p1: 0, p2: 1, p3: 0 });
  });

  test('secret mode: mismatch keeps the round in playing and bids stay hidden', () => {
    let state = allBidAndTrump(started(['Gandalf', 'Dresden'], 'secret'), { p1: 0, p2: 1, p3: 0 });
    state = allTricks(state, { p1: 1, p2: 1, p3: 0 }); // sum 2 ≠ 1
    expect(state.phase).toBe('playing');
    const view = viewFor(state, 'p3');
    expect(view.trickMismatch).toEqual({ sum: 2, expected: 1 });
    expect(view.rounds[0]!.bids).toEqual({ p1: null, p2: null, p3: 0 });
  });

  test('past rounds are always fully visible in both modes', () => {
    for (const mode of ['open', 'secret'] as const) {
      let state = allBidAndTrump(started(['Gandalf', 'Dresden'], mode), { p1: 0, p2: 1, p3: 0 });
      state = allTricks(state, { p1: 0, p2: 1, p3: 0 });
      state = must(state, { type: 'confirm_round' }, 'p1');
      // Now in round 2 bidding; round 1 must be an open book.
      const view = viewFor(state, 'p3');
      expect(view.rounds[0]!.bids).toEqual({ p1: 0, p2: 1, p3: 0 });
      expect(view.rounds[1]!.bids).toEqual({ p1: null, p2: null, p3: null });
    }
  });
});

describe('derived view data', () => {
  test('roundScores and totals appear once a round is tallied', () => {
    let state = allBidAndTrump(started(['Gandalf', 'Dresden'], 'open'), { p1: 1, p2: 0, p3: 0 });
    expect(viewFor(state, 'p1').roundScores).toEqual([null]);

    state = allTricks(state, { p1: 1, p2: 0, p3: 0 });
    const view = viewFor(state, 'p1');
    expect(view.roundScores).toEqual([{ p1: 30, p2: 20, p3: 20 }]);
    expect(view.totals).toEqual({ p1: 30, p2: 20, p3: 20 });
  });

  test('trickMismatch is null while entries are missing', () => {
    let state = allBidAndTrump(started(['Gandalf', 'Dresden'], 'open'), { p1: 0, p2: 0, p3: 1 });
    state = must(state, { type: 'submit_tricks', playerId: 'p1', tricks: 1 }, 'p1');
    expect(viewFor(state, 'p1').trickMismatch).toBeNull();
  });

  test('view carries you, code, and version', () => {
    const state = started();
    const view = viewFor(state, 'p2');
    expect(view.you).toBe('p2');
    expect(view.code).toBe('TEST');
    expect(view.version).toBe(state.version);
  });

  test('historySummary aggregates best/worst round and bid accuracy', () => {
    // Round 1: p1 hits 1 (+30), p2 and p3 hit 0 (+20 each).
    let state = allBidAndTrump(started(['Gandalf', 'Dresden'], 'open'), { p1: 1, p2: 0, p3: 0 });
    state = allTricks(state, { p1: 1, p2: 0, p3: 0 });
    state = must(state, { type: 'confirm_round' }, 'p1');
    // Round 2: p1 overbids by 2 (-20), p2 hits 0 (+20), p3 underbids by 1 (-10).
    state = allBidAndTrump(state, { p1: 2, p2: 0, p3: 1 });
    state = allTricks(state, { p1: 0, p2: 0, p3: 2 });

    const byName = Object.fromEntries(historySummary(state).standings.map((s) => [s.name, s]));
    expect(byName['Merlin']).toMatchObject({
      bestRound: 30, worstRound: -20, exactBids: 1, overBids: 1, underBids: 0, rounds: 2,
    });
    expect(byName['Gandalf']).toMatchObject({ bestRound: 20, worstRound: 20, exactBids: 2 });
    expect(byName['Dresden']).toMatchObject({ bestRound: 20, worstRound: -10, underBids: 1 });
  });
});
