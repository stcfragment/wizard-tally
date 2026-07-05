import { diag } from './diag.ts';

/**
 * Chimes for the shared table moments, synthesized once into WAV blobs and
 * played through <audio> elements — NOT the Web Audio API. The distinction
 * matters on iOS: Web Audio is muted by the hardware ring/silent switch,
 * while media elements play through it (the YouTube behavior), which is
 * what a deliberate, user-enabled game chime should do.
 *
 * iOS autoplay rules: an element must be played once from a user gesture
 * before JS may play it on its own. unlockAudio() does a muted play+pause
 * "prime" of both elements on the first tap (every player taps to bid).
 */

const KEY = 'wizard:sound';

export function soundEnabled(): boolean {
  return localStorage.getItem(KEY) !== 'off';
}

export function setSoundEnabled(on: boolean): void {
  localStorage.setItem(KEY, on ? 'on' : 'off');
  diag('audio', on ? 'unmuted' : 'muted');
}

interface Note {
  freq: number;
  at: number; // seconds from start
  dur: number;
}

const CHIMES: Record<'bids' | 'round', Note[]> = {
  // Two quick rising notes: "everyone's in".
  bids: [
    { freq: 659.3, at: 0, dur: 0.12 }, // E5
    { freq: 784.0, at: 0.13, dur: 0.18 }, // G5
  ],
  // One warmer rise: "new round".
  round: [
    { freq: 392.0, at: 0, dur: 0.16 }, // G4
    { freq: 523.3, at: 0.15, dur: 0.28 }, // C5
  ],
};

/** Sine notes with a soft envelope → 16-bit mono WAV, as a blob URL. */
function synthWavUrl(notes: Note[]): string {
  const rate = 44100;
  const seconds = Math.max(...notes.map((n) => n.at + n.dur)) + 0.05;
  const length = Math.ceil(seconds * rate);
  const samples = new Float32Array(length);
  for (const { freq, at, dur } of notes) {
    const start = Math.floor(at * rate);
    const count = Math.floor(dur * rate);
    for (let i = 0; i < count; i++) {
      const t = i / rate;
      const attack = Math.min(1, t / 0.02);
      const decay = Math.exp(-3 * (t / dur));
      samples[start + i]! += Math.sin(2 * Math.PI * freq * t) * 0.25 * attack * decay;
    }
  }
  const buffer = new ArrayBuffer(44 + length * 2);
  const view = new DataView(buffer);
  const str = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };
  str(0, 'RIFF');
  view.setUint32(4, 36 + length * 2, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  str(36, 'data');
  view.setUint32(40, length * 2, true);
  for (let i = 0; i < length; i++) {
    view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, samples[i]!)) * 32767, true);
  }
  return URL.createObjectURL(new Blob([buffer], { type: 'audio/wav' }));
}

let elements: Record<'bids' | 'round', HTMLAudioElement> | null = null;
let primed = false;
let priming = false;

function ensureElements() {
  if (!elements) {
    elements = {
      bids: new Audio(synthWavUrl(CHIMES.bids)),
      round: new Audio(synthWavUrl(CHIMES.round)),
    };
    for (const el of Object.values(elements)) el.preload = 'auto';
    diag('audio', 'elements created');
  }
  return elements;
}

export function audioState(): string {
  if (!elements) return 'not created';
  return primed ? 'primed' : 'created, not primed';
}

/** Call from a user gesture. Primes both elements so later SSE-driven plays work. */
export function unlockAudio(): void {
  try {
    const els = ensureElements();
    // Belt and braces where the Audio Session API exists.
    const session = (navigator as { audioSession?: { type: string } }).audioSession;
    if (session && session.type !== 'playback') {
      session.type = 'playback';
      diag('audio', 'audioSession set to playback');
    }
    if (primed || priming) return;
    priming = true;
    void Promise.all(
      Object.values(els).map((el) => {
        el.muted = true;
        return el.play().then(() => {
          el.pause();
          el.currentTime = 0;
          el.muted = false;
        });
      })
    )
      .then(() => {
        primed = true;
        diag('audio', 'primed');
      })
      .catch((e: Error) => {
        priming = false; // retry on the next tap
        for (const el of Object.values(els)) el.muted = false;
        diag('audio', `prime failed: ${e.name}`);
      });
  } catch {
    diag('audio', 'unavailable');
  }
}

export async function chime(kind: 'bids' | 'round'): Promise<void> {
  if (!soundEnabled()) {
    diag('chime', `${kind}: skipped (muted)`);
    return;
  }
  try {
    const el = ensureElements()[kind];
    el.currentTime = 0;
    await el.play();
    diag('chime', `${kind}: played`);
  } catch (e) {
    diag('chime', `${kind}: play rejected (${(e as Error).name})`);
  }
}
