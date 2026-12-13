# Estrategia Android

Estado: **propuesta, pendiente de aprobación**. Se ejecuta en la Fase 7; las decisiones que la condicionan (export estático, capa `platform/`) se aplican desde la Fase 1.

## 1. Enfoque

La app Android es la misma aplicación web exportada (`apps/web/out`) dentro de un WebView de Capacitor, con plugins nativos para lo que el navegador no ofrece. No hay un segundo código de interfaz.

```mermaid
flowchart LR
  Web["apps/web<br/>next build → out/"] -- "cap sync" --> Mobile["apps/mobile<br/>android/app/src/main/assets/public"]
  Mobile -- "Gradle" --> APK["APK de prueba / AAB de publicación"]
  APK -- "HTTPS + CORS" --> API["API Strapi"]
```

**Compatibilidad verificada con la estrategia de renderizado** (decisión D-01): Capacitor necesita archivos estáticos, y el export estático de Next.js los produce. Lo que se pierde (SSR, Server Actions, route handlers, optimizador de imágenes, segmentos dinámicos) no se usa en este proyecto. La alternativa híbrida de cargar el sitio remoto en el WebView se descarta porque no arranca sin conexión.

## 2. Prerrequisitos

| Requisito | Estado en este equipo (7 dic 2026) |
|---|---|
| Node 22 | Instalado (22.17) |
| JDK compatible con la versión de Capacitor elegida | **Falta.** Hay Java 8; Capacitor reciente exige una versión moderna (se confirma la exacta en su guía al iniciar la Fase 7) |
| Android Studio y Android SDK | **No se encontró** en `~/Library/Android/sdk` |
| Emulador o dispositivo físico | Pendiente |
| Cuenta de Google Play Console | Solo para publicar (Fase 9) |
| Proyecto de Firebase | Solo para notificaciones push (duda Q-09) |

## 3. Configuración

- `apps/mobile/capacitor.config.ts`: `webDir` apuntando a `../web/out`, `appId` (duda Q-12) y `appName: "Despensa"`.
- Variables de build: `NEXT_PUBLIC_API_URL` distinta por entorno. En el emulador la API local es `http://10.0.2.2:1337`; el tráfico sin cifrar se permite **solo** en el build de depuración.
- El backend agrega el origen del WebView (`https://localhost`) a la lista de CORS.
- La firma de publicación (keystore y contraseñas) vive fuera del repositorio.

## 4. Capa de plataforma

`apps/web/src/platform/` expone una interfaz por capacidad, con implementación web y nativa. El resto de la app no importa Capacitor directamente.

| Capacidad | Web | Android (plugin) |
|---|---|---|
| Tomar foto | `<input type="file" capture>` | `@capacitor/camera` |
| Elegir imagen | `<input type="file">` y arrastrar y soltar | `@capacitor/camera` (galería) |
| Guardar y compartir el PDF | Descarga del navegador | `@capacitor/filesystem` + `@capacitor/share` |
| Imprimir | `window.print()` | Compartir el PDF al servicio de impresión del sistema; se evalúa un plugin de impresión en Fase 7 |
| Estado de red | `navigator.onLine` y eventos | `@capacitor/network` |
| Tokens de sesión | Cookie `httpOnly` + memoria | Almacenamiento seguro con Keystore (plugin por elegir en Fase 7) |
| Notificaciones locales | Sin efecto | `@capacitor/local-notifications` |
| Notificaciones push | Sin efecto | `@capacitor/push-notifications` con FCM (preparado, inactivo) |
| Ciclo de vida y botón atrás | Eventos del navegador | `@capacitor/app` |
| Barra de estado, splash, teclado | — | `@capacitor/status-bar`, `@capacitor/splash-screen`, `@capacitor/keyboard` |
| Base local | Dexie | Dexie; SQLite si la validación lo pide (D-05) |

Cada plugin se instala cuando su funcionalidad se implementa, no antes.

## 5. Ajustes de experiencia móvil

- **Navegación:** barra inferior fija con las cinco secciones.
- **Áreas seguras:** márgenes con `env(safe-area-inset-*)` para barra de estado, recorte de pantalla y barra de gestos.
- **Teclado:** al enfocar un campo, la vista se desplaza para que no quede tapado; la barra inferior se oculta mientras el teclado está abierto.
- **Botón atrás:** retrocede en el historial; cierra primero diálogos y menús; en una sección raíz pregunta antes de salir de la app. Un formulario con cambios sin guardar pide confirmación.
- **Restablecer contraseña:** el enlace del correo abre la versión web. Abrirlo dentro de la app (App Links) queda como mejora posterior.
- **Permisos:** cámara y notificaciones se piden en el momento de usarlos, tras una explicación propia. Si se niegan, la función alternativa (elegir archivo) sigue disponible.

## 6. Almacenamiento en Android

- Fases 6 y 7 inician con IndexedDB (Dexie) dentro del WebView.
- Validación de la Fase 7: persistencia tras cerrar la app, tras reiniciar el dispositivo y tras actualizar la app; comportamiento con poco espacio; rendimiento con un volumen realista (cientos de recetas con miniaturas).
- Si alguna prueba falla, se implementa el adaptador SQLite contra el mismo contrato `LocalStore` y sus pruebas de contrato; el resto de la app no cambia.

## 7. Builds

| Artefacto | Comando previsto | Uso |
|---|---|---|
| APK de depuración | `pnpm --filter mobile android:debug` (export web → `cap sync` → `assembleDebug`) | Pruebas internas |
| AAB de publicación | `pnpm --filter mobile android:release` (firma con keystore externo) | Google Play |

Versionado: `versionName` sigue la versión del monorepo; `versionCode` se incrementa en cada build publicado.

## 8. Pruebas en Android

Detalle en [TESTING_STRATEGY.md](TESTING_STRATEGY.md). En resumen: la lógica y los flujos se prueban en web con Playwright (incluido un perfil de pantalla móvil); en Android se ejecuta una lista de verificación manual en emulador y, cuando haya, en dispositivo real, centrada en lo nativo: cámara, archivos, notificaciones, teclado, áreas seguras, botón atrás, modo avión y TalkBack.

## 9. Publicación (Fase 9)

Icono adaptable y splash, ficha de Play Store, política de privacidad (obligatoria por el uso de cámara y cuentas), formulario de seguridad de datos, y prueba cerrada antes de producción.
