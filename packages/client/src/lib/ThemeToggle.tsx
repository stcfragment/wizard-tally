import { RiContrastLine, RiMoonLine, RiSunLine } from '@remixicon/react';
import { useState } from 'react';
import type { ThemePref } from './theme.ts';
import { setThemePref, themePref } from './theme.ts';

const NEXT: Record<ThemePref, ThemePref> = { auto: 'light', light: 'dark', dark: 'auto' };
const ICON = { auto: RiContrastLine, light: RiSunLine, dark: RiMoonLine };
const LABEL: Record<ThemePref, string> = { auto: 'Theme: system', light: 'Theme: light', dark: 'Theme: dark' };

/** icon = compact header button (Home); row = labeled entry for the game menu drawer. */
export function ThemeToggle({ variant = 'icon' }: { variant?: 'icon' | 'row' }) {
  const [pref, setPref] = useState<ThemePref>(themePref);
  const Icon = ICON[pref];
  const cycle = () => {
    const next = NEXT[pref];
    setThemePref(next);
    setPref(next);
  };
  if (variant === 'row') {
    return (
      <button className="drawer-item" onClick={cycle}>
        <Icon size={18} /> {LABEL[pref]}
      </button>
    );
  }
  return (
    <button
      className="theme-toggle"
      title={`${LABEL[pref]} — tap to change`}
      aria-label={LABEL[pref]}
      onClick={cycle}
    >
      <Icon size={18} />
    </button>
  );
}
