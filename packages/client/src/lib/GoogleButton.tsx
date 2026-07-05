import { useEffect, useRef } from 'react';
import type { MeUser } from './auth.ts';
import { loadGis, sendCredential } from './auth.ts';

export function GoogleButton({
  clientId,
  onSignedIn,
  onError,
}: {
  clientId: string;
  onSignedIn: (user: MeUser) => void;
  onError?: (message: string) => void;
}) {
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadGis()
      .then(() => {
        if (cancelled || !ref.current || !window.google) return;
        window.google.accounts.id.initialize({
          client_id: clientId,
          use_fedcm_for_prompt: true,
          use_fedcm_for_button: true,
          callback: ({ credential }) => {
            sendCredential(credential)
              .then(({ user }) => onSignedIn(user))
              .catch((e: unknown) =>
                onError?.(e instanceof Error ? e.message : 'Sign-in failed.')
              );
          },
        });
        window.google.accounts.id.renderButton(ref.current, {
          type: 'standard',
          theme: 'filled_black',
          size: 'large',
          text: 'signin_with',
          shape: 'pill',
        });
      })
      .catch(() => {
        /* script blocked — no button, guest flow unaffected */
      });
    return () => {
      cancelled = true;
    };
  }, [clientId, onSignedIn, onError]);

  return <div className="google-btn" ref={ref} />;
}
