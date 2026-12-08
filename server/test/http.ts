import type { FastifyInstance } from 'fastify';

export async function login(
  app: FastifyInstance,
  ip = '10.0.1.1',
): Promise<string> {
  const response = await app.inject({
    method: 'POST',
    url: '/api/login',
    payload: { password: 'test-password' },
    remoteAddress: ip,
  });
  if (response.statusCode !== 200) {
    throw new Error(`login failed: ${response.body}`);
  }
  const cookie = response.cookies.find((entry) => entry.name === 'crate_session');
  if (!cookie) throw new Error('no session cookie');
  return `crate_session=${cookie.value}`;
}
