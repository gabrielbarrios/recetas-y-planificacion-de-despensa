# Base de datos

Estado: **aprobada; `user`, `store` y `sync-state` implementados y verificados en la Fase 1; `meal-type`, `ingredient`, `measurement-unit` y `recipe` (con sus componentes) implementados en la Fase 2; `saved-recipe` implementado en la Fase 3** (el resto de los modelos se crea en sus fases). PostgreSQL 17 gestionado por Strapi 5. Los nombres son los de los content types de Strapi; las tablas reales las genera Strapi a partir de ellos y se anotan aquí al implementarse (§5).

## 1. Diagrama

```mermaid
erDiagram
  USER ||--o{ RECIPE : "es dueño de"
  USER ||--o{ STORE : "es dueño de"
  USER ||--o{ SAVED_RECIPE : guarda
  USER ||--o{ PANTRY_PLAN : "es dueño de"
  USER ||--o{ DEVICE_TOKEN : registra
  USER ||--|| SYNC_STATE : tiene
  USER |o--o{ INGREDIENT : "personaliza (scope custom)"
  USER |o--o{ MEASUREMENT_UNIT : "personaliza (scope custom)"

  RECIPE ||--|{ RECIPE_INGREDIENT : contiene
  RECIPE ||--|{ RECIPE_STEP : contiene
  RECIPE }o--|{ MEAL_TYPE : "se clasifica en"
  RECIPE ||--o{ SAVED_RECIPE : "es guardada en"

  RECIPE_INGREDIENT }o--|| INGREDIENT : usa
  RECIPE_INGREDIENT }o--|| MEASUREMENT_UNIT : "se mide en"
  RECIPE_INGREDIENT }o--o| STORE : "se compra en"

  PANTRY_PLAN ||--|{ PLAN_MEAL : contiene
  PLAN_MEAL }o--o| RECIPE : asigna
  PLAN_MEAL }o--|| MEAL_TYPE : "es de tipo"
  PANTRY_PLAN ||--o| SHOPPING_LIST : genera
  SHOPPING_LIST ||--o{ SHOPPING_LIST_ITEM : contiene
  SHOPPING_LIST ||--o{ SHOPPING_LIST_MEMBER : "se comparte con"
  USER ||--o{ SHOPPING_LIST_MEMBER : "es miembro"
```

## 2. Cambios frente a la lista de entidades del requerimiento

| Requerimiento | Propuesta | Motivo |
|---|---|---|
| `Ingredients` + `CustomIngredients` | Una tabla `ingredient` con `scope` y `owner` | Una sola relación desde la receta y una sola consulta de autocompletado. Promover un personalizado crea una fila global en la misma tabla y marca los personalizados como `merged` (no se cambia el `scope` de la fila de un usuario, porque varios usuarios tienen cada uno la suya) |
| `MeasurementUnits` + `CustomMeasurementUnits` | Una tabla `measurement-unit` con `scope` y `owner` | Igual |
| `RecipeIngredients`, `RecipeSteps` | Componentes repetibles de `recipe` | Filas independientes y ordenadas, pero la receta se versiona y autoriza como una unidad |
| `PantryPlanMeals` | Componente repetible de `pantry-plan` | Igual |
| `SynchronizationMetadata` | `sync-state` (una fila por usuario) | Guarda la secuencia de cambios del usuario |
| (no listado) | `meal-type` | Catálogo fijo de los 11 tipos de comida, relacionable y filtrable |

## 3. Campos comunes de los registros sincronizables

Aplican a `recipe`, `store`, `saved-recipe`, `pantry-plan`, `shopping-list`, `shopping-list-item`, y a `ingredient` y `measurement-unit` con `scope = custom`.

| Campo | Columna | Tipo | Regla |
|---|---|---|---|
| `uid` | `uid` | texto (UUID), único | Lo genera el cliente. Es el identificador en la API |
| `owner` | `owner_id` | relación `manyToOne` a usuario | Lo asigna el servidor desde el JWT. Inmutable |
| `version` | `version` | entero | Empieza en 1; el servidor lo incrementa en cada escritura, incluido el borrado |
| `changeSeq` | `change_seq` | bigint | Valor de la secuencia del usuario en el momento de la escritura |
| `lastOpId` | `last_op_id` | texto (UUID) | Id de la última operación aplicada, para reconocer reintentos |
| `deletedAt` | `deleted_at` | fecha, nulo | Borrado lógico. Los registros borrados solo salen en el feed de cambios |
| `createdAt`, `updatedAt` | `created_at`, `updated_at` | fecha | Los gestiona Strapi |

**`owner` sin tabla de enlace.** La relación se declara con `"useJoinTable": false`, así que Strapi crea la columna `owner_id` en la propia tabla, con llave foránea a `up_users(id)`, en lugar de una tabla `*_owner_lnk`. Eso permite los índices compuestos de §5 (`(owner_id, change_seq)`, unicidades por dueño) y acotar por dueño sin un join. Todo modelo sincronizable nuevo debe declararla igual.

Strapi agrega además a cada tabla `id`, `document_id`, `published_at`, `locale`, `created_by_id` y `updated_by_id`; la aplicación no los usa (`draftAndPublish` está desactivado y `published_at` se llena al crear).

**Camino de escritura.** Ningún modelo sincronizable se escribe directamente: todo pasa por `apps/backend/src/sync/synced-resource.ts`, que en una sola transacción bloquea la fila `sync-state` del usuario, valida, toma el siguiente `changeSeq` y escribe. Una entidad nueva aporta su definición (`SyncedEntity`: esquema, serializador y reglas propias) y se registra en `apps/backend/src/sync/entities/index.ts`; con eso obtiene `PUT`, `DELETE`, feed de cambios e índices comunes.

Además del esquema y el serializador, `SyncedEntity` admite estos puntos de extensión, todos dentro de la transacción de la escritura:

| Función | Para qué | Quién la usa |
|---|---|---|
| `foreignError(row)` | Error cuando el registro es de otro usuario (por defecto `404`) | `recipe`: `403` si es pública y viva |
| `resolve(ctx)` | Responder el `PUT` con otra cosa, sin escribir (`data` + `meta`) | `ingredient`, `unit`: resolución contra el catálogo global. `saved-recipe`: el enlace vivo que ya existe. `shopping-list`: la lista viva que el plan ya tiene |
| `beforeWrite(ctx)` | Reglas que necesitan la base; lo que devuelve llega a `toAttributes` y `afterSave` | `store`, `ingredient`, `unit` (duplicados); `recipe` (referencias); `saved-recipe` (la receta es pública, viva y ajena) |
| `afterSave(ctx)` | Escribir filas que no son de la tabla principal; después el servicio relee el registro completo | `recipe` (ingredientes y pasos), `pantry-plan` (comidas), `shopping-list` (productos) |
| `serializeWrite(row)` | Respuesta del `PUT` cuando es más que el registro del feed | `shopping-list` (cabecera + productos vivos) |
| `beforeDelete(ctx)` | Reglas del borrado lógico | `ingredient`, `unit` (`IN_USE`) |
| `afterDelete(ctx)` | Eliminar lógicamente lo que cuelga del registro, en la misma transacción | `pantry-plan` (su lista y sus productos) |
| `translateConstraint(name)` | Traducir la violación de un índice propio | `store`, `ingredient`, `unit` |

Las únicas escrituras sincronizables fuera de ese servicio son la imagen de la receta (`apps/backend/src/recipes/image.ts`, que no lleva `baseVersion`), la unificación de moderación (`apps/backend/src/moderation/service.ts`) y la marca de un producto de la lista (`apps/backend/src/shopping/check.ts`, sin `baseVersion`); todas usan el mismo bloqueo por usuario y la misma secuencia.

Una escritura que toca varios registros (los productos de una lista, o la cascada al eliminar un plan) reserva de una vez tantos números consecutivos como registros escribe (`reserveChangeSeqs`), uno por registro.

## 4. Modelos

### user (plugin users-permissions)

Tabla `up_users`. Campos de Strapi: `username` (único, requerido), `email` (único), `password`, `confirmed`, `blocked`. Sin campos extra en la versión 1. Hacia otros usuarios solo se expone `username`.

`username` y `email` son únicos **sin distinguir mayúsculas**: lo garantizan dos índices únicos sobre `lower(username)` y `lower(email)` (§5), además de la validación previa del registro. `username` se guarda como lo escribió el usuario; `email`, en minúsculas.

### recipe

| Campo | Tipo | Requerido | Regla |
|---|---|---|---|
| `name` | texto, máx. 120 | Sí | |
| `visibility` | enum `private`, `public` | Sí | Por defecto `private` |
| `servings` | entero | Sí | 1 a 100 |
| `mealTypes` | relación N:N a `meal-type` | Sí | Mínimo 1 |
| `durationMinutes` | entero | No | 1 a 1440 |
| `difficulty` | enum `easy`, `medium`, `hard` | No | |
| `cost` | enum `low`, `medium`, `high` | No | Se muestra como $, $$, $$$ |
| `ingredients` | componente repetible `recipe.ingredient` | Sí | Mínimo 1, máximo 100 |
| `steps` | componente repetible `recipe.step` | Sí | Mínimo 1, máximo 100 |
| `image` | media (una imagen) | No | JPEG, PNG o WebP; máx. 5 MB |
| `videoUrl` | texto, máx. 300, columna `video_url` | No | Video de YouTube (TASKS O.4), siempre en la forma canónica `https://www.youtube.com/watch?v=<id>`; `null` si no tiene. Las copias lo conservan |
| `nameNormalized` | texto | — | Derivado con `normalizeName`: minúsculas y sin acentos. Sobre él busca `GET /recipes/public` |
| `copiedFromUid` | texto (UUID), columna `copied_from_uid` | No | En una copia (API_SPECIFICATION §6): `uid` de la receta copiada. Copia, no relación: sobrevive a que el autor la elimine. Lo pone solo el servidor y ningún `PUT` lo cambia |
| `copiedFromAuthor` | texto, columna `copied_from_author` | No | `username` del autor de la receta copiada, al copiarla |
| `shareToken` | texto (43), columna `share_token`, privado | No | Token del enlace con que el dueño comparte la receta (API_SPECIFICATION §6, "Receta compartida"), mientras está compartida. Se guarda porque los dispositivos del dueño lo reciben por el feed (`share.token`); nadie más lo recibe |
| `shareTokenHash` | texto (64), columna `share_token_hash`, privado | No | SHA-256 hexadecimal del token: `GET /shared-recipes/:token` busca por aquí (índice único parcial, §5), nunca por el token |
| `sharedAt` | fecha y hora, columna `shared_at`, privado | No | Cuándo se creó el enlace (`share.createdAt`) |

Más los campos comunes. Al eliminar la receta, sus tres columnas de enlace quedan en nulo en la misma transacción (el enlace ya deja de funcionar con `deleted_at`). Tabla `recipes`; `mealTypes` en la tabla de enlace `recipes_meal_types_lnk (recipe_id, meal_type_id, meal_type_ord)`; `image` en la tabla polimórfica de Strapi `files_related_mph`. Los tipos de comida se guardan en el orden del catálogo, no en el que los envió el cliente.

**Imagen.** El archivo lo gestiona el plugin de subida de Strapi (tabla `files`; en desarrollo, disco en `apps/backend/public/uploads`). Se sube solo por `PUT /recipes/:uid/image`. Strapi genera una miniatura de 245 × 156 (`thumbnail`) y una copia de 480 px de lado mayor (`small`, configurada en `config/plugins.ts` → `upload.breakpoints`); los ajustes de optimización, copias reducidas y rotación EXIF se fijan en cada arranque (`syncUploadSettings`). El nombre del archivo lo genera el servidor (`receta_<32 hex>_<10 hex>.<ext>`), con la extensión del tipo real detectado.

**Componente `recipe.ingredient`**

| Campo | Tipo | Requerido | Regla |
|---|---|---|---|
| `ingredient` | relación a `ingredient` | Sí | Global, o personalizado del dueño de la receta |
| `quantityNum` | entero | Sí | Mayor que 0 |
| `quantityDen` | entero | Sí | Mayor que 0. La fracción se guarda reducida |
| `quantityText` | texto, máx. 20 | Sí | Lo que escribió el usuario (`1 1/4`) |
| `unit` | relación a `measurement-unit` | Sí | Global, o personalizada del dueño |
| `store` | relación a `store` | No | Del dueño de la receta |

**Componente `recipe.step`**

| Campo | Tipo | Requerido | Regla |
|---|---|---|---|
| `text` | texto largo, máx. 2000 | Sí | Texto plano |

El orden de ingredientes y pasos es el del componente repetible.

**Tablas reales de los componentes** (verificadas con `psql` sobre Strapi 5.65):

| Tabla | Columnas |
|---|---|
| `components_recipe_ingredients` | `id`, `ingredient_id` → `ingredients(id)`, `unit_id` → `measurement_units(id)`, `store_id` → `stores(id)`, `quantity_num`, `quantity_den`, `quantity_text` |
| `components_recipe_steps` | `id`, `text` |
| `recipes_cmps` | `id`, `entity_id` → `recipes(id)` `ON DELETE CASCADE`, `cmp_id`, `component_type` (`recipe.ingredient` o `recipe.step`), `field` (`ingredients` o `steps`), `order` |

Los componentes no tienen `document_id`, fechas ni `published_at`. Las tres relaciones del ingrediente se declaran con `useJoinTable: false`, así que son columnas reales con llave foránea `ON DELETE SET NULL` e índice (`components_recipe_ingredients_<columna>_fk`), no tablas de enlace: la comprobación de `IN_USE` y la validación de referencias no necesitan joins adicionales. `recipes_cmps` no tiene llave foránea hacia las tablas de componentes (`cmp_id` es polimórfico).

**Cómo se escriben.** Una receta se reemplaza entera en cada `PUT` y puede traer 100 ingredientes y 100 pasos. El servicio de documentos de Strapi los escribiría fila por fila, con varias sentencias por fila; `apps/backend/src/recipes/components.ts` borra las filas anteriores e inserta las nuevas con un `INSERT` de varias filas por tabla (siete sentencias en total, sea cual sea el tamaño: tres `DELETE` y cuatro `INSERT`). La disposición es exactamente la que genera Strapi, de modo que `populate` y el panel de administración leen esas filas con normalidad; al arrancar, `assertRecipeLayout` compara los nombres de tablas y columnas con los metadatos de Strapi y detiene el servidor si una actualización los cambiara. El `id` de una fila de componente no es estable: cambia en cada guardado de la receta.

### meal-type

Tabla `meal_types`. Catálogo fijo, sembrado al arrancar, solo lectura. Sin rutas propias: se lee en `GET /catalog`.

| `key` | Nombre | `sortOrder` |
|---|---|---|
| `desayuno` | Desayuno | 1 |
| `almuerzo` | Almuerzo | 2 |
| `brunch` | Brunch | 3 |
| `comida` | Comida | 4 |
| `merienda` | Merienda | 5 |
| `cena` | Cena | 6 |
| `recena` | Recena | 7 |
| `colacion` | Colación / Snack | 8 |
| `postre` | Postre | 9 |
| `botana` | Botana | 10 |
| `complemento` | Complemento | 11 |

Campos: `key` (único, columna `key`), `name`, `sortOrder` (`sort_order`). El orden es por momento del día (decisión de la duda Q-11), no el de la lista del requerimiento. La fuente es `MEAL_TYPE_SEED` de `packages/shared`. `complemento` llegó con la semilla 2 (dic 2026): en una base existente lo inserta el arranque, porque `seedVersion` guardado (1) difiere de `CATALOG_SEED_VERSION` (2). Es el único tipo repetible (`REPEATABLE_MEAL_TYPES`): un plan puede tener varios complementos el mismo día (ver `plan.meal`).

### ingredient

| Campo | Tipo | Regla |
|---|---|---|
| `uid` | UUID, único | |
| `name` | texto, máx. 80 | |
| `nameNormalized` | texto | Minúsculas, sin acentos, sin espacios dobles |
| `synonyms` | JSON (lista de textos normalizados) | Solo en globales. Ej.: `jitomate` ↔ `tomate rojo` |
| `scope` | enum `global`, `custom` | |
| `owner` | relación a usuario | Obligatorio si `custom`; nulo si `global` |
| `status` | enum `active`, `merged` | `merged` cuando moderación lo unifica con otro |
| `mergedInto` | relación `manyToOne` a `ingredient` (`useJoinTable: false`, columna `merged_into_id`) | Destino de la unificación |

Tabla `ingredients`, que mezcla las dos clases de fila:

- **Globales** (`scope = global`): `owner_id` nulo, `version = 1`, `change_seq = 0`, nunca se eliminan. Sus `uid` son los de la semilla (estables para siempre) o un UUID nuevo si vienen de una promoción. Nunca salen en el feed de cambios.
- **Personalizados** (`scope = custom`): `owner_id` obligatorio y los campos comunes de sincronización con sus reglas (§3). `synonyms` vacío.

Unicidad (índices de §5): `name_normalized` único entre globales; `(owner_id, name_normalized)` único entre los personalizados **vivos** de un usuario (al eliminar uno su nombre queda libre). Al escribir un personalizado cuyo nombre coincide con el nombre o con un sinónimo de un global activo, el servidor responde con el global y no escribe nada, exista o no ya el registro personalizado (API_SPECIFICATION §3).

**Promoción al catálogo general.** `GET /despensa/moderation/custom-names` (API de administración, solo Super Admin; API_SPECIFICATION §12) lista los `nameNormalized` personalizados vivos y activos usados por varios usuarios distintos, ordenados por número de usuarios. `POST /despensa/moderation/promote` crea el global y marca los personalizados con ese nombre como `merged` con `mergedInto`, incrementando su `version` y su `changeSeq` y el `catalogVersion`. Las recetas siguen apuntando al personalizado, que sigue siendo utilizable, hasta que una tarea de mantenimiento (aún inexistente) las reasigne. No hay promoción automática ni página en el panel.

**Semilla y `catalogVersion`.** Los globales, las unidades y los tipos de comida salen de `packages/shared/src/catalog/seed.ts` (11 tipos de comida, 29 unidades, 186 ingredientes; semilla 2) y los aplica `apps/backend/src/catalog/seed.ts` en el `bootstrap`, bajo el mismo bloqueo consultivo que los índices:

- El estado vive en `strapi_core_store_settings`, clave `api_despensa_catalog`: `{ seedVersion, catalogVersion }`.
- Solo se aplica cuando `seedVersion` difiere de `CATALOG_SEED_VERSION` (o no hay estado): un reinicio normal no lee ni escribe ninguna fila del catálogo.
- Se empareja por `uid` (por `key` en los tipos de comida): crea lo que falta y actualiza nombre, sinónimos y factores de lo que existe. Nunca borra (una entrada retirada de la semilla se queda en la base, porque puede haber recetas que la usen) ni toca filas `custom`. Una entrada de la semilla cuyo nombre ya pertenece a otro global (uno promovido antes) se omite con una advertencia en el log.
- `catalogVersion` empieza en `CATALOG_SEED_VERSION`; cada semilla posterior y cada promoción lo incrementan en uno. **Todo cambio a datos globales del catálogo debe llamar a `bumpCatalogVersion` (`apps/backend/src/catalog/version.ts`) en la misma transacción**, incluidos los que se hagan a mano: si se edita un global desde el panel de administración los dispositivos no se enteran.

### measurement-unit

| Campo | Tipo | Regla |
|---|---|---|
| `uid`, `name`, `nameNormalized`, `scope`, `owner`, `status`, `mergedInto` | | Como en `ingredient` (`name` máx. 40). Tabla `measurement_units`; no tiene `synonyms` |
| `namePlural` | texto | `pieza` → `piezas` |
| `abbreviation` | texto, nulo | `kg`, `ml` |
| `dimension` | enum `mass`, `volume`, `count`, `other` | Solo se convierte dentro de la misma dimensión |
| `baseFactorNum`, `baseFactorDen` | enteros, nulos | Factor hacia la unidad base de su dimensión (gramo, mililitro, pieza). Nulo = no convertible |

Catálogo inicial y conversiones:

| Dimensión | Unidades | Conversión |
|---|---|---|
| Masa (base: gramo) | Gramo, Kilogramo, Miligramo | 1, 1000, 1/1000 |
| Volumen (base: mililitro) | Mililitro, Litro | 1, 1000 |
| Volumen de cocina | Taza, Taza medidora, Media taza, Cucharada, Cucharadita | 240, 240, 120, 15, 5 ml (decisión de la duda Q-04: se convierten a métrico) |
| Conteo (base: pieza) | Pieza, Unidad, Docena | 1, 1, 12 |
| Sin conversión | Paquete, Sobre, Lata, Botella, Manojo, Rama, Diente, Cabeza, Cubo, Rebanada, Hoja, Pizca, Puñado, Barra, Bolsa, Caja | Solo se suman con la misma unidad |

Las unidades personalizadas nacen con `dimension = other` y sin factor: nunca se convierten. Lo mismo las promovidas por moderación.

Un nombre personalizado se resuelve contra una unidad global si coincide, normalizado, con su nombre, su plural o su abreviatura. Los valores exactos (29 unidades con sus `uid`) están en `UNIT_SEED`.

### store

Tabla `stores`.

| Campo | Columna | Tipo | Requerido |
|---|---|---|---|
| `name` | `name` | texto, máx. 60 | Sí. Único por dueño entre las no eliminadas |
| `nameNormalized` | `name_normalized` | texto | Derivado en el servidor con `normalizeName` de `packages/shared` (minúsculas, sin acentos, espacios colapsados). Sobre él se compara la unicidad y se ordena; no sale en la API |
| `description` | `description` | texto, máx. 200 | No. Vacío se guarda como nulo |

Más los campos comunes.

**Eliminar una tienda** es borrado lógico: desaparece del catálogo y del autocompletado, pero los ingredientes de receta conservan la relación (`store_id` sigue apuntando a la fila eliminada). Efectos:
- Las recetas e ingredientes no se tocan ni cambian de versión. Al leerlas, la API devuelve esa línea sin tienda (`storeUid` y `storeName` en `null`).
- Al volver a guardar la receta, la tienda eliminada ya no es una referencia válida (`422 REFERENCE_NOT_FOUND`): el cliente envía esa línea sin tienda.
- Las listas de compras ya generadas no cambian (guardan su propia copia del nombre de la tienda).
- En listas nuevas, un ingrediente cuya tienda está eliminada cae en "Sin asignar".
- En el formulario de receta el campo aparece vacío con la nota "La tienda «X» fue eliminada".

### saved-recipe

Receta pública ajena que el usuario guardó. Implementado en la Fase 3. Tabla `saved_recipes`. **Heredado desde el 14 dic 2026**: guardar ahora crea una copia (`recipe` con `copiedFromUid`) y cada arranque convierte los enlaces vivos en copias (§6, "Recetas guardadas → copias"). La tabla y la entidad del feed se conservan para los clientes anteriores a las copias y para que los dispositivos reciban el borrado de cada enlace.

| Campo | Columna | Tipo | Regla |
|---|---|---|---|
| `owner` | `owner_id` | relación a usuario | Quien guarda |
| `recipe` | `recipe_id` | relación `manyToOne` a `recipe` (`useJoinTable: false`), llave foránea `ON DELETE SET NULL` | Debe ser pública, viva y de otro usuario **en el momento de guardarla** |

Más los campos comunes. Único `(owner_id, recipe_id)` entre las no eliminadas (§5): guardar dos veces la misma receta devuelve el enlace existente. Quitarla es borrado lógico de este registro; la receta original no se toca. Un enlace quitado no revive: volver a guardar crea otro registro con otro `uid`.

La escritura toma el bloqueo del usuario que guarda, no el del dueño de la receta. Si el dueño la vuelve privada en ese mismo instante puede quedar un enlace hacia una receta ya privada; es el mismo estado que describe el párrafo siguiente y se trata igual.

**Si el dueño vuelve privada o elimina la receta** (decisión Q-05, tomada con su recomendación): quien la guardó deja de poder leerla. **El enlace no se toca**: sigue vivo, apuntando a una receta no disponible, y no se escribe nada en la secuencia de quien la guardó (una escritura de un usuario nunca modifica registros de otro ni toma su bloqueo). `isSaved` y la lectura dependen siempre de la visibilidad actual de la receta, así que el enlace por sí solo no da acceso a nada. El cliente lo detecta con `POST /saved-recipes/check` (`unavailable`), marca su copia local "ya no disponible" y deja de usarla en planes nuevos. Los planes existentes conservan el nombre y su lista de compras, porque ambos se copiaron al aceptar el plan. Si la receta vuelve a ser pública, los enlaces que no se quitaron vuelven a valer (API_SPECIFICATION §6).

### pantry-plan

Plan de alimentación aceptado. Implementado en la Fase 4. Tabla `pantry_plans`.

| Campo | Columna | Tipo | Requerido | Regla |
|---|---|---|---|---|
| `name` | `name` | texto, máx. 80 | Sí | Se propone uno automático ("Semana del 7 dic 2026"), editable |
| `planType` | `plan_type` | enum `day`, `week`, `custom` | Sí | |
| `startDate` | `start_date` | fecha (sin hora) | Sí | |
| `endDate` | `end_date` | fecha (sin hora) | Sí | `day`: igual a inicio. `week`: inicio + 6. `custom`: máximo inicio + 30 (31 días). Respaldado por un `CHECK` (§5) |
| `mealTypes` | tabla `pantry_plans_meal_types_lnk` | relación N:N a `meal-type` | Sí | Mínimo 1 |
| `filters` | `filters` | JSON | No | `{ durationMin, durationMax, difficulties[], costs[] }` |
| `meals` | tablas `components_plan_meals` y `pantry_plans_cmps` | componente repetible `plan.meal` | Sí | Puede quedar vacío |

Más los campos comunes. Solo se guardan planes aceptados; el borrador vive en el dispositivo.

**Componente `plan.meal`** (tabla `components_plan_meals`)

| Campo | Columna | Tipo | Regla |
|---|---|---|---|
| `date` | `date` | fecha | Entre `startDate` y `endDate` |
| `mealType` | `meal_type_id` | relación a `meal-type` (`useJoinTable: false`) | Uno de los del plan |
| `seq` | `seq` | entero, por defecto 0 | Posición del espacio entre los del mismo día y tipo: `0` en los tipos que van una vez al día; de `0` a `4` (`PLAN_LIMITS.maxRepeatsPerDay - 1`) en los repetibles (`complemento`). Respaldado por un `CHECK` (§5). Una fila anterior a la columna se rellena con `0` al arrancar y, mientras tanto, se lee como `0` |
| `recipe` | `recipe_id` | relación a `recipe` (`useJoinTable: false`), nulo | Propia, o guardada y pública, al asignarla. Nulo si el espacio quedó vacío. No se usa para leer: las respuestas salen de las dos copias siguientes |
| `recipeUid` | `recipe_uid` | UUID, nulo | Copia del identificador, sobrevive al borrado de la receta |
| `recipeName` | `recipe_name` | texto, máx. 120, nulo | Copia del nombre al asignar; la pone siempre el servidor |

Único `(date, mealType, seq)` dentro de un plan (validado por el esquema, no por un índice: las filas del componente no llevan el plan).

Cada `PUT` reemplaza todas las comidas del plan. Igual que los ingredientes de una receta (ARCHITECTURE D-10), las filas se escriben con un `INSERT` de varias filas en `components_plan_meals` y otro en `pantry_plans_cmps` (`src/plans/meals.ts`): cuatro sentencias sea cual sea el número de comidas. El arranque comprueba con `assertPlanLayout` que Strapi sigue generando esas tablas y columnas.

La lectura de un plan (respuesta del `PUT` y feed) no carga la receta de cada comida: usa `recipe_uid` y `recipe_name`. Así, una receta que su dueño eliminó u ocultó no puede filtrar nada nuevo a través de un plan.

### shopping-list

Cabecera de la lista de compras de un plan. Implementado en la Fase 5. Tabla `shopping_lists`.

| Campo | Columna | Tipo | Regla |
|---|---|---|---|
| `plan` | `plan_id` | relación `manyToOne` a `pantry-plan` (`useJoinTable: false`) | Del mismo dueño y vivo al escribir. Inmutable. Una lista viva por plan |
| `generatedAt` | `generated_at` | fecha y hora | Última generación; la envía el cliente |
| `shareToken` | `share_token` | texto (43), privado, nulo | Token del enlace compartido mientras la lista está compartida. Se guarda porque los dispositivos del dueño lo reciben por el feed (`share.token`) |
| `shareTokenHash` | `share_token_hash` | texto (64), privado, nulo | SHA-256 hexadecimal del token: la lectura compartida busca por aquí (índice único parcial, §5), nunca por el token |
| `sharedAt` | `shared_at` | fecha y hora, privado, nulo | Cuándo se creó el enlace (`share.createdAt`) |

Más los campos comunes. La relación es 1:1 en la práctica: se declara `manyToOne` para tener la columna `plan_id` y la unicidad la impone el índice parcial `shopping_lists_plan_live_uq` (§5), que solo cuenta las listas vivas. Un `PUT` con otro `uid` para un plan que ya tiene lista viva no crea nada y responde con la existente (API_SPECIFICATION §7).

La lista se elimina lógicamente junto con su plan, en la misma transacción. No tiene borrado propio. Al eliminarse, sus tres columnas de enlace quedan en nulo y sus miembros se borran.

### shopping-list-member

Usuario que abrió el enlace de una lista compartida de otra persona (API_SPECIFICATION §7, "Lista compartida"). Implementado el 14 dic 2026. Tabla `shopping_list_members`. **No es sincronizable** (sin campos comunes, sin feed) ni tiene rutas propias: lo escribe `GET /shared-lists/:token` y lo borran la revocación y la eliminación del plan.

| Campo | Columna | Tipo | Regla |
|---|---|---|---|
| `list` | `list_id` | relación `manyToOne` a `shopping-list` (`useJoinTable: false`) | Lista compartida |
| `user` | `user_id` | relación `manyToOne` a usuario (`useJoinTable: false`), privada | Miembro; nunca el dueño |
| `joinedAt` | `joined_at` | fecha y hora | Primera visita |

Único `(list_id, user_id)` (§5). Las membresías se borran **físicamente**: al revocar el enlace (todas las de la lista), al eliminar el plan y su lista. Unirse toma el bloqueo del dueño y sube la `version` y el `change_seq` de la cabecera de la lista (sin tocar su `last_op_id`), porque `share.members` cambia. Los nombres de los miembros se cargan al serializar la cabecera con una consulta por lote de listas (`attachShareMembers`, gancho `hydrate` de la entidad), en el feed y en las respuestas del dueño.

### shopping-list-item

Registro propio (no componente) porque cada producto se marca de forma independiente, posiblemente desde dos dispositivos a la vez. Implementado en la Fase 5. Tabla `shopping_list_items`.

| Campo | Columna | Tipo | Regla |
|---|---|---|---|
| `list` | `list_id` | relación `manyToOne` a `shopping-list` (`useJoinTable: false`) | Inmutable |
| `ingredientUid` | `ingredient_uid` | UUID | Copia; no se comprueba contra el catálogo |
| `ingredientName` | `ingredient_name` | texto, máx. 120 | Copia |
| `quantityNum`, `quantityDen` | `quantity_num`, `quantity_den` | enteros | Total sumado por el cliente, como fracción reducida. Mayores que cero (`CHECK`, §5) |
| `unitUid` | `unit_uid` | UUID | Unidad en la que se muestra. Copia |
| `unitName` | `unit_name` | texto, máx. 120 | Copia |
| `storeUid` | `store_uid` | UUID, nulo | Nulo = "Sin asignar" |
| `storeName` | `store_name` | texto, máx. 120, nulo | Copia. Nulo si y solo si `storeUid` es nulo |
| `origin` | `origin` | enum `recipes`, `manual` | Por defecto `recipes`. `manual`: agregado a mano al validar la despensa, sin receta detrás (`CHECK`, §5) |
| `excluded` | `excluded` | booleano | Por defecto `false`. `true`: el usuario ya lo tiene en casa; sigue en la lista pero no se compra |
| `sources` | `sources` | JSON | Lista de `{ recipeUid, recipeName, date, mealType, quantityText, unitName }`: entre 1 y 500 en un producto `recipes`, vacía (`[]`) en uno `manual`. Cada `recipeUid` es una receta del plan al escribir |
| `checked` | `checked` | booleano | Por defecto `false` |
| `checkedAt` | `checked_at` | fecha y hora, nulo | Cuándo se marcó por última vez; decide entre marcas simultáneas |
| `checkedBy` | `checked_by` | texto, nulo | `username` de quien hizo la marca vigente (dueño o miembro de la lista compartida). Nulo en filas anteriores al campo |
| `sortOrder` | `sort_order` | entero | Orden dentro de la lista |

Más los campos comunes, incluido `owner_id` (el mismo de la lista), que es lo que usan el feed y las comprobaciones de propiedad. Guarda copias a propósito: la lista debe poder consultarse igual aunque después cambien o se eliminen recetas, ingredientes o tiendas.

Cada producto tiene su propia `version` y su propio `changeSeq`, y viaja en el feed como `shopping-list-item`. Se escribe de tres formas:

- **Con su lista** (`PUT /shopping-lists/:uid`, `src/shopping/items.ts`): una consulta lee los productos afectados y se escriben con un `INSERT` de varias filas (nuevos), un `UPDATE … FROM (VALUES …)` (modificados y revividos) y un `UPDATE` de borrado lógico (los que ya no vienen): tres sentencias sea cual sea el número de productos, hasta 1000. Un producto sin cambios no se escribe. El arranque comprueba con `assertShoppingLayout` que Strapi sigue generando esas tablas y columnas.
- **Al marcarlo** (`PATCH /shopping-list-items/:uid`, `src/shopping/check.ts`): solo `checked`, `checkedAt` y los campos de control. Nunca toca `origin` ni `excluded`.
- **Al eliminar su plan**: borrado lógico de todos los productos vivos de la lista.

**`origin` y `excluded` en bases con datos.** Se agregaron después de desplegar la Fase 5. Strapi agrega las columnas vacías (`NULL`) y no les pone valor por defecto en la base (si lo hiciera, su sincronización de schema vería una diferencia en cada arranque, porque PostgreSQL guarda `'recipes'::character varying`). Por eso `ensureIndexes` (`src/bootstrap/indexes.ts`), dentro del bloqueo de arranque y **antes** de crear los `CHECK`, ejecuta `UPDATE shopping_list_items SET origin = COALESCE(origin, 'recipes'), excluded = COALESCE(excluded, false) WHERE origin IS NULL OR excluded IS NULL`: todo producto anterior salió de las recetas y no estaba excluido. Es idempotente; después del primer arranque no toca ninguna fila. El backend además lee un `NULL` como `recipes` y `false` (`storedOrigin`, `storedExcluded` en `src/shopping/serialize.ts`), para las filas que inserte la versión anterior mientras convivan las dos durante un despliegue; esas se rellenan en el siguiente arranque.

### device-token

| Campo | Tipo | Regla |
|---|---|---|
| `owner` | relación a usuario | |
| `token` | texto, único | Token de FCM |
| `platform` | enum `android`, `web` | |
| `lastSeenAt` | fecha | Se depuran los inactivos |

Se elimina físicamente al cerrar sesión.

### sync-state

Tabla `sync_states`. No tiene rutas: solo la usa el servicio de sincronización.

| Campo | Columna | Tipo | Regla |
|---|---|---|---|
| `owner` | `owner_id` | relación `oneToOne` a usuario (`useJoinTable: false`), única | Una fila por usuario |
| `lastSeq` | `last_seq` | bigint | Último `changeSeq` entregado. `0` si el usuario no ha escrito |
| `purgedSeq` | `purged_seq` | bigint | Horizonte de purga: el `changeSeq` más alto entre los registros eliminados del usuario que la purga ya borró físicamente. `0` (o nulo en filas anteriores a la Fase 6) si no se le ha purgado nada. Solo sube |

Cada escritura sincronizable hace, en la misma transacción:

1. `INSERT … ON CONFLICT (owner_id) DO NOTHING` (crea la fila la primera vez; el índice único evita dos filas aunque dos primeras escrituras lleguen juntas) y `SELECT … FOR UPDATE` de esa fila.
2. Las comprobaciones: propietario, reintento, versión, reglas de la entidad.
3. Solo si la escritura procede, `UPDATE … SET last_seq = last_seq + 1 … RETURNING last_seq`, y la escritura del registro con ese valor.

El bloqueo de la fila serializa las escrituras de un mismo usuario, de modo que los `changeSeq` se confirman en orden y el feed de cambios nunca se salta un registro. Como el incremento ocurre después de las comprobaciones y dentro de la transacción, una escritura rechazada no consume número: la secuencia de cada usuario es consecutiva y sin huecos. El feed lee primero `last_seq` y lo usa como cota superior de sus consultas, para que una escritura que se confirme a media lectura no deje un hueco en la página.

La purga (§6) toma el mismo bloqueo de fila y sube `purged_seq` en la transacción que borra los registros. El feed responde `410 CURSOR_EXPIRED` a un cursor mayor que 0 y menor que `purged_seq`, y vuelve a leer `purged_seq` después de armar la página por si una purga se confirmó entretanto (API_SPECIFICATION §8).

## 5. Índices y restricciones

### Cómo se crean

Los índices y restricciones que el schema de Strapi no expresa se declaran en `apps/backend/src/bootstrap/indexes.ts` y se crean en el `bootstrap` de la aplicación con `CREATE [UNIQUE] INDEX IF NOT EXISTS`, bajo un bloqueo consultivo de PostgreSQL para que dos procesos que arranquen a la vez no choquen.

No van en `database/migrations` porque Strapi ejecuta las migraciones **antes** de sincronizar el schema: en una base vacía las tablas todavía no existen cuando corre la migración. En el `bootstrap` ya existen, y una base nueva queda completa en el primer arranque.

La sincronización de schema de Strapi solo elimina los índices que ella misma creó (los compara contra su schema guardado), así que estos sobreviven a los reinicios. Verificado en la Fase 1 arrancando dos veces sobre una base vacía y listando los índices después de cada arranque.

`database/migrations` queda para cambios de datos y para alteraciones sobre tablas que ya existen.

### Implementados (Fases 1 a 5)

| Tabla | Índice | Definición | Uso |
|---|---|---|---|
| `up_users` | `up_users_username_lower_uq` | `UNIQUE (lower(username))` | Usuario único sin distinguir mayúsculas |
| `up_users` | `up_users_email_lower_uq` | `UNIQUE (lower(email))` | Correo único sin distinguir mayúsculas |
| `sync_states` | `sync_states_owner_uq` | `UNIQUE (owner_id)` | Una fila por usuario; lo requiere el `ON CONFLICT` del bloqueo |
| `stores` | `stores_uid_uq` | `UNIQUE (uid)` | Acceso por identificador; impide duplicar un `uid` |
| `stores` | `stores_owner_change_seq_idx` | `(owner_id, change_seq)` | Feed de cambios |
| `stores` | `stores_deleted_at_idx` | `(deleted_at, owner_id) WHERE deleted_at IS NOT NULL` | Purga: eliminados más antiguos que la retención. Común a toda tabla sincronizable |
| `stores` | `stores_owner_name_live_uq` | `UNIQUE (owner_id, name_normalized) WHERE deleted_at IS NULL` | Nombre único por dueño entre tiendas vivas |
| `strapi_sessions` | `strapi_sessions_session_id_idx` | `(session_id)` | Cada petición autenticada comprueba que su sesión sigue abierta; Strapi no indexa esa columna |
| `meal_types` | `meal_types_key_uq` | `UNIQUE (key)` | Clave única |
| `ingredients`, `measurement_units` | `<tabla>_uid_uq` | `UNIQUE (uid)` | Común a toda tabla sincronizable; cubre también a los globales |
| `ingredients`, `measurement_units` | `<tabla>_owner_change_seq_idx` | `(owner_id, change_seq)` | Feed de cambios (solo filas con dueño) |
| `ingredients`, `measurement_units` | `<tabla>_global_name_uq` | `UNIQUE (name_normalized) WHERE scope = 'global'` | Un global por nombre |
| `ingredients`, `measurement_units` | `<tabla>_owner_name_custom_uq` | `UNIQUE (owner_id, name_normalized) WHERE scope = 'custom' AND deleted_at IS NULL` | Nombre único entre los personalizados vivos de un usuario |
| `recipes` | `recipes_uid_uq` | `UNIQUE (uid)` | Acceso por identificador |
| `recipes` | `recipes_owner_change_seq_idx` | `(owner_id, change_seq)` | Feed de cambios |
| `recipes` | `recipes_public_live_idx` | `(updated_at DESC, id) WHERE visibility = 'public' AND deleted_at IS NULL` | Búsqueda pública: las más recientes primero |
| `recipes` | `recipes_public_name_trgm_idx` | `USING gin (name_normalized gin_trgm_ops)` con el mismo `WHERE` | Búsqueda pública por un fragmento del nombre (`LIKE '%texto%'`). Requiere la extensión `pg_trgm` |
| `recipes` | `recipes_public_servings_idx`, `recipes_public_duration_idx` | `(servings)` y `(duration_minutes)` con el mismo `WHERE` | Filtros numéricos de la búsqueda pública |
| `saved_recipes` | `saved_recipes_uid_uq`, `saved_recipes_owner_change_seq_idx` | Comunes a toda tabla sincronizable | Acceso por identificador; feed de cambios |
| `saved_recipes` | `saved_recipes_owner_recipe_live_uq` | `UNIQUE (owner_id, recipe_id) WHERE deleted_at IS NULL` | Un enlace vivo por usuario y receta; también responde `isSaved` |
| `components_recipe_ingredients` | `components_recipe_ingredients_quantity_ck` | `CHECK (quantity_num > 0 AND quantity_den > 0)` | Integridad de las cantidades |
| `pantry_plans` | `pantry_plans_uid_uq`, `pantry_plans_owner_change_seq_idx` | Comunes a toda tabla sincronizable | Acceso por identificador; feed de cambios |
| `pantry_plans` | `pantry_plans_dates_ck` | `CHECK (end_date >= start_date AND end_date <= start_date + 30)` | Un plan no va hacia atrás ni dura más de 31 días |
| `components_plan_meals` | `components_plan_meals_seq_ck` | `CHECK (seq >= 0 AND seq <= 4)` | Hasta cinco espacios por día y tipo repetible. Un `NULL` pasa a propósito (filas de la versión anterior durante un despliegue); el arranque rellena los nulos con `0` antes de crearla. Si cambia `maxRepeatsPerDay` hay que reemplazarla a mano: se crea una sola vez por nombre |
| `shopping_lists`, `shopping_list_items` | `<tabla>_uid_uq`, `<tabla>_owner_change_seq_idx` | Comunes a toda tabla sincronizable | Acceso por identificador; feed de cambios |
| `shopping_lists` | `shopping_lists_plan_live_uq` | `UNIQUE (plan_id) WHERE deleted_at IS NULL` | Una lista viva por plan |
| `recipes` | `recipes_share_token_hash_uq` | `UNIQUE (share_token_hash) WHERE share_token_hash IS NOT NULL` | Abrir una receta compartida por el hash de su token |
| `shopping_lists` | `shopping_lists_share_token_hash_uq` | `UNIQUE (share_token_hash) WHERE share_token_hash IS NOT NULL` | Abrir una lista compartida por el hash de su token |
| `shopping_list_members` | `shopping_list_members_list_user_uq` | `UNIQUE (list_id, user_id)` | Una membresía por usuario y lista |
| `shopping_list_members` | `shopping_list_members_user_idx` | `(user_id)` | `GET /shared-lists`: las listas de un miembro |
| `recipes` | `recipes_owner_copied_from_live_uq` | `UNIQUE (owner_id, copied_from_uid) WHERE deleted_at IS NULL AND copied_from_uid IS NOT NULL` | Una copia viva por usuario y receta; responde `isSaved` y el reapunte de planes |
| `shopping_list_items` | `shopping_list_items_list_sort_idx` | `(list_id, sort_order)` | Productos de una lista en su orden (respuesta del `PUT`) |
| `shopping_list_items` | `shopping_list_items_quantity_ck` | `CHECK (quantity_num > 0 AND quantity_den > 0)` | Integridad de las cantidades |
| `shopping_list_items` | `shopping_list_items_origin_ck` | `CHECK (origin IN ('recipes', 'manual') AND (origin <> 'manual' OR sources = '[]'::jsonb))` | Dos orígenes; un producto agregado a mano no lleva orígenes de receta. Un `NULL` pasa a propósito (filas de la versión anterior durante un despliegue). Se crea después de rellenar los nulos |

Las restricciones `CHECK` se crean igual que los índices, comprobando antes en `pg_constraint` (PostgreSQL no tiene `ADD CONSTRAINT IF NOT EXISTS`). La sincronización de schema de Strapi no toca las restricciones `CHECK`: verificado reiniciando el servidor y comprobando que sigue ahí y que rechaza una fila con cantidad 0.

**`pg_trgm`.** La extensión se instala al arrancar (`CREATE EXTENSION IF NOT EXISTS pg_trgm`, dentro del mismo bloqueo): es una extensión de confianza de PostgreSQL, así que basta con que el rol de la aplicación sea dueño de la base. Si el rol no puede instalarla, el arranque sigue, deja una advertencia en el log y omite solo ese índice: la búsqueda por nombre funciona igual, sin índice. `difficulty` y `cost` no tienen índice propio: con tres valores cada uno no sería selectivo.

Strapi crea por su cuenta `*_pkey`, `*_documents_idx (document_id, locale, published_at)`, `*_owner_id_fk (owner_id)` con su llave foránea `owner_id → up_users(id) ON DELETE SET NULL`, y los de `created_by_id` / `updated_by_id`.

Los tres primeros índices de `stores` son comunes a toda tabla sincronizable y se generan solos para cada entidad registrada (`<tabla>_uid_uq`, `<tabla>_owner_change_seq_idx`, `<tabla>_deleted_at_idx`).

Para las tablas de la Fase 4 (`pantry_plans`, `pantry_plans_meal_types_lnk`, `pantry_plans_cmps`, `components_plan_meals`) Strapi crea por su cuenta los índices equivalentes a los de las recetas (enlace N:N, tabla de componentes y columnas de relación). Las comidas no necesitan índices propios: siempre se leen por plan.

Strapi crea además, para las tablas de la Fase 2: `recipes_meal_types_lnk_uq (recipe_id, meal_type_id)` con sus índices `_fk`, `_ifk` y `_ofk`; `recipes_uq (entity_id, cmp_id, field, component_type)`, `recipes_entity_fk`, `recipes_field_idx` y `recipes_component_type_idx` sobre `recipes_cmps`; y un índice `_fk` por cada columna de relación (`ingredients_merged_into_id_fk`, `components_recipe_ingredients_ingredient_id_fk`, …).

### Previstos (fases siguientes)

| Tabla | Índice o restricción | Uso |
|---|---|---|
| Todas las sincronizables | Único en `uid`; `(owner_id, change_seq)`; `(deleted_at, owner_id)` parcial | Automáticos al registrar la entidad |
| `device-token` | Único en `token` | |

Las relaciones a otros modelos que necesiten índices compuestos se declaran con `useJoinTable: false`, como `owner`; las N:N (`mealTypes`) usan la tabla de enlace de Strapi. Los nombres reales de cada tabla se anotan en esta sección al implementarla.

## 6. Reglas de integridad

- **Borrado lógico** en todo lo sincronizable. Una tarea programada borra físicamente los registros con `deletedAt` más antiguo que el periodo de retención (ver "Purga de eliminados" al final de esta sección); un dispositivo cuyo cursor es anterior a lo purgado hace una descarga completa (`410 CURSOR_EXPIRED`).
- **Usuario eliminado desde el panel**: la llave foránea deja `owner_id` en nulo (`ON DELETE SET NULL`, comportamiento de Strapi); esos registros quedan huérfanos e inaccesibles por la API hasta que exista el borrado en cascada previsto abajo.
- **Eliminar una receta** propia, o volverla privada: los `saved-recipe` de otros usuarios no se tocan y quedan apuntando a una receta no disponible; quien la guardó lo sabe por `POST /saved-recipes/check` (ver `saved-recipe`). Eliminar es borrado lógico de la receta. Los planes conservan `recipeUid` y `recipeName`: ninguna escritura sobre una receta toca un plan, ni su versión ni su lugar en el feed (implementado y probado en la Fase 4).
- **Copias de recetas**: una copia no tiene relación con su original (solo `copied_from_uid` y `copied_from_author`, copiados). Editar, ocultar, eliminar o purgar la original, o cambiar su imagen, no toca la copia: tiene su propio archivo de imagen.
- **Eliminar un plan**: borrado lógico del plan, de su lista de compras y de cada producto vivo de esa lista, en la misma transacción (además, el enlace compartido de la lista queda anulado y sus miembros se borran); cada registro toma su propio número de secuencia y sale en el feed como borrado (implementado y probado en la Fase 5). Las filas de sus comidas se conservan.
- **Modificar un plan** no toca su lista: el cliente la regenera con `PUT /shopping-lists/:uid`. Los orígenes de la lista se comprueban contra las comidas del plan solo en el momento de guardarla.
- **Eliminar u ocultar una receta, un ingrediente, una unidad o una tienda** no toca ninguna lista: los productos guardan copias.
- **Eliminar un usuario** (fuera del alcance de la versión 1, pero previsto): borrado en cascada de todos sus registros y archivos.
- **Imágenes**: al reemplazar o quitar la imagen de una receta se eliminan el archivo anterior y sus copias reducidas, una vez confirmada la transacción (si la eliminación del archivo falla queda un huérfano en el almacenamiento y un error en el log; la receta ya no lo referencia). Una receta eliminada lógicamente **conserva** su archivo hasta que la tarea programada purga la receta; entonces se eliminan el archivo y sus copias reducidas, una vez confirmada la transacción (con la misma salvedad: si falla queda un huérfano y un error en el log). Si la transacción de una subida falla, los archivos recién guardados se borran.
- **Ingredientes y unidades personalizados**: no se pueden eliminar mientras una receta viva del mismo usuario los use (`409 IN_USE`). Los globales nunca se eliminan.
- **Tiendas eliminadas**: las recetas que las referencian no se modifican (ver `store`).
- **Referencias cruzadas**: el servicio valida, dentro de la transacción de la escritura y con el bloqueo del usuario tomado, que el ingrediente y la unidad de cada línea de receta sean globales o personalizados vivos del mismo dueño y que la tienda sea una tienda viva del mismo dueño (cuatro consultas, sea cual sea el tamaño de la receta); y valida, con tres consultas sea cual sea el número de comidas, que cada receta de un plan sea propia y viva, o guardada por el usuario y pública en ese momento. Un espacio que no cambió respecto a la versión guardada del mismo plan se acepta aunque su receta ya no sea accesible (API_SPECIFICATION §7).

### Recetas guardadas → copias

Migración de datos del 14 dic 2026 (`apps/backend/src/recipes/migrate-saved.ts`). Corre **en cada arranque**, en el `bootstrap`, después de índices y permisos; también a mano con `pnpm --filter @despensa/backend run migrate:saved-recipes` (requiere el backend compilado; imprime `MIGRATION_RESULT <json>`).

Por cada `saved-recipe` vivo, en orden de `id` y por lotes de 100, en **una transacción por enlace** con el bloqueo del usuario que guardó:

1. Se vuelve a leer el enlace bajo el bloqueo; si ya no está vivo (otro proceso lo convirtió) se salta.
2. Si la receta sigue **pública, viva, de otro usuario existente**: se crea la copia con las mismas reglas que `POST /recipes/:uid/copies` (sin tiendas, con el mismo video, imagen duplicada, personalizados del autor resueltos en el catálogo del usuario, `copiedFrom`), con `uid` = UUID v5 del `uid` del enlace (determinista: una corrida interrumpida y repetida encuentra su copia). Si el usuario ya tenía una copia viva de esa receta, se reutiliza.
3. Los **planes vivos** del usuario cuyas comidas tienen `recipe_uid` = la original pasan a la copia (`recipe_id` y `recipe_uid`; `recipe_name` se conserva), y cada plan afectado toma `version + 1` y su `changeSeq`.
4. Los **productos vivos** de sus listas cuyos `sources` mencionan la original pasan a mencionar la copia (mismo `version + 1` y `changeSeq` por producto), para que lista y plan sigan de acuerdo.
5. El enlace se elimina lógicamente (`version + 1`, `changeSeq`).
6. Si la receta ya no está disponible (privada, eliminada, de un usuario borrado), solo el paso 5. Los planes conservan el `uid` y el nombre que tenían.

Todo lo escrito lleva `last_op_id` = UUID v5 del enlace y entra en el feed del usuario.

- **Idempotente.** Un enlace convertido ya no está vivo; un segundo arranque no escribe nada (probado en `tests/api/saved-recipes.test.ts`).
- **Varios procesos.** Un bloqueo consultivo (`pg_try_advisory_xact_lock(4471003)`) evita trabajo duplicado: el proceso que no lo obtiene sigue arrancando sin convertir. La corrección no depende de él: cada enlace se convierte bajo el bloqueo de su usuario y después de releerlo.
- **Se puede apagar** con `SAVED_RECIPES_MIGRATION_ENABLED=false` (por defecto `true`); el script manual corre igual.
- **No bloquea el arranque.** Espera hasta 60 s; lo que falte sigue en segundo plano con el servidor ya escuchando. Un enlace que falla se registra en el log y se reintenta en el siguiente arranque; nunca detiene a los demás ni al servidor.
- **Entretanto** (enlaces sin convertir, o creados por un cliente viejo después del arranque): siguen valiendo para `isSaved` y para asignar la receta a un plan, como antes.
- **Purga.** Los enlaces eliminados se purgan a los 90 días como cualquier eliminado; mientras tanto retienen la purga de su receta original (tabla de abajo), no la de la copia, que no la referencia.

### Purga de eliminados

Implementada en la Fase 6 (`apps/backend/src/sync/purge.ts`). Borra físicamente los registros sincronizables cuyo `deleted_at` es anterior a `ahora − retención`.

| Variable | Valor por defecto | Qué controla |
|---|---|---|
| `PURGE_RETENTION_DAYS` | `90` | Días que se conserva un registro eliminado. Mínimo 1 |
| `PURGE_CRON` | `15 3 * * *` | Regla de la tarea programada (hora del servidor): diario a las 03:15 |
| `PURGE_BATCH_SIZE` | `500` | Máximo de registros borrados por transacción |
| `PURGE_ENABLED` | `true` | `false` deja la tarea registrada pero sin hacer nada |

**Cómo corre.** Es una tarea del cron de Strapi (`config/cron-tasks.ts`, registrada en `config/server.ts`), así que la ejecuta cada proceso del backend. También se puede lanzar a mano con `pnpm --filter @despensa/backend run purge` (requiere el backend compilado), que llama a la misma función, imprime el resultado en una línea `PURGE_RESULT {…}` y termina; es lo que usan las pruebas de API.

**Qué nunca toca.** Registros vivos, eliminados más recientes que la retención, filas globales del catálogo y registros sin dueño (`owner_id` nulo, ver "Usuario eliminado desde el panel").

**Orden y dependencias.** Las llaves foráneas que crea Strapi son `ON DELETE SET NULL`, así que el orden lo impone el código. Por usuario, y dentro de cada transacción:

| Orden | Entidad | Espera a | Se lleva consigo |
|---|---|---|---|
| 1 | `shopping-list-item` | | |
| 2 | `shopping-list` | Que no quede ningún producto apuntando a la lista | |
| 3 | `pantry-plan` | Que no quede ninguna lista apuntando al plan | Sus comidas (`components_plan_meals`, `pantry_plans_cmps`) y el enlace a tipos de comida |
| 4 | `saved-recipe` | | |
| 5 | `recipe` | Que ningún `saved-recipe`, de cualquier usuario y vivo o eliminado, apunte a ella | Ingredientes y pasos (`components_recipe_*`, `recipes_cmps`), el enlace a tipos de comida y su imagen (fila `files`, enlace `files_related_mph`, archivo y copias reducidas) |
| 6 | `ingredient` personalizado | Que ninguna línea de receta lo use | |
| 7 | `unit` personalizada | Que ninguna línea de receta la use | |
| 8 | `store` | | |

Un registro que "espera" no se borra en esa corrida y se reintenta en la siguiente; mientras tanto sigue en el feed como eliminado. Consecuencias:

- Una receta eliminada que alguien conserva guardada **no se purga** hasta que el último enlace se elimina y se purga a su vez (90 días después). El enlace se serializa con el `uid` de su receta, y borrar la receta lo dejaría sin él. Su imagen tampoco se elimina mientras tanto.
- Una tienda eliminada se purga aunque una receta viva la referencie: la línea ya se leía sin tienda (`storeUid: null`) desde que la tienda se eliminó, y la llave foránea deja `store_id` en nulo. La receta no cambia de versión.
- Una comida de un plan vivo cuya receta se purga queda con `recipe_id` nulo y conserva `recipeUid` y `recipeName`, que es lo único que el plan muestra.
- Cada regla está declarada por nombre de entidad (`Record<EntityName, …>`) y `assertPurgeLayout` comprueba al arrancar que toda entidad registrada tiene la suya y que las tablas son las esperadas: una entidad sincronizable nueva no compila ni arranca sin decir cómo se purga.

**Transacciones y horizonte.** Primero se listan los usuarios con algo que purgar. Para cada uno se repite una transacción corta hasta que no borra nada: bloquea su fila de `sync_states` (el mismo bloqueo de toda escritura sincronizable, así que la purga no se entrelaza con una escritura del usuario), borra hasta `PURGE_BATCH_SIZE` registros entre todas las entidades y sube `purged_seq` al mayor `change_seq` borrado. Borrado y horizonte se confirman juntos: no existe un instante en que falte una eliminación y el cursor antiguo aún se acepte. El error de un usuario se registra en el log y no detiene a los demás.

**Concurrencia.** Una corrida mantiene un bloqueo consultivo de PostgreSQL (`pg_try_advisory_xact_lock(4471002)`) en una transacción aparte durante toda su duración; otra corrida que empiece mientras tanto (otro proceso, o la tarea programada mientras corre una manual) no hace nada y devuelve `skipped: true`. Ese bloqueo solo ahorra trabajo: aunque se perdiera, cada lote toma el bloqueo de fila del usuario, y dos corridas simultáneas borrarían cada registro una sola vez. Es idempotente: una segunda corrida no encuentra nada.

**No consume secuencia.** La purga no cambia `last_seq`, ni `version` ni `change_seq` de ningún registro que sobreviva.

**Pendiente (no implementado).** No previstos hasta ahora en este documento: barrido de archivos huérfanos del almacenamiento (los que deja una eliminación de archivo fallida), limpieza de sesiones vencidas de `strapi_sessions` y purga de registros sin dueño. Previsto en `device-token` y pendiente de su modelo (Fase 7): depuración de los tokens inactivos.
