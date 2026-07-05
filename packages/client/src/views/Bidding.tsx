import { RiEyeLine, RiEyeOffLine } from '@remixicon/react';
import { useGame } from '../lib/useGame.tsx';
import { currentRound, NumberPad, PlayerTag, usePeek } from './parts.tsx';

export function Bidding() {
  const { view, me, tryAct } = useGame();
  const round = currentRound(view.rounds, view.currentRound);
  const myBid = round.bids[me.id] ?? null;
  // Secret mode: once the bid is in, hide it (a flashed screen reveals
  // nothing). Peek to check or change; auto-hides again.
  const [peek, setPeek] = usePeek();
  const hideMine = view.bidMode === 'secret' && myBid !== null && !peek;

  return (
    <div className="stack">
      <div className="field">
        <span>Your bid</span>
        {hideMine ? (
          <button className="card your-bid-card peekable" onClick={() => setPeek(true)}>
            Your bid is in: <strong>•</strong>
            <span className="peek-icon"><RiEyeLine size={16} /></span>
          </button>
        ) : (
          <>
            <NumberPad
              max={round.round}
              value={myBid}
              onPick={(bid) => tryAct({ type: 'submit_bid', playerId: me.id, bid })}
            />
            {myBid !== null && (
              <p className="hint">
                You can change your bid until everyone is in.
                {view.bidMode === 'secret' && (
                  <button className="peek-toggle" onClick={() => setPeek(false)}>
                    <RiEyeOffLine size={14} /> Hide
                  </button>
                )}
              </p>
            )}
          </>
        )}
      </div>

      <div className="field">
        <span>Waiting on</span>
        <ul className="status-list">
          {view.players.map((p) => (
            <li key={p.id} className={round.hasBid[p.id] ? 'done' : ''}>
              <div className="status-row">
                <div className="status-row-main">
                  <PlayerTag player={p} dealer={p.id === round.dealerId} />
                  <span className="status-mark">{round.hasBid[p.id] ? '✓ bid in' : '…'}</span>
                </div>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
