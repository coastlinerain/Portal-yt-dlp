import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Config } from './config';
import type { Job } from './db';
import {
  findDownloadedFile,
  readDownloadInfo,
  type DownloadResult,
} from './downloader';
import { layoutSegments, resolveMeta, type ResolvedMeta } from './layout';
import { tagFile, type Tagger, type TagValues } from './tagger';

export { sanitizeName } from './layout';

export interface Destination {
  absolute: string;
  relative: string;
  exists: boolean;
}

export function resolveExistingDir(parent: string, name: string): string | null {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(parent, { withFileTypes: true });
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return null;
    throw error;
  }

  const directories = entries.filter((entry) => entry.isDirectory());
  const exact = directories.find((entry) => entry.name === name);
  if (exact) return exact.name;

  const matches = directories
    .filter((entry) => entry.name.toLowerCase() === name.toLowerCase())
    .sort((a, b) => a.name.localeCompare(b.name));
  return matches[0]?.name ?? null;
}

export function uniquePath(directory: string, filename: string): string {
  const extension = path.extname(filename);
  const base = filename.slice(0, filename.length - extension.length);
  const taken = new Set<string>();
  try {
    for (const entry of fs.readdirSync(directory)) {
      taken.add(entry.toLowerCase());
    }
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== 'ENOENT' && code !== 'ENOTDIR') throw error;
    // A missing directory has no collisions to avoid.
  }

  let candidate = `${base}${extension}`;
  let index = 2;
  while (taken.has(candidate.toLowerCase()) && index <= 1000) {
    candidate = `${base} (${index})${extension}`;
    index += 1;
  }
  if (taken.has(candidate.toLowerCase())) {
    do {
      candidate = `${base} (${randomUUID()})${extension}`;
    } while (taken.has(candidate.toLowerCase()));
  }
  return path.join(directory, candidate);
}

export function resolveDestination(
  config: Config,
  segments: string[],
): Destination {
  const parts = segments.slice();
  const resolved: string[] = [];
  let parent = config.musicDir;

  for (let index = 0; index < parts.length - 1; index += 1) {
    const onDisk = resolveExistingDir(parent, parts[index]) ?? parts[index];
    resolved.push(onDisk);
    parent = path.join(parent, onDisk);
  }
  if (parts.length > 0) resolved.push(parts[parts.length - 1]);

  const absolute = path.join(config.musicDir, ...resolved);
  return {
    absolute,
    relative: resolved.join('/'),
    exists: fs.existsSync(absolute),
  };
}

function chmodQuietly(target: string): void {
  try {
    fs.chmodSync(target, 0o2770);
  } catch {
    // A shared volume may not allow chmod; setup-nas.sh establishes the mode.
  }
}

export function ensureDir(config: Config, dir: string): void {
  fs.mkdirSync(dir, { recursive: true });

  const relative = path.relative(config.musicDir, dir);
  const outside =
    relative === '..' || relative.startsWith(`..${path.sep}`);
  if (!relative || outside || path.isAbsolute(relative)) {
    chmodQuietly(dir);
    return;
  }

  let current = config.musicDir;
  chmodQuietly(current);
  for (const part of relative.split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    chmodQuietly(current);
  }
}

function moveFile(from: string, to: string): void {
  try {
    fs.renameSync(from, to);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== 'EXDEV') throw error;
    fs.copyFileSync(from, to);
    fs.unlinkSync(from);
  }
}

export function backupFile(
  config: Config,
  relativePath: string,
  stamp: string,
): string {
  const source = path.join(config.musicDir, relativePath);
  const destination = path.join(
    config.tempDir,
    'conflicts',
    stamp,
    relativePath,
  );
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  moveFile(source, destination);
  return destination;
}

function titleFallback(filePath: string): string {
  const extension = path.extname(filePath);
  return path.basename(filePath, extension) || 'Untitled';
}

function chmodFileQuietly(target: string): void {
  try {
    fs.chmodSync(target, 0o660);
  } catch {
    // A shared volume may not allow chmod; the group still owns the file.
  }
}

function toTagValues(meta: ResolvedMeta): TagValues {
  return {
    artist: meta.artist,
    album: meta.album,
    albumArtist: meta.albumArtist,
    title: meta.title,
    track: meta.track,
    trackTotal: meta.trackTotal,
    year: meta.year,
  };
}

async function tagBestEffort(
  tag: Tagger,
  file: string,
  meta: ResolvedMeta,
  config: Config,
  id: string,
): Promise<void> {
  try {
    await tag(file, toTagValues(meta), config);
  } catch (error) {
    // The audio is still valid; a failed tag write must not lose the download.
    console.warn(
      `[crate-drop] tagging failed for ${id}:`,
      error instanceof Error ? error.message : error,
    );
  }
}

export type FinalizeOutcome =
  | { kind: 'filed'; relativePath: string }
  | { kind: 'conflict'; relativePath: string };

export type ConflictChoice = 'skip' | 'replace' | 'keep-both';

export async function finalizeJob(
  job: Job,
  result: DownloadResult,
  config: Config,
  tag: Tagger = tagFile,
): Promise<FinalizeOutcome> {
  const extension = path.extname(result.filePath) || '.opus';
  const meta = resolveMeta(job, result.info, titleFallback(result.filePath));
  const destination = resolveDestination(config, layoutSegments(meta, extension));

  if (destination.exists) {
    return { kind: 'conflict', relativePath: destination.relative };
  }

  await tagBestEffort(tag, result.filePath, meta, config, job.id);
  ensureDir(config, path.dirname(destination.absolute));
  moveFile(result.filePath, destination.absolute);
  chmodFileQuietly(destination.absolute);
  return { kind: 'filed', relativePath: destination.relative };
}

function conflictStamp(): string {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  return `${stamp}-${randomUUID()}`;
}

export async function resolveConflictFile(
  job: Job,
  choice: ConflictChoice,
  config: Config,
  tag: Tagger = tagFile,
): Promise<string | null> {
  const tempDir = path.join(config.tempDir, job.id);

  if (choice === 'skip') {
    fs.rmSync(tempDir, { recursive: true, force: true });
    return null;
  }

  const conflictPath = job.conflict_path;
  if (!conflictPath) {
    throw new Error('This job has no library conflict to resolve.');
  }

  const current = path.join(config.musicDir, conflictPath);
  const destination =
    choice === 'keep-both'
      ? uniquePath(path.dirname(current), path.basename(current))
      : current;

  const file = findDownloadedFile(tempDir);
  if (!file) {
    throw new Error('The downloaded file is no longer in the temporary folder.');
  }
  const meta = resolveMeta(job, readDownloadInfo(tempDir), titleFallback(file));

  const backup =
    choice === 'replace'
      ? backupFile(config, conflictPath, conflictStamp())
      : null;

  await tagBestEffort(tag, file, meta, config, job.id);
  try {
    ensureDir(config, path.dirname(destination));
    moveFile(file, destination);
  } catch (error) {
    if (backup) {
      try {
        moveFile(backup, current);
      } catch (restoreError) {
        console.warn(
          `[crate-drop] could not restore ${current}:`,
          restoreError instanceof Error ? restoreError.message : restoreError,
        );
      }
    }
    throw error;
  }
  chmodFileQuietly(destination);
  fs.rmSync(tempDir, { recursive: true, force: true });

  return path.relative(config.musicDir, destination).split(path.sep).join('/');
}
