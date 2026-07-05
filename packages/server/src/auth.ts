import { createRemoteJWKSet, jwtVerify } from 'jose';
import type { AuthStore, AuthUser } from './store/AuthStore.ts';

export interface GoogleClaims {
  sub: string;
  name?: string;
  given_name?: string;
  picture?: string;
  email?: string;
}

/** Throws on an invalid credential. Injected so tests never call Google. */
export type CredentialVerifier = (credential: string) => Promise<GoogleClaims>;

export function makeGoogleVerifier(clientId: string): CredentialVerifier {
  const jwks = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));
  return async (credential) => {
    const { payload } = await jwtVerify(credential, jwks, {
      issuer: ['https://accounts.google.com', 'accounts.google.com'],
      audience: clientId,
      clockTolerance: 60,
    });
    if (typeof payload.sub !== 'string') throw new Error('Credential has no subject.');
    return payload as unknown as GoogleClaims;
  };
}

/**
 * Some Google accounts (privacy settings, no photo) send no picture claim.
 * Fall back to Gravatar keyed by email; d=404 means "no Gravatar either"
 * comes back as a failed image load, which the client turns into the plain
 * presence dot.
 */
export function gravatarUrl(email: string): string {
  const hash = new Bun.CryptoHasher('sha256').update(email.trim().toLowerCase()).digest('hex');
  return `https://gravatar.com/avatar/${hash}?s=128&d=404`;
}

export function avatarFor(user: { picture: string | null; email: string | null }): string | undefined {
  return user.picture ?? (user.email ? gravatarUrl(user.email) : undefined);
}


const SESSION_TTL_MS = 90 * 24 * 3600 * 1000;
/** Sliding renewal is throttled — at most one expiry-extending write per day per session. */
const TOUCH_INTERVAL_MS = 24 * 3600 * 1000;

function hashToken(token: string): string {
  return new Bun.CryptoHasher('sha256').update(token).digest('hex');
}

export class AuthService {
  constructor(
    public readonly clientId: string,
    private store: AuthStore,
    private verify: CredentialVerifier,
    private now: () => number = Date.now
  ) {}

  async signIn(credential: string): Promise<{ token: string; user: AuthUser; newUser: boolean }> {
    const claims = await this.verify(credential);
    const user: AuthUser = {
      sub: claims.sub,
      name: claims.name ?? claims.given_name ?? 'Player',
      givenName: claims.given_name ?? null,
      picture: claims.picture ?? null,
      email: claims.email ?? null,
    };
    const now = this.now();
    const newUser = await this.store.upsertUser(user, now);
    const token = `${crypto.randomUUID()}${crypto.randomUUID()}`;
    await this.store.createSession(hashToken(token), user.sub, now, now + SESSION_TTL_MS);
    return { token, user, newUser };
  }

  async userForSession(token: string): Promise<AuthUser | null> {
    const now = this.now();
    const hash = hashToken(token);
    const session = await this.store.sessionUser(hash, now);
    if (!session) return null;
    // Sliding renewal keeps active players signed in indefinitely.
    if (session.expiresAt < now + SESSION_TTL_MS - TOUCH_INTERVAL_MS) {
      await this.store.touchSession(hash, now + SESSION_TTL_MS);
    }
    return session.user;
  }

  async signOut(token: string): Promise<void> {
    await this.store.deleteSession(hashToken(token));
  }
}
