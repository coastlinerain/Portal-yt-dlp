import { afterEach, describe, expect, it } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import {
  backupFile,
  ensureDir,
  resolveDestination,
  resolveExistingDir,
  uniquePath,
} from '../src/library';
import { makeTestConfig, removeTestEnv, type TestEnv } from './helpers';

let env: TestEnv;

afterEach(() => {
  if (env) removeTestEnv(env);
});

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
