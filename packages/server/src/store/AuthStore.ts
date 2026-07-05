export interface AuthUser {
  sub: string;
  name: string;
  givenName: string | null;
  picture: string | null;
  email: string | null;
}

export interface AuthStore {
  init(): Promise<void>;
  /** Returns true when this sub was never seen before (a sign-up). */
  upsertUser(user: AuthUser, now: number): Promise<boolean>;
  createSession(tokenHash: string, sub: string, now: number, expiresAt: number): Promise<void>;
  /** The user (+ session expiry) for a live session, or null if unknown/expired. */
  sessionUser(tokenHash: string, now: number): Promise<{ user: AuthUser; expiresAt: number } | null>;
  touchSession(tokenHash: string, expiresAt: number): Promise<void>;
  deleteSession(tokenHash: string): Promise<void>;
  deleteExpired(now: number): Promise<void>;
}
