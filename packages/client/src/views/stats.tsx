import type { HistorySummary } from '@wizard/shared';
import { RiTrophyFill } from '@remixicon/react';
import { type ReactNode, useEffect, useState } from 'react';
import { request } from '../lib/api.ts';
import { Avatar, seatColor } from './parts.tsx';

export interface PlayerStats {
  name: string;
  avatarUrl?: string;
  games: number;
  wins: number;
  best: number;
  worst: number;
  /** Sum of final scores (for the average). */
  scoreTotal: number;
  /** Best and worst single-round scores, lifetime. */
  bestRound: number;
  worstRound: number;
  /** Games with every bid hit exactly. */
  perfectGames: number;
  longestStreak: number;
  /** placeCounts[i] = times finishing in place i+1. */
  placeCounts: number[];
  /** Lifetime tricks taken. */
  trickTotal: number;
  /** Most tricks taken in a single game. */
  trickBestGame: number;
  /** Bid accuracy over rounds played. */
  exactBids: number;
  overBids: number;
  underBids: number;
  roundsPlayed: number;
}

/** The caller's full finished-game history, fetched fresh on mount. */
export function useHistoryGames(): HistorySummary[] {
  const [games, setGames] = useState<HistorySummary[]>([]);
  useEffect(() => {
    request<{ games: HistorySummary[] }>('/api/history')
      .then((r) => setGames(r.games))
      .catch(() => setGames([]));
  }, []);
  return games;
}

/** Competition ranking ("1224"): ties share the better place; the next place is skipped. */
function placesFor(standings: HistorySummary['standings']): number[] {
  const places: number[] = [];
  standings.forEach((s, i) => {
    places[i] = i > 0 && s.total === standings[i - 1]!.total ? places[i - 1]! : i + 1;
  });
  return places;
}

function blankStats(name: string, size: number): PlayerStats & { streak: number } {
  return {
    name,
    games: 0,
    wins: 0,
    best: -Infinity,
    worst: Infinity,
    scoreTotal: 0,
    bestRound: -Infinity,
    worstRound: Infinity,
    perfectGames: 0,
    longestStreak: 0,
    placeCounts: Array.from({ length: size }, () => 0),
    trickTotal: 0,
    trickBestGame: 0,
    exactBids: 0,
    overBids: 0,
    underBids: 0,
    roundsPlayed: 0,
    streak: 0,
  };
}

function accumulate(
  p: PlayerStats & { streak: number },
  standing: HistorySummary['standings'][number],
  place: number
): void {
  if (!p.avatarUrl && standing.avatarUrl) p.avatarUrl = standing.avatarUrl;
  p.games += 1;
  p.best = Math.max(p.best, standing.total);
  p.worst = Math.min(p.worst, standing.total);
  p.scoreTotal += standing.total;
  p.bestRound = Math.max(p.bestRound, standing.bestRound ?? 0);
  p.worstRound = Math.min(p.worstRound, standing.worstRound ?? 0);
  if ((standing.rounds ?? 0) > 0 && standing.exactBids === standing.rounds) p.perfectGames += 1;
  p.trickTotal += standing.tricks ?? 0;
  p.trickBestGame = Math.max(p.trickBestGame, standing.tricks ?? 0);
  p.exactBids += standing.exactBids ?? 0;
  p.overBids += standing.overBids ?? 0;
  p.underBids += standing.underBids ?? 0;
  p.roundsPlayed += standing.rounds ?? 0;
  p.placeCounts[place - 1]! += 1;
  if (place === 1) {
    p.wins += 1;
    p.streak += 1;
    p.longestStreak = Math.max(p.longestStreak, p.streak);
  } else {
    p.streak = 0;
  }
}

function chronological(games: HistorySummary[], size: number): HistorySummary[] {
  return games
    .filter((g) => g.standings.length === size)
    .sort((a, b) => (a.finishedAt ?? 0) - (b.finishedAt ?? 0));
}

/** Lifetime stats per player name, across the caller's games of this size. */
export function computeStats(games: HistorySummary[], size: number): Map<string, PlayerStats> {
  const players = new Map<string, PlayerStats & { streak: number }>();
  for (const g of chronological(games, size)) {
    const places = placesFor(g.standings);
    g.standings.forEach((s, i) => {
      let p = players.get(s.name);
      if (!p) {
        p = blankStats(s.name, size);
        players.set(s.name, p);
      }
      accumulate(p, s, places[i]!);
    });
  }
  return players;
}

/** The caller's own stats, following their seat (g.you) across games. */
export function computeSelfStats(games: HistorySummary[], size: number): PlayerStats | null {
  let self: (PlayerStats & { streak: number }) | null = null;
  for (const g of chronological(games, size)) {
    if (!g.you) continue;
    const idx = g.standings.findIndex((s) => s.name === g.you);
    if (idx === -1) continue;
    self ??= blankStats(g.you, size);
    self.name = g.you; // most recent display name wins
    accumulate(self, g.standings[idx]!, placesFor(g.standings)[idx]!);
  }
  return self;
}

const ORDINALS = ['1st', '2nd', '3rd', '4th', '5th', '6th'];

const pct = (n: number, of: number) => (of ? Math.round((n * 100) / of) : 0);

export function StatCard({ p }: { p: PlayerStats }) {
  return (
    <div className="card stats-row">
      <div className="stats-head">
        <span className="stats-wins">
          <RiTrophyFill size={14} className="medal-1" /> {p.wins} win{p.wins === 1 ? '' : 's'}
        </span>
      </div>
      <div className="stats-nums">
        <span>
          High <strong>{p.best}</strong>
        </span>
        <span>
          Low <strong>{p.worst}</strong>
        </span>
        <span>
          Avg <strong>{p.games ? Math.round(p.scoreTotal / p.games) : 0}</strong>
        </span>
        <span>
          Win streak <strong>{p.longestStreak}</strong>
        </span>
      </div>
      <div className="stats-nums">
        <span>
          Best round <strong>{p.bestRound}</strong>
        </span>
        <span>
          Worst round <strong>{p.worstRound}</strong>
        </span>
        <span>
          Perfect games <strong>{p.perfectGames}</strong>
        </span>
      </div>
      <div className="stats-nums">
        <span>
          Tricks <strong>{p.trickTotal}</strong>
        </span>
        <span>
          Avg <strong>{p.games ? (p.trickTotal / p.games).toFixed(1) : '0'}</strong>/game
        </span>
        <span>
          Most <strong>{p.trickBestGame}</strong>
        </span>
      </div>
      <div className="stats-nums">
        <span>
          Exact bid <strong>{pct(p.exactBids, p.roundsPlayed)}%</strong>
        </span>
        <span>
          Overbid <strong>{pct(p.overBids, p.roundsPlayed)}%</strong>
        </span>
        <span>
          Underbid <strong>{pct(p.underBids, p.roundsPlayed)}%</strong>
        </span>
      </div>
      <div className="stats-places">
        {p.placeCounts.map((count, i) => (
          <span key={i}>
            {ORDINALS[i]} <strong>{Math.round((count * 100) / p.games)}%</strong>
          </span>
        ))}
      </div>
    </div>
  );
}

/**
 * All players' stats side by side — players as columns, stats as rows.
 * "Games" isn't a row: group scoping means it's identical for everyone and
 * already shown in the section heading.
 */
export function StatsTable({
  players,
  colors,
  seats,
}: {
  players: PlayerStats[];
  /** Per-name avatar outline colors — matched to the score chart's lines. */
  colors?: Map<string, string>;
  /** Per-name seat in the viewed game — colors letter avatars. */
  seats?: Map<string, number>;
}) {
  if (players.length === 0) return null;
  const places = Math.max(...players.map((p) => p.placeCounts.length));
  const asPct = (v: number) => `${v}%`;
  const rows: Array<{
    label: ReactNode;
    value: (p: PlayerStats) => number;
    format?: (v: number) => ReactNode;
    /** Flips the heat map: green goes to the smallest value in the row. */
    lowerIsBetter?: boolean;
  }> = [
    {
      label: (
        <>
          <RiTrophyFill size={13} className="medal-1" /> Wins
        </>
      ),
      value: (p) => p.wins,
    },
    { label: 'Win streak', value: (p) => p.longestStreak },
    { label: 'Perfect games', value: (p) => p.perfectGames },
    { label: 'High score', value: (p) => p.best },
    { label: 'Low score', value: (p) => p.worst },
    {
      label: 'Avg score',
      value: (p) => (p.games ? p.scoreTotal / p.games : 0),
      format: (v) => Math.round(v),
    },
    { label: 'Best round', value: (p) => p.bestRound },
    { label: 'Worst round', value: (p) => p.worstRound },
    { label: 'Total tricks', value: (p) => p.trickTotal },
    {
      label: 'Avg tricks',
      value: (p) => (p.games ? p.trickTotal / p.games : 0),
      format: (v) => v.toFixed(1),
    },
    { label: 'Most tricks', value: (p) => p.trickBestGame },
    { label: 'Exact bid', value: (p) => pct(p.exactBids, p.roundsPlayed), format: asPct },
    { label: 'Overbid', value: (p) => pct(p.overBids, p.roundsPlayed), format: asPct, lowerIsBetter: true },
    { label: 'Underbid', value: (p) => pct(p.underBids, p.roundsPlayed), format: asPct, lowerIsBetter: true },
    ...Array.from({ length: places }, (_, i) => ({
      label: ORDINALS[i]!,
      value: (p: PlayerStats) => pct(p.placeCounts[i] ?? 0, p.games),
      format: asPct,
      // Racking up top-half finishes is good; bottom-half finishes, bad.
      lowerIsBetter: i + 1 > Math.ceil(places / 2),
    })),
  ];
  return (
    <table className="stats-table">
      <thead>
        <tr>
          <th />
          {players.map((p) => (
            <th key={p.name}>
              <span
                className="table-avatar"
                style={colors?.get(p.name) ? ({ '--ring': colors.get(p.name) } as React.CSSProperties) : undefined}
              >
                <Avatar url={p.avatarUrl} name={p.name} seat={seats?.get(p.name)} />
              </span>
              <span>{p.name}</span>
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row, i) => {
          const values = players.map(row.value);
          const min = Math.min(...values);
          const max = Math.max(...values);
          return (
            <tr key={i}>
              <td>{row.label}</td>
              {players.map((p, k) => {
                let style: { background: string } | undefined;
                if (max > min) {
                  // 0 = worst, 1 = best; hue sweeps red → amber → green.
                  let t = (values[k]! - min) / (max - min);
                  if (row.lowerIsBetter) t = 1 - t;
                  style = { background: `hsl(${Math.round(t * 120)} 60% 45% / 0.3)` };
                }
                return (
                  <td key={p.name} style={style}>
                    {row.format ? row.format(values[k]!) : values[k]}
                  </td>
                );
              })}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/**
 * Up-to-date stats for a given roster (used on final-scores pages), scoped to
 * THIS GROUP: only games where this exact roster played together count — a
 * 4-player game with different people never bleeds into these numbers.
 * Computed from the viewer's history at view time, never a snapshot.
 */
export interface RosterPlayer {
  name: string;
  /** Seat in the game being viewed — the color source for lines and avatars. */
  seat: number;
  avatarUrl?: string;
}

export function RosterStats({ players, size }: { players: RosterPlayer[]; size: number }) {
  const games = useHistoryGames();
  const playerNames = players.map((p) => p.name);
  const shared = games.filter(
    (g) =>
      g.standings.length === size &&
      playerNames.every((n) => g.standings.some((s) => s.name === n))
  );
  if (shared.length === 0) return null;
  const stats = computeStats(shared, size);
  const rows = playerNames
    .map((name) => stats.get(name))
    .filter((p): p is PlayerStats => !!p)
    .sort((a, b) => a.name.localeCompare(b.name));
  if (rows.length === 0) return null;
  return (
    <div className="stats-section">
      <h2 className="centered-text stats-title">
        {shared.length} game{shared.length === 1 ? '' : 's'} together
      </h2>
      <ScoreChart series={rosterSeries(shared, size, players, stats)} />
      <StatsTable
        players={rows}
        colors={new Map(players.map((p) => [p.name, seatColor(p.seat)]))}
        seats={new Map(players.map((p) => [p.name, p.seat]))}
      />
    </div>
  );
}

// ---------- score-over-time charts ----------

export interface SeriesPoint {
  total: number;
  win: boolean;
}
export interface Series {
  name: string;
  color: string;
  /** Seat in the viewed game — colors the letter avatar at the line's end. */
  seat?: number;
  avatarUrl?: string;
  points: SeriesPoint[];
}

/** The caller's per-game totals, chronological, for one game size. */
export function selfSeries(games: HistorySummary[], size: number): SeriesPoint[] {
  return chronological(games, size).flatMap((g) => {
    if (!g.you) return [];
    const idx = g.standings.findIndex((s) => s.name === g.you);
    if (idx === -1) return [];
    return [{ total: g.standings[idx]!.total, win: placesFor(g.standings)[idx] === 1 }];
  });
}

/** Per-player series across the games this exact roster played together. */
export function rosterSeries(
  games: HistorySummary[],
  size: number,
  players: RosterPlayer[],
  stats: Map<string, PlayerStats>
): Series[] {
  const shared = chronological(games, size).filter((g) =>
    players.every((p) => g.standings.some((s) => s.name === p.name))
  );
  if (shared.length === 0) return [];
  return players.map(({ name, seat }) => ({
    name,
    color: seatColor(seat),
    seat,
    ...(stats.get(name)?.avatarUrl ? { avatarUrl: stats.get(name)!.avatarUrl } : {}),
    points: shared.map((g) => {
      const idx = g.standings.findIndex((s) => s.name === name);
      return { total: g.standings[idx]!.total, win: placesFor(g.standings)[idx] === 1 };
    }),
  }));
}

/**
 * Dependency-free inline-SVG line chart. Gold trophies replace the dots on
 * won games (when enabled); avatars sit just past each line's last point.
 */
export function ScoreChart({ series, trophies = false }: { series: Series[]; trophies?: boolean }) {
  const count = Math.max(0, ...series.map((s) => s.points.length));
  if (series.length === 0 || count === 0) return null;
  const W = 340;
  const H = series.length > 1 ? 240 : 150; // roster charts get headroom for the avatar column
  const L = 26;
  // Avatars need a column past the line; trophies need clearance so a win
  // on the newest game isn't jammed against the edge.
  const R = series.length > 1 ? 34 : trophies ? 24 : 14;
  const T = trophies ? 20 : 14; // trophies float above their dot — needs headroom at the max
  const B = 10;
  const all = series.flatMap((s) => s.points.map((p) => p.total));
  // The chart spans the data range — the floor is the lowest score, not 0.
  let min = Math.min(...all);
  let max = Math.max(...all);
  if (max === min) {
    min -= 10;
    max += 10;
  }
  const x = (i: number) => (count === 1 ? L + (W - L - R) / 2 : L + (i * (W - L - R)) / (count - 1));
  const y = (v: number) => T + ((max - v) * (H - T - B)) / (max - min);

  // Avatars: keep the vertical order of the most recent game, but never let
  // them overlap — sweep down enforcing a minimum gap, then pull the column
  // back up if it ran past the bottom edge.
  const GAP = 26;
  const minY = T + 6;
  const maxY = H - B - 6;
  const avatarSlots = (series.length > 1 ? series : [])
    .map((s) => ({ s, pos: y(s.points[s.points.length - 1]!.total) }))
    .sort((a, b) => a.pos - b.pos);
  let prev = -Infinity;
  for (const slot of avatarSlots) {
    slot.pos = Math.max(slot.pos, prev + GAP, minY);
    prev = slot.pos;
  }
  const overflow = avatarSlots.length ? avatarSlots[avatarSlots.length - 1]!.pos - maxY : 0;
  if (overflow > 0) {
    for (const slot of avatarSlots) slot.pos -= overflow;
    prev = -Infinity;
    for (const slot of avatarSlots) {
      slot.pos = Math.max(slot.pos, prev + GAP, minY);
      prev = slot.pos;
    }
  }

  return (
    <div className="score-chart">
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="Score history">
        {min <= 0 && max >= 0 && (
          <line x1={L} x2={W - R} y1={y(0)} y2={y(0)} className="chart-zero" />
        )}
        <text x={2} y={y(max) + 3} className="chart-label">{max}</text>
        <text x={2} y={y(min) + 3} className="chart-label">{min}</text>
        {series.map((s) => (
          <g key={s.name}>
            <polyline
              points={s.points.map((p, i) => `${x(i)},${y(p.total)}`).join(' ')}
              fill="none"
              stroke={s.color}
              strokeWidth={2}
              strokeLinejoin="round"
              strokeLinecap="round"
            />
            {s.points.map((p, i) => (
              <g key={i}>
                <circle cx={x(i)} cy={y(p.total)} r={2.5} fill={s.color} />
                {trophies && p.win && (
                  <RiTrophyFill size={13} x={x(i) - 6.5} y={y(p.total) - 16} className="medal-1" />
                )}
              </g>
            ))}
          </g>
        ))}
      </svg>
      {avatarSlots.map(({ s, pos }) => {
        const style = {
          left: `${(x(s.points.length - 1) / W) * 100}%`,
          top: `${(pos / H) * 100}%`,
          borderColor: s.color,
        };
        return s.avatarUrl ? (
          <img
            key={s.name}
            className="avatar chart-avatar"
            src={s.avatarUrl}
            alt={s.name}
            title={s.name}
            referrerPolicy="no-referrer"
            style={style}
            onError={(e) => (e.currentTarget.style.display = 'none')}
          />
        ) : (
          <svg key={s.name} className="avatar chart-avatar" viewBox="0 0 64 64" style={style}>
            <title>{s.name}</title>
            <rect width="64" height="64" rx="32" fill={seatColor(s.seat)} />
            <text x="32" y="44" fontSize="34" fontWeight="700" fill="#fff" textAnchor="middle">
              {([...s.name.trim()][0] ?? '?').toUpperCase()}
            </text>
          </svg>
        );
      })}
    </div>
  );
}
