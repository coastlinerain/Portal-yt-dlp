import { createHmac, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Config } from './config';

const SESSION_COOKIE = 'crate_session';
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_FAILURES = 5;

const loginSchema = z.object({ password: z.string().min(1).max(512) });

interface Attempt {
  failures: number;
  resetAt: number;
}

function safeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function sign(value: string, secret: string): string {
  return createHmac('sha256', secret).update(value).digest('base64url');
}

function createSession(secret: string): string {
  const expires = String(Date.now() + SESSION_TTL_MS);
  return `${expires}.${sign(expires, secret)}`;
}

function verifySession(token: string | undefined, secret: string): boolean {
  if (!token) return false;
  const dot = token.indexOf('.');
  if (dot <= 0) return false;

  const expires = token.slice(0, dot);
  const signature = token.slice(dot + 1);
  const expiresAt = Number(expires);
  if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) return false;

  return safeEqual(signature, sign(expires, secret));
}

function cookieOptions(config: Config) {
  return {
    path: '/',
    httpOnly: true,
    sameSite: 'strict' as const,
    secure: config.cookieSecure,
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
  };
}

export interface Auth {
  requireAuth: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
}

export function registerAuth(app: FastifyInstance, config: Config): Auth {
  const attempts = new Map<string, Attempt>();

  function isBlocked(ip: string): boolean {
    const entry = attempts.get(ip);
    if (!entry) return false;
    if (Date.now() > entry.resetAt) {
      attempts.delete(ip);
      return false;
    }
    return entry.failures >= LOGIN_MAX_FAILURES;
  }

  function recordFailure(ip: string): void {
    const now = Date.now();
    const entry = attempts.get(ip);
    if (!entry || now > entry.resetAt) {
      attempts.set(ip, { failures: 1, resetAt: now + LOGIN_WINDOW_MS });
      return;
    }
    entry.failures += 1;
  }

  function isAuthenticated(request: FastifyRequest): boolean {
    if (config.devAuthBypass && config.nodeEnv !== 'production') return true;
    return verifySession(request.cookies[SESSION_COOKIE], config.sessionSecret);
  }

  async function requireAuth(
    request: FastifyRequest,
    reply: FastifyReply,
  ): Promise<void> {
    if (!isAuthenticated(request)) {
      await reply.code(401).send({ error: 'unauthorized' });
    }
  }

  app.post('/api/login', async (request, reply) => {
    if (isBlocked(request.ip)) {
      return reply
        .code(429)
        .send({ error: 'Too many attempts. Wait a few minutes.' });
    }

    const parsed = loginSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Enter the password.' });
    }

    if (!safeEqual(parsed.data.password, config.password)) {
      recordFailure(request.ip);
      return reply.code(401).send({ error: 'That password is not in the staff list.' });
    }

    attempts.delete(request.ip);
    reply.setCookie(SESSION_COOKIE, createSession(config.sessionSecret), cookieOptions(config));
    return { ok: true };
  });

  app.get('/api/me', async (request) => ({
    authenticated: isAuthenticated(request),
  }));

  app.post('/api/logout', async (_request, reply) => {
    reply.clearCookie(SESSION_COOKIE, cookieOptions(config));
    return { ok: true };
  });

  return { requireAuth };
}
