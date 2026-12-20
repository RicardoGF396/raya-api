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
| | Si la contraseña trae `#`, `@`, `:`, `/` o `?`, hay que escaparla en las dos cadenas |
| `SUPABASE_URL` | URL del proyecto |
| `SUPABASE_SECRET_KEY` | *Secret key* (`sb_secret_…`) de Settings → API Keys. Solo la usa la API |
| `SUPABASE_JWKS_URL` | Opcional. Por omisión, `SUPABASE_URL` + `/auth/v1/.well-known/jwks.json` |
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

## Despliegue en Vercel

Vercel detecta Express solo: busca el archivo que importa `express` en `src/app.ts`, que exporta la
app por omisión, y corre toda la API como una Vercel Function. **No lleva `vercel.json`, ni comando
de build ni directorio de salida configurados a mano**; si alguno se fuerza, el deploy falla con
`No entrypoint found in output directory`.

Lo que sí hay que poner en el proyecto de Vercel son las variables de la tabla de arriba, con
`CORS_ORIGINS` apuntando al dominio de `raya-web`. Las migraciones **no** corren en el build: se
aplican a propósito desde fuera (`npm run db:deploy`), para que un deploy de preview nunca toque la
base de producción.

Para reproducir el build de Vercel antes de desplegar:

```bash
npx vercel@latest build --yes
```

La página de `/api/docs` carga Swagger UI desde un CDN con versión fija y hash de integridad, no
desde `node_modules`: Vercel solo empaqueta los archivos que el punto de entrada importa, así que
los estáticos de `swagger-ui-dist` no llegan a la función y `functions.includeFiles` no alcanza a
la función que construye el preset de Express.

Vale la pena: Vercel compila el punto de entrada con sus propios ajustes de TypeScript, más
estrictos con la interoperabilidad CommonJS que los nuestros, y `npm run typecheck` no lo detecta.
Por eso existe `src/core/security.ts`. GitHub Actions no puede correr ese comando (pide un token),
así que el chequeo real es el build que Vercel hace en cada push y en cada pull request.

## Datos reales

Los nombres, teléfonos y sueldos reales **nunca** se suben a este repo. Las pruebas y la demo usan
el script de semilla con datos ficticios.
