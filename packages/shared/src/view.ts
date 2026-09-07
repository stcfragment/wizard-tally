import { cumulativeTotals, roundScores } from './scoring.ts';
import type { BidMode, GamePhase, GameState, Player, RoundState, Suit } from './types.ts';

export interface RoundView {
  round: number;
  dealerId: string;
  trump: Suit | null;
  /** Redacted to null for other players while the round's bids are unrevealed. */
  bids: Record<string, number | null>;
  /** Who has entered a bid (always accurate, even while values are hidden). */
  hasBid: Record<string, boolean>;
  tricks: Record<string, number | null>;
}

export interface TrickMismatch {
  sum: number;
  expected: number;
}

export interface PlayerView {
  id: string;
  code: string;
  phase: GamePhase;
  bidMode: BidMode;
  players: Player[];
  /** The viewing player's id. */
  you: string;
  initialDealerId: string | null;
  totalRounds: number;
  currentRound: number;
  rounds: RoundView[];
  /** Set while everyone's tricks are in but they don't add up to the round number. */
  trickMismatch: TrickMismatch | null;
  /** Aligned with rounds; null until a round is scored. */
  roundScores: Array<Record<string, number> | null>;
  totals: Record<string, number>;
  version: number;
  finishedAt: number | null;
}

/**
 * Bids of the current round are hidden from other players while unrevealed:
 * during 'bidding' in both modes, and through 'playing' in secret mode
 * (secret-mode bids only show once the tally is reached). Past rounds are
 * always fully visible.
 */
export function bidsRevealed(phase: GamePhase, bidMode: BidMode): boolean {
  if (phase === 'trump_pick' || phase === 'bidding') return false;
  if (phase === 'playing') return bidMode === 'open';
  return true;
}

export function viewFor(state: GameState, playerId: string): PlayerView {
  const revealed = bidsRevealed(state.phase, state.bidMode);

  const rounds: RoundView[] = state.rounds.map((round, i) => {
    const isCurrent = i === state.currentRound - 1;
    const hasBid: Record<string, boolean> = {};
    const bids: Record<string, number | null> = {};
    for (const [id, bid] of Object.entries(round.bids)) {
      hasBid[id] = bid !== null;
      bids[id] = !isCurrent || revealed || id === playerId ? bid : null;
    }
    return { round: round.round, dealerId: round.dealerId, trump: round.trump, bids, hasBid, tricks: { ...round.tricks } };
  });

  return {
    id: state.id,
    code: state.code,
    phase: state.phase,
    bidMode: state.bidMode,
    players: structuredClone(state.players),
    you: playerId,
    initialDealerId: state.initialDealerId,
    totalRounds: state.totalRounds,
    currentRound: state.currentRound,
    rounds,
    trickMismatch: trickMismatch(state),
    roundScores: roundScores(state),
    totals: cumulativeTotals(state),
    version: state.version,
    finishedAt: state.finishedAt,
  };
}

function trickMismatch(state: GameState): TrickMismatch | null {
  if (state.phase !== 'playing') return null;
  const round: RoundState | undefined = state.rounds[state.currentRound - 1];
  if (!round) return null;
  const values = Object.values(round.tricks);
  if (values.some((t) => t === null)) return null;
  const sum = values.reduce((a: number, t) => a + (t as number), 0);
  return sum === round.round ? null : { sum, expected: round.round };
}

/** One row in the past-games list. */
export interface HistorySummary {
  id: string;
  code: string;
  bidMode: BidMode;
  finishedAt: number | null;
  totalRounds: number;
  /** Sorted by total, best first. */
  standings: Array<{
    name: string;
    /** The player's seat in this game (0-based) — drives letter-avatar colors. */
    seat: number;
    total: number;
    avatarUrl?: string;
    /** Tricks taken across the game. */
    tricks: number;
    /** Rounds where the bid was hit exactly. */
    exactBids: number;
    /** Rounds bid higher than tricks taken. */
    overBids: number;
    /** Rounds bid lower than tricks taken. */
    underBids: number;
    /** Rounds with recorded bid+tricks (the denominator for the bid stats). */
    rounds: number;
    /** Best and worst single-round scores (0 when no round was scored). */
    bestRound: number;
    worstRound: number;
  }>;
  /** The requesting player's name in this game (attached by the server). */
  you?: string;
}

/**
 * Competition ("Olympic", 1-2-2-4) ranking by total, best first. Tied players
 * share a rank and the following rank is skipped: two tied for first are both
 * 1 and the next player is 3 — there is no 2nd. Ties keep the incoming order
 * (seat order), which affects display position only, never the rank.
 */
export function rankByTotal<P extends { id: string }>(
  players: readonly P[],
  totals: Record<string, number>
): Array<{ player: P; rank: number }> {
  const total = (p: P) => totals[p.id] ?? 0;
  const ranked = [...players].sort((a, b) => total(b) - total(a));
  const out: Array<{ player: P; rank: number }> = [];
  ranked.forEach((player, i) => {
    const prev = out[i - 1];
    out.push({ player, rank: prev && total(player) === total(prev.player) ? prev.rank : i + 1 });
  });
  return out;
}

export function historySummary(state: GameState): HistorySummary {
  const totals = cumulativeTotals(state);
  const perRound = roundScores(state);
  const standings = [...state.players]
    .sort((a, b) => (totals[b.id] ?? 0) - (totals[a.id] ?? 0))
    .map((p) => {
      let tricks = 0;
      let exactBids = 0;
      let overBids = 0;
      let underBids = 0;
      let rounds = 0;
      let bestRound = -Infinity;
      let worstRound = Infinity;
      for (const round of state.rounds) {
        const bid = round.bids[p.id];
        const took = round.tricks[p.id];
        if (bid === null || bid === undefined || took === null || took === undefined) continue;
        rounds += 1;
        tricks += took;
        if (bid === took) exactBids += 1;
        else if (bid > took) overBids += 1;
        else underBids += 1;
      }
      for (const scores of perRound) {
        const s = scores?.[p.id];
        if (s === undefined) continue;
        bestRound = Math.max(bestRound, s);
        worstRound = Math.min(worstRound, s);
      }
      return {
        name: p.name,
        seat: p.seat,
        total: totals[p.id] ?? 0,
        ...(p.avatarUrl ? { avatarUrl: p.avatarUrl } : {}),
        tricks,
        exactBids,
        overBids,
        underBids,
        rounds,
        bestRound: bestRound === -Infinity ? 0 : bestRound,
        worstRound: worstRound === Infinity ? 0 : worstRound,
      };
    });
  return {
    id: state.id,
    code: state.code,
    bidMode: state.bidMode,
    finishedAt: state.finishedAt,
    totalRounds: state.totalRounds,
    standings,
  };
}
