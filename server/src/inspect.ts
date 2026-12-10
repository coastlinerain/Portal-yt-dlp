import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import type { Config } from './config';
import { hostAllowed, type InspectTarget } from './urls';

export class InspectError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InspectError';
  }
}

export interface InspectEntry {
  index: number;
  id: string;
  url: string;
  title: string;
  uploader: string | null;
  duration: number | null;
  cover: string | null;
}

export interface Inspection {
  kind: 'video' | 'playlist';
  url: string;
  title: string;
  uploader: string | null;
  duration: number | null;
  count: number;
  sourceCount: number;
  truncated: boolean;
  focusId: string | null;
  cover: string | null;
  entries: InspectEntry[];
}

export interface NormalizeOptions {
  sourceUrl: string;
  focusId: string | null;
  allowedHosts: string[];
  cap: number;
}

function text(value: unknown): string | null {
  if (typeof value === 'string' && value.trim()) return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return null;
}

function numberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export function coverPath(upstream: string): string {
  return `/api/preview/cover?u=${encodeURIComponent(upstream)}`;
}

function thumbnailUpstream(value: unknown): string | null {
  if (!Array.isArray(value)) return null;

  const thumbs: { url: string; width: number | null }[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    const url = text(record.url);
    if (!url) continue;
    thumbs.push({ url, width: numberOrNull(record.width) });
  }
  if (thumbs.length === 0) return null;

  const small = thumbs.filter((thumb) => thumb.width !== null && thumb.width <= 640);
  const pool = small.length > 0 ? small : thumbs;
  pool.sort((a, b) => (b.width ?? 0) - (a.width ?? 0));
  return pool[0].url;
}

function isAllowedLink(value: string, allowedHosts: string[]): boolean {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password) return false;
    return hostAllowed(url.hostname.toLowerCase(), allowedHosts);
  } catch {
    return false;
  }
}

function isYouTubeSource(sourceUrl: string): boolean {
  try {
    const host = new URL(sourceUrl).hostname;
    return host === 'youtube.com' || host.endsWith('.youtube.com') || host === 'youtu.be';
  } catch {
    return false;
  }
}

function resolveEntryUrl(
  entry: Record<string, unknown>,
  options: NormalizeOptions,
): string | null {
  for (const candidate of [entry.url, entry.webpage_url]) {
    if (typeof candidate === 'string' && isAllowedLink(candidate, options.allowedHosts)) {
      return candidate;
    }
  }

  const id = text(entry.id);
  if (!id || !isYouTubeSource(options.sourceUrl)) return null;

  for (const host of ['www.youtube.com', 'youtube.com']) {
    const candidate = `https://${host}/watch?v=${encodeURIComponent(id)}`;
    if (isAllowedLink(candidate, options.allowedHosts)) return candidate;
  }
  return null;
}

export function normalizeInspection(
  raw: unknown,
  options: NormalizeOptions,
): Inspection {
  const data: Record<string, unknown> =
    raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};

  const kind: Inspection['kind'] = data._type === 'playlist' ? 'playlist' : 'video';
  const rawEntries = kind === 'playlist' ? data.entries : [raw];
  const present = (Array.isArray(rawEntries) ? rawEntries : []).filter(
    (entry): entry is Record<string, unknown> =>
      Boolean(entry) && typeof entry === 'object',
  );
  const capped = present.slice(0, Math.max(0, options.cap));

  const seen = new Set<string>();
  const resolved: { id: string; url: string; raw: Record<string, unknown> }[] = [];
  for (const entry of capped) {
    const url = resolveEntryUrl(entry, options);
    if (!url) continue;
    const id = text(entry.id) ?? '';
    const key = id || url;
    if (seen.has(key)) continue;
    seen.add(key);
    resolved.push({ id, url, raw: entry });
  }

  if (resolved.length === 0) {
    throw new InspectError('This link has no playable entries.');
  }

  const entries: InspectEntry[] = resolved.map((item, index) => {
    const upstream = thumbnailUpstream(item.raw.thumbnails);
    return {
      index: index + 1,
      id: item.id || item.url,
      url: item.url,
      title: text(item.raw.title) ?? text(data.title) ?? 'Untitled',
      uploader: text(item.raw.uploader) ?? text(item.raw.channel) ?? null,
      duration: numberOrNull(item.raw.duration),
      cover: upstream ? coverPath(upstream) : null,
    };
  });

  const reported = numberOrNull(data.playlist_count);
  const sourceCount = reported ?? (kind === 'playlist' ? present.length : entries.length);

  const durations = entries
    .map((entry) => entry.duration)
    .filter((value): value is number => value !== null);
  const summed = durations.length > 0 ? durations.reduce((sum, value) => sum + value, 0) : null;

  const ownCover = thumbnailUpstream(data.thumbnails);

  return {
    kind,
    url: options.sourceUrl,
    title: text(data.title) ?? 'Untitled',
    uploader:
      text(data.uploader) ?? text(data.channel) ?? entries[0]?.uploader ?? null,
    duration: numberOrNull(data.duration) ?? (kind === 'playlist' ? summed : entries[0]?.duration ?? null),
    count: entries.length,
    sourceCount,
    truncated:
      kind === 'playlist' && capped.length >= options.cap && sourceCount > capped.length,
    focusId: options.focusId,
    cover: ownCover ? coverPath(ownCover) : entries[0]?.cover ?? null,
    entries,
  };
}

const STDOUT_CAP_BYTES = 8 * 1024 * 1024;
const STDERR_TAIL_BYTES = 4096;

function scrubPaths(message: string, config: Config): string {
  let scrubbed = message;
  const known = [
    config.tempDir,
    config.musicDir,
    config.uploadsDir,
    config.appData,
    os.homedir(),
  ].filter(Boolean);

  for (const candidate of known) {
    scrubbed = scrubbed.split(candidate).join('[path]');
  }

  return scrubbed.replace(/(?<![\w:.])\/(?:[\w.@+-]+\/)+[\w.@+-]+/g, '[path]');
}

export async function inspectLink(
  target: InspectTarget,
  config: Config,
  signal?: AbortSignal,
): Promise<Inspection> {
  fs.mkdirSync(config.tempDir, { recursive: true });

  const args = [
    '--ignore-config',
    '--no-warnings',
    '--simulate',
    '--dump-single-json',
    '--flat-playlist',
    '--playlist-end',
    String(config.maxPlaylistItems),
    '--socket-timeout',
    '15',
    target.url.toString(),
  ];

  const child = spawn(config.ytdlpBin, args, {
    cwd: config.tempDir,
    detached: true,
    env: { ...process.env, PYTHONUNBUFFERED: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let stdout = '';
  let stderr = '';
  let overflow = false;
  let timedOut = false;

  const kill = (sig: NodeJS.Signals): void => {
    if (!child.pid) return;
    try {
      process.kill(-child.pid, sig);
    } catch {
      try {
        child.kill(sig);
      } catch {
        // already gone
      }
    }
  };

  child.stdout?.setEncoding('utf8');
  child.stdout?.on('data', (chunk: string) => {
    if (overflow) return;
    stdout += chunk;
    if (stdout.length > STDOUT_CAP_BYTES) {
      overflow = true;
      kill('SIGTERM');
    }
  });

  child.stderr?.setEncoding('utf8');
  child.stderr?.on('data', (chunk: string) => {
    stderr = (stderr + chunk).slice(-STDERR_TAIL_BYTES);
  });

  const timer = setTimeout(() => {
    timedOut = true;
    kill('SIGTERM');
    setTimeout(() => kill('SIGKILL'), 5000).unref();
  }, config.inspectTimeoutSeconds * 1000);

  const onAbort = (): void => kill('SIGTERM');
  signal?.addEventListener('abort', onAbort, { once: true });

  let exitCode: number;
  try {
    exitCode = await new Promise<number>((resolve, reject) => {
      child.once('error', (error) => {
        reject(
          new InspectError(
            `Could not start yt-dlp: ${scrubPaths(error.message, config)}`,
          ),
        );
      });
      child.once('close', (code) => resolve(code ?? 1));
    });
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }

  if (signal?.aborted) throw new InspectError('Cancelled');
  if (timedOut) throw new InspectError('This link took too long to read.');
  if (overflow) throw new InspectError('The link returned too much metadata.');
  if (exitCode !== 0) {
    const detail = stderr.trim();
    throw new InspectError(
      detail ? scrubPaths(detail, config) : `yt-dlp exited with code ${exitCode}.`,
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    throw new InspectError('Could not read the link metadata.');
  }

  return normalizeInspection(parsed, {
    sourceUrl: target.url.toString(),
    focusId: target.focusId,
    allowedHosts: config.allowedHosts,
    cap: config.maxPlaylistItems,
  });
}
