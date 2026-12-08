import { afterEach, describe, expect, it } from 'bun:test';
import { buildApp, type AppBundle } from '../src/app';
import { makeTestConfig, removeTestEnv, type TestEnv } from './helpers';
import { login } from './http';

let env: TestEnv;
let bundle: AppBundle;
let cookie: string;

afterEach(async () => {
  await bundle?.app.close();
  if (env) removeTestEnv(env);
});

async function setup(): Promise<void> {
  env = makeTestConfig();
  bundle = await buildApp(env.config, { logger: false });
  cookie = await login(bundle.app, '10.0.2.1');
}

describe('jobs API', () => {
  it('creates, lists, cancels and retries a job', async () => {
    await setup();

    const created = await bundle.app.inject({
      method: 'POST',
      url: '/api/jobs',
      headers: { cookie },
      payload: {
        url: 'https://www.youtube.com/watch?v=abc123',
        artist: 'An Artist',
        album: 'An Album',
        title: 'A Song',
        format: 'mp3',
      },
      remoteAddress: '10.0.2.1',
    });
    expect(created.statusCode).toBe(201);
    const job = created.json().job;
    expect(job.status).toBe('queued');
    expect(job.format).toBe('mp3');
    expect(job.file_path).toBeNull();

    const listed = await bundle.app.inject({
      method: 'GET',
      url: '/api/jobs',
      headers: { cookie },
      remoteAddress: '10.0.2.1',
    });
    expect(listed.json().jobs).toHaveLength(1);

    const cancelled = await bundle.app.inject({
      method: 'POST',
      url: `/api/jobs/${job.id}/cancel`,
      headers: { cookie },
      remoteAddress: '10.0.2.1',
    });
    expect(cancelled.json().job.status).toBe('cancelled');

    const retried = await bundle.app.inject({
      method: 'POST',
      url: `/api/jobs/${job.id}/retry`,
      headers: { cookie },
      remoteAddress: '10.0.2.1',
    });
    expect(retried.json().job.status).toBe('queued');
  });

  it('rejects hosts outside the allowlist', async () => {
    await setup();
    const response = await bundle.app.inject({
      method: 'POST',
      url: '/api/jobs',
      headers: { cookie },
      payload: { url: 'https://evil.example/track' },
      remoteAddress: '10.0.2.1',
    });
    expect(response.statusCode).toBe(400);
  });
});
