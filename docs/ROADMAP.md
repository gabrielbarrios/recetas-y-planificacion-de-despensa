# Roadmap

Estado: **Fase 0 aprobada (7 dic 2026). Fase 1 en curso.** El detalle por tarea y agente está en [TASKS.md](../TASKS.md).

Cada fase termina solo cuando se cumple su criterio de salida y QA la aprueba. No se dan fechas: el tamaño relativo (S, M, L) es una estimación de esfuerzo para comparar fases entre sí.

```mermaid
flowchart LR
  F0["0 · Planeación"] --> F1["1 · Fundamentos"] --> F2["2 · Recetas"] --> F3["3 · Búsqueda y públicas"]
  F3 --> F4["4 · Planificador"] --> F5["5 · Lista de compras"] --> F6["6 · Offline y sync"]
  F6 --> F7["7 · Android"] --> F8["8 · QA y accesibilidad"] --> F9["9 · Producción"]
```

| Fase | Tamaño | Entrega | Criterio de salida |
|---|---|---|---|
| **0 · Análisis y planeación** | S | Agentes configurados, documentación de `docs/`, `TASKS.md` | El usuario aprueba la arquitectura y resuelve las dudas |
| **1 · Infraestructura y fundamentos** | L | Monorepo, Next.js exportable, Strapi con PostgreSQL, autenticación completa, navegación, sistema de diseño base, capa de datos local y repositorios, pruebas configuradas | Un usuario se registra, inicia y cierra sesión y recupera su contraseña en web; las cinco secciones navegan; las tres suites de pruebas corren en verde; los spikes de D-08 y del service worker están resueltos |
| **2 · Recetas** | L | Modelos y endpoints de recetas, catálogos, tiendas; formulario completo con fracciones, pasos e imagen | CRUD de recetas, ingredientes, unidades y tiendas probado de extremo a extremo; permisos por propietario verificados |
| **3 · Búsqueda y recetas públicas** | M | Publicar, buscador global con filtros y paginación, guardar recetas, selecciones diarias | Dos usuarios publican, buscan y guardan; ninguna receta privada es alcanzable; la selección diaria es estable |
| **4 · Planificador de despensa** | M | Configuración, generación aleatoria, reemplazo por espacio, guardado, Home y Despensa | Planes de un día, una semana y hasta 31 días se generan, modifican, guardan y consultan |
| **5 · Lista de compras** | M | Agregación, conversión, agrupación por tienda, marcado, PDF e impresión | Las sumas con fracciones y unidades son correctas en todos los casos de prueba; el PDF se descarga |
| **6 · Offline y sincronización** | L | Cola de operaciones, motor de sincronización completo, conflictos, indicador de estado, PWA | Los escenarios sin conexión, de recuperación y de dos dispositivos pasan sin pérdida ni duplicados |
| **7 · Android** | M | Proyecto Capacitor, cámara, archivos, notificaciones locales, navegación móvil, APK de prueba | La lista de verificación de Android pasa en emulador; almacenamiento validado |
| **8 · QA y accesibilidad** | M | Regresión completa, auditoría WCAG 2.2 AA, seguridad y rendimiento | Criterios de aceptación del requerimiento cumplidos; sin defectos críticos ni altos |
| **9 · Preparación para producción** | M | Instalación y despliegue documentados, configuración de producción, respaldos, migraciones, monitoreo, eliminación de cuenta (requisito de Google Play), publicación en Play | Despliegue reproducible desde la documentación; respaldo restaurado en una prueba |

## Nota sobre el orden de offline

El requerimiento coloca offline en la Fase 6, pero adaptar a local-first una app ya construida contra la red obliga a reescribir su capa de datos. Por eso la **base** se construye en la Fase 1: identificadores de cliente, versiones, repositorios sobre la base local y el patrón de escritura idempotente. Las Fases 2 a 5 ya escriben a través de esa capa. La Fase 6 agrega lo que falta: trabajo prolongado sin conexión, reintentos, resolución de conflictos, varios dispositivos y PWA.

## Hitos de revisión con el usuario

| Momento | Qué se presenta |
|---|---|
| Fin de Fase 0 | Esta documentación y las dudas abiertas |
| Mitad de Fase 1 | Sistema de diseño aplicado a login y navegación, antes de construir más pantallas |
| Fin de cada fase | Demostración de lo entregado, reporte de QA y riesgos actualizados |
| Antes de Fase 7 | Confirmación del entorno Android y de la decisión de almacenamiento |
| Antes de Fase 9 | Decisiones de hosting, dominio, correo y publicación |

## Fuera del alcance de la versión 1

Dejado preparado pero sin implementar: envío de notificaciones push, opciones de configuración de la cuenta, promoción automática de personalizados al catálogo general, ajuste de cantidades por número de personas, iOS, tema oscuro y varios idiomas.
