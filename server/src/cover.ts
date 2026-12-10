import type { Config } from './config';
import { hostAllowed } from './urls';

export class CoverError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CoverError';
  }
}

export interface Cover {
  contentType: string;
  body: Uint8Array;
}

export interface CoverOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 8000;
const MAX_REDIRECTS = 2;

function validateCoverUrl(raw: string, config: Config): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new CoverError('That cover link is not valid.');
  }
  if (url.protocol !== 'https:') {
    throw new CoverError('Only https covers are accepted.');
  }
  if (url.username || url.password) {
    throw new CoverError('That cover link is not valid.');
  }
  if (!hostAllowed(url.hostname.toLowerCase(), config.coverHosts)) {
    throw new CoverError('That cover host is not allowed.');
  }
  return url;
}

async function fetchWithTimeout(
  fetchImpl: typeof fetch,
  url: URL,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;

  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new CoverError('The cover took too long.'));
    }, timeoutMs);
  });

  try {
    return await Promise.race([
      fetchImpl(url.toString(), { redirect: 'manual', signal: controller.signal }),
      expired,
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function readCapped(response: Response, maxBytes: number): Promise<Uint8Array> {
  if (!response.body) {
    const buffer = new Uint8Array(await response.arrayBuffer());
    if (buffer.byteLength > maxBytes) throw new CoverError('The cover is too large.');
    return buffer;
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new CoverError('The cover is too large.');
    }
    chunks.push(value);
  }

  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

export async function fetchCover(
  upstream: string,
  config: Config,
  options: CoverOptions = {},
): Promise<Cover> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  let current = validateCoverUrl(upstream, config);
  let response: Response | undefined;

  for (let hop = 0; ; hop += 1) {
    response = await fetchWithTimeout(fetchImpl, current, timeoutMs);

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) throw new CoverError('The cover redirect is broken.');
      if (hop >= MAX_REDIRECTS) throw new CoverError('Too many redirects.');
      current = validateCoverUrl(new URL(location, current).toString(), config);
      continue;
    }

    break;
  }

  if (!response) throw new CoverError('Could not fetch the cover.');
  if (!response.ok) {
    throw new CoverError(`The cover could not be fetched (${response.status}).`);
  }

  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.toLowerCase().startsWith('image/')) {
    throw new CoverError('The cover is not an image.');
  }

  const body = await readCapped(response, config.coverMaxBytes);
  if (body.byteLength === 0) throw new CoverError('The cover is empty.');

  return { contentType, body };
}
