import type { GameStore, PersistedGame } from './GameStore.ts';

export class MemoryStore implements GameStore {
  private games = new Map<string, PersistedGame>(); // keyed by state.id, like sqlite

  async init(): Promise<void> {}

  async save(game: PersistedGame): Promise<void> {
    this.games.set(game.state.id, { ...structuredClone(game), updatedAt: Date.now() });
  }

  async load(code: string): Promise<PersistedGame | null> {
    let best: PersistedGame | null = null;
    for (const g of this.games.values()) {
      if (g.state.code !== code) continue;
      const live = g.state.phase !== 'finished' && g.state.phase !== 'abandoned';
      if (live) return structuredClone(g);
      if (!best || (g.updatedAt ?? 0) > (best.updatedAt ?? 0)) best = g;
    }
    return best ? structuredClone(best) : null;
  }

  async loadById(id: string): Promise<PersistedGame | null> {
    const game = this.games.get(id);
    return game ? structuredClone(game) : null;
  }

  async loadActive(): Promise<PersistedGame[]> {
    return [...this.games.values()]
      .filter((g) => g.state.phase !== 'finished' && g.state.phase !== 'abandoned')
      .map((g) => structuredClone(g));
  }

  async listFinishedGames(limit: number): Promise<PersistedGame[]> {
    return [...this.games.values()]
      .filter((g) => g.state.phase === 'finished')
      .sort((a, b) => (b.state.finishedAt ?? 0) - (a.state.finishedAt ?? 0))
      .slice(0, limit)
      .map((g) => structuredClone(g));
  }

  async delete(code: string): Promise<void> {
    for (const [id, g] of this.games) {
      if (g.state.code === code) this.games.delete(id);
    }
  }

  async deleteAbandonedBefore(cutoff: number): Promise<number> {
    let deleted = 0;
    for (const [code, g] of this.games) {
      if (g.state.phase === 'abandoned' && (g.updatedAt ?? 0) <= cutoff) {
        this.games.delete(code);
        deleted += 1;
      }
    }
    return deleted;
  }
}
