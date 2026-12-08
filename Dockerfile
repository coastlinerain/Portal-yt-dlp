# syntax=docker/dockerfile:1

FROM oven/bun:1.4.4-debian AS build
USER root
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile
COPY . .
RUN bun run build:web

FROM oven/bun:1.4.4-debian
USER root
RUN apt-get update \
  && apt-get install -y --no-install-recommends \
    ca-certificates \
    ffmpeg \
    python3 \
    python3-venv \
  && rm -rf /var/lib/apt/lists/* \
  && python3 -m venv /opt/crate-venv \
  && /opt/crate-venv/bin/pip install --no-cache-dir yt-dlp mutagen

ENV PATH="/opt/crate-venv/bin:${PATH}" \
    HOME=/tmp \
    NODE_ENV=production \
    PORT=8090

WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production
COPY server ./server
COPY scripts ./scripts
COPY --from=build /app/web/dist ./web/dist

USER 1514:1500
EXPOSE 8090

CMD ["bun", "server/src/index.ts"]
