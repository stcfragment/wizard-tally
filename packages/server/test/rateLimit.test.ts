import { describe, expect, test } from 'bun:test';
import { Hono } from 'hono';
import { clientKeyOf, rateLimit } from '../src/rateLimit.ts';

function limitedApp(max: number, windowMs: number, nowRef: { value: number }) {
  const app = new Hono();
  app.post('/x', rateLimit({ windowMs, max, keyOf: clientKeyOf, now: () => nowRef.value }), (c) =>
    c.text('ok')
  );
  return app;
}

function hit(app: Hono, headers: Record<string, string> = {}) {
  return app.request('/x', { method: 'POST', headers });
}

describe('rateLimit middleware', () => {
  test('allows max hits, rejects the next with 429 + Retry-After, resets on rollover', async () => {
    const now = { value: 0 };
    const app = limitedApp(3, 60_000, now);
    const headers = { 'x-player-token': 't1' };
    for (let i = 0; i < 3; i++) expect((await hit(app, headers)).status).toBe(200);
    const rejected = await hit(app, headers);
    expect(rejected.status).toBe(429);
    expect(Number(rejected.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(((await rejected.json()) as { error: { code: string } }).error.code).toBe('RATE_LIMITED');

    now.value += 60_000; // next window
    expect((await hit(app, headers)).status).toBe(200);
  });

  test('buckets are per client key', async () => {
    const now = { value: 0 };
    const app = limitedApp(1, 60_000, now);
    expect((await hit(app, { 'x-player-token': 'a' })).status).toBe(200);
    expect((await hit(app, { 'x-player-token': 'a' })).status).toBe(429);
    expect((await hit(app, { 'x-player-token': 'b' })).status).toBe(200);
  });
});

describe('clientKeyOf', () => {
  async function keyFor(headers: Record<string, string>): Promise<string> {
    let key = '';
    const app = new Hono();
    app.get('/k', (c) => {
      key = clientKeyOf(c);
      return c.text('ok');
    });
    await app.request('/k', { headers });
    return key;
  }

  test('guest token outranks everything (NAT-shared IPs stay independent)', async () => {
    expect(
      await keyFor({ 'x-player-token': 't1', 'x-forwarded-for': '9.9.9.9', cookie: 'wizard_session=s' })
    ).toBe('guest:t1');
  });

  test('session cookie is hashed, never used raw', async () => {
    const key = await keyFor({ cookie: 'wizard_session=super-secret' });
    expect(key).toStartWith('sess:');
    expect(key).not.toContain('super-secret');
  });

  test('only the rightmost X-Forwarded-For hop counts — the rest is spoofable', async () => {
    expect(await keyFor({ 'x-forwarded-for': 'spoofed, 1.2.3.4' })).toBe('ip:1.2.3.4');
    expect(await keyFor({ 'x-forwarded-for': '5.6.7.8' })).toBe('ip:5.6.7.8');
  });

  test('no identity at all shares one bucket', async () => {
    expect(await keyFor({})).toBe('ip:unknown');
  });
});
