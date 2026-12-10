import { afterEach, describe, expect, it } from 'bun:test';
import path from 'node:path';
import {
  InspectError,
  coverPath,
  inspectLink,
  normalizeInspection,
  type NormalizeOptions,
} from '../src/inspect';
import { makeTestConfig, removeTestEnv, type TestEnv } from './helpers';

const thumbs = [
  { url: 'https://i.ytimg.com/vi/a/hq.jpg', width: 480 },
  { url: 'https://i.ytimg.com/vi/a/max.jpg', width: 1280 },
];

const video = {
  _type: 'video',
  id: 'a',
  title: 'A Song',
  uploader: 'An Artist',
  duration: 200,
  thumbnails: thumbs,
};

const playlist = {
  _type: 'playlist',
  title: 'An Album',
  playlist_count: 4,
  thumbnails: thumbs,
  entries: [
    { id: 'a', title: 'One', duration: 100, url: 'https://www.youtube.com/watch?v=a', uploader: 'U', thumbnails: thumbs },
    { id: 'b', title: 'Two', duration: 100, url: 'https://www.youtube.com/watch?v=b', uploader: 'U', thumbnails: thumbs },
    { id: 'a', title: 'One again', duration: 100, url: 'https://www.youtube.com/watch?v=a', uploader: 'U', thumbnails: thumbs },
  ],
};

const allowedHosts = [
  'youtube.com',
  'www.youtube.com',
  'music.youtube.com',
  'youtu.be',
  'soundcloud.com',
  'www.soundcloud.com',
];

function options(overrides: Partial<NormalizeOptions> = {}): NormalizeOptions {
  return {
    sourceUrl: 'https://www.youtube.com/playlist?list=OLAK5uy_x',
    focusId: null,
    allowedHosts,
    cap: 50,
    ...overrides,
  };
}

function entries(count: number): Record<string, unknown>[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `v${index}`,
    title: `Track ${index}`,
    duration: 60,
    url: `https://www.youtube.com/watch?v=v${index}`,
  }));
}

describe('normalizeInspection', () => {
  it('turns a video into a single-entry inspection', () => {
    const result = normalizeInspection(video, options({ sourceUrl: 'https://www.youtube.com/watch?v=a' }));
    expect(result.kind).toBe('video');
    expect(result.count).toBe(1);
    expect(result.sourceCount).toBe(1);
    expect(result.truncated).toBe(false);
    expect(result.entries).toHaveLength(1);
    expect(result.entries[0].index).toBe(1);
    expect(result.entries[0].url).toBe('https://www.youtube.com/watch?v=a');
    expect(result.entries[0].title).toBe('A Song');
    expect(result.cover).toBe(coverPath('https://i.ytimg.com/vi/a/hq.jpg'));
  });

  it('dedupes repeated videos and renumbers from one', () => {
    const result = normalizeInspection(playlist, options());
    expect(result.kind).toBe('playlist');
    expect(result.entries.map((entry) => entry.id)).toEqual(['a', 'b']);
    expect(result.entries.map((entry) => entry.index)).toEqual([1, 2]);
    expect(result.count).toBe(2);
    expect(result.sourceCount).toBe(4);
    expect(result.truncated).toBe(false);
  });

  it('flags truncation when the raw cap was reached', () => {
    const result = normalizeInspection(
      { _type: 'playlist', title: 'Long', playlist_count: 60, entries: entries(60) },
      options({ cap: 50 }),
    );
    expect(result.entries).toHaveLength(50);
    expect(result.truncated).toBe(true);
    expect(result.sourceCount).toBe(60);
  });

  it('does not flag truncation when nothing was cut', () => {
    const result = normalizeInspection(
      { _type: 'playlist', title: 'Fits', playlist_count: 50, entries: entries(52) },
      options({ cap: 50 }),
    );
    expect(result.entries).toHaveLength(50);
    expect(result.truncated).toBe(false);
  });

  it('uses the shown count when the extractor reports none', () => {
    const result = normalizeInspection(
      { _type: 'playlist', title: 'No count', entries: entries(3) },
      options(),
    );
    expect(result.sourceCount).toBe(3);
    expect(result.truncated).toBe(false);
  });

  it('skips deleted entries but throws when none survive', () => {
    const partial = normalizeInspection(
      { _type: 'playlist', title: 'Half', entries: [null, ...entries(1)] },
      options(),
    );
    expect(partial.count).toBe(1);

    expect(() =>
      normalizeInspection(
        { _type: 'playlist', title: 'Gone', entries: [null, null] },
        options(),
      ),
    ).toThrow(InspectError);
  });

  it('resolves entry urls by fallback and skips unusable entries', () => {
    const result = normalizeInspection(
      {
        _type: 'playlist',
        title: 'Mixed',
        entries: [
          { id: 'a', title: 'Flat' },
          { id: 'b', title: 'Page', webpage_url: 'https://www.youtube.com/watch?v=b' },
          { title: 'No id no url' },
          { id: 'c', title: 'Wrong host', url: 'https://evil.example/watch?v=c' },
        ],
      },
      options(),
    );
    expect(result.entries.map((entry) => entry.url)).toEqual([
      'https://www.youtube.com/watch?v=a',
      'https://www.youtube.com/watch?v=b',
      'https://www.youtube.com/watch?v=c',
    ]);
  });

  it('falls back to the largest thumbnail and null cover', () => {
    const large = normalizeInspection(
      {
        _type: 'video',
        id: 'a',
        title: 'Large',
        thumbnails: [
          { url: 'https://i.ytimg.com/vi/a/big.jpg', width: 800 },
          { url: 'https://i.ytimg.com/vi/a/huge.jpg', width: 1920 },
        ],
      },
      options(),
    );
    expect(large.cover).toBe(coverPath('https://i.ytimg.com/vi/a/huge.jpg'));

    const none = normalizeInspection(
      { _type: 'video', id: 'a', title: 'No art', thumbnails: [] },
      options(),
    );
    expect(none.cover).toBeNull();
  });
});

let env: TestEnv | undefined;

afterEach(() => {
  delete process.env.FAKE_INSPECT_MODE;
  if (env) {
    removeTestEnv(env);
    env = undefined;
  }
});

function target(url: string) {
  return { url: new URL(url), focusId: null };
}

function config(overrides: Record<string, string> = {}) {
  env = makeTestConfig({
    YTDLP_BIN: path.resolve('scripts/fake-ytdlp'),
    INSPECT_TIMEOUT_SECONDS: '1',
    ...overrides,
  });
  return env.config;
}

describe('inspectLink', () => {
  it('reads a video', async () => {
    const result = await inspectLink(
      target('https://www.youtube.com/watch?v=demo'),
      config(),
    );
    expect(result.kind).toBe('video');
    expect(result.title).toBe('A Demo Video');
    expect(result.entries).toHaveLength(1);
  });

  it('reads a playlist and merges repeats', async () => {
    process.env.FAKE_INSPECT_MODE = 'playlist';
    const result = await inspectLink(
      target('https://www.youtube.com/playlist?list=OLAK5uy_demo'),
      config(),
    );
    expect(result.title).toBe('A Demo List');
    expect(result.count).toBe(2);
    expect(result.sourceCount).toBe(3);
  });

  it('surfaces extractor failures', async () => {
    process.env.FAKE_INSPECT_MODE = 'fail';
    await expect(
      inspectLink(target('https://www.youtube.com/watch?v=demo'), config()),
    ).rejects.toThrow('boom');
  });

  it('kills a hung extractor', async () => {
    process.env.FAKE_INSPECT_MODE = 'hang';
    const started = Date.now();
    await expect(
      inspectLink(target('https://www.youtube.com/watch?v=demo'), config()),
    ).rejects.toThrow('too long');
    expect(Date.now() - started).toBeLessThan(3000);
  });

  it('refuses runaway metadata', async () => {
    process.env.FAKE_INSPECT_MODE = 'huge';
    await expect(
      inspectLink(target('https://www.youtube.com/watch?v=demo'), config()),
    ).rejects.toThrow('too much metadata');
  });
});

describe('id-less entries', () => {
  it('get a unique non-empty id from their url', () => {
    const result = normalizeInspection(
      {
        _type: 'playlist',
        title: 'No ids',
        entries: [
          { title: 'A', webpage_url: 'https://www.youtube.com/watch?v=aa' },
          { title: 'B', url: 'https://www.youtube.com/watch?v=bb' },
        ],
      },
      options(),
    );
    expect(result.entries.map((entry) => entry.id)).toEqual([
      'https://www.youtube.com/watch?v=aa',
      'https://www.youtube.com/watch?v=bb',
    ]);
    expect(new Set(result.entries.map((entry) => entry.id)).size).toBe(2);
  });
});

describe('error scrubbing', () => {
  it('removes host paths from extractor failures', async () => {
    process.env.FAKE_INSPECT_MODE = 'failpath';
    const error = (await inspectLink(
      target('https://www.youtube.com/watch?v=demo'),
      config(),
    ).catch((cause) => cause)) as Error;
    expect(error.message).toContain('[path]');
    expect(error.message).not.toContain('/home/');
  });

  it('removes the binary path when it is missing', async () => {
    const error = (await inspectLink(
      target('https://www.youtube.com/watch?v=demo'),
      config({ YTDLP_BIN: '/no/such/yt-dlp' }),
    ).catch((cause) => cause)) as Error;
    expect(error.message).not.toContain('/no/such');
  });
});
