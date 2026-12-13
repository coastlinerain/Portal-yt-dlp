import { afterEach, describe, expect, it } from 'bun:test';
import { buildApp, type AppBundle } from '../src/app';
import { updateJob, type Job } from '../src/db';
import { CancelledError } from '../src/downloader';
import type { Runner } from '../src/worker';
import { makeTestConfig, removeTestEnv, type TestEnv } from './helpers';
import { login } from './http';

const ip = '10.0.6.1';
let env: TestEnv | undefined;
let bundle: AppBundle | undefined;
let cookie = '';

afterEach(async () => {
  bundle?.worker.stop();
  if (bundle) {
    await bundle.app.close();
    bundle = undefined;
  }
  if (env) {
    removeTestEnv(env);
    env = undefined;
  }
});

async function setup(runner?: Runner): Promise<void> {
  env = makeTestConfig();
  bundle = await buildApp(env.config, { logger: false, runner });
  cookie = await login(bundle.app, ip);
}

async function createBatch(): Promise<{ jobs: Job[]; collectionId: string }> {
  const entries = [1, 2, 3].map((index) => ({
    url: `https://www.youtube.com/watch?v=v${index}`,
    title: `Track ${index}`,
  }));
  const response = await bundle!.app.inject({
    method: 'POST',
    url: '/api/jobs',
    headers: { cookie },
    payload: { entries, collection: { title: 'A Sleeve' } },
    remoteAddress: ip,
  });
  return response.json() as { jobs: Job[]; collectionId: string };
}

async function cancelCollection(id: string) {
  return bundle!.app.inject({
    method: 'POST',
    url: `/api/collections/${id}/cancel`,
    headers: { cookie },
    remoteAddress: ip,
  });
}

async function listJobs(): Promise<Job[]> {
  const response = await bundle!.app.inject({
    method: 'GET',
    url: '/api/jobs',
    headers: { cookie },
    remoteAddress: ip,
  });
  return (response.json() as { jobs: Job[] }).jobs;
}

async function waitFor(check: () => Promise<boolean>): Promise<boolean> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (await check()) return true;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return false;
}

describe('collection cancel', () => {
  it('cancels queued siblings and leaves filed tracks alone', async () => {
    await setup();
    const { jobs: created, collectionId } = await createBatch();
    updateJob(bundle!.db, created[1].id, {
      status: 'done',
      file_path: 'Track 2.opus',
      finished_at: Date.now(),
    });

    const response = await cancelCollection(collectionId);
    expect(response.statusCode).toBe(200);
    const changed = (response.json() as { jobs: Job[] }).jobs;
    expect(changed).toHaveLength(2);

    const after = await listJobs();
    expect(after.filter((job) => job.status === 'cancelled')).toHaveLength(2);
    expect(after.find((job) => job.id === created[1].id)?.status).toBe('done');
  });

  it('404s for an unknown sleeve', async () => {
    await setup();
    const response = await cancelCollection('not-a-sleeve');
    expect(response.statusCode).toBe(404);
  });

  it('cancels a track waiting on a conflict', async () => {
    await setup();
    const { jobs: created, collectionId } = await createBatch();
    updateJob(bundle!.db, created[0].id, {
      status: 'conflict',
      conflict_path: 'A Sleeve/Track 1.opus',
    });

    const response = await cancelCollection(collectionId);
    expect(response.statusCode).toBe(200);

    const after = await listJobs();
    expect(after.find((job) => job.id === created[0].id)?.status).toBe(
      'cancelled',
    );
  });

  it('aborts the track that is spinning', async () => {
    const runner: Runner = async (_job, _onProgress, signal) => {
      await new Promise<void>((resolve) => {
        signal.addEventListener('abort', () => resolve(), { once: true });
      });
      throw new CancelledError();
    };

    await setup(runner);
    const { collectionId } = await createBatch();
    bundle!.worker.start();

    expect(
      await waitFor(async () =>
        (await listJobs()).some((job) => job.status === 'running'),
      ),
    ).toBe(true);

    const response = await cancelCollection(collectionId);
    expect(response.statusCode).toBe(200);

    expect(
      await waitFor(async () =>
        (await listJobs()).every((job) => job.status === 'cancelled'),
      ),
    ).toBe(true);
  });

  it('still cancels a single job', async () => {
    await setup();
    const response = await bundle!.app.inject({
      method: 'POST',
      url: '/api/jobs',
      headers: { cookie },
      payload: { url: 'https://www.youtube.com/watch?v=single' },
      remoteAddress: ip,
    });
    const job = response.json().job as Job;

    const cancelled = await bundle!.app.inject({
      method: 'POST',
      url: `/api/jobs/${job.id}/cancel`,
      headers: { cookie },
      remoteAddress: ip,
    });
    expect(cancelled.json().job.status).toBe('cancelled');
  });
});
