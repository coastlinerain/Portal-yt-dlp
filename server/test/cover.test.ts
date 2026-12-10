import { afterEach, describe, expect, it } from 'bun:test';
import { CoverError, fetchCover } from '../src/cover';
import type { Config } from '../src/config';
import { makeTestConfig, removeTestEnv, type TestEnv } from './helpers';

let env: TestEnv | undefined;

afterEach(() => {
  if (env) {
    removeTestEnv(env);
    env = undefined;
  }
});

function config(overrides: Record<string, string> = {}): Config {
  env = makeTestConfig({
    COVER_HOSTS: 'i.ytimg.com,*.ytimg.com',
    COVER_MAX_BYTES: '1000',
    ...overrides,
  });
  return env.config;
}

function image(body = 'jpeg-bytes', type = 'image/jpeg'): Response {
  return new Response(body, { status: 200, headers: { 'content-type': type } });
}

function redirect(location: string, status = 302): Response {
  return new Response('', { status, headers: { location } });
}

describe('fetchCover', () => {
  it('relays an allowed image', async () => {
    const cover = await fetchCover(
      'https://i.ytimg.com/vi/a/hq.jpg',
      config(),
      { fetchImpl: (async () => image()) as unknown as typeof fetch },
    );
    expect(cover.contentType).toBe('image/jpeg');
    expect(new TextDecoder().decode(cover.body)).toBe('jpeg-bytes');
  });

  it('rejects plain http', async () => {
    await expect(
      fetchCover('http://i.ytimg.com/vi/a/hq.jpg', config(), {
        fetchImpl: (async () => image()) as unknown as typeof fetch,
      }),
    ).rejects.toThrow(/https/);
  });

  it('rejects hosts outside the cover allowlist', async () => {
    await expect(
      fetchCover('https://evil.example/cover.jpg', config(), {
        fetchImpl: (async () => image()) as unknown as typeof fetch,
      }),
    ).rejects.toThrow(/not allowed/);
  });

  it('revalidates redirect targets', async () => {
    const calls: string[] = [];
    await expect(
      fetchCover('https://i.ytimg.com/vi/a/hq.jpg', config(), {
        fetchImpl: (async (input: RequestInfo | URL) => {
          calls.push(String(input));
          return redirect('https://evil.example/cover.jpg');
        }) as unknown as typeof fetch,
      }),
    ).rejects.toThrow(/not allowed/);
    expect(calls).toEqual(['https://i.ytimg.com/vi/a/hq.jpg']);
  });

  it('follows two allowed redirects', async () => {
    const calls: string[] = [];
    const cover = await fetchCover(
      'https://i.ytimg.com/vi/a/hq.jpg',
      config(),
      {
        fetchImpl: (async (input: RequestInfo | URL) => {
          calls.push(String(input));
          if (calls.length === 1) return redirect('https://i.ytimg.com/step-1.jpg', 301);
          if (calls.length === 2) return redirect('https://i.ytimg.com/step-2.jpg');
          return image();
        }) as unknown as typeof fetch,
      },
    );
    expect(cover.contentType).toBe('image/jpeg');
    expect(calls).toHaveLength(3);
  });

  it('stops at a third redirect', async () => {
    await expect(
      fetchCover('https://i.ytimg.com/vi/a/hq.jpg', config(), {
        fetchImpl: (async (input: RequestInfo | URL) =>
          redirect(`https://i.ytimg.com/${String(input).length}.jpg`)) as unknown as typeof fetch,
      }),
    ).rejects.toThrow(/Too many redirects/);
  });

  it('rejects non-image responses', async () => {
    await expect(
      fetchCover('https://i.ytimg.com/vi/a/hq.jpg', config(), {
        fetchImpl: (async () => image('<html></html>', 'text/html')) as unknown as typeof fetch,
      }),
    ).rejects.toThrow(/not an image/);
  });

  it('rejects oversized bodies', async () => {
    await expect(
      fetchCover('https://i.ytimg.com/vi/a/hq.jpg', config({ COVER_MAX_BYTES: '10' }), {
        fetchImpl: (async () => image('x'.repeat(11))) as unknown as typeof fetch,
      }),
    ).rejects.toThrow(/too large/);
  });

  it('times out a hanging fetch', async () => {
    const started = Date.now();
    await expect(
      fetchCover('https://i.ytimg.com/vi/a/hq.jpg', config(), {
        fetchImpl: (() => new Promise<Response>(() => undefined)) as unknown as typeof fetch,
        timeoutMs: 20,
      }),
    ).rejects.toThrow(CoverError);
    expect(Date.now() - started).toBeLessThan(1000);
  });
});
