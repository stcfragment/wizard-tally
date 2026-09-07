import { useEffect, useState } from 'react';
import { connSnapshot, diagEntries, onDiag, sendDiag } from './diag.ts';
import { audioState, chime, soundEnabled, unlockAudio } from './sound.ts';

/**
 * On-device troubleshooting for the things we can't see from the server:
 * wake-lock grants/releases, audio-context state, and the live-update
 * connection. Session-only data — "Send to server" ships it to the server
 * logs on demand (the stream also sends it automatically when it's in trouble).
 */
export function Diagnostics({ code, onClose }: { code?: string; onClose: () => void }) {
  const [, setTick] = useState(0);
  const [sendState, setSendState] = useState<'idle' | 'sending' | 'sent' | 'failed'>('idle');
  useEffect(() => onDiag(() => setTick((t) => t + 1)), []);

  const entries = diagEntries();
  const conn = connSnapshot();
  const wakeLockSupported = 'wakeLock' in navigator;
  const vibrateSupported = 'vibrate' in navigator;
  const lastState = conn.lastStateAt
    ? new Date(conn.lastStateAt).toLocaleTimeString([], { hour12: false })
    : 'never';

  const send = async () => {
    setSendState('sending');
    const ok = await sendDiag('manual', code, true);
    setSendState(ok ? 'sent' : 'failed');
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal diag" onClick={(e) => e.stopPropagation()}>
        <h3>Diagnostics</h3>
        <ul className="diag-status">
          <li>
            Live updates: {conn.status} · errors {conn.errors}
            {conn.totalErrors > conn.errors ? ` (${conn.totalErrors} total)` : ''} · last update{' '}
            {lastState}
            {conn.lastVersion !== null ? ` (v${conn.lastVersion})` : ''}
          </li>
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
          <button className="btn ghost" onClick={() => void send()} disabled={sendState === 'sending'}>
            {sendState === 'sending'
              ? 'Sending…'
              : sendState === 'sent'
                ? 'Sent ✓'
                : sendState === 'failed'
                  ? 'Send failed — retry'
                  : 'Send to server'}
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
