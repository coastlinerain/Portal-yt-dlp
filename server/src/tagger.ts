import { spawn } from 'node:child_process';
import type { Config } from './config';

export interface TagValues {
  artist: string;
  album: string;
  albumArtist: string;
  title: string;
  track: number | null;
  trackTotal: number | null;
  year: number | null;
}

export type Tagger = (
  file: string,
  tags: TagValues,
  config: Config,
) => Promise<void>;

export function taggerArgs(
  file: string,
  tags: TagValues,
  config: Config,
): string[] {
  const args = [
    config.taggerScript,
    '--file',
    file,
    '--artist',
    tags.artist,
    '--album',
    tags.album,
    '--albumartist',
    tags.albumArtist,
    '--title',
    tags.title,
  ];
  if (tags.track !== null) args.push('--track', String(tags.track));
  if (tags.trackTotal !== null) {
    args.push('--track-total', String(tags.trackTotal));
  }
  if (tags.year !== null) args.push('--date', String(tags.year));
  return args;
}

export async function tagFile(
  file: string,
  tags: TagValues,
  config: Config,
): Promise<void> {
  const args = taggerArgs(file, tags, config);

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
