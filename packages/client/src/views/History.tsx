import type { PlayerView } from '@wizard/shared';
import { useEffect, useState } from 'react';
import { request } from '../lib/api.ts';
import { ThemeToggle } from '../lib/ThemeToggle.tsx';
import { GameContext } from '../lib/useGame.tsx';
import { WizardLogo } from '../lib/WizardLogo.tsx';
import { Podium } from './Podium.tsx';
import { Scoreboard } from './Scoreboard.tsx';
import { RosterStats } from './stats.tsx';

type State =
  | { kind: 'loading' }
  | { kind: 'not_found' }
  | { kind: 'ready'; view: PlayerView };

/** Read-only permalink page for a finished game — /h/<uuid>. */
export function History({ id, onExit }: { id: string; onExit: () => void }) {
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [tab, setTab] = useState<'game' | 'stats'>('game');

  useEffect(() => {
    let cancelled = false;
    request<{ view: PlayerView }>(`/api/history/${id}`)
      .then(({ view }) => {
        if (!cancelled) setState({ kind: 'ready', view });
      })
      .catch(() => {
        if (!cancelled) setState({ kind: 'not_found' });
      });
    return () => {
      cancelled = true;
    };
  }, [id]);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [tab]);

  if (state.kind !== 'ready') {
    return (
      <div className="page centered">
        <p>{state.kind === 'loading' ? 'Loading…' : 'Game not found.'}</p>
        <button className="btn" onClick={onExit}>Back home</button>
      </div>
    );
  }

  const { view } = state;
  const when = view.finishedAt
    ? new Date(view.finishedAt).toLocaleString([], {
        dateStyle: 'medium',
        timeStyle: 'short',
        hour12: true,
      })
    : null;

  // Scoreboard is read-only here: no seat, no host powers, actions are no-ops.
  const ctx = {
    view,
    me: view.players[0]!,
    isHost: false,
    act: async () => null,
    tryAct: () => {},
    toast: null,
  };

  return (
    <div className="page game">
      <header className="game-header">
        <button className="home-link" onClick={onExit} aria-label="Home">
          <WizardLogo size={26} />
        </button>
        <span className="header-round">{when ?? 'Past game'}</span>
        <ThemeToggle />
      </header>
      <main className="game-main">
        <div className="stack">
          {tab === 'game' ? (
            <>
              <div className="final-panel">
                <h2 className="centered-text">
                  {view.phase === 'abandoned' ? 'Abandoned game' : 'Final scores'}
                </h2>
                <Podium players={view.players} totals={view.totals} />
              </div>
              <GameContext.Provider value={ctx}>
                <Scoreboard sortByName />
              </GameContext.Provider>
            </>
          ) : (
            <RosterStats
              playerNames={view.players.map((p) => p.name)}
              size={view.players.length}
            />
          )}
        </div>
      </main>
      <nav className="tabbar">
        <button className={tab === 'game' ? 'on' : ''} onClick={() => setTab('game')}>
          This game
        </button>
        <button className={tab === 'stats' ? 'on' : ''} onClick={() => setTab('stats')}>
          Group stats
        </button>
      </nav>
    </div>
  );
}
