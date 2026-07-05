import type { Suit } from './types.ts';

export const MIN_PLAYERS = 3;
export const MAX_PLAYERS = 6;
export const DECK_SIZE = 60;
export const MAX_NAME_LENGTH = 20;

export const SUITS: readonly Suit[] = ['spades', 'hearts', 'diamonds', 'clubs', 'none'];

/** C0/C1 controls, zero-width & bidi-override format chars, line/paragraph separators. */
export const FORBIDDEN_NAME_CHARS =
  /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/;

/** One rule for player names, shared by the reducer and the server's create path. */
export function validPlayerName(name: string): boolean {
  const trimmed = name.trim();
  return (
    trimmed.length > 0 && trimmed.length <= MAX_NAME_LENGTH && !FORBIDDEN_NAME_CHARS.test(trimmed)
  );
}

/** 3p→20, 4p→15, 5p→12, 6p→10 */
export function roundsForPlayers(playerCount: number): number {
  return Math.floor(DECK_SIZE / playerCount);
}
