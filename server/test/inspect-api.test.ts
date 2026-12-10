import path from 'node:path';
import { afterEach, describe, expect, it } from 'bun:test';
import { buildApp, type AppBundle } from '../src/app';
import { makeTestConfig, removeTestEnv, type TestEnv } from './helpers';
import { login } from './http';

let env: TestEnv | undefined;
let bundle: AppBundle | undefined;
let cookie = '';
const ip = '10.0.5.1';

afterEach(async () => {
  if (bundle) {
    await bundle.app.close();
    bundle = undefined;
  }
  delete process.env.FAKE_INSPECT_MODE;
  if (env) {
    removeTestEnv(env);
    env = undefined;
  }
});

async function setup(overrides: Record<string, string> = {}): Promise<void> {
  env = makeTestConfig({
    YTDLP_BIN: path.resolve('scripts/fake-ytdlp'),
    ...overrides,
  });
  bundle = await buildApp(env.config, { logger: false });
  cookie = await login(bundle.app, ip);
}

function inspect(payload: unknown, headers: Record<string, string> = { cookie }) {
  return bundle!.app.inject({
    method: 'POST',
    url: '/api/inspect',
    headers,
    payload: payload as Record<string, unknown>,
    remoteAddress: ip,
  });
}

describe('inspect API', () => {
  it('rejects unauthenticated calls', async () => {
    await setup();
    const response = await inspect(
      { url: 'https://www.youtube.com/watch?v=demo' },
      {},
    );
    expect(response.statusCode).toBe(401);
  });

  it('returns a video inspection without host paths', async () => {
    await setup();
    const response = await inspect({
      url: 'https://www.youtube.com/watch?v=demo',
    });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.kind).toBe('video');
    expect(body.entries).toHaveLength(1);
    expect(response.body).not.toContain('/home/');
    expect(response.body).not.toContain('/tmp/');
  });

  it('returns a playlist inspection', async () => {
    process.env.FAKE_INSPECT_MODE = 'playlist';
    await setup();
    const response = await inspect({
      url: 'https://www.youtube.com/playlist?list=OLAK5uy_demo',
    });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.kind).toBe('playlist');
    expect(body.count).toBe(2);
    expect(body.sourceCount).toBe(3);
  });

  it('rejects hosts outside the allowlist before spawning', async () => {
    await setup();
    const response = await inspect({ url: 'https://evil.example/watch?v=x' });
    expect(response.statusCode).toBe(400);
  });

  it('surfaces extractor failures as 422', async () => {
    process.env.FAKE_INSPECT_MODE = 'fail';
    await setup();
    const response = await inspect({
      url: 'https://www.youtube.com/watch?v=demo',
    });
    expect(response.statusCode).toBe(422);
    expect(response.json().error).toContain('boom');
  });
});

describe('cover proxy', () => {
  function cover(pathname: string, headers: Record<string, string> = { cookie }) {
    return bundle!.app.inject({
      method: 'GET',
      url: pathname,
      headers,
      remoteAddress: ip,
    });
  }

  it('requires a session and a url', async () => {
    await setup();
    const anonymous = await cover('/api/preview/cover', {});
    expect(anonymous.statusCode).toBe(401);

    const missing = await cover('/api/preview/cover');
    expect(missing.statusCode).toBe(404);
  });

  it('refuses hosts outside the cover allowlist', async () => {
    await setup();
    const response = await cover(
      `/api/preview/cover?u=${encodeURIComponent('https://evil.example/a.jpg')}`,
    );
    expect(response.statusCode).toBe(404);
  });

  it('relays an allowed image', async () => {
    await setup();
    const original = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response('cover-bytes', {
        status: 200,
        headers: { 'content-type': 'image/jpeg' },
      })) as unknown as typeof fetch;

    try {
      const response = await cover(
        `/api/preview/cover?u=${encodeURIComponent('https://i.ytimg.com/vi/a/hq.jpg')}`,
      );
      expect(response.statusCode).toBe(200);
      expect(response.headers['content-type']).toBe('image/jpeg');
      expect(response.headers['cache-control']).toBe('private, max-age=86400');
    } finally {
      globalThis.fetch = original;
    }
  });
});
