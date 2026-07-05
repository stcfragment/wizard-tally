import { useEffect, useState } from 'react';
import { diagEntries, onDiag } from './diag.ts';
import { audioState, chime, soundEnabled, unlockAudio } from './sound.ts';

/**
 * On-device troubleshooting for the things we can't see from the server:
 * wake-lock grants/releases and audio-context state. Session-only data.
 */
export function Diagnostics({ onClose }: { onClose: () => void }) {
  const [, setTick] = useState(0);
  useEffect(() => onDiag(() => setTick((t) => t + 1)), []);

  const entries = diagEntries();
  const wakeLockSupported = 'wakeLock' in navigator;
  const vibrateSupported = 'vibrate' in navigator;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal diag" onClick={(e) => e.stopPropagation()}>
        <h3>Diagnostics</h3>
        <ul className="diag-status">
          <li>Wake lock: {wakeLockSupported ? 'supported' : 'NOT supported'}</li>
          <li>
            Audio: {audioState()} · {soundEnabled() ? 'unmuted' : 'muted'}
          </li>
          <li>Vibration: {vibrateSupported ? 'supported' : 'not supported (iPhone)'}</li>
        </ul>
        <div className="modal-actions">
          <button
            className="btn ghost"
            onClick={() => {
              unlockAudio();
              void chime('bids');
            }}
          >
            Test chime
          </button>
          <button className="btn ghost" onClick={() => navigator.vibrate?.([100, 60, 100])}>
            Test buzz
          </button>
        </div>
        <div className="diag-log">
          {entries.length === 0 && <p className="hint">No events yet this session.</p>}
          {entries.map((e, i) => (
            <p key={i}>
              <span className="diag-time">
                {new Date(e.t).toLocaleTimeString([], { hour12: false })}
              </span>{' '}
              <strong>{e.tag}</strong> {e.detail}
            </p>
          ))}
        </div>
        <p className="hint">{navigator.userAgent}</p>
        <div className="modal-actions">
          <button className="btn primary" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
