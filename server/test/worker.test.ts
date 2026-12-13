import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'bun:test';
import { getJob, openDb, updateJob, type Db, type Job } from '../src/db';
import { JobService } from '../src/jobs';
import type { Tagger } from '../src/tagger';
import { Worker, type Runner } from '../src/worker';
import { makeTestConfig, removeTestEnv, type TestEnv } from './helpers';

let env: TestEnv;
let db: Db;
let jobs: JobService;
let worker: Worker;

afterEach(() => {
  worker?.stop();
  db?.close();
  if (env) removeTestEnv(env);
});

function setup(runner: Runner, tag: Tagger = async () => {}): void {
  env = makeTestConfig();
  db = openDb(env.config);
  jobs = new JobService(db, env.config);
  worker = new Worker(db, env.config, runner, console, tag);
}

const successfulRunner: Runner = async (job, onProgress) => {
  onProgress({ percent: 50, speed: '1 MiB/s', eta: '2s' });
  const temp = path.join(env.config.tempDir, job.id);
  fs.mkdirSync(temp, { recursive: true });
  const file = path.join(temp, 'audio.opus');
  fs.writeFileSync(file, 'not really audio');
  return {
    filePath: file,
    info: { title: 'A Song', artist: 'An Artist', album: 'An Album' },
  };
};

const organizingRunner: Runner = async (job) => {
  const temp = path.join(env.config.tempDir, job.id);
  fs.mkdirSync(temp, { recursive: true });
  const file = path.join(temp, 'audio.opus');
  fs.writeFileSync(file, `audio-${job.id}`);
  return {
    filePath: file,
    info: { title: job.title ?? 'A Song', artist: 'An Artist', album: 'An Album' },
  };
};

function enqueue(title: string): Job {
  return jobs.create({ url: 'https://www.youtube.com/watch?v=abc123', title });
}

describe('worker', () => {
  it('moves a successful download into the library', async () => {
    setup(successfulRunner);
    const job = jobs.create({
      url: 'https://www.youtube.com/watch?v=abc123',
    });

    await worker.tick();

    const done = getJob(db, job.id);
    expect(done?.status).toBe('done');
    expect(done?.progress).toBe(100);
    expect(done?.file_path).toBe('An Artist/An Album/A Song.opus');

    const file = path.join(env.config.musicDir, 'An Artist/An Album/A Song.opus');
    expect(fs.existsSync(file)).toBe(true);
    expect(fs.statSync(file).mode & 0o777).toBe(0o660);
  });

  it('cancels a running job', async () => {
    let started!: () => void;
    const startedPromise = new Promise<void>((resolve) => {
      started = resolve;
    });

    const hangingRunner: Runner = (_job, _onProgress, signal) =>
      new Promise((_resolve, reject) => {
        started();
        signal.addEventListener(
          'abort',
          () => reject(new Error('aborted')),
          { once: true },
        );
      });

    setup(hangingRunner);
    const job = jobs.create({
      url: 'https://soundcloud.com/artist/track',
    });

    const tick = worker.tick();
    await startedPromise;
    const cancelling = worker.cancel(job.id);
    expect(cancelling?.status).toBe('cancelling');

    await tick;
    expect(getJob(db, job.id)?.status).toBe('cancelled');
  });

  it('pauses on a collision, keeps temp, and continues the queue', async () => {
    setup(organizingRunner);
    fs.mkdirSync(path.join(env.config.musicDir, 'An Artist', 'An Album'), { recursive: true });
    fs.writeFileSync(path.join(env.config.musicDir, 'An Artist/An Album/A Song.opus'), 'old');
    const first = enqueue('A Song');
    const second = enqueue('Other Song');

    await worker.tick();
    expect(getJob(db, first.id)?.status).toBe('conflict');
    expect(getJob(db, first.id)?.conflict_path).toBe('An Artist/An Album/A Song.opus');
    expect(getJob(db, first.id)?.conflict_replaceable).toBe(false);
    expect(fs.existsSync(path.join(env.config.tempDir, first.id, 'audio.opus'))).toBe(true);

    await worker.tick();
    expect(getJob(db, second.id)?.status).toBe('done');
    expect(getJob(db, second.id)?.file_path).toBe('An Artist/An Album/Other Song.opus');
  });

  it('resolves skip, keep-both and owned replace', async () => {
    setup(organizingRunner);
    const dir = path.join(env.config.musicDir, 'An Artist', 'An Album');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'A Song.opus'), 'old');

    const skipped = enqueue('A Song');
    await worker.tick();
    expect((await worker.resolveConflict(skipped.id, 'skip')).note).toBe('Skipped: already filed');
    expect(fs.existsSync(path.join(env.config.tempDir, skipped.id))).toBe(false);

    const kept = enqueue('A Song');
    await worker.tick();
    await worker.resolveConflict(kept.id, 'keep-both');
    expect(getJob(db, kept.id)?.file_path).toBe('An Artist/An Album/A Song (2).opus');

    const owned = enqueue('A Song');
    updateJob(db, owned.id, { status: 'done', file_path: 'An Artist/An Album/A Song.opus' });
    const replacing = enqueue('A Song');
    await worker.tick();
    expect(getJob(db, replacing.id)?.status).toBe('conflict');
    expect(getJob(db, replacing.id)?.conflict_replaceable).toBe(true);
    const resolved = await worker.resolveConflict(replacing.id, 'replace');
    expect(resolved.file_path).toBe('An Artist/An Album/A Song.opus');
    expect(fs.readFileSync(path.join(dir, 'A Song.opus'), 'utf8')).toMatch(/^audio-/);
    expect(fs.readdirSync(path.join(env.config.tempDir, 'conflicts'))).toHaveLength(1);
  });

  it('refuses replace for a file Crate Drop does not own', async () => {
    setup(organizingRunner);
    fs.mkdirSync(path.join(env.config.musicDir, 'An Artist', 'An Album'), { recursive: true });
    fs.writeFileSync(path.join(env.config.musicDir, 'An Artist/An Album/A Song.opus'), 'old');
    const job = enqueue('A Song');
    await worker.tick();
    await expect(worker.resolveConflict(job.id, 'replace')).rejects.toMatchObject({ statusCode: 409 });
  });

  it('refuses replace when the owned file disappears before resolution', async () => {
    setup(organizingRunner);
    const dir = path.join(env.config.musicDir, 'An Artist', 'An Album');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'A Song.opus'), 'old');

    const owned = enqueue('A Song');
    updateJob(db, owned.id, { status: 'done', file_path: 'An Artist/An Album/A Song.opus' });
    const replacing = enqueue('A Song');
    await worker.tick();
    expect(getJob(db, replacing.id)?.conflict_replaceable).toBe(true);

    fs.rmSync(path.join(dir, 'A Song.opus'));
    await expect(
      worker.resolveConflict(replacing.id, 'replace'),
    ).rejects.toMatchObject({ statusCode: 409 });
    expect(getJob(db, replacing.id)?.status).toBe('conflict');
  });

  it('fails resolution and removes temp when the download is gone', async () => {
    setup(organizingRunner);
    fs.mkdirSync(path.join(env.config.musicDir, 'An Artist', 'An Album'), { recursive: true });
    fs.writeFileSync(path.join(env.config.musicDir, 'An Artist/An Album/A Song.opus'), 'old');
    const job = enqueue('A Song');
    await worker.tick();
    expect(getJob(db, job.id)?.status).toBe('conflict');

    fs.rmSync(path.join(env.config.tempDir, job.id), { recursive: true, force: true });
    await expect(
      worker.resolveConflict(job.id, 'keep-both'),
    ).rejects.toMatchObject({ statusCode: 500 });
    expect(getJob(db, job.id)?.status).toBe('failed');
    expect(fs.existsSync(path.join(env.config.tempDir, job.id))).toBe(false);
  });

  it('survives a restart and cancels cleanly', async () => {
    setup(organizingRunner);
    fs.mkdirSync(path.join(env.config.musicDir, 'An Artist', 'An Album'), { recursive: true });
    fs.writeFileSync(path.join(env.config.musicDir, 'An Artist/An Album/A Song.opus'), 'old');
    const job = enqueue('A Song');
    await worker.tick();

    const restarted = new Worker(db, env.config, organizingRunner, console, async () => {});
    restarted.start();
    restarted.stop();
    expect(getJob(db, job.id)?.status).toBe('conflict');
    expect(fs.existsSync(path.join(env.config.tempDir, job.id, 'audio.opus'))).toBe(true);

    restarted.cancel(job.id);
    expect(getJob(db, job.id)?.status).toBe('cancelled');
    expect(fs.existsSync(path.join(env.config.tempDir, job.id))).toBe(false);
    restarted.stop();
  });
});
