import type { AuthStore, AuthUser } from './AuthStore.ts';

export class MemoryAuthStore implements AuthStore {
  private users = new Map<string, AuthUser>();
  private sessions = new Map<string, { sub: string; expiresAt: number }>();

  async init(): Promise<void> {}

  async upsertUser(user: AuthUser): Promise<boolean> {
    const existed = this.users.has(user.sub);
    this.users.set(user.sub, { ...user });
    return !existed;
  }

  async createSession(tokenHash: string, sub: string, _now: number, expiresAt: number): Promise<void> {
    this.sessions.set(tokenHash, { sub, expiresAt });
  }

  async sessionUser(
    tokenHash: string,
    now: number
  ): Promise<{ user: AuthUser; expiresAt: number } | null> {
    const session = this.sessions.get(tokenHash);
    if (!session || session.expiresAt <= now) return null;
    const user = this.users.get(session.sub);
    return user ? { user, expiresAt: session.expiresAt } : null;
  }

  async touchSession(tokenHash: string, expiresAt: number): Promise<void> {
    const session = this.sessions.get(tokenHash);
    if (session) session.expiresAt = expiresAt;
  }

  async deleteSession(tokenHash: string): Promise<void> {
    this.sessions.delete(tokenHash);
  }

  async deleteExpired(now: number): Promise<void> {
    for (const [hash, s] of this.sessions) {
      if (s.expiresAt <= now) this.sessions.delete(hash);
    }
  }
}
