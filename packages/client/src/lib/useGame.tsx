import type { GameAction, Player, PlayerView } from '@wizard/shared';
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { ApiError, eventsUrl, fetchView, sendAction } from './api.ts';
import { rememberGame } from './token.ts';
import { checkBuildId } from './version.ts';

export type ConnectionStatus = 'connecting' | 'connected' | 'reconnecting';

export type GameSession =
  | { kind: 'loading' }
  | { kind: 'join_required' } // valid game, unknown token, still in lobby
  | { kind: 'not_found' }
  | { kind: 'active'; view: PlayerView; status: ConnectionStatus };

export interface GameApi {
  session: GameSession;
  /** Sends an action; resolves with an error message to toast, or null on success. */
  act: (action: GameAction) => Promise<string | null>;
  /** Called by the join form after a successful join. */
  activate: (view: PlayerView) => void;
}

export function useGameSession(code: string): GameApi {
  const [session, setSession] = useState<GameSession>({ kind: 'loading' });
  const sourceRef = useRef<EventSource | null>(null);
  const activeRef = useRef(false);

  const openStream = useCallback(() => {
    sourceRef.current?.close();
    const source = new EventSource(eventsUrl(code));
    sourceRef.current = source;
    source.addEventListener('state', (e) => {
      const view = JSON.parse((e as MessageEvent).data) as PlayerView;
      setSession({ kind: 'active', view, status: 'connected' });
    });
    // Deploy detection: the reconnect after a server restart lands on the
    // new build, whose id triggers a reload (EventSource can't read headers).
    source.addEventListener('server', (e) => {
      const { buildId } = JSON.parse((e as MessageEvent).data) as { buildId?: string };
      checkBuildId(buildId);
    });
    source.onerror = () => {
      // EventSource retries natively; every reconnect gets a full snapshot.
      setSession((prev) =>
        prev.kind === 'active' ? { ...prev, status: 'reconnecting' } : prev
      );
    };
  }, [code]);

  const activate = useCallback(
    (view: PlayerView) => {
      activeRef.current = true;
      rememberGame(code);
      setSession({ kind: 'active', view, status: 'connecting' });
      openStream();
    },
    [code, openStream]
  );

  useEffect(() => {
    let cancelled = false;
    activeRef.current = false;
    setSession({ kind: 'loading' });

    const attempt = () => {
      fetchView(code)
        .then(({ view }) => {
          if (!cancelled) activate(view);
        })
        .catch((error: unknown) => {
          if (cancelled) return;
          if (error instanceof ApiError && error.status === 404) {
            setSession({ kind: 'not_found' });
          } else if (error instanceof ApiError && error.status === 403) {
            setSession({ kind: 'join_required' });
          } else {
            // transient (server restarting, offline) — keep trying
            setTimeout(attempt, 1500);
          }
        });
    };
    attempt();

    return () => {
      cancelled = true;
      sourceRef.current?.close();
      sourceRef.current = null;
    };
  }, [code]); // eslint-disable-line react-hooks/exhaustive-deps

  const act = useCallback(
    async (action: GameAction): Promise<string | null> => {
      try {
        await sendAction(code, action);
        return null; // the SSE echo delivers the new state
      } catch (error) {
        return error instanceof Error ? error.message : 'Something went wrong.';
      }
    },
    [code]
  );

  return { session, act, activate };
}

/** Context for screens below Game: a guaranteed view + helpers. */
export interface GameContextValue {
  view: PlayerView;
  me: Player;
  isHost: boolean;
  act: (action: GameAction) => Promise<string | null>;
  /** Fire an action and surface any rejection as a toast. */
  tryAct: (action: GameAction) => void;
  toast: string | null;
}

export const GameContext = createContext<GameContextValue | null>(null);

export function useGame(): GameContextValue {
  const ctx = useContext(GameContext);
  if (!ctx) throw new Error('useGame outside GameContext');
  return ctx;
}
