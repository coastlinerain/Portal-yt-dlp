import { spawn } from 'node:child_process';
import type { Config } from './config';
import type { Job } from './db';

export function hasOverrides(job: Job): boolean {
  return Boolean(job.artist || job.album || job.title || job.track_no !== null);
}

export function taggerArgs(file: string, job: Job, config: Config): string[] {
  const args = [config.taggerScript, '--file', file];
  if (job.artist) args.push('--artist', job.artist);
  if (job.album) args.push('--album', job.album);
  if (job.title) args.push('--title', job.title);
  if (job.track_no !== null) {
    args.push('--track', String(job.track_no));
    if (job.collection_size !== null) {
      args.push('--track-total', String(job.collection_size));
    }
  }
  return args;
}

export async function tagFile(
  file: string,
  job: Job,
  config: Config,
): Promise<void> {
  if (!hasOverrides(job)) return;

  const args = taggerArgs(file, job, config);

  await new Promise<void>((resolve, reject) => {
    const child = spawn(config.pythonBin, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stderr = '';
    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (chunk: string) => {
      stderr = (stderr + chunk).slice(-4096);
    });
    child.once('error', reject);
    child.once('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(stderr.trim() || `tagger exited with code ${code}`));
    });
  });
}
