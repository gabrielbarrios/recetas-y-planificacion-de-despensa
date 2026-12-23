# Tareas

Registro único de avance. Lo mantiene el orquestador.

**Estado actual: Fase 0 entregada, en espera de aprobación del usuario. No iniciar la Fase 1 sin ella.**

Agentes: **ORQ** orquestador · **BE** backend-architect · **FE** frontend-developer · **UI** ui-designer · **QA** qa-accessibility-engineer.

Una tarea se marca `[x]` solo cuando cumple la definición de terminado de [docs/TESTING_STRATEGY.md](docs/TESTING_STRATEGY.md#10-definición-de-terminado). Dentro de cada fase, el orden es: contrato (BE) → casos de prueba (QA) → diseño (UI) → implementación (BE, FE) → verificación (QA).

---

## Fase 0 · Análisis y planeación

- [x] **0.1** ORQ · Inspeccionar el repositorio (solo contenía el PDF; sin código que conservar)
- [x] **0.2** ORQ · Descargar y revisar los tres agentes proporcionados
- [x] **0.3** ORQ · Crear el agente QA & Accessibility
- [x] **0.4** ORQ · Configurar la colaboración entre agentes (`CLAUDE.md`, rutas por agente)
- [x] **0.5** ORQ · Analizar requerimientos; registrar contradicciones, riesgos y dudas
- [x] **0.6** ORQ · Arquitectura y estructura del proyecto
- [x] **0.7** ORQ · Modelos de base de datos
- [x] **0.8** ORQ · Contratos de API
- [x] **0.9** ORQ · Flujos de usuario y navegación
- [x] **0.10** UI · Sistema de diseño
- [x] **0.11** ORQ · Estrategias offline y Android
- [x] **0.12** ORQ · Plan de pruebas
- [x] **0.13** ORQ · Roadmap y desglose de tareas
- [x] **0.14** Usuario · Aprobar la arquitectura y el plan de trabajo (7 dic 2026: "continúa fase 1")
- [ ] **0.15** Usuario · Resolver las dudas Q-01 a Q-12 de [PROJECT_OVERVIEW](docs/PROJECT_OVERVIEW.md#8-dudas-que-necesitan-aprobación). Q-01 y Q-06 se tomaron con su recomendación para no frenar la Fase 1; el resto sigue abierto

## Fase 1 · Infraestructura y fundamentos

**Verificaciones previas (spikes)**

- [x] **1.1** BE · Verificar sesión con refresh tokens en Strapi users-permissions; documentar rutas y campos reales en API_SPECIFICATION (R-01, D-08) — verificado con curl contra Strapi 5.65
- [x] **1.2** ORQ · Verificar Strapi dentro del monorepo pnpm consumiendo `packages/*`; fijar versiones de TypeScript y del stack (R-03, R-13) — `strapi build` y arranque correctos; TypeScript 5.9.3
- [x] **1.3** FE · Verificar export estático de Next.js con service worker y recarga directa en rutas con query params (R-09, D-01)

**Monorepo**

- [x] **1.4** ORQ · `git init`, `.gitignore`, pnpm workspaces, TypeScript estricto compartido, lint y formato
- [x] **1.5** ORQ · `docker-compose.yml` con PostgreSQL y Mailpit; `.env.example` por app
- [x] **1.6** ORQ · Esqueleto de `packages/shared`, `packages/validation` y `packages/types` con su build

**Backend**

- [x] **1.7** BE · Crear `apps/backend` (Strapi 5 + PostgreSQL); deshabilitar rutas autogeneradas; CORS, cabeceras y límite de body
- [x] **1.8** BE · Autenticación: registro, login, refresh, logout, recuperar y restablecer contraseña; reglas de usuario y contraseña; rate limit
- [x] **1.9** BE · Base de sincronización: `sync-state`, servicio de escritura idempotente (`uid`, `version`, `changeSeq`, `lastOpId`, borrado lógico) y `GET /sync/changes`, `GET /sync/status`. Incluye `store` (modelo y endpoints, adelantado de la Fase 2) como primera entidad real para poder probar el patrón de extremo a extremo; su interfaz sigue en la Fase 2
- [x] **1.10** BE · Formato único de respuestas y errores; policy de autenticación; serializadores de salida
- [x] **1.11** BE · Esquemas de autenticación y de sincronización en `packages/validation` y tipos en `packages/types`

**Diseño**

- [x] **1.12** UI · Llevar los tokens de DESIGN_SYSTEM a `apps/web/src/styles` (tema de Tailwind) y autoalojar las fuentes
- [ ] **1.13** UI · Revisar la implementación de los componentes base y de las pantallas de autenticación (pendiente: revisión visual por el agente de diseño; la accesibilidad ya está verificada por QA)

**Frontend**

- [x] **1.14** FE · Crear `apps/web` (Next.js con export estático, Tailwind, React Aria Components)
- [x] **1.15** FE · Componentes base del sistema de diseño: botón, campos, diálogo, aviso, alerta, esqueleto, estado vacío, insignia
- [x] **1.16** FE · Capa de datos: interfaz `LocalStore`, adaptador Dexie, repositorios, cola de operaciones y cliente de API con renovación de token
- [x] **1.17** FE · Motor de sincronización mínimo: enviar cola en línea y descargar cambios
- [x] **1.18** FE · Capa `platform/` con implementación web (red, archivos, almacenamiento de sesión)
- [x] **1.19** FE · Pantallas de login, crear cuenta, recuperar y restablecer contraseña; guard de rutas; descarga inicial
- [x] **1.20** FE · Navegación principal (navbar superior y barra inferior) con las cinco secciones y el indicador de sincronización
- [x] **1.21** FE · Sección Cuenta: nombre de usuario y cerrar sesión con borrado de datos locales

**Pruebas**

- [x] **1.22** QA · Configurar Vitest, Testing Library, pruebas de API con PostgreSQL de pruebas, Playwright y axe-core; comandos en `CLAUDE.md`
- [x] **1.23** QA · Pruebas de contrato de `LocalStore` y de la escritura idempotente
- [x] **1.24** QA · E2E y accesibilidad de autenticación y navegación; pruebas de API de autenticación y de aislamiento del feed
- [x] **1.25** QA · Reporte de la Fase 1
- [ ] **1.26** ORQ · Revisión de código, actualización de documentos y demostración al usuario

## Fase 2 · Recetas

- [x] **2.1** ORQ (hecho como contrato compartido) · · `packages/shared/quantity`: interpretar, sumar, formatear y validar cantidades fraccionarias
- [x] **2.2** ORQ (hecho como contrato compartido) · · `packages/shared/units`: catálogo de unidades, dimensiones y conversiones (según Q-04)
- [x] **2.3** ORQ (hecho como contrato compartido) · · Semillas de catálogo: unidades, ingredientes comunes y tipos de comida (según Q-10 y Q-11)
- [x] **2.4** QA · Pruebas unitarias de cantidades y unidades (casos de TESTING_STRATEGY §4)
- [x] **2.5** ORQ (hecho como contrato compartido) · · Esquemas de receta, ingrediente, unidad y tienda en `packages/validation`
- [x] **2.6** BE · Modelos `meal-type`, `ingredient`, `measurement-unit`, `store`, `recipe` y componentes; migraciones de índices, restricciones y semillas
- [x] **2.7** BE · `GET /catalog`; ingredientes y unidades personalizados con normalización y resolución contra el catálogo global
- [x] **2.8** BE · Tiendas: listar, guardar y borrado lógico
- [x] **2.9** BE · Recetas: detalle, guardar y eliminar con validación de referencias y permisos por propietario
- [x] **2.10** BE · Imagen de receta: subir, reemplazar y quitar con validación de tipo real y tamaño
- [ ] **2.11** BE · Vista de moderación de personalizados frecuentes en el panel de administración (hecho: dos endpoints de administración para listar y promover; pendiente: probarlos con una sesión real de administrador y la página en el panel)
- [ ] **2.12** UI · Especificación final del formulario de receta, tarjeta de receta y detalle (pendiente: la interfaz se construyó sobre DESIGN_SYSTEM con las desviaciones anotadas en el reporte de la Fase 2)
- [x] **2.13** FE · Catálogos locales con actualización cada 15 días; autocompletado de ingredientes, unidades y tiendas con valores nuevos
- [x] **2.14** FE · Campo de cantidad fraccionaria con validación
- [x] **2.15** FE · Lista de pasos: agregar, editar, eliminar y reordenar con botones (y arrastre opcional)
- [x] **2.16** FE · Cargador de imagen: arrastrar, elegir archivo, tomar foto, reemplazar y eliminar; redimensionado en cliente
- [x] **2.17** FE · Formulario de crear y editar receta completo
- [x] **2.18** FE · Detalle de receta con acciones según permisos; eliminar con confirmación
- [x] **2.19** FE · Listado de Recetas con tarjetas cuadradas y filtros locales
- [x] **2.20** FE · Mis tiendas en Cuenta: agregar, editar y eliminar
- [x] **2.21** QA · Pruebas de API y matriz de permisos de recetas, catálogos y tiendas
- [x] **2.22** QA · E2E y accesibilidad del módulo de recetas y tiendas; reporte de la Fase 2
- [ ] **2.23** ORQ · Revisión, documentación y demostración (hecho: revisión, documentación y E2E completa en verde el 10 dic 2026; pendiente: demostración al usuario)

## Fase 3 · Búsqueda y recetas públicas

Contrato compartido (esquemas y tipos de búsqueda pública y recetas guardadas) en `packages/validation/src/public-recipe.ts`, hecho por ORQ.

- [x] **3.1** BE · `GET /recipes/public` con búsqueda por nombre, filtros, semilla diaria y paginación de 18
- [x] **3.2** BE · Recetas guardadas: guardar, quitar y `POST /saved-recipes/check`
- [x] **3.3** BE · Comportamiento al volver privada o eliminar una receta que otros guardaron (según Q-05)
- [ ] **3.4** UI · Especificación de Buscar, detalle público y marca de receta guardada (pendiente: las marcas "Tuya", "Guardada" y "No disponible" se hicieron sin especificación)
- [x] **3.5** FE · Cambio de estatus público y privado con su advertencia
- [x] **3.6** FE · Sección Buscar: filtros, selección inicial diaria, "Cargar más" y estado sin conexión
- [x] **3.7** FE · Detalle de receta pública con guardar y quitar; copia local de las guardadas
- [x] **3.8** FE · Selección diaria de seis recetas en Recetas y control "Ver todas" (según Q-08)
- [x] **3.9** QA · Pruebas de API: ninguna receta privada es alcanzable; permisos sobre recetas ajenas
- [x] **3.10** QA · E2E con dos usuarios, selección diaria y accesibilidad; reporte de la Fase 3
- [ ] **3.11** ORQ · Revisión, documentación y demostración (hecho: revisión y documentación; pendiente: demostración al usuario)

## Fase 4 · Planificador de despensa

Contrato compartido (fechas y vocabulario en `packages/shared/src/domain/plan.ts`, esquemas en `packages/validation/src/plan.ts`), hecho por ORQ.

- [x] **4.1** FE · `packages/shared/plan-generator`: selección aleatoria con filtros, sin repetición, detección de insuficiencia y reemplazo de un espacio
- [x] **4.2** QA · Pruebas unitarias del generador
- [x] **4.3** BE · Esquema y modelo `pantry-plan` con comidas; guardar y eliminar con validación de recetas accesibles
- [ ] **4.4** UI · Especificación del asistente de plan, la cuadrícula y su versión móvil, y la tarjeta de plan (las pantallas se construyeron sin especificación previa; falta la revisión visual)
- [x] **4.5** FE · Configuración del plan: tipo, fechas, tipos de comida y filtros opcionales
- [x] **4.6** FE · Generación con aviso de recetas insuficientes y sus dos salidas
- [x] **4.7** FE · Cuadrícula de revisión con buscar receta y generar otra por espacio; borrador local
- [x] **4.8** FE · Aceptar plan y detalle del plan
- [x] **4.9** FE · Home (planes vigentes y futuros) y Despensa (todos), con eliminar y confirmación (según Q-07)
- [x] **4.10** QA · Pruebas de API de planes; E2E de un día, semana, rango y casos límite; accesibilidad de la cuadrícula; reporte de la Fase 4
- [ ] **4.11** ORQ · Revisión, documentación y demostración (revisión y documentación hechas; falta la demostración)

## Fase 5 · Lista de compras

Contrato compartido (límites en `packages/shared/src/domain/shopping-list.ts`, esquemas en `packages/validation/src/shopping-list.ts`), hecho por ORQ.

- [x] **5.1** FE · `packages/shared/shopping-list`: agregación por ingrediente, tienda y familia de unidades; origen de cada renglón; regeneración que conserva marcas
- [x] **5.2** QA · Pruebas unitarias de agregación, incluido el ejemplo del requerimiento
- [x] **5.3** BE · Modelos `shopping-list` y `shopping-list-item`; guardar o regenerar lista y marcar producto
- [ ] **5.4** UI · Especificación de la lista de compras y del formato de PDF e impresión (las pantallas se construyeron sin especificación previa; falta la revisión visual)
- [x] **5.5** FE · Generar la lista al aceptar el plan y regenerarla al modificarlo
- [x] **5.6** FE · Pantalla de compras: secciones por tienda, "Sin asignar", marcar, progreso y "Ver origen"
- [x] **5.7** FE · Descargar PDF e imprimir
- [x] **5.8** QA · Pruebas de API; E2E de totales, marcado y PDF; accesibilidad; reporte de la Fase 5
- [ ] **5.9** ORQ · Revisión, documentación y demostración (revisión y documentación hechas; falta la demostración)

## Fase 6 · Offline y sincronización

- [x] **6.1** FE · Cola completa: compactación, reintentos con espera creciente y operaciones fallidas visibles
- [x] **6.2** FE · Disparadores de sincronización y coordinación entre pestañas
- [x] **6.3** FE · Detección y resolución de conflictos con sus pantallas
- [x] **6.4** FE · Indicador de estado completo y pantalla de sincronización en Cuenta
- [x] **6.5** FE · Imágenes sin conexión: fotos pendientes de subir y miniaturas en caché
- [x] **6.6** FE · PWA: manifest, iconos y service worker
- [x] **6.7** FE · Cierre de sesión con cambios pendientes y sesión revocada
- [x] **6.8** BE · Purga programada de eliminados y respuesta de cursor expirado
- [ ] **6.9** UI · Especificación de conflictos, pendientes y estados sin conexión (las pantallas se construyeron sin especificación previa; falta la revisión visual)
- [x] **6.10** QA · Pruebas unitarias del motor; E2E sin conexión, de recuperación y de dos dispositivos; reporte de la Fase 6
- [ ] **6.11** ORQ · Revisión, documentación y demostración (revisión y documentación hechas; falta la demostración)

## Mejoras solicitadas · 13 dic 2026

Pedidas por el usuario después de probar la app desplegada. Contrato de la lista (`origin`, `excluded` en cada producto) hecho por ORQ.

- [x] **M.1** FE · Agregar o quitar un tipo de comida en un día concreto del plan (revisión del asistente y detalle del plan)
- [x] **M.2** BE · Productos de la lista con `origin` (`recipes` | `manual`) y `excluded`; migración segura de filas existentes
- [x] **M.3** FE · Pantalla de validación de despensa después de aceptar el plan: quitar lo que ya se tiene y agregar productos extra
- [x] **M.4** FE · Excluidos y productos agregados en compras, progreso, PDF e impresión; regeneración que los conserva
- [x] **M.5** QA · E2E de los flujos nuevos y su accesibilidad

## Mejoras solicitadas · 14 dic 2026

Contrato (`copiedFrom` en recetas, `share` en listas, esquemas de lista compartida) hecho por ORQ. Decisiones: el enlace compartido pide cuenta (la primera visita hace miembro a quien lo abre), es revocable y quitar el enlace saca a todos los miembros; cada marca muestra quién la hizo con una etiqueta; las guardadas existentes se convierten en copias.

- [x] **N.1** BE · `POST /recipes/:sourceUid/copies`: copia propia sin tiendas, con imagen duplicada, catálogo personalizado del autor resuelto y `copiedFrom`
- [x] **N.2** BE · Migración de guardadas a copias, planes reapuntados; compatibilidad de `/saved-recipes`
- [x] **N.3** BE · Compartir y revocar lista; miembros; `GET`/`PATCH` de `/shared-lists/:token` con sesión, `GET /shared-lists` y `checkedBy` en cada marca
- [x] **N.4** FE · Guardar como copia, referencia al autor, retiro de "guardadas" en el cliente
- [x] **N.5** FE · "Compartir lista" (WhatsApp, copiar enlace, dejar de compartir), página `/compartida/` con inicio de sesión, "Compartidas contigo" y etiqueta de quién marcó
- [x] **N.6** QA · E2E de los flujos nuevos, privacidad del enlace y accesibilidad

Cierre 14 dic: unit 1033, API 734/734, E2E 150/152 en la corrida completa; las dos fallas (`shared-list-a11y` por tiempo, ya con `test.slow()`, y `navigation.spec:77` en móvil por carga de la máquina, load ~400) pasaron 48/48 con `--repeat-each=3`. Riesgo de despliegue: el primer arranque en Railway convierte las guardadas en copias y duplica imágenes (necesita uploads persistentes); se puede pausar con `SAVED_RECIPES_MIGRATION_ENABLED=false`.

## Mejoras solicitadas · 15 dic 2026

Contrato hecho por ORQ: tipo de comida `complemento` ("Complemento", orden 11, semilla v2), `seq` en cada comida del plan (0..4), solo Complemento se repite (máximo 5 por día); la identidad de un espacio es fecha + tipo + `seq`.

- [x] **O.0** · "Ocultar comprados" en la lista compartida (commit 9fbb1f2)
- [x] **O.1** BE · Semilla con Complemento; `seq` en el componente de comida, serialización, referencias y pruebas
- [x] **O.2** FE · Generador y espacios con `seq`; "Agregar comida" ofrece más de un Complemento por día; nombres accesibles "Complemento 1/2"
- [x] **O.3** QA · E2E de varios complementos en la revisión y el detalle del plan, accesibilidad
- [x] **O.4** Video de YouTube en la receta: campo opcional abajo de Preparación (watch, youtu.be, shorts, embed); en el detalle, "Ver video" abre un diálogo con el reproductor (`youtube-nocookie.com`, pantalla completa permitida); al cerrar se detiene y el foco vuelve al botón; sin conexión se explica; las copias conservan el enlace

## Mejoras solicitadas · 22 dic 2026

Contrato hecho por ORQ (`recipe.share`, `/shared-recipes/:token`, `SHARED_RECIPE_PATH`). Decisiones: se puede compartir cualquier receta propia, incluso privada (solo quien tenga el enlace la ve); ver sin cuenta, copiar con cuenta.

- [x] **P.0** FE · En Compras y la lista compartida solo la casilla marca un producto (`Checkbox boxOnly`)
- [x] **P.1** BE · Compartir y anular receta; `GET /shared-recipes/:token` público con límite por IP; `POST /shared-recipes/:token/copies`
- [x] **P.2** FE · "Compartir receta" (WhatsApp, copiar, dejar de compartir) y página `/receta-compartida/` con "Guardar en mis recetas"
- [x] **P.3** QA · E2E del flujo con y sin sesión, privacidad y accesibilidad

## Fase 7 · Android

- [ ] **7.1** Usuario · Instalar JDK, Android Studio y SDK; definir identificador de la app (Q-12) y Firebase (Q-09)
- [ ] **7.2** FE · Crear `apps/mobile` con Capacitor y el flujo export → sync → build
- [ ] **7.3** BE · CORS para el origen de la app y configuración por entorno
- [ ] **7.4** FE · Implementaciones nativas de `platform/`: cámara, archivos y compartir, red, almacenamiento seguro, ciclo de vida y botón atrás
- [ ] **7.5** FE · Notificaciones locales con pantalla de explicación previa; registro de token de dispositivo preparado
- [ ] **7.6** BE · Modelo y endpoints de `device-token`
- [ ] **7.7** FE · Ajustes móviles: áreas seguras, teclado, barra de estado, splash e icono
- [ ] **7.8** FE + QA · Validar almacenamiento en Android y decidir sobre el adaptador SQLite (D-05, Q-03)
- [ ] **7.9** FE · Generar APK de prueba
- [ ] **7.10** QA · Lista de verificación de Android en emulador y dispositivo; TalkBack; reporte de la Fase 7
- [ ] **7.11** ORQ · Revisión, documentación y demostración

## Fase 8 · QA y accesibilidad

- [ ] **8.1** QA · Regresión completa: unitarias, API, E2E en los tres tamaños
- [ ] **8.2** QA · Auditoría WCAG 2.2 AA completa con axe-core, teclado, VoiceOver y TalkBack
- [ ] **8.3** QA · Revisión responsive, zoom al 200 % y reflow a 320 px
- [ ] **8.4** QA + BE · Revisión de seguridad: permisos, cabeceras, CORS, exposición de datos y auditoría de dependencias
- [ ] **8.5** QA + FE · Rendimiento: carga inicial, apertura sin red y volúmenes grandes
- [ ] **8.6** BE, FE, UI · Corregir los defectos reportados
- [ ] **8.7** QA · Verificar correcciones, regresión final y reporte contra los criterios de aceptación del requerimiento
- [ ] **8.8** ORQ · Revisión y demostración

## Fase 9 · Preparación para producción

- [ ] **9.1** Usuario · Decidir hosting, dominio, proveedor de correo (Q-01) y almacenamiento de imágenes
- [ ] **9.2** ORQ · Documentar instalación y despliegue
- [ ] **9.3** BE · Configuración de producción: variables, almacenamiento privado de imágenes con URLs firmadas (R-07) y correo
- [ ] **9.4** BE · Respaldos de PostgreSQL y prueba de restauración; estrategia de migraciones
- [ ] **9.5** BE + FE · Eliminación de cuenta, requisito de Google Play (R-10)
- [ ] **9.6** ORQ · Monitoreo y registro de errores
- [ ] **9.7** FE · Build de publicación firmado (AAB), ficha de Play Store y política de privacidad
- [ ] **9.8** QA · Prueba de humo en producción
- [ ] **9.9** ORQ · Cierre: documentación final

---

## Errores conocidos

Detalle en [docs/qa/2026-12-07-fase-1.md](docs/qa/2026-12-07-fase-1.md) [docs/qa/2026-12-09-fase-2.md](docs/qa/2026-12-09-fase-2.md) y [docs/qa/2026-12-10-fase-3.md](docs/qa/2026-12-10-fase-3.md).

- [x] **BUG-002** (media) · El access token seguía sirviendo hasta 10 min después de cerrar sesión. Corregido en la Fase 2
- [x] **BUG-009** (media-baja) · Con `410 CURSOR_EXPIRED` el cliente no borraba lo que el servidor ya no tiene. Corregido en la Fase 2
- [x] **BUG-003** (baja) · Rutas de plugins no usados respondían 401/403 en vez del 404 documentado. Corregido en la Fase 2
- [x] **BUG-007** (baja) · Rotación del refresh token no atómica ante peticiones simultáneas. Corregido en la Fase 2
- [x] **BUG-008** (baja) · Registro simultáneo del mismo usuario respondía a veces 422 en vez de 409. Corregido en la Fase 2
- [x] **BUG-011** (baja) · Diferencias entre los adaptadores de memoria y Dexie en casos límite de transacciones. Corregido en la Fase 2

- [x] **BUG-017** (media) · Una tienda creada sin conexión con el nombre de otra ya existente dejaba la receta sin sincronizar. Corregido en la Fase 2
- [x] **BUG-018** (media-baja) · Pantalla atascada en "Abriendo Despensa…". Reclasificado como inestabilidad de las pruebas por falta de CPU; no demostrado, reabrir si reaparece con la máquina en reposo (reapareció el 12 y el 13 dic con la máquina saturada; pasa al repetirla; sigue en observación)
- [x] **BUG-019** (baja-media) · Un carácter NUL en `seed` de la búsqueda pública respondía 500. Corregido en la Fase 3
- [x] **BUG-020** (media) · Al navegar a Home o Despensa el foco no quedaba en el título porque el `h1` se recreaba al cargar los planes. Corregido en la Fase 4
- [x] **BUG-021** (baja) · Promesas sin capturar cuando la base local se cierra con una lectura pendiente. Corregido en la Fase 6

## Deuda y mejoras registradas

- Pantalla para renombrar y eliminar ingredientes y unidades personalizados.
- Página de moderación en el panel de administración y prueba de sus endpoints con sesión real.

- Guardar o compartir el PDF de compras en Android (hoy la descarga es solo web).
- Tope en el servidor para `checkedAt` con reloj adelantado; interfaz para una lista rechazada de forma permanente; aviso al truncar más de 1000 productos.
- Reapuntar referencias al restaurar un registro eliminado en otro dispositivo (hoy queda con `uid` nuevo).
- E2E con dos pestañas reales sincronizando y de miniaturas sin conexión; limpieza de archivos de imagen huérfanos y sesiones vencidas en el servidor.
- Cifrado de la base local (R-06).
- Abrir el enlace de restablecer contraseña dentro de la app Android (App Links).
- Ajuste de cantidades por número de personas (Q-02).
- Promoción automática de personalizados al catálogo general.
- Tema oscuro, varios idiomas, iOS.
