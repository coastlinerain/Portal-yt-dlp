import { afterEach, describe, expect, it } from 'bun:test';
import { buildApp, type AppBundle } from '../src/app';
import { createJobRecord, getJob, type Job } from '../src/db';
import { jobEvents } from '../src/events';
import { makeTestConfig, removeTestEnv, type TestEnv } from './helpers';
import { login } from './http';

let env: TestEnv;
let bundle: AppBundle;
let cookie: string;

afterEach(async () => {
  await bundle?.app.close();
  if (env) removeTestEnv(env);
});

async function setup(overrides: Record<string, string> = {}): Promise<void> {
  env = makeTestConfig(overrides);
  bundle = await buildApp(env.config, { logger: false });
  cookie = await login(bundle.app, '10.0.3.1');
}

function conflictJob(overrides: Partial<Job> = {}): Job {
  const fixture: Job = {
    id: 'conflict-1',
    url: 'https://www.youtube.com/watch?v=abc123',
    host: 'www.youtube.com',
    artist: null,
    album: null,
    title: 'A Song',
    format: 'opus',
    status: 'conflict',
    progress: 0,
    speed: null,
    eta: null,
    file_path: null,
    error: null,
    attempts: 0,
    created_at: Date.now(),
    started_at: null,
    finished_at: null,
    collection_id: null,
    collection_title: null,
    collection_index: null,
    collection_size: null,
    track_no: null,
    album_artist: null,
    conflict_path: 'An Artist/An Album/A Song.opus',
    conflict_replaceable: false,
    note: null,
    ...overrides,
  };
  createJobRecord(bundle.db, fixture);
  return fixture;
}

describe('resolve API', () => {
  it('requires auth and validates the choice', async () => {
    await setup();

    const anonymous = await bundle.app.inject({
      method: 'POST',
      url: '/api/jobs/x/resolve',
      payload: { choice: 'skip' },
      remoteAddress: '10.0.3.1',
    });
    expect(anonymous.statusCode).toBe(401);

    const bad = await bundle.app.inject({
      method: 'POST',
      url: '/api/jobs/x/resolve',
      headers: { cookie },
      payload: { choice: 'nope' },
      remoteAddress: '10.0.3.1',
    });
    expect(bad.statusCode).toBe(400);
  });

  it('resolves a conflict and emits the job', async () => {
    await setup();
    conflictJob();

    const emitted: string[] = [];
    const listener = (job: Job): void => {
      emitted.push(job.id);
    };
    jobEvents.on('job', listener);
    try {
      const response = await bundle.app.inject({
        method: 'POST',
        url: '/api/jobs/conflict-1/resolve',
        headers: { cookie },
        payload: { choice: 'skip' },
        remoteAddress: '10.0.3.1',
      });
      expect(response.statusCode).toBe(200);
      expect(response.json().job).toMatchObject({
        status: 'done',
        note: 'Skipped: already filed',
      });
      expect(emitted).toEqual(['conflict-1']);
    } finally {
      jobEvents.off('job', listener);
    }
  });

  it('returns 404 for an unknown job', async () => {
    await setup();
    const response = await bundle.app.inject({
      method: 'POST',
      url: '/api/jobs/missing/resolve',
      headers: { cookie },
      payload: { choice: 'skip' },
      remoteAddress: '10.0.3.1',
    });
    expect(response.statusCode).toBe(404);
  });

  it('returns 409 when replace is not allowed', async () => {
    await setup();
    conflictJob({ id: 'conflict-2', conflict_replaceable: false });
    const response = await bundle.app.inject({
      method: 'POST',
      url: '/api/jobs/conflict-2/resolve',
      headers: { cookie },
      payload: { choice: 'replace' },
      remoteAddress: '10.0.3.1',
    });
    expect(response.statusCode).toBe(409);
  });

  it('returns 500 and marks the job failed when resolution cannot run', async () => {
    await setup();
    conflictJob({ id: 'conflict-3' });
    const response = await bundle.app.inject({
      method: 'POST',
      url: '/api/jobs/conflict-3/resolve',
      headers: { cookie },
      payload: { choice: 'keep-both' },
      remoteAddress: '10.0.3.1',
    });
    expect(response.statusCode).toBe(500);
    expect(getJob(bundle.db, 'conflict-3')?.status).toBe('failed');
  });
});
