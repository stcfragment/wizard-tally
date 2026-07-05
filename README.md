# Wizard Tally

Mobile web scorekeeper for the Wizard card game (3–6 players). Create a room, share the
4-letter code, and each round flows on everyone's phones: the dealer picks trump, players
bid secretly, tricks get entered, scores tally live.

> **Disclaimer:** This is an unofficial fan-made scorekeeping tool. It is not affiliated
> with, endorsed by, or connected to the makers of the [Wizard card game](https://www.wizardcards.com/).
> You need the actual card game to play — this app only keeps score.

- **Live:** https://wizard.jopapo.com
- **Stack:** TypeScript 7 · Bun 1.3 (runtime, bundler, test runner, SQLite) · Hono · React 19 · SSE

Features: two bid-reveal modes (open/secret), one-step undo anyone can use, score
corrections on any completed round, optional Google sign-in (cross-device seats, avatars,
name autofill — guests need nothing), game history with permanent links, lifetime stats
with charts, light/dark theme following the system, restart-proof persistence.

## Screenshots

<p>
  <img src="docs/screenshots/home.png" alt="Home screen, dark theme" width="400">
  <img src="docs/screenshots/home-light.png" alt="Home screen, light theme" width="400">
</p>

[View more screenshots →](docs/screenshots/README.md)

## Layout

```
packages/shared   pure game logic: types, scoring, reducer, per-player view (bid redaction)
packages/server   Hono app: rooms, /actions endpoint, SSE fanout, sqlite/libsql persistence
packages/client   React 19 SPA, bundled by Bun (no Vite)
```

The server holds authoritative state in memory, runs every mutation through the shared
pure reducer, snapshots to SQLite on each change, and pushes full per-player redacted
views over SSE. Scores are always derived from bids/tricks, so host corrections to any
past round recompute everything.

## Develop

```bash
bun install
bun run dev        # one process: API + client with HMR on :8787
bun test           # shared + server suites
bun run check      # tsc --noEmit (TypeScript 7)
```

Games persist to `data/wizard.db` in dev (delete it to reset, or `STORE=memory bun run dev`).

## Self-host

```bash
cp .env.example .env   # optional: set GOOGLE_CLIENT_ID for sign-in
docker compose build && docker compose up -d   # serves on :8080
```

Game data lives in the `wizard-data` volume. Health probe: `GET /api/health`.

For production, put a TLS-terminating reverse proxy in front. Two things matter:

- **SSE**: disable response buffering (Caddy: `flush_interval -1`; nginx:
  `proxy_buffering off`) and allow long-lived responses.
- **Body size**: the app caps request bodies at 64 KB; mirroring that at the proxy
  is a nice belt-and-suspenders.

The app runs as a **single instance** (authoritative game state is in memory — the
database is a snapshot/restore layer, not a coordination layer). Don't scale it
horizontally. `STORE=libsql` with `LIBSQL_URL`/`LIBSQL_AUTH_TOKEN` swaps SQLite for a
hosted [Turso/libSQL](https://turso.tech) database — useful on hosts with ephemeral
filesystems (e.g. Cloud Run; set `HSTS=1` there too, since the app is its own TLS edge).

## Bid modes

- **Open** — bids hidden while entering, revealed to everyone once all bids are in.
- **Secret** — bids stay hidden through the whole hand, revealed at the round tally.

## Docs

- [`CLAUDE.md`](CLAUDE.md) — architecture invariants, gotchas, and workflows (for AI sessions and humans alike)
- [`docs/security.md`](docs/security.md) — security invariants, mechanisms, and the review checklist for new changes
- [`docs/e2e-checklist.md`](docs/e2e-checklist.md) — manual multi-device test script

## License

[MIT](LICENSE)
