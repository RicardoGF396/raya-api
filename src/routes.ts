import { Router } from 'express';
import { agreementsRouter } from './modules/agreements/agreements.routes.js';
import { attendanceRouter } from './modules/attendance/attendance.routes.js';
import { checkInRouter } from './modules/check-in/check-in.routes.js';
import { expensesRouter } from './modules/expenses/expenses.routes.js';
import { healthRouter } from './modules/health/health.routes.js';
import { importsRouter } from './modules/imports/imports.routes.js';
import { payItemsRouter } from './modules/pay-items/pay-items.routes.js';
import { payrollRouter } from './modules/payroll/payroll.routes.js';
import { peopleRouter } from './modules/people/people.routes.js';
import { positionsRouter } from './modules/positions/positions.routes.js';
import { usageRouter } from './modules/usage/usage.routes.js';

/// Every module mounts here. One router per module, same shape for all of them.
export const apiRouter = Router();

apiRouter.use(healthRouter);
apiRouter.use(usageRouter);
apiRouter.use(importsRouter);
apiRouter.use(peopleRouter);
apiRouter.use(positionsRouter);
apiRouter.use(payrollRouter);
apiRouter.use(attendanceRouter);
apiRouter.use(checkInRouter);
apiRouter.use(expensesRouter);
apiRouter.use(payItemsRouter);
apiRouter.use(agreementsRouter);
