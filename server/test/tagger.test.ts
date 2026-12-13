import { describe, expect, it } from 'bun:test';
import type { Config } from '../src/config';
import type { Job } from '../src/db';
import { hasOverrides, taggerArgs } from '../src/tagger';

const config = { taggerScript: '/bin/tag.py' } as unknown as Config;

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
    collection_id: 'c1',
    collection_title: 'Sleeve',
    collection_index: 3,
    collection_size: 5,
    track_no: 3,
    album_artist: null,
    conflict_path: null,
    conflict_replaceable: false,
    note: null,
    ...overrides,
  };
}

describe('taggerArgs', () => {
  it('writes track numbers with the sleeve total', () => {
    const args = taggerArgs('/tmp/a.opus', job(), config);
    expect(args).toEqual(
      expect.arrayContaining(['--track', '3', '--track-total', '5']),
    );
  });

  it('omits track flags for a single', () => {
    const args = taggerArgs('/tmp/a.opus', job({ track_no: null }), config);
    expect(args).not.toContain('--track');
  });

  it('treats a lone track number as an override', () => {
    expect(hasOverrides(job({ artist: null, album: null, title: null }))).toBe(
      true,
    );
    expect(
      hasOverrides(
        job({ artist: null, album: null, title: null, track_no: null }),
      ),
    ).toBe(false);
  });
});
