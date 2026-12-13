# Despensa · Resumen del proyecto

Estado: **Fase 0 entregada. Nada se implementa hasta que el usuario apruebe este documento y la arquitectura.**

## 1. Qué es

Plataforma multiusuario para:

1. **Administrar recetas** propias, con ingredientes en cantidades fraccionarias, pasos ordenados e imagen.
2. **Descubrir y guardar** recetas públicas de otros usuarios.
3. **Generar planes de alimentación** al azar (un día, una semana o hasta un mes) a partir de las recetas disponibles.
4. **Obtener la lista de compras** del plan, sumada por ingrediente y agrupada por tienda.

Funciona como web responsive y como app Android instalable, y permite consultar y modificar recetas y planes sin conexión.

Nombre de trabajo: **Despensa** (el documento de origen se titula "Despansa Prompt"; ver duda Q-12).

## 2. Punto de partida

- El repositorio contenía únicamente `Despansa Prompt.pdf`. No hay código previo que conservar ni repositorio git inicializado.
- Herramientas disponibles en el equipo: Node 22.17, pnpm 11.1, Docker 29. **Faltan** JDK moderno y Android SDK (necesarios hasta la Fase 7).

## 3. Agentes

| Agente | Origen | Estado |
|---|---|---|
| `backend-architect` | [engineering-backend-architect.md](https://github.com/MK-ORGANIZATION-1/AGENTS-COLLECTION/blob/main/AGENTS/CLAUDE-CODE/engineering-backend-architect.md) | Descargado y configurado |
| `frontend-developer` | [engineering-frontend-developer.md](https://github.com/MK-ORGANIZATION-1/AGENTS-COLLECTION/blob/main/AGENTS/CLAUDE-CODE/engineering-frontend-developer.md) | Descargado y configurado |
| `ui-designer` | [design-ui-designer.md](https://github.com/MK-ORGANIZATION-1/AGENTS-COLLECTION/blob/main/AGENTS/CLAUDE-CODE/design-ui-designer.md) | Descargado y configurado |
| `qa-accessibility-engineer` | Creado para este proyecto | Configurado |
| Project Orchestrator | Sesión principal de Claude Code | Reglas en `CLAUDE.md` |

Las tres URLs respondieron correctamente y los archivos se leyeron completos antes de instalarlos en `.claude/agents/`. A cada uno se le hicieron dos cambios, conservando el perfil original íntegro debajo:

- **Encabezado:** el `name` original ("Backend Architect") no es un identificador válido para Claude Code; se cambió a formato `backend-architect` y se reescribió la descripción para este proyecto.
- **Sección de proyecto antepuesta:** rutas que puede modificar, documentos que debe leer, reglas de colaboración y las reglas de Despensa que **prevalecen** sobre el perfil genérico. Era necesario porque los perfiles traen recomendaciones que aquí no aplican: microservicios, Redis y colas (este backend es un monolito Strapi), "extensiones de editor" en el de frontend, y WCAG 2.1 en lugar del 2.2 que pide el proyecto.

Los agentes nuevos quedan disponibles al abrir una sesión nueva de Claude Code en esta carpeta.

## 4. Arquitectura en una página

- **Local-first:** la interfaz trabaja contra una base local (IndexedDB con Dexie) y un motor de sincronización habla con el servidor. Un solo camino de código con y sin conexión.
- **Una sola interfaz:** Next.js con export estático, que se publica como web/PWA y se empaqueta en Android con Capacitor.
- **Backend:** monolito Strapi 5 + PostgreSQL con rutas REST propias, todas autenticadas y acotadas por propietario.
- **Lógica compartida:** cantidades, unidades, generador de planes y lista de compras son funciones puras en `packages/shared`, usadas por cliente y servidor.
- **Monorepo pnpm:** `apps/web`, `apps/backend`, `apps/mobile`, `packages/shared`, `packages/validation`, `packages/types`.

Detalle y diagramas en [ARCHITECTURE.md](ARCHITECTURE.md).

## 5. Decisiones técnicas principales

| # | Decisión | Justificación breve |
|---|---|---|
| D-01 | Next.js con `output: 'export'`, todo en cliente | Capacitor solo empaqueta estáticos; la app exige sesión (el SEO no aporta) y los datos salen de la base local |
| D-02 | Rutas de Strapi personalizadas; las autogeneradas se deshabilitan | Ningún dato queda expuesto por un permiso mal marcado en el panel |
| D-03 | `uid` de cliente, `version`, `changeSeq` y borrado lógico en todo lo sincronizable | Crear sin conexión, detectar conflictos, descargar solo cambios y propagar eliminaciones |
| D-04 | Un solo camino de escritura: local + cola | Sin lógica duplicada para "en línea" y "sin conexión" |
| D-05 | Dexie detrás de una interfaz; SQLite en Android solo si las pruebas lo piden | Evita mantener dos implementaciones sin evidencia de necesitarlas |
| D-06 | Lógica de negocio pura y compartida | Funciona sin red y se valida igual en el servidor |
| D-07 | Cantidades como fracción (numerador y denominador) | Sumas exactas, sin errores de redondeo |
| D-08 | Access token corto + refresh token | Sesiones revocables; nada sensible en `localStorage` |
| D-09 | Ingredientes y unidades en una tabla cada uno, con `scope` | Simplifica relaciones, autocompletado y promoción al catálogo |
| D-10 | Pasos, ingredientes de receta y comidas de plan como componentes repetibles | Filas independientes y ordenadas; la receta se versiona y autoriza como unidad |
| D-11 | React Aria Components como primitivas accesibles | Combobox con valores libres y diálogos accesibles sin construirlos desde cero |
| D-12 | PDF generado en el cliente | Funciona sin conexión y con el mismo código en web y Android |
| D-13 | Barra inferior en Android, navbar superior en web | Lo pedido; con una propuesta para web angosta (Q-06) |

## 6. Contradicciones y ambigüedades detectadas en el requerimiento

| # | Hallazgo | Cómo se resolvió |
|---|---|---|
| 1 | Next.js y Capacitor: el propio documento pide verificar compatibilidad | D-01 |
| 2 | Offline es "muy importante" pero está en la Fase 6, después de construir cuatro módulos | La base local-first se construye en la Fase 1; la Fase 6 completa la sincronización (ver [ROADMAP.md](ROADMAP.md)) |
| 3 | Home y Despensa muestran ambos la lista de planes | Home: vigentes y futuros. Despensa: todos, y ahí se crean. Duda Q-07 |
| 4 | Recetas "muestra inicialmente seis al azar" pero no dice cómo ver las demás | Control "Ver todas" y filtros. Duda Q-08 |
| 5 | Buscar: "los resultados se actualizan máximo una vez al día" y también "las búsquedas consultan resultados actualizados" | Solo la selección inicial sin filtros es diaria |
| 6 | La lista de filtros de costo llegó dañada en el PDF ("$ Económico" y un renglón que solo dice "Medio") | Se asume $ Económico, $$ Medio, $$$ Alto. Duda Q-10 |
| 7 | "Navbar superior en web" frente a "diseño mobile-first" | Duda Q-06 |
| 8 | "SQLite en Android cuando sea conveniente" frente a "compartir la mayor cantidad de lógica" | D-05. Duda Q-03 |
| 9 | "Los datos locales no deben quedar accesibles tras cerrar sesión" frente a "nunca perder cambios del usuario" | Se sincroniza antes de cerrar sesión y, si no se puede, se advierte antes de borrar |
| 10 | El PDF de compras lleva "Nombre del plan", pero la configuración del plan no pide un nombre | El plan tiene nombre, autogenerado y editable |
| 11 | "Rango máximo de 1 mes" sin precisar | 31 días contando inicio y fin |
| 12 | "No sumar unidades incompatibles salvo conversión válida y explícita", sin decir cuáles lo son | Tabla de conversiones en [DATABASE.md](DATABASE.md). Duda Q-04 |
| 13 | No dice qué pasa con una receta guardada cuando su dueño la vuelve privada o la elimina | Duda Q-05 |
| 14 | No dice si las cantidades se ajustan al número de personas | No en la versión 1. Duda Q-02 |
| 15 | Los perfiles de agentes descargados contradicen el stack pedido | Sección de proyecto antepuesta en cada agente |

## 7. Riesgos

| # | Riesgo | Impacto | Mitigación |
|---|---|---|---|
| R-01 | El modo de refresh tokens de Strapi users-permissions no está verificado contra la versión que se instalará | Alto | Spike al inicio de la Fase 1. Si no sirve, se documenta la alternativa antes de implementarla |
| R-02 | La sincronización con conflictos y varios dispositivos es la pieza más compleja | Alto | Protocolo definido desde ahora; base en Fase 1; pruebas de dos dispositivos automatizadas |
| R-03 | Strapi dentro de un monorepo pnpm consumiendo paquetes TypeScript compartidos (formato de módulos, versión de TypeScript) | Medio | Spike en Fase 1. Alternativa: Strapi con instalación independiente consumiendo los paquetes ya compilados |
| R-04 | El export estático impide SSR y SEO; si después se quisieran páginas públicas indexables de recetas, habría que agregar otro sitio | Medio | Aceptado: la app exige sesión. Se registra como limitación |
| R-05 | Entorno Android ausente (JDK moderno, Android Studio, SDK) | Medio | Instalar antes de la Fase 7. No bloquea las fases anteriores |
| R-06 | Los datos locales no están cifrados en reposo en web, y tras una sesión revocada quedan en el dispositivo hasta que alguien inicie sesión | Medio | Base por cuenta, borrado al cerrar sesión, advertencia al cambiar de cuenta. Cifrado local queda como mejora |
| R-07 | Con almacenamiento local de archivos, la imagen de una receta privada es accesible para quien conozca su URL | Medio | Nombres de archivo aleatorios en desarrollo; en producción, almacenamiento privado con URLs firmadas (decisión de Fase 9) **Estado tras la Fase 2:** el nombre del archivo es aleatorio (más de 128 bits) y no se puede adivinar, pero quien obtenga la URL ve la imagen aunque la receta sea privada o esté eliminada lógicamente. Pendiente para la Fase 9: proveedor con URL firmadas o endpoint autenticado |
| R-08 | Catálogo con duplicados por plurales y variantes ("jitomate", "jitomates", "tomate rojo") | Medio | Normalización, sinónimos y moderación; la calidad dependerá de curar el catálogo |
| R-09 | Service worker con el empaquetador actual de Next.js | Bajo | Se elige herramienta en Fase 1; alternativa: service worker propio mínimo |
| R-10 | Google Play exige que una app con creación de cuentas permita eliminarlas | Medio | No está en el requerimiento; se agrega a la Fase 9 como condición para publicar |
| R-11 | Sin proveedor de correo definido no funciona "recuperar contraseña" en producción | Medio | Mailpit en desarrollo; decisión antes de la Fase 9 (Q-01) |
| R-12 | El mismo ingrediente con tiendas distintas sale en renglones separados, lo que puede sorprender | Bajo | Es lo que pide "agrupar por lugar de compra"; "Ver origen" lo explica |
| R-13 | Versiones recientes sin historial conjunto (TypeScript 7, Next 16, Capacitor 9, Strapi 5) | Bajo | Versiones fijadas tras comprobar compatibilidad en Fase 1 |

## 8. Dudas que necesitan aprobación

Cada una trae una recomendación; si no hay respuesta, se usará esa. Las marcadas **bloquea** deben resolverse antes de la fase indicada.

**Estado al 7 dic 2026:** el usuario aprobó continuar con la Fase 1 sin responder las dudas, así que **Q-01 y Q-06 quedaron resueltas con su recomendación** (sin confirmación de correo; barra inferior por debajo de 768 px). Las demás siguen abiertas hasta la fase que bloquean y se pueden cambiar antes de implementarla.

| # | Duda | Recomendación | Bloquea |
|---|---|---|---|
| Q-01 | ¿Se exige confirmar el correo al registrarse? ¿Qué proveedor de correo se usará en producción? | Sin confirmación en la versión 1; Mailpit en desarrollo; elegir proveedor antes de la Fase 9 | Fase 1 (confirmación), Fase 9 (proveedor) |
| Q-02 | ¿La lista de compras ajusta cantidades según el número de personas, o usa la receta tal cual? | Tal cual en la versión 1 | Fase 5 |
| Q-03 | ¿Aceptas empezar con IndexedDB también en Android y agregar SQLite solo si las pruebas de la Fase 7 lo justifican? | Sí | Fase 6 |
| Q-04 | ¿Se convierten entre sí las medidas de cocina y las métricas (1 taza = 240 ml, 1 cucharada = 15 ml, 1 cucharadita = 5 ml), de modo que "1 taza de leche" + "500 ml de leche" = "740 ml"? | Sí, y kg↔g, l↔ml y docena↔pieza. El resto no se convierte | Fase 2 |
| Q-05 | Si el dueño de una receta pública la vuelve privada o la elimina, ¿quienes la guardaron la pierden o conservan una copia? | La pierden (se respeta la privacidad del dueño); sus planes ya aceptados conservan nombre y lista de compras | Fase 3 |
| Q-06 | En web con pantalla angosta (menos de 768 px), ¿navbar superior o barra inferior como en Android? | Barra inferior en angosto, navbar superior de 768 px en adelante | Fase 1 |
| Q-07 | ¿Home muestra solo planes vigentes y futuros, y Despensa todos (incluidos pasados) más el botón de crear plan? | Sí | Fase 4 |
| Q-08 | ¿Las seis recetas al azar incluyen las guardadas de otros usuarios? ¿Está bien un control "Ver todas" para el listado completo? | Incluyen propias y guardadas; sí a "Ver todas" | Fase 3 |
| Q-09 | ¿Ya existe un proyecto de Firebase para las notificaciones push futuras? | Dejar la integración inactiva hasta que exista | Fase 7 |
| Q-10 | ¿Las etiquetas de costo son $ Económico, $$ Medio, $$$ Alto? | Sí | Fase 2 |
| Q-11 | El requerimiento lista "Almuerzo" antes de "Desayuno". ¿Se respeta ese orden o se ordena por hora del día? | Por hora del día: Desayuno, Almuerzo, Brunch, Comida, Merienda, Cena, Recena, y al final Colación, Postre y Botana | Fase 2 |
| Q-12 | ¿El nombre de la app es "Despensa"? ¿Cuál será el identificador de Android (por ejemplo `com.tudominio.despensa`) y el dominio? | Usar "Despensa" como nombre de trabajo; identificador y dominio antes de la Fase 7 | Fase 7 |

Además, [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md#10-dudas-abiertas) lista dudas de diseño (Q-D1 a Q-D8). Las que conviene decidir antes de la Fase 1: formato de fecha ("Sep 6, 2026" literal o "6 sep 2026"), nombre del primer destino ("Home" o "Inicio") y marca tipográfica a falta de logotipo.

## 9. Primera fase lista para comenzar

La Fase 1 (infraestructura y fundamentos) está desglosada en [TASKS.md](../TASKS.md) y puede empezar en cuanto se aprueben la arquitectura y las dudas Q-01 y Q-06. Empieza por tres verificaciones cortas que confirman las decisiones más arriesgadas antes de construir sobre ellas: sesión con refresh tokens en Strapi (R-01), paquetes compartidos dentro del monorepo (R-03) y service worker con el export estático (R-09).

## 10. Documentos

[ARCHITECTURE](ARCHITECTURE.md) · [DATABASE](DATABASE.md) · [API_SPECIFICATION](API_SPECIFICATION.md) · [USER_FLOWS](USER_FLOWS.md) · [DESIGN_SYSTEM](DESIGN_SYSTEM.md) · [OFFLINE_STRATEGY](OFFLINE_STRATEGY.md) · [ANDROID_STRATEGY](ANDROID_STRATEGY.md) · [TESTING_STRATEGY](TESTING_STRATEGY.md) · [ROADMAP](ROADMAP.md) · [TASKS](../TASKS.md)
