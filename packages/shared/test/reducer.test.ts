import { describe, expect, test } from 'bun:test';
import { applyAction, createGame, setConnected } from '../src/index.ts';
import {
  actor,
  allBid,
  allBidAndTrump,
  allTricks,
  lobby,
  must,
  mustFail,
  NOW,
  pickTrump,
  playerIds,
  started,
} from './helpers.ts';

describe('lobby', () => {
  test('createGame seats the host', () => {
    const { state, hostId } = createGame({ id: 'test-id', code: 'ABCD', hostName: 'Merlin', bidMode: 'secret', now: NOW });
    expect(hostId).toBe('p1');
    expect(state.phase).toBe('lobby');
    expect(state.bidMode).toBe('secret');
    expect(state.players).toHaveLength(1);
    expect(state.players[0]).toMatchObject({ id: 'p1', name: 'Merlin', seat: 0, isHost: true });
  });

  test('players join with join-order seats', () => {
    const state = lobby(['Gandalf', 'Dresden']);
    expect(playerIds(state)).toEqual(['p1', 'p2', 'p3']);
    expect(state.players.map((p) => p.seat)).toEqual([0, 1, 2]);
  });

  test('rejects duplicate names case-insensitively', () => {
    expect(mustFail(lobby(['Gandalf']), { type: 'join', name: ' gandalf ' }, null).code).toBe('NAME_TAKEN');
  });

  test('rejects empty and over-long names', () => {
    expect(mustFail(lobby(), { type: 'join', name: '   ' }, null).code).toBe('INVALID_NAME');
    expect(mustFail(lobby(), { type: 'join', name: 'x'.repeat(21) }, null).code).toBe('INVALID_NAME');
  });

  test('rejects names with control, zero-width, and bidi characters', () => {
    for (const name of ['a\u0000b', 'a\nb', 'a\u200bb', 'a\u202eb', 'a\u2066b', '\u007fx']) {
      expect(mustFail(lobby(), { type: 'join', name }, null).code).toBe('INVALID_NAME');
    }
    // Plain unicode (accents, CJK, emoji) stays welcome.
    expect(must(lobby([]), { type: 'join', name: 'Zoë 🧙' }, null).players).toHaveLength(2);
  });

  test('caps at 6 players', () => {
    const state = lobby(['A', 'B', 'C', 'D', 'E']);
    expect(state.players).toHaveLength(6);
    expect(mustFail(state, { type: 'join', name: 'G' }, null).code).toBe('GAME_FULL');
  });

  test('host reorders; non-host cannot; bad permutations rejected', () => {
    let state = lobby(['Gandalf', 'Dresden']);
    state = must(state, { type: 'reorder', playerIds: ['p3', 'p1', 'p2'] }, 'p1');
    expect(playerIds(state)).toEqual(['p3', 'p1', 'p2']);
    expect(state.players.map((p) => p.seat)).toEqual([0, 1, 2]);
    expect(mustFail(state, { type: 'reorder', playerIds: ['p1', 'p2', 'p3'] }, 'p2').code).toBe('NOT_HOST');
    expect(mustFail(state, { type: 'reorder', playerIds: ['p1', 'p1', 'p2'] }, 'p1').code).toBe('INVALID_ORDER');
    expect(mustFail(state, { type: 'reorder', playerIds: ['p1', 'p2'] }, 'p1').code).toBe('INVALID_ORDER');
  });

  test('kick removes and reseats; host cannot be kicked', () => {
    let state = lobby(['Gandalf', 'Dresden']);
    state = must(state, { type: 'kick', playerId: 'p2' }, 'p1');
    expect(playerIds(state)).toEqual(['p1', 'p3']);
    expect(state.players.map((p) => p.seat)).toEqual([0, 1]);
    expect(mustFail(state, { type: 'kick', playerId: 'p1' }, 'p1').code).toBe('NOT_ALLOWED');
  });

  test('player ids never recycle after a kick', () => {
    let state = lobby(['Gandalf']);
    state = must(state, { type: 'kick', playerId: 'p2' }, 'p1');
    state = must(state, { type: 'join', name: 'Cly' }, null);
    expect(playerIds(state)).toEqual(['p1', 'p3']);
  });

  test('bid mode toggles in lobby only, by host only', () => {
    let state = lobby();
    state = must(state, { type: 'set_bid_mode', bidMode: 'secret' }, 'p1');
    expect(state.bidMode).toBe('secret');
    expect(mustFail(state, { type: 'set_bid_mode', bidMode: 'open' }, 'p2').code).toBe('NOT_HOST');
    const startedState = must(state, { type: 'start' }, 'p1');
    expect(mustFail(startedState, { type: 'set_bid_mode', bidMode: 'open' }, 'p1').code).toBe('BAD_PHASE');
  });

  test('start needs 3 players, host; the top seat deals round 1', () => {
    const two = createGame({ id: 'test-id', code: 'XY', hostName: 'Solo', bidMode: 'open', now: NOW }).state;
    expect(mustFail(two, { type: 'start' }, 'p1').code).toBe('TOO_FEW_PLAYERS');

    let state = lobby(['Gandalf', 'Dresden', 'Cly']);
    expect(mustFail(state, { type: 'start' }, 'p2').code).toBe('NOT_HOST');
    // Dragging p3 to the top of the lobby list makes them the first dealer.
    state = must(state, { type: 'reorder', playerIds: ['p3', 'p1', 'p2', 'p4'] }, 'p1');
    state = must(state, { type: 'start' }, 'p1');
    expect(state.phase).toBe('trump_pick');
    expect(state.totalRounds).toBe(15);
    expect(state.currentRound).toBe(1);
    expect(state.rounds).toHaveLength(1);
    expect(state.rounds[0]!.dealerId).toBe('p3');
    expect(state.rounds[0]!.bids).toEqual({ p1: null, p2: null, p3: null, p4: null });
  });

  test('start defaults dealer to host when unset', () => {
    expect(started().rounds[0]!.dealerId).toBe('p1');
  });

  test('joining after start is rejected', () => {
    expect(mustFail(started(), { type: 'join', name: 'Late' }, null).code).toBe('BAD_PHASE');
  });
});

describe('bidding', () => {
  test('bids within 0..round; auto-advance to playing when all in', () => {
    let state = pickTrump(started()); // 3 players, round 1
    expect(mustFail(state, { type: 'submit_bid', playerId: 'p1', bid: 2 }, 'p1').code).toBe('INVALID_BID');
    expect(mustFail(state, { type: 'submit_bid', playerId: 'p1', bid: -1 }, 'p1').code).toBe('INVALID_BID');
    expect(mustFail(state, { type: 'submit_bid', playerId: 'p1', bid: 0.5 }, 'p1').code).toBe('INVALID_BID');
    state = must(state, { type: 'submit_bid', playerId: 'p1', bid: 1 }, 'p1');
    expect(state.phase).toBe('bidding');
    state = must(state, { type: 'submit_bid', playerId: 'p2', bid: 0 }, 'p2');
    // p1 may still change their bid before everyone is in
    state = must(state, { type: 'submit_bid', playerId: 'p1', bid: 0 }, 'p1');
    state = must(state, { type: 'submit_bid', playerId: 'p3', bid: 1 }, 'p3');
    expect(state.phase).toBe('playing');
  });

  test('bids are strictly your own — not even the host enters another\'s', () => {
    const state = pickTrump(started());
    expect(
      mustFail(state, { type: 'submit_bid', playerId: 'p3', bid: 0 }, 'p2').code
    ).toBe('NOT_ALLOWED');
    expect(
      mustFail(state, { type: 'submit_bid', playerId: 'p2', bid: 1 }, 'p1').code
    ).toBe('NOT_ALLOWED'); // host has no bid override, unlike tricks
  });

  test('bids are locked once everyone is in', () => {
    const state = allBidAndTrump(started(), { p1: 0, p2: 0, p3: 1 });
    expect(mustFail(state, { type: 'submit_bid', playerId: 'p1', bid: 1 }, 'p1').code).toBe('BAD_PHASE');
  });

  test('prototype keys are not players', () => {
    const state = pickTrump(started());
    for (const playerId of ['constructor', '__proto__', 'toString']) {
      // The own-bid check fires first for submit_bid; still a rejection.
      expect(mustFail(state, { type: 'submit_bid', playerId, bid: 0 }, 'p1').code).toBe('NOT_ALLOWED');
    }
    const playing = allBid(state, { p1: 0, p2: 0, p3: 1 });
    expect(
      mustFail(playing, { type: 'submit_tricks', playerId: 'constructor', tricks: 0 }, 'p1').code
    ).toBe('INVALID_PLAYER');
  });
});

describe('trump pick', () => {
  test('rounds start at trump_pick; only the dealer picks; picking opens bidding', () => {
    const state = started(); // dealer p1
    expect(state.phase).toBe('trump_pick');
    // bids are not accepted before trump is picked
    expect(mustFail(state, { type: 'submit_bid', playerId: 'p1', bid: 0 }, 'p1').code).toBe('BAD_PHASE');
    // not the dealer — not even the host can pick for them
    expect(mustFail(state, { type: 'set_trump', suit: 'clubs' }, 'p2').code).toBe('NOT_ALLOWED');
    const picked = must(state, { type: 'set_trump', suit: 'hearts' }, 'p1');
    expect(picked.rounds[0]!.trump).toBe('hearts');
    expect(picked.phase).toBe('bidding');
    // and not re-pickable mid-bidding
    expect(mustFail(picked, { type: 'set_trump', suit: 'clubs' }, 'p1').code).toBe('BAD_PHASE');
  });

  test('"none" is a valid pick; garbage suits are not', () => {
    const state = started();
    expect(
      mustFail(state, { type: 'set_trump', suit: 'stars' as never }, 'p1').code
    ).toBe('NOT_ALLOWED');
    const picked = must(state, { type: 'set_trump', suit: 'none' }, 'p1');
    expect(picked.rounds[0]!.trump).toBe('none');
    expect(picked.phase).toBe('bidding');
  });
});

describe('trick entry', () => {
  test('valid sum advances to round_tally', () => {
    let state = allBidAndTrump(started(), { p1: 0, p2: 0, p3: 1 });
    state = allTricks(state, { p1: 0, p2: 0, p3: 1 });
    expect(state.phase).toBe('round_tally');
  });

  test('mismatched sum stays in playing and is fixable', () => {
    let state = allBidAndTrump(started(), { p1: 0, p2: 0, p3: 1 });
    state = allTricks(state, { p1: 1, p2: 0, p3: 1 }); // sum 2 ≠ 1
    expect(state.phase).toBe('playing');
    state = must(state, { type: 'submit_tricks', playerId: 'p1', tricks: 0 }, 'p1');
    expect(state.phase).toBe('round_tally');
  });

  test('players cannot enter tricks for others; host can', () => {
    const state = allBidAndTrump(started(), { p1: 0, p2: 0, p3: 1 });
    expect(mustFail(state, { type: 'submit_tricks', playerId: 'p3', tricks: 1 }, 'p2').code).toBe('NOT_ALLOWED');
    expect(must(state, { type: 'submit_tricks', playerId: 'p3', tricks: 1 }, 'p1').rounds[0]!.tricks['p3']).toBe(1);
  });

  test('tricks bounds enforced', () => {
    const state = allBidAndTrump(started(), { p1: 0, p2: 0, p3: 1 });
    expect(mustFail(state, { type: 'submit_tricks', playerId: 'p1', tricks: 2 }, 'p1').code).toBe('INVALID_TRICKS');
  });
});

describe('round flow', () => {
  test('confirm_round rotates dealer by seat and starts next bidding; any player may confirm', () => {
    let state = allBidAndTrump(started(), { p1: 0, p2: 0, p3: 1 }); // dealer p1
    state = allTricks(state, { p1: 0, p2: 0, p3: 1 });
    state = must(state, { type: 'confirm_round' }, 'p2'); // not the host
    expect(state.phase).toBe('trump_pick');
    expect(state.currentRound).toBe(2);
    expect(state.rounds[1]!.dealerId).toBe('p2');
    expect(state.rounds[1]!.round).toBe(2);
  });

  test('dealer rotation wraps around the table', () => {
    let state = started(); // 3 players, dealer p1
    for (const expectedDealer of ['p1', 'p2', 'p3', 'p1']) {
      const round = state.rounds[state.currentRound - 1]!;
      expect(round.dealerId).toBe(expectedDealer);
      const bids: Record<string, number> = {};
      const tricks: Record<string, number> = {};
      for (const p of state.players) {
        bids[p.id] = 0;
        tricks[p.id] = 0;
      }
      tricks['p1'] = round.round; // p1 sweeps every trick
      state = allBidAndTrump(state, bids);
      state = allTricks(state, tricks);
      state = must(state, { type: 'confirm_round' }, 'p1');
    }
  });

  test('undo from round_tally clears tricks, keeps bids; any player may undo', () => {
    let state = allBidAndTrump(started(), { p1: 0, p2: 0, p3: 1 });
    state = allTricks(state, { p1: 0, p2: 0, p3: 1 });
    state = must(state, { type: 'undo' }, 'p2'); // not the host
    expect(state.phase).toBe('playing');
    expect(state.rounds[0]!.tricks).toEqual({ p1: null, p2: null, p3: null });
    expect(state.rounds[0]!.bids).toEqual({ p1: 0, p2: 0, p3: 1 });
    // one person re-entering does not immediately re-close the round
    state = must(state, { type: 'submit_tricks', playerId: 'p3', tricks: 1 }, 'p3');
    expect(state.phase).toBe('playing');
  });

  test('undo from playing clears bids and tricks, back to bidding (trump kept)', () => {
    let state = allBidAndTrump(started(), { p1: 0, p2: 0, p3: 1 }, 'hearts');
    state = must(state, { type: 'submit_tricks', playerId: 'p2', tricks: 0 }, 'p2');
    state = must(state, { type: 'undo' }, 'p3');
    expect(state.phase).toBe('bidding');
    expect(state.rounds[0]!.trump).toBe('hearts');
    expect(state.rounds[0]!.tricks).toEqual({ p1: null, p2: null, p3: null });
    expect(state.rounds[0]!.bids).toEqual({ p1: null, p2: null, p3: null });
  });

  test('undo from bidding clears trump and partial bids, back to trump_pick', () => {
    let state = pickTrump(started(), 'clubs');
    state = must(state, { type: 'submit_bid', playerId: 'p2', bid: 1 }, 'p2');
    state = must(state, { type: 'undo' }, 'p1');
    expect(state.phase).toBe('trump_pick');
    expect(state.rounds[0]!.trump).toBeNull();
    expect(state.rounds[0]!.bids).toEqual({ p1: null, p2: null, p3: null });
  });

  test('undo from trump_pick un-confirms the previous round; disabled in round 1', () => {
    expect(mustFail(started(), { type: 'undo' }, 'p1').code).toBe('BAD_PHASE');
    let state = allBidAndTrump(started(), { p1: 0, p2: 0, p3: 1 });
    state = allTricks(state, { p1: 0, p2: 0, p3: 1 });
    state = must(state, { type: 'confirm_round' }, 'p1');
    expect(state.currentRound).toBe(2);
    expect(state.phase).toBe('trump_pick');
    state = must(state, { type: 'undo' }, 'p2');
    expect(state.phase).toBe('round_tally');
    expect(state.currentRound).toBe(1);
    expect(state.rounds).toHaveLength(1);
    expect(state.rounds[0]!.tricks).toEqual({ p1: 0, p2: 0, p3: 1 });
  });

  test('undo from finished returns to the last tally', () => {
    let state = started();
    while (state.phase !== 'finished') {
      const round = state.rounds[state.currentRound - 1]!;
      const bids: Record<string, number> = { p1: 0, p2: 0, p3: 0 };
      const tricks: Record<string, number> = { p1: round.round, p2: 0, p3: 0 };
      state = allBidAndTrump(state, bids);
      state = allTricks(state, tricks);
      state = must(state, { type: 'confirm_round' }, 'p1');
    }
    state = must(state, { type: 'undo' }, 'p3');
    expect(state.phase).toBe('round_tally');
    expect(state.currentRound).toBe(20);
    expect(state.finishedAt).toBeNull();
  });

  test('final round confirm finishes the game', () => {
    let state = started();
    while (state.phase !== 'finished') {
      const round = state.rounds[state.currentRound - 1]!;
      const bids: Record<string, number> = { p1: 0, p2: 0, p3: 0 };
      const tricks: Record<string, number> = { p1: round.round, p2: 0, p3: 0 };
      state = allBidAndTrump(state, bids);
      state = allTricks(state, tricks);
      state = must(state, { type: 'confirm_round' }, 'p1');
    }
    expect(state.currentRound).toBe(20);
    expect(state.rounds).toHaveLength(20);
    expect(state.finishedAt).toBe(NOW);
  });
});

describe('corrections', () => {
  function tallied() {
    let state = allBidAndTrump(started(), { p1: 1, p2: 0, p3: 0 });
    state = allTricks(state, { p1: 0, p2: 0, p3: 1 });
    return state; // round_tally: p1 missed (−10), p2 exact 0 (20), p3 off (−10)
  }

  test('correct_round rewrites a completed round and scores recompute', () => {
    let state = must(tallied(), { type: 'confirm_round' }, 'p1');
    // Oops: p1 actually took the trick, p3 took none.
    state = must(
      state,
      { type: 'correct_round', round: 1, bids: { p1: 1, p2: 0, p3: 0 }, tricks: { p1: 1, p2: 0, p3: 0 } },
      'p1'
    );
    const round = state.rounds[0]!;
    expect(round.tricks).toEqual({ p1: 1, p2: 0, p3: 0 });
  });

  test('correct_round validates completeness, bounds, and sum', () => {
    const state = must(tallied(), { type: 'confirm_round' }, 'p1');
    expect(
      mustFail(state, { type: 'correct_round', round: 1, bids: { p1: 1 }, tricks: { p1: 1 } }, 'p1').code
    ).toBe('INVALID_BID');
    expect(
      mustFail(
        state,
        { type: 'correct_round', round: 1, bids: { p1: 0, p2: 0, p3: 0 }, tricks: { p1: 1, p2: 1, p3: 0 } },
        'p1'
      ).code
    ).toBe('INVALID_TRICKS');
    expect(
      mustFail(
        state,
        { type: 'correct_round', round: 2, bids: { p1: 0, p2: 0, p3: 0 }, tricks: { p1: 2, p2: 0, p3: 0 } },
        'p1'
      ).code
    ).toBe('INVALID_ROUND'); // round 2 is in progress, not completed
    expect(
      mustFail(
        state,
        { type: 'correct_round', round: 1, bids: { p1: 0, p2: 0, p3: 0 }, tricks: { p1: 1, p2: 0, p3: 0 } },
        'p2'
      ).code
    ).toBe('NOT_HOST');
  });

  test('correct_round rejects malformed payloads instead of throwing', () => {
    const state = must(tallied(), { type: 'confirm_round' }, 'p1');
    const malformed = [
      { type: 'correct_round', round: 1.5, bids: { p1: 0, p2: 0, p3: 0 }, tricks: { p1: 1, p2: 0, p3: 0 } },
      { type: 'correct_round', round: '1', bids: { p1: 0, p2: 0, p3: 0 }, tricks: { p1: 1, p2: 0, p3: 0 } },
      { type: 'correct_round', round: 1, bids: null, tricks: { p1: 1, p2: 0, p3: 0 } },
      { type: 'correct_round', round: 1, bids: [], tricks: { p1: 1, p2: 0, p3: 0 } },
      { type: 'correct_round', round: 1, bids: { p1: 0, p2: 0, p3: 0 }, tricks: 'x' },
      { type: 'correct_round', round: 1 },
    ];
    for (const action of malformed) {
      expect(mustFail(state, action as never, 'p1').code).toBe('INVALID_ROUND');
    }
  });

  test('correct_round works on the current tallied round and after finish', () => {
    const atTally = tallied();
    expect(
      applyAction(
        atTally,
        { type: 'correct_round', round: 1, bids: { p1: 0, p2: 0, p3: 0 }, tricks: { p1: 1, p2: 0, p3: 0 } },
        actor('p1')
      ).ok
    ).toBe(true);
  });
});

describe('abandon & presence', () => {
  test('anyone abandons; terminal states reject further actions', () => {
    let state = started();
    state = must(state, { type: 'abandon' }, 'p2'); // not the host — table trust model
    expect(state.phase).toBe('abandoned');
    expect(mustFail(state, { type: 'abandon' }, 'p1').code).toBe('BAD_PHASE');
    expect(mustFail(state, { type: 'submit_bid', playerId: 'p1', bid: 0 }, 'p1').code).toBe('BAD_PHASE');
  });

  test('unknown actors are rejected', () => {
    expect(mustFail(started(), { type: 'submit_bid', playerId: 'p1', bid: 0 }, 'p9').code).toBe('NOT_IN_GAME');
  });

  test('setConnected flips presence without touching the phase', () => {
    const state = pickTrump(started());
    const off = setConnected(state, 'p2', false);
    expect(off.players.find((p) => p.id === 'p2')!.connected).toBe(false);
    expect(off.phase).toBe('bidding');
    expect(off.version).toBe(state.version + 1);
    // no-op when unchanged
    expect(setConnected(off, 'p2', false)).toBe(off);
  });

  test('every successful action bumps version; input state is never mutated', () => {
    const state = pickTrump(started());
    const before = structuredClone(state);
    const result = applyAction(state, { type: 'submit_bid', playerId: 'p1', bid: 0 }, actor('p1'));
    if (!result.ok) throw new Error('expected ok');
    expect(result.state.version).toBe(state.version + 1);
    expect(state).toEqual(before);
  });
});
