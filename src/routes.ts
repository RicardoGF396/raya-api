import { Router } from 'express';
import { attendanceRouter } from './modules/attendance/attendance.routes.js';
import { checkInRouter } from './modules/check-in/check-in.routes.js';
import { healthRouter } from './modules/health/health.routes.js';
import { importsRouter } from './modules/imports/imports.routes.js';
import { payrollRouter } from './modules/payroll/payroll.routes.js';
import { peopleRouter } from './modules/people/people.routes.js';

/// Every module mounts here. One router per module, same shape for all of them.
export const apiRouter = Router();

apiRouter.use(healthRouter);
apiRouter.use(importsRouter);
apiRouter.use(peopleRouter);
apiRouter.use(payrollRouter);
apiRouter.use(attendanceRouter);
apiRouter.use(checkInRouter);
