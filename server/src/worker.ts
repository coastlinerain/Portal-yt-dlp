import fs from 'node:fs';
import path from 'node:path';
import type { Config } from './config';
import {
  getJob,
  hasFiledPath,
  markInterrupted,
  nextQueued,
  updateJob,
  type Db,
  type Job,
} from './db';
import { runYtDlp, type DownloadResult, type ProgressUpdate } from './downloader';
import { emitJob } from './events';
import { HttpError } from './jobs';
import {
  finalizeJob,
  resolveConflictFile,
  type ConflictChoice,
} from './library';
import { startScan } from './navidrome';
import { tagFile, type Tagger } from './tagger';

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
    private readonly tag: Tagger = tagFile,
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
    let keepTemp = false;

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
      const outcome = await finalizeJob(running, result, this.config, this.tag);

      if (outcome.kind === 'conflict') {
        keepTemp = true;
        const conflict = updateJob(this.db, job.id, {
          status: 'conflict',
          progress: 100,
          speed: null,
          eta: null,
          error: null,
          conflict_path: outcome.relativePath,
          conflict_replaceable: this.ownsPath(outcome.relativePath),
        });
        if (conflict) emitJob(conflict);
        return;
      }

      const done = updateJob(this.db, job.id, {
        status: 'done',
        progress: 100,
        speed: null,
        eta: null,
        file_path: outcome.relativePath,
        error: null,
        finished_at: Date.now(),
      });
      if (done) emitJob(done);

      await this.scan();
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
      if (!keepTemp) {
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
  }

  private ownsPath(relativePath: string): boolean {
    if (!hasFiledPath(this.db, relativePath)) return false;
    try {
      return fs.statSync(path.join(this.config.musicDir, relativePath)).isFile();
    } catch {
      return false;
    }
  }

  async resolveConflict(id: string, choice: ConflictChoice): Promise<Job> {
    const job = getJob(this.db, id);
    if (!job) throw new HttpError(404, 'That job does not exist.');
    if (job.status !== 'conflict') {
      throw new HttpError(400, 'That job is not waiting on a conflict.');
    }
    if (choice === 'replace') {
      if (
        !job.conflict_replaceable ||
        !job.conflict_path ||
        !this.ownsPath(job.conflict_path)
      ) {
        throw new HttpError(409, 'That file was not filed by Crate Drop.');
      }
    }

    try {
      const relativePath = await resolveConflictFile(
        job,
        choice,
        this.config,
        this.tag,
      );
      const done = updateJob(this.db, id, {
        status: 'done',
        progress: 100,
        speed: null,
        eta: null,
        file_path: relativePath,
        conflict_path: null,
        conflict_replaceable: false,
        note: choice === 'skip' ? 'Skipped: already filed' : null,
        error: null,
        finished_at: Date.now(),
      });
      if (done) emitJob(done);
      if (relativePath) await this.scan();
      return done ?? job;
    } catch (error) {
      const failed = updateJob(this.db, id, {
        status: 'failed',
        error: error instanceof Error ? error.message : String(error),
        speed: null,
        eta: null,
        finished_at: Date.now(),
      });
      if (failed) emitJob(failed);
      try {
        fs.rmSync(path.join(this.config.tempDir, id), {
          recursive: true,
          force: true,
        });
      } catch {
        // best effort cleanup
      }
      throw new HttpError(500, 'Could not settle the conflict.');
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

    if (job.status === 'conflict') {
      try {
        fs.rmSync(path.join(this.config.tempDir, id), {
          recursive: true,
          force: true,
        });
      } catch {
        // best effort cleanup
      }
      const cancelled = updateJob(this.db, id, {
        status: 'cancelled',
        error: 'Cancelled',
        speed: null,
        eta: null,
        conflict_path: null,
        conflict_replaceable: false,
        finished_at: Date.now(),
      });
      if (cancelled) emitJob(cancelled);
      return cancelled;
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

  private async scan(): Promise<void> {
    try {
      await startScan(this.config, this.log);
    } catch (error) {
      this.log.warn(
        `[crate-drop] Navidrome scan failed: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }
}
