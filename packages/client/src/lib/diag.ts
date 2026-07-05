/**
 * Tiny in-memory event log for the on-device diagnostics panel — the only
 * way to debug wake-lock/audio behavior on a phone at the table. Ring
 * buffer, session-only, never leaves the device.
 */

export interface DiagEntry {
  t: number;
  tag: string;
  detail?: string;
}

const entries: DiagEntry[] = [];
const listeners = new Set<() => void>();

export function diag(tag: string, detail?: string): void {
  entries.push({ t: Date.now(), tag, ...(detail ? { detail } : {}) });
  if (entries.length > 60) entries.shift();
  for (const listener of listeners) listener();
}

/** Newest first. */
export function diagEntries(): DiagEntry[] {
  return entries.slice().reverse();
}

export function onDiag(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
