# Ambiente de pruebas (staging)

Staging es una copia de Raya con **datos ficticios** para probar sin miedo: cerrar semanas, borrar
todo, capturar firmas. Tiene su propia base de datos y sus propios usuarios; nada de lo que pase
ahí toca la nómina real.

| | Producción | Staging |
| --- | --- | --- |
| Base de datos | Proyecto de Supabase de producción | Proyecto de Supabase **aparte** (`raya-staging`) |
| API | https://raya-api-woad.vercel.app | Proyecto de Vercel `raya-api-staging` |
| Web | https://raya-web-mocha.vercel.app | Proyecto de Vercel `raya-web-staging` |
| Rama de Git | `main` | `staging` |
| Usuarios | Los reales | Los que crees en el proyecto de staging |
| Se distingue por | Nada | Aviso "Ambiente de pruebas · los datos no son reales" y `[Pruebas]` en la pestaña |

## Cómo se protege producción

- **`RAYA_ENV` dice qué datos son.** `production` (o sin definir), `staging` o `development`. Sin
  definir cuenta como producción: si nadie dice lo contrario, los datos son reales.
- **El seed y el borrado se niegan en producción.** `db:seed` y `db:reset:staging` se detienen
  antes de conectarse si `RAYA_ENV` no es `staging` o `development`.
- **Un archivo de staging incompleto no arranca.** Prisma lee `.env` por su cuenta, y `.env` es
  producción: si a `.env.staging` le faltara una línea, la tomaría de ahí sin avisar. Por eso los
  comandos `:staging` (API, migraciones, seed) y `npm run dev:staging` (web) revisan que el archivo
  tenga todas sus líneas y se niegan si falta una.
- **El aviso sigue a los datos.** La web pregunta a la API qué base sirve (`GET /health` →
  `stage`) y muestra el aviso si no es producción, sin importar cómo se construyó la web.

## Crearlo, una sola vez

Los pasos marcados **(tú)** son los que manejan cuentas o llaves; Claude no los hace.

1. **(tú) Proyecto de Supabase.** Crea un proyecto nuevo, `raya-staging`, en el plan gratuito y en
   la misma región que producción.
   - Storage → crea un bucket **privado** llamado `signatures`.
   - Authentication → Users → crea tu usuario de pruebas, con una contraseña distinta a la de
     producción.
2. **(tú) Archivos locales.** Copia las plantillas y llénalas con los valores **del proyecto de
   staging**:
   - `raya-api/.env.staging` desde `raya-api/.env.staging.example` (Connect → las dos URLs;
     Settings → API Keys → URL y secret key). `ACCESS_LINK_KEY` es opcional; si la pones, que sea
     una nueva (`openssl rand -base64 32`).
   - `raya-web/.env.staging` desde `raya-web/.env.staging.example` (URL y publishable key).
3. **Tablas y datos ficticios:**
   ```bash
   npm run db:deploy:staging   # aplica las migraciones a la base de staging
   npm run db:seed:staging     # 3 residentes, 6 obras, 30 trabajadores, todos ficticios
   ```
4. **Rama `staging`** en los dos repos, creada desde `main` y subida a GitHub.
5. **Proyectos de Vercel** `raya-api-staging` y `raya-web-staging`, conectados a los mismos repos y
   con `staging` como rama de producción, para que tengan una dirección fija y pública (los
   previews de Vercel piden iniciar sesión en Vercel, y la web no podría llamar a la API).
   - Variables sin secretos (las puede poner Claude): `RAYA_ENV=staging`, `SIGNATURES_BUCKET`,
     `SUPABASE_PLAN`, `CORS_ORIGINS` con la dirección de `raya-web-staging`, y en la web
     `VITE_API_URL` con la de `raya-api-staging`.
   - **(tú)** Variables con llaves: `DATABASE_URL`, `DIRECT_URL`, `SUPABASE_URL`,
     `SUPABASE_SECRET_KEY`, `ACCESS_LINK_KEY` en la API; `VITE_SUPABASE_URL` y
     `VITE_SUPABASE_PUBLISHABLE_KEY` en la web. Siempre las de staging.

## Usarlo

- **En tu computadora contra staging:**
  ```bash
  cd raya-api && npm run dev:staging
  cd raya-web && npm run dev:staging
  ```
- **En línea:** sube cambios a la rama `staging`; Vercel despliega los dos proyectos de staging.
  Cuando algo está probado ahí, pasa a `main` (producción).
- **Empezar de cero:** `npm run db:reset:staging` vacía todas las tablas de la app, reinicia los
  folios y vuelve a cargar los datos ficticios. No toca los usuarios ni producción. Las firmas que
  queden en Storage ya no las apunta nada; puedes vaciar el bucket desde Supabase si quieres.
- **Migraciones nuevas:** primero `npm run db:deploy:staging`, se prueba, y después producción con
  `npm run db:deploy`.

## Recomendación

Que el `.env` de tu computadora apunte a staging y no a producción. Hoy apunta a producción, así
que cualquier prueba local cambia datos reales. Con staging listo, guarda los valores de
producción aparte (por ejemplo en tu gestor de contraseñas) y usa `.env` solo para staging o
desarrollo.
