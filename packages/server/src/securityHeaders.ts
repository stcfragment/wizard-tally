import type { MiddlewareHandler } from 'hono';
import { secureHeaders } from 'hono/secure-headers';

/**
 * sha256 CSP sources for the inline <script> bodies of the built index.html.
 * Computed at server startup from the file bun build actually emitted, so the
 * hash survives whatever the minifier does to the pre-paint theme script
 * (which must stay inline — externalizing it would bring back the theme flash).
 */
export function computeInlineScriptHashes(html: string): string[] {
  const hashes: string[] = [];
  const re = /<script(?![^>]*\bsrc\s*=)[^>]*>([\s\S]*?)<\/script>/gi;
  for (const match of html.matchAll(re)) {
    const body = match[1] ?? '';
    if (!body.trim()) continue;
    const digest = new Bun.CryptoHasher('sha256').update(body).digest('base64');
    hashes.push(`sha256-${digest}`);
  }
  return hashes;
}

/**
 * App-level security headers — the app owns these so they hold on any future
 * host; only HSTS defaults to the TLS terminator's side. CSP is production-only:
 * dev mode is Bun HMR, which needs inline scripts and websockets a strict
 * policy would break. The accounts.google.com/gsi/* sources follow Google's
 * documented CSP guidance for Identity Services; COOP must allow popups for
 * the GIS fallback flow on browsers without FedCM.
 */
export function securityHeadersMiddleware(opts: {
  enableCsp: boolean;
  cspHashes?: string[];
  /** Emit HSTS from the app — for hosts with no owned TLS terminator (Cloud Run). */
  enableHsts?: boolean;
}): MiddlewareHandler {
  const hashSources = (opts.cspHashes ?? []).map((h) => `'${h}'`);
  return secureHeaders({
    ...(opts.enableCsp
      ? {
          contentSecurityPolicy: {
            defaultSrc: ["'self'"],
            scriptSrc: ["'self'", ...hashSources, 'https://accounts.google.com/gsi/client'],
            frameSrc: ['https://accounts.google.com/gsi/'],
            connectSrc: ["'self'", 'https://accounts.google.com/gsi/'],
            styleSrc: ["'self'", "'unsafe-inline'", 'https://accounts.google.com/gsi/style'],
            imgSrc: [
              "'self'",
              'data:',
              'https://*.googleusercontent.com',
              'https://gravatar.com',
              'https://*.gravatar.com',
            ],
            mediaSrc: ["'self'", 'blob:'], // synthesized chime WAVs
            baseUri: ["'none'"],
            objectSrc: ["'none'"],
            formAction: ["'self'"],
            frameAncestors: ["'none'"],
          },
        }
      : {}),
    // Behind a TLS-terminating reverse proxy, the proxy owns HSTS; enable
    // this only where the app is its own HTTPS edge (e.g. Cloud Run).
    strictTransportSecurity: opts.enableHsts ? 'max-age=31536000' : false,
    xFrameOptions: 'DENY',
    referrerPolicy: 'strict-origin-when-cross-origin',
    crossOriginOpenerPolicy: 'same-origin-allow-popups', // GIS popup fallback
  });
}
