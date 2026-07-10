# CLAUDE.md

Guidance for Claude Code sessions working in this repo.

## What this is

Mobile-first web scorekeeper for the Wizard card game (3–6 players with physical cards).
Live at **https://wizard.jopapo.com** (Cloud Run). GitHub: `stcfragment/wizard-tally`;
releases are tagged (`v1.0.0` = first public release).

## Toolchain — one binary, mostly

**Bun** (pinned: see `packageManager` + `oven/bun` tag in Dockerfile — keep in sync) is the
package manager, TS runner, test runner, bundler, and SQLite driver. **TypeScript 7**
(`typescript@rc`, the Go compiler) does type-checking only. No Vite, no eslint, no vitest.

```bash
bun install
bun run dev      # ONE process: API + client with HMR on :8787 (Bun HTML imports)
bun test         # shared + server suites
bun run check    # tsc --noEmit  +  oxlint react-hooks/rules-of-hooks
bun run build    # client static bundle + single-file server bundle
```

Default Bun installs land in `~/.bun/bin` — not on PATH in non-interactive shells;
`export PATH="$HOME/.bun/bin:$PATH"`.

## Architecture invariants — don't break these

- **`packages/shared` is pure.** The reducer (`applyAction`), scoring, and per-player view
  (`viewFor`) have no I/O. The server is the only writer; clients never mutate optimistically —
  the SSE echo is the truth.
- **Scores are always derived** from recorded bids/tricks, never stored. This is what makes
  undo and `correct_round` safe. Don't cache totals anywhere.
- **Round flow**: `trump_pick → bidding → playing → round_tally` per round (trump BEFORE
  bids — deliberate, matches physical play). `undo` steps back exactly one phase and clears
  that step's entries so one tap can't re-complete it.
- **Bid visibility** is per-mode redaction in `viewFor` (`open`: revealed when all bids in;
  `secret`: revealed at tally). Player tokens/identities never enter `GameState`, so views
  can't leak them.
- **Identity keys**: per-game `secrets` map `google:<sub>` / `guest:<uuid>` → playerId.
  Requests may carry both (cookie preferred, guest fallback) — that fallback is what keeps a
  guest's seat working after they sign in mid-game. Legacy raw-UUID keys get `guest:`-prefixed
  on load.
- **Trust model is the table**: any player may confirm the round, undo, or abandon.
  **Bids are strictly your own** (secret — no host override); tricks allow self or host.
  Host-only: lobby admin (reorder/kick/bid-mode/start — the top seat deals first), trick overrides, corrections.
  The confirm dialogs are the only guard on undo/abandon — deliberate.
- **One instance only.** Authoritative state is in memory; the store (sqlite or libsql) is a
  snapshot/restore layer. Never scale horizontally without moving state out of memory.

## Hard-won gotchas (each cost a real bug)

- **Hooks above early returns** in components — a conditional `useRef` blanked every game
  screen once. `bun run check` runs oxlint's `rules-of-hooks` to catch this; keep it green.
- **Client build needs `--public-path=/`** — relative asset paths 404 under the `/g/*` SPA
  fallback (served HTML-as-JS → blank page on direct links).
- **Don't reorder DOM mid-drag** (Lobby): React moving the dragged node releases pointer
  capture and strands the drag. Rows keep DOM order; visual reordering is transforms only.
- **`color-scheme` vs iframes**: the Google button iframe needs `color-scheme: light` on its
  container or Chrome paints it on a white box in dark mode.
- **Bun inlines NODE_ENV at build time** — the server build must use `--production`.
- **SSE**: Bun.serve `idleTimeout` must exceed the 25 s ping; a reverse proxy in front needs
  response buffering disabled (Caddy: `flush_interval -1`).
- **eslint's TS parser cannot run against `typescript@rc`** (TS7 has no classic JS API) —
  that's why oxlint.
- **Never absolutely position pseudos/children inside table cells** — Chromium and WebKit
  don't make cells containing blocks, so `inset: 0` escapes to the page and paints phantom
  panels behind everything. Cost a real bug on the final-scores pages.
- **Verify visual bugs with your own render**: `bun add playwright` in a scratch dir +
  headless chromium screenshot + in-page canvas pixel probes beats interpreting phone
  screenshots (which misled a whole debugging session once).
- **Don't use `/healthz` as a probe path** — Google Frontend intercepts that literal path on
  `*.run.app` domains and 404s it before the container sees the request. Ours is `/api/health`.

## Security — read `docs/security.md` before touching auth, routes, or the reducer

That doc is the contract: the invariants that must stay true (redaction in `viewFor`,
reducer-side authorization, no tokens in URLs or `GameState`, parameterized SQL, janitor
cleanup for any long-lived state), the threat→mechanism map (rate limits, caps, CSP,
container hardening), and a **review checklist to run for every non-trivial change**.
Operational notes: CSP inline-script hashes are computed at startup from the built
index.html (don't hardcode; keep the theme script inline); the app caps request bodies at
64 KB (mirror at your proxy if you have one); HSTS comes from the TLS edge — the proxy, or
the app itself with `HSTS=1` where it terminates TLS (Cloud Run). Bumping the Bun image
means updating tag + digest + `packageManager` together.

## Deploy

Self-host: `docker compose build && docker compose up -d` (see README — ports, proxy notes).
Cloud Run + Turso: `STORE=libsql`, `LIBSQL_URL`, `LIBSQL_AUTH_TOKEN`, `HSTS=1`,
`--max-instances=1` (single-writer invariant), `--timeout=3600` + client reconnect for SSE.

Verification habit: `bun test && bun run check`, deploy, then `curl <host>/api/health`.
Client-render bugs need a real browser — curl smoke tests can't catch them (see hooks gotcha).

## Demo data, screenshots, previews

- `SEED_DEMO=1 bun run dev` boots pre-populated: deterministic demo games (Merlin/
  Gandalf/Dresden/Sabrina) from the frozen fixture `packages/server/src/demo-fixture.json`.
  The generator is `devSeed.ts`; regenerate DELIBERATELY with `bun run fixture` (the
  devSeed test failing after a state-shape change is the signal).
- `bun run screenshots` → docs/screenshots/*.png, headless + byte-identical across runs.
  Rerun after UI changes so the README stays honest.
- `bun run og-image` → the /og.png link-preview card (rendered from the live hero logo).
- `UNSAFE_DISABLE_RATE_LIMITS=1` (dev-only, refused in production) for harnesses that
  hammer the API.

## Docs

- `docs/security.md` — **invariants, threat→mechanism map, and the security review checklist**
- `docs/e2e-checklist.md` — manual multi-phone test script (the only real UI verification)
