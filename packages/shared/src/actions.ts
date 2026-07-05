import type { BidMode, Suit } from './types.ts';

export type GameAction =
  | { type: 'join'; name: string; avatarUrl?: string }
  | { type: 'reorder'; playerIds: string[] }
  | { type: 'kick'; playerId: string }
  | { type: 'set_bid_mode'; bidMode: BidMode }
  | { type: 'start' }
  | { type: 'submit_bid'; playerId: string; bid: number }
  | { type: 'set_trump'; suit: Suit }
  | { type: 'submit_tricks'; playerId: string; tricks: number }
  | { type: 'confirm_round' }
  | { type: 'undo' }
  | {
      type: 'correct_round';
      round: number;
      bids: Record<string, number>;
      tricks: Record<string, number>;
    }
  | { type: 'abandon' };

export type ActionType = GameAction['type'];

/** Runtime list for validating untrusted payloads before they reach the reducer. */
export const ACTION_TYPES = [
  'join',
  'reorder',
  'kick',
  'set_bid_mode',
  'start',
  'submit_bid',
  'set_trump',
  'submit_tricks',
  'confirm_round',
  'undo',
  'correct_round',
  'abandon',
] as const satisfies readonly ActionType[];
