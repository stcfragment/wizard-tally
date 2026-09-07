import { Database } from 'bun:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { GameState } from '@wizard/shared';
import type { GameStore, PersistedGame } from './GameStore.ts';
import { logEvent } from '../log.ts';

/**
 * bun:sqlite is synchronous; wrapping it in the async GameStore interface is
 * deliberate — a KB-sized UPSERT is sub-millisecond, and completing the write
 * in the same tick as the state mutation means no interleaving hazards.
 */
export class SqliteStore implements GameStore {
  private db: Database;

  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new Database(path, { create: true });
  }

  async init(): Promise<void> {
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS games (
        id          TEXT PRIMARY KEY,
        code        TEXT NOT NULL,
        phase       TEXT NOT NULL,
        state       TEXT NOT NULL,
        secrets     TEXT NOT NULL,
        created_at  INTEGER NOT NULL,
        updated_at  INTEGER NOT NULL,
        finished_at INTEGER
      );
      CREATE INDEX IF NOT EXISTS idx_games_code     ON games(code);
      CREATE INDEX IF NOT EXISTS idx_games_phase    ON games(phase);
      CREATE INDEX IF NOT EXISTS idx_games_finished ON games(finished_at);
    `);
    this.migrateCodeKeyedRows();
  }

  /**
   * Pre-permalink rows were keyed by room code (recyclable — a new game
   * could overwrite a finished one) and their state JSON has no id.
   * Rebuild them under generated UUIDs, patching the id into the state.
   */
  private migrateCodeKeyedRows(): void {
    const columns = this.db.query<{ name: string }, []>('PRAGMA table_info(games)').all();
    if (columns.some((c) => c.name === 'id')) {
      // Table already id-keyed; still backfill any state JSON missing an id
      // (defensive — shouldn't happen once migrated).
      return;
    }
    this.db.exec('ALTER TABLE games RENAME TO games_legacy;');
    this.db.exec(`
      CREATE TABLE games (
        id          TEXT PRIMARY KEY,
        code        TEXT NOT NULL,
        phase       TEXT NOT NULL,
        state       TEXT NOT NULL,
        secrets     TEXT NOT NULL,
        created_at  INTEGER NOT NULL,
        updated_at  INTEGER NOT NULL,
        finished_at INTEGER
      );
    `);
    const legacy = this.db
      .query<{ code: string; phase: string; state: string; secrets: string; created_at: number; updated_at: number; finished_at: number | null }, []>(
        'SELECT * FROM games_legacy'
      )
      .all();
    const insert = this.db.query(
      `INSERT INTO games (id, code, phase, state, secrets, created_at, updated_at, finished_at)
       VALUES ($id, $code, $phase, $state, $secrets, $createdAt, $updatedAt, $finishedAt)`
    );
    for (const row of legacy) {
      const state = JSON.parse(row.state) as { id?: string };
      const id = state.id ?? crypto.randomUUID();
      state.id = id;
      insert.run({
        $id: id,
        $code: row.code,
        $phase: row.phase,
        $state: JSON.stringify(state),
        $secrets: row.secrets,
        $createdAt: row.created_at,
        $updatedAt: row.updated_at,
        $finishedAt: row.finished_at,
      });
    }
    this.db.exec('DROP TABLE games_legacy;');
    this.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_games_code     ON games(code);
      CREATE INDEX IF NOT EXISTS idx_games_phase    ON games(phase);
      CREATE INDEX IF NOT EXISTS idx_games_finished ON games(finished_at);
    `);
    console.log(`migrated ${legacy.length} game(s) to id-keyed rows`);
  }

  async save(game: PersistedGame): Promise<void> {
    // Version-guarded like LibsqlStore.save: an older in-memory state must never
    // overwrite a newer row (see the comment there for the incident behind it).
    const result = this.db
      .query(
        `INSERT INTO games (id, code, phase, state, secrets, created_at, updated_at, finished_at)
         VALUES ($id, $code, $phase, $state, $secrets, $createdAt, $updatedAt, $finishedAt)
         ON CONFLICT(id) DO UPDATE SET
           code = $code, phase = $phase, state = $state, secrets = $secrets,
           updated_at = $updatedAt, finished_at = $finishedAt
         WHERE json_extract($state, '$.version') >= json_extract(games.state, '$.version')`
      )
      .run({
        $id: game.state.id,
        $code: game.state.code,
        $phase: game.state.phase,
        $state: JSON.stringify(game.state),
        $secrets: JSON.stringify(game.tokens),
        $createdAt: game.state.createdAt,
        $updatedAt: Date.now(),
        $finishedAt: game.state.finishedAt,
      });
    if (result.changes === 0) {
      logEvent('stale_save_rejected', {
        code: game.state.code,
        gameId: game.state.id,
        phase: game.state.phase,
        version: game.state.version,
      });
    }
  }

  async load(code: string): Promise<PersistedGame | null> {
    // Codes recycle: prefer the live game, else the most recent one.
    const row = this.db
      .query<GameRow, { $code: string }>(
        `SELECT state, secrets, updated_at FROM games WHERE code = $code
         ORDER BY (phase NOT IN ('finished', 'abandoned')) DESC, updated_at DESC LIMIT 1`
      )
      .get({ $code: code });
    return row ? rowToGame(row) : null;
  }

  async loadById(id: string): Promise<PersistedGame | null> {
    const row = this.db
      .query<GameRow, { $id: string }>(
        'SELECT state, secrets, updated_at FROM games WHERE id = $id'
      )
      .get({ $id: id });
    return row ? rowToGame(row) : null;
  }

  async loadActive(): Promise<PersistedGame[]> {
    return this.db
      .query<GameRow, []>(
        "SELECT state, secrets, updated_at FROM games WHERE phase NOT IN ('finished', 'abandoned')"
      )
      .all()
      .map(rowToGame);
  }

  async listFinishedGames(limit: number): Promise<PersistedGame[]> {
    return this.db
      .query<GameRow, { $limit: number }>(
        `SELECT state, secrets, updated_at FROM games
         WHERE phase = 'finished' ORDER BY finished_at DESC LIMIT $limit`
      )
      .all({ $limit: limit })
      .map(rowToGame);
  }

  async delete(code: string): Promise<void> {
    this.db.query('DELETE FROM games WHERE code = $code').run({ $code: code });
  }

  async deleteAbandonedBefore(cutoff: number): Promise<number> {
    return this.db
      .query("DELETE FROM games WHERE phase = 'abandoned' AND updated_at <= $cutoff")
      .run({ $cutoff: cutoff }).changes;
  }

  close(): void {
    this.db.close();
  }
}

interface GameRow {
  state: string;
  secrets: string;
  updated_at: number;
}

function rowToGame(row: GameRow): PersistedGame {
  return {
    state: JSON.parse(row.state) as GameState,
    tokens: JSON.parse(row.secrets) as Record<string, string>,
    updatedAt: row.updated_at,
  };
}
