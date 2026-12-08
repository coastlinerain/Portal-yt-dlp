import { isIP } from 'node:net';

export interface ValidUrl {
  url: URL;
  host: string;
}

export type UrlResult =
  | { ok: true; value: ValidUrl }
  | { ok: false; error: string };

function hostAllowed(host: string, allowedHosts: string[]): boolean {
  return allowedHosts.some((entry) => {
    if (entry.startsWith('*.')) {
      const base = entry.slice(2);
      return host === base || host.endsWith(`.${base}`);
    }
    return host === entry;
  });
}

export function validateUrl(input: unknown, allowedHosts: string[]): UrlResult {
  if (typeof input !== 'string') {
    return { ok: false, error: 'Paste a link first.' };
  }

  const raw = input.trim();
  if (!raw) return { ok: false, error: 'Paste a link first.' };
  if (raw.length > 2048) return { ok: false, error: 'That link is too long.' };

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, error: 'That does not look like a URL.' };
  }

  if (url.protocol !== 'https:') {
    return { ok: false, error: 'Only https links are accepted.' };
  }
  if (url.username || url.password) {
    return { ok: false, error: 'Links with credentials are not accepted.' };
  }
  if (url.port && url.port !== '443') {
    return { ok: false, error: 'Only the standard https port is accepted.' };
  }

  const host = url.hostname.toLowerCase().replace(/\.$/, '').replace(/^\[|\]$/g, '');

  if (!host || host === 'localhost' || host.endsWith('.localhost')) {
    return { ok: false, error: 'That host is not allowed.' };
  }
  if (isIP(host) !== 0) {
    return { ok: false, error: 'IP addresses are not accepted.' };
  }
  if (!hostAllowed(host, allowedHosts)) {
    return {
      ok: false,
      error: `Only these sites are accepted: ${allowedHosts.join(', ')}.`,
    };
  }

  return { ok: true, value: { url, host } };
}
