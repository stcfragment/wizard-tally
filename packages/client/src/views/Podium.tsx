import type { Player } from '@wizard/shared';
import { Avatar } from './parts.tsx';

/**
 * Olympic-style podium for the top three: silver left, gold center, bronze
 * right, each with avatar, name, and score above the block. 4th+ don't make
 * the podium — they're in the score table below.
 */
export function Podium({ players, totals }: { players: Player[]; totals: Record<string, number> }) {
  const ranked = [...players].sort((a, b) => (totals[b.id] ?? 0) - (totals[a.id] ?? 0));
  // Competition ranking: ties share the number (and block color/height);
  // the place after a tie is skipped — 290/290 puts two silver-2s side by
  // side, and a tie for first is two golds with bronze third.
  const ranks: number[] = [];
  ranked.forEach((p, i) => {
    ranks[i] =
      i > 0 && (totals[p.id] ?? 0) === (totals[ranked[i - 1]!.id] ?? 0) ? ranks[i - 1]! : i + 1;
  });
  const spots = [
    { player: ranked[1], rank: ranks[1]! },
    { player: ranked[0], rank: ranks[0]! },
    { player: ranked[2], rank: ranks[2]! },
  ].filter((s) => s.player);

  return (
    <div className="podium">
      {spots.map(({ player, rank }) => (
        <div key={player!.id} className={`podium-spot podium-${rank}`}>
          <Avatar url={player!.avatarUrl} name={player!.name} seat={player!.seat} />
          <span className="podium-name">{player!.name}</span>
          <span className="podium-score">{totals[player!.id] ?? 0}</span>
          <div className="podium-block">{rank}</div>
        </div>
      ))}
    </div>
  );
}
