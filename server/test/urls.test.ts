import { describe, expect, it } from 'bun:test';
import { resolveInspectUrl, validateUrl } from '../src/urls';

const allowed = [
  'youtube.com',
  'www.youtube.com',
  'music.youtube.com',
  'youtu.be',
  'soundcloud.com',
  'www.soundcloud.com',
  'on.soundcloud.com',
  'bandcamp.com',
  '*.bandcamp.com',
  'mixcloud.com',
  'www.mixcloud.com',
];

describe('validateUrl', () => {
  const accepted = [
    'https://www.youtube.com/watch?v=abc123',
    'https://youtu.be/abc123',
    'https://music.youtube.com/watch?v=abc123',
    'https://soundcloud.com/artist/track',
    'https://on.soundcloud.com/abc',
    'https://artist.bandcamp.com/track/song',
    'https://www.mixcloud.com/dj/mix/',
  ];
  for (const url of accepted) {
    it(`accepts ${url}`, () => {
      expect(validateUrl(url, allowed).ok).toBe(true);
    });
  }

  const rejected = [
    'http://www.youtube.com/watch?v=abc',
    'ftp://youtube.com/file',
    'https://localhost/track',
    'https://127.0.0.1/track',
    'https://[::1]/track',
    'https://youtube.com.evil.example/watch',
    'https://evil.example/watch',
    'https://user:pass@youtube.com/watch',
    'https://youtube.com:8443/watch',
    'not a url',
    '',
  ];
  for (const url of rejected) {
    it(`rejects ${url}`, () => {
      expect(validateUrl(url, allowed).ok).toBe(false);
    });
  }
});

describe('resolveInspectUrl', () => {
  it('strips auto-mix lists and keeps the video focus', () => {
    const r = resolveInspectUrl(
      'https://www.youtube.com/watch?v=abc123&list=RDabc123&start_radio=1&index=4',
      allowed,
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.url.searchParams.get('list')).toBeNull();
    expect(r.value.url.searchParams.get('start_radio')).toBeNull();
    expect(r.value.focusId).toBe('abc123');
  });

  for (const list of ['ULabc', 'LL', 'WL']) {
    it(`strips ${list} lists`, () => {
      const r = resolveInspectUrl(
        `https://www.youtube.com/watch?v=abc123&list=${list}`,
        allowed,
      );
      expect(r.ok && r.value.url.searchParams.get('list')).toBeFalsy();
    });
  }

  it('keeps album playlists', () => {
    const r = resolveInspectUrl(
      'https://www.youtube.com/watch?v=abc123&list=OLAK5uy_xyz&index=3',
      allowed,
    );
    expect(r.ok && r.value.url.searchParams.get('list')).toBe('OLAK5uy_xyz');
    expect(r.ok && r.value.focusId).toBe('abc123');
  });

  it('accepts bare playlist links with no focus', () => {
    const r = resolveInspectUrl(
      'https://music.youtube.com/playlist?list=OLAK5uy_xyz',
      allowed,
    );
    expect(r.ok && r.value.focusId).toBeNull();
  });

  it('takes the id from youtu.be', () => {
    const r = resolveInspectUrl('https://youtu.be/abc123?si=x', allowed);
    expect(r.ok && r.value.focusId).toBe('abc123');
  });

  for (const url of [
    'https://www.youtube.com/@someone',
    'https://www.youtube.com/channel/UC123',
    'https://www.youtube.com/c/someone',
    'https://www.youtube.com/user/someone',
    'https://www.youtube.com/results?search_query=lofi',
    'https://www.youtube.com/hashtag/lofi',
  ]) {
    it(`rejects ${url}`, () => {
      const r = resolveInspectUrl(url, allowed);
      expect(r.ok).toBe(false);
      expect(!r.ok && r.error).toContain('track or playlist');
    });
  }

  it('leaves non-YouTube links alone', () => {
    const r = resolveInspectUrl(
      'https://soundcloud.com/artist/sets/album',
      allowed,
    );
    expect(r.ok && r.value.focusId).toBeNull();
    expect(r.ok && r.value.url.toString()).toBe(
      'https://soundcloud.com/artist/sets/album',
    );
  });
});
