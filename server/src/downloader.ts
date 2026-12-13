import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { Config } from './config';
import type { Job } from './db';

export interface YtInfo {
  title?: string;
  artist?: string;
  album?: string;
  uploader?: string;
  channel?: string;
  id?: string;
  [key: string]: unknown;
}

export interface DownloadResult {
  filePath: string;
  info: YtInfo;
}

export interface ProgressUpdate {
  percent: number;
  speed: string;
  eta: string;
}

export class DownloadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DownloadError';
  }
}

export class CancelledError extends Error {
  constructor() {
    super('Cancelled');
    this.name = 'CancelledError';
  }
}

export function formatSpeed(bytesPerSecond?: number): string {
  if (!Number.isFinite(bytesPerSecond) || !bytesPerSecond || bytesPerSecond <= 0) {
    return '';
  }
  const units = ['B/s', 'KiB/s', 'MiB/s', 'GiB/s'];
  let value = bytesPerSecond;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(value >= 10 || unit === 0 ? 0 : 1)} ${units[unit]}`;
}

export function formatEta(seconds?: number): string {
  if (!Number.isFinite(seconds) || !seconds || seconds <= 0) return '';
  const total = Math.round(seconds);
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  if (minutes > 0) return `${minutes}m ${rest.toString().padStart(2, '0')}s`;
  return `${rest}s`;
}

export function buildArgs(
  job: Job,
  config: Config,
  tempDir: string,
  resultFile: string,
): string[] {
  return [
    '--ignore-config',
    '--no-playlist',
    '--newline',
    '--progress-template',
    'download:%(progress)j',
    '--print-to-file',
    'after_move:filepath',
    resultFile,
    '--write-info-json',
    '--extract-audio',
    '--audio-format',
    job.format,
    '--audio-quality',
    '0',
    '--embed-metadata',
    '--embed-thumbnail',
    '--paths',
    tempDir,
    '--output',
    '%(id)s.%(ext)s',
    '--no-overwrites',
    '--retries',
    '3',
    '--fragment-retries',
    '3',
    '--socket-timeout',
    '30',
    '--max-filesize',
    config.maxFilesize,
    job.url,
  ];
}

export function readDownloadInfo(tempDir: string): YtInfo {
  const name = fs
    .readdirSync(tempDir)
    .find((file) => file.endsWith('.info.json'));
  if (!name) return {};
  try {
    return JSON.parse(fs.readFileSync(path.join(tempDir, name), 'utf8')) as YtInfo;
  } catch {
    return {};
  }
}

export function findDownloadedFile(tempDir: string): string {
  const media = fs
    .readdirSync(tempDir)
    .filter((file) => /\.(opus|mp3|m4a|ogg|flac|webm)$/i.test(file))
    .sort();
  return media.length > 0 ? path.join(tempDir, media[0]) : '';
}

export async function runYtDlp(
  job: Job,
  config: Config,
  onProgress: (progress: ProgressUpdate) => void,
  signal: AbortSignal,
): Promise<DownloadResult> {
  const tempDir = path.join(config.tempDir, job.id);
  fs.mkdirSync(tempDir, { recursive: true });
  const resultFile = path.join(tempDir, 'result.txt');
  const args = buildArgs(job, config, tempDir, resultFile);

  const child = spawn(config.ytdlpBin, args, {
    cwd: tempDir,
    detached: true,
    env: { ...process.env, PYTHONUNBUFFERED: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let stderr = '';
  let stdoutBuffer = '';
  let timedOut = false;
  let settled = false;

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

  const handleLine = (line: string): void => {
    if (!line.startsWith('download:')) return;
    try {
      const raw = JSON.parse(line.slice('download:'.length)) as {
        downloaded_bytes?: number;
        total_bytes?: number;
        total_bytes_estimate?: number;
        percent?: number;
        speed?: number;
        eta?: number;
      };
      const total = raw.total_bytes ?? raw.total_bytes_estimate;
      const computed =
        typeof raw.percent === 'number'
          ? raw.percent
          : total && raw.downloaded_bytes
            ? (raw.downloaded_bytes / total) * 100
            : 0;
      onProgress({
        percent: Math.min(100, Math.max(0, computed)),
        speed: formatSpeed(raw.speed),
        eta: formatEta(raw.eta),
      });
    } catch {
      // yt-dlp can emit a partial progress line; ignore it.
    }
  };

  child.stdout?.setEncoding('utf8');
  child.stdout?.on('data', (chunk: string) => {
    stdoutBuffer += chunk;
    const lines = stdoutBuffer.split('\n');
    stdoutBuffer = lines.pop() ?? '';
    for (const line of lines) handleLine(line);
  });

  child.stderr?.setEncoding('utf8');
  child.stderr?.on('data', (chunk: string) => {
    stderr = (stderr + chunk).slice(-8192);
  });

  const timeout = setTimeout(() => {
    timedOut = true;
    kill('SIGTERM');
    setTimeout(() => kill('SIGKILL'), 5000).unref();
  }, config.maxJobMinutes * 60_000);

  const onAbort = (): void => {
    kill('SIGTERM');
    setTimeout(() => kill('SIGKILL'), 5000).unref();
  };
  signal.addEventListener('abort', onAbort, { once: true });

  const exitCode = await new Promise<number>((resolve, reject) => {
    child.once('error', (error) => {
      if (settled) return;
      settled = true;
      reject(new DownloadError(`Could not start yt-dlp: ${error.message}`));
    });
    child.once('close', (code) => {
      if (settled) return;
      settled = true;
      resolve(code ?? 1);
    });
  });

  clearTimeout(timeout);
  signal.removeEventListener('abort', onAbort);

  if (signal.aborted) throw new CancelledError();
  if (timedOut) throw new DownloadError('The download took too long.');
  if (exitCode !== 0) {
    throw new DownloadError(stderr.trim() || `yt-dlp exited with code ${exitCode}.`);
  }

  let filePath = '';
  try {
    filePath =
      fs
        .readFileSync(resultFile, 'utf8')
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
        .pop() ?? '';
  } catch {
    // fall back to the first media file in the temp folder
  }

  if (!filePath) filePath = findDownloadedFile(tempDir);
  if (!path.isAbsolute(filePath)) filePath = path.join(tempDir, filePath);
  if (!filePath || !fs.existsSync(filePath)) {
    throw new DownloadError('yt-dlp finished but left no audio file.');
  }

  return { filePath, info: readDownloadInfo(tempDir) };
}
