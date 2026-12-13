import { afterEach, describe, expect, it } from 'bun:test';
import { buildApp, type AppBundle } from '../src/app';
import type { Job } from '../src/db';
import { jobEvents } from '../src/events';
import { makeTestConfig, removeTestEnv, type TestEnv } from './helpers';
import { login } from './http';

let env: TestEnv;
let bundle: AppBundle;
let cookie: string;

afterEach(async () => {
  await bundle?.app.close();
  if (env) removeTestEnv(env);
});

async function setup(overrides: Record<string, string> = {}): Promise<void> {
  env = makeTestConfig(overrides);
  bundle = await buildApp(env.config, { logger: false });
  cookie = await login(bundle.app, '10.0.2.1');
}

describe('jobs API', () => {
  it('creates, lists, cancels and retries a job', async () => {
    await setup();

    const created = await bundle.app.inject({
      method: 'POST',
      url: '/api/jobs',
      headers: { cookie },
      payload: {
        url: 'https://www.youtube.com/watch?v=abc123',
        artist: 'An Artist',
        album: 'An Album',
        title: 'A Song',
        format: 'mp3',
      },
      remoteAddress: '10.0.2.1',
    });
    expect(created.statusCode).toBe(201);
    const job = created.json().job;
    expect(job.status).toBe('queued');
    expect(job.format).toBe('mp3');
    expect(job.file_path).toBeNull();
    expect(job.album_artist).toBeNull();

    const listed = await bundle.app.inject({
      method: 'GET',
      url: '/api/jobs',
      headers: { cookie },
      remoteAddress: '10.0.2.1',
    });
    expect(listed.json().jobs).toHaveLength(1);

    const cancelled = await bundle.app.inject({
      method: 'POST',
      url: `/api/jobs/${job.id}/cancel`,
      headers: { cookie },
      remoteAddress: '10.0.2.1',
    });
    expect(cancelled.json().job.status).toBe('cancelled');

    const retried = await bundle.app.inject({
      method: 'POST',
      url: `/api/jobs/${job.id}/retry`,
      headers: { cookie },
      remoteAddress: '10.0.2.1',
    });
    expect(retried.json().job.status).toBe('queued');
  });

  it('rejects hosts outside the allowlist', async () => {
    await setup();
    const response = await bundle.app.inject({
      method: 'POST',
      url: '/api/jobs',
      headers: { cookie },
      payload: { url: 'https://evil.example/track' },
      remoteAddress: '10.0.2.1',
    });
    expect(response.statusCode).toBe(400);
  });
});

function batch(
  entries: { url: string; title?: string }[],
  extra: Record<string, unknown> = {},
) {
  return {
    format: 'opus',
    artist: 'An Artist',
    album: 'An Album',
    collection: { title: 'A Sleeve' },
    entries,
    ...extra,
  };
}

function track(index: number) {
  return {
    url: `https://www.youtube.com/watch?v=v${index}`,
    title: `Track ${index}`,
  };
}

async function post(payload: unknown) {
  return bundle.app.inject({
    method: 'POST',
    url: '/api/jobs',
    headers: { cookie },
    payload: payload as Record<string, unknown>,
    remoteAddress: '10.0.2.1',
  });
}

describe('batch jobs API', () => {
  it('creates an ordered sleeve in one commit', async () => {
    await setup();
    const response = await post(batch([1, 2, 3, 4, 5].map(track)));
    expect(response.statusCode).toBe(201);

    const body = response.json();
    const created = body.jobs as Job[];
    expect(created).toHaveLength(5);
    expect(new Set(created.map((job) => job.collection_id)).size).toBe(1);
    expect(created[0].collection_id).toBe(body.collectionId);
    expect(created.every((job) => job.collection_title === 'A Sleeve')).toBe(true);
    expect(created.every((job) => job.collection_size === 5)).toBe(true);
    expect(created.map((job) => job.collection_index)).toEqual([1, 2, 3, 4, 5]);
    expect(created.map((job) => job.track_no)).toEqual([1, 2, 3, 4, 5]);
    expect(created.map((job) => job.title)).toEqual([
      'Track 1',
      'Track 2',
      'Track 3',
      'Track 4',
      'Track 5',
    ]);
    expect(created.every((job) => job.status === 'queued')).toBe(true);
    expect(created.every((job) => job.artist === 'An Artist')).toBe(true);
    expect(created.every((job) => job.album === 'An Album')).toBe(true);
    expect(created.every((job) => job.album_artist === 'An Artist')).toBe(true);
    for (let index = 1; index < created.length; index += 1) {
      expect(created[index].created_at).toBeGreaterThan(created[index - 1].created_at);
    }
  });

  it('stores the shared artist as the sleeve album artist', async () => {
    await setup();
    const entries = [
      { ...track(1), uploader: 'One Uploader' },
      { ...track(2), uploader: 'Another Uploader' },
    ];
    const body = (
      await post(batch(entries, { artist: 'Shared Artist' }))
    ).json();
    const created = body.jobs as Job[];
    expect(created.every((job) => job.album_artist === 'Shared Artist')).toBe(true);
  });

  it('stores a common entry uploader as the sleeve album artist', async () => {
    await setup();
    const entries = [1, 2, 3].map((index) => ({
      ...track(index),
      uploader: 'Common Uploader',
    }));
    const body = (await post(batch(entries, { artist: undefined }))).json();
    const created = body.jobs as Job[];
    expect(created.every((job) => job.album_artist === 'Common Uploader')).toBe(
      true,
    );
  });

  it('falls back to Various Artists for mixed uploaders', async () => {
    await setup();
    const entries = [
      { ...track(1), uploader: 'One Uploader' },
      { ...track(2), uploader: 'Another Uploader' },
    ];
    const body = (await post(batch(entries, { artist: undefined }))).json();
    const created = body.jobs as Job[];
    expect(created.every((job) => job.album_artist === 'Various Artists')).toBe(
      true,
    );
  });

  it('falls back to Various Artists when entries carry no uploader', async () => {
    await setup();
    const body = (
      await post(batch([track(1), track(2)], { artist: undefined }))
    ).json();
    const created = body.jobs as Job[];
    expect(created.every((job) => job.album_artist === 'Various Artists')).toBe(
      true,
    );
  });

  it('numbers a partial selection compactly', async () => {
    await setup();
    const body = (await post(batch([track(2), track(5), track(9)]))).json();
    const created = body.jobs as Job[];
    expect(created.map((job) => job.collection_index)).toEqual([1, 2, 3]);
    expect(created.map((job) => job.track_no)).toEqual([1, 2, 3]);
    expect(created.every((job) => job.collection_size === 3)).toBe(true);
  });

  it('rejects a drop over the cap and inserts nothing', async () => {
    await setup({ MAX_PLAYLIST_ITEMS: '2' });
    const response = await post(batch([1, 2, 3].map(track)));
    expect(response.statusCode).toBe(400);

    const listed = await bundle.app.inject({
      method: 'GET',
      url: '/api/jobs',
      headers: { cookie },
      remoteAddress: '10.0.2.1',
    });
    expect(listed.json().jobs).toHaveLength(0);
  });

  it('inserts nothing when one entry is not allowed', async () => {
    await setup();
    const response = await post(
      batch([
        track(1),
        { url: 'https://evil.example/track' },
        track(3),
      ]),
    );
    expect(response.statusCode).toBe(400);

    const listed = await bundle.app.inject({
      method: 'GET',
      url: '/api/jobs',
      headers: { cookie },
      remoteAddress: '10.0.2.1',
    });
    expect(listed.json().jobs).toHaveLength(0);
  });

  it('emits one event per job in sleeve order', async () => {
    await setup();
    const seen: string[] = [];
    const listener = (job: Job): void => {
      seen.push(job.id);
    };
    jobEvents.on('job', listener);
    try {
      const response = await post(batch([track(1), track(2), track(3)]));
      expect(response.statusCode).toBe(201);
      expect(seen).toEqual(
        (response.json().jobs as Job[]).map((job) => job.id),
      );
    } finally {
      jobEvents.off('job', listener);
    }
  });
});
