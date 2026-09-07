import type { BidMode, GameAction, PlayerView } from '@wizard/shared';
import { getToken } from './token.ts';
import { checkBuildId } from './version.ts';

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string
  ) {
    super(message);
  }
}

export async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: {
      'content-type': 'application/json',
      'x-player-token': getToken(),
      ...init?.headers,
    },
  });
  checkBuildId(res.headers.get('x-build-id'));
  const body = (await res.json().catch(() => null)) as
    | (T & { error?: { code: string; message: string } })
    | null;
  if (!res.ok) {
    const error = body?.error;
    throw new ApiError(res.status, error?.code ?? 'UNKNOWN', error?.message ?? 'Something went wrong.');
  }
  return body as T;
}

export function createGame(name: string, bidMode: BidMode) {
  return request<{ code: string; playerId: string; view: PlayerView }>('/api/games', {
    method: 'POST',
    body: JSON.stringify({ name, bidMode }),
  });
}

export function joinGame(code: string, name: string) {
  return request<{ playerId: string; view: PlayerView }>(`/api/games/${code}/join`, {
    method: 'POST',
    body: JSON.stringify({ name }),
  });
}

export function fetchView(code: string) {
  return request<{ view: PlayerView }>(`/api/games/${code}`);
}

export function sendAction(code: string, action: GameAction) {
  return request<{ view: PlayerView }>(`/api/games/${code}/actions`, {
    method: 'POST',
    body: JSON.stringify({ action }),
  });
}

export function eventsUrl(code: string): string {
  // No token here: EventSource authenticates via the httpOnly wizard_guest
  // cookie, which the server set on the fetchView/join that always precedes
  // opening the stream. Keeps the bearer token out of proxy logs.
  return `/api/games/${code}/events`;
}

/** Client diagnostics report (see lib/diag.ts). The server logs it; 204 on success. */
export function postDiag(report: unknown) {
  return request<null>('/api/diag', { method: 'POST', body: JSON.stringify(report) });
}
