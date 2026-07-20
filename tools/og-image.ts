/**
 * Renders the 1200×630 Open Graph preview image (og.png) — what iMessage,
 * Slack, and social cards show for links to the app.
 *
 *   bun run og-image
 *
 * Composed from the real hero hat (packages/client/icon.svg) + the app's dark
 * palette, so it stays on-brand. Deterministic; commit the output.
 * build:client copies it into the static dir, served at /og.png.
 */
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';

const out = new URL('../packages/client/og.png', import.meta.url).pathname;
const hat = readFileSync(new URL('../packages/client/icon.svg', import.meta.url), 'utf8');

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
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
  await page.setContent(html.replace('__HAT__', hat), { waitUntil: 'networkidle' });
  await page.screenshot({ path: out });
  console.log(`wrote ${out}`);
} finally {
  await browser.close();
}
