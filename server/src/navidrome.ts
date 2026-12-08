import type { Config } from './config';

type Logger = Pick<Console, 'warn' | 'error'>;

export async function startScan(
  config: Config,
  log: Logger = console,
): Promise<void> {
  if (!config.navidromeUser || !config.navidromePassword) {
    return;
  }

  const url = new URL('/rest/startScan', config.navidromeUrl);
  url.search = new URLSearchParams({
    u: config.navidromeUser,
    p: config.navidromePassword,
    v: '1.16.1',
    c: 'crate-drop',
    f: 'json',
  }).toString();

  const response = await fetch(url, {
    signal: AbortSignal.timeout(10_000),
  });

  if (!response.ok) {
    throw new Error(`Navidrome scan returned HTTP ${response.status}.`);
  }

  const body = await response.text();
  if (!body.includes('"status":"ok"')) {
    log.warn(`[crate-drop] Navidrome scan response: ${body.slice(0, 300)}`);
  }
}
