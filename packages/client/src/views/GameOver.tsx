import { RiLinksLine } from '@remixicon/react';
import { useState } from 'react';
import { forgetGame } from '../lib/token.ts';
import { useGame } from '../lib/useGame.tsx';
import { Podium } from './Podium.tsx';
import { Scoreboard } from './Scoreboard.tsx';
import { RosterStats } from './stats.tsx';

/** One tab of the finished-game screen; Game.tsx owns the tab bar. */
export function GameOver({ tab, onExit }: { tab: 'game' | 'stats'; onExit: () => void }) {
  const { view } = useGame();
  const [copied, setCopied] = useState(false);

  if (tab === 'stats') {
    return (
      <div className="stack">
        <RosterStats playerNames={view.players.map((p) => p.name)} size={view.players.length} />
      </div>
    );
  }

  return (
    <div className="stack">
      <div className="final-panel">
        <h2 className="centered-text">Game over!</h2>
        <Podium players={view.players} totals={view.totals} />
      </div>
      <Scoreboard sortByName />
      {/* Room codes recycle and finished games leave the live app, but the
          permalink works forever. */}
      <button
        className="btn ghost"
        onClick={() => {
          navigator.clipboard
            .writeText(`${location.origin}/h/${view.id}`)
            .then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            })
            .catch(() => {});
        }}
      >
        <RiLinksLine size={16} /> {copied ? 'Copied!' : 'Copy permanent link to this game'}
      </button>
      <button
        className="btn primary"
        onClick={() => {
          forgetGame();
          onExit();
        }}
      >
        Back home
      </button>
    </div>
  );
}
