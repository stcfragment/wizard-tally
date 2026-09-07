import { createClient } from '@libsql/client/web';
import { AuthService, makeGoogleVerifier } from './auth.ts';
import { createApp } from './app.ts';
import { computeInlineScriptHashes } from './securityHeaders.ts';
import { GameManager } from './gameManager.ts';
import type { AuthStore } from './store/AuthStore.ts';
import { LibsqlAuthStore, LibsqlStore } from './store/libsqlStore.ts';
import { MemoryAuthStore } from './store/memoryAuthStore.ts';
import { MemoryStore } from './store/memoryStore.ts';
import { SqliteAuthStore } from './store/sqliteAuthStore.ts';
import { SqliteStore } from './store/sqliteStore.ts';
import type { GameStore } from './store/GameStore.ts';
import { logEvent } from './log.ts';

const port = Number(process.env.PORT ?? 8787);
const production = process.env.NODE_ENV === 'production';
const storeKind = process.env.STORE ?? 'sqlite';
const dbPath = process.env.DB_PATH ?? 'data/wizard.db';

// One libSQL connection shared by the game and auth stores (like the sqlite
// stores share one file). The /web build is fetch-based — no native bindings.
let libsql: ReturnType<typeof createClient> | undefined;
function libsqlClient() {
  if (!libsql) {
    const url = process.env.LIBSQL_URL;
    if (!url) throw new Error('STORE=libsql requires LIBSQL_URL');
    libsql = createClient({ url, authToken: process.env.LIBSQL_AUTH_TOKEN });
  }
  return libsql;
}

function makeStore(): GameStore {
  switch (storeKind) {
    case 'memory':
      return new MemoryStore();
    case 'sqlite':
      return new SqliteStore(dbPath);
    case 'libsql':
      return new LibsqlStore(libsqlClient());
    default:
      throw new Error(`Unknown STORE: ${storeKind}`);
  }
}

function makeAuthStore(): AuthStore {
  switch (storeKind) {
    case 'memory':
      return new MemoryAuthStore();
    case 'libsql':
      return new LibsqlAuthStore(libsqlClient());
    default:
      return new SqliteAuthStore(dbPath);
  }
}

const store = makeStore();

// Demo data for local dev + the screenshot harness (tools/screenshots.ts).
// Dev-only: deterministic games seeded through the real reducer (devSeed.ts).
if (!production && process.env.SEED_DEMO === '1') {
  const { seedDemo } = await import('./devSeed.ts');
  const info = await seedDemo(store);
  console.log(`demo data seeded: mid-game /g/${info.midgameCode}, permalink /h/${info.finishedId}`);
}

const manager = new GameManager(store);
await manager.init();
manager.startJanitor();

let auth: AuthService | undefined;
const googleClientId = process.env.GOOGLE_CLIENT_ID;
if (googleClientId) {
  const authStore = makeAuthStore();
  await authStore.init();
  auth = new AuthService(googleClientId, authStore, makeGoogleVerifier(googleClientId));
} else {
  console.warn('GOOGLE_CLIENT_ID not set — Google sign-in disabled (guest-only).');
}

// CSP hashes and the build id both come from the BUILT index.html — the
// minifier may rewrite the inline theme script (stale source hashes), and
// the html references content-hashed assets, so its own hash identifies the
// exact client build. Clients reload when the id changes under them.
let cspHashes: string[] = [];
let buildId: string | undefined;
if (production && process.env.STATIC_DIR) {
  try {
    const html = await Bun.file(`${process.env.STATIC_DIR}/index.html`).text();
    cspHashes = computeInlineScriptHashes(html);
    buildId = new Bun.CryptoHasher('sha256').update(html).digest('hex').slice(0, 12);
  } catch {
    console.warn('could not read index.html — CSP ships without inline-script hashes');
  }
}

const app = createApp(manager, {
  staticDir: process.env.STATIC_DIR,
  auth,
  production,
  cspHashes,
  buildId,
  // Set HSTS=1 when the app is its own TLS edge (e.g. Cloud Run); behind a
  // TLS-terminating reverse proxy, leave it to the proxy.
  enableHsts: process.env.HSTS === '1',
  // Dev harnesses (seeding, screenshots) hammer the API on purpose.
  // Deliberately impossible to enable in production.
  disableRateLimits: !production && process.env.UNSAFE_DISABLE_RATE_LIMITS === '1',
});

// In dev (no STATIC_DIR), Bun bundles and serves the client straight from
// source with HMR + React Fast Refresh via HTML imports. The dynamic import
// keeps the HTML out of the production server bundle.
let routes: Record<string, unknown> = {};
if (!production && !process.env.STATIC_DIR) {
  const htmlPath = '../client/index.html';
  try {
    const html = (await import(`../${htmlPath}`)).default;
    routes = { '/': html, '/g/*': html, '/h/*': html };
  } catch {
    console.warn('client/index.html not found — API only (M2 mode)');
  }
}

// One line per boot: correlates restarts (and the game count that survived them)
// with whatever clients report around the same time.
logEvent('server_start', { buildId: buildId ?? null, games: manager.activeGameCount(), production });

Bun.serve({
  port,
  // SSE streams write every 25 s; never let the default 10 s idle timeout cut them.
  idleTimeout: 120,
  // Legit payloads are tiny JSON (largest: a Google credential JWT, ~2 KB).
  maxRequestBodySize: 64 * 1024,
  routes: routes as never,
  fetch: app.fetch,
  development: !production && { hmr: true, console: true },
});

console.log(`wizard-tally server on :${port} (${production ? 'production' : 'dev'})`);
