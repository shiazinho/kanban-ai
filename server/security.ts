import type { RequestHandler } from 'express';

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

export function isLoopback(host: string): boolean {
  return LOOPBACK.has(host) || host === '::1';
}

/** `host[:port]` -> hostname, or null when the header is missing or malformed. */
function hostnameOf(host: string | undefined): string | null {
  if (!host) return null;
  try {
    return new URL(`http://${host}`).hostname;
  } catch {
    return null;
  }
}

/** A browser sends `Origin` on every POST; it must match the page's own host. */
function sameOrigin(origin: string, host: string | undefined): boolean {
  try {
    return new URL(origin).host === host;
  } catch {
    return false; // includes the opaque `Origin: null`
  }
}

/**
 * The API has no auth and can scaffold files in any folder, so binding to
 * loopback is not enough: a web page can point its own domain at 127.0.0.1 (DNS
 * rebinding) and call it from the user's browser. Two checks close that door:
 *
 * - `Host` must be a loopback name. Skipped when the user bound the server to
 *   another address on purpose, since we cannot know which names point to it.
 * - `Origin`, when present, must be the page served from that same host. The
 *   Vite dev proxy keeps the original `Host`, so development still passes.
 *
 * Requests without `Origin` (curl, scripts) keep working.
 */
export function localOnly(bindHost: string): RequestHandler {
  const checkHost = isLoopback(bindHost);

  return (req, res, next) => {
    const { host, origin } = req.headers;
    const hostname = hostnameOf(host);

    if (checkHost && (hostname === null || !isLoopback(hostname))) {
      res.status(403).json({ ok: false, error: 'forbidden host' });
      return;
    }
    if (origin !== undefined && !sameOrigin(origin, host)) {
      res.status(403).json({ ok: false, error: 'forbidden origin' });
      return;
    }
    next();
  };
}
