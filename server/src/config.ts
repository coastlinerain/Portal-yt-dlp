import path from 'node:path';
import { z } from 'zod';

const bool = z.preprocess((value) => {
  if (typeof value === 'string') {
    return ['1', 'true', 'yes', 'on'].includes(value.toLowerCase());
  }
  return value;
}, z.boolean());

const schema = z.object({
  NODE_ENV: z.string().default('development'),
  PORT: z.coerce.number().int().positive().default(8090),
  HOST: z.string().default('0.0.0.0'),
  APP_DATA: z.string().default('./data'),
  MEDIA_ROOT: z.string().default('./.dev-media'),
  MUSIC_DIR: z.string().default('./.dev-media/Music'),
  UPLOADS_DIR: z.string().default('./.dev-media/Music'),
  TEMP_DIR: z.string().default('./.dev-media/.crate-drop'),
  CRATE_PASSWORD: z.string().min(1).default('change-me'),
  CRATE_SESSION_SECRET: z.string().min(16).default('dev-session-secret-change-me'),
  COOKIE_SECURE: bool.default(false),
  CRATE_DEV_AUTH_BYPASS: bool.default(false),
  NAVIDROME_URL: z.string().min(1).default('http://127.0.0.1:4533'),
  NAVIDROME_USER: z.string().default(''),
  NAVIDROME_PASSWORD: z.string().default(''),
  PUBLIC_NAVIDROME_URL: z.string().default('https://navidrome.lan'),
  YTDLP_BIN: z.string().default('yt-dlp'),
  PYTHON_BIN: z.string().default('python3'),
  TAGGER_SCRIPT: z.string().default('scripts/tag.py'),
  MAX_JOB_MINUTES: z.coerce.number().positive().default(30),
  MAX_FILESIZE: z.string().default('2G'),
  INSPECT_TIMEOUT_SECONDS: z.coerce.number().positive().default(20),
  MAX_PLAYLIST_ITEMS: z.coerce.number().int().positive().default(50),
  COVER_MAX_BYTES: z.coerce.number().int().positive().default(4194304),
  COVER_HOSTS: z
    .string()
    .default(
      'i.ytimg.com,*.ytimg.com,*.ggpht.com,*.googleusercontent.com,' +
        'i1.sndcdn.com,*.sndcdn.com,*.bcbits.com',
    ),
  ALLOWED_HOSTS: z
    .string()
    .default(
      'youtube.com,www.youtube.com,m.youtube.com,music.youtube.com,youtu.be,' +
        'soundcloud.com,www.soundcloud.com,m.soundcloud.com,on.soundcloud.com,' +
        'bandcamp.com,*.bandcamp.com,mixcloud.com,www.mixcloud.com',
    ),
  WORKER_TICK_MS: z.coerce.number().int().positive().default(1000),
});

export interface Config {
  nodeEnv: string;
  port: number;
  host: string;
  appData: string;
  mediaRoot: string;
  musicDir: string;
  uploadsDir: string;
  tempDir: string;
  password: string;
  sessionSecret: string;
  cookieSecure: boolean;
  devAuthBypass: boolean;
  navidromeUrl: string;
  navidromeUser: string;
  navidromePassword: string;
  publicNavidromeUrl: string;
  ytdlpBin: string;
  pythonBin: string;
  taggerScript: string;
  maxJobMinutes: number;
  maxFilesize: string;
  inspectTimeoutSeconds: number;
  maxPlaylistItems: number;
  coverMaxBytes: number;
  coverHosts: string[];
  allowedHosts: string[];
  workerTickMs: number;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const raw = schema.parse(env);

  if (raw.CRATE_DEV_AUTH_BYPASS && raw.NODE_ENV === 'production') {
    throw new Error('CRATE_DEV_AUTH_BYPASS is not allowed in production.');
  }

  if (raw.NODE_ENV === 'production') {
    const weakSecrets = new Set([
      'change-me',
      'change-me-to-a-long-random-string',
      'dev-session-secret-change-me',
    ]);
    if (weakSecrets.has(raw.CRATE_PASSWORD) || raw.CRATE_PASSWORD.length < 12) {
      throw new Error('Set a real CRATE_PASSWORD (12+ characters) for production.');
    }
    if (
      weakSecrets.has(raw.CRATE_SESSION_SECRET) ||
      raw.CRATE_SESSION_SECRET.length < 32
    ) {
      throw new Error('Set a long CRATE_SESSION_SECRET (32+ characters) for production.');
    }
  }

  return {
    nodeEnv: raw.NODE_ENV,
    port: raw.PORT,
    host: raw.HOST,
    appData: path.resolve(raw.APP_DATA),
    mediaRoot: path.resolve(raw.MEDIA_ROOT),
    musicDir: path.resolve(raw.MUSIC_DIR),
    uploadsDir: path.resolve(raw.UPLOADS_DIR),
    tempDir: path.resolve(raw.TEMP_DIR),
    password: raw.CRATE_PASSWORD,
    sessionSecret: raw.CRATE_SESSION_SECRET,
    cookieSecure: raw.COOKIE_SECURE,
    devAuthBypass: raw.CRATE_DEV_AUTH_BYPASS,
    navidromeUrl: raw.NAVIDROME_URL,
    navidromeUser: raw.NAVIDROME_USER,
    navidromePassword: raw.NAVIDROME_PASSWORD,
    publicNavidromeUrl: raw.PUBLIC_NAVIDROME_URL,
    ytdlpBin: raw.YTDLP_BIN.includes('/') ? path.resolve(raw.YTDLP_BIN) : raw.YTDLP_BIN,
    pythonBin: raw.PYTHON_BIN,
    taggerScript: path.resolve(raw.TAGGER_SCRIPT),
    maxJobMinutes: raw.MAX_JOB_MINUTES,
    maxFilesize: raw.MAX_FILESIZE,
    inspectTimeoutSeconds: raw.INSPECT_TIMEOUT_SECONDS,
    maxPlaylistItems: raw.MAX_PLAYLIST_ITEMS,
    coverMaxBytes: raw.COVER_MAX_BYTES,
    coverHosts: raw.COVER_HOSTS.split(',')
      .map((host) => host.trim().toLowerCase())
      .filter(Boolean),
    allowedHosts: raw.ALLOWED_HOSTS.split(',')
      .map((host) => host.trim().toLowerCase())
      .filter(Boolean),
    workerTickMs: raw.WORKER_TICK_MS,
  };
}
