# Estrategia de pruebas

Estado: **propuesta, pendiente de aprobación**. Responsable: `qa-accessibility-engineer`.

## 1. Principios

- QA participa antes de implementar: cada tarea nace con sus casos de prueba.
- Las pruebas se ejecutan al terminar cada módulo, no al final del proyecto. Un módulo con pruebas en rojo bloquea el siguiente.
- Se prueba contra el backend real con una base de datos de pruebas. No hay respuestas simuladas de la API en las pruebas E2E.
- Un resultado se reporta con el comando ejecutado y su salida real.

## 2. Niveles

| Nivel | Herramienta | Qué cubre | Dónde |
|---|---|---|---|
| Unitarias | Vitest | Lógica pura de `packages/shared` y `packages/validation` | Junto al código, `*.test.ts` |
| Contrato de almacenamiento | Vitest + `fake-indexeddb` | La misma batería contra cada adaptador de `LocalStore` | `packages/shared`, `apps/web/src/data` |
| Componentes | Vitest + Testing Library | Componentes del sistema de diseño y formularios: estados, validación, teclado | `apps/web`, `*.test.tsx` |
| API y permisos | Vitest contra Strapi levantado con PostgreSQL de pruebas | Cada endpoint, validaciones, idempotencia, conflictos y matriz de permisos | `tests/api` |
| E2E | Playwright | Flujos completos en navegador contra el backend | `tests/e2e` |
| Accesibilidad | `@axe-core/playwright` + revisión manual | WCAG 2.2 AA | `tests/e2e` y lista manual |
| Android | Lista de verificación manual en emulador y dispositivo | Lo nativo | `docs/qa` |

## 3. Comandos previstos

Se confirman y documentan en `CLAUDE.md` al terminar la Fase 1.

| Comando | Ejecuta |
|---|---|
| `pnpm test` | Unitarias, de contrato y de componentes |
| `pnpm test:api` | Pruebas de API y permisos (levanta PostgreSQL de pruebas con Docker) |
| `pnpm test:e2e` | Playwright con axe-core |
| `pnpm lint` y `pnpm typecheck` | Estilo y tipos en todo el monorepo |

## 4. Pruebas unitarias obligatorias

### Cantidades (`packages/shared/quantity`)

| Caso | Entrada | Esperado |
|---|---|---|
| Entero | `1`, `3` | 1/1, 3/1 |
| Fracción | `1/2` | 1/2 |
| Decimal | `1.5`, `1,5` | 3/2 |
| Mixto | `5 2/3`, `1 1/4` | 17/3, 5/4 |
| Espacios extra | ` 1  1/4 ` | 5/4 |
| Suma del requerimiento | `1/2` + `1.5` | 2 |
| Suma exacta | `1/3` + `1/3` + `1/3` | 1 |
| Formato legible | 3/2, 17/3, 2/1, 7/8 | `1 1/2`, `5 2/3`, `2`, `7/8` |
| Inválidas | vacío, `abc`, `1/0`, `0`, `-1`, `1/2/3`, `1 2`, `1.2.3` | Error identificado, sin excepción |
| Números grandes | `9999 1/2` y sumas repetidas | Sin desbordamiento ni pérdida de precisión |

### Unidades y lista de compras

- `500 g` + `1.5 kg` del mismo ingrediente y tienda → `2 kg`.
- `500 g` + `2 piezas` → dos renglones.
- `1 docena` + `6 piezas` → `18 piezas`.
- Unidad personalizada: solo se suma consigo misma.
- Mismo ingrediente en dos tiendas → un renglón por tienda.
- Ingrediente sin tienda, y con tienda eliminada → "Sin asignar".
- Receta asignada a tres comidas → cantidades por tres.
- Cada renglón conserva todas sus recetas de origen.
- El ejemplo completo del requerimiento (Aurrera, Carnicería, Sin asignar) como prueba de referencia.
- Regenerar la lista conserva las marcas de los productos sin cambios.

### Generador de planes (con generador aleatorio inyectable)

- Un día, una semana y 31 días generan el número correcto de espacios.
- Rango de 32 días se rechaza.
- Solo usa recetas propias y guardadas disponibles.
- No repite mientras haya suficientes; una receta con dos tipos de comida se usa una vez.
- Con recetas insuficientes informa cuántas faltan por tipo de comida; con "continuar con repeticiones" completa todo.
- Tipo de comida sin recetas → espacios vacíos.
- Los filtros de duración, dificultad y costo excluyen las recetas sin ese dato.
- Reemplazar un espacio no cambia los demás y evita las recetas ya usadas.

### Sincronización (con servidor simulado en memoria, solo en este nivel)

- Compactación de la cola; crear y eliminar se cancelan.
- Reintento con el mismo `opId` no duplica.
- `409` mueve la operación a conflictos y la cola continúa.
- Un cambio descargado no pisa un registro con operación pendiente.
- Datos y cursor se guardan de forma atómica.
- Las tres resoluciones de conflicto dejan el estado esperado.
- Selección diaria: estable en el día, cambia al día siguiente según la zona horaria.

## 5. Pruebas de API y permisos

Con dos usuarios, A y B, y un cliente sin autenticar, para **cada** endpoint:

| Verificación | Esperado |
|---|---|
| Sin token | `401` |
| A lee una receta privada de B por `uid` | `404` |
| A edita o elimina una receta pública de B | `403` |
| A sube imagen a una receta de B | `404` o `403` |
| A lee, edita o elimina tienda, plan, lista o guardada de B | `404` |
| A crea una receta que referencia una tienda o ingrediente personalizado de B | `422 REFERENCE_NOT_FOUND` |
| A arma un plan con una receta privada de B | `422 REFERENCE_NOT_FOUND` |
| A envía `owner` en el body | Se ignora; el dueño es A |
| El feed de cambios de A | Nunca contiene registros de B |
| `GET /recipes/public` | Nunca contiene privadas ni eliminadas; no expone correo ni tiendas del dueño |
| Receta de B pasa a privada | Sale del `check` de A como no disponible |

Además: validaciones de cada campo, idempotencia de `PUT` y `DELETE`, conflicto de versión, tipos y tamaño de imagen (incluido un archivo con extensión falsa), límites de paginación y rate limiting de autenticación.

## 6. Pruebas E2E

Proyectos de Playwright: escritorio (1280 px), móvil (perfil Pixel, 412 px) y tablet (768 px). Cada flujo corre al menos en escritorio y móvil.

| Flujo | Verifica |
|---|---|
| Registro, login, logout, recuperación | Sesión, redirecciones, protección de rutas, mensajes de error |
| CRUD de receta completo | Ingredientes con fracciones, pasos reordenados con teclado, imagen subida y reemplazada |
| Ingrediente, unidad y tienda nuevos desde el formulario | Aparecen después en el autocompletado |
| Tiendas | Crear, editar, eliminar sin afectar recetas |
| Publicar, buscar con filtros, guardar y quitar | Con dos usuarios; la receta ajena no muestra acciones de edición |
| Selección diaria | Igual tras recargar; distinta con el reloj en el día siguiente |
| Plan de un día, semana y rango | Generación, reemplazo de un espacio por búsqueda y al azar, aceptar, consultar después |
| Recetas insuficientes | Aviso y ambas salidas |
| Lista de compras | Totales correctos, agrupación por tienda, marcar y desmarcar, ver origen, descarga del PDF |
| Eliminar plan y receta | Confirmación y resultado |
| **Offline** (`context.setOffline(true)`) | Consultar recetas y planes, crear y editar receta, modificar plan, marcar compras; al volver la red todo llega al servidor una sola vez |
| **Dos dispositivos** (dos contextos, mismo usuario) | Un cambio en uno aparece en el otro; edición simultánea produce conflicto visible y resoluble; sin duplicados |
| Cierre de sesión | La base local ya no existe; otra cuenta no ve datos de la anterior |
| Recarga en cualquier ruta | La ruta carga directamente (export estático) |

En todos los flujos la prueba falla si aparece un error en la consola del navegador o una respuesta 5xx.

## 7. Accesibilidad (WCAG 2.2 AA)

**Automatizado:** axe-core en cada pantalla y en sus estados (diálogo abierto, formulario con errores, lista vacía, menú abierto). Cero violaciones. Una regla solo se desactiva con justificación escrita en el reporte.

**Manual, por módulo:**

| Criterio | Qué se revisa |
|---|---|
| 1.3.1, 4.1.2 | Encabezados, regiones, etiquetas, nombres y roles; la cuadrícula del plan se entiende con lector de pantalla |
| 1.4.3, 1.4.11 | Contraste de texto y de componentes; nombre sobre la foto en las tarjetas |
| 1.4.4, 1.4.10 | Zoom al 200 % y reflow a 320 px sin desplazamiento horizontal |
| 2.1.1, 2.1.2 | Todo se opera con teclado; sin trampas de foco |
| 2.4.3, 2.4.7, 2.4.11 | Orden y visibilidad del foco; el foco no queda oculto tras el navbar o la barra inferior |
| 2.5.7 | Reordenar pasos sin arrastrar |
| 2.5.8 | Objetivos táctiles de al menos 24 px (meta del diseño: 44 px) |
| 3.3.1, 3.3.3 | Errores identificados, asociados al campo y con sugerencia |
| 3.3.7 | No se pide volver a capturar datos ya dados (el plan conserva la configuración al modificar filtros) |
| 3.3.8 | Login sin pruebas cognitivas; pegar y gestores de contraseñas permitidos |
| 4.1.3 | Avisos, errores y estado de sincronización anunciados sin mover el foco |
| 2.3.3, preferencia del sistema | Movimiento reducido respetado |

Lectores de pantalla: VoiceOver con Safari y Chrome en macOS; TalkBack en Android.

## 8. Android (manual)

Instalación del APK, primer arranque sin red tras haber iniciado sesión, cámara y galería con permiso concedido y negado, guardar y compartir el PDF, teclado sobre los campos del formulario de receta, áreas seguras, botón atrás en cada sección y con diálogos abiertos, modo avión y recuperación, persistencia tras cerrar la app y reiniciar el dispositivo, rotación, texto del sistema agrandado, TalkBack.

## 9. Seguridad y rendimiento (Fase 8)

- Auditoría de dependencias (`pnpm audit`) sin vulnerabilidades críticas o altas sin plan.
- Revisión de cabeceras, CORS, exposición de campos y mensajes de error.
- Tiempo de carga inicial y de apertura sin red; listado con cientos de recetas; lista de compras de un plan de 31 días con 11 tipos de comida.

## 10. Definición de terminado

Una tarea se marca como terminada solo si:

1. Cumple sus criterios de aceptación con datos reales (sin datos simulados ni botones sin función).
2. Tiene pruebas automatizadas del nivel que corresponde, y pasan.
3. `pnpm lint`, `pnpm typecheck` y las suites afectadas están en verde.
4. axe-core no reporta violaciones en las pantallas tocadas y se hizo la revisión manual de teclado.
5. Maneja carga, vacío y error.
6. La documentación afectada está actualizada.
7. QA la verificó y no deja defectos críticos o altos abiertos.

## 11. Reportes y defectos

Formato y ubicación de los reportes: `docs/qa/AAAA-MM-DD-<modulo>.md` (plantilla en la definición del agente QA). Severidades:

| Severidad | Criterio | Efecto |
|---|---|---|
| Crítica | Pérdida de datos, fuga de datos privados, app inutilizable | Bloquea todo |
| Alta | Funcionalidad principal rota o violación WCAG que impide una tarea | Bloquea el cierre del módulo |
| Media | Falla con alternativa razonable | Se corrige antes de la Fase 8 |
| Baja | Detalle visual o de redacción | Se agenda |

Los defectos abiertos se listan en "Errores conocidos" de `TASKS.md`.
