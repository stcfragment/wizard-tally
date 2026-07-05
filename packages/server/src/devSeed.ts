import type { GameAction, GameState, Suit } from '@wizard/shared';
import { applyAction, createGame } from '@wizard/shared';
import { generatedAvatar } from './auth.ts';
import type { GameStore, PersistedGame } from './store/GameStore.ts';

/**
 * Deterministic demo data for local development and screenshots.
 *
 * `SEED_DEMO=1 bun run dev` populates the store at boot (dev only) with:
 *  - a dozen finished 4-player games spread over the past two years
 *    (history list, personal stats, group stats all light up),
 *  - one showcase finished game at a stable permalink, and
 *  - one game paused mid-bidding in round 7 at a stable room code.
 *
 * What's served at boot is `demo-fixture.json` — a frozen snapshot, so
 * screenshots stay pixel-identical no matter how the reducer, scoring, or
 * PRNG evolve later. The generator below (real reducer + fixed-seed PRNG)
 * is the tool that MAKES the fixture: `bun run fixture` regenerates it after
 * deliberate changes (new demo storyline, changed GameState shape), then
 * `bun run screenshots` refreshes the README images. If a state-shape change
 * makes the old fixture unloadable, the devSeed test fails — regenerate
 * consciously rather than silently.
 */

/** The frozen "now" the fixture was generated against (dates in shots stay put). */
export const FIXTURE_NOW = Date.UTC(2026, 6, 5, 15, 0, 0); // 2026-07-05

export const DEMO_PLAYERS = ['Merlin', 'Gandalf', 'Dresden', 'Sabrina'] as const;
type DemoName = (typeof DEMO_PLAYERS)[number];

/** Guest tokens the harness (or you, via localStorage `wizard:token`) can use. */
// The -21 suffix isn't random: these tokens hash (with their guest: prefix)
// to well-spread avatar hues — rust, indigo, teal, olive — so the demo
// shows off same-name differentiation.
export const DEMO_TOKENS: Record<DemoName, string> = {
  Merlin: 'demo-merlin-21',
  Gandalf: 'demo-gandalf-21',
  Dresden: 'demo-dresden-21',
  Sabrina: 'demo-sabrina-21',
};

export const DEMO_MIDGAME_CODE = 'DEMO';
export const DEMO_LOBBY_CODE = 'LOBY';
export const DEMO_FINISHED_ID = '00000000-0000-4000-8000-00000000ff01';

/** Deterministic PRNG (mulberry32) so every boot produces identical games. */
class Rng {
  constructor(private s: number) {}
  next(n: number): number {
    this.s = (this.s + 0x6d2b79f5) | 0;
    let t = Math.imul(this.s ^ (this.s >>> 15), 1 | this.s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) % n;
  }
}

function must(state: GameState, action: GameAction, playerId: string | null, now: number): GameState {
  const result = applyAction(state, action, { playerId, now });
  if (!result.ok) {
    throw new Error(`devSeed: ${action.type} failed: ${result.error.code} ${result.error.message}`);
  }
  return result.state;
}

const SUITS: Suit[] = ['hearts', 'spades', 'diamonds', 'clubs'];

interface BuiltGame {
  state: GameState;
  /** playerId by name. */
  ids: Record<DemoName, string>;
}

function newGame(id: string, code: string, now: number): BuiltGame {
  let { state } = createGame({ id, code, hostName: 'Merlin', bidMode: 'secret', now });
  for (const name of DEMO_PLAYERS.slice(1)) {
    state = must(state, { type: 'join', name }, null, now);
  }
  const ids = Object.fromEntries(
    state.players.map((p) => [p.name as DemoName, p.id])
  ) as Record<DemoName, string>;
  state = must(state, { type: 'start' }, ids.Merlin, now);
  // Real product behavior: guests get identity-keyed letter avatars.
  for (const p of state.players) {
    p.avatarUrl = generatedAvatar(`guest:${DEMO_TOKENS[p.name as DemoName]}`, p.name);
  }
  return { state, ids };
}

/**
 * Play `rounds` complete rounds. Tricks are dealt out first, then each
 * player's bid lands on or near their actual take (mostly exact, sometimes
 * off by one) — the same shape real scoreboards have, so demo stats look
 * plausible instead of pathological.
 */
function playRounds(g: BuiltGame, rounds: number, rng: Rng, now: number): void {
  const players = Object.values(g.ids);
  for (let r = 1; r <= rounds; r++) {
    const round = g.state.rounds[g.state.currentRound - 1]!;
    if (g.state.phase === 'trump_pick') {
      g.state = must(g.state, { type: 'set_trump', suit: SUITS[rng.next(4)]! }, round.dealerId, now);
    }
    const tricks: Record<string, number> = Object.fromEntries(players.map((id) => [id, 0]));
    for (let t = 0; t < r; t++) tricks[players[rng.next(players.length)]!]! += 1;
    for (const id of players) {
      const took = tricks[id]!;
      const roll = rng.next(10);
      const bid = Math.min(r, roll < 5 ? took : Math.max(0, took + (roll < 8 ? 1 : -1)));
      g.state = must(g.state, { type: 'submit_bid', playerId: id, bid }, id, now);
    }
    for (const id of players) {
      g.state = must(g.state, { type: 'submit_tricks', playerId: id, tricks: tricks[id]! }, id, now);
    }
    g.state = must(g.state, { type: 'confirm_round' }, g.ids.Merlin, now);
  }
}

function persisted(g: BuiltGame): PersistedGame {
  const tokens = Object.fromEntries(
    DEMO_PLAYERS.map((name) => [`guest:${DEMO_TOKENS[name]}`, g.ids[name]])
  );
  return { state: g.state, tokens, updatedAt: g.state.finishedAt ?? g.state.createdAt };
}

const DAY = 86_400_000;

export function buildDemoData(now: number): PersistedGame[] {
  const games: PersistedGame[] = [];

  // A dozen finished games over the past ~2 years (varied winners/scores).
  for (let i = 0; i < 12; i++) {
    const when = now - (14 + Math.round(i * 57.5)) * DAY; // newest ~2 weeks ago
    const g = newGame(
      `00000000-0000-4000-8000-0000000000${String(i).padStart(2, '0')}`,
      `HS${String(i).padStart(2, '0')}`,
      when
    );
    playRounds(g, 15, new Rng(1000 + i * 77), when);
    games.push(persisted(g));
  }

  // The showcase finished game — newest, stable permalink for screenshots.
  const fin = newGame(DEMO_FINISHED_ID, 'WZRD', now - 3 * DAY);
  playRounds(fin, 15, new Rng(41), now - 3 * DAY);
  games.push(persisted(fin));

  // The live game: 6 rounds tallied, round 7 mid-bidding. Gandalf and
  // Sabrina have bid; Merlin and Dresden haven't — every screenshot is
  // "Merlin's phone", so his seat must still show the numpad.
  const mid = newGame('00000000-0000-4000-8000-00000000dead', DEMO_MIDGAME_CODE, now);
  const rng = new Rng(7);
  playRounds(mid, 6, rng, now);
  const round7 = mid.state.rounds[6]!;
  mid.state = must(mid.state, { type: 'set_trump', suit: 'spades' }, round7.dealerId, now);
  for (const name of ['Gandalf', 'Sabrina'] as const) {
    mid.state = must(
      mid.state,
      { type: 'submit_bid', playerId: mid.ids[name], bid: 2 },
      mid.ids[name],
      now
    );
  }
  games.push(persisted(mid));

  // A just-created lobby, host only — the "right after tapping Create game"
  // screenshot (room code, empty seats, bid-reveal choice, start button).
  const { state: lobby } = createGame({
    id: '00000000-0000-4000-8000-00000000cafe',
    code: DEMO_LOBBY_CODE,
    hostName: 'Merlin',
    bidMode: 'open',
    now,
  });
  lobby.players[0]!.avatarUrl = generatedAvatar(`guest:${DEMO_TOKENS.Merlin}`, 'Merlin');
  games.push({
    state: lobby,
    tokens: { [`guest:${DEMO_TOKENS.Merlin}`]: lobby.players[0]!.id },
    updatedAt: now,
  });

  return games;
}

/**
 * Populate the store from the frozen fixture; boot-time hook behind
 * SEED_DEMO=1 (dev only). Stores stamp their own updatedAt on save, so the
 * janitor never sweeps the mid-game no matter how old the fixture is —
 * only the in-game dates (createdAt/finishedAt) stay frozen.
 */
export async function seedDemo(store: GameStore): Promise<{
  midgameCode: string;
  finishedId: string;
}> {
  // Runtime file read (not a static import) so the bundler doesn't inline
  // 88 KB of demo JSON into the production bundle. Dev always runs from
  // source, where the path resolves; production never calls this.
  const fixture = (await Bun.file(
    `${import.meta.dir}/demo-fixture.json`
  ).json()) as PersistedGame[];
  await store.init();
  for (const game of fixture) await store.save(game);
  return { midgameCode: DEMO_MIDGAME_CODE, finishedId: DEMO_FINISHED_ID };
}
