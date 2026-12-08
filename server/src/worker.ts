import fs from 'node:fs';
import path from 'node:path';
import type { Config } from './config';
import {
  getJob,
  markInterrupted,
  nextQueued,
  updateJob,
  type Db,
  type Job,
} from './db';
import { runYtDlp, type DownloadResult, type ProgressUpdate } from './downloader';
import { emitJob } from './events';
import { finalizeJob } from './library';
import { startScan } from './navidrome';

export type Runner = (
  job: Job,
  onProgress: (progress: ProgressUpdate) => void,
  signal: AbortSignal,
) => Promise<DownloadResult>;

type Logger = Pick<Console, 'warn' | 'error'>;

export class Worker {
  private timer: NodeJS.Timeout | null = null;
  private current: { job: Job; controller: AbortController } | null = null;
  private busy = false;
  private readonly runner: Runner;

  constructor(
    private readonly db: Db,
    private readonly config: Config,
    runner?: Runner,
    private readonly log: Logger = console,
  ) {
    this.runner =
      runner ??
      ((job, onProgress, signal) =>
        runYtDlp(job, this.config, onProgress, signal));
  }

  start(): void {
    markInterrupted(this.db);
    this.timer = setInterval(() => {
      void this.tick();
    }, this.config.workerTickMs);
    void this.tick();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.current?.controller.abort();
  }

  async tick(): Promise<void> {
    if (this.busy || this.current) return;

    const job = nextQueued(this.db);
    if (!job) return;

    this.busy = true;
    try {
      await this.run(job);
    } finally {
      this.busy = false;
    }
  }

  private async run(job: Job): Promise<void> {
    const running =
      updateJob(this.db, job.id, {
        status: 'running',
        progress: 0,
        speed: null,
        eta: null,
        error: null,
        started_at: Date.now(),
        finished_at: null,
      }) ?? job;
    emitJob(running);

    const controller = new AbortController();
    this.current = { job: running, controller };
    let lastEmit = 0;

    const onProgress = (progress: ProgressUpdate): void => {
      const updated = updateJob(this.db, job.id, {
        progress: progress.percent,
        speed: progress.speed || null,
        eta: progress.eta || null,
      });
      const now = Date.now();
      if (updated && now - lastEmit > 250) {
        lastEmit = now;
        emitJob(updated);
      }
    };

    try {
      const result = await this.runner(running, onProgress, controller.signal);
      const relativePath = await finalizeJob(running, result, this.config);
      const done = updateJob(this.db, job.id, {
        status: 'done',
        progress: 100,
        speed: null,
        eta: null,
        file_path: relativePath,
        error: null,
        finished_at: Date.now(),
      });
      if (done) emitJob(done);

      try {
        await startScan(this.config, this.log);
      } catch (error) {
        this.log.warn(
          `[crate-drop] Navidrome scan failed: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    } catch (error) {
      const latest = getJob(this.db, job.id);
      const cancelled =
        controller.signal.aborted || latest?.status === 'cancelling';
      const message = cancelled
        ? 'Cancelled'
        : error instanceof Error
          ? error.message
          : String(error);
      const failed = updateJob(this.db, job.id, {
        status: cancelled ? 'cancelled' : 'failed',
        error: message,
        speed: null,
        eta: null,
        finished_at: Date.now(),
      });
      if (failed) emitJob(failed);
    } finally {
      this.current = null;
      try {
        fs.rmSync(path.join(this.config.tempDir, job.id), {
          recursive: true,
          force: true,
        });
      } catch {
        // best effort cleanup
      }
    }
  }

  cancel(id: string): Job | undefined {
    const job = getJob(this.db, id);
    if (!job) return undefined;

    if (this.current?.job.id === id) {
      const cancelling = updateJob(this.db, id, { status: 'cancelling' });
      if (cancelling) emitJob(cancelling);
      this.current.controller.abort();
      return getJob(this.db, id);
    }

    if (job.status === 'queued') {
      const cancelled = updateJob(this.db, id, {
        status: 'cancelled',
        error: 'Cancelled',
        finished_at: Date.now(),
      });
      if (cancelled) emitJob(cancelled);
      return cancelled;
    }

    return job;
  }
}
