import type { Player } from '@wizard/shared';
import { rankByTotal } from '@wizard/shared';
import { Avatar } from './parts.tsx';

/**
 * Olympic-style podium: silver left, gold center, bronze right, each with
 * avatar, name, and score above the block. Ranks are competition-style
 * (see rankByTotal): ties share the number, block color, and height, and the
 * place after a tie is skipped — a tie for first is two golds and a bronze,
 * no silver. EVERY player ranked 1–3 stands on the podium, so a tie for
 * third puts two bronze blocks side by side rather than dropping one player
 * to the table below (which is what happened when spots were filled by
 * index: the tied player who happened to sit later fell off). 4th+ are in
 * the score table below.
 */
export function Podium({ players, totals }: { players: Player[]; totals: Record<string, number> }) {
  const onPodium = rankByTotal(players, totals).filter((s) => s.rank <= 3);
  const byRank = (rank: number) => onPodium.filter((s) => s.rank === rank);
  const spots = [...byRank(2), ...byRank(1), ...byRank(3)];

  return (
    <div className="podium">
      {spots.map(({ player, rank }) => (
        <div key={player.id} className={`podium-spot podium-${rank}`}>
          <Avatar url={player.avatarUrl} name={player.name} seat={player.seat} />
          <span className="podium-name">{player.name}</span>
          <span className="podium-score">{totals[player.id] ?? 0}</span>
          <div className="podium-block">{rank}</div>
        </div>
      ))}
    </div>
  );
}
