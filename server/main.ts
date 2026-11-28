import { resolve } from 'node:path';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import fastifyStatic from '@fastify/static';
import { openDatabase } from './core/db.js';
import { buildApp } from './app.js';
import { MobileAccess } from './mobile/mobile-access.js';
import { LanServerController } from './mobile/lan-server.js';

const databasePath = process.env.OURHOME_DB ?? 'ourhome.sqlite';
const db = openDatabase(databasePath);
const mobileAccess = new MobileAccess(db);
const lanController = new LanServerController(mobileAccess, ({ address, key, cert }) => {
  const lanApp = buildApp({
    database: db,
    host: address,
    networkAccess: true,
    https: { key, cert },
    mobileAccess,
  });
  return {
    listen: async ({ host, port }) => lanApp.listen({ host, port }),
    close: async () => { await lanApp.close(); },
  };
});
const app = buildApp({ database: db, lanController, mobileAccess });
const host = process.env.HOST ?? '127.0.0.1';
const port = Number(process.env.PORT ?? 3031);

const publicRoot = resolve(fileURLToPath(new URL('.', import.meta.url)), '../public');
if (existsSync(resolve(publicRoot, 'index.html'))) {
  await app.register(fastifyStatic, { root: publicRoot, prefix: '/' });
  app.setNotFoundHandler((request, reply) => {
    if (request.url === '/api' || request.url.startsWith('/api/')) return reply.code(404).send({ error: { code: 'not_found', message: 'Rota não encontrada.' } });
    return reply.sendFile('index.html');
  });
}

app.addHook('onClose', async () => {
  await lanController.stop();
  db.close();
});
await app.listen({ host, port });
