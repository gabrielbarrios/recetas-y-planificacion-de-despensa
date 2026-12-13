# CLAUDE.md

Guía para Claude Code en este repositorio. La sesión principal actúa como **Project Orchestrator**.

## Proyecto

**Despensa**: plataforma multiusuario para administrar recetas, descubrir recetas públicas y generar planes de alimentación con su lista de compras. Web responsive + Android (Capacitor), offline-first.

El requerimiento original está en `Despansa Prompt.pdf`. La fuente de verdad del diseño técnico es `docs/`.

## Estado

**Fase 1 (infraestructura y fundamentos) terminada el 8 dic 2026** (`docs/qa/2026-12-07-fase-1.md`); pendientes la revisión visual de diseño (1.13) y la demostración (1.26). **Fase 2 (recetas) terminada el 9 dic 2026** (`docs/qa/2026-12-09-fase-2.md`). **Fase 3 (búsqueda y recetas públicas) terminada el 10 dic 2026** (`docs/qa/2026-12-10-fase-3.md`): las tres suites en verde, sin defectos abiertos. Pendientes de las tres fases: revisión visual de diseño (1.13, 2.12, 3.4), demostraciones al usuario y la moderación sin probar con una sesión real de administrador. Q-04, Q-05, Q-08, Q-10 y Q-11 se tomaron con su recomendación. **Fase 4 (planificador de despensa) terminada el 12 dic 2026** (`docs/qa/2026-12-12-fase-4.md`; tres suites en verde, pendientes la revisión visual 4.4 y la demostración 4.11). **Fase 5 (lista de compras) terminada el 12 dic 2026** (`docs/qa/2026-12-12-fase-5.md`; tres suites en verde, E2E 136/136; pendientes la revisión visual 5.4 y la demostración 5.9); Q-02 se tomó con su recomendación (cantidades tal cual). **Fase 6 (offline y sincronización) terminada el 12 dic 2026** (`docs/qa/2026-12-12-fase-6.md`; tres suites en verde, E2E 143/143; pendientes la revisión visual 6.9 y la demostración 6.11); Q-03 se tomó con su recomendación (IndexedDB también en Android); Q-07 se tomó con su recomendación. Las dudas Q-01 a Q-12 que el usuario no respondió se resolvieron con su recomendación (ver `docs/PROJECT_OVERVIEW.md` §8). No se empieza una fase sin que el usuario la pida. El avance se lleva en `TASKS.md`.

## Documentos

| Documento                   | Contenido                                            | Responsable               |
| --------------------------- | ---------------------------------------------------- | ------------------------- |
| `docs/PROJECT_OVERVIEW.md`  | Alcance, decisiones, riesgos y dudas abiertas        | Orquestador               |
| `docs/ARCHITECTURE.md`      | Arquitectura, estructura de carpetas, stack          | Orquestador               |
| `docs/DATABASE.md`          | Modelos, relaciones, índices, integridad             | backend-architect         |
| `docs/API_SPECIFICATION.md` | Contratos de la API REST                             | backend-architect         |
| `docs/USER_FLOWS.md`        | Navegación y flujos por pantalla                     | Orquestador               |
| `docs/DESIGN_SYSTEM.md`     | Tokens, componentes y estados                        | ui-designer               |
| `docs/OFFLINE_STRATEGY.md`  | Almacenamiento local y sincronización                | Orquestador               |
| `docs/ANDROID_STRATEGY.md`  | Capacitor, plugins, build                            | Orquestador               |
| `docs/TESTING_STRATEGY.md`  | Niveles de prueba, comandos, definición de terminado | qa-accessibility-engineer |
| `docs/ROADMAP.md`           | Fases y criterios de salida                          | Orquestador               |
| `TASKS.md`                  | Tareas por fase y agente, errores conocidos          | Orquestador               |

## Agentes

Definidos en `.claude/agents/`. Cada uno tiene rutas propias; nadie edita fuera de las suyas.

| Agente                      | Rutas                                                                                                             |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `backend-architect`         | `apps/backend/**`, `packages/validation/**`, `packages/types/**`, `docs/DATABASE.md`, `docs/API_SPECIFICATION.md` |
| `frontend-developer`        | `apps/web/**`, `apps/mobile/**`, `packages/shared/**`                                                             |
| `ui-designer`               | `docs/DESIGN_SYSTEM.md`, `apps/web/src/styles/**`                                                                 |
| `qa-accessibility-engineer` | `tests/**`, `docs/TESTING_STRATEGY.md`, `docs/qa/**`, archivos `*.test.ts`                                        |
| Orquestador                 | Raíz del monorepo, configuración compartida, resto de `docs/`, `TASKS.md`                                         |

## Reglas del orquestador

1. Dos agentes no modifican los mismos archivos a la vez. En paralelo solo corren tareas con rutas disjuntas.
2. Orden por funcionalidad: contrato de API y esquemas (`backend-architect`) → casos de prueba (`qa`) → especificación de diseño si hay componentes nuevos (`ui-designer`) → implementación backend y frontend → verificación (`qa`).
3. El orquestador revisa el código de cada agente antes de aceptar la tarea.
4. Una tarea se marca terminada en `TASKS.md` solo cuando está probada: pruebas automatizadas en verde y verificación de QA. Una interfaz sin lógica real no cuenta.
5. Se corrigen los errores de un módulo antes de empezar el siguiente.
6. Cualquier alternativa técnica distinta a lo documentado se registra con su justificación en `docs/ARCHITECTURE.md` (sección de decisiones) antes de implementarla.
7. La documentación se actualiza en el mismo cambio que la altera.
8. No se sube ningún secreto. Cada app mantiene su `.env.example`.

## Cómo se prueba cada fase

Acordado con el usuario el 10 dic 2026 para acortar las fases:

- Los agentes de backend y de frontend escriben sus propias pruebas automatizadas (API en `tests/api`, componentes junto al código). No se usan scripts desechables de verificación ni capturas de pantalla.
- QA se limita a E2E de los flujos principales y accesibilidad de las pantallas nuevas. Sin matrices exhaustivas de casos límite.
- No se recortan las pruebas de permisos y privacidad ni las de sincronización sin conexión; el orquestador revisa las de permisos.
- Durante la fase se corren solo los archivos de prueba de esa fase. La suite E2E completa corre una vez, al cierre.
- Un archivo E2E funcional no lleva `a11y` en el nombre; uno de accesibilidad o diseño sí (así corre también en `mobile`).
- Mientras corren agentes o suites, la máquina se mantiene despierta con `caffeinate`: una suspensión corta a los agentes a media tarea.

## Convenciones

- TypeScript estricto en todo el monorepo.
- Comentarios de código en inglés; textos de interfaz en español (es-MX).
- Identificadores de código en inglés (`recipes`, `pantryPlans`); rutas visibles al usuario en español (`/recetas`, `/despensa`).

## Comandos

Requisitos: Node 22, pnpm 11 y Docker (en esta máquina, `orb start` antes de usar Docker).

| Comando | Qué hace |
|---|---|
| `pnpm install` | Instala todo el monorepo |
| `pnpm services:up` | PostgreSQL 17 (puerto 5433 del host) y Mailpit (SMTP 1025, interfaz en http://localhost:8025) |
| `pnpm build:packages` | Compila `packages/*`. Hay que repetirlo tras editar un paquete (o usar `pnpm dev:packages`) |
| `pnpm dev:backend` | Strapi en http://localhost:1337 (requiere `apps/backend/.env`, ver `.env.example`) |
| `pnpm dev:web` | Next.js en http://localhost:3000 |
| `pnpm typecheck` · `pnpm lint` · `pnpm format:check` | Tipos, ESLint y Prettier en todo el monorepo |
| `pnpm test` | Unitarias, de contrato y de componentes (Vitest) |
| `pnpm test:api` | Pruebas de API contra Strapi real: compila, recrea la base `despensa_test`, levanta el backend en 1338 y 1339 y lo apaga al terminar |
| `pnpm test:e2e` | Playwright + axe-core: compila backend y web, levanta backend en 1338 y la web exportada en 3100. Tarda unos 7 minutos. El proyecto `mobile` solo corre los archivos `*a11y*` y `navigation*`; lo funcional corre una vez, en `desktop`. Acepta rutas (`pnpm test:e2e e2e/archivo.spec.ts`) y `DESPENSA_SKIP_BUILD=1` para reutilizar los builds |

Las suites de API y E2E necesitan los servicios de Docker arriba y los puertos 1338, 1339 y 3100 libres. No usan la base de desarrollo.

## Cómo se agrega una entidad sincronizable

1. Backend: content type con los campos comunes de `docs/DATABASE.md` §3 y una definición `SyncedEntity` en `apps/backend/src/sync/entities/`, registrada en su `index.ts`. La escritura idempotente y el feed ya la cubren.
2. Contrato: esquema en `packages/validation`, tipos en `packages/types`, nombre en `SYNC_ENTITIES` y tabla en `LOCAL_TABLES` (`packages/shared`).
3. Web: un repositorio que extienda `SyncedRepository` en `apps/web/src/data/repositories/`.
4. Pruebas: casos de permisos y de feed en `tests/api`.

