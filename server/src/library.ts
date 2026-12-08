import fs from 'node:fs';
import path from 'node:path';
import type { Config } from './config';
import type { Job } from './db';
import type { DownloadResult, YtInfo } from './downloader';
import { tagFile } from './tagger';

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

export function sanitizeName(input: string): string {
  return input
    .replace(/[/\\:*?"<>|\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .slice(0, 140)
    .trim();
}

function uniquePath(directory: string, base: string, extension: string): string {
  let candidate = path.join(directory, `${base}${extension}`);
  let index = 2;
  while (fs.existsSync(candidate)) {
    candidate = path.join(directory, `${base} (${index})${extension}`);
    index += 1;
    if (index > 1000) break;
  }
  return candidate;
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

  const destination = uniquePath(config.uploadsDir, base, extension);
  moveFile(result.filePath, destination);
  try {
    fs.chmodSync(destination, 0o660);
  } catch {
    // A shared volume may not allow chmod; the group still owns the file.
  }

  return path.relative(config.musicDir, destination).split(path.sep).join('/');
}
