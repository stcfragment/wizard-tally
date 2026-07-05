# Manual E2E checklist

Run against your deployment with 3 browser tabs (1 normal + 2 incognito/other
profiles) and ideally one real phone. Each tab gets its own player token automatically.

## Lobby
- [ ] Tab A: create a game (pick **Secret** bids). Room code shows; "Copy link" works.
- [ ] Tabs B, C: join with the code (or pasted link). All tabs show all players live.
- [ ] **Fresh browser, direct link**: open `/g/<code>` in a browser that has never visited the
      app (no name, no token). The page must load (not blank — regression: relative asset paths
      broke under the `/g/*` SPA fallback) and show the join form.
- [ ] Tab A: reorder players with ↑/↓ — order updates everywhere. Match seating to the table.
- [ ] Tab A: tap a player to set first dealer; toggle bid mode and back.
- [ ] Kick a player; their tab shows "You are no longer in this game"; rejoining works.
- [ ] Start with 3+ players.

## Bidding (secret entry)
- [ ] Each tab enters a bid; other tabs show only "✓ bid in", never the number.
- [ ] Change your bid before the last player bids — allowed.
- [ ] Dealer records a trump suit; it shows in every header.
- [ ] Host: tap a waiting player and enter their bid for them.
- [ ] Last bid in → everyone lands on the Playing screen automatically.

## Playing + trick entry
- [ ] **Secret mode**: only your own bid is visible during play. **Open mode**: all bids visible.
- [ ] Enter tricks that DON'T add up (e.g. round 3, total 4) → red mismatch banner on all tabs;
      fix one entry → auto-advance to the tally.
- [ ] Tally reveals secret bids; scores and totals correct (exact = 20+10/trick, miss = −10/trick off).
- [ ] Host: "Reopen trick entry" returns to Playing with entries intact.

## Resilience
- [ ] Kill a tab mid-bid; reopen the game URL → same seat, same entered state, bids still hidden.
- [ ] Phone: lock the screen 30 s, unlock → "Reconnecting…" clears and state catches up.
- [ ] `docker compose restart wizard (from the repo root)` mid-game → all tabs recover in ~5 s
      with full state (SQLite reload).

## Corrections
- [ ] Play 2+ rounds. Scoreboard tab: host taps a completed round → edit a bid/trick →
      totals shift everywhere instantly.
- [ ] Editor rejects trick sums ≠ round number.

## Google sign-in
- [ ] Home (guest, name field empty): "Sign in with Google" button shows; sign in → account chip
      with avatar appears, name field autofills with your Google first name.
- [ ] An existing saved name is NOT overwritten by signing in.
- [ ] Phone A signed in: create a game. Phone B signed into the SAME Google account, open
      `/g/<code>` (or Join with code) → lands directly in the same seat: no join form, no
      duplicate player.
- [ ] Player lists show the Google avatar for signed-in players (grayscale when offline),
      plain presence dot for guests.
- [ ] Guest joins a game, then signs in on the Home screen mid-game → back in the game, their
      existing seat still works.
- [ ] Sign out → chip gone; guest flow works; previously-joined guest games still rejoinable.
- [ ] Kick a signed-in player → locked out of that game on ALL their devices; still signed in
      (Home chip intact) and can rejoin in a lobby.
- [ ] Start the container without GOOGLE_CLIENT_ID → no sign-in button anywhere, all guest
      flows normal.

## Finish
- [ ] Play a short 3-player game to the end (20 rounds — or hand-verify the last-round flow by
      correcting scores). Rankings show medals; "Back home" clears the rejoin card.
- [ ] Home screen shows "Rejoin" card for unfinished games only.
