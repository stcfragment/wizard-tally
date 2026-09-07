import type { BidMode, GameAction } from '@wizard/shared';
import { ACTION_TYPES } from '@wizard/shared';
import { Hono } from 'hono';
import type { Context, MiddlewareHandler } from 'hono';
import { serveStatic } from 'hono/bun';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { streamSSE } from 'hono/streaming';
import type { AuthService } from './auth.ts';
import { avatarFor } from './auth.ts';
import type { ApiError, GameManager, Identity } from './gameManager.ts';
import { statusForError } from './gameManager.ts';
import { logEvent, loggableKey } from './log.ts';
import { clientIp, clientKeyOf, rateLimit } from './rateLimit.ts';
import { securityHeadersMiddleware } from './securityHeaders.ts';

const ACTION_TYPE_SET = new Set<string>(ACTION_TYPES);
const SESSION_COOKIE = 'wizard_session';
const GUEST_COOKIE = 'wizard_guest';

export interface AppOptions {
  /** Directory of the built client; when set, non-API routes serve it (SPA fallback for /g/*). */
  staticDir?: string;
  /** When present, Google sign-in is enabled. */
  auth?: AuthService;
  /** Controls the session cookie's Secure flag. */
  production?: boolean;
  /** Injected clock for rate-limit tests. */
  now?: () => number;
  /** CSP hashes for the built index.html's inline scripts (computed at startup). */
  cspHashes?: string[];
  /** Content hash of the served client build — clients reload when it changes. */
  buildId?: string;
  /** Emit HSTS from the app (hosts with no owned TLS terminator, e.g. Cloud Run). */
  enableHsts?: boolean;
  /**
   * Skip all rate limiting — for local dev harnesses (demo seeding, screenshot
   * runs) that legitimately hammer the API. index.ts refuses to honor this in
   * production; never set it there.
   */
  disableRateLimits?: boolean;
}

/** Per-route rate limits — generous for humans, hostile to loops. */
const LIMITS = {
  create: { windowMs: 3_600_000, max: 10 },
  join: { windowMs: 600_000, max: 20 },
  auth: { windowMs: 600_000, max: 10 },
  actions: { windowMs: 60_000, max: 60 },
  history: { windowMs: 60_000, max: 30 },
  diag: { windowMs: 60_000, max: 6 },
} as const;

export function createApp(manager: GameManager, options: AppOptions = {}) {
  const app = new Hono();
  const { auth } = options;

  app.use(
    '*',
    securityHeadersMiddleware({
      enableCsp: options.production ?? false,
      ...(options.cspHashes ? { cspHashes: options.cspHashes } : {}),
      ...(options.enableHsts ? { enableHsts: true } : {}),
    })
  );

  // Anything a handler throws (it shouldn't) becomes a generic 500 — never a stack trace.
  app.onError((error, c) => {
    console.error('unhandled error:', error);
    return c.json({ error: { code: 'INTERNAL', message: 'Internal server error.' } }, 500);
  });

  const fail = (c: Context, error: ApiError) =>
    c.json({ error }, statusForError(error.code) as 400);

  const limit = ({ windowMs, max }: { windowMs: number; max: number }) =>
    options.disableRateLimits
      ? (async (_c, next) => next()) as MiddlewareHandler
      : rateLimit({ windowMs, max, keyOf: clientKeyOf, ...(options.now ? { now: options.now } : {}) });

  /**
   * Resolves who is calling. A request may carry a session cookie (signed-in)
   * and/or a guest token (X-Player-Token header on fetches; the httpOnly
   * wizard_guest cookie carries it on EventSource requests, which can't set
   * headers — the durable token never travels in a URL). Cookie identity is
   * preferred; the guest key is kept as a fallback so a guest who signs in
   * mid-game keeps their seat.
   */
  async function identityOf(c: Context): Promise<Identity | null> {
    const keys: string[] = [];
    let avatarUrl: string | undefined;
    if (auth) {
      const session = getCookie(c, SESSION_COOKIE);
      if (session) {
        const user = await auth.userForSession(session);
        if (user) {
          keys.push(`google:${user.sub}`);
          avatarUrl = avatarFor(user);
        }
      }
    }
    const token = c.req.header('x-player-token') ?? getCookie(c, GUEST_COOKIE);
    if (token) keys.push(`guest:${token}`);
    return keys.length ? { keys, ...(avatarUrl ? { avatarUrl } : {}) } : null;
  }

  const buildId = options.buildId ?? 'dev';

  // Every API response advertises the build it belongs to; clients reload
  // when the id changes (EventSource can't read headers — see /events).
  app.use('/api/*', async (c, next) => {
    await next();
    c.header('X-Build-Id', buildId);
  });

  // Mirror the header token into an httpOnly cookie so EventSource (which
  // can't set headers) authenticates without putting the token in the URL.
  app.use('/api/*', async (c, next) => {
    await next();
    const token = c.req.header('x-player-token');
    if (token && getCookie(c, GUEST_COOKIE) !== token) {
      setCookie(c, GUEST_COOKIE, token, {
        httpOnly: true,
        secure: options.production ?? false,
        sameSite: 'Lax',
        path: '/',
        maxAge: 400 * 24 * 3600, // Chrome's cap; guests are durable
      });
    }
  });

  const noIdentity = (c: Context) =>
    fail(c, { code: 'BAD_REQUEST', message: 'Missing identity (sign in or X-Player-Token).' });

  // Health probe. Deliberately NOT /healthz: Google Frontend intercepts that
  // literal path on *.run.app (404s it before the container sees the request).
  app.get('/api/health', (c) => c.text('ok'));

  // ---- auth ----

  app.get('/api/auth/me', async (c) => {
    if (!auth) return c.json({ googleClientId: null, user: null, buildId });
    const session = getCookie(c, SESSION_COOKIE);
    const user = session ? await auth.userForSession(session) : null;
    return c.json({
      googleClientId: auth.clientId,
      user: user
        ? { name: user.name, givenName: user.givenName, picture: avatarFor(user) ?? null }
        : null,
      buildId,
    });
  });

  app.post('/api/auth/google', limit(LIMITS.auth), async (c) => {
    if (!auth) return c.notFound();
    const body = await c.req.json().catch(() => null);
    if (!body || typeof body.credential !== 'string') {
      return fail(c, { code: 'BAD_REQUEST', message: 'Expected {credential}.' });
    }
    try {
      const { token, user, newUser } = await auth.signIn(body.credential);
      logEvent('sign_in', { player: `google:${user.sub}`, ip: clientIp(c), newUser });
      setCookie(c, SESSION_COOKIE, token, {
        httpOnly: true,
        secure: options.production ?? false,
        sameSite: 'Lax',
        path: '/',
        maxAge: 90 * 24 * 3600,
      });
      return c.json({
        user: { name: user.name, givenName: user.givenName, picture: avatarFor(user) ?? null },
      });
    } catch {
      return c.json({ error: { code: 'BAD_CREDENTIAL', message: 'Google sign-in failed.' } }, 401);
    }
  });

  app.post('/api/auth/logout', async (c) => {
    if (!auth) return c.notFound();
    const session = getCookie(c, SESSION_COOKIE);
    if (session) await auth.signOut(session);
    deleteCookie(c, SESSION_COOKIE, { path: '/' });
    return c.body(null, 204);
  });

  // ---- game ----

  app.post('/api/games', limit(LIMITS.create), async (c) => {
    const identity = await identityOf(c);
    if (!identity) return noIdentity(c);
    const body = await c.req.json().catch(() => null);
    if (!body || typeof body.name !== 'string') {
      return fail(c, { code: 'BAD_REQUEST', message: 'Expected {name, bidMode?}.' });
    }
    const bidMode: BidMode = body.bidMode === 'secret' ? 'secret' : 'open';
    const result = await manager.create(body.name, bidMode, identity);
    if (!result.ok) return fail(c, result.error);
    return c.json(result.value, 201);
  });

  app.post('/api/games/:code/join', limit(LIMITS.join), async (c) => {
    const identity = await identityOf(c);
    if (!identity) return noIdentity(c);
    const body = await c.req.json().catch(() => null);
    if (!body || typeof body.name !== 'string') {
      return fail(c, { code: 'BAD_REQUEST', message: 'Expected {name}.' });
    }
    const result = await manager.join(c.req.param('code'), identity, body.name);
    if (!result.ok) return fail(c, result.error);
    return c.json(result.value);
  });

  app.get('/api/games/:code', async (c) => {
    const identity = await identityOf(c);
    if (!identity) return noIdentity(c);
    const result = manager.view(c.req.param('code'), identity);
    if (!result.ok) return fail(c, result.error);
    return c.json({ view: result.value });
  });

  app.post('/api/games/:code/actions', limit(LIMITS.actions), async (c) => {
    const identity = await identityOf(c);
    if (!identity) return noIdentity(c);
    const body = await c.req.json().catch(() => null);
    const action = body?.action;
    // 'join' is rejected here: joins must go through /join, where the server
    // controls avatarUrl and the identity mapping.
    if (
      !action ||
      typeof action.type !== 'string' ||
      !ACTION_TYPE_SET.has(action.type) ||
      action.type === 'join'
    ) {
      return fail(c, { code: 'BAD_REQUEST', message: 'Expected {action: GameAction}.' });
    }
    const result = await manager.act(c.req.param('code'), identity, action as GameAction);
    if (!result.ok) return fail(c, result.error);
    return c.json({ view: result.value });
  });

  // The caller's own past games (identity-scoped — see manager.historyFor).
  app.get('/api/history', limit(LIMITS.history), async (c) => {
    const identity = await identityOf(c);
    if (!identity) return noIdentity(c);
    // All of them — the client computes lifetime stats from this list.
    return c.json({ games: await manager.historyFor(identity, 500) });
  });

  // Finished-game permalink. No identity: the unguessable id is the capability.
  app.get('/api/history/:id', limit(LIMITS.history), async (c) => {
    const result = await manager.history(c.req.param('id'));
    if (!result.ok) return fail(c, result.error);
    return c.json({ view: result.value });
  });

  app.get('/api/games/:code/events', async (c) => {
    const identity = await identityOf(c);
    if (!identity) return noIdentity(c);
    // Authenticate BEFORE upgrading to a stream so an unknown game/token gets a real
    // status. A failure after streamSSE has sent its 200 header can only close the
    // stream immediately, which EventSource treats as a normal end and retries
    // instantly — a reconnect storm.
    const gate = manager.canSubscribe(c.req.param('code'), identity);
    if (!gate.ok) return fail(c, gate.error);

    c.header('Cache-Control', 'no-cache');
    c.header('X-Accel-Buffering', 'no');
    return streamSSE(c, async (stream) => {
      let open = true;
      let unsubscribe: (() => void) | undefined;
      stream.onAbort(() => {
        open = false;
        unsubscribe?.();
      });

      const sub = manager.subscribe(
        c.req.param('code'),
        identity,
        (view) =>
          stream.writeSSE({
            event: 'state',
            data: JSON.stringify(view),
            id: String(view.version),
          }),
        // The manager dropped this stream — evicted game, failed write, or displaced by
        // a newer stream for the same seat. End the response NOW rather than at the next
        // ping tick (up to 25 s away): a displaced live tab reconnects immediately, and
        // an evicted game's reconnect gets an honest 404. The finally below still runs.
        () => {
          open = false;
          stream.close().catch(() => {});
        }
      );
      if (!sub.ok) return; // race: game vanished between gate and here
      unsubscribe = sub.value;

      try {
        // After the snapshot: which build sent it. A client that knows a
        // different id reloads — this is what refreshes phones mid-game
        // right after a deploy (their reconnect lands here).
        await stream.writeSSE({ event: 'server', data: JSON.stringify({ buildId }) });

        while (open) {
          await stream.sleep(25_000);
          if (open) await stream.write(': ping\n\n');
        }
      } finally {
        // Release the slot on EVERY exit — abort, a ping-write failure (the usual way a
        // dropped Cloud Run connection is noticed), or an error. Previously this was wired
        // only to onAbort, which doesn't fire reliably; leaked subscribers then tripped the
        // per-player cap and wedged the seat into a permanent reconnect loop.
        unsubscribe?.();
      }
    });
  });

  // ---- client diagnostics ----

  // A phone can't be inspected from the server; this is the channel for its on-device
  // diag buffer (client lib/diag.ts) to reach the logs. Anonymous is allowed on purpose:
  // a client whose identity is broken is exactly the one we need to hear from. All
  // client-supplied strings are bounded and truncated; the client only ever writes
  // tags/details, never names or tokens.
  app.post('/api/diag', limit(LIMITS.diag), async (c) => {
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== 'object' || !Array.isArray(body.entries) || body.entries.length > 60) {
      return fail(c, { code: 'BAD_REQUEST', message: 'Expected a diagnostics report.' });
    }
    const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : undefined);
    const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

    const entries: { t: number | null; tag: string; detail?: string }[] = [];
    for (const raw of body.entries as unknown[]) {
      const e = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null;
      const tag = e ? str(e.tag, 24) : undefined;
      if (!e || !tag) return fail(c, { code: 'BAD_REQUEST', message: 'Bad diagnostics entry.' });
      const detail = str(e.detail, 200);
      entries.push({ t: num(e.t), tag, ...(detail ? { detail } : {}) });
    }
    const conn =
      body.connection && typeof body.connection === 'object' ? (body.connection as Record<string, unknown>) : {};

    const identity = await identityOf(c);
    const code = str(body.code, 8);
    logEvent('client_diag', {
      reason: str(body.reason, 40) ?? 'unspecified',
      player: identity ? loggableKey(identity.keys[0]!) : null,
      ...(code ? { code } : {}),
      clientBuildId: str(body.buildId, 32) ?? null,
      serverBuildId: buildId ?? null,
      // The server's own view of this seat's streams, right beside the client's
      // "reconnecting" — says at a glance whether the per-player cap is the cause.
      streams: identity && code ? manager.streamInfo(code, identity) : null,
      ua: str(body.ua, 200) ?? null,
      connection: {
        status: str(conn.status, 16) ?? null,
        readyState: num(conn.readyState),
        errors: num(conn.errors),
        totalErrors: num(conn.totalErrors),
        reopens: num(conn.reopens),
        lastStateAt: num(conn.lastStateAt),
        lastVersion: num(conn.lastVersion),
      },
      entries,
    });
    return c.body(null, 204);
  });

  if (options.staticDir) {
    const root = options.staticDir;
    app.use('/*', serveStatic({ root }));
    // SPA fallback: game links and history permalinks resolve to the app shell.
    app.get('/g/*', serveStatic({ root, path: 'index.html' }));
    app.get('/h/*', serveStatic({ root, path: 'index.html' }));
  }

  return app;
}
