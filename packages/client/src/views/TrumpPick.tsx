import type { Suit } from '@wizard/shared';
import { RiVipCrownFill } from '@remixicon/react';
import { useGame } from '../lib/useGame.tsx';
import { currentRound, PlayerTag, SuitIcon, SUIT_NAMES } from './parts.tsx';

const PICKABLE: readonly Suit[] = ['spades', 'hearts', 'diamonds', 'clubs'];

export function TrumpPick() {
  const { view, me, tryAct } = useGame();
  const round = currentRound(view.rounds, view.currentRound);
  const dealer = view.players.find((p) => p.id === round.dealerId);
  const isDealer = me.id === round.dealerId;

  return (
    <div className="stack">
      {isDealer ? (
        <div className="field">
          <span>Pick the trump suit</span>
          <div className="trump-grid">
            {PICKABLE.map((suit) => (
              <button
                key={suit}
                className={`trump-big suit-${suit}`}
                aria-label={SUIT_NAMES[suit]}
                onClick={() => tryAct({ type: 'set_trump', suit })}
              >
                <SuitIcon suit={suit} />
              </button>
            ))}
            <button
              className="trump-big trump-none"
              onClick={() => tryAct({ type: 'set_trump', suit: 'none' })}
            >
              No trump
            </button>
          </div>
        </div>
      ) : (
        <p className="waiting-note">
          Waiting for{' '}
          <strong>
            <RiVipCrownFill className="crown-inline" size="1em" />{' '}
            {dealer?.name ?? 'the dealer'}
          </strong>{' '}
          to deal and pick the trump suit…
        </p>
      )}

      <div className="field">
        <span>Players</span>
        <ul className="status-list">
          {view.players.map((p) => (
            <li key={p.id}>
              <PlayerTag player={p} dealer={p.id === round.dealerId} />
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
