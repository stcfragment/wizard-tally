/**
 * Client-side twin of the server's generatedAvatar (auth.ts): same
 * `guest:<token>` sha256 → hue derivation, so the identity chip shows the
 * SAME color a guest's seat will get when they join a game. Async because
 * WebCrypto is; secure contexts only (https/localhost), which is everywhere
 * the app runs.
 */
export async function guestAvatar(token: string, name: string): Promise<string> {
  const digest = new Uint8Array(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`guest:${token}`))
  );
  const hue = ((digest[0]! << 8) | digest[1]!) % 360;
  const initial = ([...name.trim()][0] ?? '?')
    .toUpperCase()
    .replace('&', '&amp;')
    .replace('<', '&lt;')
    .replace('>', '&gt;');
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64">` +
    `<rect width="64" height="64" rx="32" fill="hsl(${hue} 55% 45%)"/>` +
    `<text x="32" y="44" font-family="sans-serif" font-size="34" font-weight="700" ` +
    `fill="#fff" text-anchor="middle">${initial}</text></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}
