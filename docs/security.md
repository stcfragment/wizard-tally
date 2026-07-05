# Security — invariants, mechanisms, and review procedure

From the full security review + hardening pass of 2026-07. This is the reference for
**what must stay true**, **what defends against what**, and **how to review new changes**.
The stakes are deliberately low (a scorekeeper), but the posture assumes the app is
internet-facing, because one day it will be (Cloudflare Tunnel is the tabled plan).

## Trust model

- **The table is trusted**: any player may confirm rounds, undo, or abandon the game. That
  is a product decision, not an oversight. Bids are the exception — they're secret, so each
  player may only enter their own (no host override). The host additionally gets lobby
  admin, trick overrides, and corrections — enforced **in the reducer**, server-side.
- **Clients are not trusted**: every action is validated by `applyAction`; clients never
  mutate state optimistically; the SSE echo is the truth.
- **Guests are anonymous bearer tokens**: whoever holds `wizard:token` (or the
  `wizard_guest` cookie) IS that player. Google sign-in upgrades this to a verified,
  cross-device identity; both coexist per game.

## Invariants — do not break these

Each of these is pinned by at least one test. If a change makes one of them false, that
change is wrong (or this doc and the tests must change deliberately, together).

1. **Secrets never enter `GameState`.** Identity keys, tokens, and session material live in
   the per-game `secrets`/`identities` map and the auth store — never in state, so
   `viewFor` and the SSE fanout *cannot* leak them. (`GameStore.ts` comment,
   `sqliteStore.test.ts`)
2. **Bid redaction happens in `viewFor`, per mode.** `open`: revealed once all bids are in;
   `secret`: revealed at the round tally. Every wire path (GET, SSE snapshot, broadcast)
   goes through `viewFor` — never serialize `GameState` to a client. (`api.test.ts`
   "redaction holds on the wire")
3. **Privileged actions are authorized in the reducer**, not in route handlers. Host-only:
   reorder/kick/set_bid_mode/start/trick-override/correct_round (the first dealer is simply the top seat).
   `set_trump` is dealer-only. Adding an action means deciding its authorization there.
4. **All SQL is parameterized.** `$named` bind params only; never interpolate into query
   strings. (every query in `sqliteStore.ts` / `sqliteAuthStore.ts`)
5. **Raw session tokens are never stored** — only sha256 hashes; the raw token exists in
   the httpOnly cookie alone. Sessions are minted server-side after Google verification
   (no fixation); Google ID tokens are verified for signature/issuer/audience.
   (`auth.test.ts` "stores only token hashes")
6. **Bearer tokens never travel in URLs.** The guest token rides the `X-Player-Token`
   header or the httpOnly `wizard_guest` cookie (which is how EventSource authenticates).
   `?token=` was removed 2026-07; don't reintroduce it — URLs land in proxy logs.
7. **`join` is rejected on the actions route** — joins must go through `/join`, where the
   server controls `avatarUrl` and the identity mapping. `avatarUrl` only ever comes from
   the verified Google `picture` claim, never client input.
8. **Every reducer input is validated before use**: integers via `Number.isInteger` +
   range, record membership via `Object.hasOwn` (the `in` operator accepts `"constructor"`),
   payload shapes checked before indexing (`correct_round`). Names go through
   `validPlayerName` (length + control/bidi-char rejection) — one shared rule.
9. **Games leave memory.** The janitor (`sweep`) is what makes unauthenticated game
   creation survivable. Anything that adds long-lived per-game or per-connection state must
   be cleaned up in `evict()` (streams, presence timers) or it is a leak an attacker can pump.
10. **Scores are derived, never stored.** Undo/corrections recompute everything; caching
    totals anywhere reintroduces the class of bugs corrections exist to fix.

## Mechanisms — what defends against what

| Threat | Mechanism | Where |
|---|---|---|
| Game-creation flood → OOM/disk fill | Rate limits + per-identity (10) and global (200) active-game caps + janitor eviction | `rateLimit.ts`, `gameManager.create`/`sweep` |
| Room-code brute force / lobby griefing | 30⁴ code space × join limit 20/10min, create 10/h, actions 60/min | `app.ts` `LIMITS` |
| Limiter evasion via spoofed XFF | Key precedence: guest token → hashed session cookie → **rightmost** X-Forwarded-For hop (the one the trusted reverse proxy appended) | `clientKeyOf` |
| Giant request bodies | 64 KB cap at Bun (`maxRequestBodySize`), mirrored at the reverse proxy where one exists | `index.ts` (+ proxy config) |
| SSE connection hoarding | ≤4 concurrent streams per seat per game | `gameManager.subscribe` |
| Token theft from logs | No bearer tokens in URLs (httpOnly guest cookie for SSE) | `app.ts` guest-cookie middleware |
| Token theft via XSS | No XSS sinks (React text rendering only, no `dangerouslySetInnerHTML`); guest cookie + session cookie are httpOnly; CSP as backstop | client-wide, `securityHeaders.ts` |
| XSS/clickjacking defense-in-depth | Production CSP (script-src 'self' + startup-computed inline hash + Google GSI allowlist), frame-ancestors 'none', nosniff, referrer policy | `securityHeaders.ts` |
| Forged Google credentials | jose JWKS verification: signature, issuer allowlist, audience = client id, clock tolerance 60 s | `auth.ts` `makeGoogleVerifier` |
| Session hijack/fixation | Server-minted ~244-bit tokens, sha256-hashed at rest, httpOnly+Lax+Secure(prod), 90 d sliding TTL (renewal throttled to 1 write/day), logout revokes | `auth.ts`, `sqliteAuthStore.ts` |
| CSRF | Same-origin API, SameSite=Lax cookies, and the guest path requires a custom header | cookie flags in `app.ts` |
| Crash-to-500 info leaks | Curated error constants; `app.onError` returns a generic 500, logs server-side only | `app.ts` |
| Container escape / post-compromise | Non-root `bun` user, cap_drop ALL, no-new-privileges, read-only rootfs (tmpfs /tmp), 512m/1cpu/128pids, resource limits in compose | `Dockerfile`, `docker-compose.yml` |
| Supply chain | Digest-pinned base image, committed lockfile + `--frozen-lockfile`, exact-pinned typescript, no postinstall scripts, tiny dep tree (hono, jose, react) | `Dockerfile`, `bun.lock` |
| Data loss |  Take regular WAL-safe backups (`sqlite3 .backup`, or `turso db shell .dump` for libsql) | deployment-specific |
| Stale abandoned data accumulation | Abandoned rows purged at 30 d; finished rows kept (history feature) | `sweep` → `deleteAbandonedBefore` |

Signed commits: git is configured for SSH signing (`~/.ssh/id_ed25519`, global
`commit.gpgsign`); GitHub verifies. Unsigned commits mean broken config — fix, don't bypass.

## Security review procedure for new changes

Run through this before merging anything non-trivial; it is cheap and catches the classes
of bugs the 2026-07 review actually found.

**Every change:**
- `bun test && bun run check` green. New security-relevant behavior gets a test that
  *pins* it (the suite is the enforcement mechanism for everything in this doc).
- No new secrets in the repo (`git diff` before committing; `.env` stays gitignored).

**New/changed reducer action:**
- Who may perform it? Enforce in the reducer (invariant 3) and add the NOT_HOST/NOT_ALLOWED test.
- Validate every field before use: type, integer-ness, range, `Object.hasOwn` for record
  keys, shape before indexing (invariant 8). Add a malformed-payload test asserting an
  error code, not a throw.
- Does it reveal anything? Check `viewFor` redaction still holds for both bid modes.

**New/changed route:**
- Does it need identity? Use `identityOf`; no bearer material in URLs (invariant 6).
- Does it need a rate limit? Anything unauthenticated-reachable or write-heavy does —
  add it to `LIMITS` with a test.
- Error paths return curated messages, correct status via `statusForError`.

**New long-lived state (maps, timers, subscriptions, files):**
- Where is it cleaned up? Wire it into `evict()`/`sweep` or its own bounded lifecycle,
  and add a janitor test (invariant 9).

**New external resource (script, iframe, image origin):**
- Extend the CSP in `securityHeaders.ts` deliberately (narrowest source that works) and
  re-run a full browser flow watching the console for violations. Never solve a CSP
  violation with 'unsafe-inline'/'unsafe-eval' or a wildcard.

**New dependency:**
- Justify it (the tiny tree is a feature). Check: maintenance health, no install scripts
  (`bun.lock` records them), exact or caret pin + lockfile. Base-image bumps update the
  digest, the tag, and `packageManager` together.

**Client changes:**
- No `dangerouslySetInnerHTML`/`innerHTML`/dynamic script/`eval` — user strings render as
  React text only. Nothing user-controlled becomes a URL/attribute without a fixed scheme.
- Nothing sensitive in localStorage beyond the existing guest token; the session and guest
  cookies stay httpOnly (never mirror them into JS-readable storage).
- curl can't catch client-render or CSP bugs — verify in a real browser with the console open.

**Before any public exposure (Cloudflare Tunnel etc.):**
- Re-check the rate-limit numbers and caps against expected traffic.
- Confirm headers on the wire from outside (`curl -sI https://… | grep -iE 'content-security|strict-transport|x-content'`).
- Confirm `Secure` on both cookies (production mode) and that HSTS comes from the TLS terminator.

## Event logs

Structured JSON events on stdout (`log.ts` — sign_in, lobby_created, game_started,
game_finished, game_abandoned) land in Cloud Logging / docker logs. Privacy contract:
sign_in records the client IP; identities appear only as pseudonymous keys — Google
subs as-is, guest tokens ONLY as a sha256 prefix (`loggableKey`) because the raw token
is a bearer credential. Never log emails, display names, or raw guest tokens.

## Known accepted risks

- Guest token in localStorage is JS-readable (the cookie copy is httpOnly, but the origin
  still stores it). Accepted: it only grants that guest's seats; the origin is kept XSS-free
  and CSP-guarded. Tightening later = cookie-only guests.
- `style-src 'unsafe-inline'` in the CSP (React inline styles + the GIS button need it).
  Scripts are hash/allowlist-locked, which is where the real risk is.
- In-memory rate limiting resets on restart and is single-instance — matches the app's
  single-writer design; fine until a multi-instance future (which needs a rewrite anyway).
- Room codes are 4 chars for usability; join rate limiting is the compensating control.
