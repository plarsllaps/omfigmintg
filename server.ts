import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import middie from '@fastify/middie';
import fastifyStatic from '@fastify/static';
import Fastify from 'fastify';
import { loadPersonaConfigs } from './src/server/config/personas';
import { getDb } from './src/server/db/index';
import { registerApiRoutes } from './src/server/routes/api';
import { GeminiService } from './src/server/services/geminiClient';
import { GeminiKeyPool } from './src/server/services/keyPool';
import { JobScheduler } from './src/server/services/scheduler';
import { YouTubeService } from './src/server/services/youtubeService';

async function bootstrap() {
  loadPersonaConfigs();
  const db = getDb();
  const keyPool = new GeminiKeyPool(db);
  const gemini = new GeminiService(db, keyPool);
  const youtube = new YouTubeService(db);
  const scheduler = new JobScheduler(db, gemini, youtube);

  const app = Fastify({ logger: false });

  registerApiRoutes(app, { db, keyPool, gemini, youtube, scheduler });

  const distDir = path.resolve(process.cwd(), 'dist');
  const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(distDir);

  if (isProd) {
    await app.register(fastifyStatic, {
      root: distDir,
      prefix: '/',
      wildcard: false,
    });
    app.setNotFoundHandler((_req, reply) => {
      return reply.sendFile('index.html');
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    await app.register(middie);
    app.use((req, res, next) => {
      if (req.url && req.url.startsWith('/api/')) {
        return next();
      }
      return vite.middlewares(req, res, next);
    });
  }

  scheduler.start();

  const parsedPort = Number(process.env.PORT || 3000);
  const port = Number.isInteger(parsedPort) && parsedPort > 0 && parsedPort <= 65535 ? parsedPort : 3000;
  await app.listen({ port, host: '0.0.0.0' });
  console.log(`Three Minds studio listening on http://0.0.0.0:${port}`);

  const shutdown = async () => {
    scheduler.stop();
    await app.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

bootstrap().catch((err) => {
  console.error('Fatal startup error:', err);
  process.exit(1);
});
