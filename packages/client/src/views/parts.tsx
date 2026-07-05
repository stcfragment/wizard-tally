import type { Player, RoundView, Suit } from '@wizard/shared';
import {
  RiArrowLeftSLine,
  RiArrowRightSLine,
  RiForbidLine,
  RiPokerClubsFill,
  RiPokerDiamondsFill,
  RiPokerHeartsFill,
  RiPokerSpadesFill,
  RiVipCrownFill,
} from '@remixicon/react';
import { useEffect, useState } from 'react';

export const SUIT_NAMES: Record<Suit, string> = {
  spades: 'Spades',
  hearts: 'Hearts',
  diamonds: 'Diamonds',
  clubs: 'Clubs',
  none: 'None',
};

const SUIT_ICONS = {
  spades: RiPokerSpadesFill,
  hearts: RiPokerHeartsFill,
  diamonds: RiPokerDiamondsFill,
  clubs: RiPokerClubsFill,
  none: RiForbidLine,
};

/** Card-suit pip at 1em — sized by the surrounding font-size. */
export function SuitIcon({ suit }: { suit: Suit }) {
  const Icon = SUIT_ICONS[suit];
  return <Icon className="suit-icon" size="1em" aria-label={SUIT_NAMES[suit]} />;
}

export function currentRound(roundViews: RoundView[], currentRoundNo: number): RoundView {
  return roundViews[currentRoundNo - 1]!;
}

/**
 * Peek state for secret-mode bids: revealed on demand, re-hidden
 * automatically so a screen left face-up doesn't leak the bid.
 */
export function usePeek(ms = 6000): [boolean, (on: boolean) => void] {
  const [peek, setPeek] = useState(false);
  useEffect(() => {
    if (!peek) return;
    const timer = setTimeout(() => setPeek(false), ms);
    return () => clearTimeout(timer);
  }, [peek, ms]);
  return [peek, setPeek];
}

/** Avatar image that degrades to nothing on a failed load (no Gravatar → 404). */
/** Fixed palette assigned by seat (1-6) — stable, distinct, theme-friendly. */
export const SEAT_COLORS = ['#8b5cf6', '#f87171', '#34d399', '#fbbf24', '#60a5fa', '#f472b6'];

export function seatColor(seat: number | undefined): string {
  return seat === undefined ? 'var(--accent)' : SEAT_COLORS[seat % SEAT_COLORS.length]!;
}

/**
 * Letter avatar for players with no photo: initial on the seat's color
 * (accent outside a game). SVG so it stays crisp at every .avatar size.
 */
export function LetterAvatar({ name, seat }: { name: string; seat?: number }) {
  const initial = ([...name.trim()][0] ?? '?').toUpperCase();
  return (
    <svg className="avatar" viewBox="0 0 64 64" aria-hidden>
      <rect width="64" height="64" rx="32" fill={seatColor(seat)} />
      <text
        x="32"
        y="44"
        fontFamily="inherit"
        fontSize="34"
        fontWeight="700"
        fill="#fff"
        textAnchor="middle"
      >
        {initial}
      </text>
    </svg>
  );
}

/**
 * Photo when available (Google picture / Gravatar), letter avatar otherwise —
 * including when the photo URL 404s (Gravatar's d=404 fallback does).
 */
export function Avatar({ url, name, seat }: { url?: string; name: string; seat?: number }) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  if (!url || url === failedUrl) return <LetterAvatar name={name} seat={seat} />;
  return (
    <img
      className="avatar"
      src={url}
      alt=""
      referrerPolicy="no-referrer"
      onError={() => setFailedUrl(url)}
    />
  );
}

/**
 * When `dealer` is passed (true OR false) a fixed-width crown slot is rendered,
 * so names in a list stay aligned whether or not they wear the crown.
 */
export function PlayerTag({
  player,
  dealer,
  suffix,
}: {
  player: Player;
  dealer?: boolean;
  suffix?: string;
}) {
  // A Gravatar-fallback URL 404s when no Gravatar exists; failed avatars
  // degrade to the seat-colored letter avatar.
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const avatarUrl = player.avatarUrl !== failedUrl ? player.avatarUrl : undefined;
  return (
    <span className={`player-tag ${player.connected ? '' : 'offline'}`}>
      {dealer !== undefined && (
        <span className="crown" aria-label={dealer ? 'dealer' : undefined}>
          {dealer && <RiVipCrownFill size="1em" />}
        </span>
      )}
      {avatarUrl ? (
        <img
          className="avatar"
          src={avatarUrl}
          alt=""
          referrerPolicy="no-referrer"
          onError={() => setFailedUrl(avatarUrl)}
        />
      ) : (
        <LetterAvatar name={player.name} seat={player.seat} />
      )}
      {player.name}
      {suffix && <span className="tag-suffix">{suffix}</span>}
    </span>
  );
}

export function NumberPad({
  max,
  value,
  onPick,
  disabled,
}: {
  max: number;
  value: number | null;
  onPick: (n: number) => void;
  disabled?: boolean;
}) {
  // Never more than 2 rows. Counts above 9 almost never happen in play,
  // so instead of shrinking buttons, 10+ live on a second page behind a
  // slim two-row pager on the right.
  const paged = max > 9;
  const [page, setPage] = useState(() => (value !== null && value > 9 ? 1 : 0));
  const start = paged && page === 1 ? 10 : 0;
  const end = paged && page === 0 ? 9 : max;
  // Same column count on both pages, and hidden fillers pad the grid out to
  // exactly two rows — flipping pages never moves anything on the screen.
  const cols = paged
    ? Math.max(Math.ceil((max - 9) / 2), 5)
    : Math.max(Math.ceil((max + 1) / 2), 6);
  const fillers = paged ? cols * 2 - (end - start + 1) : 0;
  return (
    <div
      className={`numpad ${paged ? 'paged' : ''}`}
      role="group"
      style={{ '--numpad-cols': cols } as React.CSSProperties}
    >
      {paged && (
        <button
          className="numpad-pager"
          aria-label={page === 0 ? `Show 10–${max}` : 'Show 0–9'}
          onClick={() => setPage(page === 0 ? 1 : 0)}
        >
          {page === 0 ? <RiArrowRightSLine size={20} /> : <RiArrowLeftSLine size={20} />}
        </button>
      )}
      {Array.from({ length: end - start + 1 }, (_, i) => {
        const n = start + i;
        return (
          <button
            key={n}
            className={`numpad-btn ${value === n ? 'on' : ''}`}
            disabled={disabled}
            onClick={() => onPick(n)}
          >
            {n}
          </button>
        );
      })}
      {Array.from({ length: fillers }, (_, i) => (
        <span key={`filler-${i}`} className="numpad-btn filler" aria-hidden />
      ))}
    </div>
  );
}
