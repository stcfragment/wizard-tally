import { MIN_PLAYERS, roundsForPlayers } from '@wizard/shared';
import { RiCloseLine, RiDraggable } from '@remixicon/react';
import { useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { useGame } from '../lib/useGame.tsx';
import { PlayerTag } from './parts.tsx';

const LIST_GAP = 8; // keep in sync with .player-list gap in styles.css

interface DragState {
  id: string;
  from: number;
  current: number;
  /** Raw finger travel from the drag start, clamped to the list bounds. */
  delta: number;
}

export function Lobby() {
  const { view, isHost, tryAct } = useGame();
  // The first dealer is whoever tops the seating order — no pick step.
  const canStart = view.players.length >= MIN_PLAYERS;

  const [drag, setDrag] = useState<DragState | null>(null);
  // Optimistic order shown between releasing a drag and the server echo.
  const [previewOrder, setPreviewOrder] = useState<string[] | null>(null);
  const slotHeight = useRef(0);
  const startY = useRef(0);

  useEffect(() => {
    // Any state echo supersedes the optimistic order.
    setPreviewOrder(null);
  }, [view.version]);

  const liveIds = view.players.map((p) => p.id);
  const ids = previewOrder ? previewOrder.filter((id) => liveIds.includes(id)) : liveIds;
  const players = ids
    .map((id) => view.players.find((p) => p.id === id))
    .filter((p) => p !== undefined);

  // IMPORTANT: the DOM order of rows never changes during a drag — React
  // moving the dragged node would silently release its pointer capture and
  // strand the drag. Rows are shifted visually with transforms only; the
  // reorder is committed on release.
  function rowStyle(index: number): CSSProperties | undefined {
    if (!drag) return undefined;
    if (index === drag.from) return { transform: `translateY(${drag.delta}px)` };
    const slide = 'transform 0.12s ease';
    if (drag.from < index && index <= drag.current) {
      return { transform: `translateY(-${slotHeight.current}px)`, transition: slide };
    }
    if (drag.current <= index && index < drag.from) {
      return { transform: `translateY(${slotHeight.current}px)`, transition: slide };
    }
    return { transition: slide };
  }

  function onHandleDown(e: React.PointerEvent<HTMLElement>, id: string, index: number) {
    const row = e.currentTarget.closest('li');
    if (!row) return;
    slotHeight.current = row.getBoundingClientRect().height + LIST_GAP;
    startY.current = e.clientY;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag({ id, from: index, current: index, delta: 0 });
  }

  function onHandleMove(e: React.PointerEvent<HTMLElement>) {
    if (!drag) return;
    const max = (ids.length - 1 - drag.from) * slotHeight.current;
    const min = -drag.from * slotHeight.current;
    const delta = Math.max(min, Math.min(max, e.clientY - startY.current));
    const current = drag.from + Math.round(delta / slotHeight.current);
    setDrag({ ...drag, current, delta });
  }

  function onHandleUp() {
    if (!drag) return;
    const { id, from, current } = drag;
    setDrag(null);
    if (current !== from) {
      const order = ids.filter((x) => x !== id);
      order.splice(current, 0, id);
      setPreviewOrder(order); // hold the new order until the echo lands
      tryAct({ type: 'reorder', playerIds: order });
    }
  }

  return (
    <div className="lobby">
      <div className="card room-card">
        <p>Room code</p>
        <div className="big-code">{view.code}</div>
        <button
          className="btn ghost small"
          onClick={() => {
            void navigator.clipboard?.writeText(`${location.origin}/g/${view.code}`);
          }}
        >
          Copy link
        </button>
      </div>

      <div className="field">
        <span>
          Players ({view.players.length}/6)
          {canStart && ` — ${roundsForPlayers(view.players.length)} rounds`}
        </span>
        {isHost && (
          <p className="hint">
            Drag the handles to match the seating order at the table — whoever is on top
            deals first.
          </p>
        )}
        <ul className="player-list">
          {players.map((p, i) => (
            <li
              key={p.id}
              className={`player-li ${drag?.id === p.id ? 'dragging' : ''}`}
              style={rowStyle(i)}
            >
              <div className="player-row-wrap">
                <div
                  className={`player-row ${i === 0 ? 'dealer' : ''} ${isHost && !p.isHost ? 'has-kick' : ''}`}
                >
                  <PlayerTag player={p} dealer={i === 0} suffix={p.isHost ? 'host' : undefined} />
                </div>
                {isHost && !p.isHost && (
                  <button
                    className="kick-inline"
                    aria-label={`Remove ${p.name}`}
                    onClick={() => {
                      if (confirm(`Remove ${p.name} from the game?`)) {
                        tryAct({ type: 'kick', playerId: p.id });
                      }
                    }}
                  >
                    <RiCloseLine size={16} />
                  </button>
                )}
              </div>
              {isHost && (
                <span
                  className="drag-handle"
                  role="button"
                  aria-label={`Drag to move ${p.name}`}
                  onPointerDown={(e) => onHandleDown(e, p.id, i)}
                  onPointerMove={onHandleMove}
                  onPointerUp={onHandleUp}
                  onPointerCancel={onHandleUp}
                >
                  <RiDraggable size={18} />
                </span>
              )}
            </li>
          ))}
        </ul>
      </div>

      <div className="field">
        <span>Bid reveal</span>
        <div className="segmented">
          <button
            className={view.bidMode === 'open' ? 'on' : ''}
            disabled={!isHost}
            onClick={() => tryAct({ type: 'set_bid_mode', bidMode: 'open' })}
          >
            Open
            <small>revealed once everyone has bid</small>
          </button>
          <button
            className={view.bidMode === 'secret' ? 'on' : ''}
            disabled={!isHost}
            onClick={() => tryAct({ type: 'set_bid_mode', bidMode: 'secret' })}
          >
            Secret
            <small>hidden until tricks are counted</small>
          </button>
        </div>
      </div>

      {isHost ? (
        <button className="btn primary" disabled={!canStart} onClick={() => tryAct({ type: 'start' })}>
          {canStart ? 'Start game' : `Need ${MIN_PLAYERS - view.players.length} more player(s)`}
        </button>
      ) : (
        <p className="hint centered-text">Waiting for the host to start…</p>
      )}
    </div>
  );
}
