import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Config } from './config';
import {
  createJobRecord,
  getJob,
  listJobs,
  updateJob,
  type AudioFormat,
  type Db,
  type Job,
} from './db';
import { emitJob } from './events';
import { validateUrl } from './urls';

export class HttpError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

const createSchema = z.object({
  url: z.string(),
  artist: z.string().max(200).optional(),
  album: z.string().max(200).optional(),
  title: z.string().max(200).optional(),
  format: z.enum(['opus', 'mp3']).optional(),
});

function clean(value: string | undefined): string | null {
  const trimmed = value?.trim() ?? '';
  return trimmed ? trimmed : null;
}

export class JobService {
  constructor(
    private readonly db: Db,
    private readonly config: Config,
  ) {}

  create(input: unknown): Job {
    const parsed = createSchema.safeParse(input);
    if (!parsed.success) {
      throw new HttpError(400, parsed.error.issues[0]?.message ?? 'Invalid request.');
    }

    const validated = validateUrl(parsed.data.url, this.config.allowedHosts);
    if (!validated.ok) throw new HttpError(400, validated.error);

    const format: AudioFormat = parsed.data.format === 'mp3' ? 'mp3' : 'opus';
    const job: Job = {
      id: randomUUID(),
      url: validated.value.url.toString(),
      host: validated.value.host,
      artist: clean(parsed.data.artist),
      album: clean(parsed.data.album),
      title: clean(parsed.data.title),
      format,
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
    };

    createJobRecord(this.db, job);
    emitJob(job);
    return job;
  }

  list(): Job[] {
    return listJobs(this.db);
  }

  get(id: string): Job {
    const job = getJob(this.db, id);
    if (!job) throw new HttpError(404, 'That job does not exist.');
    return job;
  }

  retry(id: string): Job {
    const job = this.get(id);
    if (job.status !== 'failed' && job.status !== 'cancelled') {
      throw new HttpError(400, 'Only failed or cancelled jobs can be retried.');
    }

    const updated = updateJob(this.db, id, {
      status: 'queued',
      progress: 0,
      speed: null,
      eta: null,
      error: null,
      started_at: null,
      finished_at: null,
      attempts: job.attempts + 1,
    });
    if (!updated) throw new HttpError(404, 'That job does not exist.');
    emitJob(updated);
    return updated;
  }
}
