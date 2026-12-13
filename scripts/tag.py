#!/usr/bin/env python3
"""Apply the normalised core tags without destroying the embedded cover."""

import argparse
import sys

import mutagen


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--file", required=True)
    parser.add_argument("--artist")
    parser.add_argument("--album")
    parser.add_argument("--albumartist", dest="album_artist")
    parser.add_argument("--title")
    parser.add_argument("--track", type=int)
    parser.add_argument("--track-total", type=int, dest="track_total")
    parser.add_argument("--date", type=int)
    args = parser.parse_args()

    audio = mutagen.File(args.file, easy=True)
    if audio is None:
        print(f"unsupported audio file: {args.file}", file=sys.stderr)
        return 1

    if args.artist:
        audio["artist"] = [args.artist]
    if args.album:
        audio["album"] = [args.album]
    if args.album_artist:
        audio["albumartist"] = [args.album_artist]
    if args.title:
        audio["title"] = [args.title]
    if args.track is not None:
        audio["tracknumber"] = [str(args.track)]
    if args.track_total is not None:
        audio["tracktotal"] = [str(args.track_total)]
    if args.date is not None:
        audio["date"] = [str(args.date)]

    audio.save()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
