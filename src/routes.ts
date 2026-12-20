import { Router } from 'express';
import { healthRouter } from './modules/health/health.routes.js';
import { importsRouter } from './modules/imports/imports.routes.js';

/// Every module mounts here. One router per module, same shape for all of them.
export const apiRouter = Router();

apiRouter.use(healthRouter);
apiRouter.use(importsRouter);
