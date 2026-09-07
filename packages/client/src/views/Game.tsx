import type { GameAction, GamePhase, PlayerView } from '@wizard/shared';
import {
  RiArrowGoBackLine,
  RiCloseLine,
  RiDeleteBinLine,
  RiLinksLine,
  RiMore2Line,
  RiStethoscopeLine,
} from '@remixicon/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { joinGame } from '../lib/api.ts';
import type { Me } from '../lib/auth.ts';
import { fetchMe } from '../lib/auth.ts';
import { GoogleButton } from '../lib/GoogleButton.tsx';
import { ThemeToggle } from '../lib/ThemeToggle.tsx';
import { WizardLogo } from '../lib/WizardLogo.tsx';
import { Diagnostics } from '../lib/Diagnostics.tsx';
import { chime, unlockAudio } from '../lib/sound.ts';
import { SoundToggle } from '../lib/SoundToggle.tsx';
import { GameContext, useGameSession } from '../lib/useGame.tsx';
import { useWakeLock } from '../lib/useWakeLock.ts';
import { Bidding } from './Bidding.tsx';
import { GameOver } from './GameOver.tsx';
import { Lobby } from './Lobby.tsx';
import { SuitIcon, SUIT_NAMES } from './parts.tsx';
import { Playing } from './Playing.tsx';
import { RoundTally } from './RoundTally.tsx';
import { Scoreboard } from './Scoreboard.tsx';
import { TrumpPick } from './TrumpPick.tsx';

/** Position in the game's timeline, used to pick the transition direction. */
const PHASE_ORDER: Record<GamePhase, number> = {
  lobby: 0,
  trump_pick: 1,
  bidding: 2,
  playing: 3,
  round_tally: 4,
  finished: 5,
  abandoned: 5,
};

function undoDescription(view: PlayerView): string | null {
  switch (view.phase) {
    case 'trump_pick':
      return view.currentRound > 1
        ? `Go back to round ${view.currentRound - 1}'s tally?`
        : null;
    case 'bidding':
      return "Go back to the trump pick? The trump and everyone's bids will be cleared.";
    case 'playing':
      return "Go back to bidding? Everyone's bids and entered tricks will be cleared.";
    case 'round_tally':
      return "Reopen this round's trick entry? Everyone's tricks will be cleared.";
    case 'finished':
      return "Un-finish the game and return to the final round's tally?";
    default:
      return null;
  }
}

export function Game({ code, onExit }: { code: string; onExit: () => void }) {
  const { session, act, activate } = useGameSession(code);
  const [tab, setTab] = useState<'round' | 'scores'>('round');
  const [finishedTab, setFinishedTab] = useState<'game' | 'stats'>('game');
  const [toast, setToast] = useState<string | null>(null);
  const [confirmUndo, setConfirmUndo] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [showDiag, setShowDiag] = useState(false);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 4000);
  }, []);

  const tryAct = useCallback(
    (action: GameAction) => {
      void act(action).then((error) => {
        if (error) showToast(error);
      });
    },
    [act, showToast]
  );

  // Animate every screen change: remount the content (key) with a slide whose
  // direction follows the game's timeline — forward on progress, backward on
  // undo; the scoreboard tab sits "to the right" of the round.
  // NOTE: hooks live above the early returns below (rules of hooks), so this
  // is computed defensively while no view exists yet.
  const activeView = session.kind === 'active' ? session.view : null;
  const showScores = activeView !== null && tab === 'scores' && activeView.phase !== 'lobby';
  const screenKey = activeView
    ? showScores
      ? 'scores'
      : activeView.phase === 'finished'
        ? `finished:${finishedTab}`
        : `${activeView.phase}:${activeView.currentRound}`
    : 'none';
  const screenRank = activeView
    ? activeView.currentRound * 10 + PHASE_ORDER[activeView.phase] + (showScores ? 0.5 : 0)
    : 0;
  const lastRankRef = useRef<number | null>(null);
  const direction =
    lastRankRef.current === null || screenRank >= lastRankRef.current ? 'fwd' : 'back';
  useEffect(() => {
    if (activeView) lastRankRef.current = screenRank;
  }, [activeView, screenRank]);

  // Every screen swap (tab switch or phase change) starts at the top —
  // a scroll depth from a long scoreboard means nothing on the round view.
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [screenKey]);

  // Buzz + chime every phone on the shared table moments. Vibration is a
  // no-op on iOS (no API); the chime covers those — after any tap has
  // unlocked audio, which bidding guarantees.
  const lastBuzzStateRef = useRef<{ phase: GamePhase; round: number } | null>(null);
  useEffect(() => {
    if (!activeView) return;
    const prev = lastBuzzStateRef.current;
    lastBuzzStateRef.current = { phase: activeView.phase, round: activeView.currentRound };
    if (!prev) return;
    const allBidsIn = prev.phase === 'bidding' && activeView.phase === 'playing';
    const roundStarts =
      activeView.phase === 'trump_pick' &&
      (prev.phase === 'lobby' || prev.phase === 'round_tally') &&
      activeView.currentRound > prev.round;
    if (allBidsIn) {
      navigator.vibrate?.([100, 60, 100]);
      void chime('bids');
    } else if (roundStarts) {
      navigator.vibrate?.(200);
      void chime('round');
    }
  }, [activeView]);

  // Any tap unlocks audio for later chimes (iOS gates audio on a gesture),
  // and returning to the tab re-wakes a context iOS suspended meanwhile.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') unlockAudio();
    };
    window.addEventListener('pointerdown', unlockAudio);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('pointerdown', unlockAudio);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  // Phones stay awake at the table — scores are glanced at, not tapped.
  useWakeLock(activeView !== null);

  if (session.kind === 'loading') {
    return <CenteredNote note="Loading…" />;
  }
  if (session.kind === 'not_found') {
    return (
      <CenteredNote note="Game not found.">
        <button className="btn" onClick={onExit}>Back home</button>
      </CenteredNote>
    );
  }
  if (session.kind === 'join_required') {
    return <JoinForm code={code} onJoined={activate} onExit={onExit} />;
  }

  const { view, status } = session;
  const me = view.players.find((p) => p.id === view.you);
  if (!me) {
    // e.g. kicked from the lobby
    return (
      <CenteredNote note="You are no longer in this game.">
        <button className="btn" onClick={onExit}>Back home</button>
      </CenteredNote>
    );
  }

  const ctx = { view, me, isHost: me.isHost, act, tryAct, toast };

  const undoText = undoDescription(view);
  const roundTrump = view.rounds[view.currentRound - 1]?.trump ?? null; // header text
  const currentTrump =
    view.phase === 'bidding' || view.phase === 'playing' ? roundTrump : null; // bg glyph

  return (
    <GameContext.Provider value={ctx}>
      <div className="page game">
        <header className="game-header">
          <button className="home-link" onClick={onExit} aria-label="Home">
            <WizardLogo size={36} />
          </button>
          {view.phase === 'lobby' || view.phase === 'finished' || view.phase === 'abandoned' ? (
            <span className="room-code">{view.code}</span>
          ) : (
            <span className="header-round">
              Round {view.currentRound} <small>of {view.totalRounds}</small>
              {roundTrump !== null && (
                <>
                  <span className="sep">·</span>
                  {roundTrump === 'none' ? (
                    'No trump'
                  ) : (
                    <>
                      <span className="trump-label">Trump: </span>
                      <span className={`suit-glyph suit-${roundTrump}`}>
                        {SUIT_NAMES[roundTrump]}
                      </span>
                    </>
                  )}
                </>
              )}
            </span>
          )}
          <button
            className="theme-toggle"
            onClick={() => setMenuOpen(!menuOpen)}
            aria-label={menuOpen ? 'Close menu' : 'Menu'}
            aria-expanded={menuOpen}
          >
            {menuOpen ? <RiCloseLine size={18} /> : <RiMore2Line size={18} />}
          </button>
          {menuOpen && (
            <>
              <div className="drawer-backdrop" onClick={() => setMenuOpen(false)} />
              <div className="header-drawer" role="menu">
                <button
                  className="drawer-item"
                  onClick={() => {
                    navigator.clipboard
                      .writeText(`${location.origin}/g/${view.code}`)
                      .then(() => {
                        setCopied(true);
                        setTimeout(() => {
                          setCopied(false);
                          setMenuOpen(false);
                        }, 900);
                      })
                      .catch(() => setMenuOpen(false));
                  }}
                >
                  <RiLinksLine size={18} />{' '}
                  {copied ? 'Link copied!' : `Room ${view.code} — copy link`}
                </button>
                {undoText && (
                  <button
                    className="drawer-item"
                    onClick={() => {
                      setMenuOpen(false);
                      setConfirmUndo(true);
                    }}
                  >
                    <RiArrowGoBackLine size={18} /> Undo
                  </button>
                )}
                <SoundToggle variant="row" />
                <ThemeToggle variant="row" />
                <button
                  className="drawer-item"
                  onClick={() => {
                    setMenuOpen(false);
                    setShowDiag(true);
                  }}
                >
                  <RiStethoscopeLine size={18} /> Diagnostics
                </button>
                {view.phase !== 'finished' && view.phase !== 'abandoned' && (
                  <button
                    className="drawer-item danger"
                    onClick={() => {
                      if (confirm('Abandon this game for everyone?')) {
                        setMenuOpen(false);
                        tryAct({ type: 'abandon' });
                      }
                    }}
                  >
                    <RiDeleteBinLine size={18} /> Abandon game
                  </button>
                )}
              </div>
            </>
          )}
        </header>

        {status === 'reconnecting' && <div className="banner warn">Reconnecting…</div>}
        {toast && <div className="banner error-banner">{toast}</div>}

        {currentTrump !== null && (
          <div aria-hidden className={`trump-bg suit-${currentTrump}`}>
            <SuitIcon suit={currentTrump} />
          </div>
        )}

        <main className={`game-main ${currentTrump !== null ? 'over-trump' : ''}`}>
          <div key={screenKey} className={`screen screen-${direction}`}>
            {showScores ? <Scoreboard /> : <PhaseView />}
          </div>
        </main>

        {showDiag && <Diagnostics code={view.code} onClose={() => setShowDiag(false)} />}

        {confirmUndo && undoText && (
          <div className="modal-backdrop" onClick={() => setConfirmUndo(false)}>
            <div className="modal" onClick={(e) => e.stopPropagation()}>
              <h3>Are you sure?</h3>
              <p className="modal-text">{undoText}</p>
              <div className="modal-actions">
                <button className="btn ghost" onClick={() => setConfirmUndo(false)}>
                  Cancel
                </button>
                <button
                  className="btn primary"
                  onClick={() => {
                    setConfirmUndo(false);
                    tryAct({ type: 'undo' });
                  }}
                >
                  Undo
                </button>
              </div>
            </div>
          </div>
        )}

        {view.phase === 'finished' ? (
          <nav className="tabbar">
            <button
              className={finishedTab === 'game' ? 'on' : ''}
              onClick={() => setFinishedTab('game')}
            >
              This game
            </button>
            <button
              className={finishedTab === 'stats' ? 'on' : ''}
              onClick={() => setFinishedTab('stats')}
            >
              Group stats
            </button>
          </nav>
        ) : view.phase !== 'lobby' ? (
          <nav className="tabbar">
            <button className={tab === 'round' ? 'on' : ''} onClick={() => setTab('round')}>
              Round
            </button>
            <button className={tab === 'scores' ? 'on' : ''} onClick={() => setTab('scores')}>
              Scoreboard
            </button>
          </nav>
        ) : null}
      </div>
    </GameContext.Provider>
  );

  function PhaseView() {
    switch (view.phase) {
      case 'lobby':
        return <Lobby />;
      case 'bidding':
        return <Bidding />;
      case 'trump_pick':
        return <TrumpPick />;
      case 'playing':
        return <Playing />;
      case 'round_tally':
        return <RoundTally />;
      case 'finished':
        return <GameOver tab={finishedTab} onExit={onExit} />;
      case 'abandoned':
        return (
          <CenteredNote note="This game was abandoned.">
            <button className="btn" onClick={onExit}>Back home</button>
          </CenteredNote>
        );
    }
  }
}

function CenteredNote({ note, children }: { note: string; children?: React.ReactNode }) {
  return (
    <div className="page centered">
      <p>{note}</p>
      {children}
    </div>
  );
}

function JoinForm({
  code,
  onJoined,
  onExit,
}: {
  code: string;
  onJoined: (view: PlayerView) => void;
  onExit: () => void;
}) {
  const [name, setName] = useState(() => localStorage.getItem('wizard:name') ?? '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [me, setMe] = useState<Me | null>(null);

  useEffect(() => {
    fetchMe()
      .then((result) => {
        setMe(result);
        if (result.user) {
          setName((current) => current.trim() || (result.user!.givenName ?? result.user!.name));
        }
      })
      .catch(() => setMe(null));
  }, []);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      const { view } = await joinGame(code, name);
      localStorage.setItem('wizard:name', name);
      onJoined(view);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not join.');
      setBusy(false);
    }
  }

  return (
    <div className="page centered">
      <h2>Join game {code}</h2>
      <label className="field">
        <span>Your name</span>
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={20} autoFocus />
      </label>
      <button className="btn primary" disabled={busy || !name.trim()} onClick={submit}>
        {busy ? 'Joining…' : 'Join'}
      </button>
      {me?.googleClientId && !me.user && (
        <GoogleButton
          clientId={me.googleClientId}
          onSignedIn={(user) => {
            setMe((prev) => (prev ? { ...prev, user } : prev));
            setName((current) => current.trim() || (user.givenName ?? user.name));
          }}
          onError={setError}
        />
      )}
      <button className="btn ghost" onClick={onExit}>Back home</button>
      {error && <p className="error">{error}</p>}
    </div>
  );
}
