import type { RoundView } from '@wizard/shared';
import { useState } from 'react';
import { useGame } from '../lib/useGame.tsx';

export function Scoreboard({ sortByName = false }: { sortByName?: boolean }) {
  const { view, isHost } = useGame();
  const [editing, setEditing] = useState<number | null>(null);

  const editingRound = editing !== null ? view.rounds[editing - 1] : undefined;
  // Highlight the in-progress round only — a finished game's currentRound
  // stays parked at the last round and shouldn't keep the highlight.
  const live = view.phase !== 'finished' && view.phase !== 'abandoned';
  // Mid-game the columns follow seat (turn) order; finished pages sort by name.
  const players = sortByName
    ? [...view.players].sort((a, b) => a.name.localeCompare(b.name))
    : view.players;

  return (
    <div className="scoreboard">
      <div className="score-block">
      <table className="score-table">
        <thead>
          <tr>
            <th className="rnd">#</th>
            {players.map((p) => (
              <th key={p.id}>{p.name}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {/* Rows for rounds not dealt yet, so the game's full length is visible. */}
          {view.rounds.map((round, i) => {
            const scores = view.roundScores[i];
            const editable = isHost && scores !== null;
            return (
              <tr
                key={round.round}
                className={[
                  live && round.round === view.currentRound ? 'current' : '',
                  editable ? 'editable' : '',
                ].join(' ')}
                onClick={editable ? () => setEditing(round.round) : undefined}
              >
                <td className="rnd">{round.round}</td>
                {players.map((p) => (
                  <td key={p.id}>
                    {scores ? (
                      <>
                        <span className="cell-bid">
                          {round.bids[p.id]}/{round.tricks[p.id]}
                        </span>
                        <span className={`cell-score ${(scores[p.id] ?? 0) >= 0 ? 'pos' : 'neg'}`}>
                          {scores[p.id]}
                        </span>
                      </>
                    ) : (
                      <span className="cell-pending">·</span>
                    )}
                  </td>
                ))}
              </tr>
            );
          })}
          {Array.from({ length: view.totalRounds - view.rounds.length }, (_, i) => {
            const roundNo = view.rounds.length + i + 1;
            return (
              <tr key={roundNo}>
                <td className="rnd">{roundNo}</td>
                {players.map((p) => (
                  <td key={p.id}>
                    <span className="cell-pending">·</span>
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
        <tfoot>
          <tr>
            <td className="rnd">Σ</td>
            {players.map((p) => (
              <td key={p.id}>
                <strong>{view.totals[p.id] ?? 0}</strong>
              </td>
            ))}
          </tr>
        </tfoot>
      </table>
      </div>

      {editingRound && view.roundScores[editingRound.round - 1] && (
        <RoundEditor round={editingRound} onClose={() => setEditing(null)} />
      )}
    </div>
  );
}

function RoundEditor({ round, onClose }: { round: RoundView; onClose: () => void }) {
  const { view, act } = useGame();
  const [bids, setBids] = useState<Record<string, number>>(() =>
    Object.fromEntries(view.players.map((p) => [p.id, round.bids[p.id] ?? 0]))
  );
  const [tricks, setTricks] = useState<Record<string, number>>(() =>
    Object.fromEntries(view.players.map((p) => [p.id, round.tricks[p.id] ?? 0]))
  );
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const sum = Object.values(tricks).reduce((a, b) => a + b, 0);

  async function save() {
    setBusy(true);
    setError(null);
    const message = await act({ type: 'correct_round', round: round.round, bids, tricks });
    if (message) {
      setError(message);
      setBusy(false);
    } else {
      onClose();
    }
  }

  function clamp(n: number): number {
    return Math.max(0, Math.min(round.round, Math.floor(n)));
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h3>Correct round {round.round}</h3>
        <table className="edit-table">
          <thead>
            <tr>
              <th>Player</th>
              <th>Bid</th>
              <th>Took</th>
            </tr>
          </thead>
          <tbody>
            {view.players.map((p) => (
              <tr key={p.id}>
                <td>{p.name}</td>
                <td>
                  <input
                    type="number"
                    inputMode="numeric"
                    min={0}
                    max={round.round}
                    value={bids[p.id]}
                    onChange={(e) => setBids({ ...bids, [p.id]: clamp(Number(e.target.value)) })}
                  />
                </td>
                <td>
                  <input
                    type="number"
                    inputMode="numeric"
                    min={0}
                    max={round.round}
                    value={tricks[p.id]}
                    onChange={(e) => setTricks({ ...tricks, [p.id]: clamp(Number(e.target.value)) })}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className={sum === round.round ? 'hint' : 'error'}>
          Tricks total {sum} / {round.round}
        </p>
        {error && <p className="error">{error}</p>}
        <div className="modal-actions">
          <button className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy || sum !== round.round} onClick={save}>
            Save correction
          </button>
        </div>
      </div>
    </div>
  );
}
