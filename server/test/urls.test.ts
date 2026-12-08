import { describe, expect, it } from 'bun:test';
import { validateUrl } from '../src/urls';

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
