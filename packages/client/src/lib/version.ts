/**
 * Deploy detection: the server stamps every /api response (and the SSE
 * stream on connect) with its build id — a hash of the client bundle it
 * serves. The first id we see is "our" version; seeing a different one
 * later means a new build shipped, so reload to pick it up. Game state
 * lives server-side, so a reload is lossless.
 */
let known: string | null = null;
let reloading = false;

/** The build id this client first saw (null before any /api response). */
export function currentBuildId(): string | null {
  return known;
}

export function checkBuildId(id: string | null | undefined): void {
  if (!id || reloading) return;
  if (known === null) {
    known = id;
    return;
  }
  if (id !== known) {
    reloading = true;
    location.reload();
  }
}
