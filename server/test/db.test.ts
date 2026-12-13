import fs from 'node:fs';
import path from 'node:path';
import { Database } from 'bun:sqlite';
import { afterEach, describe, expect, it } from 'bun:test';
import {
  createJobRecord,
  getJob,
  hasFiledPath,
  listJobs,
  listJobsByCollection,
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
    collection_id: null,
    collection_title: null,
    collection_index: null,
    collection_size: null,
    track_no: null,
    album_artist: null,
    conflict_path: null,
    conflict_replaceable: false,
    note: null,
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

  it('stores filing and conflict fields', () => {
    env = makeTestConfig();
    const db = openDb(env.config);
    createJobRecord(
      db,
      sample({
        album_artist: 'Various Artists',
        conflict_path: 'A/B/01 - Song.opus',
        conflict_replaceable: true,
        note: 'Skipped: already filed',
        status: 'conflict',
      }),
    );

    const job = getJob(db, 'job-1');
    expect(job?.album_artist).toBe('Various Artists');
    expect(job?.conflict_path).toBe('A/B/01 - Song.opus');
    expect(job?.conflict_replaceable).toBe(true);
    expect(job?.note).toBe('Skipped: already filed');
    expect(job?.status).toBe('conflict');
    db.close();
  });

  it('finds only filed jobs by relative path', () => {
    env = makeTestConfig();
    const db = openDb(env.config);
    createJobRecord(
      db,
      sample({ status: 'done', file_path: 'A/B/01 - Song.opus' }),
    );
    createJobRecord(
      db,
      sample({ id: 'job-2', status: 'failed', file_path: 'A/C/02 - Other.opus' }),
    );

    expect(hasFiledPath(db, 'A/B/01 - Song.opus')).toBe(true);
    expect(hasFiledPath(db, 'A/C/02 - Other.opus')).toBe(false);
    expect(hasFiledPath(db, 'A/B/missing.opus')).toBe(false);
    db.close();
  });
});

describe('batch columns', () => {
  it('adds batch columns to an existing database without losing rows', () => {
    env = makeTestConfig();
    fs.mkdirSync(env.config.appData, { recursive: true });
    const file = path.join(env.config.appData, 'crate.db');
    const legacy = new Database(file);
    legacy.exec(`
      CREATE TABLE jobs (
        id TEXT PRIMARY KEY, url TEXT NOT NULL, host TEXT NOT NULL,
        artist TEXT, album TEXT, title TEXT,
        format TEXT NOT NULL DEFAULT 'opus', status TEXT NOT NULL DEFAULT 'queued',
        progress REAL NOT NULL DEFAULT 0, speed TEXT, eta TEXT, file_path TEXT,
        error TEXT, attempts INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL, started_at INTEGER, finished_at INTEGER
      );
    `);
    legacy
      .query(
        `INSERT INTO jobs (id, url, host, status, created_at) VALUES (?, ?, ?, 'done', ?)`,
      )
      .run('legacy-1', 'https://youtu.be/abc', 'youtu.be', 1);
    legacy.close();

    const db = openDb(env.config);
    expect(getJob(db, 'legacy-1')?.status).toBe('done');
    expect(getJob(db, 'legacy-1')?.collection_id).toBeNull();
    const columns = (
      db.query("PRAGMA table_info('jobs')").all() as { name: string }[]
    ).map((row) => row.name);
    for (const column of [
      'collection_id',
      'collection_title',
      'collection_index',
      'collection_size',
      'track_no',
      'album_artist',
      'conflict_path',
      'conflict_replaceable',
      'note',
    ]) {
      expect(columns).toContain(column);
    }
    db.close();

    openDb(env.config).close();
  });

  it('lists a collection by index', () => {
    env = makeTestConfig();
    const db = openDb(env.config);
    createJobRecord(db, sample({ id: 'b', collection_id: 'c1', collection_index: 2 }));
    createJobRecord(db, sample({ id: 'a', collection_id: 'c1', collection_index: 1 }));
    createJobRecord(db, sample({ id: 'z', collection_id: null }));
    expect(listJobsByCollection(db, 'c1').map((job) => job.id)).toEqual(['a', 'b']);
    db.close();
  });
});
