# Especificación de la API

Estado: **aprobada; §1, §2, §4, §8 y §10 implementadas y verificadas en la Fase 1; §3, §5 y §12 implementadas en la Fase 2; `GET /recipes/public` (§5) y §6 implementadas en la Fase 3; los planes de §7 (`/pantry-plans`) implementados en la Fase 4; las listas de compras de §7 (`/shopping-lists`, `/shopping-list-items`) implementadas en la Fase 5** (el resto se implementa por fases). Este documento es el contrato entre backend y frontend: ningún lado implementa algo que no esté aquí. Los esquemas ejecutables viven en `packages/validation` y los tipos en `packages/types`.

## 1. Convenciones

- **Base:** `/api`. JSON en UTF-8.
- **Autenticación:** `Authorization: Bearer <accessToken>` en todo excepto las rutas marcadas como públicas. Las rutas públicas ignoran esa cabecera (un access token vencido no estorba para iniciar sesión ni para renovar).
- **CORS:** solo los orígenes de `CORS_ORIGINS`, con `credentials`. Cabeceras permitidas: `Authorization`, `Content-Type`, `Accept`, `Idempotency-Key`, `x-strapi-refresh-cookie`. Cabecera expuesta al cliente: `Retry-After`.
- **Rutas:** solo existen las de este documento. Cualquier otra, incluidas las REST autogeneradas de Strapi (`/stores/:id`, `/sync-states`, `/users`, `/connect/*`…) y las rutas de contenido de los demás plugins (`/upload*`, `/email`, `/content-type-builder/*`, `/i18n/locales`), responde `404 NOT_FOUND` a cualquiera, con o sin sesión. Esas rutas de plugins se eliminan al arrancar (`apps/backend/src/bootstrap/plugin-routes.ts`); sus servicios y sus rutas del panel de administración siguen existiendo.
- **Cuerpos:** JSON en todo, salvo `PUT /recipes/:uid/image`, que es `multipart/form-data`. Una petición `multipart` a cualquier otra ruta de `/api` responde `400 BAD_REQUEST` sin leer el cuerpo.
- **Idioma:** `error.message` y los mensajes de `details` vienen en español, listos para mostrarse.
- **Identificadores:** los recursos se direccionan por `uid` (UUID generado en el cliente), nunca por el id interno de Strapi.
- **Propietario:** lo determina el token. Ningún endpoint acepta `owner` en el body ni como filtro.
- **Fechas:** `YYYY-MM-DD` para fechas de calendario (planes), ISO 8601 en UTC para marcas de tiempo.
- **Cantidades:** `{ "num": 3, "den": 2, "text": "1 1/2" }`.

### Respuestas

```jsonc
// Un recurso
{ "data": { "uid": "…", "version": 3, "updatedAt": "…", /* campos */ } }

// Una lista paginada
{ "data": [ /* … */ ], "meta": { "page": 1, "pageSize": 18, "total": 57, "hasMore": true } }

// Una lista completa, sin paginar (GET /stores)
{ "data": [ /* … */ ] }

// Un error
{ "error": { "status": 422, "code": "VALIDATION_ERROR", "message": "…",
             "details": [ { "path": "ingredients.0.quantity", "message": "…" } ] } }
```

Las respuestas de error no llevan `data`. `details` solo aparece en los códigos que lo indican:

| `code` | `details` |
|---|---|
| `VALIDATION_ERROR` | `[{ path, message }]`, un elemento por campo. En un `PUT` de recurso, `path` es relativo a `data` (`name`, `ingredients.0.quantity`), salvo `baseVersion` y `data` |
| `DUPLICATE` | `[{ path, message }]` con el campo que choca (`name`, `username`, `email`). En ingredientes y unidades personalizados el elemento lleva además `existingUid`: el `uid` del registro propio que ya tiene ese nombre, para que el cliente lo reutilice |
| `REFERENCE_NOT_FOUND` | `[{ path, message }]`, un elemento por referencia que falla (`ingredients.2.unitUid`) |
| `VERSION_CONFLICT` | `{ current }` con el recurso del servidor |

Las rutas de autenticación (§2) conservan la forma de Strapi en las respuestas correctas (`{ jwt, user }`, `{ ok: true }`, sin `data`); sus errores sí usan este formato.

### Códigos de error

| HTTP | `code` | Cuándo |
|---|---|---|
| 400 | `BAD_REQUEST` | Petición mal formada: JSON inválido, falta la cabecera `Idempotency-Key` (o no es un UUID), o cuerpo `multipart` en una ruta que no lo admite |
| 401 | `UNAUTHENTICATED` | Sin token, token inválido o expirado. También credenciales incorrectas en el login y refresh token ausente, vencido o ya rotado |
| 403 | `FORBIDDEN` | Autenticado pero la acción no está permitida (editar una receta pública ajena) |
| 404 | `NOT_FOUND` | No existe **o es privado de otro usuario** (no se distingue, para no revelar existencia) |
| 409 | `VERSION_CONFLICT` | `baseVersion` no coincide con la versión del servidor. Incluye `error.details.current` con el registro del servidor |
| 409 | `DUPLICATE` | Viola una unicidad (tienda, ingrediente o unidad propios con el mismo nombre; usuario o correo ya registrados) |
| 409 | `IN_USE` | Se intenta eliminar un ingrediente o unidad personalizados que alguna receta propia usa |
| 410 | `CURSOR_EXPIRED` | El `cursor` de `/sync/changes` ya no sirve: hay que descargar todo de nuevo (§8) |
| 413 | `BAD_REQUEST` | Body JSON mayor a 1 MB |
| 413 | `FILE_TOO_LARGE` | Imagen mayor a 5 MB (5 242 880 bytes) |
| 415 | `UNSUPPORTED_MEDIA_TYPE` | El archivo no es una imagen JPEG, PNG o WebP según su contenido, o está dañado y no se puede decodificar |
| 422 | `VALIDATION_ERROR` | Datos inválidos; `details` lista cada campo |
| 422 | `REFERENCE_NOT_FOUND` | Referencia a un `uid` inexistente, eliminado o ajeno (ingrediente, unidad, tienda; receta de un plan, plan de una lista y receta de origen de un producto, §7) |
| 429 | `RATE_LIMITED` | Incluye cabecera `Retry-After` (segundos) |
| 500 | `INTERNAL_ERROR` | Error inesperado. Mensaje genérico; el detalle queda solo en el log del servidor |

La lista de códigos es `API_ERROR_CODES` en `packages/shared`.

### Escrituras idempotentes

Todas las escrituras de recursos sincronizables siguen el mismo patrón:

```
PUT /api/<recurso>/:uid
Idempotency-Key: <opId>          # UUID de la operación en la cola del cliente. Obligatoria
{ "baseVersion": 0, "data": { … } }
```

Respuesta: `{ "data": <recurso> }` con los campos comunes `uid`, `version`, `updatedAt`, `deletedAt` más los propios. El `:uid` debe ser un UUID; si no lo es responde `404`. Los campos de `data` que el recurso no define se ignoran; `owner`, `version` y demás campos de control nunca se toman del cliente.

| Situación | Resultado |
|---|---|
| El `uid` no existe y `baseVersion` es 0 | Crea. `201`, `version: 1` |
| El `uid` no existe y `baseVersion` es mayor que 0 | `404` |
| Existe, es del usuario y `baseVersion` coincide | Reemplaza el contenido. `200`, `version + 1` |
| Existe y `lastOpId` es igual al `Idempotency-Key` | Reintento: `200` con el estado actual, sin cambios (aunque la operación original haya respondido `201`) |
| Existe y `baseVersion` no coincide | `409 VERSION_CONFLICT` con el registro actual en `error.details.current` |
| Existe pero está eliminado | `409 VERSION_CONFLICT`; `current` es el registro completo con `deletedAt` |
| Existe y es de otro usuario | `404`, con cualquier `baseVersion` y cualquier `Idempotency-Key`. Única excepción: una receta pública viva de otro usuario responde `403` (§5) |

Las condiciones se evalúan en ese orden. Un `409` o un `422` no consumen número de secuencia ni cambian nada.

```
DELETE /api/<recurso>/:uid?baseVersion=3
Idempotency-Key: <opId>
```

Borrado lógico. `204` sin cuerpo. Si ya estaba eliminado, `204` (con cualquier `baseVersion`). Si la versión no coincide, `409 VERSION_CONFLICT` con `current`. Si no existe o es de otro usuario, `404`. `baseVersion` es obligatorio (`422` si falta). El borrado incrementa `version` y llega a los demás dispositivos por el feed de cambios.

**Concurrencia.** Las escrituras de un mismo usuario se ejecutan de una en una en el servidor. Enviar a la vez la misma operación (mismo `uid` y mismo `Idempotency-Key`) crea un solo registro: una responde `201` y las demás `200`.

`PUT` reemplaza el recurso completo (incluidos ingredientes y pasos); no hay `PATCH` salvo donde se indica.

## 2. Autenticación

Rutas del plugin users-permissions de Strapi 5.65 en modo `jwtManagement: 'refresh'`, con los controladores envueltos en `apps/backend/src/auth`. **Verificado en la Fase 1** contra la versión instalada.

| Método y ruta | Acceso | Body | Respuesta |
|---|---|---|---|
| `POST /auth/local/register` | Pública | `{ username, email, password }` | `200 { jwt, user }` + refresh token |
| `POST /auth/local` | Pública | `{ identifier, password }` | `200 { jwt, user }` + refresh token |
| `POST /auth/refresh` | Pública | Web: `{}` y la cookie. Android: `{ refreshToken }` | `200 { jwt }` + refresh token rotado |
| `POST /auth/forgot-password` | Pública | `{ email }` | `200 { ok: true }` siempre, exista o no el correo |
| `POST /auth/reset-password` | Pública | `{ code, password, passwordConfirmation }` | `200 { jwt, user }` + refresh token |
| `POST /auth/change-password` | Sesión | `{ currentPassword, password, passwordConfirmation }` | `200 { jwt, user }` + refresh token |
| `POST /auth/logout` | Sesión | Web: `{}`. Android: `{ refreshToken }` | `200 { ok: true }`. Revoca la sesión y borra la cookie |
| `GET /users/me` | Sesión | — | `200 { id, username, email }` |

No existe ninguna otra ruta de users-permissions: proveedores externos (`/connect/*`, `/auth/:provider/callback`), confirmación de correo, listado de sesiones, `/users`, `/roles` y `/permissions` responden `404`.

**Tokens.**
- `jwt` es el access token: dura 10 minutos y lleva `userId`, `sessionId` y `type: "access"`.
- "+ refresh token" significa: en el body como `refreshToken` (Android) o solo en la cookie (web), según la cabecera de abajo. Aplica igual a registro, login, restablecer, cambiar contraseña y refresh.
- El refresh token rota en cada `POST /auth/refresh`; reutilizar uno ya rotado responde `401`. Sin token (ni cookie ni body) también `401`.
- **Web:** el cliente envía la cabecera `x-strapi-refresh-cookie: httpOnly` en registro, login, restablecer, cambiar contraseña, refresh y logout. El refresh token viaja solo en la cookie `strapi_up_refresh` (`httpOnly`, `SameSite=Lax`, `Path=/`, 30 días, `Secure` en producción; va acompañada de `strapi_up_refresh.sig`) y no aparece en el body. Las peticiones usan `credentials: 'include'`.
- **Android:** no envía esa cabecera; recibe `refreshToken` en el body y lo guarda en almacenamiento seguro. En refresh y logout lo manda como `{ refreshToken }`.
- `user` se serializa como exactamente `{ id, username, email }`: nunca incluye `provider`, `confirmed`, `blocked`, rol ni identificadores internos.
- **Un access token solo sirve mientras su sesión siga abierta.** Cada petición autenticada comprueba en la base (una consulta indexada) que la sesión del token existe; si se cerró, responde `401 UNAUTHENTICATED` aunque el token no haya vencido. Por eso `POST /auth/logout` invalida al instante el access token de esa sesión (y solo de esa: los demás dispositivos siguen), y restablecer o cambiar la contraseña invalida al instante todos los access y refresh tokens anteriores del usuario; la respuesta de esas dos rutas trae los tokens nuevos. Un access token emitido antes de un `refresh` sigue sirviendo hasta que vence mientras la sesión renovada siga abierta. Las rutas públicas no hacen esta comprobación.
- La rotación es atómica: de varias llamadas simultáneas a `POST /auth/refresh` con el mismo refresh token, exactamente una responde `200` y las demás `401`. El cliente no debe renovar en paralelo desde dos pestañas con la misma cookie sin coordinarse: la que pierde debe reintentar su petición con el token que obtuvo la otra, no cerrar la sesión.
- `POST /auth/logout` exige un access token vigente; si ya venció, el cliente renueva antes o simplemente descarta la sesión local.

**Reglas** (esquemas en `packages/validation/src/auth.ts`; el servidor valida con ellos antes de pasar la petición al plugin).
- `username`: 3 a 30 caracteres (letras, números, `_`, `.`), único sin distinguir mayúsculas. Se conserva como se escribió.
- `email`: único sin distinguir mayúsculas; se guarda en minúsculas.
- `password`: mínimo 8 caracteres y **máximo 72 bytes en UTF-8** (no 128): bcrypt, que usa Strapi, solo lee los primeros 72 bytes y Strapi rechaza contraseñas más largas.
- `identifier` del login acepta el usuario o el correo, sin distinguir mayúsculas.
- Los campos que no estén en la tabla se ignoran (no se puede enviar `role`, `confirmed`, etc.).
- Sin confirmación de correo en la versión 1 (Q-01).

**Errores** (formato de §1).

| Caso | Respuesta |
|---|---|
| Body inválido en cualquier ruta | `422 VALIDATION_ERROR` con `details[].path` = campo |
| Login con usuario inexistente o contraseña incorrecta | `401 UNAUTHENTICATED`, mensaje "Usuario o contraseña incorrectos" (no distingue los dos casos) |
| Login de una cuenta bloqueada (con contraseña correcta) | `403 FORBIDDEN` |
| Registro con usuario o correo ya usados | `409 DUPLICATE` con `details[].path` = `username`, `email` o ambos. También cuando dos registros con el mismo usuario llegan a la vez: uno responde `200` y los demás `409` |
| Restablecer con `code` inválido o ya usado | `422 VALIDATION_ERROR` con `details[0].path` = `code` |
| Cambiar contraseña con la actual incorrecta | `422 VALIDATION_ERROR` con `details[0].path` = `currentPassword` |
| Refresh sin token, vencido, rotado o revocado | `401 UNAUTHENTICATED` |
| Demasiados intentos | `429 RATE_LIMITED` + `Retry-After` (§10) |

**Correo de recuperación.** En español, con parte de texto plano y parte HTML. El enlace es `${WEB_URL}/restablecer/?code=<code>`; la web lee `code` de la query y lo envía a `POST /auth/reset-password`. El código es de un solo uso y no tiene fecha de vencimiento (limitación del plugin): solicitar otro invalida el anterior. La respuesta de `forgot-password` no espera al envío del correo.

## 3. Catálogos

Implementado en la Fase 2. Esquemas en `packages/validation/src/catalog.ts`.

### `GET /catalog`

Catálogo global para uso sin conexión. Requiere sesión.

- Query: `since` (opcional, entero ≥ 0: el `catalogVersion` que tiene el cliente). Otro valor: `422`.
- `200 { data: { catalogVersion, mealTypes[], ingredients[], units[] } }` (`catalogSchema`).
- `304` con cuerpo vacío si `since` es igual al `catalogVersion` actual. Con cualquier otro valor (menor, o mayor porque la base del servidor se restauró) responde `200` con el catálogo completo.
- `mealTypes[]`: `{ key, name, sortOrder }`, ordenados por `sortOrder` (momento del día, Q-11). Son 11: la semilla 2 (`CATALOG_SEED_VERSION = 2`) agregó `complemento` («Complemento», `sortOrder` 11, al final). En una base existente se inserta al arrancar el servidor con la semilla nueva, y `catalogVersion` sube, así que los dispositivos vuelven a descargar el catálogo.
- `ingredients[]`: `{ uid, name, synonyms[] }`, ordenados por nombre sin distinguir mayúsculas ni acentos. `synonyms` son textos ya normalizados.
- `units[]`: `{ uid, name, namePlural, abbreviation | null, dimension, baseFactor: { num, den } | null }`, en el orden del catálogo (agrupadas por dimensión; las promovidas por moderación, al final).
- Solo trae entradas globales activas. Los `uid` globales son estables: los define la semilla de `packages/shared/src/catalog/seed.ts`.
- **`catalogVersion`** es un entero que solo crece. Empieza en `CATALOG_SEED_VERSION` y aumenta en uno cada vez que cambian los datos globales: una semilla nueva (al arrancar el servidor con un `CATALOG_SEED_VERSION` distinto) o una promoción desde moderación (§12). También lo entrega `GET /sync/status`, así que el cliente sabe si debe volver a pedir el catálogo sin descargarlo.
- El cliente lo pide al iniciar sesión, cuando `GET /sync/status` anuncia una versión mayor y, como máximo, una vez cada 15 días.

### Ingredientes personalizados

Recurso sincronizable (patrón de §1). Llegan al cliente por el feed de cambios (`entity: "ingredient"`), no por `/catalog`.

```jsonc
{ "uid": "…", "version": 1, "updatedAt": "…", "deletedAt": null,
  "name": "Flor de jamaica seca", "scope": "custom",
  "mergedIntoUid": null }      // uid del ingrediente global en el que moderación lo unificó, o null
```

| Método y ruta | Descripción |
|---|---|
| `PUT /ingredients/:uid` | Crea o renombra. `data: { name }`. `201`/`200 { data }` |
| `DELETE /ingredients/:uid?baseVersion=N` | Borrado lógico. `204`. `409 IN_USE` si alguna receta viva del usuario lo usa |

- `name`: requerido, 1 a 80 caracteres tras recortar y colapsar espacios.
- Dos nombres son el mismo si coinciden tras `normalizeName` (minúsculas, sin acentos, espacios colapsados).
- **Resolución contra el catálogo global.** Si el nombre coincide con el nombre o con un sinónimo de un ingrediente global activo, el servidor **no crea ni modifica nada** y responde:

  ```jsonc
  // 200
  { "data": { "uid": "<uid global>", "name": "Jitomate", "synonyms": ["tomate rojo"] },   // como en GET /catalog
    "meta": { "resolvedTo": "global", "globalUid": "<uid global>" } }
  ```

  El cliente descarta su registro local con el `uid` que envió y usa `globalUid` en su lugar (incluidas las recetas pendientes de enviar que lo referencien). No consume número de secuencia ni aparece en el feed. Repetir la petición da la misma respuesta. La comprobación va después de la de propietario (un `uid` ajeno sigue respondiendo `404`) y antes que las de versión, así que no depende de `baseVersion`.
- **Si el registro personalizado ya existía** (se renombra a un nombre global, o el global apareció después por una promoción), la respuesta es la misma y **el registro existente queda intacto**: conserva su nombre y su versión, y las recetas que lo usan siguen funcionando. El cliente reemplaza sus referencias por `globalUid`, vuelve a guardar esas recetas y entonces elimina el personalizado con `DELETE` (que responde `IN_USE` mientras alguna receta viva lo use). El servidor nunca borra ni reasigna por su cuenta.
- **Duplicado propio:** si el usuario ya tiene otro ingrediente personalizado vivo con ese nombre, `409 DUPLICATE` con `details: [{ path: "name", message, existingUid }]`. Al eliminar uno, su nombre queda libre.
- Un `uid` de un ingrediente global no se puede escribir ni borrar: `404`.
- Un personalizado unificado por moderación (`mergedIntoUid` con valor) sigue siendo utilizable y editable por su dueño.

### Unidades personalizadas

`PUT /units/:uid` y `DELETE /units/:uid?baseVersion=N`, con las mismas reglas. Feed: `entity: "unit"`.

```jsonc
{ "uid": "…", "version": 1, "updatedAt": "…", "deletedAt": null,
  "name": "Charola", "namePlural": "Charolas", "scope": "custom", "mergedIntoUid": null }
```

- `data: { name, namePlural? }`. `name`: 1 a 40 caracteres. `namePlural`: opcional, máximo 40; vacío o ausente se guarda como `null`.
- Una unidad personalizada siempre es `dimension: other` sin factor: nunca se convierte. El cliente la trata así aunque el recurso no traiga esos campos.
- Resolución contra el catálogo global: el nombre coincide con el **nombre, el plural o la abreviatura** de una unidad global ("Kilogramo", "kilogramos" y "KG" son la misma). La respuesta lleva en `data` la unidad global como en `GET /catalog` (`{ uid, name, namePlural, abbreviation, dimension, baseFactor }`) y el mismo `meta`.
- El duplicado propio se compara solo por `name`.

## 4. Tiendas

Primer recurso sincronizable e implementación de referencia del patrón de §1.

```jsonc
{ "uid": "…", "version": 2, "updatedAt": "2026-12-08T03:18:36.481Z", "deletedAt": null,
  "name": "Súper Mercado", "description": "El de la esquina" }   // description: texto o null
```

| Método y ruta | Descripción |
|---|---|
| `GET /stores` | Tiendas vivas del usuario, ordenadas por nombre (sin distinguir mayúsculas ni acentos). `200 { data: [tienda…] }`, completa y sin paginar |
| `PUT /stores/:uid` | `data: { name, description? }`. `201`/`200 { data: tienda }`. `409 DUPLICATE` con `details: [{ path: "name", … }]` si el usuario ya tiene otra tienda viva con ese nombre |
| `DELETE /stores/:uid?baseVersion=N` | Borrado lógico. `204`. No toca recetas |

- `name`: requerido, 1 a 60 caracteres. `description`: opcional, máximo 200; vacío o ausente se guarda como `null`. En ambos se recortan los extremos y se colapsan los espacios repetidos.
- Dos nombres son el mismo si coinciden tras `normalizeName` de `packages/shared` (minúsculas, sin acentos, espacios colapsados): "Súper  Mercado" y "super mercado" chocan. La regla solo aplica entre tiendas vivas del mismo usuario: al eliminar una, su nombre queda libre.
- Esquemas: `storeDataSchema`, `storeWriteSchema` y `storeSchema` en `packages/validation/src/store.ts`.

## 5. Recetas

Implementado en la Fase 2; `GET /recipes/public`, en la Fase 3. Esquemas en `packages/validation/src/recipe.ts` y `public-recipe.ts`.

### Representación

```jsonc
{
  "uid": "…", "version": 2, "updatedAt": "…", "deletedAt": null,
  "name": "Sopa de fideo",
  "visibility": "private",                 // private | public
  "servings": 4,
  "mealTypes": ["comida", "cena"],         // en el orden del catálogo (sortOrder), sin repetidos
  "durationMinutes": 25,                   // o null
  "difficulty": "easy",                    // easy | medium | hard | null
  "cost": "low",                           // low | medium | high | null
  "ingredients": [
    { "ingredientUid": "…", "ingredientName": "Jitomate",
      "quantity": { "num": 1, "den": 2, "text": "2/4" },
      "unitUid": "…", "unitName": "Kilogramo", "unitNamePlural": "Kilogramos",   // plural o null
      "storeUid": "…", "storeName": "Mercado" }      // store* nulos si no tiene
  ],
  "steps": [ { "text": "Licúa la mitad del caldo…" } ],
  "image": { "url": "…", "thumbnailUrl": "…", "width": 1200, "height": 1200 },   // o null
  "videoUrl": "https://www.youtube.com/watch?v=dQw4w9WgXcQ",                      // o null
  "owner": { "username": "gabriel" },
  "isOwner": true,
  "isSaved": false,
  "copiedFrom": null,                      // o { "recipeUid": "…", "authorName": "ana" } en una copia (§6)
  "share": null                            // o { "token": "…", "createdAt": "…" }: solo el dueño (§6, "Receta compartida")
}
```

Es exactamente `recipeSchema`. Reglas de la respuesta:

- `ingredients` y `steps` salen en el orden exacto en que se guardaron.
- `quantity.num`/`den` es la fracción **reducida** (`2/4` → `1/2`, `1 1/4` → `5/4`); `quantity.text` es lo que escribió el usuario.
- `ingredientName`, `unitName` y `unitNamePlural` son los nombres actuales del ingrediente y la unidad referenciados (globales o personalizados del dueño), no una copia: renombrar un personalizado cambia lo que devuelven sus recetas sin cambiar la `version` de estas.
- `storeUid` y `storeName` van en `null` cuando la línea no tiene tienda, **cuando la tienda fue eliminada** (la receta no cambia de versión por ello) y **siempre que quien lee no es el dueño**: las tiendas son privadas de cada usuario.
- `owner` contiene solo `username`. `isOwner` indica si quien lee es el dueño.
- `isSaved`: si quien lee tiene una **copia viva** de la receta (una receta suya con `copiedFrom.recipeUid` igual a esta, §6), o un enlace de guardada vivo que la conversión de arranque todavía no alcanzó. El cliente lo usa para mostrar "Ver mi copia" en lugar de "Guardar". La consulta vive en un único punto (`apps/backend/src/recipes/saved.ts`). En recetas propias siempre es `false`.
- `copiedFrom`: `null`, o el crédito de una copia: el `uid` de la receta copiada y el `username` de su autor, **copiados al guardar** (no es una relación viva: no cambia si el autor edita o elimina la suya). Lo pone solo el servidor; `PUT /recipes/:uid` lo conserva e ignora lo que mande el cliente. Si la copia se hace pública, quien la lea ve el crédito.
- `mealTypes` se devuelve en el orden del catálogo, no en el que se envió.
- `videoUrl` (TASKS O.4): video de YouTube de la receta, siempre en la forma canónica `https://www.youtube.com/watch?v=<id>`, o `null`. Es parte pública de la receta: lo ve cualquiera que pueda leerla (también quien no es el dueño) y las copias lo conservan (§6). El resumen de `GET /recipes/public` no lo trae.
- `image.url` y `image.thumbnailUrl` son URL absolutas (ver "Imagen").
- `share`: el enlace con que el dueño compartió la receta (§6, "Receta compartida"), o `null`. **Solo lo recibe el dueño** (sus respuestas y su feed); cualquier otro lector, y la lectura compartida, siempre reciben `null`.

### Endpoints

| Método y ruta | Descripción | Permiso |
|---|---|---|
| `GET /recipes/:uid` | Detalle. `200 { data: receta }` | Dueño (si no está eliminada), o cualquier usuario con sesión si es pública y viva. En otro caso `404` |
| `PUT /recipes/:uid` | Crea o reemplaza (patrón idempotente). `201`/`200 { data: receta }` | Solo dueño. Receta pública viva ajena: `403`. Privada o eliminada ajena: `404` |
| `DELETE /recipes/:uid?baseVersion=N` | Borrado lógico. `204` | Igual que `PUT` |
| `PUT /recipes/:uid/image` | Sube o reemplaza la imagen. `200 { data: receta }` | Igual que `PUT` |
| `DELETE /recipes/:uid/image` | Quita la imagen. `200 { data: receta }` | Igual que `PUT` |
| `GET /recipes/public` | Búsqueda global de recetas públicas. `200 { data: [resumen…], meta }` | Autenticado |
| `POST /recipes/:uid/copies` | Guarda una copia propia de la receta pública ajena `:uid` (§6). `201`/`200 { data: receta }` | Autenticado. Receta privada, eliminada o inexistente: `404`; propia: `422` |
| `PUT /recipes/:uid/share` | Crea el enlace para compartir (§6). `201`/`200 { data: { token, createdAt } }` | Solo dueño, receta viva (también privada). Ajena, eliminada o inexistente: `404` |
| `DELETE /recipes/:uid/share` | Revoca el enlace. `204` | Igual que `PUT /recipes/:uid/share` |

Las recetas propias no tienen endpoint de listado: llegan por el feed de cambios (`entity: "recipe"`, con la receta completa en `record`) y se filtran en local. El feed solo trae recetas del propio usuario.

### Validación de `PUT /recipes/:uid`

`data` (`recipeDataSchema`); lo que no cumple responde `422 VALIDATION_ERROR` con un `details[]` por campo:

| Campo | Regla |
|---|---|
| `name` | Requerido, 1 a 120 caracteres tras recortar y colapsar espacios |
| `visibility` | `private` (por defecto) o `public` |
| `servings` | Entero de 1 a 100 |
| `mealTypes` | Lista con al menos una clave del catálogo; los repetidos se descartan. Una clave desconocida: `422 VALIDATION_ERROR` con `path` `mealTypes.N` |
| `durationMinutes` | Entero de 1 a 1440, o `null`/ausente |
| `difficulty`, `cost` | Uno de sus valores, o `null`/ausente |
| `ingredients` | De 1 a 100. Cada uno: `ingredientUid` y `unitUid` (UUID), `quantity`, `storeUid` (UUID, `null` o ausente) |
| `ingredients[].quantity` | `{ num, den, text }`: `num` y `den` enteros positivos; `text` debe leerse como esa misma fracción según `parseQuantity` de `packages/shared` (`1`, `1/2`, `1.5`, `1,5`, `1 1/4`). Se guarda reducida |
| `steps` | De 1 a 100. Cada uno `{ text }`, 1 a 2000 caracteres de texto plano; se conservan los saltos de línea |
| `videoUrl` | Opcional. Ausente, `null`, vacío o solo espacios: `null` (`PUT` reemplaza la receta completa, así que omitirlo lo quita). Un enlace de video de YouTube en cualquier forma común (`youtube.com/watch?v=`, `m.`/`music.youtube.com`, `youtu.be/`, `/shorts/`, `/embed/`, `/live/`, con o sin `https://`, máx. 300 caracteres) se guarda como `https://www.youtube.com/watch?v=<id>`. Cualquier otra cosa: `422` en `path` `videoUrl` con "Pega un enlace de un video de YouTube (youtube.com o youtu.be)." |

**Referencias.** Superada la validación anterior, y dentro de la misma transacción de la escritura, se comprueba cada referencia:

- `ingredientUid` y `unitUid`: una entrada global, o una personalizada **viva y del propio usuario** (las unificadas por moderación siguen valiendo).
- `storeUid`: una tienda **viva y del propio usuario**. Una tienda eliminada ya no se puede referenciar: el cliente debe enviar `null` en esa línea.
- `mealTypes`: claves existentes en el catálogo del servidor.

Si alguna falla: `422 REFERENCE_NOT_FOUND` con `details: [{ path, message }]`, un elemento por cada referencia que falla, con `path` como `ingredients.2.ingredientUid`, `ingredients.2.unitUid`, `ingredients.2.storeUid` o `mealTypes.0`. No se escribe nada ni se consume número de secuencia. Como el orden de envío importa, el cliente manda antes los ingredientes, unidades y tiendas nuevos que la receta que los usa, y si un `PUT /ingredients` o `PUT /units` se resolvió a un global (§3) sustituye el `uid` en la receta antes de enviarla.

`PUT` reemplaza la receta completa (ingredientes y pasos incluidos) pero **no toca la imagen**, que tiene sus propios endpoints.

**Eliminar una tienda** no modifica las recetas que la usan: siguen leyéndose igual, con esa línea sin tienda.

### Imagen

```
PUT /api/recipes/:uid/image
Idempotency-Key: <opId>
Content-Type: multipart/form-data      # un solo archivo, en el campo "file"
```

```
DELETE /api/recipes/:uid/image
Idempotency-Key: <opId>
```

- Ambas exigen `Idempotency-Key` (`400` si falta) y responden `200 { data: receta }` con la receta completa.
- **No llevan `baseVersion`.** Es una excepción documentada al patrón de §1: la imagen se reemplaza entera y gana la última escritura. Aun así cada cambio incrementa `version` y toma un `changeSeq`, así que los demás dispositivos lo reciben por el feed. Como la versión cambia, el cliente debe tomar la `version` de la respuesta antes de enviar otro `PUT /recipes/:uid`.
- **Reintento:** si el `Idempotency-Key` es el de la última operación aplicada a la receta, responde `200` con el estado actual sin volver a guardar el archivo ni crear versión.
- `DELETE` sobre una receta sin imagen responde `200` con la receta tal cual, sin versión nueva.
- Receta inexistente, eliminada o privada de otro usuario: `404`. Pública de otro usuario: `403`.

Validación del archivo, siempre en el servidor y en este orden:

| Comprobación | Si falla |
|---|---|
| Exactamente un archivo, en el campo `file` (ni otros campos de archivo, ni dos archivos, ni cuerpo JSON) y no vacío | `422 VALIDATION_ERROR` con `details[0].path` = `file` |
| Tamaño máximo 5 MB (5 242 880 bytes) | `413 FILE_TOO_LARGE`. El servidor deja de leer el cuerpo al pasar el límite |
| Tipo real por los primeros bytes del contenido: JPEG, PNG o WebP | `415 UNSUPPORTED_MEDIA_TYPE` |
| La imagen se decodifica completa y no pasa de 40 megapíxeles | `415 UNSUPPORTED_MEDIA_TYPE` |

**El `Content-Type` de la parte y el nombre del archivo que declara el cliente se ignoran por completo:** un PNG enviado como `image/jpeg` o llamado `foto.jpg` se acepta y se guarda como PNG; un texto llamado `foto.jpg` se rechaza con `415`. El nombre con el que se guarda lo genera el servidor.

Procesamiento: la imagen se rota según su orientación EXIF, se recomprime y se genera una copia reducida. La respuesta es `image: { url, thumbnailUrl, width, height }`:

- `url`: la imagen completa. `thumbnailUrl`: copia de 480 px de lado mayor como máximo (la que usan las tarjetas); si la imagen original es menor que eso no hay copia y `thumbnailUrl` es igual a `url` (o a la miniatura de 245 × 156 de Strapi si solo existe esa).
- `width` y `height`: dimensiones de la imagen completa, ya rotada.
- Ambas URL son absolutas: se construyen con `PUBLIC_URL` (o `http://host:puerto` si no está definida). Con un proveedor de almacenamiento externo son las URL que entregue el proveedor.
- Con el proveedor local las imágenes se sirven desde `/uploads/…` **sin autenticación**: el nombre es aleatorio e imposible de adivinar (más de 128 bits), pero quien tenga la URL puede ver la imagen, también la de una receta privada.

Ciclo de vida del archivo: al reemplazar o quitar la imagen, el archivo anterior y su copia reducida se eliminan del almacenamiento una vez confirmado el cambio. Eliminar la receta (borrado lógico) **no** elimina el archivo: lo elimina la purga programada cuando borra físicamente la receta, pasado el periodo de retención (DATABASE.md §6).

Las rutas genéricas `/api/upload*` no existen (§1): la única forma de subir un archivo es esta.

### `GET /recipes/public`

Implementado en la Fase 3. Query: `publicRecipesQuerySchema`; respuesta: `publicRecipesPageSchema`.

| Query | Tipo | Regla |
|---|---|---|
| `q` | texto, máx. 120 | Busca el texto en cualquier parte del nombre, sin distinguir acentos ni mayúsculas (se compara `normalizeName` de ambos lados). `%` y `_` son caracteres literales. Vacío equivale a no enviarlo |
| `mealTypes` | lista separada por comas | Coincide con cualquiera |
| `servingsMin`, `servingsMax` | entero, 1 a 100 | |
| `durationMin`, `durationMax` | minutos, 1 a 1440 | Excluye recetas sin duración si se usa cualquiera de los dos |
| `difficulty` | lista | Coincide con cualquiera |
| `cost` | lista | Coincide con cualquiera |
| `seed` | texto, máx. 40 | Solo sin filtros: orden pseudoaleatorio estable para esa semilla |
| `page` | entero, 1 a 10000 | Por defecto 1 |
| `pageSize` | entero, 1 a 18 | Máximo y valor por defecto: 18 |

Un valor fuera de regla (clave desconocida, mínimo mayor que el máximo, `pageSize=19`) responde `422 VALIDATION_ERROR` con `details[].path` = el parámetro.

```jsonc
{ "data": [ { "uid": "…", "version": 3, "name": "Sopa de fideo", "mealTypes": ["comida", "cena"],
              "servings": 4, "durationMinutes": 25, "difficulty": "easy", "cost": "low",
              "image": { "url": "…", "thumbnailUrl": "…", "width": 1200, "height": 1200 },   // o null
              "owner": { "username": "gabriel" }, "isOwner": false, "isSaved": true } ],
  "meta": { "page": 1, "pageSize": 18, "total": 57, "hasMore": true } }
```

- Devuelve recetas públicas vivas **de todos los usuarios, incluido el propio**, en forma resumida (`publicRecipeSummarySchema`): sin ingredientes, pasos ni tiendas. `version` permite saber si una copia local está al día. `isSaved` es real; en las propias siempre `false`.
- Nunca incluye recetas privadas, eliminadas ni de un usuario borrado desde el panel.
- **Orden.**
  - Con `q`: relevancia del nombre (nombre igual al texto, después nombre que empieza con el texto, después el resto) y, a igual relevancia, la modificada más recientemente primero.
  - Con filtros pero sin `q`: la modificada más recientemente primero.
  - Sin filtros y con `seed`: orden pseudoaleatorio que depende solo de la semilla y de la receta (`md5(seed || uid)`). El cliente envía como `seed` la fecha local del día, de modo que la selección inicial cambia como máximo una vez al día y las páginas de una misma semilla no repiten ni saltan recetas. Con filtros o `q`, `seed` se ignora.
  - Sin filtros ni `seed`: la modificada más recientemente primero.
- "Fecha" es `updatedAt` (la última escritura de la receta, incluida su imagen); el desempate final es el id interno, así que el orden es total.
- `meta.total` cuenta todos los resultados del filtro; `hasMore` es `page * pageSize < total`. Una página más allá del final responde `200` con `data: []` y el `total` real.
- Los resultados son los actuales en cada petición: una receta publicada, despublicada o editada entre dos páginas puede desplazar una posición (salvo en el orden por semilla, que solo cambia cuando entra o sale una receta).
- Una página se arma con un número fijo de consultas, sea cual sea su tamaño: el conteo, los ids de la página, las filas, las de cada relación (dueño, tipos de comida, imagen) y una para los enlaces de guardada del usuario. Nunca una por receta.
- Límite: 60 por minuto por usuario (§10).

## 6. Recetas guardadas (copias)

Desde el 14 dic 2026, **guardar la receta pública de otra persona crea una copia propia** (`recipes/copy.ts`). La copia es una receta normal de quien la guarda: privada, editable, eliminable, se puede hacer pública y llega por el feed (`entity: "recipe"`). Ya no importa si el autor edita, oculta o elimina la suya.

### `POST /recipes/:uid/copies`

```jsonc
// Cabecera Idempotency-Key obligatoria (400 si falta). Body (recipeCopySchema):
{ "data": { "uid": "<uid nuevo de la copia, generado por el cliente>" } }

// 201: la copia, con la forma de §5
{ "data": { "uid": "<uid enviado>", "version": 1, "visibility": "private", "isOwner": true, "isSaved": false,
            "copiedFrom": { "recipeUid": "<:uid>", "authorName": "ana" }, /* …resto de la receta… */ } }
```

Qué se copia:

- Todo (nombre, raciones, tipos de comida, duración, dificultad, costo, ingredientes con sus cantidades tal como se escribieron, pasos) **excepto "Dónde comprar"**: `storeUid` queda en `null` en todos los ingredientes (las tiendas son privadas del autor). El video (`videoUrl`) se conserva.
- `visibility` siempre `private`.
- **La imagen se duplica** como archivo propio (con su miniatura y su copia reducida): si el autor la cambia, la quita o la purga se lleva, la copia conserva la suya. Si el archivo original no se puede leer del almacenamiento, la copia se hace sin imagen (queda un aviso en el log).
- **Ingredientes y unidades**: los del catálogo global se referencian igual. Un personalizado del autor no se puede referenciar (es privado); para cada uno la copia usa, en este orden: el global en que la moderación lo fusionó, el global con ese nombre, un personalizado vivo de quien guarda con el mismo nombre normalizado (la regla de duplicados de §3) o, si no hay, **uno nuevo de quien guarda** con ese nombre (versión 1, su número de secuencia y su entrada en el feed, antes que la receta).
- `copiedFrom` = `{ recipeUid: <:uid>, authorName: <username del autor> }`. Una copia de una copia guarda la receta que se copió y su autor inmediato.

Reglas, dentro de una transacción con el bloqueo de quien guarda:

| Situación | Resultado |
|---|---|
| `:uid` no es un UUID | `404 NOT_FOUND` |
| La receta no existe, está eliminada o es privada (de otro usuario) | `404 NOT_FOUND`, idéntico en los tres casos; no se escribe nada |
| La receta es propia (pública o privada) | `422 VALIDATION_ERROR` con `details: [{ path: "sourceUid", … }]`, "No puedes guardar una receta tuya." (no filtra nada: es del propio usuario; mismo criterio que tenía `PUT /saved-recipes`) |
| `data.uid` ausente o no es UUID | `422 VALIDATION_ERROR` con `path` `uid` (`data` si falta el objeto) |
| El `uid` ya es **esta misma copia** (reintento, con la misma u otra `Idempotency-Key`) | `200` con la copia como está, sin escribir |
| El `uid` es otra receta propia | `409 VERSION_CONFLICT` con esa receta en `details.current` (§1) |
| El `uid` es una receta de otro usuario | `404` (privada) o `403` (pública viva), como `PUT /recipes/:uid` |
| El usuario ya tiene **otra** copia viva de esa receta (otro dispositivo, o un `uid` nuevo tras perder la respuesta) | `200` con la copia existente y `meta: { "resolvedTo": "existing", "existingUid": "…" }`; no se escribe nada. Dos peticiones simultáneas crean una sola copia (índice único, DATABASE.md §5) |

Límite: el de escrituras sincronizables (§10). La copia aparece en el feed de quien guarda, nunca en el del autor. Después de guardar, `isSaved` de la receta original es `true` para ese usuario hasta que elimine su copia; eliminada, puede volver a guardarla (copia nueva, `uid` nuevo).

**Planes.** Si un plan recibe el `uid` de una receta ajena de la que el usuario tiene una copia viva, la comida se guarda apuntando a **la copia** (su `uid` y su nombre); así sigue funcionando una escritura encolada por un cliente que aún conocía el original.

### Receta compartida

Implementado el 22 dic 2026 (TASKS P.1; `apps/backend/src/recipes/share.ts`; pruebas en `tests/api/shared-recipes.test.ts`). Esquemas en `packages/validation/src/shared-recipe.ts`. El dueño comparte **cualquier receta suya, también privada**, con un enlace `SHARED_RECIPE_PATH` + token (`packages/shared`). Quien tiene el enlace **la ve sin cuenta**; guardar una copia exige sesión.

| Método y ruta | Quién | Descripción |
|---|---|---|
| `PUT /recipes/:uid/share` | Dueño | Crea el enlace: `201 { data: { token, createdAt } }` (`recipeShareResponseSchema`). Si ya existe: `200` con el mismo, sin escribir |
| `DELETE /recipes/:uid/share` | Dueño | Revoca el enlace. `204`. Sin enlace: `204` sin cambios |
| `GET /shared-recipes/:token` | **Cualquiera, con o sin sesión** | Lee la receta (`sharedRecipeSchema`) |
| `POST /shared-recipes/:token/copies` | Cualquier usuario con sesión | Guarda una copia (`sharedRecipeCopySchema`); mismas reglas y respuestas que `POST /recipes/:uid/copies` |

**El enlace.** Mismo token que la lista compartida (§7): 32 bytes aleatorios en base64url (43 caracteres), guardado en la receta junto con su SHA-256 (índice único parcial); se busca por el hash y se compara en tiempo constante (`apps/backend/src/utils/share-token.ts`, compartido con las listas). Crearlo y revocarlo son una versión nueva de la receta (`version + 1` y un `changeSeq` del dueño): `share` llega por el feed a sus otros dispositivos. `PUT /recipes/:uid` no lo toca. Las dos rutas del dueño aceptan `Idempotency-Key` opcional y cuentan como escrituras sincronizables. Otro usuario (aunque la receta sea pública), una receta eliminada o un `uid` inexistente: `404`, sin escribir. Eliminar la receta deja el enlace sin efecto al instante; revocar y volver a compartir da un token nuevo y el anterior deja de funcionar.

> Igual que en la lista, `PUT /share` responde solo `share`: el cliente toma la nueva `version` de la receta del feed antes de editarla; si no, su `PUT /recipes/:uid` responde `409 VERSION_CONFLICT` con la receta actual.

**`GET /shared-recipes/:token`**

```jsonc
{ "data": { "recipe": { /* §5 como la ve otro usuario: storeUid/storeName null, share null */ },
            "ownerName": "gabriel", "isOwner": false, "copyUid": null } }
```

- Ruta pública: sin cabecera `Authorization` responde igual, con `isOwner: false` y `copyUid: null`. Con un access token válido calcula `isOwner` (también `recipe.isOwner`) y `copyUid`, el `uid` de la copia viva de quien lee (`recipe.isSaved` es `true` en ese caso). Un token de acceso **inválido o vencido** responde `401` como en cualquier ruta: el cliente lo renueva o repite la petición sin él.
- La receta sale como la ve cualquier otro usuario, **también para el dueño**: sin tiendas y con `share: null`. Las URL de imagen son las mismas que las de una receta pública. Nunca lleva el token, el id ni el correo del dueño; `ownerName` es su `username`.
- Una receta privada compartida sigue siendo privada en todo lo demás: no aparece en `GET /recipes/public` y `GET /recipes/:uid` sigue respondiendo `404` a otros usuarios.
- Token mal formado, desconocido, revocado, de una receta eliminada o de un dueño que ya no existe: `404 NOT_FOUND` idéntico.
- Cabeceras `Cache-Control: no-store` y `X-Robots-Tag: noindex` (también en el `POST`).
- Límite propio **por IP** (§10), con o sin sesión.

**`POST /shared-recipes/:token/copies`** — cabecera `Idempotency-Key` obligatoria y body `{ "data": { "uid": "…" } }`. Copia la receta detrás del enlace **aunque sea privada**; todo lo demás es la copia de §6: sin tiendas, conserva el video, duplica la imagen, `copiedFrom = { recipeUid, authorName }`, `201` nueva; `200` si el `uid` ya es esa copia; `200` con `meta: { resolvedTo: "existing", existingUid }` si ya hay otra copia viva; `422` "No puedes guardar una receta tuya." para el dueño; `401` sin sesión; `404` con un token malo, revocado o de una receta eliminada (el enlace se vuelve a comprobar dentro de la transacción de la copia). La copia ya hecha no depende del enlace: revocarlo no la toca. `POST /recipes/:uid/copies` con el `uid` de la receta privada sigue respondiendo `404`.

### Enlaces de guardada (heredado)

Antes de las copias, guardar creaba un **enlace** `saved-recipe` hacia la receta ajena. Las rutas siguientes **se mantienen sin cambios** para los clientes anteriores a las copias (una pestaña o una app sin actualizar durante el despliegue): el cliente nuevo no las usa. Cada arranque del backend convierte los enlaces vivos en copias (DATABASE.md §6, "Recetas guardadas → copias"): crea la copia, reapunta los planes y las listas de ese usuario y elimina lógicamente el enlace, todo con su entrada en el feed. Un enlace creado después por un cliente viejo sigue valiendo (planes, `isSaved`) hasta el siguiente arranque, que lo convierte.

Decisión: `PUT /saved-recipes` sigue creando un enlace en lugar de responder con una copia porque un cliente viejo guarda enlaces en su base local y no sabría qué hacer con una respuesta distinta; la conversión al arrancar evita que esos enlaces se queden.

```jsonc
{ "uid": "…", "version": 1, "updatedAt": "…", "deletedAt": null, "recipeUid": "…" }   // savedRecipeSchema
```

| Método y ruta | Descripción |
|---|---|
| `PUT /saved-recipes/:uid` | `{ baseVersion, data: { recipeUid } }`. Guarda (enlace). `201`/`200 { data: enlace }` |
| `DELETE /saved-recipes/:uid?baseVersion=N` | Quita de guardadas (borrado lógico del enlace). `204`. No afecta la receta original |
| `POST /saved-recipes/check` | Refresca las copias locales de recetas ajenas |

No hay listado: los enlaces llegan por el feed. Todas exigen sesión; el enlace de otro usuario responde `404` (§11).

### `PUT /saved-recipes/:uid`

Sigue la tabla de §1 con estas reglas propias, que se evalúan dentro de la transacción:

| Situación | Resultado |
|---|---|
| `recipeUid` ausente o no es un UUID | `422 VALIDATION_ERROR` con `path` `recipeUid` |
| La receta no existe, está eliminada o es privada de otro usuario | `404 NOT_FOUND` (no se distinguen) |
| La receta es propia (pública o privada) | `422 VALIDATION_ERROR` con `details: [{ path: "recipeUid", … }]`, "No puedes guardar una receta tuya." |
| El usuario ya tiene **otro** enlace vivo hacia esa receta (la guardó desde otro dispositivo, o reintenta con un `uid` nuevo) | `200` con el enlace existente y `meta`; no se escribe nada |

```jsonc
// 200: ya estaba guardada con otro uid
{ "data": { "uid": "<uid existente>", "version": 1, "updatedAt": "…", "deletedAt": null, "recipeUid": "…" },
  "meta": { "resolvedTo": "existing", "existingUid": "<uid existente>" } }
```

- En ese caso el cliente descarta su registro local con el `uid` que envió y conserva el de `existingUid` (que además le llega por el feed). No consume número de secuencia. Igual que la resolución de ingredientes (§3), va después de la comprobación de propietario y antes que las de versión. Solo aplica si la receta es guardable en ese momento; si ya no es visible responde `404`.
- Dos peticiones simultáneas que guardan la misma receta con `uid` distintos crean un solo enlace: una responde `201` y la otra `200` con ese enlace. Lo respalda un índice único (DATABASE.md §5).
- Un enlace quitado no revive: `PUT` sobre su `uid` responde `409 VERSION_CONFLICT` (§1). Para volver a guardar la receta el cliente usa un `uid` nuevo (`201`).

### `POST /saved-recipes/check`

```jsonc
// Body (savedRecipesCheckSchema); máximo 500 elementos, 422 si hay más o falta `items`
{ "items": [ { "recipeUid": "…", "version": 3 } ] }

// 200 (savedRecipesCheckResponseSchema)
{ "data": { "updated": [ /* receta completa (§5)… */ ], "unavailable": [ "<recipeUid>" ] } }
```

- `version` es la que tiene la copia local; `0` pide la receta sin condición (primera descarga tras guardar).
- Cada `recipeUid` cae en exactamente uno de tres casos:
  - **`updated`**: quien pregunta puede leerla y su versión es distinta de la enviada. Trae la receta completa con las mismas reglas de lectura que `GET /recipes/:uid`: para quien no es dueño, `storeUid` y `storeName` van en `null`; `isSaved` es real.
  - **`unavailable`**: no existe, está eliminada o es privada de otro usuario (no se distinguen).
  - **En ninguna de las dos**: sigue disponible y la copia local está al día.
- La regla de visibilidad es la de `GET /recipes/:uid`, no "tener un enlace": sirve para cualquier receta pública de la que el cliente guarde copia. Preguntar por una receta propia devuelve la propia.
- Ambas listas conservan el orden del body; un `recipeUid` repetido cuenta una vez (la primera).
- No escribe nada ni lleva `Idempotency-Key`. Número fijo de consultas, sea cual sea el tamaño de la lista.
- Límite: 60 por minuto por usuario, con contador propio (§10).

### Cuando el dueño vuelve privada o elimina la receta (decisión Q-05)

Quien la guardó la pierde: deja de poder leerla.

- `GET /recipes/:uid` responde `404`, desaparece de `GET /recipes/public` y no se puede volver a guardar (`404`).
- **El enlace `saved-recipe` no se modifica**: sigue vivo, apuntando a una receta que su dueño ya no puede leer, y **el feed del usuario no registra nada** (el servidor no escribe en la secuencia de un usuario por una acción de otro).
- El cliente se entera por `POST /saved-recipes/check`, que devuelve ese `recipeUid` en `unavailable`. Por eso debe llamarlo con todas sus guardadas en cada sincronización (al abrir la app, al recuperar la conexión y al refrescar), no solo al recibir cambios en el feed. Con la respuesta marca la copia local como "ya no disponible" y la deja fuera de planes nuevos; los planes ya aceptados conservan nombre y lista de compras.
- El usuario puede quitar el enlace de una receta no disponible con el `DELETE` normal.
- **Si la receta vuelve a ser pública**, el enlace que nunca se quitó vuelve a valer: `isSaved` es `true` otra vez y `check` la devuelve en `updated` (su versión cambió al menos dos veces). El cliente quita entonces la marca de "no disponible". Un enlace que el usuario quitó no revive. Una receta eliminada no puede volver (§1).

## 7. Planes y listas de compras

### Plan

Estado: **implementado en la Fase 4** (`apps/backend/src/sync/entities/pantry-plan.ts`, `src/plans/`; pruebas en `tests/api/pantry-plans.test.ts`). Esquemas: `planDataSchema`, `planWriteSchema` y `planSchema` en `packages/validation`.

```jsonc
{
  "uid": "…", "version": 1, "updatedAt": "…", "deletedAt": null,
  "name": "Semana del 7 dic 2026",
  "planType": "week",                       // day | week | custom
  "startDate": "2026-12-07", "endDate": "2026-12-13",
  "mealTypes": ["almuerzo", "comida", "cena"],
  "filters": { "durationMin": 30, "durationMax": 120, "difficulties": ["easy"], "costs": ["low", "medium"] },
  "meals": [
    { "date": "2026-12-07", "mealType": "comida", "seq": 0, "recipeUid": "…", "recipeName": "Pollo con arroz" },
    { "date": "2026-12-07", "mealType": "complemento", "seq": 0, "recipeUid": "…", "recipeName": "Arroz rojo" },
    { "date": "2026-12-07", "mealType": "complemento", "seq": 1, "recipeUid": null, "recipeName": null }
  ]
}
```

- `mealTypes` sale en el orden del catálogo, sin repetidos, sea cual sea el orden enviado.
- `meals` sale ordenado por `date`, dentro del día por el orden de catálogo del tipo de comida y, dentro del tipo, por `seq`. El orden enviado no se conserva.
- **Espacio** = `(date, mealType, seq)`. `seq` es la posición del espacio entre los de ese día y tipo: siempre `0` para los tipos que van una vez al día; los tipos repetibles (`REPEATABLE_MEAL_TYPES`, hoy solo `complemento`) admiten de `0` a `PLAN_LIMITS.maxRepeatsPerDay - 1` (`4`), es decir, hasta cinco complementos por día. Un espacio guardado antes de que existiera `seq` sale con `0`.
- `filters` siempre trae sus cuatro campos; sin filtros es `{ durationMin: null, durationMax: null, difficulties: [], costs: [] }`.
- `recipeUid` y `recipeName` son `null` en un espacio vacío. `meals` puede ser una lista vacía.

| Método y ruta | Descripción |
|---|---|
| `PUT /pantry-plans/:uid` | `{ baseVersion, data }`. Guarda un plan aceptado o lo reemplaza completo (patrón idempotente de §1): `201` al crear, `200` al modificar o repetir la operación, `409 VERSION_CONFLICT` con `details.current` |
| `DELETE /pantry-plans/:uid?baseVersion=` | Borrado lógico del plan (`204`). Su lista de compras y los productos vivos de esa lista se eliminan con él, en la misma transacción (ver «Lista de compras») |

No hay `GET` ni listado: los planes llegan al dispositivo por `GET /sync/changes` (entidad `pantry-plan`, con el plan completo como `record`). Ambas rutas cuentan en el límite de escrituras sincronizables (§10). El plan de otro usuario responde `404` en cualquier escritura.

`data` lleva `name`, `planType`, `startDate`, `endDate`, `mealTypes`, `filters` (opcional) y `meals: [{ date, mealType, seq, recipeUid }]` (`seq` opcional: si falta o es `null` vale `0`, así los clientes anteriores siguen funcionando). **`recipeName` no se envía**: lo pone siempre el servidor, y uno enviado por el cliente se ignora.

**Validación de estructura** (`422 VALIDATION_ERROR`, rutas relativas a `data`):

| Regla | `path` |
|---|---|
| `name` obligatorio, máximo 80 caracteres | `name` |
| `planType` es `day`, `week` o `custom` | `planType` |
| Fechas reales con formato `AAAA-MM-DD` | `startDate`, `endDate`, `meals.N.date` |
| `endDate` no anterior a `startDate`; `day`: igual a `startDate`; `week`: `startDate` + 6; `custom`: máximo 31 días | `endDate` |
| `mealTypes`: al menos una clave del catálogo | `mealTypes`, `mealTypes.N` |
| Cada comida dentro de las fechas del plan | `meals.N.date` |
| Cada comida con un `mealType` de los del plan | `meals.N.mealType` |
| `seq` entero entre 0 y 4 | `meals.N.seq` |
| `seq` mayor que 0 solo en un tipo repetible (`complemento`); en otro: «Ese tipo de comida solo puede ir una vez por día.» | `meals.N.seq` |
| `(date, mealType, seq)` sin repetir | `meals.N` (la segunda) |
| `recipeUid` es un UUID o `null` | `meals.N.recipeUid` |
| `filters`: duraciones enteras entre 1 y 1440 con mínima ≤ máxima; dificultades y costos del catálogo | `filters.durationMin`, `filters.durationMax`, `filters.difficulties.N`, `filters.costs.N` |

**Validación de recetas** (`422 REFERENCE_NOT_FOUND`), dentro de la transacción de la escritura y con tres consultas sea cual sea el número de comidas. Un `recipeUid` se acepta si la receta es:

- una receta **propia y viva** (privada o pública), o
- una receta ajena que el usuario **tiene guardada** (enlace `saved-recipe` vivo) y que **ahora mismo** es pública y está viva.

Cualquier otra (privada ajena, pública sin guardar, guardada y luego quitada, guardada pero ya privada, eliminada propia o ajena, `uid` inexistente) se rechaza con la misma respuesta, sin nada que las distinga ni el nombre de la receta: `details: [{ path: "meals.N.recipeUid", message }]`, un elemento por cada comida que falla. No se escribe nada ni se consume número de secuencia.

**Excepción del espacio sin cambios**, para que un plan viejo siga siendo editable: una comida cuyo `(date, mealType, seq, recipeUid)` es idéntico al de la versión guardada **de ese mismo plan** se acepta aunque la receta ya no sea accesible, y conserva el `recipeName` que tenía. No aplica a otro plan ni a otro espacio: mover esa receta a otro día, tipo de comida o `seq` (por ejemplo, de un complemento a otro del mismo día), o quitarla y volver a ponerla, es una asignación nueva y pasa por la regla normal.

**`recipeName`** es la copia del nombre en el momento de asignar: al asignar o reasignar una receta a un espacio se guarda su nombre actual; un espacio sin cambios conserva el que tenía, aunque la receta se haya renombrado después (el cliente muestra el nombre vigente desde su copia local de la receta cuando la tiene).

**Eliminar u ocultar una receta nunca modifica un plan**: conserva `recipeUid` y `recipeName`, no cambia de versión y no aparece nada en el feed (DATABASE.md §6).

El servidor no genera el plan: la selección aleatoria ocurre en el cliente con `packages/shared`, para que funcione sin conexión.

### Lista de compras

Estado: **implementado en la Fase 5** (`apps/backend/src/sync/entities/shopping-list.ts`, `src/shopping/`; pruebas en `tests/api/shopping-lists.test.ts`). Esquemas: `shoppingListWriteSchema`, `shoppingListItemCheckSchema`, `shoppingListSchema`, `shoppingListItemSchema` y `shoppingListWithItemsSchema` en `packages/validation`.

Una lista son dos recursos sincronizables: la **cabecera** (`shopping-list`) y cada **producto** (`shopping-list-item`), que se marca por separado.

```jsonc
// Cabecera: registro de `shopping-list` en el feed
{ "uid": "…", "version": 2, "updatedAt": "…", "deletedAt": null,
  "planUid": "…", "generatedAt": "2026-12-10T10:00:00.000Z",
  "share": null }   // o { "token": "…", "createdAt": "…", "members": [ { "username": "ana" } ] } (ver "Lista compartida")

// Producto: registro de `shopping-list-item` en el feed y respuesta del PATCH
{ "uid": "…", "version": 1, "updatedAt": "…", "deletedAt": null,
  "listUid": "…",
  "ingredientUid": "…", "ingredientName": "Arroz",
  "quantity": { "num": 3, "den": 2 },              // fracción reducida, sin `text`
  "unitUid": "…", "unitName": "Taza",
  "storeUid": null, "storeName": null,              // los dos o ninguno
  "origin": "recipes",                              // `recipes` | `manual`
  "excluded": false,                                // ya está en casa: no se compra
  "sources": [ { "recipeUid": "…", "recipeName": "Arroz rojo", "date": "2026-12-07",
                 "mealType": "comida", "quantityText": "1 1/2", "unitName": "Taza" } ],
  "checked": false, "checkedAt": null,
  "checkedBy": null,                                // username de quien hizo la última marca
  "sortOrder": 0 }

// Respuesta de PUT /shopping-lists/:uid: la cabecera más sus productos vivos, por `sortOrder`
{ "uid": "…", "version": 2, /* …cabecera… */, "items": [ /* productos */ ] }
```

| Método y ruta | Descripción |
|---|---|
| `PUT /shopping-lists/:uid` | `{ baseVersion, data: { planUid, generatedAt, items: [ … ] } }`. Crea o **regenera** la lista: reemplaza todos sus productos (patrón idempotente de §1): `201` al crear, `200` al regenerar o repetir la operación, `409 VERSION_CONFLICT` |
| `PATCH /shopping-list-items/:uid` | `{ data: { checked, checkedAt } }`. Marca o desmarca un producto. `200` con el producto |

No hay `GET`, ni `DELETE` de listas o de productos: se leen por `GET /sync/changes` y se eliminan con su plan. Las dos rutas llevan `Idempotency-Key` (obligatoria, `400` si falta) y cuentan en el límite de escrituras sincronizables (§10). La lista o el producto de otro usuario responde `404` en cualquier escritura.

**`PUT /shopping-lists/:uid`**

Cada producto de `items` lleva `uid`, `ingredientUid`, `ingredientName`, `quantity: { num, den }`, `unitUid`, `unitName`, `storeUid`, `storeName`, `origin` (opcional, `recipes`), `excluded` (opcional, `false`), `sources[]` (opcional, `[]`), `checked` (opcional, `false`), `checkedAt` (opcional) y `sortOrder`. `items` puede ir vacío.

**Validación de despensa: `origin` y `excluded`.** Después de generar la lista, el usuario la revisa: quita lo que ya tiene en casa y agrega lo que ninguna receta pide.

- `origin: "recipes"` (por defecto): el producto sale de las recetas del plan y lleva al menos un origen en `sources`.
- `origin: "manual"`: el usuario lo agregó a mano (p. ej. 50 g de pimienta). **No lleva orígenes** (`sources: []`) y no tiene que estar relacionado con ninguna receta del plan. Por lo demás sigue las mismas reglas que cualquier producto: estructura, límites, `uid` propio de esta lista, propiedad por el usuario de la sesión, y se marca con `PATCH`. `ingredientUid` y `unitUid` siguen siendo identificadores que el servidor no comprueba contra el catálogo.
- `excluded: true`: el usuario ya lo tiene en casa. El producto **se queda en la lista** (para poder volver a incluirlo) pero no se compra. Aplica a los dos orígenes.
- Un cliente anterior a estos campos no los envía y recibe los valores por defecto. Como el `PUT` reemplaza la lista completa, si ese cliente regenera una lista con productos excluidos, quedan incluidos otra vez (`excluded: false`); lo mismo con cualquier campo que no envíe.

Validación de estructura (`422 VALIDATION_ERROR`, rutas relativas a `data`): `planUid` y `generatedAt` obligatorios; máximo 1000 productos (`items`); `uid` de producto sin repetir (`items.N.uid`, el segundo); nombres obligatorios de máximo 120 caracteres; cantidad con numerador y denominador enteros mayores que cero; tienda con identificador y nombre, o ninguno (`items.N.storeName`); `origin` es `recipes` o `manual` (`items.N.origin`) y `excluded` es booleano (`items.N.excluded`); un producto `recipes` lleva entre 1 y 500 orígenes y uno `manual` ninguno (`items.N.sources` en los dos casos); `sortOrder` entero no negativo; `checkedAt` y `generatedAt` en ISO 8601 con zona.

Reglas que necesitan la base, dentro de la transacción y en este orden. Ninguna escribe ni consume número de secuencia cuando falla:

| Regla | Respuesta |
|---|---|
| El plan (`planUid`) es del usuario y está vivo | `422 REFERENCE_NOT_FOUND`, `details: [{ path: "planUid", message }]`. La respuesta es idéntica para un plan que no existe, uno eliminado y uno de otro usuario |
| Una lista no cambia de plan | `422 VALIDATION_ERROR` en `planUid` |
| Cada `sources[].recipeUid` de un producto `recipes` es una receta asignada a alguna comida del plan (un producto `manual` no tiene orígenes que comprobar) | `422 REFERENCE_NOT_FOUND`, un elemento por origen que falla (`items.N.sources.M.recipeUid`), máximo 50 elementos, todos con el mismo mensaje |
| Un `uid` de producto que ya existe pertenece a esta misma lista | `422 VALIDATION_ERROR` en `items.N.uid`. La respuesta es idéntica si el producto es de otro usuario o de otra lista del mismo usuario |

- Un origen lleva `date` y `mealType`, no `seq`: dos complementos del mismo día con la misma receta dan dos orígenes iguales, y el servidor los guarda tal cual, sin unirlos ni rechazarlos.
- La receta de un origen **no se carga**: se compara contra los `recipeUid` que el plan guarda en sus comidas. Una receta que su dueño ocultó o eliminó después de planearla sigue siendo un origen válido, porque el plan conserva su identificador y su nombre. `recipeName`, `ingredientName`, `unitName` y `storeName` son copias que envía el cliente; `ingredientUid`, `unitUid` y `storeUid` no se comprueban contra el catálogo (la lista debe poder regenerarse aunque esas entradas ya no existan).
- **El servidor no recalcula las sumas** (decisión D-06: la lógica es compartida y está probada en `packages/shared`). La cantidad se guarda como fracción reducida.

**Qué pasa con cada producto al regenerar.** La cabecera siempre toma una versión y un número de secuencia nuevos. Cada producto es un registro con su propia `version` y su propio `changeSeq`:

| Producto | Resultado |
|---|---|
| `uid` nuevo | Se crea con `version: 1` y la marca enviada |
| `uid` que la lista ya tiene y con algún campo distinto (incluidos `origin` y `excluded`: excluir o volver a incluir un producto es una versión nueva) | Se reescribe: `version + 1`, entrada en el feed |
| `uid` que la lista ya tiene y sin ningún cambio | **No se toca**: misma versión, sin número de secuencia y sin entrada en el feed |
| `uid` que la lista tuvo y perdió en una regeneración anterior | Revive con el contenido enviado (`deletedAt: null`, `version + 1`) |
| Producto vivo de la lista que no viene en `items` | Borrado lógico: `version + 1`, entrada de borrado en el feed (`record: null`) |

**La marca de un producto que conserva su `uid`** la decide el `checkedAt` más reciente entre la guardada y la enviada: la enviada solo se aplica si su `checkedAt` es estrictamente posterior al guardado (o si la guardada no tiene fecha). Un producto enviado sin `checkedAt` conserva siempre la marca guardada, traiga el `checked` que traiga. Así, regenerar la lista desde un dispositivo no pisa lo que otro marcó después.

**Una sola lista viva por plan.** Si llega un `PUT` con un `uid` que no existe para un plan que ya tiene una lista viva (dos dispositivos que generan la lista del mismo plan sin conexión), no se crea nada: responde `200` con la lista que ya existe, sus productos, y `meta: { "resolvedTo": "existing", "existingUid": "…" }`, la misma convención que `saved-recipe` (§6). El cliente sustituye su copia local por la devuelta; si quiere aplicar su generación, la reenvía como regeneración de esa lista. Lo respalda un índice único en la base. La búsqueda se acota a las listas del usuario, así que nunca responde con la lista de un plan ajeno (ese caso es el `422` de `planUid`).

**Conflicto de versión.** `409 VERSION_CONFLICT` lleva en `details.current` la **cabecera** (sin `items`); los productos actuales llegan por el feed. Una lista eliminada con su plan responde `409` con `deletedAt` en `current`.

**Repetir la operación** (mismo `Idempotency-Key` que la última escritura de la cabecera) responde `200` con la lista y sus productos como están ahora, sin escribir.

**`PATCH /shopping-list-items/:uid`**

Es la única escritura sincronizable sin `baseVersion`: gana la marca con el `checkedAt` más reciente, lleguen en el orden que lleguen. Es una regla explícita para un dato de un solo bit; no aplica a ningún otro recurso.

| Situación | Resultado |
|---|---|
| `checkedAt` posterior al guardado, o el producto no tenía fecha de marca | Aplica `checked` y `checkedAt`. `200`, `version + 1`, un número de secuencia, entrada en el feed |
| `checkedAt` anterior o igual al guardado | `200` con el producto como está guardado. No cambia nada ni consume secuencia. Cubre también el reintento de una operación ya aplicada |
| El producto no existe, está eliminado (por una regeneración o con su plan) o es de otro usuario | `404 NOT_FOUND`, con respuesta idéntica en los tres casos |
| `checked` no es booleano o `checkedAt` no es una marca de tiempo | `422 VALIDATION_ERROR` (`checked`, `checkedAt`; `data` si falta el objeto) |

Marcar un producto **no cambia la versión de la lista** ni la hace aparecer en el feed. Con dos marcas del mismo instante exacto se queda la que llegó primero.

Funciona igual para un producto `manual`. Un producto **excluido también se puede marcar**: el servidor no lo impide y la marca no cambia `excluded` (el `PATCH` no toca `origin` ni `excluded`). El cliente no ofrece la casilla en un producto excluido; si una marca llega igual (p. ej. hecha en otro dispositivo antes de que se excluyera), se guarda y se muestra en cuanto el producto vuelva a incluirse. Rechazarla no aportaría nada y rompería la regla de que la marca más reciente gana sin depender del orden de llegada.

**`checkedBy`** es el `username` de quien hizo la marca vigente (la del `checkedAt` más reciente), sea el dueño o un miembro de la lista compartida; también al desmarcar. El `PATCH` lo pone siempre (es quien marca). En `PUT /shopping-lists/:uid` se conserva el guardado salvo que la marca enviada gane **y** cambie `checked`; entonces es el dueño. Un producto nuevo que llega marcado lo marca el dueño. `null` si nadie lo ha marcado (o en filas anteriores al campo).

**Eliminar el plan** (`DELETE /pantry-plans/:uid`) elimina lógicamente, en la misma transacción, su lista y cada producto vivo de ella. Cada uno toma su número de secuencia y viaja en el feed como borrado (`record: null`), además del propio plan. Los productos que una regeneración ya había eliminado no se vuelven a tocar.

### Lista compartida

Implementado el 14 dic 2026 (`apps/backend/src/shopping/share.ts`; pruebas en `tests/api/shared-lists.test.ts`). Esquemas en `packages/validation/src/shared-list.ts`. El dueño comparte la lista (por WhatsApp) con un enlace `SHARED_LIST_PATH?t=<token>`; quien lo abre **con sesión** se vuelve **miembro**: ve la lista y marca productos, nada más.

| Método y ruta | Quién | Descripción |
|---|---|---|
| `PUT /shopping-lists/:uid/share` | Dueño | Crea el enlace: `201 { data: { token, createdAt, members: [] } }`. Si ya existe: `200` con el mismo, sin escribir |
| `DELETE /shopping-lists/:uid/share` | Dueño | Revoca el enlace **y elimina a todos los miembros**. `204`. Sin enlace: `204` sin cambios |
| `GET /shared-lists/:token` | Cualquier usuario con sesión | Lee la lista (`sharedListSchema`). La primera visita de alguien que no es el dueño lo hace miembro |
| `PATCH /shared-lists/:token/items/:itemUid` | Dueño o miembro | `{ data: { checked, checkedAt } }` (`sharedListItemCheckSchema`). `200 { data: producto }` (`sharedListItemSchema`) |
| `GET /shared-lists` | Cualquier usuario con sesión | Las listas compartidas **conmigo** (`sharedListsIndexSchema`) |

Todas exigen sesión (`401` sin ella). Las dos rutas del dueño aceptan `Idempotency-Key` opcional (son idempotentes por sí mismas) y cuentan como escrituras sincronizables.

**El enlace.** `token` son 32 bytes aleatorios (`crypto.randomBytes`) en base64url, 43 caracteres. Crearlo y revocarlo son una versión nueva de la cabecera de la lista (`version + 1` y un `changeSeq` del dueño), así que `share` llega por el feed a los otros dispositivos del dueño. `share` solo sale en respuestas y en el feed **del dueño**: nunca en el de un miembro ni en la lectura compartida. `PUT /shopping-lists/:uid` (regenerar) no lo toca. Eliminar el plan elimina la lista, su enlace y sus miembros. Revocar y volver a compartir da un token nuevo, sin miembros: el anterior deja de funcionar al instante.

> El `PUT /share` responde solo `share`, no la cabecera: tras compartir o revocar, el cliente debe tomar la nueva `version` de la cabecera del feed antes de regenerar la lista; si no, ese `PUT` responde `409 VERSION_CONFLICT` con la cabecera actual.

**`GET /shared-lists/:token`**

```jsonc
{ "data": { "planName": "Semana del 7 dic", "startDate": "2026-12-07", "endDate": "2026-12-13",
            "ownerName": "gabriel", "isOwner": false, "generatedAt": "…",
            "items": [ { "uid": "…", "ingredientName": "Arroz", "quantity": { "num": 3, "den": 2 },
                         "unitUid": "…", "unitName": "Taza", "storeName": null, "origin": "recipes",
                         "checked": true, "checkedAt": "…", "checkedBy": "ana", "sortOrder": 0 } ] } }
```

- Solo los productos **no excluidos**, vivos, por `sortOrder`. Sin orígenes de recetas, sin `uid` del plan, de la lista ni del dueño, sin identificadores de ingredientes ni tiendas. Sí lleva `unitUid`, la unidad del producto (del catálogo o personalizada del dueño), para que el cliente pueda agrupar o convertir; no revela nada más del dueño.
- `isOwner: true` cuando lo abre el dueño, que **no** se vuelve miembro.
- La primera visita de otro usuario lo hace miembro (una sola vez: el índice único y el bloqueo del dueño lo garantizan aunque lleguen visitas simultáneas) y es una versión nueva de la cabecera del dueño (`share.members` cambia). Las visitas siguientes no escriben.
- Token mal formado, desconocido, revocado, o de una lista o plan eliminados: `404 NOT_FOUND` idéntico.
- Cabeceras `Cache-Control: no-store` y `X-Robots-Tag: noindex` (también en `GET /shared-lists` y en el `PATCH`).

**`PATCH /shared-lists/:token/items/:itemUid`** — la misma regla que `PATCH /shopping-list-items/:uid`: se aplica solo si `checkedAt` es posterior al guardado (o no había); si no, `200` con el producto como está, sin escribir. La marca registra `checkedBy` = quien marca. El producto toma `version + 1` y un `changeSeq` **del dueño**, así que llega por el feed a sus dispositivos. `Idempotency-Key` es opcional: si coincide con la última escritura del producto responde sin escribir. `404` idéntico para: token inválido o revocado, un usuario con sesión que no es dueño ni miembro (no abrió el enlace, o el dueño revocó), un producto de otra lista, excluido o eliminado. `422` si el cuerpo no cumple el esquema.

**`GET /shared-lists`** — las listas donde soy miembro, con enlace activo y plan vivo, la membresía más reciente primero: `{ token, planName, startDate, endDate, ownerName, total, checked }`. `total` y `checked` cuentan los productos vivos no excluidos. La lista propia no aparece.

**Qué no puede hacer un miembro.** Compartir ni revocar, regenerar la lista, editar cantidades, excluir, agregar productos, marcar por `PATCH /shopping-list-items/:uid` ni ver el plan u otros datos del dueño: todas esas rutas le responden `404`, como a cualquier usuario ajeno. Los miembros no se sincronizan: **ningún registro del dueño entra en el feed de un miembro**.

**Almacenamiento del token.** Se guarda en la cabecera de la lista (los dispositivos del dueño lo reciben por el feed) junto con su SHA-256; la búsqueda es por el hash (índice único) y, encontrada la fila, el token se compara en tiempo constante. Nunca se busca por el token en claro.

## 8. Sincronización

### `GET /sync/changes`

| Query | Regla |
|---|---|
| `cursor` | Último `nextCursor` recibido. `0` (valor por defecto) para la descarga inicial |
| `limit` | Entre 1 y 200. Valor por defecto: 200 |

```jsonc
{
  "data": {
    "changes": [
      { "entity": "recipe", "uid": "…", "changeSeq": 41, "version": 3, "deletedAt": null, "record": { /* recurso completo */ } },
      { "entity": "store",  "uid": "…", "changeSeq": 42, "version": 2, "deletedAt": "2026-12-07T18:00:00.000Z", "record": null }
    ],
    "nextCursor": 42,
    "hasMore": false
  }
}
```

- Incluye solo registros del usuario: `recipe`, `store`, `ingredient` y `unit` personalizados, `saved-recipe`, `pantry-plan`, `shopping-list`, `shopping-list-item`. **Todas existen ya** (el `record` de `saved-recipe` es el enlace `{ …, recipeUid }`, no la receta; el de `pantry-plan` es el plan completo con sus comidas; el de `shopping-list` es la cabecera, sin productos; cada producto es su propia entrada `shopping-list-item` con `listUid`). Una entidad nueva se agrega al feed registrándola en `apps/backend/src/sync/entities`. Las entradas globales del catálogo nunca salen en el feed: van por `GET /catalog`. Tampoco salen las membresías de listas compartidas: un miembro no recibe ningún registro del dueño, y el dueño ve a sus miembros en `share.members` de la cabecera de la lista.
- Una página de 200 recetas se arma con un número fijo de consultas (una por relación, no una por receta).
- Ordenado por `changeSeq` ascendente. Un registro modificado varias veces aparece una vez, con su estado actual y su último `changeSeq`.
- El orden es el de la última escritura de cada registro, no el de dependencia: un producto que no cambió en la última regeneración sale **antes** que la cabecera de su lista, y una lista puede salir antes que su plan. El cliente no debe suponer que el padre ya llegó.
- Guardar una lista consume un número de secuencia por la cabecera y uno por cada producto creado, modificado o eliminado (hasta 1001 en una sola escritura); el feed los entrega en páginas como cualquier otro cambio.
- `record` es el recurso con la misma forma que devuelve su `PUT`; es `null` cuando el registro está eliminado (`deletedAt` con fecha).
- `changeSeq` es una secuencia por usuario, consecutiva y sin huecos: cada escritura aceptada toma el siguiente número.
- `nextCursor`: con `hasMore: true` es el `changeSeq` del último cambio de la página; con `hasMore: false` es el `lastSeq` del usuario en ese momento (igual al último cambio entregado o, si la página viene vacía, al cursor al día). El cliente lo guarda tal cual y repite mientras `hasMore` sea `true`.
- `422 VALIDATION_ERROR` si `cursor` o `limit` no cumplen la regla.
- `410 CURSOR_EXPIRED`: el `cursor` no sirve y el cliente debe borrar sus datos sincronizados y descargar desde `cursor = 0` (esa descarga completa incluye listas y productos, vivos y eliminados aún no purgados). Ocurre en dos casos:
  1. El `cursor` es mayor que el `lastSeq` del usuario (la base del servidor se restauró o se reinició).
  2. El `cursor` es mayor que 0 y menor que el **horizonte de purga** del usuario: el `changeSeq` más alto entre sus registros eliminados que la purga programada ya borró físicamente (DATABASE.md §6). Entre ese cursor y el horizonte hubo eliminaciones que el servidor ya no puede contar, así que no entrega una página a la que le faltarían. Un cursor igual o mayor que el horizonte ya vio todas esas eliminaciones y sigue funcionando. El horizonte es por usuario: la purga de un usuario no vence los cursores de otro.

#### Purga y descarga completa

- Los registros eliminados se conservan 90 días (`PURGE_RETENTION_DAYS`) y después se borran físicamente. Un dispositivo que sincronizó por última vez **antes** de una eliminación que ya fue purgada recibe `410`; en la práctica, uno que lleva más de 90 días sin sincronizar y cuyo usuario eliminó algo en ese lapso desde otro dispositivo.
- `cursor = 0` nunca vence. La descarga completa no incluye los registros purgados (no existen) y sí los eliminados recientes, como `record: null`.
- **Primera página de una descarga completa tras una purga.** Si el usuario tiene horizonte de purga, la respuesta a `cursor = 0` entrega **todo** lo que hay hasta el horizonte aunque supere `limit`, con `nextCursor` igual al horizonte (o mayor) y `hasMore` según quede algo después. Sin eso, la segunda petición llevaría un cursor menor que el horizonte, indistinguible del de un dispositivo atrasado, y recibiría `410` para siempre. Es el único caso en que una página supera `limit`; lo que hay por debajo del horizonte son los registros que nadie tocó desde la eliminación purgada más reciente. Las páginas siguientes respetan `limit`.
- Si una purga del usuario se confirma mientras se arma una página, el servidor vuelve a comprobar el cursor contra el nuevo horizonte y relee: nunca entrega una página armada a medias de una purga.
- La purga no consume números de secuencia: `lastSeq` no cambia y `GET /sync/status` no la refleja.
- El `uid` de un registro purgado queda libre: un `PUT` con `baseVersion: 0` lo crea de nuevo, y uno con `baseVersion > 0` responde `404`, como con cualquier registro inexistente.

### `GET /sync/status`

`{ data: { lastSeq, catalogVersion, serverTime } }`. Consulta barata para saber si hay algo que descargar: hay cambios pendientes si `lastSeq` es mayor que el cursor local. `lastSeq` es `0` si el usuario nunca ha escrito. `catalogVersion` es la versión del catálogo global (§3); el cliente vuelve a pedir `GET /catalog` cuando es mayor que la que tiene. `serverTime` en ISO 8601 UTC.

## 9. Dispositivos

| Método y ruta | Descripción |
|---|---|
| `PUT /device-tokens` | `{ token, platform }`. Registra o actualiza el token de notificaciones del dispositivo |
| `DELETE /device-tokens` | `{ token }`. Se llama al cerrar sesión |

## 10. Límites

| Grupo | Límite | Estado |
|---|---|---|
| `POST /auth/local`, `/auth/local/register`, `/auth/forgot-password`, `/auth/reset-password`, `/auth/change-password` | 10 por 15 min, por IP y por ruta (cada ruta lleva su cuenta) | Implementado |
| Escrituras sincronizables (`PUT` y `DELETE` de recursos, `PATCH /shopping-list-items/:uid`, `PATCH /shared-lists/:token/items/:itemUid`, `POST /recipes/:uid/copies`) | 300 por minuto por usuario (permite vaciar una cola acumulada) | Implementado |
| Tamaño del body JSON | 1 MB (`413`) | Implementado |
| `GET /recipes/public` | 60 por minuto por usuario | Implementado |
| `POST /saved-recipes/check` | 60 por minuto por usuario, con contador propio (no comparte el de la búsqueda) | Implementado |
| `GET /shared-lists` y `GET /shared-lists/:token` | 60 por minuto por usuario (`SEARCH_RATE_LIMIT_*`), con contador propio. `PATCH /shared-lists/…`, `POST /recipes/:uid/copies` y `PUT`/`DELETE /shopping-lists/:uid/share` cuentan como escrituras sincronizables | Implementado |
| `GET /shared-recipes/:token` (pública) | 60 por minuto **por IP**, con o sin sesión (`SHARED_RECIPE_RATE_LIMIT_MAX`, `SHARED_RECIPE_RATE_LIMIT_WINDOW_SECONDS`). `POST /shared-recipes/:token/copies` y `PUT`/`DELETE /recipes/:uid/share` cuentan como escrituras sincronizables | Implementado |
| Subida de imágenes (`PUT /recipes/:uid/image`) | 30 por hora por usuario. `DELETE /recipes/:uid/image` cuenta como escritura sincronizable | Implementado |
| Tamaño de un cuerpo `multipart` | 5 MB (`413 FILE_TOO_LARGE`) | Implementado |

- Al excederlo: `429 RATE_LIMITED` con `Retry-After` en segundos hasta que se reinicia la ventana. Cuentan todas las peticiones, también las rechazadas por validación.
- `POST /auth/refresh`, `POST /auth/logout` y las demás lecturas no tienen límite propio.
- Configurable por entorno (`AUTH_RATE_LIMIT_MAX`, `AUTH_RATE_LIMIT_WINDOW_MINUTES`, `WRITE_RATE_LIMIT_MAX`, `WRITE_RATE_LIMIT_WINDOW_SECONDS`, `UPLOAD_RATE_LIMIT_MAX`, `UPLOAD_RATE_LIMIT_WINDOW_MINUTES`, `SEARCH_RATE_LIMIT_MAX`, `SEARCH_RATE_LIMIT_WINDOW_SECONDS`, `SHARED_RECIPE_RATE_LIMIT_MAX`, `SHARED_RECIPE_RATE_LIMIT_WINDOW_SECONDS`, `BODY_JSON_LIMIT`); las pruebas automatizadas suben los de autenticación.
- Los contadores viven en memoria del proceso (ventana fija): se reinician al reiniciar el servidor y, si algún día hubiera varias instancias, cada una contaría por separado.
- Detrás de un proxy inverso hay que activar `TRUST_PROXY=true` para que la IP sea la del cliente.

## 11. Matriz de permisos

| Recurso | Dueño | Otro usuario autenticado | Sin autenticar |
|---|---|---|---|
| Receta privada | Leer, editar, eliminar, cambiar imagen, compartir y revocar | `404` (también al copiarla y al compartirla), salvo por su enlace | `401`, salvo por su enlace |
| Receta compartida (`/shared-recipes/:token`) | Leer (`isOwner: true`, sin tiendas). Copiarla: `422` | Leer y guardar (copiar), aunque sea privada. Compartir o revocar: `404` | Leer. Copiar: `401` |
| Receta pública | Leer, editar, eliminar, cambiar imagen. Copiarla: `422` | Leer, guardar (copiar). Editar, eliminar o cambiar la imagen: `403` | `401` |
| Receta eliminada | `404` al leer y en los endpoints de imagen; `PUT` responde `409 VERSION_CONFLICT` y `DELETE` `204` (§1) | `404` | `401` |
| Tiendas, planes, guardadas, personalizados | Todo | `404` | `401` |
| Lista compartida (`/shared-lists`) | Leer (`isOwner: true`), marcar, compartir y revocar | Con el enlace: se vuelve miembro, lee y marca. Sin haberlo abierto, o revocado: `404`. Compartir, revocar, regenerar, `PATCH /shopping-list-items`: `404` | `401` |
| Listas de compras y sus productos | Guardar, regenerar, marcar | `404` en `PUT` y `PATCH`. Su plan como `planUid` de una lista propia: `422` igual al de un plan inexistente. Su `uid` de producto dentro de una lista propia: `422` igual al de un producto de otra lista propia | `401` |
| Catálogo global | Leer | Leer | `401` |
| Moderación (§12) | Solo administradores del panel con rol Super Admin; un token de usuario responde `401` | | `401` |

Los permisos por rol se definen en código (`apps/backend/src/bootstrap/permissions.ts`) y se sincronizan con la base en cada arranque: el rol público solo puede llamar a las rutas públicas de §2 y a `GET /shared-recipes/:token`, y el rol autenticado solo a las rutas de este documento. Un permiso activado a mano en el panel no sobrevive al reinicio.

Cada fila de esta tabla tiene una prueba automatizada en `tests/api` (ver [TESTING_STRATEGY.md](TESTING_STRATEGY.md)).

## 12. Moderación de personalizados (API de administración)

Estas rutas **no están bajo `/api`** ni en la API de contenido: pertenecen a la API de administración de Strapi y se autentican con una sesión del panel, nunca con el token de un usuario de la aplicación. Solo las puede llamar un administrador con rol **Super Admin**; cualquier otro administrador recibe `403`, y sin sesión de administrador (o con un token de usuario) `401`. Implementación en `apps/backend/src/moderation`. No hay página propia en el panel: se llaman con el token de administrador.

```
# Token de administrador
curl -s -X POST $ORIGIN/admin/login -H 'Content-Type: application/json' \
  -d '{"email":"…","password":"…"}'            # → data.token

curl -s "$ORIGIN/despensa/moderation/custom-names?kind=ingredient" -H "Authorization: Bearer $TOKEN"
curl -s -X POST $ORIGIN/despensa/moderation/promote -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' -d '{"kind":"ingredient","name":"chilacayote","displayName":"Chilacayote"}'
```

### `GET /despensa/moderation/custom-names`

| Query | Regla |
|---|---|
| `kind` | `ingredient` o `unit`. Requerido |
| `minUsers` | Mínimo de usuarios distintos. 1 a 1000; por defecto 2 |
| `limit` | 1 a 200; por defecto 50 |

`200 { data: [ { nameNormalized, name, userCount, recipeCount } ] }`: nombres personalizados vivos y aún no unificados que tienen al menos `minUsers` usuarios distintos, ordenados por `userCount` descendente, después `recipeCount` descendente y nombre. `name` es la forma de escribirlo más frecuente; `recipeCount`, las recetas vivas que usan alguno de esos registros.

### `POST /despensa/moderation/promote`

Body: `{ kind, name, displayName?, synonyms?, namePlural?, abbreviation? }`.

- `name`: el nombre personalizado a promover, en cualquier forma de escribirlo (se compara normalizado).
- `displayName`: nombre con el que se crea la entrada global; por defecto, la forma más frecuente entre los usuarios.
- `synonyms` (solo ingredientes, máximo 20): otros nombres equivalentes. Se guardan como sinónimos del global y los personalizados con esos nombres también se unifican.
- `namePlural`, `abbreviation` (solo unidades). Una unidad promovida es `dimension: other`, sin factor.

En una transacción: crea la entrada global (con un `uid` nuevo) salvo que ya exista una global que responda a ese nombre, en cuyo caso la reutiliza; marca cada personalizado vivo con ese nombre como `merged` apuntando a la global (su `version` y `changeSeq` aumentan, de modo que su dueño lo recibe por el feed con `mergedIntoUid`); y, si creó una entrada global, incrementa `catalogVersion`.

`200 { data: { global, created, merged, catalogVersion } }`: `global` como en `GET /catalog`, `created` indica si se creó, `merged` cuántos personalizados se unificaron. `404` si no existe la global y nadie tiene un personalizado con ese nombre. `422` si el body no es válido. Repetirla no hace nada más (`created: false`, `merged: 0`).

Las recetas siguen apuntando a los registros personalizados; reasignarlas a la entrada global es una tarea de mantenimiento posterior que no existe todavía. Desde ese momento, escribir ese nombre como personalizado se resuelve a la global (§3).

Los errores de estas dos rutas usan el formato de §1; los de autenticación del panel (`401`) conservan el formato de Strapi.
