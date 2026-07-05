import { useEffect } from 'react';
import { diag } from './diag.ts';

/**
 * Holds a screen wake lock while `active`, so phones don't dim mid-game.
 *
 * iOS drops the lock on more than tab-hides: notification shade, control
 * center, system dialogs, Low Power Mode flips. So we re-acquire from three
 * triggers: the sentinel's own release event (when still visible), returning
 * to the tab, and any tap (denials, e.g. Low Power Mode, get retried there).
 */
export function useWakeLock(active: boolean) {
  useEffect(() => {
    if (!active) return;
    if (!('wakeLock' in navigator)) {
      diag('wakelock', 'unsupported browser');
      return;
    }
    let lock: WakeLockSentinel | null = null;
    let stopped = false;

    const acquire = async () => {
      if (stopped || document.visibilityState !== 'visible') return;
      if (lock && !lock.released) return; // already held
      try {
        const acquired = await navigator.wakeLock.request('screen');
        if (stopped) {
          void acquired.release().catch(() => {});
          return;
        }
        lock = acquired;
        diag('wakelock', 'acquired');
        acquired.addEventListener('release', () => {
          const visible = document.visibilityState === 'visible';
          diag('wakelock', `released by system (visible=${visible})`);
          lock = null;
          // Released while still visible (notification shade etc.): take it
          // straight back rather than waiting for the next tap.
          if (!stopped && visible) setTimeout(() => void acquire(), 300);
        });
      } catch (error) {
        const e = error as Error;
        diag('wakelock', `denied: ${e.name} ${e.message}`);
      }
    };
    const onAttempt = () => void acquire();
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') void acquire();
    };

    void acquire();
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pointerdown', onAttempt);
    return () => {
      stopped = true;
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pointerdown', onAttempt);
      void lock?.release().catch(() => {});
    };
  }, [active]);
}
