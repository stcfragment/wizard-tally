import { describe, expect, test } from 'bun:test';
import { createApp } from '../src/app.ts';
import { GameManager } from '../src/gameManager.ts';
import { MemoryStore } from '../src/store/memoryStore.ts';
import { computeInlineScriptHashes } from '../src/securityHeaders.ts';

async function makeApp(options: Parameters<typeof createApp>[1]) {
  const manager = new GameManager(new MemoryStore());
  await manager.init();
  return createApp(manager, options);
}

describe('computeInlineScriptHashes', () => {
  test('hashes inline script bodies, skips src= and empty scripts', () => {
    const body = "console.log('theme')";
    const html = `<html><head>
      <script>${body}</script>
      <script src="/index-abc.js" type="module"></script>
      <script>   </script>
    </head></html>`;
    const expected = `sha256-${new Bun.CryptoHasher('sha256').update(body).digest('base64')}`;
    expect(computeInlineScriptHashes(html)).toEqual([expected]);
  });
});

describe('security headers', () => {
  test('production: CSP with injected hash, frame-ancestors, nosniff, referrer policy', async () => {
    const app = await makeApp({ production: true, cspHashes: ['sha256-testhash'] });
    const res = await app.request('/api/health');
    const csp = res.headers.get('content-security-policy') ?? '';
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("'sha256-testhash'");
    expect(csp).toContain('https://accounts.google.com/gsi/client');
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain('img-src');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
    expect(res.headers.get('x-frame-options')).toBe('DENY');
    expect(res.headers.get('cross-origin-opener-policy')).toBe('same-origin-allow-popups');
    // HSTS belongs to the TLS terminator by default, not the app.
    expect(res.headers.get('strict-transport-security')).toBeNull();
  });

  test('dev: no CSP (HMR needs inline/ws) but the other headers hold', async () => {
    const app = await makeApp({ production: false });
    const res = await app.request('/api/health');
    expect(res.headers.get('content-security-policy')).toBeNull();
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('x-frame-options')).toBe('DENY');
  });
});
