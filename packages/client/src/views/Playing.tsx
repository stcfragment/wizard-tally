import type { Player } from '@wizard/shared';
import { RiEyeLine, RiEyeOffLine } from '@remixicon/react';
import { useState } from 'react';
import { useGame } from '../lib/useGame.tsx';
import { currentRound, NumberPad, PlayerTag, usePeek } from './parts.tsx';

export function Playing() {
  const { view, me, isHost, tryAct } = useGame();
  const round = currentRound(view.rounds, view.currentRound);
  const myTricks = round.tricks[me.id] ?? null;
  const open = view.bidMode === 'open';
  const [forPlayer, setForPlayer] = useState<string | null>(null);
  const [peek, setPeek] = usePeek();

  function PlayerRow({ p }: { p: Player }) {
    const bid = round.bids[p.id];
    const tricks = round.tricks[p.id];
    return (
      <li className={tricks !== null ? 'done' : ''}>
        <div className="status-row">
          <button
            className="status-row-main"
            disabled={!isHost || p.id === me.id}
            onClick={() => setForPlayer(forPlayer === p.id ? null : p.id)}
          >
            <PlayerTag player={p} dealer={p.id === round.dealerId} />
            <span className="bid-took">
              {open && (
                <>
                  bid <strong>{bid ?? '·'}</strong>{' · '}
                </>
              )}
              took <strong>{tricks ?? '…'}</strong>
            </span>
          </button>
          {isHost && forPlayer === p.id && (
            <div className="host-entry">
              <p className="hint">Enter {p.name}'s tricks for them:</p>
              <NumberPad
                max={round.round}
                value={tricks ?? null}
                onPick={(t) => {
                  tryAct({ type: 'submit_tricks', playerId: p.id, tricks: t });
                  setForPlayer(null);
                }}
              />
            </div>
          )}
        </div>
      </li>
    );
  }

  return (
    <div className="stack">
      {view.trickMismatch && (
        <div className="banner error-banner">
          Entered tricks add up to {view.trickMismatch.sum}, but this round has{' '}
          {view.trickMismatch.expected}. Fix your numbers below.
        </div>
      )}

      {!open && (
        <button className="card your-bid-card peekable" onClick={() => setPeek(!peek)}>
          Your bid: <strong>{peek ? round.bids[me.id] ?? '—' : '•'}</strong>
          <span className="peek-icon">
            {peek ? <RiEyeOffLine size={16} /> : <RiEyeLine size={16} />}
          </span>
        </button>
      )}

      <div className="field">
        <span>Tricks you took</span>
        <NumberPad
          max={round.round}
          value={myTricks}
          onPick={(tricks) => tryAct({ type: 'submit_tricks', playerId: me.id, tricks })}
        />
      </div>

      <div className="field">
        <span>{open ? 'Bids & tricks' : 'Entered so far'}</span>
        <ul className="status-list">
          {view.players.map((p) => (
            <PlayerRow key={p.id} p={p} />
          ))}
        </ul>
        {isHost && <p className="hint">Tap a player to enter their tricks for them.</p>}
      </div>
    </div>
  );
}
