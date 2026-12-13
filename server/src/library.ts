import fs from 'node:fs';
import path from 'node:path';
import type { Config } from './config';
import type { Job } from './db';
import type { DownloadResult, YtInfo } from './downloader';
import { sanitizeName } from './layout';
import { tagFile } from './tagger';

export { sanitizeName } from './layout';

function text(value: unknown): string | null {
  if (typeof value === 'string' && value.trim()) return value.trim();
  if (Array.isArray(value)) {
    const joined = value
      .map((item) => String(item).trim())
      .filter(Boolean)
      .join(', ');
    return joined || null;
  }
  return null;
}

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
  } catch {
    // A missing directory has no collisions to avoid.
  }

  let candidate = `${base}${extension}`;
  let index = 2;
  while (taken.has(candidate.toLowerCase()) && index <= 1000) {
    candidate = `${base} (${index})${extension}`;
    index += 1;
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

function metadataFor(job: Job, info: YtInfo, filePath: string): {
  artist: string;
  album: string;
  title: string;
} {
  const extension = path.extname(filePath);
  const fallbackTitle = path.basename(filePath, extension) || 'Untitled';
  return {
    artist:
      job.artist ||
      text(info.artist) ||
      text(info.uploader) ||
      text(info.channel) ||
      'Unknown',
    album: job.album || text(info.album) || 'Crate Drop',
    title: job.title || text(info.title) || fallbackTitle,
  };
}

export async function finalizeJob(
  job: Job,
  result: DownloadResult,
  config: Config,
): Promise<string> {
  try {
    await tagFile(result.filePath, job, config);
  } catch (error) {
    // The audio is still valid; a failed override should not lose the download.
    console.warn(
      `[crate-drop] tag override failed for ${job.id}:`,
      error instanceof Error ? error.message : error,
    );
  }

  const metadata = metadataFor(job, result.info, result.filePath);
  const extension = path.extname(result.filePath) || '.opus';
  const base =
    sanitizeName(`${metadata.artist} - ${metadata.title}`) || `crate-drop-${job.id}`;

  fs.mkdirSync(config.uploadsDir, { recursive: true });
  try {
    fs.chmodSync(config.uploadsDir, 0o2770);
  } catch {
    // The directory may already exist with the right group; setup handles it.
  }

  const destination = uniquePath(config.uploadsDir, `${base}${extension}`);
  moveFile(result.filePath, destination);
  try {
    fs.chmodSync(destination, 0o660);
  } catch {
    // A shared volume may not allow chmod; the group still owns the file.
  }

  return path.relative(config.musicDir, destination).split(path.sep).join('/');
}
