import { Database } from 'bun:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { AuthStore, AuthUser } from './AuthStore.ts';

interface UserRow {
  sub: string;
  name: string;
  given_name: string | null;
  picture: string | null;
  email: string | null;
  expires_at: number;
}

/** Shares the DB file with SqliteStore — WAL makes a second handle safe. */
export class SqliteAuthStore implements AuthStore {
  private db: Database;

  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new Database(path, { create: true });
  }

  async init(): Promise<void> {
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec(`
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
    const existed = this.db
      .query('SELECT 1 AS x FROM users WHERE sub = $sub')
      .get({ $sub: user.sub });
    this.db
      .query(
        `INSERT INTO users (sub, name, given_name, picture, email, created_at, last_login)
         VALUES ($sub, $name, $givenName, $picture, $email, $now, $now)
         ON CONFLICT(sub) DO UPDATE SET
           name = $name, given_name = $givenName, picture = $picture,
           email = $email, last_login = $now`
      )
      .run({
        $sub: user.sub,
        $name: user.name,
        $givenName: user.givenName,
        $picture: user.picture,
        $email: user.email,
        $now: now,
      });
    return !existed;
  }

  async createSession(tokenHash: string, sub: string, now: number, expiresAt: number): Promise<void> {
    this.db
      .query(
        `INSERT INTO sessions (token_hash, sub, created_at, expires_at)
         VALUES ($hash, $sub, $now, $expiresAt)`
      )
      .run({ $hash: tokenHash, $sub: sub, $now: now, $expiresAt: expiresAt });
  }

  async sessionUser(
    tokenHash: string,
    now: number
  ): Promise<{ user: AuthUser; expiresAt: number } | null> {
    const row = this.db
      .query<UserRow, { $hash: string; $now: number }>(
        `SELECT u.sub, u.name, u.given_name, u.picture, u.email, s.expires_at
         FROM sessions s JOIN users u ON u.sub = s.sub
         WHERE s.token_hash = $hash AND s.expires_at > $now`
      )
      .get({ $hash: tokenHash, $now: now });
    if (!row) return null;
    return {
      user: {
        sub: row.sub,
        name: row.name,
        givenName: row.given_name,
        picture: row.picture,
        email: row.email,
      },
      expiresAt: row.expires_at,
    };
  }

  async touchSession(tokenHash: string, expiresAt: number): Promise<void> {
    this.db
      .query('UPDATE sessions SET expires_at = $expiresAt WHERE token_hash = $hash')
      .run({ $expiresAt: expiresAt, $hash: tokenHash });
  }

  async deleteSession(tokenHash: string): Promise<void> {
    this.db.query('DELETE FROM sessions WHERE token_hash = $hash').run({ $hash: tokenHash });
  }

  async deleteExpired(now: number): Promise<void> {
    this.db.query('DELETE FROM sessions WHERE expires_at <= $now').run({ $now: now });
  }

  close(): void {
    this.db.close();
  }
}
