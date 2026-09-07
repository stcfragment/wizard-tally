import type { GameState } from '@wizard/shared';
import type { AuthStore, AuthUser } from './AuthStore.ts';
import type { GameStore, PersistedGame } from './GameStore.ts';
import { logEvent } from '../log.ts';

/**
 * The slice of @libsql/client we use — injected so tests can supply an
 * adapter over bun:sqlite (same SQL dialect) without a Turso server.
 */
export interface LibsqlClientLike {
  execute(stmt: { sql: string; args: Array<string | number | null> }): Promise<{
    rows: Array<Record<string, unknown>>;
    rowsAffected: number;
  }>;
  executeMultiple(sql: string): Promise<void>;
}

/**
 * Turso/libSQL twin of SqliteStore for Cloud Run, where the local filesystem
 * is ephemeral. Same schema and SQL dialect; writes are awaited network
 * round-trips instead of sync file I/O — the GameStore interface was async
 * from day one for exactly this.
 *
 * No legacy-row migration here: a Turso database starts empty and is seeded
 * from an id-keyed dump of the local SQLite file (see docs/cloud-run.md).
 */
export class LibsqlStore implements GameStore {
  constructor(private client: LibsqlClientLike) {}

  async init(): Promise<void> {
    await this.client.executeMultiple(`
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
  }

  async save(game: PersistedGame): Promise<void> {
    // Version-guarded upsert: never let an older state overwrite a newer one.
    // Cloud Run keeps a superseded revision's instance alive while its SSE
    // streams are open, and that instance still persists on presence changes
    // — with a stale in-memory game. Unguarded, one such write rolled a
    // finished game back to round 8. GameState.version is bumped by every
    // action and presence flip, so a stale writer always carries a lower
    // number and its UPDATE is a no-op (rowsAffected 0, logged below).
    const result = await this.client.execute({
      sql: `INSERT INTO games (id, code, phase, state, secrets, created_at, updated_at, finished_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              code = excluded.code, phase = excluded.phase, state = excluded.state,
              secrets = excluded.secrets, updated_at = excluded.updated_at,
              finished_at = excluded.finished_at
            WHERE json_extract(excluded.state, '$.version') >= json_extract(games.state, '$.version')`,
      args: [
        game.state.id,
        game.state.code,
        game.state.phase,
        JSON.stringify(game.state),
        JSON.stringify(game.tokens),
        game.state.createdAt,
        Date.now(),
        game.state.finishedAt,
      ],
    });
    if (result.rowsAffected === 0) {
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
    const { rows } = await this.client.execute({
      sql: `SELECT state, secrets, updated_at FROM games WHERE code = ?
            ORDER BY (phase NOT IN ('finished', 'abandoned')) DESC, updated_at DESC LIMIT 1`,
      args: [code],
    });
    return rows[0] ? rowToGame(rows[0]) : null;
  }

  async loadById(id: string): Promise<PersistedGame | null> {
    const { rows } = await this.client.execute({
      sql: 'SELECT state, secrets, updated_at FROM games WHERE id = ?',
      args: [id],
    });
    return rows[0] ? rowToGame(rows[0]) : null;
  }

  async loadActive(): Promise<PersistedGame[]> {
    const { rows } = await this.client.execute({
      sql: "SELECT state, secrets, updated_at FROM games WHERE phase NOT IN ('finished', 'abandoned')",
      args: [],
    });
    return rows.map(rowToGame);
  }

  async listFinishedGames(limit: number): Promise<PersistedGame[]> {
    const { rows } = await this.client.execute({
      sql: `SELECT state, secrets, updated_at FROM games
            WHERE phase = 'finished' ORDER BY finished_at DESC LIMIT ?`,
      args: [limit],
    });
    return rows.map(rowToGame);
  }

  async delete(code: string): Promise<void> {
    await this.client.execute({ sql: 'DELETE FROM games WHERE code = ?', args: [code] });
  }

  async deleteAbandonedBefore(cutoff: number): Promise<number> {
    const { rowsAffected } = await this.client.execute({
      sql: "DELETE FROM games WHERE phase = 'abandoned' AND updated_at <= ?",
      args: [cutoff],
    });
    return rowsAffected;
  }
}

function rowToGame(row: Record<string, unknown>): PersistedGame {
  return {
    state: JSON.parse(row.state as string) as GameState,
    tokens: JSON.parse(row.secrets as string) as Record<string, string>,
    updatedAt: Number(row.updated_at),
  };
}

/** Turso/libSQL twin of SqliteAuthStore; shares the client with LibsqlStore. */
export class LibsqlAuthStore implements AuthStore {
  constructor(private client: LibsqlClientLike) {}

  async init(): Promise<void> {
    await this.client.executeMultiple(`
      CREATE TABLE IF NOT EXISTS users (
        sub        TEXT PRIMARY KEY,
        name       TEXT NOT NULL,
        given_name TEXT,
        picture    TEXT,
        email      TEXT,
        created_at INTEGER NOT NULL,
        last_login INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY,
        sub        TEXT NOT NULL REFERENCES users(sub),
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);
    `);
    await this.deleteExpired(Date.now());
  }

  async upsertUser(user: AuthUser, now: number): Promise<boolean> {
    const { rows } = await this.client.execute({
      sql: 'SELECT 1 AS x FROM users WHERE sub = ?',
      args: [user.sub],
    });
    await this.client.execute({
      sql: `INSERT INTO users (sub, name, given_name, picture, email, created_at, last_login)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(sub) DO UPDATE SET
              name = excluded.name, given_name = excluded.given_name,
              picture = excluded.picture, email = excluded.email,
              last_login = excluded.last_login`,
      args: [user.sub, user.name, user.givenName, user.picture, user.email, now, now],
    });
    return rows.length === 0;
  }

  async createSession(tokenHash: string, sub: string, now: number, expiresAt: number): Promise<void> {
    await this.client.execute({
      sql: `INSERT INTO sessions (token_hash, sub, created_at, expires_at) VALUES (?, ?, ?, ?)`,
      args: [tokenHash, sub, now, expiresAt],
    });
  }

  async sessionUser(
    tokenHash: string,
    now: number
  ): Promise<{ user: AuthUser; expiresAt: number } | null> {
    const { rows } = await this.client.execute({
      sql: `SELECT u.sub, u.name, u.given_name, u.picture, u.email, s.expires_at
            FROM sessions s JOIN users u ON u.sub = s.sub
            WHERE s.token_hash = ? AND s.expires_at > ?`,
      args: [tokenHash, now],
    });
    const row = rows[0];
    if (!row) return null;
    return {
      user: {
        sub: row.sub as string,
        name: row.name as string,
        givenName: (row.given_name as string) ?? null,
        picture: (row.picture as string) ?? null,
        email: (row.email as string) ?? null,
      },
      expiresAt: Number(row.expires_at),
    };
  }

  async touchSession(tokenHash: string, expiresAt: number): Promise<void> {
    await this.client.execute({
      sql: 'UPDATE sessions SET expires_at = ? WHERE token_hash = ?',
      args: [expiresAt, tokenHash],
    });
  }

  async deleteSession(tokenHash: string): Promise<void> {
    await this.client.execute({
      sql: 'DELETE FROM sessions WHERE token_hash = ?',
      args: [tokenHash],
    });
  }

  async deleteExpired(now: number): Promise<void> {
    await this.client.execute({
      sql: 'DELETE FROM sessions WHERE expires_at <= ?',
      args: [now],
    });
  }
}
