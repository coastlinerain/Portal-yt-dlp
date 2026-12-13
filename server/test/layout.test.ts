import { describe, expect, it } from 'bun:test';
import type { Job } from '../src/db';
import { layoutSegments, resolveMeta } from '../src/layout';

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

describe('resolveMeta', () => {
  it('uses source metadata for a single', () => {
    const meta = resolveMeta(
      job(),
      { title: 'Song', artist: 'The Band', album: 'LP', release_year: 2024 },
      'fallback',
    );
    expect(meta).toMatchObject({
      artist: 'The Band',
      albumArtist: 'The Band',
      album: 'LP',
      title: 'Song',
      track: null,
      year: 2024,
    });
    expect(layoutSegments(meta, '.opus')).toEqual([
      'The Band',
      'LP',
      'Song.opus',
    ]);
  });

  it('prefers job overrides', () => {
    const meta = resolveMeta(
      job({ artist: 'Override', album: 'Record', title: 'Mine' }),
      { artist: 'Source', album: 'Other', title: 'Theirs' },
      'fallback',
    );
    expect(meta).toMatchObject({
      artist: 'Override',
      album: 'Record',
      title: 'Mine',
    });
  });

  it('falls back to uploader then Unknown Artist, and Singles for no album', () => {
    const meta = resolveMeta(
      job(),
      { title: 'Song', uploader: 'A Channel' },
      'fallback',
    );
    expect(meta.artist).toBe('A Channel');
    expect(meta.album).toBe('Singles');
    expect(resolveMeta(job(), { title: 'Song' }, 'fallback').artist).toBe(
      'Unknown Artist',
    );
  });

  it('uses the sleeve title, album artist, order and total', () => {
    const meta = resolveMeta(
      job({
        collection_id: 'c1',
        collection_title: 'Mix',
        album_artist: 'Various Artists',
        track_no: 3,
        collection_size: 10,
      }),
      {
        title: 'Track',
        artist: 'Track Artist',
        album: 'Ignored',
        track_number: 9,
        track_count: 12,
      },
      'fallback',
    );
    expect(meta).toMatchObject({
      artist: 'Track Artist',
      albumArtist: 'Various Artists',
      album: 'Mix',
      track: 3,
      trackTotal: 10,
    });
    expect(layoutSegments(meta, '.opus')).toEqual([
      'Various Artists',
      'Mix',
      '03 - Track.opus',
    ]);
  });

  it('uses the source track number for a single and omits it when absent', () => {
    const numbered = resolveMeta(
      job(),
      { title: 'Song', artist: 'A', album: 'B', track_number: 4, track_count: 8 },
      'fallback',
    );
    expect(layoutSegments(numbered, '.opus')).toEqual([
      'A',
      'B',
      '04 - Song.opus',
    ]);
    expect(numbered.trackTotal).toBe(8);
    const bare = resolveMeta(
      job(),
      { title: 'Song', artist: 'A', album: 'B' },
      'fallback',
    );
    expect(layoutSegments(bare, '.opus')).toEqual(['A', 'B', 'Song.opus']);
  });

  it('sanitises every segment', () => {
    const meta = resolveMeta(
      job({ artist: 'AC/DC', album: 'A:B', title: 'Hells/Bells' }),
      {},
      'fallback',
    );
    expect(layoutSegments(meta, '.mp3')).toEqual([
      'AC DC',
      'A B',
      'Hells Bells.mp3',
    ]);
  });

  it('ignores source track numbers for a sleeve without sleeve order', () => {
    const meta = resolveMeta(
      job({
        collection_id: 'c1',
        collection_title: 'Mix',
        track_no: null,
        collection_size: null,
      }),
      { title: 'Track', track_number: 9, track_count: 12 },
      'fallback',
    );
    expect(meta.track).toBeNull();
    expect(meta.trackTotal).toBeNull();
    expect(layoutSegments(meta, '.opus')).toEqual([
      'Various Artists',
      'Mix',
      'Track.opus',
    ]);
  });

  it('uses the collection default album for a sleeve, never Singles', () => {
    const meta = resolveMeta(
      job({ collection_id: 'c1', collection_title: '   ', album: null }),
      { title: 'Track' },
      'fallback',
    );
    expect(meta.album).toBe('Crate Drop');
    expect(meta.album).not.toBe('Singles');
    expect(layoutSegments(meta, '.opus')).toEqual([
      'Various Artists',
      'Crate Drop',
      'Track.opus',
    ]);
  });
});
