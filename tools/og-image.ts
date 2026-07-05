/**
 * Renders the 1200×630 Open Graph preview image (og.png) — what iMessage,
 * Slack, and social cards show for links to the app.
 *
 *   bun run og-image
 *
 * Composed from the real favicon hat + the app's dark palette, so it stays
 * on-brand. Deterministic; commit the output. build:client copies it into
 * the static dir, served at /og.png.
 */
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';

const out = new URL('../packages/client/og.png', import.meta.url).pathname;

// The detailed hero hat (stars, buckle) lives in WizardLogo.tsx as JSX —
// grab its rendered SVG from a throwaway dev server instead of duplicating.
const PORT = 8983;
const server = spawn('bun', ['packages/server/src/index.ts'], {
  cwd: new URL('..', import.meta.url).pathname,
  env: { ...process.env, PORT: String(PORT), STORE: 'memory', GOOGLE_CLIENT_ID: '' },
  stdio: 'ignore',
});
for (let i = 0; i < 60; i++) {
  try {
    if ((await fetch(`http://localhost:${PORT}/api/health`)).ok) break;
  } catch {
    /* booting */
  }
  await new Promise((r) => setTimeout(r, 500));
}

const html = `<!doctype html>
<html><head><style>
  * { margin: 0; }
  body {
    width: 1200px; height: 630px;
    display: flex; flex-direction: column; align-items: center; justify-content: center;
    gap: 8px;
    background: radial-gradient(ellipse at 50% 20%, #241b45 0%, #14102a 70%);
    font-family: system-ui, sans-serif; color: #efeaff;
  }
  svg { width: 240px; height: 240px; }
  h1 { font-size: 96px; letter-spacing: -1px; margin-top: -46px; }
  p { font-size: 34px; color: #a79fcb; }
</style></head>
<body>
  __HAT__
  <h1>Wizard Tally</h1>
  <p>Scorekeeper for the Wizard card game</p>
</body></html>`;

const browser = await chromium.launch();
try {
  const app = await browser.newPage();
  await app.goto(`http://localhost:${PORT}/`, { waitUntil: 'domcontentloaded' });
  await app.waitForSelector('.hero-logo svg', { timeout: 15000 });
  const hat = (await app.locator('.hero-logo svg').evaluate((el) => el.outerHTML)) as string;
  await app.close();

  const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
  await page.setContent(html.replace('__HAT__', hat), { waitUntil: 'networkidle' });
  await page.screenshot({ path: out });
  console.log(`wrote ${out}`);
} finally {
  await browser.close();
  server.kill();
}
