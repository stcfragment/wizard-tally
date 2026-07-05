import { describe, expect, test } from 'bun:test';
import { AuthService } from '../src/auth.ts';
import type { CredentialVerifier } from '../src/auth.ts';
import { MemoryAuthStore } from '../src/store/memoryAuthStore.ts';
import { SqliteAuthStore } from '../src/store/sqliteAuthStore.ts';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CLAIMS = {
  sub: 'g-123',
  name: 'Merlin Example',
  given_name: 'Merlin',
  picture: 'https://lh3.example/photo.jpg',
  email: 'merlin@example.com',
};

const fakeVerifier: CredentialVerifier = async (credential) => {
  if (credential !== 'good-credential') throw new Error('bad credential');
  return CLAIMS;
};

function service(nowRef: { value: number }, store = new MemoryAuthStore()) {
  return new AuthService('client-id', store, fakeVerifier, () => nowRef.value);
}

describe('AuthService', () => {
  test('sign-in verifies, upserts the user, and mints a working session', async () => {
    const now = { value: 1_000 };
    const auth = service(now);
    const { token, user } = await auth.signIn('good-credential');
    expect(user).toMatchObject({ sub: 'g-123', name: 'Merlin Example', givenName: 'Merlin' });
    expect(await auth.userForSession(token)).toMatchObject({ sub: 'g-123' });
  });

  test('bad credentials are rejected', async () => {
    const auth = service({ value: 0 });
    await expect(auth.signIn('forged')).rejects.toThrow();
  });

  test('sessions expire after 90 days', async () => {
    const now = { value: 1_000 };
    const auth = service(now);
    const { token } = await auth.signIn('good-credential');
    now.value += 89 * 24 * 3600 * 1000;
    expect(await auth.userForSession(token)).not.toBeNull(); // also slides the expiry
    now.value += 91 * 24 * 3600 * 1000;
    expect(await auth.userForSession(token)).toBeNull();
  });

  test('sliding renewal keeps an active session alive past the original TTL', async () => {
    const now = { value: 0 };
    const auth = service(now);
    const { token } = await auth.signIn('good-credential');
    for (let i = 0; i < 4; i++) {
      now.value += 60 * 24 * 3600 * 1000; // 60 days at a time, always touching
      expect(await auth.userForSession(token)).not.toBeNull();
    }
  });

  test('sliding renewal is throttled to one write per day', async () => {
    const now = { value: 0 };
    const store = new MemoryAuthStore();
    const auth = service(now, store);
    const { token } = await auth.signIn('good-credential');
    let touches = 0;
    const realTouch = store.touchSession.bind(store);
    store.touchSession = async (hash, expiresAt) => {
      touches += 1;
      return realTouch(hash, expiresAt);
    };

    now.value += 60_000; // a minute of active play: reads, no renewal writes
    await auth.userForSession(token);
    await auth.userForSession(token);
    expect(touches).toBe(0);

    now.value += 25 * 3600 * 1000; // next day: exactly one renewal
    await auth.userForSession(token);
    await auth.userForSession(token);
    expect(touches).toBe(1);
  });

  test('sign-out revokes the session', async () => {
    const now = { value: 1_000 };
    const auth = service(now);
    const { token } = await auth.signIn('good-credential');
    await auth.signOut(token);
    expect(await auth.userForSession(token)).toBeNull();
  });

  test('sqlite store round-trips users and stores only token hashes', async () => {
    const path = join(mkdtempSync(join(tmpdir(), 'wizard-auth-')), 'auth.db');
    const store = new SqliteAuthStore(path);
    await store.init();
    const now = { value: 5_000 };
    const auth = new AuthService('client-id', store, fakeVerifier, () => now.value);
    const { token } = await auth.signIn('good-credential');
    // The raw token must never be a key in the store.
    expect(await store.sessionUser(token, now.value)).toBeNull();
    expect(await auth.userForSession(token)).toMatchObject({ email: 'merlin@example.com' });
    store.close();
  });
});
