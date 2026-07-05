import { request } from './api.ts';

export interface MeUser {
  name: string;
  givenName: string | null;
  picture: string | null;
}

export interface Me {
  googleClientId: string | null;
  user: MeUser | null;
  buildId?: string;
}

export function fetchMe(): Promise<Me> {
  return request<Me>('/api/auth/me');
}

export function sendCredential(credential: string): Promise<{ user: MeUser }> {
  return request<{ user: MeUser }>('/api/auth/google', {
    method: 'POST',
    body: JSON.stringify({ credential }),
  });
}

export async function logout(): Promise<void> {
  await fetch('/api/auth/logout', { method: 'POST' });
}

// ---- Google Identity Services script loading ----

declare global {
  interface Window {
    google?: {
      accounts: {
        id: {
          initialize(config: {
            client_id: string;
            callback: (response: { credential: string }) => void;
            use_fedcm_for_prompt?: boolean;
            use_fedcm_for_button?: boolean;
          }): void;
          renderButton(parent: HTMLElement, options: Record<string, unknown>): void;
        };
      };
    };
  }
}

let gisPromise: Promise<void> | null = null;

/** Loads the GIS script once; rejects quietly if blocked (button just won't render). */
export function loadGis(): Promise<void> {
  if (window.google?.accounts?.id) return Promise.resolve();
  if (!gisPromise) {
    gisPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      script.defer = true;
      script.onload = () => (window.google?.accounts?.id ? resolve() : reject(new Error('GIS unavailable')));
      script.onerror = () => {
        gisPromise = null; // allow retry on next mount
        reject(new Error('GIS script blocked or unreachable'));
      };
      document.head.appendChild(script);
    });
  }
  return gisPromise;
}
