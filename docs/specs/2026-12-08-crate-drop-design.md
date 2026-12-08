# Crate Drop — Design

**Status:** Approved 2026-12-08
**Size:** New project

## Intent

A private web portal on the NAS: paste a link from a music site, queue the
audio, and drop the finished file into the same library that Navidrome indexes
and Soulseek shares. The point is to remove the manual `yt-dlp` → rename → move
→ scan loop without turning the library into a junk drawer.

## Why

I already own the library and share it. Adding music should be one action, not
three tools and a folder path. The portal is the front door to that library;
Navidrome and slskd remain the reading and sharing sides.

## Goals

- One password, one user, LAN/Tailscale only. No public exposure.
- Accept YouTube and a small allowlist of music sites.
- Download audio only; opus by default, mp3 optional per job.
- Persistent queue with progress, history, cancel and retry.
- Optional artist/album/title overrides; good tags and cover art.
- Write the finished file directly into the music library, owned by the media
  group, so Navidrome and slskd see it automatically; keep temporary files
  outside the library on the same filesystem.
- Trigger a Navidrome scan after a successful drop.
- Docker Compose deployment on the NAS, non-root, no privileged mode.
- 1970s record-store interface: warm paper, rust/mustard/avocado, crates and
  sleeves, a record that spins while a job runs.

## Non-goals

- Playlists, channels or feeds. One URL, one track.
- Video downloads or transcoding to lossless.
- Public sign-up, multiple users or roles.
- A full download manager with bandwidth scheduling.
- Rewriting the library or editing existing tracks.

## Constraints

- `yt-dlp` is the download engine. The YouTube Data API cannot provide streams.
- Node/TypeScript server; Svelte 5 + Vite frontend.
- SQLite for jobs; one worker. No broker.
- The media folder is shared; the app runs as a dedicated UID in the `media`
  group and writes with group permissions.
- The NAS runs Docker; Caddy already terminates TLS.
- The app must not depend on exact host paths in code; use env config.

## Architecture

```
Browser (Svelte SPA)
   │  JSON + SSE
   ▼
Fastify API ── SQLite jobs ── Worker ── yt-dlp ── ffmpeg/mutagen
   │                                      │
   │                                      ▼
   └──────── Caddy / Tailscale      media/music library
                                          │
                              Navidrome scan + slskd share
```

- **Server:** Fastify, cookie session, static SPA, SSE for progress.
- **Queue:** `jobs` table; states `queued`, `running`, `done`, `failed`,
  `cancelled`. One worker polls the oldest queued job.
- **Downloader:** spawns `yt-dlp` with an argument array (never a shell) into a
  temp folder on the same filesystem as the library.
- **Tagging:** `yt-dlp` embeds metadata and thumbnail; a small Python/mutagen
  helper applies user overrides and preserves the cover.
- **Drop:** sanitize names, move atomically into the library root, set group
  permissions, then call Navidrome `startScan`.
- **Auth:** single password from env, signed HttpOnly cookie, login rate limit.
- **UI:** Svelte SPA served by Fastify in production; Vite proxy in dev.

## Data model

`jobs`:

| column | type | notes |
|---|---|---|
| id | TEXT PK | uuid |
| url | TEXT | submitted URL |
| host | TEXT | normalized host |
| artist, album, title | TEXT | optional overrides |
| format | TEXT | `opus` or `mp3` |
| status | TEXT | state machine |
| progress | REAL | 0–100 |
| speed, eta | TEXT | display only |
| file_path | TEXT | final path relative to library |
| error | TEXT | last failure |
| attempts | INTEGER | retry count |
| created_at, started_at, finished_at | INTEGER | epoch ms |

## Flow

1. User submits URL and optional metadata.
2. Server validates scheme/host against the allowlist and inserts a queued job.
3. Worker marks it running and spawns `yt-dlp` into `/media/.crate-drop/<id>`.
4. Progress lines update the job and are pushed over SSE.
5. On success: apply tags, sanitize the name, move to the library root, chmod
   group-readable, trigger Navidrome scan, mark done.
6. On failure: keep the error, allow retry; cancel kills the child process.

## Security

- No shell interpolation; `spawn('yt-dlp', args)` only.
- Allowlist hosts; HTTPS only; reject localhost, IPs and credentials in URLs.
- One password, rate-limited login, signed HttpOnly cookie, SameSite=Strict.
- Container runs as UID 1514, group 1500 (media), `no-new-privileges`, all caps
  dropped, read-only root with tmpfs.
- The portal is published only on `127.0.0.1:8090`; Caddy exposes `crate.lan`.
- File size and job time limits; one worker avoids hammering the sources.

## UI

1970s record store, not the Workbench portfolio. Cream paper, ink brown, rust,
mustard and avocado. Rounded display type for the wordmark; typewriter/mono for
metadata. The queue is a crate of sleeves; the running job is a spinning record
with an amber progress arc; finished jobs carry a "FILED" stamp. Mobile-first,
keyboard accessible, reduced-motion respected.

## Deployment

- Docker image: Node 24, yt-dlp, ffmpeg, mutagen; multi-stage build.
- Compose: app on `127.0.0.1:8090`, volumes `/DATA/Media:/media` and
  `/DATA/AppData/crate-drop:/data`, `user: "1514:1500"`.
- Host setup: create `svc-uploader` (1514) in `media`; create the app data dir
  owned by 1514:1514; ensure the library is group-writable/setgid; create
  `.crate-drop`; add the Caddy block.
- Env: `CRATE_PASSWORD`, `CRATE_SESSION_SECRET`, `NAVIDROME_URL`,
  `NAVIDROME_USER`, `NAVIDROME_PASSWORD`, `PUBLIC_NAVIDROME_URL`.

## Acceptance

- [ ] Login works; unauthenticated API calls are rejected.
- [ ] Only allowlisted HTTPS hosts are accepted.
- [ ] A queued job runs one at a time and reports progress.
- [ ] A finished file lands in the music library with tags, cover and group permissions.
- [ ] Navidrome receives `startScan` after the drop.
- [ ] Cancel and retry work; history survives a restart.
- [ ] The UI is usable at 360px and keyboard-only.
- [ ] Docker image builds and the container runs as 1514:1500.
- [ ] No secrets, paths or host details are exposed to the browser.
