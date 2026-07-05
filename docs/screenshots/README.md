# Screenshots

All shots are generated from a frozen demo fixture at an iPhone-Pro viewport, so they
stay in sync with the UI (regeneration instructions at the bottom).

## Home

Your identity chip (display name, editable in a modal; guests get a letter avatar
colored by their device identity), one-tap game creation, and your lifetime stats
with a score chart — trophies mark the games you won.

<img src="home.png" alt="Home screen" width="400">

The theme follows the system (with a manual toggle) — the same page in light mode:

<img src="home-light.png" alt="Home screen, light theme" width="400">

## Lobby

Right after creating a game: the shareable room code, seating order (drag the
handles — whoever is on top deals first), and the bid-reveal choice.

<img src="lobby.png" alt="Game lobby" width="400">

## Bidding

The round header shows the trump suit; the numpad takes your bid while presence
outlines show who is connected and who has already bid.

<img src="gameplay.png" alt="Bidding screen" width="400">

## Menu

The in-game drawer: copy the room link, undo one step, sound and theme toggles,
connection diagnostics, and abandoning the game.

<img src="drawer.png" alt="Menu drawer" width="400">

## Live scoreboard

Bids/tricks and per-round scores for every player, with the current round
highlighted, future rounds sketched in, and totals pinned to the bottom.

<img src="scoreboard.png" alt="Live scoreboard" width="400">

## Final scores

The podium (gold/silver/bronze, ties share a step) above the complete score
table, players in alphabetical order.

<img src="final-scores.png" alt="Final scores with podium" width="400">

## Group stats

Lifetime stats scoped to this exact group of players: a score-history chart in
each player's identity color, and a heat-mapped table (green best, red worst,
per row).

<img src="group-stats.png" alt="Group stats" width="400">

## Past games

Every finished game with its date and winner — each opens a permanent link that
works forever, even after room codes are recycled.

<img src="history.png" alt="Past games list" width="400">

---

Regenerate any time with `bun run screenshots` — it boots a throwaway server seeded
from a frozen fixture (`packages/server/src/demo-fixture.json`) and captures these nine
shots headlessly, byte-identical across runs (needs `bunx playwright install chromium`
once).

To change the demo data itself, edit `packages/server/src/devSeed.ts` and run
`bun run fixture` first, then re-run `bun run screenshots`.
