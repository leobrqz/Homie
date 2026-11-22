import { resolve } from 'node:path';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import fastifyStatic from '@fastify/static';
import { buildApp } from './app.js';

const app = buildApp();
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

await app.listen({ host, port });
