/**
 * Tiny in-memory event log for the on-device diagnostics panel — the only
 * way to debug wake-lock/audio/connection behavior on a phone at the table.
 * Ring buffer, session-only. It stays on the device unless sent: the player
 * can send it from the Diagnostics panel, and the live-update stream sends
 * it automatically when it's in trouble (see useGame.tsx), so server logs
 * capture what the client actually experienced. Entries only ever carry the
 * tags/details this code writes — never names or tokens.
 */
import { postDiag } from './api.ts';
import { currentBuildId } from './version.ts';

export interface DiagEntry {
  t: number;
  tag: string;
  detail?: string;
}

const entries: DiagEntry[] = [];
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

export function diag(tag: string, detail?: string): void {
  entries.push({ t: Date.now(), tag, ...(detail ? { detail } : {}) });
  if (entries.length > 60) entries.shift();
  notify();
}

/** Newest first. */
export function diagEntries(): DiagEntry[] {
  return entries.slice().reverse();
}

export function onDiag(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Live-update (SSE) connection summary, kept current by useGame.tsx. */
export interface ConnState {
  status: 'idle' | 'connecting' | 'connected' | 'reconnecting';
  readyState: number | null;
  /** Consecutive errors since the last received state. */
  errors: number;
  totalErrors: number;
  /** Manual reopens after EventSource went CLOSED (non-2xx from the server). */
  reopens: number;
  lastStateAt: number | null;
  lastVersion: number | null;
}

const conn: ConnState = {
  status: 'idle',
  readyState: null,
  errors: 0,
  totalErrors: 0,
  reopens: 0,
  lastStateAt: null,
  lastVersion: null,
};

export function setConn(patch: Partial<ConnState>): void {
  Object.assign(conn, patch);
  notify();
}

export function connSnapshot(): ConnState {
  return { ...conn };
}

const AUTO_MIN_INTERVAL_MS = 30_000;
const MANUAL_MIN_INTERVAL_MS = 5_000;
let lastSentAt = 0;

/**
 * Ship the buffer + connection summary to the server, where it's logged.
 * Rate-limited here (and again server-side). Never throws — diagnostics
 * must not be able to break the app.
 */
export async function sendDiag(reason: string, code?: string, manual = false): Promise<boolean> {
  const now = Date.now();
  if (now - lastSentAt < (manual ? MANUAL_MIN_INTERVAL_MS : AUTO_MIN_INTERVAL_MS)) return false;
  lastSentAt = now;
  try {
    await postDiag({
      reason,
      ...(code ? { code } : {}),
      buildId: currentBuildId(),
      ua: navigator.userAgent,
      connection: connSnapshot(),
      entries: entries.slice(), // chronological
    });
    diag('diag', `sent (${reason})`);
    return true;
  } catch {
    diag('diag', `send failed (${reason})`);
    return false;
  }
}
