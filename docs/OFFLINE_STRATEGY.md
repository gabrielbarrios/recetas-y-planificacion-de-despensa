# Estrategia offline y de sincronización

Estado: **propuesta, pendiente de aprobación**.

## 1. Principio

La base local es lo que la interfaz lee y escribe. La red es un detalle del motor de sincronización. Con o sin conexión, el código de las pantallas es el mismo.

Excepciones que requieren conexión: iniciar sesión, registrarse, recuperar contraseña, la sección Buscar y guardar una receta pública nueva.

## 2. Qué se guarda en el dispositivo

Una base por cuenta, llamada `despensa-<userId>`.

| Almacén | Contenido | Origen |
|---|---|---|
| `recipes` | Recetas propias | Feed de cambios |
| `savedRecipes` | Vínculos a recetas guardadas | Feed de cambios |
| `savedRecipeCopies` | Copia completa de cada receta ajena guardada. Si deja de estar disponible (privada o eliminada) se vacía su contenido y queda marcada "No disponible" hasta que el usuario la quite o vuelva a ser pública | `POST /saved-recipes/check`, tras cada ciclo de sincronización |
| `ingredients`, `units` | Catálogo global y personalizados | `/catalog` y feed |
| `mealTypes` | Tipos de comida | `/catalog` |
| `stores` | Tiendas | Feed |
| `plans` | Planes aceptados | Feed |
| `planDrafts` | Borrador del plan en curso | Solo local, no se sincroniza |
| `shoppingLists`, `shoppingListItems` | Listas y productos | Feed |
| `images` | Fotos pendientes de subir y miniaturas en caché | Local y descarga |
| `outbox` | Cola de operaciones pendientes | Local |
| `conflicts` | Conflictos sin resolver, con ambas versiones | Local |
| `meta` | Cursor, `catalogVersion`, fecha de última actualización del catálogo, selección diaria de recetas, selección diaria de Buscar, avisos de recetas guardadas que dejaron de estar disponibles | Local |

**Catálogo sin conexión desde el primer arranque:** el catálogo inicial (ingredientes, unidades, tipos de comida) va incluido en el build como semilla de `packages/shared`, la misma que usa la migración del servidor. Después se actualiza desde `/catalog` como máximo una vez cada 15 días.

**Imágenes:** las de recetas propias y guardadas se descargan en miniatura para verse sin conexión. La foto en tamaño completo se pide bajo demanda. **Estado tras la Fase 3:** todavía no se descarga ninguna miniatura; sin conexión solo se ven las fotos subidas desde este dispositivo, y las recetas guardadas muestran la tarjeta sin imagen.

**Miniaturas sin conexión (Fase 6).** Las miniaturas de las recetas propias y de las guardadas se copian a IndexedDB (tabla `images`, estado `cached`), no a la caché del service worker, para que web y Android compartan el mecanismo. La caché se depura sola: quita copias huérfanas y viejas y, al pasar de 60 MB, expulsa las más antiguas. Nunca toca una foto que aún está en cola para subir. Una tarjeta sin copia local sigue cargando la imagen desde el servidor.

## 3. Capa de abstracción

```ts
// packages/shared — contrato que implementa cada plataforma
interface LocalStore {
  get<T>(table: TableName, uid: string): Promise<T | undefined>;
  query<T>(table: TableName, spec: QuerySpec): Promise<T[]>;
  put<T>(table: TableName, record: T): Promise<void>;
  delete(table: TableName, uid: string): Promise<void>;
  transaction<R>(tables: TableName[], work: (tx: LocalStore) => Promise<R>): Promise<R>;
  observe<T>(table: TableName, spec: QuerySpec, onChange: (rows: T[]) => void): Unsubscribe;
  destroy(): Promise<void>;
}
```

- Adaptador Dexie (IndexedDB) para web y, de inicio, también para Android.
- Adaptador SQLite para Android solo si la validación de la Fase 7 lo justifica (decisión D-05, duda Q-03).
- Las pruebas unitarias usan un adaptador en memoria que cumple el mismo contrato; una batería de pruebas de contrato corre contra todos los adaptadores.

## 4. Escritura local

Cada cambio del usuario hace, en una sola transacción local:

1. Guardar el registro con `syncState: "pending"`.
2. Agregar una operación a `outbox`.

```ts
interface OutboxOperation {
  opId: string;            // UUID; se envía como Idempotency-Key
  entity: EntityName;
  uid: string;
  type: "upsert" | "delete" | "image";
  baseVersion: number;     // versión del servidor sobre la que se hizo el cambio; 0 si es nuevo
  payload: unknown;
  createdAt: string;
  attempts: number;
  status: "pending" | "sending" | "failed" | "conflict";
  lastError?: string;
}
```

**Compactación.** Si ya hay una operación pendiente (no en envío) para el mismo registro, la nueva la reemplaza conservando el `baseVersion` original. Diez ediciones sin conexión a la misma receta producen un solo envío. Crear y eliminar el mismo registro antes de sincronizar se cancelan entre sí.

## 5. Ciclo de sincronización

```mermaid
sequenceDiagram
  participant C as Cliente
  participant S as Servidor
  Note over C: Disparadores: abrir la app, volver la red,<br/>cambio local, cada 5 min en primer plano, botón manual
  C->>S: Renovar access token si hace falta
  loop Enviar cola, en orden
    C->>S: PUT o DELETE con Idempotency-Key y baseVersion
    alt 2xx
      S-->>C: Registro con nueva versión
      Note over C: Quitar de la cola, guardar versión
    else 409 conflicto
      S-->>C: Registro actual del servidor
      Note over C: Mover a conflictos, seguir con la cola
    else Error de red o 5xx
      Note over C: Detener, reintentar con espera creciente
    else 4xx de validación
      Note over C: Marcar como fallida y mostrarla al usuario
    end
  end
  loop Descargar cambios
    C->>S: GET /sync/changes?cursor=N
    S-->>C: Cambios y siguiente cursor
    Note over C: Aplicar cada cambio y guardar el cursor<br/>en la misma transacción
  end
  C->>S: POST /saved-recipes/check
  S-->>C: Recetas guardadas actualizadas o no disponibles
  opt Han pasado 15 días
    C->>S: GET /catalog?since=versión
  end
```

- **Primero enviar, luego descargar:** así los cambios propios vuelven ya confirmados y no se confunden con cambios de otro dispositivo.
- **Orden de la cola:** por orden de creación. Una tienda o un ingrediente nuevo siempre se envía antes que la receta que lo usa.
- **Un solo ciclo a la vez** por pestaña o dispositivo. En web, varias pestañas se coordinan con Web Locks para que solo una sincronice.
- **Reintentos:** espera creciente de 2 s hasta 5 min, y reinicio inmediato al recuperar la red.

**Inicio de sesión.** Se descarga todo con `cursor = 0`, paginado, más catálogo y copias de recetas guardadas. La app muestra progreso y no entra hasta tener los datos mínimos.

**Fase 6.** Volver a primer plano también dispara un ciclo si el último tiene 30 s o más. Una operación rechazada con 4xx queda como fallida y se puede reintentar o descartar una por una desde Cuenta. La foto de una receta se sube después de la receta (`PUT /recipes/:uid/image` necesita que exista).

**Purga en el servidor.** Los eliminados con más de 90 días se borran físicamente una vez al día. Un cursor anterior a lo purgado recibe `410 CURSOR_EXPIRED` y el cliente descarga todo de nuevo sin perder su cola; `cursor = 0` nunca vence. En esa descarga la primera página puede traer más cambios que `limit`.

## 6. Cómo se evitan duplicados

| Riesgo | Protección |
|---|---|
| Se envió la creación pero la respuesta se perdió, y se reintenta | El `uid` lo genera el cliente y el servidor reconoce el `Idempotency-Key` repetido: devuelve el estado actual sin crear otro |
| Dos dispositivos crean "la misma" tienda sin conexión | Son `uid` distintos; el segundo recibe `409 DUPLICATE` por nombre y el cliente ofrece usar la existente |
| Un cambio descargado ya se había aplicado | Aplicar un cambio es reemplazar por `uid`; repetirlo no altera nada |
| El cursor avanzó pero los datos no se guardaron (o al revés) | Datos y cursor se guardan en la misma transacción local |

## 7. Conflictos

**Regla: nunca se sobrescribe en silencio un cambio del usuario.**

Hay conflicto cuando el servidor responde `409 VERSION_CONFLICT`: el registro cambió en otro dispositivo después de la versión sobre la que trabajó este.

Al aplicar un cambio descargado sobre un registro que tiene una operación pendiente, **no se pisa lo local**: se guarda la versión del servidor aparte y la operación pendiente se resolverá como conflicto cuando se envíe.

| Caso | Qué ve el usuario | Opciones |
|---|---|---|
| Receta, tienda o plan editado en dos dispositivos | Aviso "Este elemento cambió en otro dispositivo" con las dos versiones | Conservar la mía · Conservar la del otro dispositivo · (recetas) Conservar ambas, la mía como copia nueva |
| Editado aquí, eliminado allá | "Se eliminó en otro dispositivo" | Restaurar con mis cambios · Aceptar la eliminación |
| Eliminado aquí, editado allá | "Se modificó en otro dispositivo" | Eliminar de todos modos · Conservar |
| Producto de la lista marcado en dos dispositivos | Nada | Gana la marca más reciente (`checkedAt`). Única regla automática; documentada en la API |
| Lista regenerada aquí mientras se marcaban productos allá | Nada | La regeneración conserva las marcas de los productos que siguen existiendo sin cambio de cantidad |

"Conservar la mía" reenvía el cambio con `baseVersion` igual a la versión actual del servidor. Los conflictos sin resolver se cuentan en el indicador de sincronización y se listan en Cuenta.

**Cómo se resuelve (Fase 6).** Los conflictos se revisan en `/cuenta/conflictos/`, con las dos versiones lado a lado. Las opciones que descartan algo piden confirmación. Cuando el otro dispositivo eliminó el registro, el lado remoto del conflicto es una lápida (`deletedAt` y `version`, más lo que ya se conocía del registro). "Restaurar con mis cambios" crea un registro nuevo con otro `uid`, porque el servidor nunca revive un `uid` eliminado; lo que apuntaba al `uid` anterior no se reapunta. "Conservar ambas" deja la versión local como una receta nueva llamada "… (copia)".

### Lista de compras (Fase 5)

La lista es un dato derivado del plan, así que se trata distinto a lo que escribe una persona:

- **Conflicto de versión:** no se le muestra al usuario. El motor llama a `resolveConflict`; el repositorio vuelve a calcular la lista desde el plan local sobre la versión del servidor, conservando marcas, y la reencola en la misma posición (máximo tres resoluciones por ciclo).
- **Lista duplicada para un plan:** si el servidor responde `meta.resolvedTo: 'existing'`, el cliente adopta la lista del servidor y solo reenvía la suya si difiere.
- **Marcas:** viajan como `PATCH` sin `baseVersion`; gana el `checkedAt` más reciente. Varias marcas pendientes del mismo producto se compactan en la última. Un `404` (el producto se regeneró) descarta la operación en silencio.
- **Orden de la cola:** la lista espera a que su plan no tenga operaciones pendientes y las marcas esperan a su lista. El feed no garantiza que el padre llegue antes que el hijo.
- **Regeneración:** un producto conserva `uid` y marca si no cambian ingrediente, tienda, familia de unidades ni cantidad; si cambia la cantidad, es un producto nuevo sin marcar.

**Validación de despensa (13 dic 2026).** Cada producto lleva `origin` (`recipes` o `manual`) y `excluded`. Excluir, agregar o editar un producto a mano es una regeneración de la lista con su `baseVersion`. Al regenerar se conservan los `manual` y `excluded` por clave de producto aunque cambie la cantidad. Al resolver un conflicto de la lista se combinan los `manual` locales y remotos, así que uno eliminado aquí que siga en el servidor puede reaparecer. Un cliente que no conoce estos campos y regenera la lista vuelve a incluir los excluidos y quita los `manual`.

Límite conocido: el `409` trae solo la cabecera, así que una marca hecha en otro dispositivo sobre un producto que aquí se recreó por cambio de cantidad se pierde.

## 8. Estado de sincronización visible

Indicador permanente en la navegación, con texto además de color y anunciado a lectores de pantalla:

| Estado | Condición |
|---|---|
| Sincronizado | Cola vacía y última sincronización correcta |
| Sincronizando… | Ciclo en curso |
| N cambios pendientes | Cola con elementos y sin red o en espera |
| Sin conexión | Sin red; la app sigue funcionando |
| Error al sincronizar | Operaciones fallidas; abre el detalle con la opción de reintentar o descartar |
| N conflictos | Abre la pantalla de resolución |

En Cuenta: fecha de la última sincronización, botón "Sincronizar ahora" y lista de pendientes.

## 9. Cierre de sesión y aislamiento entre cuentas

- Cada cuenta tiene su propia base local; una sesión nunca abre la base de otra.
- **Al cerrar sesión se eliminan** la base local, las imágenes en caché, los tokens y el token de notificaciones del dispositivo.
- Si hay cambios sin sincronizar, antes se intenta sincronizar. Si no se puede, se advierte: "Tienes N cambios sin sincronizar. Si cierras sesión ahora se perderán", con las opciones de cancelar o cerrar de todos modos.
- Si el servidor revoca la sesión (refresh token inválido), la app pide iniciar sesión de nuevo **sin borrar** la base local, para no perder cambios pendientes. Solo la misma cuenta puede volver a abrirla; si entra otra cuenta, se le advierte que hay datos de otra cuenta sin sincronizar y que continuar los elimina (ver riesgo R-06).

**Cierre de sesión con cambios pendientes (Fase 6).** El aviso ofrece tres salidas: "Sincronizar primero", "Cerrar sesión y descartar" y "Cancelar". Si el servidor revoca la sesión, la cola se conserva por cuenta y se envía cuando esa misma cuenta vuelve a entrar; otra cuenta en el mismo navegador nunca la envía.

## 10. Selecciones diarias

| Selección | Regla |
|---|---|
| Seis recetas de la sección Recetas | Se eligen al azar de la base local la primera vez que se abre la sección cada día (fecha en la zona horaria del dispositivo) y se guardan en `meta`. No cambian al recargar ni sin conexión. Si una de ellas se elimina, simplemente deja de mostrarse |
| Selección inicial de Buscar | Se pide al servidor con `seed` = fecha local. La primera página se guarda en `meta` para ese día. Las búsquedas y filtros explícitos siempre consultan al servidor |

## 11. Web: aplicación instalable

- `manifest.webmanifest` e iconos para instalar la web como PWA.
- Service worker que precarga el build exportado (para abrir sin conexión) y cachea miniaturas con política "caché primero". No cachea respuestas de la API: los datos viven en la base local.
- En Android el service worker no se registra: los archivos ya están dentro del APK.

## 12. Límites conocidos

- IndexedDB en web no está cifrado en reposo (riesgo R-06).
- El navegador puede desalojar el almacenamiento en dispositivos con poco espacio; se solicita almacenamiento persistente (`navigator.storage.persist()`) y, como todo se sincroniza, lo único que se perdería son cambios aún no enviados.
- Las recetas públicas de otros usuarios que no se han guardado no están disponibles sin conexión.
