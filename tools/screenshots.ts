/**
 * README screenshot harness.
 *
 *   bun run screenshots        (browser: bunx playwright install chromium, once)
 *
 * Boots a throwaway server on :8977 with the deterministic demo data
 * (SEED_DEMO=1, in-memory store, rate limits off), renders it at an
 * iPhone-Pro-sized viewport in dark mode, and writes docs/screenshots/*.png.
 * Same seed → same pixels, so shots are reproducible any time the UI changes.
 */
import { type Browser, type BrowserContext, chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import {
  DEMO_FINISHED_ID,
  DEMO_LOBBY_CODE,
  DEMO_MIDGAME_CODE,
  DEMO_TOKENS,
} from '../packages/server/src/devSeed.ts';

const PORT = 8977;
const BASE = `http://localhost:${PORT}`;
const OUT = new URL('../docs/screenshots/', import.meta.url).pathname;

const IPHONE = {
  viewport: { width: 393, height: 852 }, // iPhone Pro points
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
  colorScheme: 'dark' as const,
};

async function waitForServer(): Promise<void> {
  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch(`${BASE}/api/health`);
      if (res.ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('server did not come up on :8977');
}

/** A browser context whose localStorage token is one of the demo seats. */
async function seatContext(browser: Browser, token: string): Promise<BrowserContext> {
  const ctx = await browser.newContext(IPHONE);
  await ctx.addInitScript((t) => localStorage.setItem('wizard:token', t), token);
  return ctx;
}

const server = spawn('bun', ['packages/server/src/index.ts'], {
  cwd: new URL('..', import.meta.url).pathname,
  env: {
    ...process.env,
    PORT: String(PORT),
    STORE: 'memory',
    SEED_DEMO: '1',
    UNSAFE_DISABLE_RATE_LIMITS: '1',
    GOOGLE_CLIENT_ID: '', // guest-only: no sign-in button in the shots
  },
  stdio: 'ignore',
});

try {
  await waitForServer();
  mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();

  // Park the other three players on the live game so presence shows green.
  for (const name of ['Gandalf', 'Dresden', 'Sabrina'] as const) {
    const ctx = await seatContext(browser, DEMO_TOKENS[name]);
    const page = await ctx.newPage();
    await page.goto(`${BASE}/g/${DEMO_MIDGAME_CODE}`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(800);
  }

  // 1–3. Merlin's phone, mid-game: bidding with the numpad, the live
  // scoreboard, then the menu drawer (last — reloading is fiddlier than
  // just ending on it).
  const midgame = await seatContext(browser, DEMO_TOKENS.Merlin);
  const game = await midgame.newPage();
  await game.goto(`${BASE}/g/${DEMO_MIDGAME_CODE}`, { waitUntil: 'domcontentloaded' });
  await game.waitForSelector('.numpad', { timeout: 15000 }); // SSE keeps the network busy — wait for UI, not idle
  await game.waitForTimeout(800);
  await game.screenshot({ path: `${OUT}gameplay.png` });
  await game.getByText('Scoreboard', { exact: true }).click();
  await game.waitForTimeout(700);
  await game.screenshot({ path: `${OUT}scoreboard.png` });
  await game.getByText('Round', { exact: true }).click();
  await game.waitForTimeout(500);
  await game.getByLabel('Menu').click();
  await game.waitForTimeout(400);
  await game.screenshot({ path: `${OUT}drawer.png` });

  // 4–6. Home as Merlin (presented as signed in — /api/auth/me is stubbed
  // so the account chip and Google name autofill show): stats, past games,
  // and the create-game screen. A FRESH context with the same token:
  // the game pages above stored a lastGame in the midgame context's
  // localStorage, which would put a "Rejoin game DEMO" card in these shots.
  const merlin = await seatContext(browser, DEMO_TOKENS.Merlin);
  const merlinAvatar =
    'data:image/svg+xml,' +
    encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64">' +
        '<rect width="64" height="64" rx="32" fill="hsl(10 55% 45%)"/>' +
        '<text x="32" y="44" font-family="sans-serif" font-size="34" font-weight="700" ' +
        'fill="#fff" text-anchor="middle">M</text></svg>'
    );
  await merlin.route('**/api/auth/me', (route) =>
    route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        googleClientId: 'demo',
        user: { name: 'Merlin Ambrose', givenName: 'Merlin', picture: merlinAvatar },
      }),
    })
  );
  const home = await merlin.newPage();
  await home.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
  await home.waitForSelector('.stats-section', { timeout: 15000 });
  await home.waitForTimeout(600);
  await home.locator('.stats-section').scrollIntoViewIfNeeded();
  await home.waitForTimeout(400);
  await home.screenshot({ path: `${OUT}home.png` });
  // Anchor the 'Past games' heading to the top of the viewport so the shot
  // leads with the section title and the list below it.
  await home.getByText('Past games').evaluate((el) => el.scrollIntoView({ block: 'start' }));
  await home.waitForTimeout(400);
  await home.screenshot({ path: `${OUT}history.png` });
  // Home again in light mode — the palette follows the system theme.
  const merlinLight = await browser.newContext({ ...IPHONE, colorScheme: 'light' });
  await merlinLight.addInitScript((t) => localStorage.setItem('wizard:token', t), DEMO_TOKENS.Merlin);
  await merlinLight.route('**/api/auth/me', (route) =>
    route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        googleClientId: 'demo',
        user: { name: 'Merlin Ambrose', givenName: 'Merlin', picture: merlinAvatar },
      }),
    })
  );
  const homeLight = await merlinLight.newPage();
  await homeLight.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
  await homeLight.waitForSelector('.stats-section', { timeout: 15000 });
  await homeLight.waitForTimeout(600);
  await homeLight.locator('.stats-section').scrollIntoViewIfNeeded();
  await homeLight.waitForTimeout(400);
  await homeLight.screenshot({ path: `${OUT}home-light.png` });

  // The just-created lobby (fixture game, so the room code is stable):
  // what the host sees right after tapping Create game.
  const lobby = await merlin.newPage();
  await lobby.goto(`${BASE}/g/${DEMO_LOBBY_CODE}`, { waitUntil: 'domcontentloaded' });
  await lobby.waitForSelector('.segmented', { timeout: 15000 });
  await lobby.waitForTimeout(600);
  await lobby.screenshot({ path: `${OUT}lobby.png` });

  // 7–8. Finished-game permalink: podium + score table, then the Group stats tab.
  const perma = await merlin.newPage();
  await perma.goto(`${BASE}/h/${DEMO_FINISHED_ID}`, { waitUntil: 'domcontentloaded' });
  await perma.waitForSelector('.podium', { timeout: 15000 });
  await perma.waitForTimeout(600);
  await perma.screenshot({ path: `${OUT}final-scores.png` });
  await perma.getByText('Group stats', { exact: true }).click();
  await perma.waitForSelector('.stats-table', { timeout: 15000 });
  await perma.waitForTimeout(400);
  await perma.screenshot({ path: `${OUT}group-stats.png` });

  await browser.close();
  console.log(`wrote 9 screenshots to ${OUT}`);
} finally {
  server.kill();
}
