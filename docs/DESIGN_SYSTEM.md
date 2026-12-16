# Sistema de diseño de Despensa

Estado: **propuesta, pendiente de aprobación**. Este documento es la especificación que implementa el Frontend Developer en `apps/web/src/styles/**` y `apps/web/src/components/ui/**`. Las dudas que necesitan decisión de la dueña o dueño del producto están en la [sección 10](#10-dudas-abiertas).

Alcance técnico asumido (ver [ARCHITECTURE.md](ARCHITECTURE.md)): Tailwind CSS 4 con tokens en `@theme`, React Aria Components (RAC) como primitivas sin estilos (D-11), campos nativos para fecha y hora, export estático (fuentes autoalojadas), navegación según plataforma (D-13). Textos de interfaz en español (es-MX).

Todos los contrastes de este documento están **calculados** con la fórmula de luminancia relativa de WCAG 2.x y truncados a dos decimales (nunca redondeados hacia arriba). Mínimos: 4.5:1 para texto, 3:1 para texto grande, límites de componentes e indicadores de foco.

---

## 1. Principios y personalidad

### 1.1 Principios

| # | Principio | Qué significa al diseñar una pantalla |
|---|---|---|
| 1 | **La comida es la protagonista** | Lo más grande y colorido de cada pantalla es una receta, una fecha o una lista; nunca un control, una tabla de administración ni un panel de métricas. La interfaz usa pocos colores para que las fotos destaquen. |
| 2 | **Se usa con una mano y a medias de otra cosa** | En la cocina o en el pasillo del súper: objetivos de 44 px, acciones principales al alcance del pulgar, texto base de 16 px, nada que dependa de hover, de arrastrar o de precisión. |
| 3 | **Tranquila sin conexión** | Estar sin internet es un estado normal, no un error. Se informa con calma (icono + texto), nunca se bloquea lo que funciona en local y nunca se pierde un cambio en silencio. |
| 4 | **Un paso a la vez** | Formularios largos (receta, plan) divididos en secciones cortas con un solo objetivo; opciones avanzadas después de las esenciales; valores por omisión razonables. |
| 5 | **Cálida, no decorada** | La personalidad viene de la tipografía, el papel cálido de fondo y el lenguaje; no de ilustraciones recargadas, degradados ni sombras fuertes. Si un adorno no ayuda a leer o a decidir, se quita. |

### 1.2 Personalidad visual: «cuaderno de cocina»

Despensa se ve como el cuaderno de recetas de la casa junto a los frascos etiquetados de la alacena: fondo de papel cálido, títulos en una serif suave con carácter, verde de hoja como color de acción y un toque de barro (terracota) como acento.

| Elemento | Decisión | Por qué |
|---|---|---|
| Fondo | Crema cálido `#FBF8F3` con superficies blancas | Se aleja del gris azulado de los paneles administrativos y hace que las fotos de comida se vean apetitosas. |
| Color de acción | Verde hoja `#2F6337` | Fresco y asociado a ingredientes; no compite con las fotos (que suelen ser cálidas) ni se confunde con error o advertencia. |
| Acento | Terracota `#A8421F` / `#88341A`, uso escaso | Barro, cazuela, chile seco. Solo decorativo o de identidad (estados vacíos, tarjetas sin foto, tipo de plan). **Nunca** comunica error. |
| Títulos | Fraunces (serif suave, variable) | Da voz de recetario impreso; es lo que más distingue a la app de una plantilla genérica. |
| Texto e interfaz | Figtree (sans geométrica amable) | Muy legible a 14–16 px, cifras claras para cantidades. |
| Formas | Radios amplios (12–16 px), chips redondos, bordes finos, sombras cálidas y bajas | Objetos de cocina: tarjetas, etiquetas, frascos. |
| Neutros | Grises teñidos de café (no azulados) | Coherencia con el papel y el barro. |

Lo que **no** es Despensa: barras laterales con muchas secciones, tablas densas como vista principal, tarjetas de métricas, azul corporativo, iconos sin texto, degradados morados, emojis como iconografía.

---

## 2. Color

### 2.1 Escalas base

Los componentes usan los **tokens semánticos** de 2.2; las escalas existen para construirlos y para casos puntuales indicados en este documento.

| Paso | `neutral` | `brand` (hoja) | `accent` (barro) | `danger` | `warning` (maíz) | `info` (talavera) |
|---|---|---|---|---|---|---|
| 50 | `#FBF8F3` | `#EFF5EE` | `#FCF1EC` | `#FDECEE` | `#FDF6E0` | `#EAF0FC` |
| 100 | `#F4EFE6` | `#DCE9DA` | `#F8DED3` | `#F9D2D6` | `#FAEAB8` | `#D3DFF8` |
| 200 | `#E8E0D3` | `#B9D3B6` | `#F0BBA6` | — | — | — |
| 300 | `#D5CABA` | `#8DB78A` | `#E59474` | `#F2A0A6` | `#EFC75E` | `#9DB8F2` |
| 400 | `#A89B88` | `#5E9560` | `#D6704B` | — | — | — |
| 500 | `#857866` | `#3F7A45` | `#C2552F` | — | — | — |
| 600 | `#6B5F50` | `#2F6337` | `#A8421F` | `#B4232F` | `#A16A0B` | `#1F4FBF` |
| 700 | `#4F453A` | `#264F2D` | `#88341A` | `#931B26` | — | `#1A409B` |
| 800 | `#352E26` | `#1E3F24` | `#6B2915` | `#74151E` | `#6F4A00` | `#15347D` |
| 900 | `#221D18` | `#162E1B` | — | — | — | — |
| 950 | `#14110E` | — | — | — | — | — |

Colores de tarjeta sin imagen (ver 6.1): `card-1 #264F2D`, `card-2 #88341A`, `card-3 #5A2E4F`, `card-4 #1F5560`, `card-5 #765510`, `card-6 #352E26`.

### 2.2 Tokens semánticos (tema claro)

| Token | Valor | Uso |
|---|---|---|
| `canvas` | `#FBF8F3` (neutral-50) | Fondo de la página |
| `surface` | `#FFFFFF` | Tarjetas, campos, barras de navegación, diálogos |
| `surface-sunken` | `#F4EFE6` (neutral-100) | Zonas hundidas: pista del control segmentado, filas alternas, campos deshabilitados |
| `surface-inverse` | `#221D18` (neutral-900) | Toast, tooltip |
| `fg` | `#221D18` (neutral-900) | Texto principal |
| `fg-muted` | `#6B5F50` (neutral-600) | Texto secundario, ayudas, placeholders, metadatos |
| `fg-disabled` | `#857866` (neutral-500) | Texto de controles deshabilitados |
| `fg-inverse` | `#FFFFFF` | Texto sobre `surface-inverse`, sobre primario y sobre tarjetas de receta |
| `line` | `#E8E0D3` (neutral-200) | Divisores y bordes **decorativos** de tarjetas (no delimitan un control) |
| `control` | `#857866` (neutral-500) | Borde de campos, casillas, radios, chips sin seleccionar |
| `control-hover` | `#4F453A` (neutral-700) | Borde de control en hover |
| `primary` | `#2F6337` (brand-600) | Botón primario, casilla marcada, borde de selección, barra de progreso |
| `primary-hover` | `#264F2D` (brand-700) | Hover del primario; texto de enlaces y botones fantasma |
| `primary-active` | `#1E3F24` (brand-800) | Presionado; texto sobre `primary-soft` |
| `primary-soft` | `#EFF5EE` (brand-50) | Fondo de selección (chip, segmento), hover de fantasma |
| `primary-soft-strong` | `#DCE9DA` (brand-100) | Pastilla del destino activo en navegación, presionado de fantasma |
| `accent` | `#88341A` (accent-700) | Texto e iconos de acento |
| `accent-soft` | `#FCF1EC` (accent-50) | Fondo de iconos en estados vacíos, insignia de acento |
| `danger` | `#B4232F` | Botón destructivo, borde e icono de error |
| `danger-hover` | `#931B26` | Hover destructivo; **texto** de error |
| `danger-active` | `#74151E` | Presionado destructivo |
| `danger-soft` | `#FDECEE` | Fondo de alerta de error |
| `success` | `#2F6337` | Icono de éxito (comparte familia con la marca a propósito) |
| `success-fg` | `#264F2D` | Texto de éxito |
| `success-soft` | `#EFF5EE` | Fondo de alerta de éxito |
| `warning` | `#A16A0B` | Icono y borde de advertencia |
| `warning-fg` | `#6F4A00` | Texto de advertencia |
| `warning-soft` | `#FDF6E0` | Fondo de alerta de advertencia |
| `info` | `#1F4FBF` | Icono y borde informativo |
| `info-fg` | `#1A409B` | Texto informativo |
| `info-soft` | `#EAF0FC` | Fondo de alerta informativa |
| `focus` | `#1F4FBF` | Anillo de foco sobre fondos claros |
| `focus-inverse` | `#FFFFFF` | Anillo de foco sobre fondos oscuros (toast, overlay de tarjeta, botones sólidos dentro de fondos oscuros) |
| `overlay-card` | `rgb(20 17 14 / 0.64)` (neutral-950 al 64 %) | Capa oscura sobre la foto de la tarjeta de receta (ver 6.1) |
| `scrim` | `rgb(34 29 24 / 0.50)` | Fondo detrás de diálogos |
| `skeleton` / `skeleton-shine` | `#E8E0D3` / `#F4EFE6` | Esqueletos de carga (decorativo) |

El azul de foco es deliberadamente ajeno a la paleta de marca: el foco nunca se confunde con «seleccionado» (verde) ni con «error» (rojo).

### 2.3 Contrastes calculados

Script usado: fórmula WCAG (`L = 0.2126 R + 0.7152 G + 0.0722 B` con canales linealizados, razón `(L1 + 0.05) / (L2 + 0.05)`), ejecutado sobre cada par. «Req.» es el mínimo exigido para ese uso.

**Texto**

| Primer plano | Fondo | Razón | Req. | Uso |
|---|---|---|---|---|
| `fg` `#221D18` | `canvas` `#FBF8F3` | 15.77 | 4.5 | Texto sobre la página |
| `fg` `#221D18` | `surface` `#FFFFFF` | 16.70 | 4.5 | Texto en tarjetas y campos |
| `fg` `#221D18` | `surface-sunken` `#F4EFE6` | 14.58 | 4.5 | Texto en zonas hundidas |
| `fg` `#221D18` | neutral-200 `#E8E0D3` | 12.75 | 4.5 | Texto sobre esqueleto o divisor ancho |
| `fg-muted` `#6B5F50` | `canvas` | 5.86 | 4.5 | Secundario sobre la página |
| `fg-muted` `#6B5F50` | `surface` | 6.21 | 4.5 | Secundario, placeholder, navegación inactiva |
| `fg-muted` `#6B5F50` | `surface-sunken` | 5.42 | 4.5 | Secundario en zonas hundidas |
| `fg-muted` `#6B5F50` | neutral-200 | 4.74 | 4.5 | Límite: no usar `fg-muted` sobre fondos más oscuros que neutral-200 |
| neutral-700 `#4F453A` | `canvas` / `surface` / `surface-sunken` | 8.83 / 9.35 / 8.16 | 4.5 | Insignia neutra, texto de segmento sin seleccionar |
| `primary-hover` `#264F2D` | `canvas` / `surface` / `surface-sunken` | 8.85 / 9.38 / 8.19 | 4.5 | Enlaces y botón fantasma |
| `primary` `#2F6337` | `canvas` / `surface` / `surface-sunken` | 6.69 / 7.09 / 6.19 | 4.5 | Texto verde alterno |
| `primary-hover` `#264F2D` | `primary-soft` `#EFF5EE` | 8.47 | 4.5 | Fantasma en hover, texto de éxito |
| `primary-active` `#1E3F24` | `primary-soft` `#EFF5EE` | 10.58 | 4.5 | Chip y segmento seleccionados, insignia «Pública» |
| `primary-active` `#1E3F24` | `primary-soft-strong` `#DCE9DA` | 9.32 | 4.5 | Destino activo de navegación, fantasma presionado |
| `fg-inverse` `#FFFFFF` | `primary` `#2F6337` | 7.09 | 4.5 | Botón primario |
| `fg-inverse` `#FFFFFF` | `primary-hover` `#264F2D` | 9.38 | 4.5 | Primario en hover |
| `fg-inverse` `#FFFFFF` | `primary-active` `#1E3F24` | 11.72 | 4.5 | Primario presionado |
| `fg-inverse` `#FFFFFF` | `danger` `#B4232F` | 6.51 | 4.5 | Botón destructivo |
| `fg-inverse` `#FFFFFF` | `danger-hover` `#931B26` | 8.65 | 4.5 | Destructivo en hover |
| `fg-inverse` `#FFFFFF` | `danger-active` `#74151E` | 11.23 | 4.5 | Destructivo presionado |
| `danger-hover` `#931B26` | `surface` / `canvas` | 8.65 / 8.17 | 4.5 | Mensaje de error de campo |
| `danger-hover` `#931B26` | `danger-soft` `#FDECEE` | 7.59 | 4.5 | Título de alerta de error |
| `danger` `#B4232F` | `surface` / `canvas` | 6.51 / 6.15 | 4.5 | Texto de botón destructivo de contorno |
| `warning-fg` `#6F4A00` | `warning-soft` `#FDF6E0` | 7.31 | 4.5 | Alerta e insignia de advertencia |
| `warning-fg` `#6F4A00` | `surface` / `canvas` | 7.90 / 7.46 | 4.5 | Texto de advertencia suelto |
| `info-fg` `#1A409B` | `info-soft` `#EAF0FC` | 8.16 | 4.5 | Alerta informativa |
| `info-fg` `#1A409B` | `surface` / `canvas` | 9.33 / 8.80 | 4.5 | Texto informativo suelto |
| info-800 `#15347D` | `info-soft` `#EAF0FC` | 10.09 | 4.5 | Insignia azul (tipo de plan) |
| `accent` `#88341A` | `surface` / `canvas` | 8.22 / 7.76 | 4.5 | Texto de acento |
| `accent` `#88341A` | `accent-soft` `#FCF1EC` | 7.41 | 4.5 | Icono de estado vacío, insignia de acento |
| accent-800 `#6B2915` | `accent-soft` `#FCF1EC` | 9.69 | 4.5 | Insignia de acento (texto) |
| card-3 `#5A2E4F` | `#F6ECF3` | 9.39 | 4.5 | Insignia ciruela (tipo de plan) |
| neutral-800 `#352E26` | `surface-sunken` `#F4EFE6` | 11.67 | 4.5 | Insignias neutras (dificultad, costo) |
| `fg` `#221D18` | `primary-soft` / `warning-soft` / `danger-soft` / `info-soft` / `accent-soft` | 15.08 / 15.46 / 14.64 / 14.61 / 15.06 | 4.5 | Cuerpo de texto dentro de alertas |
| `fg-muted` `#6B5F50` | `primary-soft` / `accent-soft` / `warning-soft` / `danger-soft` / `info-soft` | 5.61 / 5.60 / 5.75 / 5.44 / 5.43 | 4.5 | Texto secundario dentro de alertas |
| `fg-inverse` `#FFFFFF` | `surface-inverse` `#221D18` | 16.70 | 4.5 | Texto del toast |
| warning-300 `#EFC75E` | `surface-inverse` `#221D18` | 10.34 | 4.5 | Acción del toast («Deshacer») |
| danger-800 `#74151E` | danger-100 `#F9D2D6` | 8.14 | 4.5 | Destructivo de contorno presionado |
| `danger-fg` `#931B26` / `warning-fg` `#6F4A00` / `info-fg` `#1A409B` | paso 100 de su escala (`#F9D2D6` / `#FAEAB8` / `#D3DFF8`) | 6.27 / 6.60 / 6.96 | 4.5 | Hover de la píldora de sincronización |
| neutral-700 `#4F453A` | neutral-200 `#E8E0D3` | 7.14 | 4.5 | Segmento sin seleccionar en hover |
| `fg-disabled` `#857866` | `surface-sunken` `#F4EFE6` | 3.76 | exento | Texto deshabilitado (WCAG lo exime; aun así supera 3:1) |

**Componentes, iconos e indicadores (3:1)**

| Elemento | Contra | Razón | Req. | Uso |
|---|---|---|---|---|
| `control` `#857866` | `surface` / `canvas` / `surface-sunken` | 4.30 / 4.06 / 3.76 | 3 | Borde de campo, casilla, radio, chip |
| `control` `#857866` | `primary-soft` `#EFF5EE` | 3.88 | 3 | Borde de control junto a una selección |
| `control-hover` `#4F453A` | `surface` / `canvas` / `surface-sunken` | 9.35 / 8.83 / 8.16 | 3 | Borde en hover |
| `primary` `#2F6337` | `surface` / `canvas` / `surface-sunken` | 7.09 / 6.69 / 6.19 | 3 | Relleno de casilla marcada, botón primario contra la página |
| `primary` `#2F6337` | `primary-soft` `#EFF5EE` | 6.40 | 3 | Borde de selección contra su propio relleno, icono de éxito |
| `primary` `#2F6337` | neutral-200 `#E8E0D3` | 5.41 | 3 | Relleno de barra de progreso contra su pista |
| `danger` `#B4232F` | `surface` / `canvas` / `surface-sunken` | 6.51 / 6.15 / 5.69 | 3 | Borde de campo con error |
| `danger` `#B4232F` | `danger-soft` `#FDECEE` | 5.71 | 3 | Icono y borde de alerta de error |
| `warning` `#A16A0B` | `surface` / `canvas` / `warning-soft` | 4.58 / 4.32 / 4.24 | 3 | Icono y borde de advertencia |
| `info` `#1F4FBF` | `info-soft` `#EAF0FC` | 6.27 | 3 | Icono y borde informativo |
| `focus` `#1F4FBF` | `surface` / `canvas` / `surface-sunken` / neutral-200 | 7.16 / 6.76 / 6.26 / 5.47 | 3 | Anillo de foco |
| `focus` `#1F4FBF` | `primary-soft` / `danger-soft` / `warning-soft` / `info-soft` / `accent-soft` | 6.47 / 6.28 / 6.63 / 6.27 / 6.46 | 3 | Anillo de foco dentro de alertas y selecciones |
| `focus-inverse` `#FFFFFF` | `surface-inverse` `#221D18` | 16.70 | 3 | Foco dentro del toast |
| `focus-inverse` `#FFFFFF` | `primary` / `danger` | 7.09 / 6.51 | 3 | Foco dibujado sobre un sólido |
| `focus-inverse` `#FFFFFF` | overlay sobre foto blanca `#696765` | 5.63 | 3 | Foco de controles encima de la tarjeta de receta |
| brand-300 `#8DB78A` | `surface-inverse` | 7.37 | 3 | Icono de éxito en toast |
| warning-300 `#EFC75E` | `surface-inverse` | 10.34 | 3 | Icono de advertencia en toast |
| danger-300 `#F2A0A6` | `surface-inverse` | 8.23 | 3 | Icono de error en toast |
| info-300 `#9DB8F2` | `surface-inverse` | 8.41 | 3 | Icono informativo en toast |

**Pares que no cumplen y por eso tienen uso restringido**

| Par | Razón | Regla |
|---|---|---|
| `line` `#E8E0D3` sobre `surface` | 1.30 | Solo decorativo. Nunca es el único límite de un control interactivo. |
| neutral-300 `#D5CABA` sobre `surface` | 1.61 | Solo decorativo. |
| neutral-400 `#A89B88` sobre `surface` / `canvas` | 2.72 / 2.57 | No sirve como borde de control ni como texto. Solo borde de controles deshabilitados. |
| accent-500 `#C2552F` sobre `canvas` | 4.27 | No se usa para texto. Para texto de acento se usa `accent` (`#88341A`). |
| `focus` `#1F4FBF` contra `primary` `#2F6337` | 1.01 | El anillo nunca toca el botón: siempre lleva separación de 2 px (ver 5.1). |

### 2.4 Tema oscuro (tokens preparados, no se activa en la primera versión)

Como todos los componentes consumen tokens semánticos, el tema oscuro solo redefine variables bajo `[data-theme="dark"]`. Se entrega calculado para no rehacer el trabajo, pero **no** se expone un selector de tema hasta que se validen las pantallas una por una (ver duda Q-D5).

| Token | Valor oscuro | Par verificado | Razón |
|---|---|---|---|
| `canvas` | `#171310` | `fg` `#F4EFE6` | 16.12 |
| `surface` | `#211C17` | `fg` `#F4EFE6` | 14.74 |
| `surface-raised` (diálogos, popovers) | `#2B251F` | `fg` `#F4EFE6` | 13.21 |
| `surface-sunken` | `#120F0C` | `fg` `#F4EFE6` | 16.67 |
| `fg-muted` | `#B8AD9C` | sobre `canvas` / `surface` / `surface-raised` / `surface-sunken` | 8.35 / 7.63 / 6.84 / 8.63 |
| `line` | `#3A322A` | decorativo | — |
| `control` | `#8A7D6B` | sobre `canvas` / `surface` / `surface-raised` / `surface-sunken` | 4.59 / 4.20 / 3.76 / 4.75 |
| `primary` (relleno de botón) | `#8DB78A` | texto `#162E1B` encima | 6.43 |
| `primary-hover` | `#B9D3B6` | texto `#162E1B` encima | 9.06 |
| Enlaces y texto verde | `#8DB78A` | sobre `canvas` / `surface` / `surface-raised` | 8.15 / 7.45 / 6.68 |
| `danger` (texto y relleno) | `#F2A0A6` | sobre `canvas` / `surface` / `surface-raised`; texto `#14110E` encima | 9.10 / 8.32 / 7.46; 9.27 |
| `warning` | `#EFC75E` | sobre `canvas` / `surface` / `surface-raised` | 11.43 / 10.45 / 9.37 |
| `info` y `focus` | `#9DB8F2` | sobre `canvas` / `surface` / `surface-raised` | 9.29 / 8.50 / 7.62 |
| `danger-soft` | `#3A1A1D` | `#F2A0A6` encima; `fg` encima | 7.69; 13.62 |
| `success-soft` | `#1B2E1D` | `#8DB78A` encima | 6.37 |
| `warning-soft` | `#3A2C0C` | `#EFC75E` encima | 8.41 |
| `info-soft` | `#18264A` | `#9DB8F2` encima | 7.47 |
| `surface-inverse` | `#F4EFE6` | texto `#221D18` encima | 14.58 |

La capa `overlay-card` y los colores `card-1…6` no cambian en tema oscuro.

---

## 3. Fundamentos

### 3.1 Tipografía

| Familia | Uso | Licencia | Archivo |
|---|---|---|---|
| **Fraunces** (variable, ejes `wght` y `opsz`; `SOFT` y `WONK` opcionales) | Títulos, nombre de receta, fechas destacadas, marca | SIL Open Font License 1.1 | WOFF2 variable, subconjunto `latin` + `latin-ext` |
| **Figtree** (variable, eje `wght` 300–900) | Texto, formularios, navegación, botones | SIL Open Font License 1.1 | WOFF2 variable, subconjunto `latin` + `latin-ext` |

- **Autoalojadas**: los WOFF2 se guardan en el repositorio y se cargan con `next/font/local` (`display: 'swap'`), que expone las variables CSS `--font-fraunces` y `--font-figtree`. No se hace ninguna petición a servidores de fuentes en tiempo de ejecución (requisito del export estático y del modo sin conexión). El archivo `OFL.txt` de cada familia se incluye junto a las fuentes.
- Fraunces: `font-variation-settings: "SOFT" 50, "WONK" 0` si el archivo incluye esos ejes; `font-optical-sizing: auto`. Solo peso 600 (títulos) y 500 (fecha grande).
- Figtree: pesos 400 (texto), 500 (etiquetas), 600 (botones, énfasis), 700 (destino activo en navegación).
- Cifras: `font-variant-numeric: tabular-nums` en cantidades de la lista de compras, tabla del plan y contadores.
- Las fracciones se muestran como texto plano (`1/2`, `1 1/2`); no se depende de la característica OpenType `frac`.
- Respaldo: `Georgia, "Times New Roman", serif` para Fraunces; `system-ui, -apple-system, "Segoe UI", Roboto, sans-serif` para Figtree.

**Escala** (en `rem`; 1 rem = 16 px). Nunca se usa texto menor a 12 px, y 12 px solo en insignias y etiquetas de la barra inferior.

| Token | Tamaño | Interlineado | Uso |
|---|---|---|---|
| `text-xs` | 0.75 rem (12 px) | 1 rem (16 px) | Insignias, etiqueta de barra inferior |
| `text-sm` | 0.875 rem (14 px) | 1.25 rem (20 px) | Etiquetas de campo, ayudas, errores, metadatos |
| `text-base` | 1 rem (16 px) | 1.5 rem (24 px) | Texto general y **todos los campos de formulario** |
| `text-lg` | 1.125 rem (18 px) | 1.75 rem (28 px) | Texto destacado, nombre en tarjeta de receta (móvil) |
| `text-xl` | 1.25 rem (20 px) | 1.75 rem (28 px) | Título de sección (h2), nombre en tarjeta ≥ 200 px |
| `text-2xl` | 1.5 rem (24 px) | 2 rem (32 px) | Título de pantalla (h1) en móvil, fecha del plan |
| `text-3xl` | 1.875 rem (30 px) | 2.25 rem (36 px) | Título de pantalla (h1) ≥ 768 px |
| `text-4xl` | 2.25 rem (36 px) | 2.5 rem (40 px) | Nombre de receta en su detalle ≥ 1024 px |

**Roles**

| Rol | Familia / peso | Tamaño móvil → ≥ 768 px | Color |
|---|---|---|---|
| Título de pantalla (h1) | Fraunces 600 | `text-2xl` → `text-3xl` | `fg` |
| Título de sección (h2) | Fraunces 600 | `text-xl` | `fg` |
| Subtítulo (h3: tienda, día del plan) | Fraunces 600 | `text-lg` | `fg` |
| Texto | Figtree 400 | `text-base` | `fg` |
| Texto secundario | Figtree 400 | `text-sm` | `fg-muted` |
| Etiqueta de campo | Figtree 500 | `text-sm` | `fg` |
| Botón | Figtree 600 | `text-base` (`text-sm` en tamaño `sm`) | según variante |
| Insignia | Figtree 600 | `text-xs` | según variante |
| Sobretítulo (p. ej. «TU PLAN») | Figtree 600, mayúsculas, `letter-spacing: 0.06em` | `text-xs` | `fg-muted` |

Longitud de línea en texto corrido (preparación, descripciones): máximo `65ch`. Títulos con `text-wrap: balance`.

### 3.2 Espaciado

Base de 4 px (`--spacing: 0.25rem`, la escala numérica estándar de Tailwind 4: `p-4` = 16 px).

| Uso | Valor |
|---|---|
| Separación icono–texto dentro de un control | 8 px |
| Relleno horizontal de campos y botones | 16 px |
| Entre etiqueta y campo / campo y ayuda | 6 px / 6 px |
| Entre campos de un formulario | 20 px |
| Entre secciones de un formulario o pantalla | 32 px (móvil) / 40 px (≥ 768 px) |
| Relleno interno de tarjeta | 16 px (móvil) / 20 px (≥ 768 px) |
| Separación de la rejilla de tarjetas | 12 px (móvil) / 16 px (≥ 640 px) / 20 px (≥ 1024 px) |
| Separación mínima entre objetivos táctiles contiguos | 8 px |

### 3.3 Radios

| Token | Valor | Uso |
|---|---|---|
| `radius-sm` | 6 px | Casilla, insignia rectangular, miniaturas pequeñas |
| `radius-md` | 12 px | Campos, botones, alertas, toast |
| `radius-lg` | 16 px | Tarjetas (receta, plan), zona de carga de imagen, popovers |
| `radius-xl` | 24 px | Diálogo centrado; esquinas superiores de la hoja inferior |
| `radius-full` | 9999 px | Chips, insignias, pastilla de navegación, indicador de sincronización |

### 3.4 Elevación

Sombras bajas y cálidas (tinte neutral-900), nunca negras puras. En tema claro, toda superficie elevada lleva además borde `line` de 1 px para no depender solo de la sombra.

| Token | Valor | Uso |
|---|---|---|
| `shadow-xs` | `0 1px 2px rgb(34 29 24 / 0.06)` | Tarjetas en reposo, opción activa del control segmentado |
| `shadow-sm` | `0 2px 6px rgb(34 29 24 / 0.08)` | Tarjeta en hover, barras de navegación |
| `shadow-md` | `0 8px 20px rgb(34 29 24 / 0.12)` | Popovers, listas de combobox, toast |
| `shadow-lg` | `0 16px 40px rgb(34 29 24 / 0.18)` | Diálogos |

Capas (`z-index`): contenido 0 · elementos pegajosos 20 · barras de navegación 30 · popovers y listas 40 · fondo de diálogo 50 · diálogo 60 · toast 70.

### 3.5 Movimiento

| Token | Valor | Uso |
|---|---|---|
| `duration-fast` | 120 ms | Hover, presionado, casillas, cambio de color |
| `duration-base` | 200 ms | Popovers, toast, aparición de imagen, chips |
| `duration-slow` | 320 ms | Diálogo, hoja inferior, zoom de foto en tarjeta, reordenar pasos |
| `ease-out` | `cubic-bezier(0.2, 0.8, 0.2, 1)` | Entradas |
| `ease-in` | `cubic-bezier(0.4, 0, 1, 1)` | Salidas |
| `ease-in-out` | `cubic-bezier(0.4, 0, 0.2, 1)` | Movimiento dentro de la pantalla (reordenar) |

Reglas:
- Solo se animan `opacity`, `transform` y colores. Nunca dimensiones que provoquen reflujo.
- Desplazamientos de entrada máximos: 8 px (popover, toast), 100 % de la altura propia (hoja inferior).
- Nada parpadea ni se mueve en bucle salvo el indicador de carga y el brillo de los esqueletos.
- **`prefers-reduced-motion: reduce`**: se eliminan traslados, escalados y el brillo de los esqueletos; las transiciones de opacidad y color se conservan con 120 ms como máximo; el indicador giratorio se sustituye por tres puntos con opacidad pulsante lenta (1.2 s) o, si es más simple, queda estático junto al texto «Cargando…»; el desplazamiento programático usa `scroll-behavior: auto`. Ninguna información depende de una animación.

### 3.6 Puntos de quiebre y rejilla

| Nombre | Ancho mínimo | Dispositivo | Navegación |
|---|---|---|---|
| (base) | 0 – 639 px, diseñado a 360 px, reflujo garantizado a 320 px | Teléfono | Barra inferior |
| `sm` | 640 px | Teléfono grande / horizontal | Barra inferior |
| `md` | 768 px | Tableta | Navbar superior (web); barra inferior en Android |
| `lg` | 1024 px | Escritorio | Navbar superior |
| `xl` | 1280 px | Escritorio amplio | Navbar superior |

| Propiedad | base | `sm` | `md` | `lg` | `xl` |
|---|---|---|---|---|---|
| Margen lateral de página | 16 px | 16 px | 24 px | 32 px | 32 px |
| Ancho máximo del contenido | 100 % | 100 % | 100 % | 100 % | 1120 px centrado |
| Ancho máximo de formularios y detalle de receta | 100 % | 560 px | 640 px | 720 px | 720 px |
| Rejilla de recetas, variante **destacada** (las seis del día) | 2 col. | 3 col. | 3 col. | 3 col. | 3 col. |
| Rejilla de recetas, variante **densa** (Buscar, resultados filtrados) | 2 col. | 3 col. | 3 col. | 3 col. | 6 col. |
| Rejilla de planes (Home, Despensa) | 1 col. | 2 col. | 2 col. | 3 col. | 3 col. |
| Separación de rejilla | 12 px | 16 px | 16 px | 20 px | 20 px |

Con 2, 3 y 6 columnas, las 6 recetas del día y las 18 de cada página de Buscar siempre llenan filas completas. A 360 px cada tarjeta mide 158 px de lado; a 320 px, 138 px.

### 3.7 Áreas seguras (Android) y barras fijas

- `<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">`. **No** se usa `user-scalable=no` ni `maximum-scale` (rompería el zoom, 1.4.4).
- Variables: `--safe-top: env(safe-area-inset-top, 0px)`, `--safe-bottom: env(safe-area-inset-bottom, 0px)`, `--safe-left`, `--safe-right`. Si el WebView de Android no informa los márgenes con `env()` en modo borde a borde, `platform/` debe escribir esas mismas variables en `:root`; los estilos solo leen las variables.
- Barra inferior: alto `64px + var(--safe-bottom)`, con el relleno inferior igual a `--safe-bottom` (la barra de gestos queda sobre el fondo de la barra, no sobre los botones).
- Encabezado de pantalla en móvil: relleno superior `var(--safe-top)`.
- El contenido principal reserva `padding-bottom: calc(64px + var(--safe-bottom) + 24px)` cuando hay barra inferior, y `padding-top: 64px` cuando hay navbar superior fijo.
- `html { scroll-padding-top: 80px; scroll-padding-bottom: calc(64px + var(--safe-bottom) + 16px); }` (cada valor solo cuando existe la barra correspondiente) para que un elemento enfocado nunca quede tapado (2.4.11).
- Con el teclado virtual abierto, la barra inferior se oculta (`platform/` informa la visibilidad del teclado) para no robar espacio ni tapar el campo enfocado.
- Alturas a pantalla completa con `100dvh`, nunca `100vh`.

### 3.8 Iconografía

- Conjunto único: **Lucide** (licencia ISC), paquete `lucide-react`, importando icono por icono.
- Tamaños: 16 px (dentro de insignias), 20 px (dentro de botones y campos), 24 px (navegación, botones de solo icono). Grosor de trazo 2 (1.75 a 24 px).
- Color: `currentColor`. Los iconos decorativos llevan `aria-hidden="true"`; un botón de solo icono lleva siempre `aria-label` y, en escritorio, tooltip con el mismo texto.
- En navegación, **siempre** icono + texto visible.

| Concepto | Icono Lucide | Concepto | Icono Lucide |
|---|---|---|---|
| Home | `house` | Eliminar | `trash-2` |
| Recetas | `cooking-pot` | Editar | `pencil` |
| Despensa | `shopping-basket` | Agregar | `plus` |
| Buscar | `search` | Cerrar / quitar | `x` |
| Cuenta | `circle-user-round` | Subir / bajar paso | `arrow-up` / `arrow-down` |
| Generar otra receta | `shuffle` | Asa de arrastre | `grip-vertical` |
| Buscar receta para un espacio | `search` | Cámara / archivo | `camera` / `image-up` |
| Pública / privada | `globe` / `lock` | Guardar receta / guardada | `bookmark` / `bookmark-check` |
| Sincronizado | `cloud-check` | Sincronizando | `refresh-cw` |
| Pendientes | `cloud-upload` | Sin conexión | `cloud-off` |
| Error | `triangle-alert` | Conflictos | `git-compare-arrows` |
| Éxito / información | `circle-check` / `info` | Imprimir / PDF | `printer` / `file-down` |
| Duración / raciones | `clock` / `users-round` | Tienda | `store` |

Los nombres deben confirmarse contra la versión de `lucide-react` que se instale; si alguno no existe, se elige el equivalente más cercano del mismo conjunto, nunca de otro.

---

## 4. Bloque `@theme` para Tailwind 4

Listo para pegar en `apps/web/src/styles/theme.css`. `--color-*: initial` elimina la paleta por omisión de Tailwind para que nadie use colores fuera del sistema.

```css
@import "tailwindcss";

@theme {
  /* ---------- Reset default palette: only system colors are available ---------- */
  --color-*: initial;
  --color-white: #ffffff;
  --color-black: #000000;

  /* ---------- Base scales ---------- */
  --color-neutral-50: #fbf8f3;
  --color-neutral-100: #f4efe6;
  --color-neutral-200: #e8e0d3;
  --color-neutral-300: #d5caba;
  --color-neutral-400: #a89b88;
  --color-neutral-500: #857866;
  --color-neutral-600: #6b5f50;
  --color-neutral-700: #4f453a;
  --color-neutral-800: #352e26;
  --color-neutral-900: #221d18;
  --color-neutral-950: #14110e;

  --color-brand-50: #eff5ee;
  --color-brand-100: #dce9da;
  --color-brand-200: #b9d3b6;
  --color-brand-300: #8db78a;
  --color-brand-400: #5e9560;
  --color-brand-500: #3f7a45;
  --color-brand-600: #2f6337;
  --color-brand-700: #264f2d;
  --color-brand-800: #1e3f24;
  --color-brand-900: #162e1b;

  --color-accent-50: #fcf1ec;
  --color-accent-100: #f8ded3;
  --color-accent-200: #f0bba6;
  --color-accent-300: #e59474;
  --color-accent-400: #d6704b;
  --color-accent-500: #c2552f;
  --color-accent-600: #a8421f;
  --color-accent-700: #88341a;
  --color-accent-800: #6b2915;

  --color-danger-50: #fdecee;
  --color-danger-100: #f9d2d6;
  --color-danger-300: #f2a0a6;
  --color-danger-600: #b4232f;
  --color-danger-700: #931b26;
  --color-danger-800: #74151e;

  --color-warning-50: #fdf6e0;
  --color-warning-100: #faeab8;
  --color-warning-300: #efc75e;
  --color-warning-600: #a16a0b;
  --color-warning-800: #6f4a00;

  --color-info-50: #eaf0fc;
  --color-info-100: #d3dff8;
  --color-info-300: #9db8f2;
  --color-info-600: #1f4fbf;
  --color-info-700: #1a409b;
  --color-info-800: #15347d;

  /* Recipe card fallbacks (no image). White text passes 4.5:1 on all of them. */
  --color-card-1: #264f2d;
  --color-card-2: #88341a;
  --color-card-3: #5a2e4f;
  --color-card-4: #1f5560;
  --color-card-5: #765510;
  --color-card-6: #352e26;
  --color-plum-soft: #f6ecf3;

  /* ---------- Semantic tokens (light theme). Components use ONLY these. ---------- */
  --color-canvas: #fbf8f3;
  --color-surface: #ffffff;
  --color-surface-raised: #ffffff;
  --color-surface-sunken: #f4efe6;
  --color-surface-inverse: #221d18;

  --color-fg: #221d18;
  --color-fg-muted: #6b5f50;
  --color-fg-disabled: #857866;
  --color-fg-inverse: #ffffff;
  --color-fg-on-primary: #ffffff;
  --color-fg-on-danger: #ffffff;

  --color-line: #e8e0d3;
  --color-control: #857866;
  --color-control-hover: #4f453a;
  --color-control-disabled: #a89b88;

  --color-primary: #2f6337;
  --color-primary-hover: #264f2d;
  --color-primary-active: #1e3f24;
  --color-primary-soft: #eff5ee;
  --color-primary-soft-strong: #dce9da;
  --color-link: #264f2d;

  --color-accent: #88341a;
  --color-accent-soft: #fcf1ec;

  --color-danger: #b4232f;
  --color-danger-hover: #931b26;
  --color-danger-active: #74151e;
  --color-danger-fg: #931b26;
  --color-danger-soft: #fdecee;

  --color-success: #2f6337;
  --color-success-fg: #264f2d;
  --color-success-soft: #eff5ee;

  --color-warning: #a16a0b;
  --color-warning-fg: #6f4a00;
  --color-warning-soft: #fdf6e0;

  --color-info: #1f4fbf;
  --color-info-fg: #1a409b;
  --color-info-soft: #eaf0fc;

  --color-focus: #1f4fbf;
  --color-focus-inverse: #ffffff;

  /* 0.64 guarantees 5.63:1 for white text over a pure white photo. Never go below 0.58. */
  --color-overlay-card: rgb(20 17 14 / 0.64);
  --color-scrim: rgb(34 29 24 / 0.5);
  --color-skeleton: #e8e0d3;
  --color-skeleton-shine: #f4efe6;

  /* ---------- Typography ---------- */
  /* --font-fraunces / --font-figtree are injected by next/font/local */
  --font-display: var(--font-fraunces), Georgia, "Times New Roman", serif;
  --font-sans: var(--font-figtree), system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;

  --text-xs: 0.75rem;
  --text-xs--line-height: 1rem;
  --text-sm: 0.875rem;
  --text-sm--line-height: 1.25rem;
  --text-base: 1rem;
  --text-base--line-height: 1.5rem;
  --text-lg: 1.125rem;
  --text-lg--line-height: 1.75rem;
  --text-xl: 1.25rem;
  --text-xl--line-height: 1.75rem;
  --text-2xl: 1.5rem;
  --text-2xl--line-height: 2rem;
  --text-3xl: 1.875rem;
  --text-3xl--line-height: 2.25rem;
  --text-4xl: 2.25rem;
  --text-4xl--line-height: 2.5rem;

  /* ---------- Spacing, radii, shadows ---------- */
  --spacing: 0.25rem;

  --radius-*: initial;
  --radius-sm: 0.375rem;
  --radius-md: 0.75rem;
  --radius-lg: 1rem;
  --radius-xl: 1.5rem;
  --radius-full: 9999px;

  --shadow-*: initial;
  --shadow-xs: 0 1px 2px rgb(34 29 24 / 0.06);
  --shadow-sm: 0 2px 6px rgb(34 29 24 / 0.08);
  --shadow-md: 0 8px 20px rgb(34 29 24 / 0.12);
  --shadow-lg: 0 16px 40px rgb(34 29 24 / 0.18);

  /* ---------- Breakpoints ---------- */
  --breakpoint-*: initial;
  --breakpoint-sm: 40rem; /* 640px */
  --breakpoint-md: 48rem; /* 768px */
  --breakpoint-lg: 64rem; /* 1024px */
  --breakpoint-xl: 80rem; /* 1280px */

  /* ---------- Motion ---------- */
  --ease-out: cubic-bezier(0.2, 0.8, 0.2, 1);
  --ease-in: cubic-bezier(0.4, 0, 1, 1);
  --ease-in-out: cubic-bezier(0.4, 0, 0.2, 1);

  --animate-spin: spin 0.8s linear infinite;
  --animate-shimmer: shimmer 1.4s linear infinite;

  @keyframes shimmer {
    from { background-position: 200% 0; }
    to { background-position: -200% 0; }
  }
}

:root {
  /* Durations (used as duration-(--duration-fast), etc.) */
  --duration-fast: 120ms;
  --duration-base: 200ms;
  --duration-slow: 320ms;

  /* Layout constants */
  --nav-top-height: 64px;
  --nav-bottom-height: 64px;
  --content-max: 70rem; /* 1120px */

  /* Safe areas. platform/ may overwrite these on Android if env() reports 0. */
  --safe-top: env(safe-area-inset-top, 0px);
  --safe-right: env(safe-area-inset-right, 0px);
  --safe-bottom: env(safe-area-inset-bottom, 0px);
  --safe-left: env(safe-area-inset-left, 0px);

  /* Layers */
  --z-sticky: 20;
  --z-nav: 30;
  --z-popover: 40;
  --z-scrim: 50;
  --z-dialog: 60;
  --z-toast: 70;
}

/* Dark theme: prepared, not exposed in v1. Only semantic tokens change. */
[data-theme="dark"] {
  --color-canvas: #171310;
  --color-surface: #211c17;
  --color-surface-raised: #2b251f;
  --color-surface-sunken: #120f0c;
  --color-surface-inverse: #f4efe6;

  --color-fg: #f4efe6;
  --color-fg-muted: #b8ad9c;
  --color-fg-disabled: #8a7d6b;
  --color-fg-inverse: #221d18;
  --color-fg-on-primary: #162e1b;
  --color-fg-on-danger: #14110e;

  --color-line: #3a322a;
  --color-control: #8a7d6b;
  --color-control-hover: #b8ad9c;
  --color-control-disabled: #3a322a;

  --color-primary: #8db78a;
  --color-primary-hover: #b9d3b6;
  --color-primary-active: #dce9da;
  --color-primary-soft: #1b2e1d;
  --color-primary-soft-strong: #1e3f24;
  --color-link: #8db78a;

  --color-accent: #e59474;
  --color-accent-soft: #2b251f;

  --color-danger: #f2a0a6;
  --color-danger-hover: #f9d2d6;
  --color-danger-active: #fdecee;
  --color-danger-fg: #f2a0a6;
  --color-danger-soft: #3a1a1d;

  --color-success: #8db78a;
  --color-success-fg: #8db78a;
  --color-success-soft: #1b2e1d;

  --color-warning: #efc75e;
  --color-warning-fg: #efc75e;
  --color-warning-soft: #3a2c0c;

  --color-info: #9db8f2;
  --color-info-fg: #9db8f2;
  --color-info-soft: #18264a;

  --color-focus: #9db8f2;
  --color-focus-inverse: #1f4fbf;

  --color-skeleton: #2b251f;
  --color-skeleton-shine: #3a322a;
}

@layer base {
  html {
    background: var(--color-canvas);
    color: var(--color-fg);
    font-family: var(--font-sans);
    -webkit-text-size-adjust: 100%;
  }

  /* Single focus style for the whole app */
  :focus-visible {
    outline: 2px solid var(--color-focus);
    outline-offset: 2px;
  }

  /* Elements placed on dark or photo backgrounds opt in with this attribute */
  [data-focus-inverse]:focus-visible,
  [data-focus-inverse] :focus-visible {
    outline-color: var(--color-focus-inverse);
  }

  @media (prefers-reduced-motion: reduce) {
    *,
    *::before,
    *::after {
      animation-duration: 0.01ms !important;
      animation-iteration-count: 1 !important;
      transition-duration: 120ms !important;
      transition-property: opacity, color, background-color, border-color !important;
      scroll-behavior: auto !important;
    }
  }
}
```

Notas para quien implemente:
- En tema oscuro, los valores de `accent`, `accent-soft`, `control-hover`, `control-disabled`, `primary-active`, `primary-soft-strong`, `danger-hover` y `danger-active` son una primera propuesta **sin** par de contraste verificado en 2.4; deben pasar por el script antes de activar el tema.
- RAC expone los estados como atributos (`data-hovered`, `data-pressed`, `data-focus-visible`, `data-selected`, `data-disabled`, `data-invalid`, `data-open`, `data-pending`). Los estilos de estado se escriben contra esos atributos, no contra `:hover` / `:active`, para que el hover no se quede «pegado» en pantallas táctiles.

---

## 5. Componentes

Convenciones para todas las tablas:
- **Foco visible** es siempre el anillo global: contorno de 2 px `focus` con separación de 2 px (o `focus-inverse` sobre fondos oscuros). No se repite en cada tabla salvo que cambie.
- **Deshabilitado**: `cursor: not-allowed`, sin sombra, sin cambios en hover. Los botones cuya acción no está disponible por una condición temporal usan `aria-disabled="true"` y siguen siendo enfocables, con el motivo en texto de ayuda o tooltip.
- **Alturas**: control estándar 48 px; compacto 40 px (solo ≥ 768 px y con 8 px de separación); mínimo absoluto de cualquier objetivo: 24 × 24 px.

### 5.1 Botón

Primitiva: RAC `Button` (o `Link` con el mismo estilo cuando navega).

| Tamaño | Alto | Relleno horizontal | Texto | Icono | Uso |
|---|---|---|---|---|---|
| `sm` | 36 px | 12 px | `text-sm` 600 | 16 px | Acciones secundarias dentro de tablas en escritorio |
| `md` (por omisión) | 44 px | 16 px | `text-base` 600 | 20 px | General |
| `lg` | 52 px | 24 px | `text-base` 600 | 20 px | Acción principal de una pantalla en móvil (ancho completo) |
| Solo icono | 44 × 44 px (36 × 36 en tablas de escritorio) | — | — | 24 px (20 px en 36) | Eliminar, subir, bajar, cerrar |

Radio `radius-md`. Ancho mínimo 88 px (excepto solo icono). El texto nunca se trunca: si no cabe, el botón crece o pasa a ancho completo.

| Variante | Reposo | Hover | Presionado | Deshabilitado |
|---|---|---|---|---|
| **Primario** | fondo `primary`, texto `fg-on-primary` | fondo `primary-hover` | fondo `primary-active`, `scale(0.98)` | fondo neutral-200, texto `fg-disabled` |
| **Secundario** | fondo `surface`, borde 1 px `control`, texto `fg` | fondo `surface-sunken`, borde `control-hover` | fondo neutral-200 | fondo `surface-sunken`, borde `control-disabled`, texto `fg-disabled` |
| **Fantasma** | transparente, texto `primary-hover` (`#264F2D`) | fondo `primary-soft` | fondo `primary-soft-strong`, texto `primary-active` | texto `fg-disabled` |
| **Destructivo** | fondo `danger`, texto `fg-on-danger` | fondo `danger-hover` | fondo `danger-active`, `scale(0.98)` | fondo neutral-200, texto `fg-disabled` |
| **Destructivo de contorno** | fondo `surface`, borde 1 px `danger`, texto `danger` | fondo `danger-soft`, texto `danger-fg` | fondo danger-100, texto danger-800 | como secundario |
| **Solo icono** (fantasma) | transparente, icono `fg-muted` | fondo `surface-sunken`, icono `fg` | fondo neutral-200 | icono `control-disabled` |
| **Solo icono destructivo** | transparente, icono `fg-muted` | fondo `danger-soft`, icono `danger-fg` | fondo danger-100 | icono `control-disabled` |
| **Enlace** | texto `link`, subrayado 1 px con `text-underline-offset: 3px` | subrayado 2 px | texto `primary-active` | texto `fg-disabled`, sin subrayado |

| Estado común | Especificación |
|---|---|
| Foco visible | Anillo global. El anillo queda separado 2 px del botón, de modo que contrasta contra el fondo de la página (≥ 6.26:1), no contra el relleno. |
| Cargando | El botón conserva su ancho; un indicador giratorio de 20 px sustituye al icono inicial (o se antepone al texto); el texto cambia a gerundio («Guardando…»); `aria-disabled="true"` y `data-pending`; no acepta más pulsaciones. Colores de reposo, sin atenuar. |
| Error | El botón no tiene estado de error propio: el error se muestra en una alerta en línea o en un toast, y el botón vuelve a reposo. |

Reglas: un solo botón primario por vista o diálogo. En móvil, las acciones de un formulario van apiladas a ancho completo, primaria arriba. Los botones destructivos nunca son la acción con foco inicial.

### 5.2 Campo de texto

Primitiva: RAC `TextField` (`Label`, `Input`, `Text slot="description"`, `FieldError`).

Anatomía, de arriba abajo: etiqueta (`text-sm` 500, `fg`) · campo · ayuda **o** error (`text-sm`). Separaciones de 6 px. Los campos opcionales añaden «(opcional)» en `fg-muted` a la etiqueta; los obligatorios no llevan asterisco (son la mayoría) pero sí `aria-required`/`isRequired`. El placeholder nunca sustituye a la etiqueta y solo se usa como ejemplo («Ej. Tacos de pollo»).

Campo: alto 48 px, relleno 0 × 16 px, radio `radius-md`, fondo `surface`, texto `text-base` `fg`, placeholder `fg-muted`. Con icono inicial: icono de 20 px `fg-muted` a 12 px del borde, texto a 40 px.

| Estado | Borde | Fondo | Otros |
|---|---|---|---|
| Reposo | 1 px `control` | `surface` | — |
| Hover | 1 px `control-hover` | `surface` | — |
| Foco visible | 1 px `control-hover` + anillo global | `surface` | El anillo aparece también al enfocar con toque o ratón (los campos de texto siempre muestran foco) |
| Con valor | igual que reposo | `surface` | — |
| Deshabilitado | 1 px `control-disabled` | `surface-sunken` | Texto `fg-disabled`; etiqueta `fg-muted` |
| Solo lectura | 1 px `line` | `surface-sunken` | Texto `fg`; enfocable y seleccionable |
| Error | 2 px `danger` (el relleno interior se reduce 1 px para no mover el texto) | `surface` | Mensaje debajo: icono `triangle-alert` 16 px `danger` + texto `danger-fg`, enlazado con `aria-describedby`; `aria-invalid="true"` |
| Cargando (validación remota, p. ej. correo ya registrado) | reposo | `surface` | Indicador giratorio de 20 px al final del campo, `aria-busy` |

Contador de caracteres (cuando hay máximo): a la derecha de la ayuda, `text-sm` `fg-muted`, formato «42/120»; pasa a `danger-fg` con icono al excederse.

### 5.3 Área de texto

Igual que el campo de texto, con: alto mínimo 120 px (3 líneas visibles + relleno de 12 px vertical), crecimiento automático con el contenido hasta 320 px y desplazamiento interno después; sin asa de redimensionado manual (`resize: none`). En la lista de pasos el mínimo es 88 px.

### 5.4 Selector (lista desplegable)

Primitiva: RAC `Select` (`Button` + `Popover` + `ListBox`). Se usa cuando hay de 4 a 15 opciones cerradas (p. ej. raciones en filtros). Con 2–3 opciones se usa control segmentado; con valores libres, combobox.

- Disparador: mismas medidas y estados que el campo de texto; valor a la izquierda, icono `chevron-down` de 20 px `fg-muted` a la derecha (gira 180° al abrir, 120 ms). Sin valor: texto de invitación en `fg-muted` («Elige una opción»).
- Lista: fondo `surface-raised`, borde 1 px `line`, radio `radius-lg`, `shadow-md`, relleno 4 px, ancho igual al disparador, alto máximo `min(320px, 50dvh)` con desplazamiento. Entra con opacidad + 8 px en `duration-base`.

| Estado de opción | Especificación |
|---|---|
| Reposo | Alto mínimo 44 px, relleno 0 × 12 px, radio 8 px, texto `fg` |
| Hover / enfocada con teclado | Fondo `surface-sunken`; con teclado, además anillo global hacia dentro (`outline-offset: -2px`) |
| Seleccionada | Fondo `primary-soft`, texto `primary-active` 600, icono `check` 20 px al final |
| Deshabilitada | Texto `fg-disabled` |
| Lista vacía | Texto centrado `fg-muted`: «No hay opciones disponibles» |

Estados del disparador: reposo, hover, foco, abierto (borde `control-hover`), deshabilitado y error, idénticos a 5.2.

### 5.5 Combobox con valores libres (ingredientes, unidades, tiendas)

Primitiva: RAC `ComboBox` con `allowsCustomValue`. Busca en el catálogo local (global + personalizados del usuario) mientras se escribe.

- Campo: como 5.2, con botón `chevron-down` de 44 × 48 px integrado al final.
- Lista: como 5.4. Cada opción muestra el nombre y, alineada al final, una marca de origen en `text-xs` `fg-muted`: nada para catálogo general, «Tuyo» para personalizados.
- La coincidencia con lo escrito se resalta con peso 600 (no con color).
- **Fila de valor nuevo**: cuando lo escrito no coincide exactamente con ninguna opción, la **última** fila de la lista es `+ Usar «epazote fresco»` (icono `plus` 20 px, texto `primary-hover` 600, separada por una línea `line`). Elegirla, o pulsar Enter sin opción resaltada, acepta el texto tal cual. Al salir del campo con texto libre, el texto se conserva (no se borra).
- Tras aceptar un valor nuevo aparece bajo el campo la ayuda «Se guardará en tu catálogo» (`text-sm` `fg-muted`).

| Estado | Especificación |
|---|---|
| Reposo / hover / foco / deshabilitado / error | Como 5.2 |
| Abierto con resultados | Lista visible; primera opción **no** preseleccionada (para no impedir el valor libre con Enter) |
| Abierto sin coincidencias | Solo la fila `+ Usar «…»`, precedida del texto `fg-muted` «Sin coincidencias en el catálogo» |
| Abierto con el campo vacío | Hasta 8 sugerencias: usados recientemente primero |
| Cargando | Solo si el catálogo aún no termina de descargarse tras iniciar sesión: fila con indicador y «Cargando catálogo…»; se puede escribir un valor libre mientras tanto |
| Error | Mensaje bajo el campo (p. ej. «Escribe el ingrediente») |

Teclado (lo aporta RAC): flechas recorren, Enter acepta, Escape cierra y luego limpia. El lector de pantalla anuncia el número de resultados.

### 5.6 Campo de cantidad fraccionaria

Un campo de texto corto para cantidades como `2`, `1/2`, `1 1/2` o `0.5` (D-07).

- Primitiva: RAC `TextField` con `inputMode="text"` (el teclado numérico de Android no ofrece «/»), `autoComplete="off"`, `autoCapitalize="none"`, `spellCheck={false}`.
- Ancho fijo 104 px; texto alineado a la izquierda, `tabular-nums`. Etiqueta «Cantidad».
- **Atajos**: al enfocar, bajo el campo aparece una fila de botones-chip de 44 px de alto: `1/4`, `1/3`, `1/2`, `2/3`, `3/4`. Pulsar uno lo añade a la parte entera ya escrita (`1` + `1/2` → `1 1/2`) o lo pone como valor si el campo está vacío. Son `button type="button"` con `aria-label` («Un medio», «Tres cuartos»…).
- Al salir del campo se normaliza la presentación (`1 1/2`, no `3/2` ni `1.5`), conservando el texto original del usuario como dato (D-07).
- En una fila de ingrediente a 360 px: primera línea Cantidad (104 px) + Unidad (resto); segunda línea Ingrediente (ancho completo); tercera línea Tienda (opcional) + botón de eliminar. A ≥ 768 px, todo en una línea: Cantidad 104 px · Unidad 160 px · Ingrediente flexible · Tienda 200 px · eliminar.

| Estado | Especificación |
|---|---|
| Reposo / hover / foco / deshabilitado | Como 5.2 |
| Vacío permitido | Cantidad opcional («al gusto»): ayuda «Déjalo vacío si es al gusto» |
| Error | Borde `danger` 2 px + mensaje: «Escribe una cantidad como 2, 1/2 o 1 1/2». Se valida al salir del campo, no en cada tecla |

### 5.7 Casilla de verificación

Primitiva: RAC `Checkbox`. Caja de 24 × 24 px, radio `radius-sm`, dentro de una fila con alto mínimo 44 px; toda la fila (caja + etiqueta) es el objetivo. Separación caja–texto 12 px. Etiqueta `text-base` `fg`.

| Estado | Caja | Marca |
|---|---|---|
| Sin marcar | borde 2 px `control`, fondo `surface` | — |
| Hover | borde 2 px `control-hover` | — |
| Marcada | fondo y borde `primary` | `check` blanco 16 px, trazo 3 |
| Marcada + hover | fondo `primary-hover` | igual |
| Indeterminada | fondo y borde `primary` | `minus` blanco 16 px |
| Foco visible | anillo global alrededor de la caja | — |
| Presionada | `scale(0.94)` de la caja | — |
| Deshabilitada | borde 2 px `control-disabled`, fondo `surface-sunken`; marcada: fondo `control-disabled` | marca blanca; etiqueta `fg-disabled` |
| Error | borde 2 px `danger` + mensaje de grupo debajo | — |

La marca aparece con escala 0.6 → 1 en `duration-fast`.

### 5.8 Radio y control segmentado

**Radio** (RAC `RadioGroup` + `Radio`): círculo de 24 px, borde 2 px `control`; seleccionado: borde 2 px `primary` y punto interior de 12 px `primary`. Resto de estados como la casilla. Se usa en listas verticales de opciones con descripción.

**Control segmentado** (RAC `RadioGroup` con estilo propio): para 2–4 opciones cortas y excluyentes — visibilidad (Pública / Privada), dificultad, costo, tipo de plan.

- Contenedor: fondo `surface-sunken`, radio `radius-md`, relleno 4 px, alto total 52 px; segmentos de 44 px de alto, mismo ancho, radio 8 px. A 320–360 px con 4 opciones que no caben, el grupo se apila en 2 × 2.
- La selección se distingue por **borde, peso e icono**, no solo por color.

| Estado del segmento | Especificación |
|---|---|
| Sin seleccionar | Transparente, texto neutral-700 500 |
| Hover | Fondo neutral-200 |
| Seleccionado | Fondo `primary-soft`, borde interior 2 px `primary` (6.40:1 contra su relleno, 6.19:1 contra la pista), texto `primary-active` 600, icono `check` 16 px antes del texto, `shadow-xs` |
| Foco visible | Anillo global en el segmento |
| Deshabilitado | Texto `fg-disabled`; si está seleccionado, borde `control-disabled` |
| Error | Mensaje bajo el grupo, `aria-describedby` en el grupo |

La etiqueta del grupo es un `Label` visible encima (`text-sm` 500).

### 5.9 Chips de selección múltiple (tipos de comida)

Primitiva: RAC `CheckboxGroup` con cada `Checkbox` dibujado como chip (semántica de casillas: se anuncia «marcado / sin marcar» y funciona como campo de formulario). Se usa para los 11 tipos de comida en receta, plan y filtros.

- Chip: alto 44 px, relleno 0 × 16 px, radio `radius-full`, `text-sm` 500. Contenedor `flex-wrap` con 8 px de separación; a 360 px caben 2–3 por fila y los 10 ocupan unas 4 filas. No se usa carrusel horizontal (los chips ocultos pasarían inadvertidos).
- Encima, la etiqueta del grupo y, a la derecha, un botón de enlace «Marcar todos» / «Quitar todos».

| Estado | Especificación |
|---|---|
| Sin seleccionar | Fondo `surface`, borde 1 px `control`, texto `fg` |
| Hover | Borde `control-hover`, fondo `surface-sunken` |
| Seleccionado | Fondo `primary-soft`, borde 2 px `primary`, texto `primary-active` 600, icono `check` 16 px antes del texto (el relleno izquierdo baja a 12 px para compensar) |
| Seleccionado + hover | Fondo `primary-soft-strong` |
| Presionado | `scale(0.97)` |
| Foco visible | Anillo global |
| Deshabilitado | Fondo `surface-sunken`, borde `control-disabled`, texto `fg-disabled` |
| Error (ninguno elegido y es obligatorio) | Mensaje bajo el grupo: «Elige al menos un tipo de comida» |

**Chip de filtro activo** (removible): mismo estilo que «seleccionado» pero con botón `x` de 24 × 24 px al final (objetivo ampliado a 44 px de alto con el propio chip); `aria-label="Quitar filtro: Desayuno"`.

### 5.10 Selector de duración (horas + minutos)

Un `fieldset` con leyenda «Duración» que agrupa dos campos numéricos; no se usa `input type="time"` (representa una hora del día, no una duración).

- Primitiva: dos RAC `NumberField` (sin botones de incremento visibles en móvil), `inputMode="numeric"`.
- Cada campo: ancho 88 px, alto 48 px, con sufijo fijo dentro del campo a la derecha («h», «min») en `fg-muted`; etiquetas accesibles «Horas» y «Minutos» (visibles como `text-sm` encima de cada campo).
- Límites: horas 0–99, minutos 0–59. Al escribir 60 o más minutos y salir del campo, se convierte (90 min → 1 h 30 min).
- Debajo, atajos opcionales como botones-chip de 44 px: «15 min», «30 min», «45 min», «1 h».
- Lectura (fuera de formularios): «1 h 30 min», «45 min».

| Estado | Especificación |
|---|---|
| Reposo / hover / foco / deshabilitado | Cada campo como 5.2 |
| Vacío | Ambos campos vacíos con placeholder «0» |
| Error | Borde `danger` en el campo implicado (o en ambos si el total es 0 y es obligatorio) + un solo mensaje bajo el grupo: «Indica cuánto tarda la receta», asociado al `fieldset` con `aria-describedby` |

### 5.11 Campo de fecha

`<input type="date">` nativo (D-11) dentro de la misma anatomía de 5.2 (etiqueta, ayuda, error), con `min` / `max` cuando aplique.

- Alto 48 px, mismos borde, radio, fondo y estados que el campo de texto. `accent-color: var(--color-primary)` y `color-scheme: light` para el selector nativo.
- No se oculta ni se reemplaza el indicador nativo de calendario; su zona debe medir al menos 44 px de ancho.
- Bajo el campo, cuando ayuda a confirmar, se muestra la fecha interpretada en formato largo («domingo 6 de septiembre de 2026») en `text-sm` `fg-muted`.
- Rango de un plan: dos campos («Empieza», «Termina») uno junto al otro a ≥ 640 px y apilados en móvil; el segundo recibe `min` = fecha de inicio y `max` = inicio + 30 días.

| Estado | Especificación |
|---|---|
| Reposo / hover / foco / deshabilitado / solo lectura | Como 5.2 |
| Vacío | Muestra el patrón nativo del navegador; sin placeholder propio |
| Error | Borde `danger` 2 px + mensaje («Elige una fecha de inicio», «La fecha final no puede ser anterior a la inicial», «Un plan puede durar como máximo 31 días») |

### 5.12 Cargador de imagen

Primitivas: RAC `DropZone` + `FileTrigger`; la cámara se abre mediante `platform/` (Capacitor en Android, `capture="environment"` en web móvil). Formatos JPEG, PNG y WebP; máximo 5 MB (ARCHITECTURE §6). Una sola imagen por receta.

Zona: ancho completo del formulario (máx. 720 px), proporción 4:3 en móvil y 16:9 a ≥ 768 px, radio `radius-lg`. La vista previa usa `object-fit: cover` y dibuja, con líneas blancas al 60 % de 1 px, el cuadrado central que se verá en la tarjeta.

| Estado | Especificación |
|---|---|
| Vacío | Borde 2 px discontinuo `control`, fondo `surface`. Centrado: icono `image-up` 32 px `fg-muted`; texto «Arrastra una foto aquí» (solo ≥ 768 px con puntero fino); botones «Elegir archivo» (secundario) y «Tomar foto» (secundario, icono `camera`; solo si hay cámara). Ayuda: «JPG, PNG o WebP. Máximo 5 MB.» |
| Hover (puntero) | Borde `control-hover`, fondo `surface-sunken` |
| Foco visible | Anillo global en el botón enfocado (la zona en sí no recibe foco) |
| Arrastrando encima | Borde 2 px continuo `primary`, fondo `primary-soft`, texto «Suelta la foto para agregarla» en `primary-active` |
| Procesando (redimensionar en cliente) | Vista previa atenuada al 60 %, barra de progreso de 4 px (`primary` sobre neutral-200) en el borde inferior, texto «Preparando foto…», botón «Cancelar». `aria-busy="true"` |
| Con imagen | Vista previa a sangre; debajo (no encima de la foto), botones «Reemplazar» (secundario, icono `image-up`) y «Quitar» (destructivo de contorno, icono `trash-2`). En Android, «Reemplazar» abre un menú: «Elegir archivo» / «Tomar foto» |
| Con imagen, pendiente de subir (sin conexión) | Igual que «con imagen» + insignia `cloud-upload` «Se subirá al reconectar» sobre la esquina inferior izquierda (fondo `surface-inverse`, texto blanco) |
| Error | La zona vuelve a su estado anterior (vacío o imagen previa) con borde 2 px `danger`; debajo, mensaje con icono: «Ese archivo no es una imagen JPG, PNG o WebP.» / «La foto pesa más de 5 MB. Elige una más ligera.» / «No pudimos abrir la cámara. Revisa el permiso en los ajustes del teléfono.» Se anuncia con `role="alert"` |
| Deshabilitado | Borde discontinuo `control-disabled`, fondo `surface-sunken`, botones deshabilitados |

«Quitar» no pide confirmación: muestra un toast «Foto quitada» con acción «Deshacer». El texto alternativo de la foto es el nombre de la receta; no se pide al usuario.

### 5.13 Lista ordenada de pasos

Lista `<ol>` de tarjetas, una por paso de preparación. **Los botones de subir y bajar son obligatorios**; arrastrar es una mejora opcional para puntero (2.5.7).

Anatomía de cada paso (tarjeta `surface`, borde 1 px `line`, radio `radius-lg`, relleno 12 px, separación de 12 px entre pasos):
- Encabezado: número en círculo de 28 px (`accent-soft`, texto `accent` 600, `text-sm`) + «Paso 3» (`text-sm` 500) · al final, tres botones de solo icono de 44 px con 4 px de separación: `arrow-up`, `arrow-down`, `trash-2` (destructivo).
- Cuerpo: área de texto (5.3, mínimo 88 px) con etiqueta accesible «Descripción del paso 3».
- Asa de arrastre opcional (`grip-vertical`, 44 px, `cursor: grab`) a la izquierda del número, visible solo a ≥ 768 px con `pointer: fine`.
- Al final de la lista: botón secundario a ancho completo «Agregar paso» (icono `plus`).

| Estado | Especificación |
|---|---|
| Reposo | Como la anatomía |
| Hover (tarjeta) | Borde neutral-300 |
| Foco dentro | Borde `control-hover` en la tarjeta además del anillo del elemento enfocado |
| Primer paso / último paso | «Subir» / «Bajar» con `aria-disabled="true"` e icono `control-disabled`; siguen en el orden de tabulación |
| Único paso | Subir y bajar deshabilitados; eliminar disponible solo si la receta admite quedar sin pasos (si no, deshabilitado con ayuda «Una receta necesita al menos un paso») |
| Moviendo | La tarjeta se traslada a su nueva posición en `duration-slow` (`ease-in-out`); con movimiento reducido, cambia de sitio sin animación y parpadea su fondo a `primary-soft` durante 600 ms. **El foco permanece en el mismo botón del paso movido.** Región viva: «Paso movido a la posición 2 de 5» |
| Arrastrando (opcional) | Tarjeta levantada con `shadow-md` y `scale(1.02)`; hueco de destino con borde 2 px discontinuo `primary` y fondo `primary-soft` |
| Eliminado | Sin diálogo: toast «Paso eliminado» + «Deshacer»; el foco pasa al área de texto del paso siguiente (o del anterior, o a «Agregar paso») |
| Error | Paso vacío al guardar: borde `danger` en su área de texto + «Describe este paso o elimínalo» |
| Lista vacía | Texto `fg-muted` «Aún no hay pasos.» + botón «Agregar primer paso» |
| Deshabilitado (guardando) | Todos los controles deshabilitados |

Etiquetas accesibles de los botones: «Subir paso 3», «Bajar paso 3», «Eliminar paso 3». La misma lista (sin número circular) sirve para ordenar ingredientes.

### 5.14 Diálogo y confirmación destructiva

Primitivas: RAC `ModalOverlay` + `Modal` + `Dialog`.

| Propiedad | Móvil (< 640 px) | ≥ 640 px |
|---|---|---|
| Forma | Hoja inferior: ancho completo, anclada abajo, radio superior `radius-xl`, relleno 20 px + `--safe-bottom` abajo | Centrado, ancho máx. 480 px (560 px para filtros), radio `radius-xl`, relleno 24 px |
| Alto máximo | `85dvh`, contenido con desplazamiento interno; título y acciones fijos | `min(640px, 85dvh)` |
| Fondo | `scrim` | `scrim` |
| Entrada | Sube desde abajo, `duration-slow` `ease-out` | Opacidad + escala 0.96 → 1, `duration-base` |
| Acciones | Apiladas a ancho completo, principal arriba, 8 px entre ellas | En línea, alineadas a la derecha, principal al final |

- Fondo `surface-raised`, `shadow-lg`. Título: h2 Fraunces `text-xl`. Botón de cerrar (`x`, 44 px) arriba a la derecha, excepto en confirmaciones.
- Foco: atrapado dentro; al abrir va al primer campo (o al título si no hay campos); al cerrar regresa al elemento que lo abrió. Escape cierra. Tocar el fondo cierra solo los diálogos sin datos a medio capturar.
- El fondo de la página no se desplaza mientras el diálogo está abierto.

**Confirmación destructiva** (`role="alertdialog"`): eliminar plan, eliminar receta, quitar receta guardada, cerrar sesión con cambios pendientes.

| Elemento | Especificación |
|---|---|
| Icono | `trash-2` 24 px `danger` en círculo de 48 px `danger-soft` |
| Título | Pregunta que nombra el objeto: «¿Eliminar el plan del 6 al 12 de septiembre?» |
| Cuerpo | Una o dos frases con la consecuencia concreta: «Se borrarán sus comidas y su lista de compras. Tus recetas no se tocan.» `text-base` `fg` |
| Acción destructiva | Botón **destructivo** cuyo texto repite el verbo y el objeto: «Eliminar plan» (nunca «Aceptar» ni «Sí») |
| Cancelar | Botón secundario «Cancelar». **Recibe el foco inicial.** |
| Cierre | Escape = cancelar. Tocar el fondo **no** cierra |
| Cargando | El botón destructivo pasa a «Eliminando…» (estado cargando); «Cancelar» se deshabilita |
| Error | Alerta en línea de error dentro del diálogo, sobre los botones; el diálogo permanece abierto |

Como todo se escribe primero en local (D-04), eliminar suele ser inmediato; el estado «cargando» solo aparece si la operación local tarda.

### 5.15 Toast

Primitiva: toast de RAC (`ToastRegion` / `Toast`; comprobar si la versión instalada aún lo exporta con prefijo `UNSTABLE_`). Confirma acciones ya realizadas y ofrece deshacer; no se usa para errores de validación de formularios.

| Propiedad | Especificación |
|---|---|
| Posición | Móvil: centrado abajo, a 12 px sobre la barra inferior (`bottom: calc(64px + var(--safe-bottom) + 12px)`), ancho `100% − 32px`. ≥ 768 px: abajo a la derecha, a 24 px de los bordes, ancho 360–420 px |
| Aspecto | Fondo `surface-inverse`, texto `fg-inverse` `text-sm`, radio `radius-md`, `shadow-md`, relleno 12 × 16 px, alto mínimo 52 px. Lleva `data-focus-inverse` |
| Contenido | Icono de 20 px + mensaje (máx. 2 líneas) + acción opcional (botón de texto, warning-300 `#EFC75E` 600, 10.34:1) + cerrar (`x`, 44 px, blanco) |
| Entrada / salida | Opacidad + 8 px, `duration-base` |
| Pila | Máximo 3 visibles; los nuevos empujan hacia arriba |

| Variante | Icono (sobre `surface-inverse`) | Duración | Rol |
|---|---|---|---|
| Éxito | `circle-check` brand-300 `#8DB78A` | 5 s | `status` (cortés) |
| Información | `info` info-300 `#9DB8F2` | 5 s | `status` |
| Con acción «Deshacer» | según tipo | 8 s | `status` |
| Advertencia | `triangle-alert` warning-300 `#EFC75E` | 8 s | `status` |
| Error | `circle-alert` danger-300 `#F2A0A6` | No se cierra solo | `alert` (asertivo) |

Estados: el temporizador se pausa mientras el puntero está encima, el foco está dentro o la pestaña no está visible. Foco visible con `focus-inverse`. Atajo F6 (lo aporta RAC) lleva el foco a la región. Un toast nunca es el único medio para un mensaje importante: los errores que requieren acción también se muestran en línea.

### 5.16 Alerta en línea

Bloque dentro del flujo de la página para mensajes persistentes (error al guardar, aviso de sin conexión en Buscar, conflicto).

Anatomía: fondo suave + borde 1 px del color semántico + radio `radius-md` + relleno 12 × 16 px · icono de 20 px · título opcional (`text-sm` 600) · texto (`text-sm` `fg`) · acciones opcionales (botón fantasma `sm`/enlace) · cerrar opcional.

| Variante | Fondo | Borde e icono | Título | Rol |
|---|---|---|---|---|
| Información | `info-soft` | `info` · `info` | `info-fg` | `status` |
| Éxito | `success-soft` | `success` · `circle-check` | `success-fg` | `status` |
| Advertencia | `warning-soft` | `warning` · `triangle-alert` | `warning-fg` | `status` |
| Error | `danger-soft` | `danger` · `circle-alert` | `danger-fg` | `alert` |

**Resumen de errores de formulario**: alerta de error al inicio del formulario con título «Revisa 3 campos» y una lista de enlaces a cada campo con error; recibe el foco al fallar el envío (`tabindex="-1"`).

### 5.17 Esqueletos de carga

Como los datos salen de la base local, la mayoría de las pantallas pintan de inmediato. Los esqueletos se usan en: primera sincronización tras iniciar sesión, pantalla Buscar (remota) y carga de imágenes.

- Bloques `skeleton` con radio igual al del elemento que sustituyen; brillo: degradado lineal `skeleton → skeleton-shine → skeleton`, `background-size: 200% 100%`, animación `shimmer` 1.4 s. Con movimiento reducido: bloque estático.
- **Retardo de 150 ms** antes de mostrarlos, para evitar parpadeos en cargas rápidas; una vez mostrados, mínimo 300 ms.
- El contenedor lleva `aria-busy="true"` y un texto solo para lector de pantalla («Cargando recetas…»); los bloques son `aria-hidden`.
- El esqueleto ocupa exactamente el espacio final (sin saltos de diseño).

| Esqueleto | Forma |
|---|---|
| Tarjeta de receta | Cuadrado con `radius-lg`; dentro, dos barras centradas de 12 px de alto (70 % y 45 % del ancho) en `skeleton-shine` |
| Tarjeta de plan | Tarjeta con barra de 24 px × 50 % (fecha), barra de 14 px × 35 %, píldora de 24 × 72 px |
| Fila de lista de compras | Cuadro de 24 px + barra de 14 px × 60 % |
| Espacio del plan | Miniatura de 48 px + barra de 14 px × 70 % |
| Texto | Barras de 14 px con anchos 100 %, 92 %, 60 % |

Cantidad: tantas tarjetas como se esperan (6 en Recetas, 18 en Buscar, 3 en Home).

### 5.18 Estados vacíos

Anatomía (centrado, ancho máx. 360 px, margen vertical 48 px): círculo de 72 px `accent-soft` con icono Lucide de 32 px `accent` (7.41:1) · título h2 Fraunces `text-xl` · una frase `text-base` `fg-muted` · un botón primario (y, como mucho, un enlace secundario).

| Pantalla | Icono | Título | Texto | Acción |
|---|---|---|---|---|
| Home sin planes | `calendar-plus` | «Todavía no tienes planes» | «Arma tu primer plan y deja que Despensa elija qué cocinar.» | «Crear plan» |
| Recetas sin recetas | `cooking-pot` | «Tu recetario está vacío» | «Agrega tu primera receta o guarda una de otras personas.» | «Crear receta» · enlace «Buscar recetas» |
| Recetas, filtros sin resultados | `search-x` | «Ninguna receta coincide» | «Prueba con menos filtros.» | «Quitar filtros» |
| Despensa sin planes | `shopping-basket` | «Aquí vivirán tus planes y sus listas de compras» | «Crea un plan para generar tu lista del súper.» | «Crear plan» |
| Buscar sin resultados | `search-x` | «No encontramos recetas con esa búsqueda» | «Revisa la ortografía o quita algún filtro.» | «Quitar filtros» |
| Buscar sin conexión | `cloud-off` | «Buscar necesita conexión» | «Tus recetas y planes siguen disponibles sin internet.» | «Ir a mis recetas» |
| Lista de compras completa | `party-popper` | «¡Todo comprado!» | «Ya tienes lo necesario para este plan.» | — |
| Plan sin recetas suficientes para generar | `cooking-pot` | «Te faltan recetas para este plan» | «No hay recetas de: Cena, Postre. Agrega alguna o quita esos tipos de comida.» | «Crear receta» · «Cambiar tipos de comida» |

Un estado vacío nunca es solo «No hay datos»: siempre dice qué hacer a continuación.

### 5.19 Paginación y «cargar más»

Se usa **carga progresiva con botón** (no desplazamiento infinito ni paginación numerada): conserva el contexto en móvil, es operable con teclado y no mueve el pie de página.

- Bajo la rejilla: texto de conteo `text-sm` `fg-muted` («Mostrando 18 de 240 recetas»; si la API no entrega el total, «Mostrando 36 recetas») y botón secundario «Cargar más recetas» (ancho completo en móvil, automático y centrado a ≥ 768 px). Cada pulsación añade 18.

| Estado | Especificación |
|---|---|
| Reposo / hover / foco / presionado | Botón secundario (5.1) |
| Cargando | Botón en estado cargando («Cargando…») y, debajo de las tarjetas existentes, 18 esqueletos (6 en móvil para no alargar la página) |
| Carga completada | Las tarjetas nuevas aparecen con opacidad 0 → 1 (`duration-base`); **el foco pasa a la primera tarjeta nueva**; región viva: «Se cargaron 18 recetas más» |
| Fin de la lista | El botón desaparece; texto «Ya viste todas las recetas» |
| Error | Alerta en línea de error bajo la rejilla: «No se pudieron cargar más recetas.» + botón «Reintentar» |
| Sin conexión | Botón con `aria-disabled` y ayuda «Necesitas conexión para ver más» |
| Vacío | Ver 5.18 |

### 5.20 Insignia

Etiqueta no interactiva. Alto 24 px, relleno 0 × 8 px, radio `radius-full`, `text-xs` 600, icono opcional de 14 px con 4 px de separación. Toda insignia lleva **texto**; el color solo refuerza.

| Insignia | Fondo | Texto | Icono | Razón |
|---|---|---|---|---|
| Pública | `primary-soft` `#EFF5EE` | `primary-active` `#1E3F24` | `globe` | 10.58 |
| Privada | `surface-sunken` `#F4EFE6` | neutral-700 `#4F453A` | `lock` | 8.16 |
| Plan: Día | `accent-soft` `#FCF1EC` | accent-800 `#6B2915` | `sun` | 9.69 |
| Plan: Semana | `info-soft` `#EAF0FC` | info-800 `#15347D` | `calendar-range` | 10.09 |
| Plan: Personalizado (rango libre) | `warning-soft` `#FDF6E0` | `warning-fg` `#6F4A00` | `calendar-cog` | 7.31 |
| Plan en curso | `primary` `#2F6337` | blanco | — | 7.09 |
| Dificultad: Fácil / Media / Difícil | `surface-sunken` | neutral-800 `#352E26` | Tres barras de 4 × 12 px: 1, 2 o 3 rellenas (`fg`), el resto neutral-300; `aria-hidden` | 11.67 |
| Costo: `$` / `$$` / `$$$` | `surface-sunken` | neutral-800 `#352E26` | Tres signos «$»: los activos en `fg` 600, los inactivos en neutral-400 y `aria-hidden` | 11.67 |
| Pendiente de sincronizar | `warning-soft` | `warning-fg` | `cloud-upload` | 7.31 |

Accesibilidad de costo y dificultad: el elemento expone un texto completo para lector de pantalla («Costo: medio», «Dificultad: fácil»); los signos inactivos (2.72:1) son decorativos y la información no depende de ellos, porque los activos se cuentan por sí solos. En el formulario, las opciones del control segmentado de costo muestran «$ Bajo», «$$ Medio», «$$$ Alto».

Los nombres de los tipos de plan deben coincidir con los del contrato (`packages/validation`); si el contrato define otros, se conservan los colores en el mismo orden.

### 5.21 Indicador de estado de sincronización

Píldora presente en el encabezado de todas las pantallas (a la derecha del navbar superior en web; a la derecha del título en el encabezado móvil). Es un **botón** que abre un popover (hoja inferior en móvil) con el detalle. Alto 32 px visibles dentro de un objetivo de 44 px, radio `radius-full`, relleno 0 × 12 px, icono de 16 px + texto `text-xs` 600. El texto **siempre** es visible, también a 360 px.

| Estado | Icono | Texto de la píldora | Fondo / texto | Detalle en el popover |
|---|---|---|---|---|
| Sincronizado | `cloud-check` | «Al día» | transparente / `fg-muted` | «Todo está guardado y sincronizado.» · «Última sincronización: hoy, 10:42» |
| Sincronizando | `refresh-cw` girando (0.8 s; estático con movimiento reducido) | «Sincronizando…» | `surface-sunken` / neutral-700 | «Enviando tus cambios…» |
| N pendientes | `cloud-upload` | «3 pendientes» | `warning-soft` / `warning-fg` | «3 cambios guardados en este dispositivo. Se enviarán en cuanto haya conexión.» · botón «Sincronizar ahora» |
| Sin conexión | `cloud-off` | «Sin conexión» | `surface-sunken` / neutral-700, borde 1 px `control` | «Puedes seguir usando tus recetas y planes. Tus cambios se guardan aquí y se enviarán después.» (+ «3 cambios pendientes» si los hay) |
| Error | `triangle-alert` | «Error al sincronizar» | `danger-soft` / `danger-fg` | «No pudimos enviar tus cambios. Siguen guardados en este dispositivo.» · botón «Reintentar» |
| N conflictos | `git-compare-arrows` | «2 conflictos» | `info-soft` / `info-fg`, borde 1 px `info` | «Dos elementos cambiaron en otro dispositivo. Elige qué versión conservar.» · botón primario «Revisar conflictos» |

Prioridad cuando coinciden varios: conflictos > error > sin conexión > pendientes > sincronizando > al día.

| Estado interactivo | Especificación |
|---|---|
| Hover | Fondo un paso más oscuro (transparente → `surface-sunken`; `*-soft` → paso 100 de su escala) |
| Foco visible | Anillo global |
| Presionado / abierto | `scale(0.97)`; popover con `aria-expanded` |
| Deshabilitado | No aplica (siempre consultable) |

Anuncios (región viva cortés, ver 7.6): solo en cambios significativos — pasar a «Sin conexión», volver a estar en línea y al día («Conexión recuperada. Todo sincronizado.»), error y conflictos. **No** se anuncia cada ciclo sincronizando → al día.

### 5.22 Navbar superior (web ≥ 768 px)

- `<header>` fijo arriba, alto 64 px, fondo `surface`, borde inferior 1 px `line`, `z-index: 30`. Contenido alineado al ancho máximo de 1120 px con los márgenes de página.
- Primer elemento enfocable de la página: enlace «Saltar al contenido» (visible solo al enfocar; botón primario en la esquina superior izquierda).
- Izquierda: marca «Despensa» (Fraunces 600, 22 px, `primary-active`), enlace a Home.
- Centro-izquierda: `<nav aria-label="Principal">` con los cinco destinos en este orden: **Home, Recetas, Despensa, Buscar, Cuenta**. Cada uno: icono de 20 px + texto `text-sm` 500, alto 44 px, relleno 0 × 12 px, radio `radius-full`, 4 px entre destinos. A 768–1023 px, si no caben, se reduce el relleno a 8 px; el texto nunca se oculta.
- Derecha: indicador de sincronización (5.21).

| Estado del destino | Especificación |
|---|---|
| Inactivo | Texto e icono `fg-muted` (6.21:1) |
| Hover | Fondo `surface-sunken`, texto `fg` |
| Presionado | Fondo neutral-200 |
| Activo (`aria-current="page"`) | Fondo `primary-soft-strong`, texto e icono `primary-active` (9.32:1), peso 700 |
| Foco visible | Anillo global |
| Deshabilitado | No aplica: los cinco destinos siempre están disponibles (Buscar sin conexión muestra su estado vacío) |

### 5.23 Barra de navegación inferior (Android y web < 768 px)

- `<nav aria-label="Principal">` fijo abajo, alto `64px + var(--safe-bottom)`, fondo `surface`, borde superior 1 px `line`, `shadow-sm` invertida (`0 -2px 6px rgb(34 29 24 / 0.08)`), `z-index: 30`.
- Cinco destinos de ancho igual (72 px cada uno a 360 px; 64 px a 320 px), mismo orden que en 5.22. Cada destino es un objetivo de 64 px de alto por todo su ancho: icono de 24 px dentro de una pastilla de 56 × 32 px, y debajo la etiqueta `text-xs` 600 con 4 px de separación. La etiqueta siempre visible, sin truncar («Despensa» mide ≈ 52 px).

| Estado del destino | Especificación |
|---|---|
| Inactivo | Icono y etiqueta `fg-muted` (6.21:1), pastilla transparente |
| Hover (puntero) | Pastilla `surface-sunken` |
| Presionado | Pastilla neutral-200, `scale(0.96)` del icono |
| Activo (`aria-current="page"`) | Pastilla `primary-soft-strong`, icono y etiqueta `primary-active` (9.32:1 sobre la pastilla, 11.72:1 sobre la barra), etiqueta 700. La forma de la pastilla y el peso distinguen el estado además del color |
| Foco visible | Anillo global con `outline-offset: -2px` (hacia dentro, para no salirse de la pantalla) |
| Con aviso | Punto de 8 px `danger` con borde 2 px `surface` en la esquina de la pastilla + texto para lector de pantalla (p. ej. Cuenta: «2 conflictos por revisar») |

Comportamiento: la barra no se oculta al desplazar; sí se oculta con el teclado virtual abierto (3.7) y en la vista de impresión. Volver a pulsar el destino activo lleva al inicio de esa sección.

**Encabezado de pantalla en móvil** (acompaña a la barra inferior): no fijo, se desplaza con el contenido. Alto mínimo 56 px + `--safe-top`; título h1 a la izquierda (o botón «Atrás» `arrow-left` de 44 px + título en pantallas de detalle), indicador de sincronización a la derecha. La acción principal de la pantalla («Crear receta», «Crear plan») va en el contenido, bajo el título, como botón primario `lg`; no se usa botón flotante.

---

## 6. Patrones del producto

### 6.1 Tarjeta de receta (cuadrada)

Estructura: un único enlace (`<a>`) cuyo nombre accesible es el nombre de la receta; `aspect-ratio: 1 / 1` (sin alto fijo: si el texto crece con el zoom, la tarjeta crece); radio `radius-lg`; `overflow: hidden`; `data-focus-inverse` **no** aplica al anillo de la tarjeta, que se dibuja fuera, sobre la página.

Capas, de atrás hacia delante:
1. Color de respaldo neutral-800 `#352E26` (visible mientras la foto carga; el nombre blanco ya cumple: 13.37:1).
2. Foto: `object-fit: cover`, `loading="lazy"`, `decoding="async"`, `alt=""` (el nombre ya está en el enlace). Aparece con opacidad 0 → 1 en `duration-base`.
3. Capa `overlay-card`: `rgb(20 17 14 / 0.64)` **uniforme sobre toda la tarjeta**.
4. Nombre: centrado en ambos ejes, blanco, Fraunces 600, `text-lg` (tarjetas < 200 px) o `text-xl` (≥ 200 px), `text-align: center`, `text-wrap: balance`, relleno de 12 px, máximo 3 líneas (`line-clamp`), `overflow-wrap: anywhere`.

**Fuerza del overlay (calculada).** El peor caso para texto blanco es una foto completamente blanca.

| Capa sobre foto blanca `#FFFFFF` | Color resultante | Blanco encima | ¿Cumple 4.5:1? |
|---|---|---|---|
| neutral-950 al 50 % | `#8A8887` | 3.52 | No |
| neutral-950 al 54 % | `#807E7D` | 4.03 | No |
| neutral-950 al 56 % | `#7B7A78` | 4.28 | No |
| neutral-950 al 58 % (mínimo absoluto) | `#777573` | 4.58 | Sí, sin margen |
| neutral-950 al 60 % | `#72706E` | 4.93 | Sí |
| **neutral-950 al 64 % (valor del sistema)** | `#696765` | **5.63** | **Sí** |
| Negro puro `#000000` al 54 % (mínimo si se usara negro) | `#757575` | 4.60 | Sí, sin margen |

Reglas derivadas:
- El overlay **nunca** baja de 0.64 en ningún estado (tampoco en hover). No se sustituye por un degradado que deje zonas más claras detrás del texto.
- Se añade `text-shadow: 0 1px 2px rgb(0 0 0 / 0.4)` al nombre como refuerzo; no cuenta para el cálculo.
- Cualquier elemento adicional sobre la foto (insignia, icono) usa blanco sobre la misma capa.

**Sin imagen (diseño alternativo «etiqueta de frasco»).** Mismo tamaño y tipografía; sin overlay.
- Fondo: uno de `card-1…card-6`, elegido de forma estable con `hash(uid de la receta) mod 6` (la misma receta siempre tiene el mismo color, también sin conexión).
- Marco interior: borde 1 px blanco al 28 %, a 8 px del borde de la tarjeta, radio 10 px (decorativo).
- Motivo: la inicial del nombre en Fraunces 600, tamaño 70 % del lado de la tarjeta, blanco al 10 %, anclada abajo a la derecha y recortada por la tarjeta; `aria-hidden`.
- Nombre centrado en blanco, igual que con foto.
- También es el diseño que se muestra si la foto falla al cargar.

| Fondo | Blanco sobre el fondo | Blanco sobre el fondo + motivo al 10 % (peor caso) |
|---|---|---|
| `card-1` `#264F2D` | 9.38 | 7.04 (`#3C6142`) |
| `card-2` `#88341A` | 8.22 | 6.50 (`#944831`) |
| `card-3` `#5A2E4F` | 10.83 | 8.07 (`#6B4361`) |
| `card-4` `#1F5560` | 8.31 | 6.39 (`#356670`) |
| `card-5` `#765510` | 6.82 | 5.36 (`#846628`) |
| `card-6` `#352E26` | 13.37 | 9.76 (`#49433C`) |

**Marca de receta guardada** (receta pública de otra persona): icono `bookmark-check` de 16 px blanco en un círculo de 28 px `rgb(20 17 14 / 0.64)` en la esquina superior derecha, a 8 px; texto para lector de pantalla añadido al nombre: «, guardada de otra persona».

| Estado | Especificación |
|---|---|
| Reposo | `shadow-xs` |
| Hover (puntero) | `shadow-sm`; la foto escala a 1.04 en `duration-slow` (sin escala con movimiento reducido); el overlay no cambia |
| Foco visible | Anillo global `focus` fuera de la tarjeta (separación 2 px), sobre el fondo de la página |
| Presionado | `scale(0.98)` de toda la tarjeta |
| Cargando | Esqueleto de 5.17 |
| Foto cargando | Color de respaldo + nombre visible desde el primer momento |
| Error de foto | Diseño sin imagen |
| Deshabilitado | No aplica |
| Vacío | Estados vacíos de 5.18 a nivel de rejilla |

### 6.2 Tarjeta de plan (Home y Despensa)

Estructura: `<article>` con fondo `surface`, borde 1 px `line`, radio `radius-lg`, relleno 16 px (20 px a ≥ 768 px), `shadow-xs`. Contiene **dos** elementos interactivos hermanos (nunca anidados): el enlace al detalle, que se extiende a toda la tarjeta mediante un pseudo-elemento, y el botón de eliminar, por encima de este.

Contenido, de arriba abajo:
1. Fila superior: insignia de tipo de plan (5.20) a la izquierda — y, si hoy cae dentro del rango, insignia «En curso» a su lado — · botón de solo icono destructivo `trash-2` (44 × 44 px) a la derecha, con `aria-label="Eliminar plan del 6 de septiembre de 2026"`.
2. Fecha de inicio: Fraunces 500, `text-2xl`, `fg`, con el formato del requerimiento: **«Sep 6, 2026»**. Es el texto del enlace (`<h3>` + `<a>`).
3. Fecha de fin, solo si el plan dura más de un día: `text-base` `fg-muted`, «al Sep 12, 2026». En planes de un día esta línea no existe (no se deja el hueco).
4. Pie, separado por una línea `line` con 12 px de margen: `text-sm` `fg-muted` con datos que se derivan del propio plan en local — «7 días · 21 comidas» — y, si la lista de compras tiene avance, «12 de 30 comprados» con barra de progreso de 4 px (`primary` sobre neutral-200, 5.41:1; la barra es decorativa porque el texto ya da el dato).

Fechas: mes abreviado en español con mayúscula inicial y sin punto (Ene, Feb, Mar, Abr, May, Jun, Jul, Ago, Sep, Oct, Nov, Dic), día sin cero inicial, coma, año de cuatro cifras. Cada fecha va en un `<time datetime="2026-09-06">`. Ver duda Q-D2.

| Estado | Especificación |
|---|---|
| Reposo | Como arriba |
| Hover (puntero) | `shadow-sm`, borde neutral-300; la fecha de inicio se subraya |
| Foco visible (enlace) | Anillo global alrededor de **toda** la tarjeta |
| Foco visible (eliminar) | Anillo global alrededor del botón |
| Presionado | `scale(0.99)` |
| En curso | Borde izquierdo de 4 px `primary` + insignia «En curso» (texto, no solo color) |
| Pasado (terminó antes de hoy) | Igual que reposo, con la fecha en `fg-muted`; sin atenuar la tarjeta completa |
| Pendiente de sincronizar | Insignia «Pendiente de sincronizar» (5.20) en el pie |
| Eliminando | Tras confirmar (5.14), la tarjeta se desvanece en `duration-base` y el foco pasa a la tarjeta siguiente (o anterior, o al botón «Crear plan») |
| Cargando | Esqueleto de 5.17 |
| Vacío | 5.18 |

El botón de eliminar siempre abre la confirmación destructiva; nunca elimina directo.

### 6.3 Rejilla del plan de comidas (días × tipos de comida)

Hasta 31 días × 11 tipos de comida, con hasta 5 complementos por día. Varios complementos de un día comparten celda en la tabla, uno debajo de otro con la etiqueta visible «Complemento N»; en la agenda cada uno es una fila. Solo se muestran los tipos de comida que el plan tiene activos. Cada **espacio** contiene una receta y dos acciones.

**Espacio (unidad común a todas las vistas)**

| Parte | Especificación |
|---|---|
| Miniatura | 48 × 48 px, radio `radius-sm`: la foto con `object-fit: cover`, o el color `card-n` de la receta con su inicial en blanco |
| Nombre | Enlace a la receta, `text-sm` 500 (`text-base` en móvil), `fg`, máximo 2 líneas, subrayado en hover |
| Acción 1 | Botón de solo icono `search`: **«Buscar una receta específica»**. `aria-label="Buscar receta para Comida del lunes 7 de septiembre"`. Abre un diálogo con buscador sobre las recetas del usuario (propias y guardadas) filtradas por ese tipo de comida |
| Acción 2 | Botón de solo icono `shuffle`: **«Generar otra aleatoria»**. `aria-label="Generar otra receta para Comida del lunes 7 de septiembre"` |
| Tamaño de las acciones | 44 × 44 px en móvil y tableta; 36 × 36 px con 8 px de separación en la tabla de escritorio |

| Estado del espacio | Especificación |
|---|---|
| Con receta | Como arriba |
| Hover (escritorio) | Fondo de la celda `surface-sunken` |
| Foco visible | Anillo global en el enlace o botón enfocado |
| Generando | El nombre se sustituye por un esqueleto durante al menos 300 ms; ambos botones con `aria-disabled`; al terminar, el nombre nuevo aparece con opacidad 0 → 1 y la celda parpadea a `primary-soft` 600 ms (sin parpadeo con movimiento reducido). El foco permanece en el botón `shuffle`. Región viva: «Comida del lunes: ahora es Tacos de pollo» |
| Sin alternativas | Si no hay otra receta de ese tipo, `shuffle` queda con `aria-disabled` y tooltip/ayuda «No tienes más recetas de este tipo» |
| Vacío (no había receta disponible) | En lugar de miniatura y nombre: texto `fg-muted` «Sin receta» + botón fantasma `sm` «Elegir receta» (abre el mismo diálogo de búsqueda); `shuffle` deshabilitado |
| Receta ya no disponible (eliminada o dejó de ser pública) | Miniatura neutral-200 con icono `circle-alert`; nombre conservado en `fg-muted` + «Ya no está disponible»; ambas acciones activas |
| Solo lectura (plan ya aceptado, vista de detalle) | Sin botones de acción; solo miniatura y nombre |

**Móvil y tableta estrecha (< 768 px, diseñado a 360 px): vista de agenda.** No se usa tabla bidimensional.

- **Tira de días** pegajosa bajo el encabezado (`position: sticky; top: 0`, fondo `canvas`, borde inferior `line`, `z-index: 20`): fila con desplazamiento horizontal de botones-píldora de 44 px de alto y ancho mínimo 52 px, cada uno con día de la semana abreviado y número («lun 7»). A los lados, botones de solo icono `chevron-left` / `chevron-right` (44 px) para avanzar sin gesto de arrastre. Pulsar un día desplaza la página hasta su sección y la abre. El día visible lleva estilo de chip seleccionado (5.9) y `aria-current="true"`. Para planes de un solo día la tira no se muestra.
- **Una sección por día**: `<section>` con encabezado h3 (Fraunces `text-lg`: «Lunes 7 de septiembre») que es un botón de despliegue (RAC `Disclosure`), alto mínimo 48 px, con `chevron-down` y un resumen a la derecha en `fg-muted` («3 comidas»).
  - Planes de hasta 7 días: todas las secciones abiertas.
  - Planes de 8 a 31 días: abierta solo la del día actual (o la primera); el resto cerradas. Botones de enlace «Abrir todos» / «Cerrar todos» sobre la lista.
- Dentro de cada sección, una lista `<ul>` con una fila por tipo de comida. Cada fila (alto mínimo 72 px, separadas por línea `line`):
  - Línea 1: tipo de comida como sobretítulo (`text-xs` 600 mayúsculas `fg-muted`: «COMIDA»).
  - Línea 2: miniatura 48 px · nombre (ocupa el espacio restante; a 360 px quedan ≈ 172 px, dos líneas) · `search` · `shuffle` (44 px cada uno, 4 px entre ellos).
- La tira de días pegajosa mide 60 px; se suma a `scroll-padding-top` en esta pantalla para no tapar el foco (2.4.11).
- A 320 px el diseño es el mismo; el nombre dispone de ≈ 132 px.

**Tableta y escritorio (≥ 768 px): tabla.**

- `<table>` real con `<caption>` (solo lector de pantalla: «Plan del 6 al 12 de septiembre de 2026»). **Los días son filas** (hasta 31; el eje largo se recorre con el desplazamiento vertical natural de la página) y **los tipos de comida son columnas** (hasta 10).
- Encabezados: `<th scope="col">` por tipo de comida (`text-sm` 600, pegajosos bajo el navbar: `top: 64px`, fondo `canvas`); `<th scope="row">` por día (primera columna de 112 px, pegajosa a la izquierda, fondo `canvas`: «lun 7 sep» en `text-sm` 600, con «Hoy» como insignia si aplica).
- Celdas: ancho mínimo 168 px, relleno 12 px, borde inferior y derecho 1 px `line`. Contenido en columna: miniatura + nombre arriba; debajo, los dos botones de 36 px alineados a la izquierda.
- Si las columnas no caben (por ejemplo, 11 tipos × 168 px + 112 px = 1960 px), la tabla va dentro de un contenedor con `overflow-x: auto`, `role="region"`, `aria-label="Tabla del plan, desplazable"` y `tabindex="0"` (operable con teclado), con sombra interior en el borde hacia donde hay más contenido. La primera columna permanece visible.
- La fila del día actual lleva fondo `primary-soft` en su encabezado e insignia «Hoy».
- Navegación por teclado: orden de tabulación natural (enlace, buscar, generar) fila por fila. No se implementa cuadrícula con flechas en la primera versión.

**Acciones del plan completo** (sobre la rejilla): botón secundario «Generar todo de nuevo» (pide confirmación, porque descarta las elecciones manuales) y botón primario «Aceptar plan». En móvil van al final de la página, apilados.

### 6.4 Lista de compras agrupada por tienda

Estructura:
- Encabezado: h2 «Lista de compras» · progreso «12 de 30 comprados» (`text-sm` `fg-muted`) con barra de 6 px (`primary` sobre neutral-200) · acciones «Descargar PDF» (secundario, `file-down`) e «Imprimir» (secundario, `printer`); en móvil, las dos acciones en una fila a mitades.
- Interruptor «Ocultar comprados» (casilla 5.7).
- Un grupo por tienda, en orden alfabético, y **«Sin asignar» siempre al final**.

**Grupo de tienda**: `<section>` con encabezado h3 (Fraunces `text-lg`) precedido del icono `store` de 20 px `accent`, y a la derecha el conteo «3 de 8» (`text-sm` `fg-muted`). Bajo el encabezado, una tarjeta `surface` con borde `line` y radio `radius-lg` que contiene la lista `<ul>`. Separación de 24 px entre grupos.

**Grupo «Sin asignar»**: misma estructura, con icono `circle-help` `fg-muted`, tarjeta con borde discontinuo 1 px `control` y una ayuda bajo el encabezado: «Ingredientes sin tienda. Puedes asignarla desde la receta.»

**Artículo** (fila de alto mínimo 56 px, relleno 8 × 16 px, separadas por línea `line`):
- Casilla (5.7) cuya etiqueta es la cantidad + unidad + ingrediente: «**2 kg** de pollo» — cantidad y unidad en 600 con `tabular-nums`, resto en 400, `text-base`.
- Segunda línea (sangrada bajo el texto, fuera de la etiqueta de la casilla): «Para:» + enlaces a las recetas de origen, `text-sm`, color `link`, subrayados, separados por coma; cada enlace con alto de línea de 24 px y separación suficiente para cumplir el objetivo mínimo de 24 px. Con más de 3 recetas: las 2 primeras + botón de enlace «y 2 más» que despliega el resto.
- Los ingredientes con unidades incompatibles aparecen como artículos separados («2 piezas de limón», «100 ml de jugo de limón»), cada uno con su casilla.

| Estado del artículo | Especificación |
|---|---|
| Sin comprar | Como arriba |
| Hover | Fondo de la fila `surface-sunken` |
| Foco visible | Anillo global en la casilla o en el enlace |
| Comprado | Casilla marcada; texto del artículo tachado (`line-through`) y en `fg-muted` (6.21:1, sigue siendo legible); los enlaces a recetas se conservan. Los artículos no cambian de posición al marcarse |
| Comprado + «Ocultar comprados» | La fila se retira con opacidad en `duration-base`; el foco pasa a la siguiente casilla; el conteo del grupo se actualiza |
| Pendiente de sincronizar | Sin indicador por fila: lo refleja el indicador global (5.21) |
| Deshabilitado | No aplica (marcar funciona sin conexión) |

| Estado del grupo y de la lista | Especificación |
|---|---|
| Grupo completo | El conteo pasa a «Completo» con icono `check` en `success-fg`; con «Ocultar comprados» activo, el grupo se pliega a su encabezado |
| Lista completa | Estado vacío «¡Todo comprado!» (5.18) sobre la lista |
| Cargando | Esqueleto: 2 grupos con 4 filas cada uno |
| Vacío (plan sin ingredientes) | «Este plan no tiene ingredientes que comprar.» |
| Error al generar PDF | Toast de error: «No se pudo crear el PDF. Inténtalo de nuevo.» |

Región viva al marcar: no se anuncia nada adicional (la casilla ya anuncia su estado); al completar la lista se anuncia «Lista completa».

### 6.5 Lista imprimible y PDF

Un solo diseño para `window.print()` (hoja `@media print`) y para el PDF generado en cliente (D-12). Blanco y negro, pensada para tachar a mano.

| Propiedad | Especificación |
|---|---|
| Papel | Carta (216 × 279 mm) por omisión en es-MX; debe verse bien también en A4. `@page { size: auto; margin: 15mm; }`. En el PDF: 612 × 792 pt con márgenes de 43 pt |
| Colores | Texto `#000000` sobre blanco (21.00:1); texto secundario `#444444` (9.73:1); líneas `#000000` de 0.75 pt. Sin fondos de color, sin sombras, sin fotos |
| Tipografía | Títulos en Fraunces 600; texto en Figtree. Tamaños en puntos: nombre del plan 18 pt · fechas 11 pt · tienda 13 pt · artículo 11 pt (interlineado 16 pt) · recetas de origen 8.5 pt · pie 8 pt |
| Encabezado (solo primera página) | Línea 1: nombre del plan (si el plan no tiene nombre: «Plan del 6 al 12 de septiembre de 2026»). Línea 2: «Lista de compras · Sep 6, 2026 – Sep 12, 2026». Línea de 0.75 pt debajo, 12 pt de margen |
| Cuerpo | **Dos columnas** en carta/A4 vertical (`column-count: 2; column-gap: 10mm`); una columna si el ancho útil es menor de 150 mm |
| Grupo de tienda | Título de tienda en 600 con línea inferior de 0.5 pt; `break-after: avoid` en el título; «Sin asignar» al final |
| Artículo | **Casilla vacía**: cuadrado de 4 mm (11 pt) con borde negro de 0.75 pt, sin relleno, alineado a la primera línea · 3 mm de separación · «**2 kg** de pollo» · debajo, en 8.5 pt `#444444`: «Para: Tacos de pollo, Caldo tlalpeño». `break-inside: avoid` por artículo; 6 pt entre artículos |
| Artículos ya comprados | Se imprimen igual, con la casilla **vacía** (requisito: casillas para marcar). Ver duda Q-D4 |
| Pie (todas las páginas) | Izquierda: «Despensa · generado el 7 dic 2026». Derecha: «Página 1 de 2» |
| Oculto al imprimir | Navegación, indicador de sincronización, botones, casillas interactivas (se sustituyen por los cuadrados), toasts, tira de días |
| Enlaces | Las recetas de origen se imprimen como texto, sin subrayado y sin URL |

Notas de implementación para el PDF: debe contener texto real (seleccionable y accesible), no una imagen de la lista; título del documento = nombre del plan; idioma `es-MX`. Las casillas se dibujan como rectángulos vectoriales. Si la librería de PDF no admite fuentes variables, se incrustan cortes estáticos de Figtree (Regular y SemiBold) y Fraunces (SemiBold), bajo la misma licencia OFL; como último recurso se usa Helvetica estándar, que cubre los caracteres del español.

### 6.6 Filtros de recetas (Recetas y Buscar)

Seis filtros: nombre, tipo de comida, raciones, duración, dificultad y costo.

| Ancho | Diseño |
|---|---|
| < 768 px | Campo de búsqueda por nombre (5.2 con icono `search` y botón `x` para limpiar) a ancho completo + botón secundario «Filtros» (icono `sliders-horizontal`) con contador en insignia cuando hay filtros activos («Filtros · 2»). El botón abre un diálogo en hoja inferior (5.14) con: Tipo de comida (chips 5.9), Raciones (selector 5.4), Duración máxima (control segmentado: «Hasta 30 min», «Hasta 1 h», «Más de 1 h»), Dificultad (segmentado), Costo (segmentado). Acciones: «Ver recetas» (primario) y «Quitar filtros» (fantasma) |
| ≥ 768 px | Búsqueda por nombre (320 px) y, en la misma franja, los cinco filtros como botones-desplegable (RAC `MenuTrigger`/`Popover`) con su valor actual; se envuelven en dos líneas si no caben |
| Ambos | Bajo la franja, los filtros activos como chips removibles (5.9) + enlace «Quitar filtros». Sobre la rejilla, el conteo de resultados en una región viva cortés: «24 recetas» |

En Recetas (datos locales) los filtros aplican al instante. En Buscar (remoto) la búsqueda por nombre se envía 400 ms después de dejar de escribir o al pulsar Enter, y los demás filtros al cambiar; mientras llegan resultados se muestran esqueletos.

---

## 7. Reglas de accesibilidad para el frontend (WCAG 2.2 AA)

### 7.1 Foco visible y no tapado (2.4.7, 2.4.11)

- Un solo estilo de foco global (sección 4): contorno de 2 px `focus` con separación de 2 px; `focus-inverse` sobre fondos oscuros mediante `data-focus-inverse`. **Prohibido** `outline: none` sin sustituto equivalente.
- Se usa `:focus-visible` / `data-focus-visible`; los campos de texto muestran foco siempre.
- Nada fijo o pegajoso puede tapar el elemento enfocado: `scroll-padding-top` / `scroll-padding-bottom` según 3.7, más la altura de la tira de días en la vista del plan. Al enfocar un elemento por código se usa `scrollIntoView({ block: 'nearest' })`.
- Toasts: se colocan sobre la barra inferior y nunca sobre el elemento que tiene el foco; si coincidieran, el toast se desplaza hacia arriba.
- Orden de foco = orden visual = orden del DOM. No se usa `tabindex` positivo.
- Al cerrar un diálogo, popover o menú, el foco regresa a quien lo abrió. Al eliminar un elemento de una lista, el foco pasa al siguiente (o anterior, o al botón de crear); nunca se pierde en `<body>`.
- Al cambiar de ruta, el foco pasa al h1 de la nueva pantalla (`tabindex="-1"`) y se actualiza `document.title` («Recetas · Despensa»).

### 7.2 Tamaño de objetivos (2.5.8)

- Objetivo estándar: **44 × 44 px**. Excepciones admitidas: botones de 36 px en la tabla del plan de escritorio y botones `sm`, siempre con 8 px de separación; enlaces dentro de texto.
- Mínimo absoluto: 24 × 24 px o separación equivalente (círculo de 24 px sin solaparse con otro objetivo).
- Cuando lo visible es menor que 44 px (casilla de 24 px, píldora de 32 px, `x` de un chip), el área pulsable se amplía con relleno o con un pseudo-elemento.
- Entre objetivos contiguos, 8 px (4 px solo entre botones de 44 px de una misma barra de acciones).

### 7.3 Alternativa a arrastrar (2.5.7)

- Reordenar pasos e ingredientes: botones «Subir» y «Bajar» siempre presentes. El arrastre es opcional y nunca la única vía.
- Cargar imagen: «Elegir archivo» y «Tomar foto» siempre presentes; soltar un archivo es opcional.
- Tira de días y cualquier fila con desplazamiento horizontal: botones anterior/siguiente.
- No hay gestos de deslizar para eliminar ni para marcar; ninguna función depende de gestos multipunto o de trayectoria (2.5.1).

### 7.4 Zoom, reflujo y espaciado de texto (1.4.4, 1.4.10, 1.4.12)

- Tamaños de fuente en `rem`; contenedores de texto sin alto fijo (`min-height` en lugar de `height`). La tarjeta de receta usa `aspect-ratio`, que cede si el contenido necesita más alto.
- A 200 % de zoom y a 320 px de ancho no hay desplazamiento horizontal ni contenido recortado, salvo la tabla del plan (contenido bidimensional, exento), que a esos anchos ya se presenta como agenda.
- La barra inferior conserva icono y texto a 320 px. No se bloquea el zoom del navegador ni del WebView.
- El diseño soporta los ajustes de espaciado de 1.4.12 (interlineado 1.5, párrafos 2×, letras 0.12em, palabras 0.16em) sin pérdida de contenido: nada de `overflow: hidden` en contenedores de texto de alto fijo.
- El contenido que aparece con hover o foco (tooltips) se puede descartar con Escape, permite pasar el puntero por encima y no desaparece solo (1.4.13). Ninguna información esencial vive solo en un tooltip.
- Orientación: todo funciona en vertical y horizontal (1.3.4).

### 7.5 Formularios y errores (1.3.1, 1.3.5, 3.3.1, 3.3.2, 3.3.3, 3.3.7, 3.3.8, 4.1.2)

- Todo campo tiene etiqueta visible asociada. Grupos (chips, segmentado, duración) en `fieldset`/`legend` o `role="group"` con `aria-labelledby`.
- Los errores se identifican con **texto + icono + borde**, nunca solo con color; el mensaje dice cómo corregir. Se asocian al campo con `aria-describedby` y `aria-invalid="true"` (RAC `FieldError` lo hace).
- Momento de validar: al salir del campo (no en cada tecla) y al enviar. Al enviar con errores: resumen de errores al inicio (5.16) con foco, y enlaces a cada campo.
- Los errores no borran lo que el usuario escribió.
- `autocomplete` correcto en registro e inicio de sesión (`email`, `current-password`, `new-password`, `name`); se permite pegar y usar gestores de contraseñas; botón «Mostrar contraseña»; sin retos cognitivos (3.3.8).
- No se vuelve a pedir un dato ya capturado en el mismo flujo (3.3.7).
- Acciones destructivas: confirmación (5.14) o deshacer (toast).
- Nombre, rol y estado correctos: se usan las primitivas de RAC y HTML nativo; no se construyen controles con `div` y `onClick`.

### 7.6 Regiones vivas (4.1.3)

| Qué | Cómo | Texto de ejemplo |
|---|---|---|
| Toast de éxito, información, advertencia | `role="status"` (cortés) | «Receta guardada» |
| Toast de error | `role="alert"` (asertivo) | «No se pudo guardar la foto» |
| Cambio significativo de sincronización | Una región `aria-live="polite"` global | «Sin conexión. Tus cambios se guardan en este dispositivo.» · «Conexión recuperada. Todo sincronizado.» · «2 conflictos por revisar» |
| Resultados de búsqueda o filtro | Región cortés junto al conteo | «24 recetas» · «No hay recetas con esos filtros» |
| Cargar más | Cortés | «Se cargaron 18 recetas más» |
| Reordenar paso | Cortés | «Paso movido a la posición 2 de 5» |
| Regenerar una receta del plan | Cortés | «Comida del lunes: ahora es Tacos de pollo» |
| Carga en curso | `aria-busy="true"` en el contenedor + texto oculto | «Cargando recetas…» |

Las regiones vivas existen en el DOM desde el inicio (vacías) y solo cambia su texto. No se anuncia el mismo mensaje dos veces seguidas ni los ciclos rutinarios de sincronización.

### 7.7 El color nunca es la única señal (1.4.1, 1.4.11)

| Información | Señales además del color |
|---|---|
| Destino activo en navegación | Pastilla de fondo + peso 700 + `aria-current="page"` |
| Chip o segmento seleccionado | Icono `check` + borde de 2 px + peso 600 |
| Error en campo | Icono + mensaje + borde de 2 px (el de reposo es de 1 px) |
| Artículo comprado | Casilla marcada + texto tachado |
| Estado de sincronización | Icono distinto por estado + texto |
| Pública / privada | Icono + palabra |
| Tipo de plan | Palabra + icono |
| Dificultad / costo | Número de barras o signos + texto accesible |
| Enlaces dentro de texto | Subrayado |
| Plan en curso | Insignia con texto «En curso» |

### 7.8 Estructura, imágenes y medios

- Una sola `h1` por pantalla; jerarquía sin saltos. Regiones: `header`, `nav` (con `aria-label="Principal"`), `main` (con `id` para el enlace de salto), y `aside`/`footer` solo si existen.
- `lang="es-MX"` en `<html>`.
- Fotos de recetas: `alt=""` cuando el nombre está al lado o encima (tarjetas, miniaturas); en el detalle de la receta, `alt="Foto de {nombre}"`.
- Iconos decorativos `aria-hidden`; botones de solo icono con `aria-label` específico («Eliminar paso 3», no solo «Eliminar»).
- Listas reales (`ul`/`ol`) para rejillas de tarjetas, pasos, artículos.
- Fechas en `<time datetime>`; el texto accesible de una fecha abreviada es la fecha completa («6 de septiembre de 2026»).
- Sin sesiones que caduquen con pérdida de datos: si el token expira, lo capturado se conserva en local.

### 7.9 Verificación

Cada componente de `components/ui` se revisa con: teclado completo, lector de pantalla (TalkBack en Android, VoiceOver o NVDA en web), zoom al 200 %, ancho de 320 px, `prefers-reduced-motion`, y `@axe-core/playwright` sin infracciones. Si se cambia cualquier color de este documento, se vuelve a ejecutar el cálculo de contraste antes de aceptar el cambio.

---

## 8. Voz y microtextos

### 8.1 Voz

| Rasgo | Cómo se escribe |
|---|---|
| Cercana | De **tú**. Español de México: «súper», «jitomate», «correo», «foto». Como alguien de casa que ayuda en la cocina. |
| Breve | Una idea por frase. Títulos de menos de 8 palabras. Sin «por favor» en cada línea ni relleno. |
| Clara | Verbos concretos en los botones («Guardar receta», «Eliminar plan»), nunca «Aceptar», «OK», «Sí» / «No». El botón dice lo que va a pasar. |
| Tranquila | Sin culpa ni alarma. La app asume la responsabilidad («No pudimos…»), nunca «Error fatal», «Operación inválida» ni «Has introducido…». |
| Sobria | Sin emojis en la interfaz. Signos de admiración solo en logros («¡Todo comprado!»), con apertura y cierre. Nada de «¡Ups!» ni «¡Oh, no!». |

Convenciones:
- Mayúscula solo en la primera palabra y en nombres propios («Crear receta», no «Crear Receta»).
- Botones y títulos sin punto final; frases completas con punto.
- Comillas angulares « » al citar lo que escribió el usuario.
- Números con cifras («3 cambios pendientes»); plurales correctos («1 cambio pendiente», «2 cambios pendientes»), nunca «cambio(s)».
- Sin jerga técnica: «sin conexión» (no «offline»), «sincronizar» (no «sync»), «versión» (no «registro» ni «entidad»), «este dispositivo» (no «almacenamiento local»).
- Duraciones: «45 min», «1 h 30 min». Cantidades: «1 1/2 tazas», «2 kg».
- Términos fijos: receta, plan, lista de compras, tienda, tipo de comida, raciones, pública / privada, guardar (una receta de otra persona), quitar (de guardadas), eliminar (algo propio).

### 8.2 Estados vacíos

Fórmula: **qué hay aquí** (título) + **qué puedes hacer** (una frase) + **una acción**. Los textos concretos de cada pantalla están en 5.18.

| En lugar de | Escribe |
|---|---|
| «No hay datos» | «Tu recetario está vacío» |
| «0 resultados» | «Ninguna receta coincide. Prueba con menos filtros.» |
| «Sin conexión a internet. Función no disponible.» | «Buscar necesita conexión. Tus recetas y planes siguen disponibles.» |

### 8.3 Errores

Fórmula: **qué pasó** + **qué pasa con tus datos** (si aplica) + **qué puedes hacer**. Nunca se muestran códigos, nombres de campos técnicos ni trazas.

| Situación | Texto |
|---|---|
| Campo obligatorio | «Escribe el nombre de la receta.» |
| Formato de cantidad | «Escribe una cantidad como 2, 1/2 o 1 1/2.» |
| Sin tipos de comida | «Elige al menos un tipo de comida.» |
| Rango de fechas | «La fecha final no puede ser anterior a la inicial.» |
| Plan demasiado largo | «Un plan puede durar como máximo 31 días.» |
| Imagen muy pesada | «La foto pesa más de 5 MB. Elige una más ligera.» |
| Tipo de archivo | «Ese archivo no es una imagen JPG, PNG o WebP.» |
| Inicio de sesión | «El correo o la contraseña no coinciden. Revísalos e inténtalo de nuevo.» |
| Fallo de sincronización | «No pudimos enviar tus cambios. Siguen guardados en este dispositivo.» + «Reintentar» |
| Conflicto | «Esta receta cambió en otro dispositivo. Elige qué versión conservar.» |
| Buscar falló | «No pudimos cargar las recetas. Revisa tu conexión e inténtalo de nuevo.» + «Reintentar» |
| Receta que ya no existe | «Esta receta ya no está disponible. Puede que su autor la haya eliminado o hecho privada.» |
| Demasiados intentos | «Demasiados intentos seguidos. Espera un minuto y vuelve a probar.» |
| Error inesperado | «Algo salió mal de nuestro lado. Tus datos están a salvo; inténtalo de nuevo en un momento.» |
| Resumen de formulario | «Revisa 3 campos» (título) + lista de enlaces a cada campo |

### 8.4 Confirmaciones destructivas

Fórmula: **título en pregunta que nombra el objeto** + **consecuencia concreta, incluyendo lo que NO se pierde** + **botón con verbo y objeto** + «Cancelar».

| Acción | Título | Cuerpo | Botón |
|---|---|---|---|
| Eliminar plan | «¿Eliminar el plan del 6 al 12 de septiembre?» | «Se borrarán sus comidas y su lista de compras. Tus recetas no se tocan.» | «Eliminar plan» |
| Eliminar receta propia | «¿Eliminar «Tacos de pollo»?» | «Se borrará de tu recetario y dejará de aparecer en Buscar. Los planes que ya la usan la mostrarán como no disponible.» | «Eliminar receta» |
| Quitar receta guardada | «¿Quitar «Mole de olla» de tus guardadas?» | «Ya no aparecerá en tus recetas ni en planes nuevos. La receta original no se elimina.» | «Quitar de guardadas» |
| Regenerar todo el plan | «¿Generar todo el plan de nuevo?» | «Se reemplazarán todas las recetas, también las que elegiste a mano.» | «Generar de nuevo» |
| Salir de un formulario con cambios | «¿Salir sin guardar?» | «Perderás los cambios de esta receta.» | «Salir sin guardar» · cancelar: «Seguir editando» |
| Cerrar sesión con pendientes | «¿Cerrar sesión con 3 cambios sin enviar?» | «Esos cambios solo están en este dispositivo y se perderán al cerrar sesión. Conéctate a internet para enviarlos antes.» | «Cerrar sesión y perder cambios» · cancelar: «Seguir conectado» |
| Cerrar sesión sin pendientes | «¿Cerrar sesión?» | «Se borrarán de este dispositivo tus recetas y planes descargados. Seguirán en tu cuenta.» | «Cerrar sesión» |

Acciones pequeñas y reversibles (eliminar un paso, quitar un ingrediente, quitar la foto, marcar un artículo) **no** piden confirmación: se ejecutan y ofrecen «Deshacer» en un toast.

### 8.5 Confirmaciones de éxito y estados de progreso

| Momento | Texto |
|---|---|
| Guardar receta | «Receta guardada» |
| Guardar sin conexión | «Receta guardada en este dispositivo. Se enviará al reconectar.» |
| Guardar receta de otra persona | «Guardada en tus recetas» |
| Aceptar plan | «Plan creado. Tu lista de compras está lista.» |
| Eliminar con deshacer | «Paso eliminado» + «Deshacer» |
| Botones en curso | «Guardando…», «Eliminando…», «Generando plan…», «Creando PDF…» |
| Permiso de notificaciones (pantalla previa) | Título: «¿Te avisamos cuando toque cocinar o comprar?» · Texto: «Solo recordatorios de tus planes. Puedes apagarlos cuando quieras.» · Botones: «Activar recordatorios» / «Ahora no» |

---

## 9. Mapa de componentes y primitivas

| Componente | Primitiva de RAC / HTML |
|---|---|
| Botón, botón de icono | `Button`, `Link` |
| Campo de texto, área de texto, cantidad | `TextField` + `Input` / `TextArea` |
| Selector | `Select` + `Popover` + `ListBox` |
| Combobox con valor libre | `ComboBox` (`allowsCustomValue`) |
| Duración | `NumberField` × 2 en `fieldset` |
| Fecha | `<input type="date">` nativo |
| Casilla, chips | `Checkbox`, `CheckboxGroup` |
| Radio, segmentado | `RadioGroup` + `Radio` |
| Cargador de imagen | `DropZone` + `FileTrigger` (+ `platform/` para cámara) |
| Lista de pasos | `<ol>` + `Button`; arrastre opcional con las utilidades de arrastre de RAC |
| Diálogo, confirmación | `ModalOverlay` + `Modal` + `Dialog` (`role="alertdialog"`) |
| Popover, menú, tooltip | `Popover`, `Menu`, `Tooltip` |
| Toast | Toast de RAC |
| Secciones plegables del plan | `Disclosure` |
| Tabla del plan | `<table>` nativa |
| Barras de navegación | `<nav>` + `Link` |

---

## 10. Dudas abiertas

Decisiones que corresponden a la dueña o dueño del producto. Mientras no se resuelvan, vale la opción marcada como «propuesta».

| Id | Duda | Propuesta | Alternativa |
|---|---|---|---|
| Q-D1 | **Navegación en web angosta (< 768 px)**. El requerimiento dice «navbar fijo en la parte superior» para web sin distinguir tamaños (ver D-13 y Q-06 de arquitectura). | Barra inferior también en web angosta, igual que en Android. | Navbar superior con cinco destinos de icono + texto en dos líneas (ocupa más alto y queda lejos del pulgar). |
| Q-D2 | **Formato de fecha**. El ejemplo del requerimiento es «Sep 6, 2026» (orden mes-día, como en inglés). | Respetarlo tal cual en las tarjetas de plan, con el mes abreviado en español («Ene 12, 2027»). | Formato habitual en México: «6 sep 2026». |
| Q-D3 | **Nombre del primer destino**. El requerimiento lo llama «Home» y el resto de la interfaz está en español. | Mantener «Home», como está escrito. | «Inicio». |
| Q-D4 | **Artículos ya comprados en el PDF**. El requerimiento pide «casillas para marcar compras». | Imprimir todos los artículos con la casilla vacía. | Imprimir solo los que faltan, u ofrecer ambas opciones al generar. |
| Q-D5 | **Tema oscuro**. No está en el requerimiento. | Tokens preparados (2.4), sin selector en la primera versión. | Activarlo siguiendo la preferencia del sistema una vez validadas las pantallas. |
| Q-D6 | **Nombres de los tipos de plan** para la insignia. | Resuelta: el contrato define tres tipos, Día (`day`), Semana (`week`) y Personalizado (`custom`); ver DATABASE.md. No hay tipo «Mes». | — |
| Q-D7 | **Datos extra en la tarjeta de plan** (número de días y comidas, avance de compras). El requerimiento solo pide fechas, tipo y eliminar. | Mostrarlos: se calculan en local y ayudan a distinguir planes. | Quitarlos y dejar solo lo pedido. |
| Q-D8 | **Marca**. No existe logotipo. | Marca tipográfica «Despensa» en Fraunces 600 sobre `primary-active`; icono de la app: inicial «D» en Fraunces blanca sobre `primary`. | Encargar un logotipo. |
