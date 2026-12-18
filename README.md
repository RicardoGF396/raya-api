# raya-api

Backend de **Raya**: nómina semanal de obra. Express 5 + TypeScript sobre PostgreSQL de Supabase,
desplegado en Vercel. Es la única fuente de verdad; `raya-web` nunca toca la base de datos.

La especificación completa — reglas de negocio, modelo de datos y plan de sprints — está en
[`docs/spec.md`](docs/spec.md).

## Requisitos

- Node 22 o superior
- Un proyecto de Supabase (Postgres, Auth y Storage) con el bucket privado `signatures`

## Puesta en marcha

```bash
npm install
cp .env.example .env     # completa las credenciales de Supabase
npm run db:migrate       # crea el esquema
npm run db:seed          # datos ficticios: 3 residentes, 6 obras, 30 trabajadores
npm run dev
```

- API: `http://localhost:3000/api/v1`
- Documentación: `http://localhost:3000/api/docs`
- Estado: `GET /api/v1/health`

## Variables de entorno

| Variable | Para qué |
| --- | --- |
| `DATABASE_URL` | Pooler de Supabase en modo transacción (puerto 6543, `pgbouncer=true`) |
| `DIRECT_URL` | Conexión directa (puerto 5432) que usa Prisma Migrate |
| `SUPABASE_URL` | URL del proyecto |
| `SUPABASE_SERVICE_ROLE_KEY` | Llave privada; solo la usa la API |
| `SUPABASE_JWT_SECRET` | Opcional. Sin ella, los tokens se verifican contra el JWKS del proyecto |
| `SIGNATURES_BUCKET` | Bucket privado de firmas (`signatures`) |
| `CORS_ORIGINS` | Orígenes permitidos, separados por coma |

## Estructura

```
prisma/      esquema, migraciones y semilla
src/
  config/    variables de entorno validadas con Zod
  db/        cliente de Prisma
  core/      sesión, errores, historial, logger, almacenamiento, OpenAPI
  modules/   un módulo por área: ruta -> controlador -> servicio -> repositorio
  i18n/      mensajes de error en español
tests/
```

## Datos reales

Los nombres, teléfonos y sueldos reales **nunca** se suben a este repo. Las pruebas y la demo usan
el script de semilla con datos ficticios.
