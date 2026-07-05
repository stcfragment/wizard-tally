import type { GameState, RoundState } from './types.ts';

/** Exact bid → 20 + 10 per trick; miss → −10 per trick over/under. */
export function scoreForBid(bid: number, tricks: number): number {
  return bid === tricks ? 20 + 10 * tricks : -10 * Math.abs(bid - tricks);
}

/**
 * A round counts toward the score once its data is final: any round before the
 * current one, or the current one when the game has reached its tally (or ended).
 */
export function isRoundScored(state: GameState, roundIndex: number): boolean {
  const roundNo = roundIndex + 1;
  if (roundNo < state.currentRound) return true;
  return (
    roundNo === state.currentRound &&
    (state.phase === 'round_tally' || state.phase === 'finished')
  );
}

/** Per-player score for one completed round. All bids/tricks must be non-null. */
export function scoresForRound(round: RoundState): Record<string, number> {
  const scores: Record<string, number> = {};
  for (const [playerId, bid] of Object.entries(round.bids)) {
    const tricks = round.tricks[playerId];
    if (bid === null || tricks === null || tricks === undefined) continue;
    scores[playerId] = scoreForBid(bid, tricks);
  }
  return scores;
}

/** Aligned with state.rounds; null for rounds not yet scored. */
export function roundScores(state: GameState): Array<Record<string, number> | null> {
  return state.rounds.map((round, i) =>
    isRoundScored(state, i) ? scoresForRound(round) : null
  );
}

export function cumulativeTotals(state: GameState): Record<string, number> {
  const totals: Record<string, number> = {};
  for (const player of state.players) totals[player.id] = 0;
  for (const scores of roundScores(state)) {
    if (!scores) continue;
    for (const [playerId, score] of Object.entries(scores)) {
      totals[playerId] = (totals[playerId] ?? 0) + score;
    }
  }
  return totals;
}
