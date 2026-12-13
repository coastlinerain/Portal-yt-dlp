import { describe, expect, it } from 'bun:test';
import type { Config } from '../src/config';
import { taggerArgs, type TagValues } from '../src/tagger';

const config = { taggerScript: '/bin/tag.py' } as unknown as Config;

const tags: TagValues = {
  artist: 'A',
  album: 'B',
  albumArtist: 'C',
  title: 'T',
  track: 3,
  trackTotal: 5,
  year: 2024,
};

describe('taggerArgs', () => {
  it('always writes the core tags', () => {
    expect(taggerArgs('/tmp/a.opus', tags, config)).toEqual([
      '/bin/tag.py', '--file', '/tmp/a.opus',
      '--artist', 'A', '--album', 'B', '--albumartist', 'C', '--title', 'T',
      '--track', '3', '--track-total', '5', '--date', '2024',
    ]);
  });

  it('omits optional flags when values are absent', () => {
    const args = taggerArgs('/tmp/a.opus', { ...tags, track: null, trackTotal: null, year: null }, config);
    expect(args).not.toContain('--track');
    expect(args).not.toContain('--track-total');
    expect(args).not.toContain('--date');
  });
});
