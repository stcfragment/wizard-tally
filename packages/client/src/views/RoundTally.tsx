import { useGame } from '../lib/useGame.tsx';
import { currentRound, PlayerTag } from './parts.tsx';

export function RoundTally() {
  const { view, tryAct } = useGame();
  const round = currentRound(view.rounds, view.currentRound);
  const scores = view.roundScores[view.currentRound - 1] ?? {};
  const last = view.currentRound === view.totalRounds;

  return (
    <div className="stack">
      <table className="tally-table">
        <thead>
          <tr>
            <th>Player</th>
            <th>Bid</th>
            <th>Took</th>
            <th>Score</th>
            <th>Total</th>
          </tr>
        </thead>
        <tbody>
          {view.players.map((p, i) => {
            const score = scores[p.id] ?? 0;
            return (
              <tr key={p.id} className="stagger" style={{ '--i': i } as React.CSSProperties}>
                <td><PlayerTag player={p} dealer={p.id === round.dealerId} /></td>
                <td>{round.bids[p.id]}</td>
                <td>{round.tricks[p.id]}</td>
                <td className={score >= 0 ? 'pos' : 'neg'}>
                  {score > 0 ? `+${score}` : score}
                </td>
                <td><strong>{view.totals[p.id] ?? 0}</strong></td>
              </tr>
            );
          })}
        </tbody>
      </table>

      <button className="btn primary" onClick={() => tryAct({ type: 'confirm_round' })}>
        {last ? 'Finish game' : `Start round ${view.currentRound + 1}`}
      </button>
    </div>
  );
}
