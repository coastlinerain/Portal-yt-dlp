import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'bun:test';
import { getJob, openDb, type Db } from '../src/db';
import { JobService } from '../src/jobs';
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

function setup(runner: Runner): void {
  env = makeTestConfig();
  db = openDb(env.config);
  jobs = new JobService(db, env.config);
  worker = new Worker(db, env.config, runner);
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

describe('worker', () => {
  it('moves a successful download into Uploads', async () => {
    setup(successfulRunner);
    const job = jobs.create({
      url: 'https://www.youtube.com/watch?v=abc123',
    });

    await worker.tick();

    const done = getJob(db, job.id);
    expect(done?.status).toBe('done');
    expect(done?.progress).toBe(100);
    expect(done?.file_path).toBe('Uploads/An Artist - A Song.opus');

    const file = path.join(env.config.uploadsDir, 'An Artist - A Song.opus');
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
});
