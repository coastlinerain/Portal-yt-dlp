import { afterEach, describe, expect, it } from 'bun:test';
import {
  createJobRecord,
  getJob,
  listJobs,
  markInterrupted,
  nextQueued,
  openDb,
  updateJob,
  type Job,
} from '../src/db';
import { makeTestConfig, removeTestEnv, type TestEnv } from './helpers';

let env: TestEnv;

afterEach(() => {
  if (env) removeTestEnv(env);
});

function sample(overrides: Partial<Job> = {}): Job {
  return {
    id: 'job-1',
    url: 'https://youtu.be/abc',
    host: 'youtu.be',
    artist: null,
    album: null,
    title: null,
    format: 'opus',
    status: 'queued',
    progress: 0,
    speed: null,
    eta: null,
    file_path: null,
    error: null,
    attempts: 0,
    created_at: Date.now(),
    started_at: null,
    finished_at: null,
    ...overrides,
  };
}

describe('database', () => {
  it('stores and reads a job', () => {
    env = makeTestConfig();
    const db = openDb(env.config);
    createJobRecord(db, sample());

    const job = getJob(db, 'job-1');
    expect(job?.status).toBe('queued');
    expect(listJobs(db)).toHaveLength(1);
    expect(nextQueued(db)?.id).toBe('job-1');

    db.close();
  });

  it('updates jobs and marks interrupted runs failed', () => {
    env = makeTestConfig();
    const db = openDb(env.config);
    createJobRecord(db, sample());
    createJobRecord(db, sample({ id: 'job-2', created_at: Date.now() + 1 }));

    updateJob(db, 'job-1', { status: 'running', progress: 12 });
    markInterrupted(db);

    expect(getJob(db, 'job-1')?.status).toBe('failed');
    expect(getJob(db, 'job-1')?.error).toBe('Interrupted by restart');
    expect(getJob(db, 'job-2')?.status).toBe('queued');

    db.close();
  });
});
