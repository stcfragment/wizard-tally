import { describe, expect, test } from 'bun:test';
import { roundsForPlayers, scoreForBid } from '../src/index.ts';

describe('scoreForBid', () => {
  const cases: Array<[bid: number, tricks: number, expected: number]> = [
    [0, 0, 20],
    [1, 1, 30],
    [3, 3, 50],
    [5, 5, 70],
    [0, 1, -10],
    [1, 0, -10],
    [2, 5, -30],
    [5, 2, -30],
    [0, 6, -60],
  ];
  test.each(cases)('bid %i, took %i → %i', (bid, tricks, expected) => {
    expect(scoreForBid(bid, tricks)).toBe(expected);
  });
});

describe('roundsForPlayers', () => {
  test.each([
    [3, 20],
    [4, 15],
    [5, 12],
    [6, 10],
  ])('%i players → %i rounds', (players, rounds) => {
    expect(roundsForPlayers(players)).toBe(rounds);
  });
});
