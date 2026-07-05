/**
 * Structured event logging: one JSON line per event on stdout. Cloud Run
 * parses these into Cloud Logging's jsonPayload (query with e.g.
 * `jsonPayload.event="game_finished"`); locally they're in `docker logs`.
 *
 * Privacy contract (see docs/security.md): events carry IPs (sign_in only)
 * and pseudonymous identity keys — google subs as-is, guest tokens only as
 * a sha256 prefix (the raw token is a bearer secret and must never be
 * logged). Never emails, never player display names.
 */
export function logEvent(event: string, fields: Record<string, unknown>): void {
  if (process.env.NODE_ENV === 'test') return;
  console.log(JSON.stringify({ severity: 'INFO', event, ...fields }));
}

/** Identity key → loggable form: guest tokens become a stable hash prefix. */
export function loggableKey(key: string): string {
  if (key.startsWith('guest:')) {
    const hash = new Bun.CryptoHasher('sha256').update(key.slice(6)).digest('hex');
    return `guest:${hash.slice(0, 12)}`;
  }
  return key;
}
