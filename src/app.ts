import express from 'express';
import cors from 'cors';
import swaggerUi from 'swagger-ui-express';
import { env, isProduction } from './config/env.js';
import { helmet } from './core/security.js';
import { httpLogger } from './core/logger.js';
import { errorHandler, notFoundHandler } from './core/errors.js';
import { API_PREFIX, buildOpenApiDocument } from './core/openapi.js';
import { apiRouter } from './routes.js';

export function createApp() {
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use(helmet({ contentSecurityPolicy: isProduction ? undefined : false }));
  app.use(
    cors({
      origin: env.CORS_ORIGINS,
      credentials: true,
      allowedHeaders: ['Content-Type', 'Authorization', 'x-access-token'],
    }),
  );
  // Signatures arrive as base64 PNG of at most 50 KB (sprint 3B).
  app.use(express.json({ limit: '1mb' }));
  app.use(httpLogger);

  // Express answers every route on Vercel, so the landing page lives here rather than in public/.
  app.get('/', (_req, res) => {
    res.json({
      data: {
        name: 'Raya API',
        version: '0.1.0',
        api: API_PREFIX,
        docs: '/api/docs',
        health: `${API_PREFIX}/health`,
      },
    });
  });

  app.use(API_PREFIX, apiRouter);

  const openApiDocument = buildOpenApiDocument();
  app.get('/api/openapi.json', (_req, res) => {
    res.json(openApiDocument);
  });
  app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(openApiDocument));

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

export const app = createApp();
export default app;
