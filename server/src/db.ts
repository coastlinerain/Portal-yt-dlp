import fs from 'node:fs';
import path from 'node:path';
import { Database } from 'bun:sqlite';
import type { Config } from './config';

export type JobStatus =
  | 'queued'
  | 'running'
  | 'cancelling'
  | 'done'
  | 'failed'
  | 'cancelled'
  | 'conflict';

export type AudioFormat = 'opus' | 'mp3';

export interface Job {
  id: string;
  url: string;
  host: string;
  artist: string | null;
  album: string | null;
  title: string | null;
  format: AudioFormat;
  status: JobStatus;
  progress: number;
  speed: string | null;
  eta: string | null;
  file_path: string | null;
  error: string | null;
  attempts: number;
  created_at: number;
  started_at: number | null;
  finished_at: number | null;
  collection_id: string | null;
  collection_title: string | null;
  collection_index: number | null;
  collection_size: number | null;
  track_no: number | null;
  album_artist: string | null;
  conflict_path: string | null;
  conflict_replaceable: boolean;
  note: string | null;
}

export type Db = Database;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY,
  url TEXT NOT NULL,
  host TEXT NOT NULL,
  artist TEXT,
  album TEXT,
  title TEXT,
  format TEXT NOT NULL DEFAULT 'opus',
  status TEXT NOT NULL DEFAULT 'queued',
  progress REAL NOT NULL DEFAULT 0,
  speed TEXT,
  eta TEXT,
  file_path TEXT,
  error TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  started_at INTEGER,
  finished_at INTEGER,
  collection_id TEXT,
  collection_title TEXT,
  collection_index INTEGER,
  collection_size INTEGER,
  track_no INTEGER,
  album_artist TEXT,
  conflict_path TEXT,
  conflict_replaceable INTEGER,
  note TEXT
);
CREATE INDEX IF NOT EXISTS jobs_status_created ON jobs(status, created_at);
`;

const BATCH_COLUMNS: [string, string][] = [
  ['collection_id', 'TEXT'],
  ['collection_title', 'TEXT'],
  ['collection_index', 'INTEGER'],
  ['collection_size', 'INTEGER'],
  ['track_no', 'INTEGER'],
  ['album_artist', 'TEXT'],
  ['conflict_path', 'TEXT'],
  ['conflict_replaceable', 'INTEGER'],
  ['note', 'TEXT'],
];

function migrate(db: Db): void {
  const existing = new Set(
    (db.query("PRAGMA table_info('jobs')").all() as { name: string }[]).map(
      (row) => row.name,
    ),
  );
  for (const [name, type] of BATCH_COLUMNS) {
    if (!existing.has(name)) {
      db.exec(`ALTER TABLE jobs ADD COLUMN ${name} ${type}`);
    }
  }
  db.exec('CREATE INDEX IF NOT EXISTS jobs_collection ON jobs(collection_id)');
}

function rowToJob(row: Record<string, unknown>): Job {
  return {
    id: String(row.id),
    url: String(row.url),
    host: String(row.host),
    artist: row.artist === null ? null : String(row.artist),
    album: row.album === null ? null : String(row.album),
    title: row.title === null ? null : String(row.title),
    format: row.format === 'mp3' ? 'mp3' : 'opus',
    status: String(row.status) as JobStatus,
    progress: Number(row.progress ?? 0),
    speed: row.speed === null ? null : String(row.speed),
    eta: row.eta === null ? null : String(row.eta),
    file_path: row.file_path === null ? null : String(row.file_path),
    error: row.error === null ? null : String(row.error),
    attempts: Number(row.attempts ?? 0),
    created_at: Number(row.created_at),
    started_at: row.started_at === null ? null : Number(row.started_at),
    finished_at: row.finished_at === null ? null : Number(row.finished_at),
    collection_id: row.collection_id === null ? null : String(row.collection_id),
    collection_title:
      row.collection_title === null ? null : String(row.collection_title),
    collection_index:
      row.collection_index === null ? null : Number(row.collection_index),
    collection_size:
      row.collection_size === null ? null : Number(row.collection_size),
    track_no: row.track_no === null ? null : Number(row.track_no),
    album_artist: row.album_artist === null ? null : String(row.album_artist),
    conflict_path: row.conflict_path === null ? null : String(row.conflict_path),
    conflict_replaceable: Number(row.conflict_replaceable ?? 0) === 1,
    note: row.note === null ? null : String(row.note),
  };
}

export function openDb(config: Config): Db {
  fs.mkdirSync(config.appData, { recursive: true });
  const db = new Database(path.join(config.appData, 'crate.db'));
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA busy_timeout = 5000');
  db.exec(SCHEMA);
  migrate(db);
  return db;
}

export function markInterrupted(db: Db): void {
  db.query(
    "UPDATE jobs SET status = 'failed', error = 'Interrupted by restart', finished_at = ? WHERE status IN ('running', 'cancelling')",
  ).run(Date.now());
}

export function createJobRecord(db: Db, job: Job): Job {
  db.query(
    `INSERT INTO jobs (
      id, url, host, artist, album, title, format, status, progress, speed, eta,
      file_path, error, attempts, created_at, started_at, finished_at,
      collection_id, collection_title, collection_index, collection_size, track_no,
      album_artist, conflict_path, conflict_replaceable, note
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    job.id,
    job.url,
    job.host,
    job.artist,
    job.album,
    job.title,
    job.format,
    job.status,
    job.progress,
    job.speed,
    job.eta,
    job.file_path,
    job.error,
    job.attempts,
    job.created_at,
    job.started_at,
    job.finished_at,
    job.collection_id,
    job.collection_title,
    job.collection_index,
    job.collection_size,
    job.track_no,
    job.album_artist,
    job.conflict_path,
    job.conflict_replaceable ? 1 : 0,
    job.note,
  );
  return job;
}

export function getJob(db: Db, id: string): Job | undefined {
  const row = db.query('SELECT * FROM jobs WHERE id = ?').get(id) as
    | Record<string, unknown>
    | null;
  return row ? rowToJob(row) : undefined;
}

export function listJobs(db: Db, limit = 500): Job[] {
  const rows = db
    .query('SELECT * FROM jobs ORDER BY created_at DESC LIMIT ?')
    .all(limit) as Record<string, unknown>[];
  return rows.map(rowToJob);
}

export function listJobsByCollection(db: Db, collectionId: string): Job[] {
  const rows = db
    .query(
      'SELECT * FROM jobs WHERE collection_id = ? ORDER BY collection_index ASC',
    )
    .all(collectionId) as Record<string, unknown>[];
  return rows.map(rowToJob);
}

export function nextQueued(db: Db): Job | undefined {
  const row = db
    .query(
      "SELECT * FROM jobs WHERE status = 'queued' ORDER BY created_at ASC LIMIT 1",
    )
    .get() as Record<string, unknown> | null;
  return row ? rowToJob(row) : undefined;
}

type JobPatch = Partial<
  Pick<
    Job,
    | 'status'
    | 'progress'
    | 'speed'
    | 'eta'
    | 'file_path'
    | 'error'
    | 'attempts'
    | 'started_at'
    | 'finished_at'
    | 'note'
    | 'conflict_path'
    | 'conflict_replaceable'
  >
>;

export function updateJob(db: Db, id: string, patch: JobPatch): Job | undefined {
  const entries = Object.entries(patch).filter(([, value]) => value !== undefined);
  if (entries.length === 0) return getJob(db, id);

  const assignments = entries.map(([key]) => `${key} = ?`).join(', ');
  const values = entries.map(([, value]) =>
    typeof value === 'boolean' ? (value ? 1 : 0) : value,
  );
  db.query(`UPDATE jobs SET ${assignments} WHERE id = ?`).run(...values, id);
  return getJob(db, id);
}

export function hasFiledPath(db: Db, relativePath: string): boolean {
  return Boolean(
    db
      .query("SELECT 1 FROM jobs WHERE status = 'done' AND file_path = ? LIMIT 1")
      .get(relativePath),
  );
}
