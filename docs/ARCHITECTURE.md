# Arquitectura

Estado: **aprobada el 7 dic 2026; en implementación**. Las decisiones marcadas con ⚠️ dependían de una duda abierta; se resolvieron con la recomendación de [PROJECT_OVERVIEW.md](PROJECT_OVERVIEW.md) §8 o con las verificaciones de la Fase 1 que se anotan en cada una.

## 1. Vista general

Despensa es una aplicación **local-first**: la interfaz lee y escribe en una base de datos local del dispositivo, y un motor de sincronización intercambia cambios con el servidor cuando hay red. El servidor es la fuente de verdad entre dispositivos y el único que decide permisos.

```mermaid
flowchart LR
  subgraph Cliente["Cliente (un solo código)"]
    UI["Next.js + React<br/>export estático"]
    Repo["Repositorios"]
    Local[("Base local<br/>Dexie / IndexedDB")]
    Outbox["Cola de operaciones"]
    Sync["Motor de sincronización"]
    UI --> Repo --> Local
    Repo --> Outbox
    Sync --> Outbox
    Sync --> Local
  end

  subgraph Entrega
    Web["Web / PWA<br/>hosting estático + service worker"]
    Apk["Android<br/>Capacitor WebView"]
  end

  subgraph Servidor
    API["Strapi 5<br/>API REST personalizada"]
    PG[("PostgreSQL")]
    Files[("Imágenes<br/>disco en dev, S3 compatible en prod")]
    Mail["Proveedor de correo"]
    API --> PG
    API --> Files
    API --> Mail
  end

  UI -. se empaqueta en .-> Web
  UI -. se empaqueta en .-> Apk
  Sync <-- "HTTPS + JWT" --> API
  UI -- "Buscar y autenticación (solo en línea)" --> API
```

## 2. Decisiones técnicas

### D-01 · Next.js con export estático, una sola app para web y Android

**Problema.** Capacitor empaqueta archivos estáticos dentro del APK. Una app Next.js con SSR, Server Actions o route handlers necesita un servidor Node y no se puede empaquetar así.

**Opciones evaluadas.**

| Opción | Offline en Android | Código compartido | Costo |
|---|---|---|---|
| **A. Export estático (`output: 'export'`), todo en cliente** | Sí, arranca sin red | 100 % | Sin SSR ni SEO; rutas dinámicas por query param |
| B. WebView apuntando al sitio desplegado (`server.url`) | No arranca sin red en frío | 100 % | Rompe el requisito offline; mal visto en Play Store |
| C. Dos builds: web con SSR y móvil exportado | Sí | Parcial | Dos formas de cargar datos; duplicación |

**Decisión: A.** La app exige iniciar sesión para todo, así que el SEO no aporta, y al ser local-first los datos salen de la base local, no del servidor de Next. Next.js queda como framework de React (router, build, optimización), no como servidor.

**Consecuencias.**
- No se usan Server Components con datos, Server Actions, route handlers, `proxy` ni `next/image` con optimizador (se usa `images.unoptimized` y se redimensiona en cliente antes de subir).
- Las rutas de detalle usan query params (`/recetas/ver?id=…`) porque un segmento dinámico exportado exige conocer todos los ids al compilar.
- La protección de rutas es de cliente (guard de sesión); la seguridad real está en la API.
- La web se despliega como archivos estáticos; el backend es el único servicio con estado.

### D-02 · Monolito Strapi 5 con rutas personalizadas

- Las rutas REST autogeneradas se deshabilitan. Solo existen rutas propias, todas con policy de autenticación y servicios acotados por propietario. Así ningún content type queda expuesto por un permiso mal marcado en el panel.
- El propietario se toma del JWT, nunca del cliente.
- `draftAndPublish` desactivado en todos los tipos: "público/privado" es un campo de negocio (`visibility`), no el flujo editorial de Strapi.
- Índices compuestos y restricciones que el schema no expresa se crean al arrancar, en `apps/backend/src/bootstrap/indexes.ts`, con sentencias idempotentes. **No van en `database/migrations`:** Strapi ejecuta las migraciones antes de crear las tablas, así que en una base nueva fallarían. Verificado en la Fase 1: la sincronización de esquema de Strapi solo elimina los índices que ella misma creó, y los propios sobreviven a los reinicios.
- La relación `owner` de los registros sincronizables usa `useJoinTable: false`, para tener una columna `owner_id` real sobre la que crear índices y unicidades por dueño.
- Los permisos de cada rol se definen en código (`src/bootstrap/permissions.ts`) y se sincronizan en cada arranque; no dependen del panel de administración.

### D-03 · Identidad de cliente, versiones y borrado lógico

Cada registro sincronizable tiene:

| Campo | Para qué |
|---|---|
| `uid` (UUID generado en el cliente) | Crear sin conexión y reintentar sin duplicar |
| `version` (entero, lo incrementa el servidor) | Detectar ediciones concurrentes |
| `changeSeq` (secuencia por usuario) | Descargar solo lo que cambió |
| `lastOpId` | Reconocer un reintento de la misma operación |
| `deletedAt` | Propagar eliminaciones a otros dispositivos |

Detalle en [OFFLINE_STRATEGY.md](OFFLINE_STRATEGY.md).

### D-04 · Un solo camino de escritura

El cliente siempre escribe igual: guarda en local, encola la operación y el motor de sincronización la envía con `PUT /recursos/:uid` o `DELETE /recursos/:uid`. Con red, la cola se vacía de inmediato; sin red, espera. No hay un "modo en línea" con otra ruta de código.

### D-05 · Almacenamiento local: Dexie sobre IndexedDB detrás de una interfaz ⚠️

- `packages/shared` define la interfaz `LocalStore`; `apps/web` aporta el adaptador Dexie.
- Android usa el mismo adaptador en la Fase 6. En la Fase 7 ("validar almacenamiento") se decide con pruebas si se agrega un adaptador SQLite (`@capacitor-community/sqlite`).
- **Por qué no SQLite desde el inicio:** son dos implementaciones del mismo contrato que probar y mantener, y en un WebView de Capacitor el IndexedDB es persistente. La interfaz deja la puerta abierta sin pagar el costo por adelantado. Ver duda Q-03.

### D-06 · Lógica de negocio compartida y pura

Cantidades fraccionarias, conversión de unidades, generador de planes y agregación de la lista de compras son funciones puras en `packages/shared`, con pruebas unitarias. Las usa el cliente (para funcionar sin red) y el backend (para validar). No se reimplementan en ningún otro lugar.

### D-07 · Cantidades como fracciones racionales

Se guardan como numerador y denominador enteros (`quantityNum`, `quantityDen`), no como decimales: `1/3 + 1/3 + 1/3` da exactamente `1`. Se conserva además el texto que escribió el usuario para mostrarlo igual en la receta.

### D-08 · Sesión con access token corto y refresh token ⚠️

- Strapi users-permissions en modo de refresh tokens (`jwtManagement: 'refresh'`). **Verificado en la Fase 1 con Strapi 5.65:** access token de 10 minutos, refresh token que rota en cada uso (reutilizar uno rotado responde 401), `POST /auth/refresh` y `POST /auth/logout`. La cookie `httpOnly` se activa por petición con la cabecera `x-strapi-refresh-cookie: httpOnly`: la web la envía y Android no, de modo que un mismo servidor atiende a los dos. Por eso `sessions.httpOnly` queda en `false` en la configuración (en `true` el token nunca viaja en el body y Android no podría guardarlo).
- Web: access token en memoria; refresh token en cookie `httpOnly`. Requiere que la API viva en un subdominio del mismo sitio que la web (`app.dominio` / `api.dominio`).
- Android: el WebView corre en `https://localhost`, donde las cookies de terceros no son fiables; el refresh token se guarda en almacenamiento seguro respaldado por Keystore.
- Sin red, la app abre con la sesión local y los datos locales; los tokens solo hacen falta para sincronizar.

### D-09 · Catálogos unificados

Ingredientes y unidades usan una sola tabla cada uno, con `scope` (`global` o `custom`) y `owner` opcional, en lugar de las tablas separadas `CustomIngredients` / `CustomMeasurementUnits` que sugería el requerimiento. Un ingrediente de receta apunta a una sola tabla, el autocompletado hace una sola consulta, y promover un personalizado al catálogo general es una acción de moderación: se crea la entrada global, sube `catalogVersion` y los personalizados con ese nombre quedan marcados con `mergedIntoUid` (implementado así en la Fase 2; las recetas siguen apuntando al personalizado hasta una tarea de mantenimiento posterior). Los endpoints de moderación viven en la API de administración, no en la pública. Detalle en [DATABASE.md](DATABASE.md).

### D-10 · Pasos e ingredientes de receta como componentes repetibles

Strapi guarda cada elemento de un componente repetible como fila independiente y ordenada, así que se cumple "cada paso se almacena de manera independiente y conserva su orden". A cambio, la receta se lee, escribe y versiona como una unidad, lo que simplifica permisos y sincronización. Lo mismo aplica a las comidas de un plan.

### D-11 · Componentes de interfaz accesibles

Una sola librería de primitivas sin estilos para lo difícil de hacer accesible (combobox con valores libres, diálogos, menús, toasts): **React Aria Components**, con estilos de Tailwind según el sistema de diseño. Fecha y hora usan campos nativos del navegador.

### D-12 · PDF generado en el cliente

La lista de compras se exporta con una librería de PDF en el navegador (candidata: `pdf-lib`), para que funcione sin conexión y con el mismo código en web y Android. Imprimir usa `window.print()` con hoja de estilos de impresión en web; en Android se comparte el PDF al servicio de impresión del sistema.

### D-13 · Navegación según plataforma ⚠️

- Android: barra inferior fija.
- Web ≥ 768 px: navbar superior fijo.
- Web < 768 px: se propone también barra inferior (ver duda Q-06); el requerimiento dice "navbar superior" para web sin distinguir tamaños.

### D-14 · Service worker propio para la web instalable

**Verificado en la Fase 1** con Playwright sobre el build exportado: la app abre y recarga sin conexión en cualquier ruta, incluidas las que llevan query string.

- Un service worker pequeño escrito a mano (`apps/web/public/sw.js`) y un script posterior a `next build` (`scripts/generate-sw.mjs`) que recorre `out/`, inyecta la lista de archivos a precargar y un identificador de build derivado del contenido.
- **Por qué no Serwist ni Workbox:** su integración con Next depende de webpack o de route handlers, que un export estático con Turbopack no tiene. El requisito es lo bastante acotado para mantenerlo propio.
- Comportamiento: precarga todo el export en una caché versionada; sirve las peticiones GET del mismo origen desde caché ignorando el query string; responde la página 404 exportada para rutas desconocidas; nunca toca peticiones a la API ni a otros orígenes.
- Actualización: el worker nuevo se instala junto al anterior sin tomar el control; la página ofrece "Actualizar" y recarga una sola vez en la versión nueva. Las cachés viejas se eliminan al activar.
- Solo se registra en builds de producción y nunca dentro de Capacitor.

## 3. Stack

Versiones estables publicadas en npm al 7 de diciembre de 2026. Las versiones exactas se fijan en la Fase 1 tras comprobar compatibilidad entre ellas.

| Capa | Tecnología | Versión de referencia | Nota |
|---|---|---|---|
| Frontend | Next.js | 16.x | `output: 'export'` |
| | React | 19.x | |
| | TypeScript | 5.9.3 (fijada) | `latest` es 7.x, pero Strapi 5.65 declara `typescript ^5` y compila con el suyo. Una sola versión 5.9.3 en todo el monorepo |
| | Tailwind CSS | 4.x | Tokens del sistema de diseño |
| | React Aria Components | última estable | D-11 |
| | React Hook Form + Zod | Zod 4.x | Mismos esquemas en backend |
| | Dexie + dexie-react-hooks | 4.x | D-05 |
| | Service worker | Propio (`public/sw.js` + `scripts/generate-sw.mjs`) | Ver D-14 |
| Backend | Strapi | 5.65.0 (fijada) | Node 22 (instalado: 22.17). Verificado en la Fase 1: compila y arranca dentro del monorepo pnpm e importa `packages/*` |
| | PostgreSQL | 17 | Docker en desarrollo, puerto **5433** del host (el 5432 lo ocupa un PostgreSQL local). Base `despensa` y base `despensa_test` para pruebas |
| Android | Capacitor | 9.x | Requiere JDK y Android SDK que hoy no están instalados |
| Pruebas | Vitest | 5.x | Unitarias y de API |
| | Playwright + @axe-core/playwright | 1.x | E2E y accesibilidad |
| Monorepo | pnpm workspaces | pnpm 11 (instalado) | Sin Turborepo de inicio |

**Dependencias descartadas a propósito:** gestor de estado global (la base local reactiva cumple ese papel), TanStack Query (solo hay dos pantallas remotas), librería de datepicker, Redis, GraphQL.

## 4. Estructura de carpetas

```
despensa/
├── apps/
│   ├── web/                      # Next.js (export estático). Única interfaz.
│   │   ├── src/app/              # Rutas: (auth)/, (app)/home, recetas, despensa, buscar, cuenta
│   │   ├── src/components/       # ui/ (sistema de diseño) y features/<módulo>/
│   │   ├── src/data/             # Adaptador Dexie, repositorios, motor de sync, cliente de API
│   │   ├── src/platform/         # Puente web/Capacitor: cámara, archivos, red, almacenamiento seguro
│   │   ├── src/styles/           # Tokens y tema
│   │   └── public/               # Manifest, iconos
│   ├── backend/                  # Strapi 5
│   │   ├── src/api/<recurso>/    # content-types, controllers, services, routes, policies
│   │   ├── src/components/       # recipe.ingredient, recipe.step, plan.meal
│   │   ├── src/extensions/       # users-permissions
│   │   ├── src/bootstrap/        # Permisos por rol, ajustes del plugin e índices, aplicados al arrancar
│   │   ├── src/sync/             # Servicio de escritura idempotente, feed de cambios y registro de entidades
│   │   ├── database/migrations/  # Solo cambios de datos sobre tablas ya existentes
│   │   └── config/
│   └── mobile/                   # Capacitor: capacitor.config.ts y android/. Consume apps/web/out
├── packages/
│   ├── shared/                   # Lógica pura: quantity, units, catálogos semilla, plan-generator,
│   │                             # shopping-list, protocolo de sync, interfaz LocalStore
│   ├── validation/               # Esquemas Zod (dependen de shared)
│   └── types/                    # Tipos de contrato inferidos de validation. Solo tipos.
├── tests/
│   ├── e2e/                      # Playwright + axe-core
│   └── api/                      # Pruebas de API y matriz de permisos
├── docs/
├── .claude/agents/
├── docker-compose.yml            # PostgreSQL y Mailpit para desarrollo
├── pnpm-workspace.yaml
├── TASKS.md
└── CLAUDE.md
```

Dependencias entre paquetes, sin ciclos: `shared` → `validation` → `types`. Las apps dependen de los tres. Cada paquete se compila con tsup en dos formatos: ESM para el empaquetador de Next.js y CommonJS para Strapi. Después de editar un paquete hay que recompilarlo (`pnpm run build:packages`, o `pnpm run dev:packages` en modo observación).

**Por qué `apps/mobile` separado:** el proyecto nativo de Android (Gradle, manifest, recursos) no se mezcla con el código web y se puede regenerar sin tocar la app.

## 5. Capas del cliente

```mermaid
flowchart TB
  Pantallas["Pantallas y componentes de módulo"] --> Hooks["Hooks de datos (consultas reactivas)"]
  Hooks --> Repos["Repositorios por entidad"]
  Repos --> Store["LocalStore (interfaz)"]
  Repos --> Cola["Cola de operaciones"]
  Store --> Dexie["Adaptador Dexie"]
  Motor["Motor de sincronización"] --> Cola
  Motor --> Store
  Motor --> Api["Cliente de API"]
  Remotas["Pantallas remotas: Buscar, autenticación"] --> Api
  Pantallas --> Dominio["packages/shared (lógica pura)"]
  Plataforma["platform/: cámara, archivos, red, notificaciones"] --> Pantallas
```

Reglas:
- Un componente nunca llama a `fetch` ni a Dexie; usa hooks y repositorios.
- `platform/` es el único lugar que sabe si corre en navegador o en Capacitor.
- El motor de sincronización es el único que escribe en local datos venidos del servidor.

## 6. Seguridad

| Requisito | Cómo se cubre |
|---|---|
| Autenticación segura | users-permissions, contraseñas con hash, access token corto + refresh, rate limit en rutas de autenticación |
| Permisos en backend | Policy de autenticación en todas las rutas; servicios acotados por `owner` del JWT |
| Receta privada inaccesible | La consulta por `uid` incluye la condición de propietario o `visibility = public`; si no cumple, responde 404 (no 403, para no revelar existencia) |
| Receta pública de solo lectura para terceros | Escrituras exigen `owner = usuario` |
| Validación de entradas | Esquemas Zod de `packages/validation` en cada controlador |
| Sanitización | Texto plano en todos los campos (sin HTML); React escapa al renderizar; salida filtrada por serializadores que nunca incluyen correo ni datos internos del propietario |
| Archivos | Solo JPEG, PNG y WebP; verificación del tipo real del archivo; máximo 5 MB; subida solo mediante el endpoint de la receta propia |
| Solicitudes no autorizadas | CORS limitado a los orígenes de la web y de la app Android; cabeceras de seguridad de Strapi |
| Rate limiting | Autenticación, búsqueda pública, subida de imágenes y escrituras de sincronización |
| Tokens | D-08; nunca en `localStorage` |
| Datos locales | Base local por usuario; se elimina al cerrar sesión. No se cifra en reposo en web (riesgo R-06) |
| Secretos | Solo en `.env`; `.env.example` versionado sin valores |

## 7. Notificaciones (preparación)

- Modelo `device-token` y endpoints para registrar y eliminar el token del dispositivo.
- Interfaz `NotificationService` en `platform/` con implementación de notificaciones locales en Android (Fase 7) y sin efecto en web.
- Integración con Firebase Cloud Messaging preparada pero inactiva hasta que exista el proyecto de Firebase (duda Q-09).
- Antes de pedir el permiso del sistema se muestra una pantalla propia que explica para qué sirve.

## 8. Lecciones previas con Strapi 5 que aplican

- Filtrar por la relación `user` desde el cliente responde 400 con el rol autenticado: el alcance por usuario se hace en el controlador con el JWT.
- Los lifecycles definidos por archivo no disparan de forma fiable: se registran con `strapi.db.lifecycles.subscribe` en `src/index.ts`.
- `/users/me` puede devolver el rol vacío si el rol no puede leer roles: la app no depende de ese campo.
- `strapi build` usa su propio TypeScript, no el del proyecto: el `tsconfig` se valida con `npm run build`.
