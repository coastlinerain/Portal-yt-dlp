import type { Job } from './db';
import type { YtInfo } from './downloader';

export interface ResolvedMeta {
  artist: string;
  albumArtist: string;
  album: string;
  title: string;
  track: number | null;
  trackTotal: number | null;
  year: number | null;
}

function text(value: unknown): string | null {
  if (typeof value === 'string' && value.trim()) return value.trim();
  if (Array.isArray(value)) {
    const joined = value
      .map((item) => String(item).trim())
      .filter(Boolean)
      .join(', ');
    return joined || null;
  }
  return null;
}

function int(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Math.trunc(value);
  }
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return Math.trunc(parsed);
  }
  return null;
}

export function sanitizeName(input: string): string {
  return input
    .replace(/[/\\:*?"<>|\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .slice(0, 140)
    .trim();
}

export function resolveMeta(
  job: Job,
  info: YtInfo,
  fallbackTitle: string,
): ResolvedMeta {
  const artist =
    text(job.artist) ??
    text(info.artist) ??
    text(info.uploader) ??
    text(info.channel) ??
    'Unknown Artist';

  const sleeve = Boolean(text(job.collection_id));
  const album = sleeve
    ? (text(job.collection_title) ?? text(job.album) ?? 'Crate Drop')
    : (text(job.album) ?? text(info.album) ?? 'Singles');

  const albumArtist = sleeve
    ? (text(job.album_artist) ?? 'Various Artists')
    : artist;

  const track = sleeve ? int(job.track_no) : int(info.track_number);
  const trackTotal = sleeve ? int(job.collection_size) : int(info.track_count);
  const title =
    text(job.title) ?? text(info.title) ?? text(fallbackTitle) ?? 'Untitled';

  return {
    artist,
    albumArtist,
    album,
    title,
    track,
    trackTotal,
    year: int(info.release_year),
  };
}

export function layoutSegments(
  meta: ResolvedMeta,
  extension: string,
): string[] {
  const artist = sanitizeName(meta.albumArtist) || 'Unknown Artist';
  const album = sanitizeName(meta.album) || 'Singles';
  const title = sanitizeName(meta.title) || 'Untitled';
  const suffix = extension.startsWith('.') ? extension : `.${extension}`;
  const filename =
    meta.track === null
      ? `${title}${suffix}`
      : `${String(meta.track).padStart(2, '0')} - ${title}${suffix}`;
  return [artist, album, filename];
}
