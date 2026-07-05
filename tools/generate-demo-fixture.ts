/**
 * Regenerates packages/server/src/demo-fixture.json — the frozen demo data
 * that SEED_DEMO=1 serves and the screenshot harness renders.
 *
 *   bun run fixture
 *
 * Run this only when you MEAN to change the demo data (new storyline, new
 * GameState shape); follow up with `bun run screenshots` to refresh the
 * README images. The anchor date is FIXTURE_NOW, so regenerating without
 * other changes is a no-op diff.
 */
import { buildDemoData, FIXTURE_NOW } from '../packages/server/src/devSeed.ts';

const out = new URL('../packages/server/src/demo-fixture.json', import.meta.url).pathname;
const games = buildDemoData(FIXTURE_NOW);
await Bun.write(out, JSON.stringify(games, null, 1) + '\n');
console.log(`wrote ${games.length} games to ${out}`);
