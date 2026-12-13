import fs from 'node:fs';
import path from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import { z } from 'zod';
import { registerAuth } from './auth';
import type { Config } from './config';
import { CoverError, fetchCover } from './cover';
import { listJobsByCollection, openDb, type Db, type Job } from './db';
import { jobEvents } from './events';
import { InspectError, inspectLink } from './inspect';
import { HttpError, JobService } from './jobs';
import { resolveInspectUrl } from './urls';
import { Worker, type Runner } from './worker';

export interface AppBundle {
  app: FastifyInstance;
  db: Db;
  jobs: JobService;
  worker: Worker;
}

export async function buildApp(
  config: Config,
  options: { logger?: boolean | object; runner?: Runner } = {},
): Promise<AppBundle> {
  const app = Fastify({
    logger:
      options.logger ??
      { level: config.nodeEnv === 'production' ? 'info' : 'debug' },
    trustProxy: true,
    bodyLimit: 64 * 1024,
  });

  await app.register(cookie);

  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof HttpError) {
      return reply.code(error.statusCode).send({ error: error.message });
    }
    app.log.error(error);
    return reply.code(500).send({ error: 'Something went wrong in the crate.' });
  });

  const db = openDb(config);
  const jobs = new JobService(db, config);
  const worker = new Worker(db, config, options.runner);
  const { requireAuth } = registerAuth(app, config);
  if (config.devAuthBypass) {
    app.log.warn(
      'DEV AUTH BYPASS ON — every request is authenticated. Never use this in production.',
    );
  }

  app.get('/api/health', async () => ({
    ok: true,
    service: 'crate-drop',
    version: '0.1.0',
  }));

  app.get('/api/config', { preHandler: requireAuth }, async () => ({
    allowedHosts: config.allowedHosts,
    formats: ['opus', 'mp3'] as const,
    publicNavidromeUrl: config.publicNavidromeUrl,
  }));

  app.get('/api/jobs', { preHandler: requireAuth }, async () => ({
    jobs: jobs.list(),
  }));

  app.post('/api/jobs', { preHandler: requireAuth }, async (request, reply) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    if (Array.isArray(body.entries)) {
      return reply.code(201).send(jobs.createBatch(body));
    }
    const job = jobs.create(body);
    return reply.code(201).send({ job });
  });

  app.get('/api/jobs/:id', { preHandler: requireAuth }, async (request) => {
    const { id } = request.params as { id: string };
    return { job: jobs.get(id) };
  });

  app.post(
    '/api/jobs/:id/cancel',
    { preHandler: requireAuth },
    async (request) => {
      const { id } = request.params as { id: string };
      const job = worker.cancel(id);
      if (!job) throw new HttpError(404, 'That job does not exist.');
      return { job };
    },
  );

  app.post(
    '/api/collections/:id/cancel',
    { preHandler: requireAuth },
    async (request) => {
      const { id } = request.params as { id: string };
      const rows = listJobsByCollection(db, id);
      if (rows.length === 0) {
        throw new HttpError(404, 'That sleeve does not exist.');
      }

      const changed: Job[] = [];
      for (const row of rows) {
        if (
          row.status === 'queued' ||
          row.status === 'running' ||
          row.status === 'cancelling' ||
          row.status === 'conflict'
        ) {
          const updated = worker.cancel(row.id);
          if (updated) changed.push(updated);
        }
      }
      return { jobs: changed };
    },
  );

  app.post(
    '/api/jobs/:id/retry',
    { preHandler: requireAuth },
    async (request) => {
      const { id } = request.params as { id: string };
      return { job: jobs.retry(id) };
    },
  );

  const resolveSchema = z.object({
    choice: z.enum(['skip', 'replace', 'keep-both']),
  });

  app.post(
    '/api/jobs/:id/resolve',
    { preHandler: requireAuth },
    async (request) => {
      const { id } = request.params as { id: string };
      const parsed = resolveSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new HttpError(400, 'Choose skip, replace or keep both.');
      }
      return { job: await worker.resolveConflict(id, parsed.data.choice) };
    },
  );

  app.post('/api/inspect', { preHandler: requireAuth }, async (request) => {
    const body = (request.body ?? {}) as { url?: unknown };
    const target = resolveInspectUrl(body.url, config.allowedHosts);
    if (!target.ok) throw new HttpError(400, target.error);

    try {
      return await inspectLink(target.value, config);
    } catch (error) {
      if (error instanceof InspectError) throw new HttpError(422, error.message);
      throw error;
    }
  });

  app.get(
    '/api/preview/cover',
    { preHandler: requireAuth },
    async (request, reply) => {
      const { u } = request.query as { u?: string };
      if (!u) return reply.code(404).send({ error: 'not found' });

      try {
        const cover = await fetchCover(u, config);
        return reply
          .header('content-type', cover.contentType)
          .header('cache-control', 'private, max-age=86400')
          .send(Buffer.from(cover.body));
      } catch (error) {
        if (error instanceof CoverError) {
          return reply.code(404).send({ error: 'not found' });
        }
        throw error;
      }
    },
  );

  app.get('/api/events', { preHandler: requireAuth }, (request, reply) => {
    reply.hijack();
    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    reply.raw.write(': connected\n\n');

    const onJob = (job: Job): void => {
      reply.raw.write(`data: ${JSON.stringify(job)}\n\n`);
    };
    jobEvents.on('job', onJob);

    const heartbeat = setInterval(() => {
      reply.raw.write(': ping\n\n');
    }, 15_000);

    const close = (): void => {
      clearInterval(heartbeat);
      jobEvents.off('job', onJob);
    };
    request.raw.on('close', close);
    reply.raw.on('close', close);
  });

  const webDist = path.resolve(process.cwd(), 'web/dist');
  if (fs.existsSync(webDist)) {
    await app.register(fastifyStatic, {
      root: webDist,
      prefix: '/',
    });
  }

  app.setNotFoundHandler((request, reply) => {
    if (request.url.startsWith('/api/')) {
      return reply.code(404).send({ error: 'not found' });
    }
    if (fs.existsSync(path.join(webDist, 'index.html'))) {
      return reply.sendFile('index.html');
    }
    return reply.code(404).send({ error: 'not found' });
  });

  app.addHook('onClose', async () => {
    worker.stop();
    db.close();
  });

  return { app, db, jobs, worker };
}
