import { afterEach, describe, expect, it } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import type { Job } from '../src/db';
import type { DownloadResult, YtInfo } from '../src/downloader';
import {
  backupFile,
  ensureDir,
  finalizeJob,
  resolveConflictFile,
  resolveDestination,
  resolveExistingDir,
  uniquePath,
} from '../src/library';
import type { Tagger, TagValues } from '../src/tagger';
import { makeTestConfig, removeTestEnv, type TestEnv } from './helpers';

let env: TestEnv;

afterEach(() => {
  if (env) removeTestEnv(env);
});

function job(overrides: Partial<Job> = {}): Job {
  return {
    id: 'job-1',
    url: 'https://youtu.be/abc',
    host: 'youtu.be',
    artist: null,
    album: null,
    title: null,
    format: 'opus',
    status: 'queued',
    progress: 0,
    speed: null,
    eta: null,
    file_path: null,
    error: null,
    attempts: 0,
    created_at: 1,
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
    ...overrides,
  };
}

describe('destination helpers', () => {
  it('reuses an existing folder case-insensitively and returns null when absent', () => {
    env = makeTestConfig();
    fs.mkdirSync(path.join(env.config.musicDir, 'The Beatles'), { recursive: true });
    expect(resolveExistingDir(env.config.musicDir, 'the beatles')).toBe('The Beatles');
    expect(resolveExistingDir(env.config.musicDir, 'Nobody')).toBeNull();
  });

  it('walks existing folders and builds a POSIX relative path', () => {
    env = makeTestConfig();
    fs.mkdirSync(path.join(env.config.musicDir, 'The Beatles', 'Abbey Road'), { recursive: true });
    const destination = resolveDestination(env.config, ['the beatles', 'abbey road', '01 - Come Together.opus']);
    expect(destination.relative).toBe('The Beatles/Abbey Road/01 - Come Together.opus');
    expect(destination.absolute).toBe(path.join(env.config.musicDir, 'The Beatles', 'Abbey Road', '01 - Come Together.opus'));
    expect(destination.exists).toBe(false);
  });

  it('adds a (2) suffix case-insensitively', () => {
    env = makeTestConfig();
    const dir = path.join(env.config.musicDir, 'A');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'song.opus'), 'x');
    expect(path.basename(uniquePath(dir, 'Song.opus'))).toBe('Song (2).opus');
  });

  it('returns a free name when the suffix search reaches the cap', () => {
    env = makeTestConfig();
    const dir = path.join(env.config.musicDir, 'A');
    fs.mkdirSync(dir, { recursive: true });
    const names = [
      'Song.opus',
      ...Array.from({ length: 999 }, (_, index) => `Song (${index + 2}).opus`),
    ];
    for (const name of names) fs.writeFileSync(path.join(dir, name), 'x');

    const result = path.basename(uniquePath(dir, 'Song.opus'));
    expect(names).not.toContain(result);
    expect(fs.existsSync(path.join(dir, result))).toBe(false);
  });

  it('rethrows directory read errors instead of assuming no collisions', () => {
    if (process.getuid?.() === 0) return;
    env = makeTestConfig();
    const dir = path.join(env.config.musicDir, 'locked');
    fs.mkdirSync(dir, { recursive: true });
    fs.chmodSync(dir, 0o000);
    try {
      expect(() => uniquePath(dir, 'Song.opus')).toThrow();
    } finally {
      fs.chmodSync(dir, 0o700);
    }
  });

  it('creates setgid directories and backs a file up', () => {
    env = makeTestConfig();
    const dir = path.join(env.config.musicDir, 'A', 'B');
    ensureDir(env.config, dir);
    expect(fs.statSync(dir).mode & 0o7777).toBe(0o2770);

    fs.writeFileSync(path.join(dir, 'x.opus'), 'old');
    const backup = backupFile(env.config, 'A/B/x.opus', '123');
    expect(fs.readFileSync(backup, 'utf8')).toBe('old');
    expect(fs.existsSync(path.join(env.config.musicDir, 'A/B/x.opus'))).toBe(false);
    expect(backup).toBe(path.join(env.config.tempDir, 'conflicts', '123', 'A/B/x.opus'));
  });
});

function prepare(
  overrides: Partial<Job> = {},
  info: YtInfo = { title: 'Song', artist: 'The Band', album: 'LP', release_year: 2024 },
): { fixture: Job; result: DownloadResult } {
  const fixture = job(overrides);
  const temp = path.join(env.config.tempDir, fixture.id);
  fs.mkdirSync(temp, { recursive: true });
  const filePath = path.join(temp, 'audio.opus');
  fs.writeFileSync(filePath, 'new');
  return { fixture, result: { filePath, info } };
}

const tagged: { file: string; tags: TagValues }[] = [];
const tag: Tagger = async (file, values) => {
  tagged.push({ file, tags: values });
};

describe('finalize and conflicts', () => {
  it('files a single into AlbumArtist/Album and tags it', async () => {
    env = makeTestConfig();
    tagged.length = 0;
    const { fixture, result } = prepare();
    const outcome = await finalizeJob(fixture, result, env.config, tag);
    expect(outcome).toEqual({ kind: 'filed', relativePath: 'The Band/LP/Song.opus' });
    expect(fs.existsSync(path.join(env.config.musicDir, 'The Band/LP/Song.opus'))).toBe(true);
    expect(tagged[0]?.tags).toMatchObject({ artist: 'The Band', album: 'LP', albumArtist: 'The Band', year: 2024 });
  });

  it('returns a conflict without moving or tagging when the destination exists', async () => {
    env = makeTestConfig();
    tagged.length = 0;
    const { fixture, result } = prepare();
    fs.mkdirSync(path.join(env.config.musicDir, 'The Band', 'LP'), { recursive: true });
    fs.writeFileSync(path.join(env.config.musicDir, 'The Band/LP/Song.opus'), 'old');
    const outcome = await finalizeJob(fixture, result, env.config, tag);
    expect(outcome).toEqual({ kind: 'conflict', relativePath: 'The Band/LP/Song.opus' });
    expect(tagged).toHaveLength(0);
  });

  it('skip removes temp, keep-both suffixes, replace backs up', async () => {
    env = makeTestConfig();
    const { fixture } = prepare({ status: 'conflict', conflict_path: 'The Band/LP/Song.opus' });
    fs.mkdirSync(path.join(env.config.musicDir, 'The Band', 'LP'), { recursive: true });
    fs.writeFileSync(path.join(env.config.musicDir, 'The Band/LP/Song.opus'), 'old');
    const rewriteTemp = (): void => {
      const temp = path.join(env.config.tempDir, fixture.id);
      fs.mkdirSync(temp, { recursive: true });
      fs.writeFileSync(path.join(temp, 'audio.opus'), 'new');
    };

    expect(await resolveConflictFile(fixture, 'skip', env.config, tag)).toBeNull();
    expect(fs.existsSync(path.join(env.config.tempDir, fixture.id))).toBe(false);

    rewriteTemp();
    const keep = await resolveConflictFile(fixture, 'keep-both', env.config, tag);
    expect(keep).toBe('The Band/LP/Song (2).opus');

    rewriteTemp();
    const replace = await resolveConflictFile(fixture, 'replace', env.config, tag);
    expect(replace).toBe('The Band/LP/Song.opus');
    expect(fs.readFileSync(path.join(env.config.musicDir, 'The Band/LP/Song.opus'), 'utf8')).toBe('new');
    const backups = fs.readdirSync(path.join(env.config.tempDir, 'conflicts'));
    expect(backups).toHaveLength(1);
  });

  it('restores the backed-up file when the replacement move fails', async () => {
    env = makeTestConfig();
    const { fixture } = prepare({
      status: 'conflict',
      conflict_path: 'The Band/LP/Song.opus',
    });
    fs.mkdirSync(path.join(env.config.musicDir, 'The Band', 'LP'), {
      recursive: true,
    });
    fs.writeFileSync(
      path.join(env.config.musicDir, 'The Band/LP/Song.opus'),
      'old',
    );

    const vanishingTag: Tagger = async (file) => {
      // Simulate the temp audio disappearing before the final move.
      fs.rmSync(file);
    };
    await expect(
      resolveConflictFile(fixture, 'replace', env.config, vanishingTag),
    ).rejects.toThrow();
    expect(
      fs.readFileSync(
        path.join(env.config.musicDir, 'The Band/LP/Song.opus'),
        'utf8',
      ),
    ).toBe('old');
  });

  it('tags a resolved conflict from the re-read info.json', async () => {
    env = makeTestConfig();
    tagged.length = 0;
    const { fixture } = prepare({
      status: 'conflict',
      conflict_path: 'The Band/LP/Song.opus',
    });
    fs.writeFileSync(
      path.join(env.config.tempDir, fixture.id, 'audio.info.json'),
      JSON.stringify({
        title: 'Re-read Song',
        artist: 'Re-read Artist',
        album: 'Re-read Album',
      }),
    );
    fs.mkdirSync(path.join(env.config.musicDir, 'The Band', 'LP'), {
      recursive: true,
    });
    fs.writeFileSync(
      path.join(env.config.musicDir, 'The Band/LP/Song.opus'),
      'old',
    );

    await resolveConflictFile(fixture, 'keep-both', env.config, tag);
    expect(tagged[0]?.tags).toMatchObject({
      artist: 'Re-read Artist',
      album: 'Re-read Album',
      albumArtist: 'Re-read Artist',
      title: 'Re-read Song',
    });
  });
});
