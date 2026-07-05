import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { applyTheme } from './lib/theme.ts';

applyTheme(); // index.html set data-theme pre-paint; this syncs meta + listener
createRoot(document.getElementById('root')!).render(<App />);
