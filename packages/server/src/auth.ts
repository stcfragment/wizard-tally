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

/**
 * Letter avatar for players with no picture at all (guests; Google accounts
 * with neither picture nor email). The background hue hashes the identity
 * key — `google:<sub>` or `guest:<token>` — so the color is stable for a
 * person across games and names, and two same-named players still look
 * different. The hash reveals ~9 bits of the key: no token leakage.
 */
export function generatedAvatar(identityKey: string, name: string): string {
  const digest = new Bun.CryptoHasher('sha256').update(identityKey).digest();
  const hue = (((digest[0]! << 8) | digest[1]!) % 360 << 0);
  const initial = ([...name.trim()][0] ?? '?').toUpperCase()
    .replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;');
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64">` +
    `<rect width="64" height="64" rx="32" fill="hsl(${hue} 55% 45%)"/>` +
    `<text x="32" y="44" font-family="sans-serif" font-size="34" font-weight="700" ` +
    `fill="#fff" text-anchor="middle">${initial}</text></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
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

  async signIn(credential: string): Promise<{ token: string; user: AuthUser }> {
    const claims = await this.verify(credential);
    const user: AuthUser = {
      sub: claims.sub,
      name: claims.name ?? claims.given_name ?? 'Player',
      givenName: claims.given_name ?? null,
      picture: claims.picture ?? null,
      email: claims.email ?? null,
    };
    const now = this.now();
    await this.store.upsertUser(user, now);
    const token = `${crypto.randomUUID()}${crypto.randomUUID()}`;
    await this.store.createSession(hashToken(token), user.sub, now, now + SESSION_TTL_MS);
    return { token, user };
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
