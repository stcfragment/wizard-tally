import { useCallback, useEffect, useState } from 'react';
import { Game } from './views/Game.tsx';
import { History } from './views/History.tsx';
import { Home } from './views/Home.tsx';

export function navigate(to: string): void {
  history.pushState(null, '', to);
  dispatchEvent(new PopStateEvent('popstate'));
}

export function App() {
  const [path, setPath] = useState(location.pathname);

  useEffect(() => {
    const onPop = () => setPath(location.pathname);
    addEventListener('popstate', onPop);
    return () => removeEventListener('popstate', onPop);
  }, []);

  const goHome = useCallback(() => navigate('/'), []);

  const gameMatch = /^\/g\/([A-Za-z0-9]+)$/.exec(path);
  if (gameMatch) {
    return <Game code={gameMatch[1]!.toUpperCase()} onExit={goHome} />;
  }
  const historyMatch = /^\/h\/([0-9a-fA-F-]{36})$/.exec(path);
  if (historyMatch) {
    return <History id={historyMatch[1]!.toLowerCase()} onExit={goHome} />;
  }
  return (
    <Home
      onEnterGame={(code) => navigate(`/g/${code}`)}
      onOpenHistory={(id) => navigate(`/h/${id}`)}
    />
  );
}
