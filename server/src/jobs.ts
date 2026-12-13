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

const batchSchema = z.object({
  entries: z
    .array(
      z.object({
        url: z.string(),
        title: z.string().max(300).optional(),
        uploader: z.string().max(200).optional(),
      }),
    )
    .min(1),
  collection: z.object({ title: z.string().max(200).optional() }).optional(),
  artist: z.string().max(200).optional(),
  album: z.string().max(200).optional(),
  format: z.enum(['opus', 'mp3']).optional(),
});

export interface CreatedBatch {
  jobs: Job[];
  collectionId: string;
}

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
      album_artist: null,
      conflict_path: null,
      conflict_replaceable: false,
      note: null,
    };

    createJobRecord(this.db, job);
    emitJob(job);
    return job;
  }

  createBatch(input: unknown): CreatedBatch {
    const parsed = batchSchema.safeParse(input);
    if (!parsed.success) {
      throw new HttpError(400, parsed.error.issues[0]?.message ?? 'Invalid request.');
    }

    const data = parsed.data;
    const cap = this.config.maxPlaylistItems;
    if (data.entries.length > cap) {
      throw new HttpError(400, `A drop holds at most ${cap} tracks.`);
    }

    const validated = data.entries.map((entry) => {
      const target = validateUrl(entry.url, this.config.allowedHosts);
      if (!target.ok) throw new HttpError(400, target.error);
      return target.value;
    });

    const format: AudioFormat = data.format === 'mp3' ? 'mp3' : 'opus';
    const collectionId = randomUUID();
    const collectionTitle =
      clean(data.collection?.title) ?? clean(data.album) ?? 'Crate Drop';
    const uploaders = data.entries.map((entry) => clean(entry.uploader));
    const commonUploader = uploaders.every(
      (uploader) => uploader !== null && uploader === uploaders[0],
    )
      ? uploaders[0]
      : null;
    const albumArtist =
      clean(data.artist) ?? commonUploader ?? 'Various Artists';
    const base = Date.now();

    const rows: Job[] = validated.map((target, index) => ({
      id: randomUUID(),
      url: target.url.toString(),
      host: target.host,
      artist: clean(data.artist),
      album: clean(data.album),
      title: clean(data.entries[index].title),
      format,
      status: 'queued',
      progress: 0,
      speed: null,
      eta: null,
      file_path: null,
      error: null,
      attempts: 0,
      created_at: base + index,
      started_at: null,
      finished_at: null,
      collection_id: collectionId,
      collection_title: collectionTitle,
      collection_index: index + 1,
      collection_size: data.entries.length,
      track_no: index + 1,
      album_artist: albumArtist,
      conflict_path: null,
      conflict_replaceable: false,
      note: null,
    }));

    this.db.transaction(() => {
      for (const job of rows) createJobRecord(this.db, job);
    })();

    for (const job of rows) emitJob(job);
    return { jobs: rows, collectionId };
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
