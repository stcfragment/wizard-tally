import type { Actor, ApplyResult, BidMode, GameAction, GameState, Suit } from '../src/index.ts';
import { applyAction, createGame } from '../src/index.ts';

export const NOW = 1_700_000_000_000;

export function actor(playerId: string | null): Actor {
  return { playerId, now: NOW };
}

/** Apply an action that must succeed; throws with the error message otherwise. */
export function must(state: GameState, action: GameAction, playerId: string | null): GameState {
  const result = applyAction(state, action, actor(playerId));
  if (!result.ok) {
    throw new Error(`expected ok for ${action.type}: ${result.error.code} ${result.error.message}`);
  }
  return result.state;
}

export function mustFail(
  state: GameState,
  action: GameAction,
  playerId: string | null
): Extract<ApplyResult, { ok: false }>['error'] {
  const result = applyAction(state, action, actor(playerId));
  if (result.ok) throw new Error(`expected failure for ${action.type}`);
  return result.error;
}

/** Lobby with `names.length` players; host is p1 ("Merlin"). */
export function lobby(names: string[] = ['Gandalf', 'Dresden'], bidMode: BidMode = 'open'): GameState {
  let { state } = createGame({ id: 'test-id', code: 'TEST', hostName: 'Merlin', bidMode, now: NOW });
  for (const name of names) state = must(state, { type: 'join', name }, null);
  return state;
}

/** A started game (phase trump_pick, round 1) with host + names, host dealing. */
export function started(names: string[] = ['Gandalf', 'Dresden'], bidMode: BidMode = 'open'): GameState {
  return must(lobby(names, bidMode), { type: 'start' }, 'p1');
}

export function playerIds(state: GameState): string[] {
  return state.players.map((p) => p.id);
}

/** Everyone bids (phase 'bidding'); game moves to 'playing' when all are in. */
export function allBid(state: GameState, bids: Record<string, number>): GameState {
  let s = state;
  for (const [playerId, bid] of Object.entries(bids)) {
    s = must(s, { type: 'submit_bid', playerId, bid }, playerId);
  }
  return s;
}

/** Dealer picks trump (phase 'trump_pick'); game moves to 'bidding'. */
export function pickTrump(state: GameState, suit: Suit = 'spades'): GameState {
  const round = state.rounds[state.currentRound - 1]!;
  return must(state, { type: 'set_trump', suit }, round.dealerId);
}

/** Dealer picks trump (unless the round starts at bidding — the final round
 *  auto-sets no-trump), then everyone bids; game is 'playing'. */
export function allBidAndTrump(
  state: GameState,
  bids: Record<string, number>,
  suit: Suit = 'spades'
): GameState {
  const afterTrump = state.phase === 'trump_pick' ? pickTrump(state, suit) : state;
  return allBid(afterTrump, bids);
}

/** Everyone enters tricks. */
export function allTricks(state: GameState, tricks: Record<string, number>): GameState {
  let s = state;
  for (const [playerId, count] of Object.entries(tricks)) {
    s = must(s, { type: 'submit_tricks', playerId, tricks: count }, playerId);
  }
  return s;
}
