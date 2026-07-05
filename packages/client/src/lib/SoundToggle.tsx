import { RiVolumeMuteLine, RiVolumeUpLine } from '@remixicon/react';
import { useState } from 'react';
import { chime, setSoundEnabled, soundEnabled, unlockAudio } from './sound.ts';

/** icon = compact header button; row = labeled entry for the game menu drawer. */
export function SoundToggle({ variant = 'icon' }: { variant?: 'icon' | 'row' }) {
  const [on, setOn] = useState(soundEnabled);
  const toggle = () => {
    const next = !on;
    setSoundEnabled(next);
    setOn(next);
    if (next) {
      // Inside the tap: unlocks iOS audio AND previews the chime.
      unlockAudio();
      void chime('bids');
    }
  };
  const Icon = on ? RiVolumeUpLine : RiVolumeMuteLine;
  if (variant === 'row') {
    return (
      <button className="drawer-item" onClick={toggle}>
        <Icon size={18} /> {on ? 'Sound: on' : 'Sound: muted'}
      </button>
    );
  }
  return (
    <button
      className="theme-toggle"
      title={on ? 'Sound on — tap to mute' : 'Muted — tap for sound'}
      aria-label={on ? 'Mute sounds' : 'Unmute sounds'}
      onClick={toggle}
    >
      <Icon size={18} />
    </button>
  );
}
