export type Suit = 'spades' | 'hearts' | 'diamonds' | 'clubs' | 'none';

/**
 * When bids become visible to other players:
 * - 'open':   revealed once all bids are in (visible while the hand is played)
 * - 'secret': revealed only once all tricks-taken are entered (at the round tally)
 * In both modes bids are hidden while they are being entered.
 */
export type BidMode = 'secret' | 'open';

export type GamePhase =
  | 'lobby'
  | 'bidding'
  | 'trump_pick'
  | 'playing'
  | 'round_tally'
  | 'finished'
  | 'abandoned';

export interface Player {
  id: string;
  name: string;
  /** Seating order, 0-based; dealer rotates by seat. */
  seat: number;
  isHost: boolean;
  /** Presence only — the game never blocks on it. */
  connected: boolean;
  /** Google profile picture for signed-in players; set server-side, never by clients. */
  avatarUrl?: string;
}

export interface RoundState {
  /** 1-based; also the number of cards dealt and the max bid. */
  round: number;
  dealerId: string;
  /** Display only; recorded by the dealer, never affects scoring. */
  trump: Suit | null;
  bids: Record<string, number | null>;
  tricks: Record<string, number | null>;
}

export interface GameState {
  /** Permanent unguessable id — the history permalink. Codes get recycled; this never does. */
  id: string;
  code: string;
  phase: GamePhase;
  bidMode: BidMode;
  players: Player[];
  /** Monotonic counter for generating player ids (survives kicks). */
  seq: number;
  /** Chosen in the lobby; defaults to the host at start. */
  initialDealerId: string | null;
  totalRounds: number;
  /** 1-based; 0 while in the lobby. */
  currentRound: number;
  rounds: RoundState[];
  /** Incremented on every successful mutation. */
  version: number;
  createdAt: number;
  finishedAt: number | null;
}

export type ErrorCode =
  | 'BAD_PHASE'
  | 'NOT_HOST'
  | 'NOT_IN_GAME'
  | 'NOT_ALLOWED'
  | 'GAME_FULL'
  | 'NAME_TAKEN'
  | 'INVALID_NAME'
  | 'INVALID_PLAYER'
  | 'INVALID_BID'
  | 'INVALID_TRICKS'
  | 'INVALID_ROUND'
  | 'INVALID_ORDER'
  | 'TOO_FEW_PLAYERS'
  | 'BIDS_LOCKED';

export interface GameError {
  code: ErrorCode;
  message: string;
}
