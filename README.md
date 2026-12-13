# Crate Drop

A private, single-user web portal for dropping music links into the same
library that Navidrome indexes and Soulseek shares.

Paste a URL from an allowlisted music site and the portal reads it first: cover,
title, duration and, for a playlist, the track list. Nothing is queued until you
confirm. A playlist becomes a sleeve of individual jobs, one per selected track,
numbered in that order and cancellable as a group. When a file is ready it is
tagged, moved into the music library with the media group's permissions, and a
Navidrome scan is triggered. There is no importer and no manual move.

The interface is a 1970s record shop: paper, rust, mustard, crates, sleeves and
a record that spins while a job runs.

## Why

Fast, reliable yt-dlp downloads need a backend. A browser + YouTube Data API
cannot fetch the audio stream, and reimplementing the extraction in JavaScript
breaks constantly. Crate Drop is a thin, authenticated queue around `yt-dlp`,
not a downloader written from scratch.

## Stack

- Bun 1.4.4 + TypeScript
- Fastify + `bun:sqlite`
- Svelte 5 + Vite
- yt-dlp + ffmpeg + mutagen
- Docker Compose on the NAS, Caddy for HTTPS, Tailscale for remote access

## Local development

```bash
bun install
bun run dev:local   # real yt-dlp; no .env, no password
```

`dev:local` creates `.dev-media/Music` and `.dev-media/.crate-drop`, bypasses
login for development only, and picks a Python that has `mutagen` (tries
`~/.venvs/media/bin/python`, then `python3`). Open `http://localhost:5173`; Vite
proxies `/api` to the server on 8090.

For UI work without network downloads:

```bash
bun run dev:fake    # scripts/fake-ytdlp, offline
```

You only need a `.env` for production or to talk to a real Navidrome. Development
never needs `CRATE_PASSWORD`. The bypass is refused when `NODE_ENV=production`.

Checks:

```bash
bun run test       # backend unit/API/worker tests
bun run typecheck  # server + Svelte checks
bun run build      # production SPA in web/dist
```

Real local downloads need `yt-dlp`, `ffmpeg` and `mutagen` on the host:

```bash
python3 -m pip install --user yt-dlp mutagen
```

## Environment

| Variable | Purpose | Default |
|---|---|---|
| `CRATE_PASSWORD` | staff password | `change-me` |
| `CRATE_SESSION_SECRET` | signs session cookies | dev value |
| `COOKIE_SECURE` | set true behind HTTPS | false |
| `APP_DATA` | SQLite and app state | `./data` |
| `MEDIA_ROOT` | parent of the music library | `./.dev-media` |
| `MUSIC_DIR` | Navidrome library root and filing root | `./.dev-media/Music` |
| `TEMP_DIR` | in-progress files on the same filesystem | `.../.crate-drop` |
| `NAVIDROME_URL` | Subsonic endpoint | `http://127.0.0.1:4533` |
| `NAVIDROME_USER` / `NAVIDROME_PASSWORD` | admin for `startScan` | empty |
| `PUBLIC_NAVIDROME_URL` | link shown in the Filed list | `https://navidrome.lan` |
| `ALLOWED_HOSTS` | comma-separated allowlist; `*.` allows subdomains | music sites |
| `YTDLP_BIN` | yt-dlp executable | `yt-dlp` |
| `MAX_JOB_MINUTES` / `MAX_FILESIZE` | guardrails | 30 / 2G |
| `INSPECT_TIMEOUT_SECONDS` | limit for reading a link before a drop | `20` |
| `MAX_PLAYLIST_ITEMS` | entries fetched and listed per playlist | `50` |
| `COVER_HOSTS` | image hosts the preview proxy may fetch (`*.` allowed) | ytimg, ggpht, sndcdn, bcbits |
| `COVER_MAX_BYTES` | cover proxy body cap | `4194304` |

## Where files land

`MUSIC_DIR` is the filing root: the library that slskd shares and Navidrome
scans. Each finished track is filed as

```text
MUSIC_DIR/<AlbumArtist>/<Album>/[NN - ]<Title>.<ext>
```

`NN` is the track's position in its sleeve, zero-padded (`01 - Title.opus`);
when a drop has no track number the filename is just `<Title>.<ext>`. A single
drop with no album is still filed under the `Singles` album, so its path is
`MUSIC_DIR/<AlbumArtist>/Singles/<Title>.<ext>`.

The fallbacks keep every file inside the root:

- **`Singles`** — a single drop that carries no album.
- **`Unknown Artist`** — no artist or uploader could be read from the link.
- **`Various Artists`** — a sleeve with no album artist of its own.

Deployment paths:

- **Final audio:** `/DATA/Media/Music` (`MUSIC_DIR`).
- **Temporary/incomplete:** `/DATA/Media/.crate-drop` (`TEMP_DIR`), outside the
  library and on the same filesystem, so the final move is atomic and neither
  service sees a partial file. Backups from resolved conflicts live in
  `TEMP_DIR/conflicts/<timestamp>/`, mirroring the library-relative path.
- **Queue and state:** `/DATA/AppData/crate-drop` (`APP_DATA`).

## Filing and tags

Before a file moves, Crate Drop writes its tags: artist, album artist, album,
title, track number and year. A tagging failure is logged and the download is
still filed — audio is never lost to a metadata problem.

If the destination already exists the job pauses in the portal as a conflict and
offers three choices:

- **Skip** — leave the existing file alone; the job is done with a note.
- **Replace** — move the existing file into `TEMP_DIR/conflicts/<timestamp>/`
  first, then file the new download in its place. Replace is offered only when
  the existing file is Crate Drop's own, i.e. a finished job points at that exact
  path; anything else is read-only.
- **Keep both** — file the new download beside the original as
  `<Title> (2).<ext>`.

Existing files that Crate Drop did not file — flat files dropped in by hand or
files synced by Soulseek — are untouched: they are never retagged, moved or
deleted. Crate Drop only writes new files of its own, plus the replacement you
explicitly choose from the conflict card.

## Deployment on the NAS

1. Copy this repository to the NAS and create the environment file:

   ```bash
   cp .env.example .env
   ```

   Set `CRATE_PASSWORD`, a long `CRATE_SESSION_SECRET`, the Navidrome admin
   credentials and `PUBLIC_NAVIDROME_URL=https://navidrome.lan`.

2. Run the setup as root:

   ```bash
   sudo ./deploy/setup-nas.sh
   ```

   It creates the `svc-uploader` identity (UID 1514, media group GID 1500), the
   app data directory, the music library and `.crate-drop` with setgid, adds the
   `crate.lan` Caddy block, builds the image and starts the container.

3. The setup script adds `crate.lan` to the Pi-hole local DNS file. If your
   Pi-hole path differs, add `crate.lan` to its local DNS pointing at the NAS.

4. Open `https://crate.lan`. The Caddy internal CA already covers the LAN;
   install its root on the client if needed.

The Compose network is pinned to `10.50.0.0/24` because this NAS has many
bridge networks and Docker's default `172.x` pools are exhausted. Change the
subnet if it collides with a VPN route.

The container listens only on `127.0.0.1:8090`; Caddy publishes it. It runs as
`1514:1500`, with all capabilities dropped, `no-new-privileges`, a read-only
root and a `/tmp` tmpfs.

For Tailscale clients, `crate.lan` needs Tailscale split DNS pointing at
Pi-hole, the same as the other LAN names. The portal is never published on the
public internet.

## Security model

- One password, signed HttpOnly cookie, login rate limit, LAN/Tailscale only.
- Allowlisted HTTPS hosts only; no localhost, IPs, credentials or custom ports.
- `yt-dlp` is spawned with an argument array; the URL never touches a shell.
- One worker, file-size and time limits; a failed job can be retried.
- The app writes only to the music library and its own data directory.
- The browser never receives an absolute host path.

## Not in scope

Channels, video downloads, multiple users, a public URL. A playlist is a sleeve
of individual jobs, capped by `MAX_PLAYLIST_ITEMS`.

## Troubleshooting

- **yt-dlp fails on age/region-restricted media:** pass a cookies file in a
  future iteration; the error is shown on the job card.
- **The file lands but Navidrome does not see it:** check the admin credentials
  and the `startScan` response in the container logs; the periodic scan still
  catches it.
- **Permission denied on the library:** rerun `deploy/setup-nas.sh`; the music
  directory must be `root:media 2770` and the container must run as `1514:1500`.
- **SoundCloud/Bandcamp quirks:** `yt-dlp` supports them; if a site changes,
  update the binary in the image and rebuild.
