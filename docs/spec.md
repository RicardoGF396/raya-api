# Raya: requerimientos de desarrollo por sprints

> Fuente única de verdad del proyecto. Exportado de "Raya requerimientos de desarrollo por sprints V2" (Dec 18, 2026 · Ricardo González Flores).
> Si una regla cambia, se actualiza **primero** este documento y después el código.

Especificación para construir Raya con Claude Code, un sprint a la vez, en dos repos: `raya-api` (backend) y `raya-web` (frontend). Se basa en el MVP aprobado, las nóminas reales de la semana del 14 al 20 de diciembre de 2026 y el audio de Normis del 17 de diciembre.

---

## Lo que muestra el Excel actual

Hay un archivo por residente, con una pestaña por obra y una hoja **Resumen** con el total de cada obra. Normis imprime esa hoja y la usan los demás, así que el sistema debe reproducirla. Miguel y Mauricio tienen los archivos más ordenados y sirven de referencia.

### Cómo calculan hoy

- Sueldo diario = sueldo semanal ÷ 5.5.
- Lunes a viernes valen 1; el sábado vale 0.5; el domingo, 0. Una semana completa suma 5.5 días.
- Total a pagar = sueldo diario × días trabajados.
- Gastos, gasolina, apoyos de pasaje, bonos, reposiciones y faltantes se anotan bajo los trabajadores de cada obra y entran en su total.
- Algunas obras tienen una pestaña aparte de "Extras" con montos fijos por persona.
- Hay columnas de horas extra, pero esta semana casi no se usaron.

### Casos que el sistema debe aceptar

- Una persona con dos puestos en la misma obra, por ejemplo ayudante y velador, cobra ambos sueldos.
- Un residente aparece con sueldo en varias de sus obras. Falta confirmar si eso es correcto (ver preguntas abiertas).
- Dos residentes comparten un archivo.

### Errores encontrados en esta semana

| Archivo | Error | Efecto |
| --- | --- | --- |
| José Luis | El resumen suma dos veces las pestañas de Plaza Insurgentes, en las filas "Insurgentes" y "Plaza Insurgentes" | El total se infla unos $167,000 |
| Pepe y Marco | En Carpinteros, Hangar apunta al total de Casa Sra. Mónica | Se pierden $1,210 de Hangar y Mónica cuenta dos veces: unos $6,400 de más |
| José Luis y Miguel | Hay trabajadores escritos debajo de la fila de TOTAL | No entran en la suma; hay que confirmar si es intencional |
| Carpinteros y Hangar | El encabezado dice semana del 7 al 13 de diciembre | Riesgo de confundir semanas |
| Varios | Los totales tienen centavos sin redondear, por ejemplo $2,127.27 | Hay que definir cómo se arma el sobre |

Estos errores son el mejor argumento para la demo: el sistema los evita por diseño. Conviene confirmarlos con Normis antes de mostrarlos.

**Pedido nuevo del audio:** en el resumen de cada residente debe haber un apartado de **acuerdos**. Son gastos que no son de la obra, como la reparación de una moto, pero que el residente pactó con el ingeniero. El ingeniero los ve y decide si se pagan.

---

## Arquitectura

Son dos repos en Vercel y una base de datos en Supabase. El backend es la única fuente de verdad: el frontend nunca lee ni escribe la base directamente. Es el stack Node + PostgreSQL que piden las empresas, organizado para sumar módulos después.

| | `raya-api` (backend) | `raya-web` (frontend) |
| --- | --- | --- |
| Lenguaje | Node 22 y TypeScript | React, Vite y TypeScript |
| Framework | Express 5 | `rgf-ds` (design system propio: shadcn/ui sobre Base UI), Tailwind CSS v4, React Router y TanStack Query |
| Base de datos | PostgreSQL de Supabase, con Prisma ORM y Prisma Migrate | No accede |
| Validación | Zod en cada ruta | Zod con react-hook-form en los formularios |
| Sesión | Verifica el JWT de Supabase Auth para administración y el token del link para la captura en obra | Normis inicia sesión con Supabase Auth; encargados y residentes entran con su link |
| Pantallas | — | Administración en computadora y captura en obra en celular |
| Firmas | Las guarda en Supabase Storage y entrega URLs firmadas para verlas | Las captura con signature_pad |
| Documentación | OpenAPI generado desde los esquemas de Zod, con Swagger UI | Tipos generados con openapi-typescript |
| Pruebas | Vitest y Supertest | Vitest y Playwright |
| Errores y logs | Manejador central de errores y pino | Mensajes claros en pantalla |
| Despliegue | Vercel, con Express como Vercel Function | Vercel |

### Estructura de `raya-api`

```
prisma/
  schema.prisma
  migrations/
  seed.ts
src/
  app.ts              Express app
  server.ts           local entry point
  config/             env vars validated with Zod
  db/                 Prisma client
  core/               auth, errors, audit log, validation, storage
  modules/
    staff/            routes, controller, service, repository, schemas
    attendance/
    check-in/         on-site capture with signatures
    payroll/          includes domain/, the pure calculation
    expenses/
    reports/
    imports/
tests/
```

Cada módulo sigue la misma forma: ruta → controlador → servicio → repositorio. Un módulo futuro, como reportes de obra o inventario, es otra carpeta en `modules/` que reutiliza `core/`.

### Notas de Vercel y Supabase

- La API se conecta por el pooler de Supabase en modo transacción (puerto 6543) con `pgbouncer=true` en `DATABASE_URL`; las migraciones usan una `DIRECT_URL` al puerto 5432, porque cada función serverless abre sus propias conexiones.
- Las firmas pasan por la API: pesan pocos KB, muy por debajo del límite de tamaño de las peticiones de Vercel.
- RLS queda activado y sin políticas públicas: la llave pública de Supabase no puede leer datos. Solo la API entra, con su conexión privada.
- Las variables de entorno llevan los nombres que da el panel de Supabase: `SUPABASE_URL`, `SUPABASE_SECRET_KEY` y `SUPABASE_JWKS_URL` en el backend; `VITE_SUPABASE_URL` y `VITE_SUPABASE_PUBLISHABLE_KEY` en el frontend. La sesión se verifica contra el JWKS del proyecto, que firma con llaves asimétricas.
- Si un día se pasa a AWS, Express corre en Lambda o en un contenedor, y la base se mueve a RDS con `pg_dump`.

### Design system

La interfaz se arma con [`rgf-ds`](https://rgf-design-system.vercel.app), el design system propio
(componentes shadcn/ui sobre Base UI, con Tailwind CSS v4). Raya no reimplementa componentes que ya
existen ahí. **Los errores y huecos del design system se corrigen en el design system**
([`rgf-design-system`](https://github.com/RicardoGF396/rgf-design-system), `packages/ui`) y se
publican, no se parchean dentro de Raya; cuando un parche local es inevitable, queda marcado con
`// TODO(rgf-ds):` y anotado en `raya-web/docs/design-system.md`.

### Captura en obra

Encargados y residentes registran la asistencia desde su celular, con firma de entrada y de salida, como en la libreta. No se guarda ninguna foto. Si no hay señal, se usa la hoja de papel como respaldo.

1. Normis crea un link por persona, eligiéndola de los catálogos: el encargado cobra raya, así que se elige de los trabajadores de la obra, y su link da acceso a la obra donde trabaja; el residente se elige de Residentes, y su link da acceso a todas sus obras. Las obras de un link no se guardan: salen de la obra del encargado y de las obras asignadas al residente, así que si alguien se mueve o se le asigna otra obra, su link lo sigue. Cada persona tiene a lo más un link activo.
2. El link abre la captura del día sin contraseña. No muestra sueldos ni otras obras, y Normis puede desactivarlo en cualquier momento.
3. Al llegar, se elige a la persona, firma en la pantalla y queda la hora de entrada.
4. Al salir, firma otra vez y queda la hora de salida.
5. El celular solo registra a quien está en la lista de la obra ese día (por su obra y sus movimientos). Si llega alguien que no está, el administrador registra el movimiento o lo agrega antes de que firme; mientras, se anota en papel.
6. Cada firma guarda quién capturó, desde qué link, la hora del servidor y el dispositivo.

Las firmas se guardan como imágenes PNG de pocos KB en el bucket privado `signatures`. Los días que se registren en papel, Normis los captura a mano y quedan con `source = paper`.

**Datos reales:** el Excel tiene nombres y teléfonos. Nunca se suben a ningún repo; las pruebas y la demo usan datos ficticios del script de semilla.

---

## Idioma del código

Todo el código va en inglés: nombres de tablas, columnas, valores de enums, rutas, variables, funciones, archivos, carpetas, pruebas, comentarios y commits. Los textos que ve el usuario van en español, escritos donde se usan. El sistema es sólo en español y no va a tener otro idioma, así que no hay catálogo de traducción: un archivo de mensajes sería una capa de indirección que nunca cobra lo que promete. La excepción es la API, donde los mensajes de error viven juntos en `src/i18n/error-messages.ts` porque cada uno pertenece a un código de error y el código es parte del contrato.

| Término del negocio | Nombre en el código |
| --- | --- |
| Obra | `site` |
| Residente | `supervisor` |
| Encargado | `foreman` |
| Trabajador | `worker` |
| Línea de pago (un puesto pagado) | `pay_line` |
| Sueldo semanal | `weekly_wage` |
| Semana | `week` |
| Asistencia | `attendance` |
| Firma de entrada o salida | `punch` (`in`, `out`) |
| Link de captura | `access_link` |
| Movimiento entre obras | `transfer` |
| Concepto por persona (apoyo, bono, reposición, faltante, extra) | `pay_item` (`transport_allowance`, `bonus`, `back_pay`, `shortage`, `extra`) |
| Ajuste de una semana a otra | `adjustment` |
| Gasto | `expense` |
| Folio del gasto | `reference_number` |
| Acuerdo con el ingeniero | `agreement` |
| Cierre de semana | `week_closure` |
| Historial | `audit_log` |
| Resumen por residente | `supervisor_summary` |
| Sobre | `pay_envelope` |
| Corte | `cutoff` |

Los montos llevan el sufijo `_cents` y son enteros. Los identificadores de reglas usan el prefijo BR (business rule), por ejemplo `BR-02`, para citarlos en pruebas y comentarios.

---

## Reglas de negocio

Cada regla tiene un identificador para citarla en el código y las pruebas. Las marcadas *(supuesto)* se cambian si Normis responde otra cosa.

| ID | Regla |
| --- | --- |
| BR-01 | La semana va de lunes a domingo. Lunes a viernes valen 1, sábado 0.5 y domingo 0. |
| BR-02 | Sueldo diario = sueldo semanal ÷ 5.5. Pago = sueldo diario × días trabajados + extras + conceptos. |
| BR-03 | Cada día se marca como 1, 0.5 o 0. Una persona no puede pasar de 1 en un mismo día y puesto, aunque esté en dos obras. |
| BR-04 | Una persona se registra una sola vez. Puede tener varios puestos pagados (líneas de pago); cada línea tiene su sueldo. |
| BR-05 | Si una persona cambia de obra, conserva su sueldo y su línea de pago. Cada día se carga a la obra donde estuvo. |
| BR-06 | El sueldo solo cambia con registro de quién lo autorizó, la fecha y la semana desde la que aplica. Sin eso se usa el anterior. |
| BR-07 | Corte el viernes a las 12:00, hora del centro de México (`America/Mexico_City`) *(supuesto)*. Lo que llegue después se registra en la semana siguiente y queda marcado como tardío. |
| BR-08 | Al cierre el sábado se da por trabajado. Si el lunes se confirma una falta, se descuentan 0.5 días en la semana siguiente como ajuste. |
| BR-09 | Una semana cerrada no se edita. Las correcciones entran como ajustes en la siguiente. |
| BR-10 | Conceptos por persona: apoyo de pasaje, bono, reposición, faltante (resta) y extra. Llevan monto, obra y motivo. |
| BR-11 | Gastos de obra: material, herramienta, pipa de agua, limpieza, gasolina, flete, reparación u otro. Cada gasto recibe un folio consecutivo que se escribe en el ticket de papel. No se guarda foto. |
| BR-12 | Forma de pago de un gasto: reembolso en efectivo, vale de gasolina en efectivo o pagado por la empresa. |
| BR-13 | Costo de la obra = nómina de sus días + conceptos + gastos. Efectivo = nómina + conceptos + gastos en efectivo. |
| BR-14 | Los acuerdos (gastos ajenos a la obra pactados con el ingeniero) no suman a ninguna obra. Se muestran aparte en el resumen del residente como pendientes, autorizados o rechazados; solo los autorizados se pagan. |
| BR-15 | Todo se guarda en centavos. El sobre se redondea al peso más cercano *(supuesto)*. |
| BR-16 | Toda alta, cambio o borrado guarda quién, cuándo, valor anterior, valor nuevo y motivo. |
| BR-17 | En obras con captura en celular, un día cuenta con firma de entrada y de salida. Si la jornada dura menos de 5 horas, se propone medio día *(supuesto)*. |
| BR-18 | Un día con entrada y sin salida queda pendiente; Normis lo resuelve antes del cierre. |
| BR-19 | Si Normis corrige un día firmado, se conserva la firma original y el motivo queda en el historial. |
| BR-20 | En obras que siguen en papel, Normis captura cada día a mano. La semana abre vacía: un día sin capturar no cuenta, y no se llena nada por omisión para que nadie confunda un día supuesto con uno capturado. |

### Ejemplo de referencia para las pruebas

Juan gana $2,400 por semana; su día vale $436.36. Trabaja el lunes en la obra 1 y de martes a sábado en la obra 2.

| Concepto | Días | Monto |
| --- | --- | --- |
| Costo para la obra 1 | 1 | $436.36 |
| Costo para la obra 2 | 4.5 | $1,963.64 |
| **Sobre de Juan** | 5.5 | **$2,400.00** |

Si el lunes se confirma que faltó el sábado, su siguiente sobre lleva un descuento de $218.18.

---

## Modelo de datos

Tablas en Postgres, definidas en `raya-api/prisma/schema.prisma` y migradas con Prisma Migrate. Los montos son enteros en centavos; los días, decimales con un dígito.

| Tabla | Campos principales | Notas |
| --- | --- | --- |
| `supervisors` | id, name, active | Un archivo puede tener dos residentes |
| `sites` | id, name, address, supervisor_id, signature_capture, active | `signature_capture` indica si la obra usa captura en celular |
| `workers` | id, full_name, alias, active, contract_received | Búsqueda sin acentos ni mayúsculas |
| `pay_lines` | id, worker_id, position, home_site_id, active | Una por puesto pagado (BR-04) |
| `weekly_wages` | id, pay_line_id, amount_cents, effective_week_id, authorized_by, authorized_at, reason | Nunca se edita: se agrega uno nuevo (BR-06) |
| `weeks` | id, starts_on, cutoff_at, status (`open`, `closed`) | Una fila por semana |
| `attendance` | id, week_id, pay_line_id, date, site_id, value, overtime_hours, overtime_cents, source (`signature`, `manual`, `paper`) | Única por línea, fecha y obra |
| `access_links` | id, role (`foreman`, `supervisor`), worker_id, supervisor_id, token_hash, token_ciphertext, active, last_used_at | Un link por persona: el de encargado apunta a su trabajador y el de residente a su residente, nunca a los dos; a lo más uno activo por persona. Sus obras se calculan: la obra del encargado o las del residente, con captura en celular. El token nunca se guarda en claro: su hash sirve para encontrarlo y una copia cifrada con `ACCESS_LINK_KEY` (solo en la API) para volver a verlo |
| `punches` | id, pay_line_id, site_id, date, type (`in`, `out`), server_time, signature_path, access_link_id, device | Firmas de entrada y salida (BR-17) |
| `transfers` | id, pay_line_id, from_site_id, to_site_id, effective_date, reason | Mueve los días siguientes |
| `pay_items` | id, week_id, pay_line_id, site_id, type, amount_cents, reason, cancelled_at, cancel_reason | BR-10; el monto se guarda positivo y el faltante resta al calcular |
| `expenses` | id, week_id, site_id, reference_number, category, description, amount_cents, paid_by, payment_method, status, is_late, cancelled_at, cancel_reason | Folio `G-0001` de una secuencia de Postgres: único, consecutivo y nunca reutilizado (BR-11) |
| `agreements` | id, week_id, supervisor_id, description, amount_cents, beneficiary, status (`pending`, `approved`, `rejected`), decided_by, decided_at, cancelled_at, cancel_reason | BR-14 |
| `adjustments` | id, pay_line_id, site_id, source_week_id, target_week_id, kind (falta del sábado o corrección), days, amount_cents, reason. Una falta del sábado se descuenta una sola vez por línea y semana | BR-08 y BR-09 |
| `week_closures` | id, week_id, closed_at, snapshot (jsonb) | Copia fija de todos los montos al cerrar |
| `audit_log` | id, table_name, record_id, action, before, after, reason, user_id, created_at | Lo escribe el servicio de historial en la misma transacción (BR-16) |

**Valores de enums:** `expense_category` = `material`, `tool`, `water_truck`, `cleaning`, `fuel`, `freight`, `repair`, `other`. `payment_method` = `cash_reimbursement`, `fuel_voucher`, `company_paid`. `expense_status` = `pending`, `reviewed`.

**Vistas** (solo lectura, calculadas en el backend):

- `v_week_matrix`: persona × día por obra, para la pantalla de asistencia.
- `v_pay_line_totals`: días, sueldo diario, extras, conceptos, ajustes y total por línea de pago.
- `v_site_totals`: nómina, conceptos, gastos, costo total y efectivo por obra.
- `v_supervisor_summary`: obras del residente con su total, acuerdos y total general.
- `v_alerts`: duplicados, personas en dos obras el mismo día, gastos sin revisar, semanas sin captura y días con entrada sin salida.

---

## API del backend

La API es una app de Express bajo `/api/v1`. Todas las rutas exigen sesión, salvo las de captura, que usan el token del link, validan la entrada con Zod y responden `{ data }` o `{ error: { code, message } }`. La documentación queda en `/api/docs`.

| Método y ruta | Qué hace | Regla o sprint |
| --- | --- | --- |
| `GET /health` | Revisa que la API y la base respondan | Sprint 0 |
| `GET /usage` | Espacio usado de la base y de los archivos frente a los límites del plan de Supabase (`SUPABASE_PLAN`) | Operación |
| `POST /imports/excel` | Lee un .xlsx o .xlsm, detecta residente, obras, personas y sueldos, y devuelve una vista previa con dudas | Sprint 1 |
| `POST /imports/confirm` | Guarda la importación revisada | Sprint 1 |
| `GET /workers?page=&q=&status=&siteId=&supervisorId=&missingWage=` | Lista de trabajadores por páginas, filtrada en el servidor, para la tabla de Trabajadores | BR-06 |
| `PATCH /supervisors/:id` | Cambia el nombre (único) o da de alta/baja a un residente, desde su celda | BR-16 |
| `PATCH /workers/:id` | Cambia nombre, contrato o alta/baja desde la tabla; puesto, obra y sueldo no (BR-05, BR-06) | BR-04, BR-16 |
| `GET /positions` | Catálogo de puestos para el selector, con cuántas personas tiene cada uno | — |
| `POST /positions` | Crea un puesto; "albanil" y "Albañil" son el mismo y se rechaza el repetido | BR-16 |
| `PATCH /positions/:id` | Renombra un puesto aquí y en cada línea de pago que lo tiene, en una transacción | BR-04, BR-16 |
| `DELETE /positions/:id` | Elimina un puesto solo si ninguna línea de pago lo tiene, activa o no | BR-16 |
| `GET /workers/search?q=` | Búsqueda por nombre con obra actual, puesto, sueldo y residente | Sprint 2 |
| `POST /transfers` | Cambia de obra una línea de pago desde una fecha | BR-05 |
| `POST /weekly-wages` | Registra un sueldo nuevo con su autorización | BR-06 |
| `GET /weeks?date=` | La semana de una fecha si ya está abierta; leer nunca abre una | BR-01 |
| `POST /weeks` | Abre la semana de una fecha; si ya existe, la devuelve. Abre vacía, sin días por omisión | BR-01, BR-20 |
| `GET /weeks/:id/attendance?siteId=` | La matriz de una obra: personas, días, extras y los días que pasaron en otra obra | BR-05 |
| `POST /weeks/:id/attendance` | Guarda cambios de la matriz por lote | BR-03 |
| `GET /weeks/:id/progress?supervisorId=` | Avance por obra: gente, firmas sin salida, conflictos, sin sueldo y si ya se revisó | BR-03, BR-06, BR-18 |
| `POST /weeks/:id/sites/:siteId/review` | Marca la asistencia de una obra como revisada; deja de contar si algo cambia después | BR-09, BR-16 |
| `DELETE /weeks/:id/sites/:siteId/review` | Quita la marca; la obra vuelve a pendientes | BR-09, BR-16 |
| `GET /access-links` | Lista de links con sus obras y su último uso | Sprint 3B |
| `POST /access-links` | Crea el link de un encargado (un trabajador de una obra con captura en celular) o de un residente (del catálogo) | Sprint 3B |
| `GET /access-links/:id/token` | Vuelve a mostrar un link activo guardado cifrado; los anteriores al cifrado se regeneran | Sprint 3B |
| `POST /access-links/:id/regenerate` | Da al link una dirección nueva; la anterior deja de funcionar | Sprint 3B, BR-16 |
| `POST /access-links/:id/deactivate` | Desactiva un link | Sprint 3B |
| `GET /check-in/today` | Con el token del link: obras y lista del día con su estado | Sprint 3B |
| `POST /check-in/punch-in` | Guarda la firma y la hora de entrada | BR-17 |
| `POST /check-in/punch-out` | Guarda la firma y la hora de salida, y calcula el día | BR-17 |
| `GET /punches/:id/signature` | URL firmada de 5 minutos para ver una firma desde la matriz | BR-19 |
| `GET /weeks/:id/payroll` | Devuelve el cálculo completo de la semana; si está cerrada, la copia guardada al cierre | BR-02, BR-13 |
| `GET /weeks/:id/close-check` | Lista lo que falta antes de cerrar | BR-09, BR-18 |
| `POST /weeks/:id/close` | Valida pendientes, guarda la copia en `week_closures` y bloquea la semana | BR-09 |
| `GET /weeks/:id/saturday` | Quién tenía contado el sábado de una semana cerrada y si ya se confirmó su falta | BR-08 |
| `POST /weeks/:id/confirm-saturday` | Registra faltas del sábado y crea ajustes | BR-08 |
| `GET /expenses?weekId=` · `POST /expenses` · `PATCH /expenses/:id` | Gastos de una semana; alta con folio; edición mientras no esté revisado | BR-11, BR-12 |
| `POST /expenses/:id/review` · `POST /expenses/:id/cancel` | Marca un gasto como revisado; lo cancela con motivo sin liberar su folio | BR-11 |
| `GET /pay-items?weekId=` · `POST /pay-items` · `POST /pay-items/:id/cancel` | Conceptos por persona de una semana | BR-10 |
| `GET /agreements?weekId=` · `POST /agreements` · `POST /agreements/:id/cancel` | Acuerdos de una semana por residente | BR-14 |
| `POST /agreements/:id/decide` | Marca un acuerdo como aprobado o rechazado | BR-14 |
| `GET /weeks/:id/reports/:type` | Datos listos para cada PDF: `summary`, `site-payroll`, `envelopes`, `attendance` | BR-13, BR-14, BR-15 |
| `GET /weeks/:id/export` | Excel con el formato de la hoja Resumen actual | Sprint 6 |

Además, `sites`, `supervisors` y `workers` tienen su CRUD: `GET` de lista y detalle, `POST`, `PATCH` y una baja que marca como inactivo sin borrar. Gastos, conceptos y acuerdos no se dan de baja: se cancelan con motivo. Cada escritura guarda su historial en la misma transacción.

---

## Plan de sprints

Son nueve sprints cortos que suman 35 horas: las 28 cotizadas más 7 del sprint 3B, que no está en la cotización. Cada uno termina con algo que funciona, pruebas en verde y un commit etiquetado.

| Sprint | Entrega | Repo | Horas |
| --- | --- | --- | --- |
| 0 | Repos, Supabase, esquema base, acceso y design system | ambos | 2 |
| 1 | Importación del Excel actual | api | 2 |
| 2 | Buscador, personal, sueldos y movimientos | ambos | 4 |
| 3 | Matriz de asistencia semanal | ambos | 3 |
| 3B | Captura en obra con firma desde el celular | ambos | 7 |
| 4 | Cálculo, cierre, sábado y ajustes | ambos | 3 |
| 5 | Gastos con folio, conceptos y acuerdos | ambos | 4 |
| 6 | Resumen por residente, PDF y exportación | ambos | 2 |
| 7 | Prueba con la semana real, despliegue y capacitación | ambos | 5 |
| | Semana de revisión de bugs | ambos | 3 |
| | **Total** | | **35** |

El orden importa: el sprint 1 carga datos reales y los siguientes se prueban contra ellos. El sprint 3B es la pieza que más va a impresionar a los arquitectos; hay que decidir si se absorbe como inversión o se cotiza como fase 2.

### Sprint 0: base del proyecto (2 h)

**Objetivo:** dos repos que arranquen, se conecten a Supabase y exijan inicio de sesión.

**raya-api**
- Repo con Node 22, TypeScript, Express 5, ESLint y Prettier.
- Proyecto de Supabase en plan gratuito, usado solo para Postgres, Auth y Storage, con el bucket privado `signatures`.
- Esquema completo en Prisma y primera migración, con llaves, restricciones e índices.
- RLS activado en todas las tablas, sin políticas públicas.
- `core/`: configuración validada, middleware de sesión, manejador de errores, logger y servicio de historial.
- `GET /api/v1/health` y Swagger en `/api/docs`.
- Script de semilla con 3 residentes, 6 obras y 30 trabajadores ficticios.
- Vitest y Supertest; GitHub Actions corre lint, pruebas y migraciones. Despliegue en Vercel.

**raya-web**
- Vite, React 19 y TypeScript, con `rgf-ds`, Tailwind CSS v4, React Router, TanStack Query y react-hook-form.
- Inicio de sesión con Supabase Auth, sin registro público, y un cliente HTTP que manda el token a la API.
- Tipos generados desde el OpenAPI de la API con openapi-typescript.
- Esqueleto con menú lateral: Buscar, Asistencia, Gastos, Resumen y Semanas.
- Formato de dinero `$1,234.56` y de fechas en español de México.

**Listo cuando:** se inicia sesión, se ve el menú y `GET /api/v1/health` responde con el usuario. Sin token, la API responde 401.

### Sprint 1: importación del Excel (2 h)

**Objetivo:** cargar residentes, obras, personas, puestos y sueldos desde los archivos actuales, sin recapturar.

**raya-api**
- `POST /imports/excel` con SheetJS. Lee .xlsx y .xlsm sin ejecutar macros.
- Detecta en cada pestaña la fila de encabezados buscando "NOMBRE DEL TRABAJADOR", y la columna de sueldo por su título ("Sueldo", "Sueldo semanal").
- Ignora la hoja Resumen, las listas de contratos y las filas de gastos.
- Agrupa la misma persona escrita con distinta forma: sin acentos, sin dobles espacios y en mayúsculas.
- Devuelve una vista previa con advertencias: persona en varias obras, persona con dos puestos, sueldo distinto entre pestañas, filas debajo del total y encabezado con otra semana.
- `POST /imports/confirm` guarda todo en una transacción y registra el origen en el historial.

**Listo cuando:** importar los cinco archivos de la semana del 14 al 20 de diciembre de 2026 deja cada obra con su residente, y cada persona una sola vez con sus puestos. Las advertencias incluyen los errores ya conocidos del Excel. Las pruebas usan una copia del Excel con nombres ficticios, nunca el original.

### Sprint 2: personal, sueldos y movimientos (4 h)

**Objetivo:** encontrar a cualquier persona en segundos, saber dónde está y moverla de obra en un paso.

**raya-api**
- `GET /workers/search`: búsqueda parcial sin acentos con `pg_trgm`; responde en menos de 300 ms con 600 personas.
- `POST /transfers`: valida que la obra destino esté activa y la fecha dentro de una semana abierta, y reasigna los días siguientes.
- `POST /weekly-wages`: exige quién autorizó, fecha y semana de inicio; rechaza semanas cerradas.
- Alerta de posible duplicado al dar de alta a alguien con nombre parecido.

**raya-web**
- **Buscar:** caja de búsqueda siempre visible con atajo `/`. Cada resultado muestra nombre, puesto, sueldo, obra actual y residente.
- **Ficha de la persona:** líneas de pago, historial de sueldos y obras por semana.
- **Mover de obra:** diálogo con obra destino, desde qué día y motivo.
- **Cambiar sueldo:** diálogo con los datos de autorización obligatorios.
- **Catálogos:** altas y bajas de obras, residentes y trabajadores.

**Listo cuando:** se busca "juan per" y aparece Juan Pérez con su obra. Al moverlo el martes, la ficha muestra lunes en la obra 1 y martes a sábado en la obra 2. Un sueldo sin autorización no se guarda.

### Sprint 3: matriz de asistencia (3 h)

**Objetivo:** capturar la semana de una obra en menos de un minuto.

**raya-api**
- Al abrir una semana no se crea ninguna asistencia: en obras de papel Normis captura cada día (BR-20). Si al cerrar una obra con personas no tiene ningún día, el cierre lo avisa.
- `POST /weeks/:id/attendance` guarda cambios por lote y valida BR-03.
- Después del corte, todo cambio queda marcado como tardío.

**raya-web**
- **Asistencia:** selector de semana, residente y obra; tabla con persona × día, horas extra, días y total.
- Cada celda alterna 1, ½ y 0 con un clic o con las teclas 1, 5 y 0. Las excepciones se resaltan.
- Las personas que llegaron por movimiento muestran sus días en otra obra en gris, sin poder editarlos ahí.
- Botón para agregar a alguien que no está en la lista, por búsqueda.

**Listo cuando:** una obra de 40 personas con 3 faltas se captura en menos de un minuto, y nadie puede sumar más de un día entre dos obras.

### Sprint 3B: captura en obra con firma (7 h)

**Objetivo:** que encargados y residentes registren entrada y salida con firma desde su celular, y que la matriz de Normis se llene sola. Este sprint no está en la cotización de $3,500.

**raya-api**
- Tablas `access_links` y `punches`, y el campo `signature_capture` en `sites`.
- Tokens de link de 32 bytes aleatorios; en la base solo se guarda su hash. Un middleware valida el token, que esté activo y a qué obras da acceso.
- Rutas de `/check-in` con límite de peticiones por link.
- Las firmas llegan como PNG en base64, de 50 KB como máximo, y se guardan en el bucket privado `signatures`.
- La hora se toma del servidor, no del teléfono.
- Al registrar la salida se calcula el valor del día (BR-17) y se actualiza `attendance` con `source = signature`.
- Alertas: entrada sin salida, persona firmada en dos obras el mismo día y link usado fuera de horario *(supuesto: de 6:00 a 21:00)*.

**raya-web**: ruta `/c/:token`, diseñada para celular.
- Pantalla del día con la obra, o un selector si es residente, y la lista de personas con su estado: sin registro, dentro o salió.
- Botones grandes. Al tocar a la persona se abre el panel de firma a pantalla completa con signature_pad, con botones Borrar y Guardar.
- Sin botón para agregar personas: el celular solo registra la lista que armó el administrador.
- Si falla el envío, un mensaje claro y un botón para reintentar. No hay modo sin internet.
- En administración, pantalla **Links** para crear, copiar, compartir por WhatsApp y desactivar links.
- En la matriz de asistencia, cada celda de una obra con captura en celular muestra si tiene firma de entrada y de salida; al pasar el mouse se ven las horas y las firmas. *(Se movió del sprint 3: este sprint es el que produce las firmas.)*

**Decisiones del sprint** *(supuestos mientras Normis no diga otra cosa)*:
- El límite de peticiones se guarda en Postgres, no en memoria: en Vercel cada instancia tiene la suya. 60 peticiones por minuto por link.
- El token no se guarda, así que el link se copia solo al crearlo. Si alguien lo pierde, se desactiva y se crea otro.
- Un link solo da acceso a obras con captura en celular. El de encargado, a la obra donde trabaja; el de residente, a las suyas. Se calculan en cada petición, no se guardan.
- Si una persona firma en dos obras el mismo día y el día pasaría de 1 (BR-03), las firmas se guardan, pero el día no se escribe en la asistencia: la celda queda en conflicto para que Normis la resuelva.
- El sábado firmado vale como cualquier día: 1 con 5 horas o más, ½ con menos (BR-17). Pregunta abierta para Normis.
- Quien se agrega desde la búsqueda firma en su propia línea de pago; la matriz lo marca como "agregado en obra" para que Normis lo revise. No se guarda aparte: se deduce de que la obra no es la suya ese día (BR-05).
- Las alertas (entrada sin salida, dos obras el mismo día, link usado fuera de horario) se calculan al leer y se ven en la matriz. La pantalla general de alertas llega después.
- Al registrar una salida, si la semana no está abierta, se abre como si Normis la abriera.
- El token viaja en el encabezado `x-access-token`, nunca en la URL de la API, y la página `/c/:token` no manda referrer.

**Listo cuando:** un encargado abre su link en el celular y registra entrada y salida de 10 personas con firma en menos de 5 minutos. La matriz de Normis muestra esos días completos, con horas y firmas. Un link desactivado deja de funcionar de inmediato.

### Sprint 4: cálculo, cierre y ajustes (3 h)

**Objetivo:** que la nómina se calcule sola y la semana se cierre sin perder correcciones.

**raya-api**
- `src/modules/payroll/domain/`: funciones puras, en centavos, para sueldo diario, pago por línea, costo por obra, efectivo y redondeo del sobre.
- Pruebas de cada regla, incluido el ejemplo de Juan, el sábado faltado, dos puestos y una semana con sueldo nuevo.
- `GET /weeks/:id/payroll` arma el resultado completo a partir de las vistas.
- `POST /weeks/:id/close`: avisa si hay gastos sin revisar, obras sin captura o acuerdos sin decidir. Cerrar con pendientes exige confirmación y queda registrado.
- `POST /weeks/:id/confirm-saturday` crea los ajustes en la semana siguiente.

**raya-web**
- **Semanas:** estado de cada semana, total de nómina, botón de cierre con lista de pendientes.
- Etiqueta **Preliminar** o **Cerrada** visible en todas las pantallas de la semana.
- Lista del lunes para confirmar el sábado anterior.

**Decisiones del sprint** *(supuestos mientras Normis no diga otra cosa)*:
- El sueldo de una línea es el autorizado con la semana de inicio más reciente que no pase de la semana calculada, en su revisión más alta (BR-06). Una línea sin sueldo cobra $0 y queda como pendiente del cierre.
- El pago por días de una línea se calcula una vez con todos sus días (BR-02) y se reparte entre sus obras por residuo mayor: las obras siempre suman exactamente lo que cobra la persona.
- Los conceptos suman, salvo el faltante, que resta (BR-10). Las horas extra se capturan como monto (pregunta abierta) y van a la obra del día.
- El sobre junta todas las líneas de pago de la persona y se redondea al peso más cercano; medio peso sube (BR-15). El costo de cada obra queda en centavos exactos; el efectivo a retirar usa los sobres redondeados más los gastos en efectivo (BR-13). Un sobre negativo se muestra como aviso, no se corrige solo.
- Antes del cierre se revisa: semana antes del corte, entradas sin salida (BR-18), celdas en conflicto, líneas sin sueldo, obras activas sin ningún día capturado, gastos sin revisar y acuerdos sin decidir. Con pendientes, cerrar pide confirmación y motivo, y queda en el historial.
- Al cerrar se guarda en `week_closures` la nómina completa tal como se pagó. Una semana cerrada se lee de esa copia: un cambio posterior en sueldos u obras no la altera.
- El lunes se confirma el sábado de la semana cerrada. Solo entra quien tenía el sábado contado en papel o a mano; un sábado firmado no se confirma, porque la firma dice que vino. Marcar la falta crea un ajuste en la semana siguiente (la abre si no existe), con los días del sábado en negativo al sueldo de la semana cerrada y cargado a la obra del sábado. Mientras la semana siguiente siga abierta, la lista se puede corregir: quitar a alguien borra su ajuste.

**Listo cuando:** las pruebas del dominio pasan, una semana cerrada no acepta cambios y un sábado faltado aparece como descuento en la semana siguiente.

### Sprint 5: gastos, conceptos y acuerdos (4 h)

**Objetivo:** que nada se quede fuera del total de la obra ni del efectivo.

**raya-api**
- Validaciones de gastos: monto mayor a cero, obra activa, categoría y forma de pago obligatorias.
- Folio consecutivo con formato `G-0001`, generado por una secuencia de Postgres; nunca se reutiliza.
- `POST /agreements/:id/decide` guarda quién decidió y cuándo.
- El costo por obra incluye gastos, conceptos y ajustes; los acuerdos aprobados se pagan aparte (ver decisiones).

**raya-web**
- **Gastos:** captura rápida con obra, categoría, monto, quién pagó, forma de pago y motivo. Al guardar, muestra el folio en grande para escribirlo en el ticket.
- Lista por semana con filtros por residente, obra y estado, búsqueda por folio y botón para marcar como revisado.
- **Conceptos por persona** desde la nómina de la semana: apoyo de pasaje, bono, reposición, faltante y extra.
- **Acuerdos:** alta por residente con descripción, monto y beneficiario; estado pendiente, autorizado o rechazado.

**Decisiones del sprint** *(supuestos mientras Normis no diga otra cosa)*:
- Gastos, conceptos y acuerdos nunca se borran: se cancelan con motivo y dejan de sumar. Un gasto cancelado conserva su folio, porque ya está escrito en un ticket.
- Un gasto o acuerdo cae en la semana de hoy; después del corte del viernes a las 12:00, en la siguiente, marcado como tardío (BR-07). Un concepto se captura en la semana que se está viendo, mientras esté abierta.
- Un gasto revisado ya no se edita. Si estaba mal, se cancela y se captura otro con folio nuevo.
- La decisión de un acuerdo se puede cambiar mientras su semana siga abierta; cada cambio queda en el historial con quién y cuándo.
- La nómina preliminar cuenta todos los gastos no cancelados, revisados o no, para que el efectivo a retirar no salga corto; el cierre pide revisarlos.
- No hay vistas SQL de totales: el costo por obra y el resumen por residente salen del mismo cálculo en `payroll/domain`, para que el redondeo viva en un solo lugar.
- Los conceptos se capturan desde la nómina de la semana (pantalla Semanas), donde ya está su columna.

**Listo cuando:** cada gasto tiene un folio único; uno pagado por la empresa suma al costo pero no al efectivo; uno registrado después del corte cae en la semana siguiente; un acuerdo rechazado no se paga y sigue visible.

### Sprint 6: resumen, PDF y exportación (2 h)

**Objetivo:** que salga la hoja Resumen que Normis ya imprime, más los PDF para pagar.

**raya-api**
- `GET /weeks/:id/reports/:type` con los datos de cada PDF ya calculados.
- `GET /weeks/:id/export`: un Excel con una hoja Resumen por residente, igual al formato actual, y una pestaña por obra.

**raya-web**: los PDF en tamaño carta, con semana, fecha y hora de generación y la marca Preliminar o Cerrada.

| PDF | Contenido |
| --- | --- |
| Resumen por residente | Número, obra y total, como la hoja actual; después los acuerdos con su estado y el total general |
| Nómina por obra | Persona, puesto, días por día de la semana, sueldo, conceptos, gastos y total, como las pestañas actuales |
| Lista de sobres | Persona, obra al cierre, monto redondeado y efectivo total a retirar |
| Asistencia para el residente | Días, movimientos, horas de entrada y salida y firmas, sin sueldos |

**Decisiones del sprint** *(supuestos mientras Normis no diga otra cosa)*:
- Los reportes salen del mismo cálculo de la nómina; una semana cerrada usa la copia guardada al cierre. No hay vistas SQL.
- Resumen por residente: sus obras numeradas en orden alfabético con su costo (BR-13); después sus acuerdos con su estado. El total general suma las obras y los acuerdos autorizados; los pendientes y rechazados se muestran sin sumar (BR-14). Las obras sin residente van en un grupo aparte.
- Resumen general: el total de cada residente, y la suma de todos.
- Lista de sobres: un sobre por persona, redondeado al peso (BR-15), con la obra del último día que trabajó. Los reembolsos en efectivo van en un sobre aparte por cada persona que pagó, en centavos exactos, para que sobres más reembolsos den justo el efectivo a retirar (BR-13).
- Asistencia para el residente: por obra, sin sueldos; días, movimientos, horas de entrada y salida y si el día se firmó. La imagen de la firma no se imprime.
- Los PDF se generan desde páginas de impresión en tamaño carta con "Guardar como PDF" del navegador; no se agrega una librería de PDF.
- El Excel se arma con `exceljs`, que da formato (negritas, bordes, moneda); SheetJS se queda solo para importar.
- Falta la foto de la hoja Resumen impresa; mientras tanto el formato sigue la descripción de esta sección.

**Listo cuando:** el resumen de un residente se parece a la hoja actual lo suficiente para que Normis lo acepte, y el total de sobres más gastos en efectivo coincide con el efectivo a retirar.

### Sprint 7: prueba real y despliegue (5 h)

**Objetivo:** demostrar que el sistema da los mismos números que el Excel, o explica cada diferencia.

- Capturar en el sistema la semana del 14 al 20 de diciembre y comparar contra los cinco archivos, obra por obra.
- Documentar cada diferencia: error del Excel, error del sistema o regla pendiente.
- Desplegar `raya-api` y `raya-web` en Vercel, con migraciones aplicadas a Supabase, dominio de Vercel y contraseña fuerte.
- Respaldo: exportación semanal a Excel y, con nómina real, plan Pro con copias diarias.
- Capacitación de una hora con Normis, 15 minutos con los encargados y residentes de las obras piloto, y una guía de una página.

**Listo cuando:** Normis captura una semana sola y los totales coinciden con su Excel.

**Conciliación de la semana del 14 al 20 de diciembre (hecha):** se leyeron los cinco archivos y se recalculó cada fila con las reglas de Raya, sin escribir en la base. 291 filas coinciden al centavo; las 35 restantes difieren solo por el apoyo de pasaje, que en dos archivos va en una columna aparte, fuera del TOTAL A PAGAR, y que Raya suma al sobre. Sin el pasaje, el sueldo coincide en todas las filas. El detalle, con nombres reales, vive fuera de los repositorios. Queda como regla pendiente (ver preguntas abiertas).

### Semana de bugs (3 h)

Siete días desde la entrega. Se corrige lo que no funcione como dice este documento. Los errores de cálculo se corrigen aunque se pase de las 3 horas. Las funciones nuevas se cotizan aparte.

---

## Preguntas abiertas para Normis

Las tres primeras cambian el cálculo; conviene cerrarlas antes del sprint 4.

| Pregunta | Supuesto mientras tanto |
| --- | --- |
| Un residente aparece con sueldo en varias obras. ¿Cobra en cada una o se reparte? | Cada aparición es una línea de pago y se paga |
| ¿El sobre lleva centavos o se redondea? | Al peso más cercano |
| ¿Qué son las pestañas de "Extras" y cómo se calculan sus montos? | Montos fijos capturados a mano como concepto "extra" |
| ¿El apoyo de pasaje entra en el sobre? En dos archivos va fuera del TOTAL A PAGAR | Raya lo suma al sobre como concepto; diferencia de $14,659 en la semana del 14 al 20 |
| ¿Cómo se pagan las horas extra? | Se captura el monto a mano |
| ¿Cuántas horas de jornada cuentan como medio día? | Menos de 5 horas |
| Si alguien firma entrada y salida el sábado con jornada completa, ¿cuenta 1 o ½? | 1, como cualquier día (BR-17) |
| ¿Con qué obras se empieza la captura en celular? | Dos obras piloto |
| ¿La empresa avisará a los trabajadores que su firma se guarda en el sistema? | Sí, con un aviso de privacidad sencillo |
| ¿El ingeniero necesita ver los tickets desde el sistema? | No; el ticket en papel se guarda con su folio |
| ¿Los trabajadores escritos debajo del TOTAL se pagan? | No se pagan; se marcan como advertencia |
| ¿Los reembolsos van en el mismo sobre que el sueldo? | En un sobre aparte |
| ¿Además del resumen por residente, se usa un resumen general de todos? | Sí, con el total por residente |
| ¿Quiénes son los dos residentes que comparten archivo? | Pepe y Marco |
| ¿Los errores del resumen de José Luis y de Carpinteros ya se habían corregido? | No; se muestran en la demo con su permiso |

**Material que falta:** una foto de cómo queda impresa la hoja Resumen, para copiar su formato.

---

## Cómo trabajar con Claude Code

Cada repo lleva un `CLAUDE.md` corto, escrito en inglés, que apunta a este documento.

### Por cada sprint

1. Abre Claude Code en el repo y pídele: "Planea el sprint N según `docs/spec.md`. No escribas código todavía."
2. Revisa el plan y corrige lo que no te convenza.
3. Pídele que lo construya y que corra las pruebas al final.
4. Comprueba tú mismo el criterio "Listo cuando" del sprint.
5. Haz commit con la etiqueta `sprint-N` antes de pasar al siguiente.

En los sprints que tocan ambos repos, termina primero `raya-api`, revisa que el OpenAPI esté al día, regenera los tipos en `raya-web` y después sigue con la interfaz.

Si una regla cambia con las respuestas de Normis, actualiza primero este documento y después pide el cambio en el código.
