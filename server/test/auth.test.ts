import { afterEach, describe, expect, it } from 'bun:test';
import { buildApp, type AppBundle } from '../src/app';
import { makeTestConfig, removeTestEnv, type TestEnv } from './helpers';

let env: TestEnv;
let bundle: AppBundle;

afterEach(async () => {
  await bundle?.app.close();
  if (env) removeTestEnv(env);
});

async function login(ip = '10.0.0.1'): Promise<string> {
  const response = await bundle.app.inject({
    method: 'POST',
    url: '/api/login',
    payload: { password: 'test-password' },
    remoteAddress: ip,
  });
  expect(response.statusCode).toBe(200);
  const cookie = response.cookies.find((entry) => entry.name === 'crate_session');
  expect(cookie).toBeTruthy();
  return `crate_session=${cookie?.value}`;
}

describe('auth', () => {
  it('rejects the wrong password and protects the API', async () => {
    env = makeTestConfig();
    bundle = await buildApp(env.config, { logger: false });

    const wrong = await bundle.app.inject({
      method: 'POST',
      url: '/api/login',
      payload: { password: 'nope' },
      remoteAddress: '10.0.0.2',
    });
    expect(wrong.statusCode).toBe(401);

    const blocked = await bundle.app.inject({
      method: 'GET',
      url: '/api/jobs',
      remoteAddress: '10.0.0.2',
    });
    expect(blocked.statusCode).toBe(401);
  });

  it('sets a working session cookie', async () => {
    env = makeTestConfig();
    bundle = await buildApp(env.config, { logger: false });
    const cookie = await login('10.0.0.3');

    const jobs = await bundle.app.inject({
      method: 'GET',
      url: '/api/jobs',
      headers: { cookie },
      remoteAddress: '10.0.0.3',
    });
    expect(jobs.statusCode).toBe(200);
    expect(jobs.json()).toEqual({ jobs: [] });

    const me = await bundle.app.inject({
      method: 'GET',
      url: '/api/me',
      headers: { cookie },
      remoteAddress: '10.0.0.3',
    });
    expect(me.json()).toEqual({ authenticated: true });
  });

  it('bypasses login in development when the dev flag is on', async () => {
    env = makeTestConfig({ CRATE_DEV_AUTH_BYPASS: '1' });
    bundle = await buildApp(env.config, { logger: false });

    const jobs = await bundle.app.inject({
      method: 'GET',
      url: '/api/jobs',
      remoteAddress: '10.0.0.4',
    });
    expect(jobs.statusCode).toBe(200);

    const me = await bundle.app.inject({
      method: 'GET',
      url: '/api/me',
      remoteAddress: '10.0.0.4',
    });
    expect(me.json()).toEqual({ authenticated: true });
  });

  it('refuses the dev bypass in production', () => {
    expect(() =>
      makeTestConfig({
        NODE_ENV: 'production',
        CRATE_DEV_AUTH_BYPASS: 'true',
        CRATE_PASSWORD: 'a-long-production-password',
        CRATE_SESSION_SECRET: 'a-long-production-session-secret-value-1234',
      }),
    ).toThrow();
  });

  it('does not honor the bypass on a production config', async () => {
    env = makeTestConfig({ CRATE_DEV_AUTH_BYPASS: '1' });
    bundle = await buildApp(
      { ...env.config, nodeEnv: 'production' },
      { logger: false },
    );

    const jobs = await bundle.app.inject({
      method: 'GET',
      url: '/api/jobs',
      remoteAddress: '10.0.0.5',
    });
    expect(jobs.statusCode).toBe(401);

    const me = await bundle.app.inject({
      method: 'GET',
      url: '/api/me',
      remoteAddress: '10.0.0.5',
    });
    expect(me.json()).toEqual({ authenticated: false });
  });
});
