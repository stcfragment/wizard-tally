import type { HistorySummary } from '@wizard/shared';
import { RiBarChartLine, RiHistoryLine, RiLogoutBoxRLine, RiPencilLine, RiPlayFill, RiTrophyFill } from '@remixicon/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, createGame, fetchView, joinGame, request } from '../lib/api.ts';
import type { Me, MeUser } from '../lib/auth.ts';
import { fetchMe, logout } from '../lib/auth.ts';
import { GoogleButton } from '../lib/GoogleButton.tsx';
import { ThemeToggle } from '../lib/ThemeToggle.tsx';
import { WizardLogo } from '../lib/WizardLogo.tsx';
import { guestAvatar } from '../lib/guestAvatar.ts';
import { forgetGame, getToken, lastGame, rememberGame } from '../lib/token.ts';
import { chartColor, computeSelfStats, ScoreChart, selfSeries, StatCard } from './stats.tsx';

const NAME_KEY = 'wizard:name';

export function Home({
  onEnterGame,
  onOpenHistory,
}: {
  onEnterGame: (code: string) => void;
  onOpenHistory: (id: string) => void;
}) {
  const [name, setName] = useState(() => localStorage.getItem(NAME_KEY) ?? '');
  const [mode, setMode] = useState<'menu' | 'join'>('menu');
  const [joinCode, setJoinCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [rejoinable, setRejoinable] = useState<string | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [pastGames, setPastGames] = useState<HistorySummary[]>([]);
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  const [ownAvatar, setOwnAvatar] = useState<string | null>(null);

  // Guest identity color — same hash the server uses when a seat is taken.
  useEffect(() => {
    let cancelled = false;
    guestAvatar(getToken(), name)
      .then((url) => { if (!cancelled) setOwnAvatar(url); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [name]);

  useEffect(() => {
    request<{ games: HistorySummary[] }>('/api/history')
      .then(({ games }) => setPastGames(games))
      .catch(() => setPastGames([]));
  }, [me?.user?.name]); // refetch after sign-in: the google key may hold more games

  useEffect(() => {
    const code = lastGame();
    if (!code) return;
    fetchView(code)
      .then(({ view }) => {
        if (view.phase !== 'finished' && view.phase !== 'abandoned') setRejoinable(code);
        else forgetGame();
      })
      .catch(() => forgetGame());
  }, []);

  useEffect(() => {
    fetchMe()
      .then((result) => {
        setMe(result);
        // Autofill an empty name with the Google given name; never overwrite.
        if (result.user && !(localStorage.getItem(NAME_KEY) ?? '').trim()) {
          const suggested = result.user.givenName ?? result.user.name;
          setName(suggested);
          localStorage.setItem(NAME_KEY, suggested);
        }
      })
      .catch(() => setMe(null));
  }, []);

  const onSignedIn = useCallback((user: MeUser) => {
    setMe((prev) => (prev ? { ...prev, user } : { googleClientId: null, user }));
    setName((current) => {
      if (current.trim()) return current;
      const suggested = user.givenName ?? user.name;
      localStorage.setItem(NAME_KEY, suggested);
      return suggested;
    });
  }, []);

  async function onSignOut() {
    await logout();
    setMe((prev) => (prev ? { ...prev, user: null } : prev));
  }

  // Slide create/join panels in from the right, the menu back from the left.
  const modeRank = mode === 'menu' ? 0 : 1;
  const lastModeRank = useRef<number | null>(null);
  const direction = lastModeRank.current !== null && modeRank < lastModeRank.current ? 'back' : 'fwd';
  useEffect(() => {
    lastModeRank.current = modeRank;
  }, [modeRank]);

  function saveName(value: string) {
    setName(value);
    localStorage.setItem(NAME_KEY, value);
  }

  async function submitCreate() {
    setBusy(true);
    setError(null);
    try {
      // Bid reveal (open/secret) is chosen in the lobby — one tap creates.
      const { code } = await createGame(name, 'open');
      rememberGame(code);
      onEnterGame(code);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not create the game.');
      setBusy(false);
    }
  }

  async function submitJoin() {
    setBusy(true);
    setError(null);
    const code = joinCode.trim().toUpperCase();
    try {
      await joinGame(code, name);
      rememberGame(code);
      onEnterGame(code);
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) setError('No game with that code.');
      else setError(e instanceof Error ? e.message : 'Could not join.');
      setBusy(false);
    }
  }

  return (
    <div className="page home">
      <header className="home-hero">
        <div className="hero-corner">
          <ThemeToggle />
        </div>
        <div className="hero-logo">
          <WizardLogo size={120} />
        </div>
        <h1>Wizard Tally</h1>
      </header>

      {/* The identity row: display name (edited in a modal), and for signed-in
          accounts the avatar + sign-out. Guests use the same row to set their
          name — create/join stay disabled until one exists. */}
      <div className="account-chip">
        {(me?.user?.picture ?? ownAvatar) && (
          <img
            className="avatar"
            src={me?.user?.picture ?? ownAvatar!}
            alt=""
            referrerPolicy="no-referrer"
            onError={(e) => (e.currentTarget.style.display = 'none')}
          />
        )}
        <span className={`account-name ${name.trim() ? '' : 'unset'}`}>
          {name.trim() || 'Set your name'}
        </span>
        <button
          className="btn ghost small"
          aria-label="Edit display name"
          onClick={() => {
            setNameDraft(name);
            setEditingName(true);
          }}
        >
          <RiPencilLine size={17} />
        </button>
        {me?.user && (
          <button className="btn ghost small" aria-label="Sign out" onClick={onSignOut}>
            <RiLogoutBoxRLine size={17} />
          </button>
        )}
      </div>

      {rejoinable && (
        <button className="card rejoin-card" onClick={() => onEnterGame(rejoinable)}>
          <RiPlayFill size={14} /> Rejoin game <strong>{rejoinable}</strong>
        </button>
      )}

      {editingName && (
        <div className="modal-backdrop" onClick={() => setEditingName(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h3>Display name</h3>
            <p className="modal-text">Shown to other players at the table.</p>
            <input
              value={nameDraft}
              onChange={(e) => setNameDraft(e.target.value)}
              maxLength={20}
              placeholder="e.g. Merlin"
              autoComplete="nickname"
              autoFocus
              onKeyDown={(e) => {
                if (e.key === 'Enter' && nameDraft.trim()) {
                  saveName(nameDraft.trim());
                  setEditingName(false);
                }
              }}
            />
            <div className="modal-actions">
              <button className="btn ghost" onClick={() => setEditingName(false)}>
                Cancel
              </button>
              <button
                className="btn primary"
                disabled={!nameDraft.trim()}
                onClick={() => {
                  saveName(nameDraft.trim());
                  setEditingName(false);
                }}
              >
                Save
              </button>
            </div>
          </div>
        </div>
      )}

      <div key={mode} className={`screen screen-${direction}`}>
      {mode === 'menu' && (
        <div className="stack">
          <button className="btn primary" disabled={busy || !name.trim()} onClick={submitCreate}>
            {busy ? 'Creating…' : 'Create game'}
          </button>
          <button className="btn" disabled={!name.trim()} onClick={() => setMode('join')}>
            Join with a code
          </button>
          {me?.googleClientId && !me.user && (
            <div className="signin-block">
              <GoogleButton clientId={me.googleClientId} onSignedIn={onSignedIn} onError={setError} />
              <p className="hint centered-text">Sign in to rejoin your games from any device.</p>
            </div>
          )}
        </div>
      )}


      {mode === 'join' && (
        <div className="stack">
          <label className="field">
            <span>Room code</span>
            <input
              className="code-input"
              value={joinCode}
              onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
              maxLength={4}
              placeholder="ABCD"
              autoCapitalize="characters"
              autoCorrect="off"
            />
          </label>
          <button
            className="btn primary"
            disabled={busy || !name.trim() || joinCode.trim().length < 4}
            onClick={submitJoin}
          >
            {busy ? 'Joining…' : 'Join game'}
          </button>
          <button className="btn ghost" onClick={() => setMode('menu')}>Back</button>
        </div>
      )}

      {error && <p className="error">{error}</p>}
      </div>

      {pastGames.length > 0 && <StatsSection games={pastGames} />}

      {pastGames.length > 0 && (
        <div className="field history-list">
          <span>
            <RiHistoryLine size={14} /> Past games
          </span>
          {pastGames.map((g) => {
            const winner = g.standings[0];
            const when = g.finishedAt
              ? new Date(g.finishedAt).toLocaleDateString([], {
                  month: 'short',
                  day: 'numeric',
                  year: 'numeric',
                })
              : '';
            return (
              <button key={g.id} className="card history-row" onClick={() => onOpenHistory(g.id)}>
                <span className="history-when">{when}</span>
                <span className="history-size">{g.standings.length}p</span>
                <span className="history-winner">
                  <RiTrophyFill size={14} className="medal-1" />
                  {winner?.avatarUrl && (
                    <img
                      className="avatar avatar-sm"
                      src={winner.avatarUrl}
                      alt=""
                      referrerPolicy="no-referrer"
                      onError={(e) => (e.currentTarget.style.display = 'none')}
                    />
                  )}
                  {winner?.name} <strong>{winner?.total}</strong>
                </span>
              </button>
            );
          })}
        </div>
      )}

      {me?.buildId && <p className="build-tag">build {me.buildId}</p>}
    </div>
  );
}

function StatsSection({ games }: { games: HistorySummary[] }) {
  const sizes = [3, 4, 5, 6].filter((n) =>
    games.some((g) => g.standings.length === n && g.you)
  );
  const [size, setSize] = useState(() => (sizes.includes(4) ? 4 : sizes[0] ?? 4));
  if (sizes.length === 0) return null;
  const mine = computeSelfStats(games, size);

  return (
    <div className="field stats-section">
      <span>
        <RiBarChartLine size={14} /> Your stats
      </span>
      <div className="segmented stats-tabs">
        {[3, 4, 5, 6].map((n) => {
          const count = games.filter((g) => g.standings.length === n && g.you).length;
          return (
            <button
              key={n}
              className={n === size ? 'on' : ''}
              disabled={!sizes.includes(n)}
              onClick={() => setSize(n)}
            >
              {n}p
              <small>{count} game{count === 1 ? '' : 's'}</small>
            </button>
          );
        })}
      </div>
      {mine && <StatCard p={mine} />}
      {mine && (
        <ScoreChart
          trophies
          series={[{ name: mine.name, color: chartColor(mine.avatarUrl, mine.name), points: selfSeries(games, size) }]}
        />
      )}
    </div>
  );
}
