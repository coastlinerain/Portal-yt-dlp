import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadConfig, type Config } from '../src/config';

export interface TestEnv {
  root: string;
  config: Config;
}

export function makeTestConfig(overrides: Record<string, string> = {}): TestEnv {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'crate-drop-test-'));
  const env = {
    ...process.env,
    APP_DATA: path.join(root, 'data'),
    MEDIA_ROOT: path.join(root, 'media'),
    MUSIC_DIR: path.join(root, 'media', 'Music'),
    UPLOADS_DIR: path.join(root, 'media', 'Music', 'Uploads'),
    TEMP_DIR: path.join(root, 'media', '.crate-drop'),
    CRATE_PASSWORD: 'test-password',
    CRATE_SESSION_SECRET: 'test-session-secret-long-enough',
    COOKIE_SECURE: 'false',
    NAVIDROME_USER: '',
    NAVIDROME_PASSWORD: '',
    WORKER_TICK_MS: '25',
    ...overrides,
  } as NodeJS.ProcessEnv;

  return { root, config: loadConfig(env) };
}

export function removeTestEnv(env: TestEnv): void {
  fs.rmSync(env.root, { recursive: true, force: true });
}
