import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * BR-03 against a real PostgreSQL: two saves for the same person on the same day, one per site,
 * sent at the same moment. Exactly one may win.
 *
 * Without the row lock this is a genuine race — each transaction reads the other site's day
 * before the other has written it, both see a total of 1, and both commit. Stubs cannot show that,
 * which is why this test needs a database and why it is skipped unless asked for:
 *
 *   docker run --rm -d --name raya-pg -e POSTGRES_PASSWORD=raya -p 54329:5432 postgres:17
 *   export DATABASE_URL=postgresql://postgres:raya@localhost:54329/postgres DIRECT_URL=$DATABASE_URL
 *   npx prisma migrate deploy && npm run test:db
 *
 * It refuses to run against anything but localhost. The project's own database is the client's
 * production instance, and this test writes and deletes rows.
 */

const enabled = process.env.RAYA_DB_TEST === '1';
const url = process.env.DATABASE_URL ?? '';
const local = /@(localhost|127\.0\.0\.1|\[::1\])(:\d+)?\//.test(url);
if (enabled && !local) {
  throw new Error('attendance-concurrency.test.ts only runs against a local database (DATABASE_URL on localhost).');
}

describe.runIf(enabled)('BR-03 under concurrency (real database)', async () => {
  const { prisma } = await import('../src/db/prisma.js');
  const { saveAttendance } = await import('../src/modules/attendance/attendance.service.js');

  const tag = `concurrency-${Date.now()}`;
  const ids = { week: '', siteA: '', siteB: '', worker: '', line: '' };
  const DAYS = ['2099-01-05', '2099-01-06', '2099-01-07', '2099-01-08', '2099-01-09'];

  beforeAll(async () => {
    const week = await prisma.week.create({
      data: { startsOn: new Date('2099-01-05T00:00:00.000Z'), cutoffAt: new Date('2099-01-09T18:00:00.000Z') },
    });
    const siteA = await prisma.site.create({ data: { name: `${tag} A` } });
    const siteB = await prisma.site.create({ data: { name: `${tag} B` } });
    const worker = await prisma.worker.create({ data: { fullName: tag, nameKey: tag.toUpperCase() } });
    const line = await prisma.payLine.create({ data: { workerId: worker.id, position: 'Albañil', homeSiteId: siteA.id } });
    Object.assign(ids, { week: week.id, siteA: siteA.id, siteB: siteB.id, worker: worker.id, line: line.id });
  });

  afterAll(async () => {
    await prisma.auditLog.deleteMany({ where: { tableName: 'attendance', reason: 'Captura en la matriz de asistencia', userId: tag } });
    await prisma.attendance.deleteMany({ where: { weekId: ids.week } });
    await prisma.payLine.deleteMany({ where: { id: ids.line } });
    await prisma.worker.deleteMany({ where: { id: ids.worker } });
    await prisma.site.deleteMany({ where: { id: { in: [ids.siteA, ids.siteB] } } });
    await prisma.week.deleteMany({ where: { id: ids.week } });
    await prisma.$disconnect();
  });

  it('lets exactly one of two simultaneous whole days at two sites through, every time', async () => {
    for (const date of DAYS) {
      const save = (siteId: string) =>
        saveAttendance(ids.week, [{ payLineId: ids.line, date, siteId, value: 1 }], { userId: tag });

      const outcomes = await Promise.allSettled([save(ids.siteA), save(ids.siteB)]);

      expect(outcomes.filter((outcome) => outcome.status === 'fulfilled')).toHaveLength(1);
      const rejected = outcomes.find((outcome) => outcome.status === 'rejected') as PromiseRejectedResult;
      expect(rejected.reason).toMatchObject({ code: 'day_value_exceeded' });

      const total = await prisma.attendance.aggregate({
        where: { payLineId: ids.line, date: new Date(`${date}T00:00:00.000Z`) },
        _sum: { value: true },
      });
      expect(Number(total._sum.value)).toBe(1);
    }
  });
});
