# Crate Drop — Implementation Plan

> Execute task by task. Each task ends with a runnable check.

**Goal:** a private portal that queues music links, downloads audio with
`yt-dlp`, tags it, drops it into the shared music library and triggers a
Navidrome scan.

**Tech:** Node 24 + TypeScript + Fastify, SQLite (`better-sqlite3`), Svelte 5 +
Vite, yt-dlp, ffmpeg, mutagen, Docker Compose.

**Spec:** `docs/specs/2026-12-08-crate-drop-design.md`

## Global constraints

- One worker, persistent queue, SSE progress.
- Audio only: `opus` default, `mp3` optional.
- Allowlist: YouTube, SoundCloud, Bandcamp, Mixcloud; HTTPS only.
- No shell; spawn argument arrays.
- App runs as UID 1514, GID 1500 (`media`); library and app data are the only
  writable mounts.
- 1970s record-store UI, not the Workbench palette.
- Tests use a fake `yt-dlp`; never download from the network in tests.

---

### Task 1: Scaffold, config and database

**Files:** `package.json`, `tsconfig*.json`, `server/src/config.ts`,
`server/src/db.ts`, `server/src/index.ts`, `server/test/db.test.ts`,
`web/index.html`, `web/src/main.ts`, `web/vite.config.ts`.

- [ ] Root package with Bun scripts: `dev`, `build`, `test`, `start`.
- [ ] Config from env with zod: port, password, session secret, media dirs,
  Navidrome URL/user/password, public Navidrome URL, allowlist.
- [ ] SQLite schema and migration; WAL; `jobs` table.
- [ ] Fastify `/api/health` returns `{ ok: true }` and version.
- [ ] Test: database creates the table and inserts/reads a job.
- [ ] Check: `bun run test` passes; `bun run dev` serves health.

### Task 2: Auth and session

**Files:** `server/src/auth.ts`, `server/test/auth.test.ts`.

- [ ] `POST /api/login` compares `CRATE_PASSWORD` in constant time.
- [ ] Signed HttpOnly cookie, 7 days, SameSite=Strict; logout clears it.
- [ ] Login rate limit: 5 failures / 15 min / IP.
- [ ] Guard every `/api` route except health/login.
- [ ] Test: wrong password rejected; right password sets cookie; guard rejects
  without cookie.
- [ ] Check: API tests pass.

### Task 3: URL validation and jobs API

**Files:** `server/src/urls.ts`, `server/src/jobs.ts`,
`server/test/urls.test.ts`, `server/test/jobs-api.test.ts`.

- [ ] Allowlist matcher (YouTube, SoundCloud, Bandcamp, Mixcloud), HTTPS only,
  no IPs/localhost/credentials.
- [ ] `POST /api/jobs` with URL and optional artist/album/title/format.
- [ ] `GET /api/jobs` (newest first), `GET /api/jobs/:id`.
- [ ] `POST /api/jobs/:id/cancel`, `POST /api/jobs/:id/retry`.
- [ ] Tests: accepted/rejected URLs; create/list; cancel/retry state changes.
- [ ] Check: API tests pass.

### Task 4: Worker, yt-dlp and progress

**Files:** `server/src/worker.ts`, `server/src/downloader.ts`,
`server/test/worker.test.ts`, `scripts/fake-ytdlp.sh`.

- [ ] Worker polls the oldest queued job, one at a time.
- [ ] Spawn `yt-dlp` with `--no-playlist`, audio extraction, `--newline`,
  JSON progress template, `--print after_move:filepath`.
- [ ] Parse progress into `progress`, `speed`, `eta`; throttle DB writes.
- [ ] Cancel kills the child; failure stores stderr tail and allows retry.
- [ ] Fake `yt-dlp` emits progress and creates a file; test the state machine.
- [ ] Check: worker test passes; a fake job reaches `done`.

### Task 5: Tag, drop and Navidrome scan

**Files:** `server/src/tagger.ts`, `server/src/library.ts`,
`server/src/navidrome.ts`, `scripts/tag.py`, `server/test/drop.test.ts`.

- [ ] Apply optional artist/album/title overrides with mutagen; preserve cover.
- [ ] Sanitize names; dedupe with ` (2)`; move atomically from temp to
  the library root; chmod 660 and keep the setgid directory.
- [ ] Call `startScan` with admin credentials; log failures without failing the
  job.
- [ ] Test: move into a temp library; tags applied; scan URL called (mock).
- [ ] Check: drop test passes.

### Task 6: Svelte UI

**Files:** `web/src/App.svelte`, `Login.svelte`, `Portal.svelte`,
`JobCard.svelte`, `Record.svelte`, `app.css`, `web/src/api.ts`.

- [ ] Login screen, then portal.
- [ ] URL form + optional metadata + opus/mp3; client-side allowlist hints.
- [ ] Crate list with queued/running/filed/failed; spinning record progress;
  cancel/retry; history.
- [ ] SSE updates; graceful polling fallback.
- [ ] 1970s record-store visual system; responsive at 360px; keyboard focus;
  reduced motion.
- [ ] Check: `bun run build` succeeds; UI smoke at 360/1280.

### Task 7: Docker, Compose and NAS deployment

**Files:** `Dockerfile`, `docker-compose.yml`, `.env.example`, `README.md`,
`deploy/caddy.crate-drop.conf`, `deploy/setup-nas.sh`.

- [ ] Multi-stage image with Node 24, yt-dlp, ffmpeg, mutagen; non-root 1514.
- [ ] Compose: `127.0.0.1:8090`, `/DATA/Media:/media`,
  `/DATA/AppData/crate-drop:/data`, `user: "1514:1500"`, caps dropped,
  no-new-privileges, read-only root + tmpfs.
- [ ] Setup script: UID/group, app data, library and temp setgid, Caddy block.
- [ ] README: env, deploy, backup, troubleshooting.
- [ ] Check: `docker build` (if Docker available); healthcheck; `bun run test`
  and `bun run build`.
