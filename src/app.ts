import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import fastifyCookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyError, type FastifyInstance } from 'fastify';
import type { Context } from './context.js';
import { AppError } from './errors.js';
import { PROJECT_ROOT } from './paths.js';
import { ownerRoutes } from './routes/owner.js';
import { publicRoutes } from './routes/public.js';
import { deliverPending } from './services/notifications.js';

declare module 'fastify' {
  interface FastifyRequest {
    ownerEmail: string;
  }
}


export async function buildApp(ctx: Context): Promise<FastifyInstance> {
  const { config } = ctx;
  const secure = config.publicUrl.startsWith('https:');
  const app = Fastify({
    trustProxy: config.trustProxy,
    bodyLimit: 64 * 1024,
    logger:
      config.logLevel === 'silent'
        ? false
        : {
            level: config.logLevel,
            // Manage and calendar links contain secrets, so requests are logged by route, not by address.
            serializers: {
              req: (request) => ({ method: request.method, route: request.routeOptions?.url ?? 'unmatched' }),
            },
          },
  });
  app.decorateRequest('ownerEmail', '');
  // JSON only. Without the default text/plain parser, a form on another site cannot post here.
  app.removeContentTypeParser('text/plain');

  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"], // calendar positions and the brand color
        imgSrc: ["'self'", 'data:'],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        frameAncestors: ["'none'"],
        upgradeInsecureRequests: secure ? [] : null,
      },
    },
    strictTransportSecurity: secure,
    referrerPolicy: { policy: 'no-referrer' }, // manage links must not leak to other sites
  });
  await app.register(fastifyCookie);
  if (config.rateLimit) {
    await app.register(rateLimit, {
      max: 300,
      timeWindow: '1 minute',
      errorResponseBuilder: (_request, info) =>
        new AppError(429, 'rate_limited', `Too many requests. Try again in ${info.after}.`),
    });
  }

  // Second line of defence behind the SameSite=Strict cookie.
  const allowedHosts = new Set([new URL(config.publicUrl).host]);
  app.addHook('onRequest', async (request) => {
    const { origin } = request.headers;
    if (request.method === 'GET' || request.method === 'HEAD' || !origin) return;
    const host = URL.canParse(origin) ? new URL(origin).host : '';
    if (host !== request.host && !allowedHosts.has(host)) {
      throw new AppError(403, 'bad_origin', 'This request came from another site.');
    }
  });

  app.setErrorHandler((error: FastifyError | AppError, request, reply) => {
    if (error instanceof AppError) {
      return reply.code(error.status).send({
        error: { code: error.code, message: error.message, details: error.details },
      });
    }
    const status = error.statusCode ?? 500;
    if (status < 500) {
      return reply.code(status).send({ error: { code: 'bad_request', message: error.message } });
    }
    request.log.error({ err: error }, 'request failed');
    return reply.code(500).send({ error: { code: 'internal', message: 'Something went wrong on our side.' } });
  });

  app.addHook('onSend', async (request, reply) => {
    if (request.url.startsWith('/api/')) reply.header('cache-control', 'no-store');
  });

  const deliver = () => {
    deliverPending(ctx).catch((err: unknown) => app.log.error({ err }, 'delivering notifications failed'));
  };

  app.get('/healthz', async (_request, reply) => {
    await ctx.db.query('SELECT 1');
    return reply.header('cache-control', 'no-store').send({ ok: true });
  });
  publicRoutes(app, ctx, deliver);
  ownerRoutes(app, ctx, deliver);

  const root = fileURLToPath(new URL('dist/web/', PROJECT_ROOT));
  const built = existsSync(new URL('dist/web/index.html', PROJECT_ROOT));
  if (built) {
    await app.register(fastifyStatic, {
      root,
      setHeaders: (reply, path) => {
        // Vite puts a content hash in these names, so they never change.
        const hashed = path.includes('/assets/');
        reply.header('cache-control', hashed ? 'public, max-age=31536000, immutable' : 'no-cache');
      },
    });
  }
  app.setNotFoundHandler((request, reply) => {
    const page = ['GET', 'HEAD'].includes(request.method) && !request.url.startsWith('/api/') && !request.url.startsWith('/assets/');
    if (built && page) return reply.sendFile('index.html');
    return reply.code(404).send({ error: { code: 'not_found', message: 'Nothing here.' } });
  });
  return app;
}
