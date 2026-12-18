# raya-api

Raya is the weekly construction payroll system that replaces Normis' Excel files.
This repo is the backend: Express 5 on Node 22, PostgreSQL on Supabase through Prisma. It is the
only source of truth — the frontend (`raya-web`) never reads or writes the database.

**Read `docs/spec.md` before starting. Work only on the sprint you are asked to.**

## Commands

```bash
npm install            # install (runs prisma generate)
npm run dev            # local API on http://localhost:3000, docs at /api/docs
npm run lint           # eslint
npm run typecheck      # tsc --noEmit
npm test               # vitest + supertest
npm run db:migrate     # prisma migrate dev (uses DIRECT_URL)
npm run db:deploy      # prisma migrate deploy
npm run db:seed        # fictional seed data
npm run openapi:write  # write openapi.json, then regenerate types in raya-web
```

## Rules

- Money is always an integer number of cents (`*_cents`). Day values are `1`, `0.5` or `0`.
- Payroll maths lives only in `src/modules/payroll/domain/` as pure functions, with tests per rule.
- Real payroll data (names, phones, wages, the original .xlsx files) never enters this repo. Tests
  and demos use the fictional seed.
- Every write records its audit entry (`writeAuditLog`) inside the same transaction — BR-16.
- Code, identifiers, comments, tests and commit messages are in English. User-facing strings are
  Spanish and live only in `src/i18n/error-messages.ts`.
- Each module keeps the same shape: `routes -> controller -> service -> repository`, with Zod
  schemas at the edge. Shared concerns go in `core/`.
- Every route registers its OpenAPI operation (`registerOperation`) so `/api/docs` stays current.
- Responses are `{ data }` or `{ error: { code, message } }`.
- Cite business rules by id in code and tests, e.g. `// BR-05`.

## Glossary (business term -> code)

| Negocio | Código |
| --- | --- |
| Obra | `site` |
| Residente | `supervisor` |
| Encargado | `foreman` |
| Trabajador | `worker` |
| Línea de pago | `pay_line` |
| Sueldo semanal | `weekly_wage` |
| Semana | `week` |
| Asistencia | `attendance` |
| Firma de entrada/salida | `punch` (`in`, `out`) |
| Link de captura | `access_link` |
| Movimiento entre obras | `transfer` |
| Concepto por persona | `pay_item` |
| Ajuste | `adjustment` |
| Gasto | `expense` |
| Folio del gasto | `reference_number` |
| Acuerdo | `agreement` |
| Cierre de semana | `week_closure` |
| Historial | `audit_log` |
| Resumen por residente | `supervisor_summary` |
| Sobre | `pay_envelope` |
| Corte | `cutoff` |
