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

export { hostAllowed };

export interface InspectTarget {
  url: URL;
  focusId: string | null;
}

export type InspectTargetResult =
  | { ok: true; value: InspectTarget }
  | { ok: false; error: string };

const CHANNEL_PATHS = [
  /^\/@/,
  /^\/channel\//,
  /^\/c\//,
  /^\/user\//,
  /^\/results/,
  /^\/hashtag\//,
];

const AUTO_LIST_PREFIXES = ['RD', 'UL', 'LL', 'WL'];

function isYouTubeHost(host: string): boolean {
  return host === 'youtube.com' || host.endsWith('.youtube.com') || host === 'youtu.be';
}

export function resolveInspectUrl(
  input: unknown,
  allowedHosts: string[],
): InspectTargetResult {
  const validated = validateUrl(input, allowedHosts);
  if (!validated.ok) return validated;

  const url = new URL(validated.value.url.toString());
  const host = validated.value.host;

  if (!isYouTubeHost(host)) {
    return { ok: true, value: { url, focusId: null } };
  }

  if (CHANNEL_PATHS.some((pattern) => pattern.test(url.pathname))) {
    return { ok: false, error: 'Paste a track or playlist link.' };
  }

  let focusId = url.searchParams.get('v');
  if (!focusId && host === 'youtu.be') {
    const id = url.pathname.replace(/^\/+/, '').split('/')[0];
    focusId = id || null;
  }

  const list = url.searchParams.get('list');
  const autoList =
    (list !== null && AUTO_LIST_PREFIXES.some((prefix) => list.startsWith(prefix))) ||
    url.searchParams.get('start_radio') === '1';

  if (autoList) {
    url.searchParams.delete('list');
    url.searchParams.delete('start_radio');
    url.searchParams.delete('index');
  }

  return { ok: true, value: { url, focusId } };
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
