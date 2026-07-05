import type { GameState } from '@wizard/shared';

export interface PersistedGame {
  state: GameState;
  /** token → playerId. Kept out of GameState so views can never leak it. */
  tokens: Record<string, string>;
  /** Set by the store on save; seeds the janitor's idle clock after a reboot. */
  updatedAt?: number;
}


export interface GameStore {
  init(): Promise<void>;
  /** UPSERT by state.code. */
  save(game: PersistedGame): Promise<void>;
  /** By room code; codes recycle, so this prefers the live game, else the newest. */
  load(code: string): Promise<PersistedGame | null>;
  /** By permanent game id — the history-permalink lookup. */
  loadById(id: string): Promise<PersistedGame | null>;
  /** Games whose phase is neither finished nor abandoned — reloaded at boot. */
  loadActive(): Promise<PersistedGame[]>;
  /** Newest-finished first; caller filters by identity before exposing anything. */
  listFinishedGames(limit: number): Promise<PersistedGame[]>;
  delete(code: string): Promise<void>;
  /** Janitor: purge abandoned games last touched at/before the cutoff. Returns the count. */
  deleteAbandonedBefore(cutoff: number): Promise<number>;
}
