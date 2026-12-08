import { buildApp } from './app';
import { loadConfig } from './config';

const config = loadConfig();
const { app, worker } = await buildApp(config);

worker.start();

await app.listen({ port: config.port, host: config.host });
app.log.info(`Crate Drop is open on http://${config.host}:${config.port}`);

let closing = false;
async function shutdown(signal: string): Promise<void> {
  if (closing) return;
  closing = true;
  app.log.info(`Closing the crate (${signal})`);
  worker.stop();
  await app.close();
  process.exit(0);
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
