import type { BidMode, ErrorCode, GameAction, GameState, HistorySummary, PlayerView } from '@wizard/shared';
import { applyAction, createGame, historySummary, MAX_NAME_LENGTH, setAvatar, setConnected, validPlayerName, viewFor } from '@wizard/shared';
import { logEvent, loggableKey } from './log.ts';
import { newRoomCode, normalizeRoomCode } from './roomCode.ts';
import type { GameStore } from './store/GameStore.ts';

export type ApiErrorCode = ErrorCode | 'UNKNOWN_GAME' | 'UNKNOWN_TOKEN' | 'BAD_REQUEST' | 'TOO_MANY';

export interface ApiError {
  code: ApiErrorCode;
  message: string;
}

export type Result<T> = { ok: true; value: T } | { ok: false; error: ApiError };

function err<T>(code: ApiErrorCode, message: string): Result<T> {
  return { ok: false, error: { code, message } };
}

/**
 * Who is making the request. `keys` are identity keys in preference order —
 * 'google:<sub>' (signed-in, from the session cookie) before 'guest:<uuid>'
 * (the device-local token). A request may carry both; any key that maps to a
 * seat in a game resolves it, which is what lets a guest who signs in
 * mid-game keep their seat.
 */
export interface Identity {
  keys: string[];
  avatarUrl?: string;
}

/** Legacy games persisted raw guest UUIDs before identity keys existed. */
function asIdentityKey(key: string): string {
  return key.startsWith('guest:') || key.startsWith('google:') ? key : `guest:${key}`;
}

interface GameEntry {
  state: GameState;
  identities: Map<string, string>; // identityKey → playerId
  lastActivityAt: number;
}

// Returns the write's promise (or void) so the manager can notice a failed write to a
// dead connection and reap the subscriber — see deliver()/reap().
type Subscriber = (view: PlayerView) => void | Promise<unknown>;

interface SubEntry {
  playerId: string;
  send: Subscriber;
  onClose?: () => void;
}

const PRESENCE_GRACE_MS = 5_000;

// Abuse caps and janitor policy — sized for friends + internet strangers.
const MAX_STREAMS_PER_PLAYER = 4; // multi-tab allowance per seat per game
const MAX_GAMES_PER_IDENTITY = 10;
const MAX_ACTIVE_GAMES = 200;
const EVICT_FINISHED_AFTER_MS = 24 * 3600_000;
const IDLE_LOBBY_MS = 24 * 3600_000;
const IDLE_ACTIVE_MS = 14 * 24 * 3600_000;
const PURGE_ABANDONED_AFTER_MS = 30 * 24 * 3600_000;

function isOver(state: GameState): boolean {
  return state.phase === 'finished' || state.phase === 'abandoned';
}

export class GameManager {
  private games = new Map<string, GameEntry>();
  private subscribers = new Map<string, Set<SubEntry>>();
  private presence = new Map<string, { count: number; timer: ReturnType<typeof setTimeout> | null }>();

  constructor(private store: GameStore) {}

  async init(): Promise<void> {
    await this.store.init();
    for (const game of await this.store.loadActive()) {
      // Nobody is connected right after a boot.
      let state = game.state;
      for (const player of state.players) state = setConnected(state, player.id, false);
      const identities = new Map(
        Object.entries(game.tokens).map(([key, playerId]) => [asIdentityKey(key), playerId])
      );
      this.games.set(state.code, {
        state,
        identities,
        lastActivityAt: game.updatedAt ?? Date.now(),
      });
    }
  }

  private async persist(entry: GameEntry): Promise<void> {
    await this.store.save({ state: entry.state, tokens: Object.fromEntries(entry.identities) });
  }

  private broadcast(code: string): void {
    const entry = this.games.get(code);
    if (!entry) return;
    // Snapshot the set: deliver() may reap (mutate) it on a failed write.
    for (const sub of [...(this.subscribers.get(code) ?? [])]) {
      this.deliver(code, sub, viewFor(entry.state, sub.playerId));
    }
  }

  /**
   * Push a view to one subscriber, reaping it if the write fails. Writing to a
   * dropped connection is how a dead stream is detected on Cloud Run (client
   * disconnects often aren't signalled), so this is the fast path that keeps the
   * per-player stream count honest between the slower ping-based cleanups.
   */
  private deliver(code: string, sub: SubEntry, view: PlayerView): void {
    let result: void | Promise<unknown>;
    try {
      result = sub.send(view);
    } catch {
      this.reap(code, sub, 'write_failed');
      return;
    }
    if (result && typeof (result as Promise<unknown>).then === 'function') {
      (result as Promise<unknown>).catch(() => this.reap(code, sub, 'write_failed'));
    }
  }

  /** Remove a subscriber and release its presence slot. Idempotent: a stream that is
   *  reaped here and later unsubscribes (or vice versa) only decrements presence once. */
  private reap(code: string, sub: SubEntry, reason: 'closed' | 'write_failed' | 'displaced'): void {
    if (!this.subscribers.get(code)?.delete(sub)) return;
    sub.onClose?.();
    this.markPresence(code, sub.playerId, -1);
    logEvent('stream_close', {
      code,
      seat: sub.playerId,
      reason,
      streams: this.countStreams(code, sub.playerId),
    });
  }

  private countStreams(code: string, playerId: string): number {
    let n = 0;
    for (const s of this.subscribers.get(code) ?? []) if (s.playerId === playerId) n += 1;
    return n;
  }

  /**
   * Whether this identity may open a stream on this game — resolves identity/game.
   * Called BEFORE the SSE response is upgraded so an unknown game or token gets a
   * real 404/403 instead of a 200 that closes immediately (which EventSource treats
   * as a normal end and retries instantly). There is deliberately no stream-count
   * check here: subscribe() never refuses, it displaces — see the comment there.
   */
  canSubscribe(code: string, identity: Identity): Result<void> {
    const resolved = this.resolve(code, identity);
    if (!resolved.ok) return resolved;
    return { ok: true, value: undefined };
  }

  /** The server's count of open streams for this identity's seat (null if it can't resolve). */
  streamInfo(code: string, identity: Identity): { streams: number; max: number } | null {
    const resolved = this.resolve(code, identity);
    if (!resolved.ok) return null;
    const { entry, playerId } = resolved.value;
    return { streams: this.countStreams(entry.state.code, playerId), max: MAX_STREAMS_PER_PLAYER };
  }

  activeGameCount(): number {
    return this.games.size;
  }

  private resolve(code: string, identity: Identity): Result<{ entry: GameEntry; playerId: string }> {
    const entry = this.games.get(normalizeRoomCode(code));
    if (!entry) return err('UNKNOWN_GAME', 'Game not found.');
    for (const key of identity.keys) {
      const playerId = entry.identities.get(key);
      if (playerId) return { ok: true, value: { entry, playerId } };
    }
    return err('UNKNOWN_TOKEN', 'You are not part of this game.');
  }

  async create(
    name: string,
    bidMode: BidMode,
    identity: Identity
  ): Promise<Result<{ code: string; playerId: string; view: PlayerView }>> {
    const trimmed = name.trim();
    if (!validPlayerName(name)) {
      return err('INVALID_NAME', `Enter a name (max ${MAX_NAME_LENGTH} characters).`);
    }
    let activeTotal = 0;
    let activeMine = 0;
    for (const entry of this.games.values()) {
      if (isOver(entry.state)) continue;
      activeTotal += 1;
      if (identity.keys.some((key) => entry.identities.has(key))) activeMine += 1;
    }
    if (activeTotal >= MAX_ACTIVE_GAMES) {
      return err('TOO_MANY', 'The server is at capacity — try again later.');
    }
    if (activeMine >= MAX_GAMES_PER_IDENTITY) {
      return err('TOO_MANY', 'You already have too many open games.');
    }
    const code = newRoomCode((c) => {
      const existing = this.games.get(c);
      return !!existing && existing.state.phase !== 'finished' && existing.state.phase !== 'abandoned';
    });
    const { state, hostId } = createGame({
      id: crypto.randomUUID(),
      code,
      hostName: trimmed,
      bidMode,
      hostAvatarUrl: identity.avatarUrl,
      now: Date.now(),
    });
    const entry: GameEntry = {
      state,
      identities: new Map([[identity.keys[0]!, hostId]]),
      lastActivityAt: Date.now(),
    };
    this.games.set(code, entry);
    await this.persist(entry);
    logEvent('lobby_created', {
      gameId: state.id,
      code,
      host: loggableKey(identity.keys[0]!),
    });
    return { ok: true, value: { code, playerId: hostId, view: viewFor(state, hostId) } };
  }

  /** New players join in the lobby; a known identity rejoins in any phase. */
  async join(
    code: string,
    identity: Identity,
    name: string
  ): Promise<Result<{ playerId: string; view: PlayerView }>> {
    const entry = this.games.get(normalizeRoomCode(code));
    if (!entry) return err('UNKNOWN_GAME', 'Game not found.');

    for (const key of identity.keys) {
      const existing = entry.identities.get(key);
      if (existing) {
        await this.refreshAvatar(entry, existing, identity);
        return { ok: true, value: { playerId: existing, view: viewFor(entry.state, existing) } };
      }
    }

    const result = applyAction(
      entry.state,
      { type: 'join', name, avatarUrl: identity.avatarUrl },
      { playerId: null, now: Date.now() }
    );
    if (!result.ok) return { ok: false, error: result.error };
    entry.state = result.state;
    entry.identities.set(identity.keys[0]!, result.joinedPlayerId!);
    entry.lastActivityAt = Date.now();
    await this.persist(entry);
    this.broadcast(entry.state.code);
    return { ok: true, value: { playerId: result.joinedPlayerId!, view: viewFor(entry.state, result.joinedPlayerId!) } };
  }

  /**
   * Finished-game permalink: no identity needed — the 122-bit id IS the
   * capability, and a finished game has nothing left to redact. Reads the
   * store directly (finished games leave memory on restart/janitor).
   */
  async history(id: string): Promise<Result<PlayerView>> {
    const game = await this.store.loadById(id);
    if (!game || (game.state.phase !== 'finished' && game.state.phase !== 'abandoned')) {
      return err('UNKNOWN_GAME', 'Game not found.');
    }
    return { ok: true, value: viewFor(game.state, game.state.players[0]!.id) };
  }

  /**
   * The caller's past games, newest first. Identity-scoped on purpose: a
   * global list would hand out permalink capabilities for everyone's games.
   */
  async historyFor(identity: Identity, limit = 20): Promise<HistorySummary[]> {
    const finished = await this.store.listFinishedGames(500);
    const mine = finished.filter((game) =>
      identity.keys.some((key) => Object.hasOwn(game.tokens, key))
    );
    return mine.slice(0, limit).map((game) => {
      const key = identity.keys.find((k) => Object.hasOwn(game.tokens, k));
      const playerId = key ? game.tokens[key] : undefined;
      const you = game.state.players.find((p) => p.id === playerId)?.name;
      return { ...historySummary(game.state), ...(you ? { you } : {}) };
    });
  }

  view(code: string, identity: Identity): Result<PlayerView> {
    const resolved = this.resolve(code, identity);
    if (!resolved.ok) return resolved;
    const { entry, playerId } = resolved.value;
    return { ok: true, value: viewFor(entry.state, playerId) };
  }

  /** Identity keys in seat order, guest tokens hashed — safe for event logs. */
  private playersForLog(entry: GameEntry): string[] {
    const keyOf = new Map<string, string>();
    for (const [key, playerId] of entry.identities) {
      if (!keyOf.has(playerId)) keyOf.set(playerId, key);
    }
    return entry.state.players.map((p) => {
      const key = keyOf.get(p.id);
      return key ? loggableKey(key) : 'unknown';
    });
  }

  private minutesSinceCreate(entry: GameEntry, end = Date.now()): number {
    return Math.max(0, Math.round((end - entry.state.createdAt) / 60_000));
  }

  async act(code: string, identity: Identity, action: GameAction): Promise<Result<PlayerView>> {
    const resolved = this.resolve(code, identity);
    if (!resolved.ok) return resolved;
    const { entry, playerId } = resolved.value;

    const prevPhase = entry.state.phase;
    const prevRound = entry.state.currentRound;
    const result = applyAction(entry.state, action, { playerId, now: Date.now() });
    if (!result.ok) return { ok: false, error: result.error };
    entry.state = result.state;
    entry.lastActivityAt = Date.now();

    const next = entry.state;
    if (action.type === 'start') {
      logEvent('game_started', {
        gameId: next.id,
        code: next.code,
        playerCount: next.players.length,
        bidMode: next.bidMode,
        totalRounds: next.totalRounds,
        players: this.playersForLog(entry),
      });
    } else if (next.phase === 'finished' && prevPhase !== 'finished') {
      logEvent('game_finished', {
        gameId: next.id,
        code: next.code,
        playerCount: next.players.length,
        totalRounds: next.totalRounds,
        durationMinutes: this.minutesSinceCreate(entry, next.finishedAt ?? Date.now()),
        winningScore: historySummary(next).standings[0]?.total ?? 0,
        players: this.playersForLog(entry),
      });
    } else if (next.phase === 'abandoned' && prevPhase !== 'abandoned') {
      logEvent('game_abandoned', {
        gameId: next.id,
        code: next.code,
        playerCount: next.players.length,
        round: prevRound,
        phase: prevPhase,
        reason: 'player',
        durationMinutes: this.minutesSinceCreate(entry),
        players: this.playersForLog(entry),
      });
    }

    // A kicked player's identity must stop working (for this game only).
    if (action.type === 'kick') {
      for (const [key, p] of entry.identities) {
        if (p === action.playerId) entry.identities.delete(key);
      }
    }

    await this.persist(entry);
    this.broadcast(entry.state.code);
    return { ok: true, value: viewFor(entry.state, playerId) };
  }

  /**
   * Register an SSE subscriber. Sends the current view immediately (that IS
   * the hydration), marks the player connected, and returns an unsubscribe
   * function that starts the 5 s presence-grace timer.
   */
  subscribe(
    code: string,
    identity: Identity,
    send: Subscriber,
    onClose?: () => void
  ): Result<() => void> {
    const resolved = this.resolve(code, identity);
    if (!resolved.ok) return resolved;
    const { entry, playerId } = resolved.value;
    const normalizedCode = entry.state.code;

    void this.refreshAvatar(entry, playerId, identity);

    let subs = this.subscribers.get(normalizedCode);
    if (!subs) {
      subs = new Set();
      this.subscribers.set(normalizedCode, subs);
    }
    const player = loggableKey(identity.keys[0] ?? '');
    // At the cap, displace the OLDEST of this seat's streams rather than refuse. The
    // server can't reliably tell a zombie from a live stream: Cloud Run's proxy keeps
    // the backend connection open after a phone drops, so no abort fires and ping
    // writes succeed into the proxy's buffer. A reconnect is the strongest signal that
    // an earlier stream is dead — refusing it (the old TOO_MANY) locked a seat out for
    // good once four zombies had piled up. A displaced LIVE stream (a real extra tab)
    // simply reconnects and displaces the next-oldest; the cap still bounds resources.
    while (this.countStreams(normalizedCode, playerId) >= MAX_STREAMS_PER_PLAYER) {
      let oldest: SubEntry | undefined;
      for (const s of subs) {
        if (s.playerId === playerId) {
          oldest = s; // Sets iterate in insertion order: first match is the oldest
          break;
        }
      }
      if (!oldest) break;
      this.reap(normalizedCode, oldest, 'displaced');
    }
    const sub: SubEntry = { playerId, send, ...(onClose ? { onClose } : {}) };
    subs.add(sub);
    this.markPresence(normalizedCode, playerId, +1);
    logEvent('stream_open', {
      code: normalizedCode,
      seat: playerId,
      player,
      streams: this.countStreams(normalizedCode, playerId),
    });

    // The initial view IS the hydration; deliver() so a write to an already-dead
    // connection reaps the slot instead of leaking it.
    this.deliver(normalizedCode, sub, viewFor(entry.state, playerId));

    return {
      ok: true,
      value: () => this.reap(normalizedCode, sub, 'closed'),
    };
  }

  private markPresence(code: string, playerId: string, delta: 1 | -1): void {
    const key = `${code}:${playerId}`;
    if (!this.games.has(code)) {
      // Evicted game: a straggling unsubscribe must not recreate presence state.
      this.presence.delete(key);
      return;
    }
    const p = this.presence.get(key) ?? { count: 0, timer: null };
    p.count += delta;
    this.presence.set(key, p);

    if (p.timer) {
      clearTimeout(p.timer);
      p.timer = null;
    }

    if (p.count > 0) {
      void this.setPresence(code, playerId, true);
    } else {
      p.timer = setTimeout(() => {
        const latest = this.presence.get(key);
        if (latest && latest.count <= 0) void this.setPresence(code, playerId, false);
      }, PRESENCE_GRACE_MS);
    }
  }

  private async setPresence(code: string, playerId: string, connected: boolean): Promise<void> {
    const entry = this.games.get(code);
    if (!entry) return;
    const next = setConnected(entry.state, playerId, connected);
    if (next === entry.state) return;
    entry.state = next;
    entry.lastActivityAt = Date.now();
    await this.persist(entry);
    this.broadcast(code);
  }

  /** Catch a seat's avatar up to the identity's current one (stamped at join otherwise). */
  private async refreshAvatar(entry: GameEntry, playerId: string, identity: Identity): Promise<void> {
    if (!identity.avatarUrl) return;
    const next = setAvatar(entry.state, playerId, identity.avatarUrl);
    if (next === entry.state) return;
    entry.state = next;
    await this.persist(entry);
    this.broadcast(entry.state.code);
  }

  /** Drop a game from memory: close its streams, cancel presence timers, forget it. */
  private evict(code: string): void {
    const streams = this.subscribers.get(code)?.size ?? 0;
    if (streams > 0) logEvent('streams_evicted', { code, streams });
    for (const sub of this.subscribers.get(code) ?? []) sub.onClose?.();
    this.subscribers.delete(code);
    for (const [key, p] of this.presence) {
      if (key.startsWith(`${code}:`)) {
        if (p.timer) clearTimeout(p.timer);
        this.presence.delete(key);
      }
    }
    this.games.delete(code);
  }

  /**
   * Janitor pass, called on a timer in production and directly by tests.
   * Finished/abandoned games leave memory after a day (finished rows stay in
   * the store for history; abandoned rows are purged after 30 days). Idle
   * lobbies and long-dead active games are abandoned outright.
   */
  async sweep(now: number): Promise<void> {
    for (const [code, entry] of this.games) {
      const idleMs = now - entry.lastActivityAt;
      if (isOver(entry.state)) {
        if (now - (entry.state.finishedAt ?? entry.lastActivityAt) >= EVICT_FINISHED_AFTER_MS) {
          this.evict(code);
        }
        continue;
      }
      const idleLimit = entry.state.phase === 'lobby' ? IDLE_LOBBY_MS : IDLE_ACTIVE_MS;
      if (idleMs < idleLimit) continue;
      const host = entry.state.players.find((p) => p.isHost)!;
      const prevPhase = entry.state.phase;
      const prevRound = entry.state.currentRound;
      const result = applyAction(entry.state, { type: 'abandon' }, { playerId: host.id, now });
      if (result.ok) {
        entry.state = result.state;
        await this.persist(entry);
        logEvent('game_abandoned', {
          gameId: entry.state.id,
          code: entry.state.code,
          playerCount: entry.state.players.length,
          round: prevRound,
          phase: prevPhase,
          reason: 'janitor',
          durationMinutes: this.minutesSinceCreate(entry, now),
          players: this.playersForLog(entry),
        });
      }
      this.evict(code);
    }
    await this.store.deleteAbandonedBefore(now - PURGE_ABANDONED_AFTER_MS);
  }

  /** Hourly sweep; returns a stop function. Tests call sweep() directly instead. */
  startJanitor(intervalMs = 3_600_000): () => void {
    const timer = setInterval(() => void this.sweep(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }
}

export function statusForError(code: ApiErrorCode): number {
  switch (code) {
    case 'UNKNOWN_GAME':
      return 404;
    case 'TOO_MANY':
      return 429;
    case 'UNKNOWN_TOKEN':
    case 'NOT_HOST':
    case 'NOT_ALLOWED':
    case 'NOT_IN_GAME':
      return 403;
    case 'BAD_PHASE':
    case 'GAME_FULL':
    case 'NAME_TAKEN':
    case 'TOO_FEW_PLAYERS':
    case 'BIDS_LOCKED':
      return 409;
    default:
      return 400;
  }
}
