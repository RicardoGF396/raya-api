/**
 * Fictional seed data. Real names, phone numbers and wages never enter this repo
 * (see docs/spec.md, "Datos reales"): 3 supervisors, 6 sites and 30 workers.
 */
import 'dotenv/config';
import { PrismaClient, type AccessLinkRole } from '@prisma/client';
import { CONNECTION_KEYS, assertDisposable, assertEnvFileHolds, stageFrom } from '../src/config/stage.js';
import { workerKey } from '../src/modules/imports/domain/normalize.js';
import { cutoffFor } from '../src/modules/attendance/domain/cutoff.js';

// Before any connection: the seed writes, so it never runs against production.
assertEnvFileHolds(CONNECTION_KEYS);
assertDisposable(stageFrom(process.env.RAYA_ENV), 'seed the database');
const prisma = new PrismaClient({ datasourceUrl: process.env.DATABASE_URL });

const SUPERVISORS = ['Residente Demo Uno', 'Residente Demo Dos', 'Residente Demo Tres'];

const SITES: Array<{ name: string; address: string; supervisor: number; signatureCapture: boolean }> = [
  { name: 'Obra Demo Norte', address: 'Calle Demo 101', supervisor: 0, signatureCapture: true },
  { name: 'Obra Demo Sur', address: 'Calle Demo 202', supervisor: 0, signatureCapture: false },
  { name: 'Obra Demo Oriente', address: 'Calle Demo 303', supervisor: 1, signatureCapture: true },
  { name: 'Obra Demo Poniente', address: 'Calle Demo 404', supervisor: 1, signatureCapture: false },
  { name: 'Obra Demo Centro', address: 'Calle Demo 505', supervisor: 2, signatureCapture: false },
  { name: 'Obra Demo Hangar', address: 'Calle Demo 606', supervisor: 2, signatureCapture: false },
];

const POSITIONS = ['albanil', 'ayudante', 'oficial', 'velador', 'cabo'] as const;
const WEEKLY_WAGE_CENTS = [180_000, 210_000, 240_000, 265_000, 300_000] as const;

const FIRST_NAMES = ['Juan', 'Pedro', 'Luis', 'Miguel', 'Jorge', 'Raul', 'Hector', 'Mario', 'Omar', 'Ivan'];
const LAST_NAMES = ['Demo', 'Prueba', 'Ejemplo'];

/// Monday of the week that contains `date`, as a UTC date (BR-01).
function mondayOf(date: Date): Date {
  const day = date.getUTCDay();
  const diff = day === 0 ? -6 : 1 - day;
  const monday = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + diff));
  return monday;
}


async function main() {
  const monday = mondayOf(new Date());

  const week = await prisma.week.upsert({
    where: { startsOn: monday },
    update: {},
    create: { startsOn: monday, cutoffAt: cutoffFor(monday.toISOString().slice(0, 10)) },
  });

  const supervisors = [];
  for (const name of SUPERVISORS) {
    supervisors.push(
      await prisma.supervisor.upsert({ where: { name }, update: {}, create: { name } }),
    );
  }

  const sites = [];
  for (const site of SITES) {
    sites.push(
      await prisma.site.upsert({
        where: { name: site.name },
        update: { signatureCapture: site.signatureCapture },
        create: {
          name: site.name,
          address: site.address,
          signatureCapture: site.signatureCapture,
          supervisorId: supervisors[site.supervisor]!.id,
        },
      }),
    );
  }

  for (let i = 0; i < 30; i += 1) {
    const fullName = `${FIRST_NAMES[i % FIRST_NAMES.length]} ${LAST_NAMES[i % LAST_NAMES.length]} ${String(i + 1).padStart(2, '0')}`;
    const worker = await prisma.worker.create({
      data: {
        fullName,
        nameKey: workerKey(fullName),
        alias: i % 7 === 0 ? `El ${FIRST_NAMES[i % FIRST_NAMES.length]}` : null,
      },
    });

    const site = sites[i % sites.length]!;
    const payLine = await prisma.payLine.create({
      data: { workerId: worker.id, position: POSITIONS[i % POSITIONS.length]!, homeSiteId: site.id },
    });

    await prisma.weeklyWage.create({
      data: {
        payLineId: payLine.id,
        amountCents: WEEKLY_WAGE_CENTS[i % WEEKLY_WAGE_CENTS.length]!,
        effectiveWeekId: week.id,
        authorizedBy: 'seed',
        authorizedAt: new Date(),
        reason: 'Seed data',
      },
    });

    // Every fifth worker holds a second paid position in the same site (BR-04).
    if (i % 5 === 0) {
      const second = await prisma.payLine.create({
        data: { workerId: worker.id, position: 'velador', homeSiteId: site.id },
      });
      await prisma.weeklyWage.create({
        data: {
          payLineId: second.id,
          amountCents: 120_000,
          effectiveWeekId: week.id,
          authorizedBy: 'seed',
          authorizedAt: new Date(),
          reason: 'Seed data',
        },
      });
    }
  }

  const roles: AccessLinkRole[] = ['foreman', 'supervisor'];
   
  console.warn(
    `Seeded week ${week.startsOn.toISOString().slice(0, 10)}: ${supervisors.length} supervisors, ${sites.length} sites, 30 workers. Access links (${roles.join('/')}) are created from the app in sprint 3B.`,
  );
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
