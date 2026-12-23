# Flujos de usuario y navegación

Estado: **propuesta, pendiente de aprobación**. Las reglas marcadas con ⚠️ dependen de una duda abierta en [PROJECT_OVERVIEW.md](PROJECT_OVERVIEW.md#dudas-que-necesitan-aprobación).

## 1. Mapa de navegación

```mermaid
flowchart TB
  subgraph Publico["Sin sesión"]
    Login["/login"]
    Registro["/registro"]
    Recuperar["/recuperar"]
    Restablecer["/restablecer?code="]
    Login <--> Registro
    Login --> Recuperar
    Recuperar -. correo .-> Restablecer --> Login
  end

  Enlace["Enlace compartido<br/>/compartida/?t="] -. sin sesión .-> Login
  Login -. regresa .-> Compartida

  Login --> Carga["Descarga inicial de datos"] --> Home

  subgraph App["Con sesión · navegación principal"]
    Home["Home /"]
    Recetas["Recetas /recetas"]
    Despensa["Despensa /despensa"]
    Buscar["Buscar /buscar"]
    Cuenta["Cuenta /cuenta"]
  end

  Home --> PlanDetalle
  Recetas --> RecetaNueva["/recetas/nueva"]
  Recetas --> RecetaDetalle["/recetas/ver?id="]
  RecetaDetalle --> RecetaEditar["/recetas/editar?id="]
  Despensa --> PlanNuevo["/despensa/nuevo<br/>configurar → revisar → aceptar"]
  Despensa --> PlanDetalle["/despensa/plan?id=<br/>pestañas: Plan · Compras"]
  PlanNuevo --> PlanDetalle
  PlanDetalle --> RecetaDetalle
  Buscar --> RecetaPublica["/recetas/ver/?id=…&from=buscar"]
  Cuenta --> Tiendas["/cuenta/tiendas"]
  Cuenta --> Sync["/cuenta/sincronizacion<br/>pendientes y conflictos"]
  Despensa --> Compartida["/compartida/?t=<br/>solo la lista, sin navegación"]
```

Navegación principal, en este orden, con icono y texto: **Home, Recetas, Despensa, Buscar, Cuenta**. Barra inferior en Android y navbar superior en web (decisión D-13). El indicador de sincronización es visible en todas las pantallas con sesión.

Todas las rutas con sesión redirigen a `/login` si no hay sesión, y `/login` redirige a Home si la hay. Tras iniciar sesión se vuelve a la ruta que se intentó abrir.

## 2. Autenticación

| Pantalla | Campos | Reglas |
|---|---|---|
| Login | Usuario o correo, contraseña | Error genérico si falla. Requiere conexión; sin red se explica por qué no se puede entrar |
| Crear cuenta | Nombre de usuario, correo, contraseña, confirmar contraseña | Validación en vivo; el servidor confirma unicidad |
| Recuperar contraseña | Correo | Siempre responde "Si el correo existe, te enviamos un enlace" |
| Restablecer contraseña | Nueva contraseña, confirmación | Llega desde el enlace del correo. En Android el enlace abre la versión web (ver ANDROID_STRATEGY) |

Los campos de contraseña permiten pegar y gestores de contraseñas, y tienen botón para mostrar u ocultar.

## 3. Home

- Lista los planes vigentes y futuros (fecha de fin igual o posterior a hoy), del más próximo al más lejano. ⚠️ (duda Q-07: diferencia entre Home y Despensa)
- Cada tarjeta: nombre, fecha de inicio ("Sep 6, 2026"), fecha de fin si el plan dura más de un día, indicador de tipo (Día, Semana, Personalizado) e icono de eliminar.
- Tocar la tarjeta abre el detalle del plan.
- Eliminar pide confirmación: "¿Eliminar el plan «…»? También se eliminará su lista de compras."
- Vacío: mensaje e invitación "Crear mi primer plan", que lleva a `/despensa/nuevo`. Si además no hay recetas, la invitación es a crear una receta primero.

## 4. Recetas

### Listado

- Botón "Nueva receta".
- Filtros: nombre, tipo de comida, raciones, duración, dificultad y costo. Se aplican al instante sobre la base local.
- **Sin filtros:** seis recetas al azar del usuario, fijas durante el día (ver OFFLINE_STRATEGY §10), y un control "Ver todas". ⚠️ (duda Q-08: si las seis incluyen recetas guardadas y cómo se llega al listado completo)
- **Con filtros o "Ver todas":** todas las coincidencias. Las copias de recetas de otras personas son recetas propias; su tarjeta dice "Receta de @autor".
- Tarjeta cuadrada: foto de fondo, overlay oscuro y nombre centrado en blanco; diseño alternativo si no hay foto.
- Vacío sin recetas: invitación a crear la primera o a explorar Buscar. Vacío por filtros: "Ninguna receta coincide" con botón para limpiar filtros.

### Detalle

Muestra información general, ingredientes (cantidad, unidad, nombre y tienda si tiene), preparación numerada e imagen.

Si la receta tiene video, después de la preparación aparece **Ver video**: abre un diálogo con el reproductor de YouTube (`youtube-nocookie.com`, con su botón de pantalla completa) y el enlace "Abrir en YouTube". Cerrar (botón, Esc o fuera del diálogo) detiene el video y regresa a la receta en el mismo lugar, con el foco en "Ver video". Sin conexión, el diálogo explica que el video necesita internet. Se ve también en recetas públicas de otras personas y las copias conservan el video.

| Tipo de receta | Acciones |
|---|---|
| Propia | Editar, Eliminar (con confirmación) |
| Copia de una receta ajena | Las mismas que una propia (es del usuario). Muestra "Receta de @autor" y, con conexión, "Ver receta original" |

### Compartir receta (22 dic 2026)

- En el detalle de una receta propia (incluidas copias), **Compartir receta** abre "Compartir receta": "Crear enlace", el enlace en un campo de solo lectura, "Compartir por WhatsApp", "Copiar enlace", "Compartir…" si el sistema lo ofrece y "Dejar de compartir" (con confirmación). Se puede compartir una receta privada: solo la ve quien tenga el enlace y no aparece en Buscar. Requiere conexión; el detalle muestra "Compartida por enlace" mientras el enlace exista.
- **`/receta-compartida/?t=`** se ve sin cuenta: la receta completa sin "Dónde comprar", "Receta de @autor" y **Guardar en mis recetas**. Sin sesión, ese botón lleva a iniciar sesión o crear cuenta y regresa a la receta; con sesión guarda una copia (como desde Buscar) y aparece "Ver mi copia". El dueño ve "Esta es tu receta". Un enlace anulado o una receta eliminada muestra "Este enlace ya no está disponible"; las copias ya guardadas se conservan.

### Crear y editar

Un solo formulario para ambos casos.

1. **Información general:** nombre, estatus (Privado por defecto), raciones, tipos de comida (selección múltiple, mínimo uno), duración (horas y minutos), dificultad, costo.
2. **Imagen:** arrastrar y soltar, elegir archivo o tomar foto; reemplazar y eliminar. Se redimensiona en el dispositivo antes de subir.
3. **Ingredientes** (mínimo uno). Cada fila: nombre (autocompletado del catálogo; acepta un nombre nuevo), cantidad, unidad (autocompletado; acepta una nueva) y dónde comprar (autocompletado de las tiendas del usuario; opcional; permite crear una tienda nueva ahí mismo).
4. **Preparación** (mínimo un paso). Agregar, editar, eliminar y reordenar pasos con botones subir y bajar; arrastrar es un extra.
5. **Video** (opcional, 15 dic 2026). "Enlace de YouTube": acepta youtube.com/watch, youtu.be, shorts, embed y live; al salir del campo se muestra en su forma completa (`https://www.youtube.com/watch?v=…`). Un enlace que no es de YouTube se marca en el campo. "Quitar video" lo vacía.

Reglas:
- La cantidad acepta `1`, `1/2`, `1.5`, `3`, `5 2/3`, `1 1/4`. Una cantidad inválida, cero o negativa muestra el error en el campo.
- Al guardar con errores, el foco va al primer campo inválido y hay un resumen de errores.
- Salir con cambios sin guardar pide confirmación.
- Guardar funciona sin conexión; la receta aparece de inmediato con la marca "pendiente de sincronizar".
- Cambiar una receta de Pública a Privada advierte que ya no aparecerá en Buscar; quienes guardaron una copia la conservan.

## 5. Despensa

### Listado

Todos los planes guardados, incluidos los pasados, ordenados por fecha de inicio. Botón "Nuevo plan". ⚠️ (duda Q-07)

### Nuevo plan

**Paso 1 · Configurar**

| Campo | Regla |
|---|---|
| Tipo de planificación | Un día · Una semana · Rango personalizado (máximo 31 días) |
| Fecha de inicio | Selector de fecha. En rango personalizado también fecha de fin |
| Tipos de comida | Selección múltiple, mínimo uno |
| Duración (opcional) | Desde y hasta |
| Dificultad (opcional) | Fácil, Intermedio, Difícil; selección múltiple |
| Costo (opcional) | $ Económico, $$ Medio, $$$ Alto; selección múltiple (duda Q-10) |

**Paso 2 · Generar**

- Se buscan recetas solo entre las del usuario, copias incluidas. Nunca otras.
- Para cada espacio (día × tipo de comida) se elige al azar una receta de ese tipo de comida que cumpla los filtros.
- Una receta no se repite dentro del plan mientras haya suficientes. Una receta con varios tipos de comida cuenta una sola vez.
- Una receta sin duración, dificultad o costo queda fuera cuando se filtra por ese dato.
- **Si no alcanzan:** se informa cuántas faltan y para qué tipos de comida, con dos opciones: "Continuar con repeticiones" o "Modificar filtros".
- **Si un tipo de comida no tiene ninguna receta:** sus espacios quedan vacíos y se indica; se pueden llenar a mano.

**Paso 3 · Revisar**

- Cuadrícula de días por tipos de comida. En pantallas angostas, un día por bloque con sus comidas en lista.
- Cada espacio tiene dos acciones: **Buscar una receta específica** (buscador sobre las recetas disponibles, sin restricción de filtros) y **Generar otra al azar** (solo para ese espacio, respetando filtros y evitando repetir).
- Cambiar un espacio no altera los demás.
- El borrador se guarda en el dispositivo: si se cierra la app, se puede retomar.

**Paso 4 · Aceptar plan**

Guarda el plan, las recetas, fechas y comidas asignadas, genera la lista de compras y abre el detalle del plan. Funciona sin conexión.

### Detalle del plan

- **Plan:** fechas, configuración usada y tabla de recetas; cada receta abre su detalle. Se puede cambiar la receta de un espacio con las mismas dos acciones; al hacerlo, la lista de compras se regenera conservando lo ya marcado cuando el producto y su cantidad no cambian.
- **Compras:** la lista (siguiente sección).
- Eliminar plan, con confirmación.

### Comidas por día y validación de despensa (13 dic 2026)

- **Comidas por día.** En la revisión del plan nuevo y en la pestaña Plan del detalle, cada día tiene "Agregar comida" para sumar un tipo de comida que ese día no tenga (el espacio nuevo recibe una receta generada como los demás). Cada espacio tiene "Quitar", con deshacer en un aviso. Un tipo agregado pasa a los tipos del plan; uno que ya no está en ningún día sale. El último espacio del plan no se puede quitar. En un plan aceptado, agregar o quitar regenera la lista de compras.
- **Complemento (15 dic 2026).** Es el único tipo de comida que puede repetirse en un día, hasta 5. El generador pone uno por día si se elige en la configuración; "Agregar comida" sigue ofreciéndolo mientras el día tenga menos de 5. Con dos o más se numeran por orden ("Complemento 1", "Complemento 2"); quitar uno no renumera internamente (`seq`) y "Deshacer" lo regresa a su lugar.
- **Revisa tu despensa** (`/despensa/revisar/?id=`). Se abre al aceptar un plan y desde "Revisar despensa" en Compras. Muestra la lista por tienda: "No lo necesito" pasa un producto a "Ya lo tengo" (no se compra, no cuenta en el progreso ni sale en PDF o impresión) y "Volver a agregar" lo regresa. "Agregar a la lista" suma un producto que ninguna receta pide (ingrediente del catálogo o nuevo, cantidad, unidad y tienda opcional); aparece como "Agregado por ti" y se puede editar o eliminar. "Continuar a la lista de compras" lleva a la pestaña Compras.
- **Al regenerar la lista**, los productos agregados a mano se conservan intactos y "Ya lo tengo" se conserva por producto aunque cambie la cantidad.

## 6. Lista de compras

Reglas de generación:

1. Se toman todos los ingredientes de todas las recetas del plan; una receta asignada a tres comidas cuenta tres veces.
2. Se agrupan por **ingrediente + tienda + familia de unidades**.
3. Dentro de una familia convertible (masa, volumen, conteo) las cantidades se convierten y se suman; el total se muestra en la unidad más legible (1500 g → 1.5 kg).
4. Las unidades no convertibles solo se suman con la misma unidad. `500 g de pollo` y `2 piezas de pollo` son dos renglones.
5. El mismo ingrediente con tiendas distintas produce un renglón por tienda; sin tienda, o con tienda eliminada, va a **Sin asignar**.
6. Cada renglón conserva de qué recetas y comidas proviene.
7. Las cantidades son las de la receta tal cual, sin ajustar por número de personas. ⚠️ (duda Q-02)

Pantalla:
- Secciones por tienda en orden alfabético y "Sin asignar" al final.
- Cada producto: casilla, cantidad, unidad y nombre. Marcar y desmarcar funciona sin conexión.
- "Ver origen" muestra las recetas de donde sale el producto, con enlace a cada una.
- Progreso: "8 de 23 comprados".
- Cada producto marcado lleva una etiqueta con quién lo marcó ("@ana"; para lectores de pantalla, "marcado por ana").
- **Descargar PDF** e **Imprimir**. El PDF incluye nombre del plan, fechas, y por tienda: casilla vacía, cantidad, unidad e ingrediente.

### Compartir la lista (14 dic 2026)

- **Compartir lista** (en Compras, requiere conexión) abre "Compartir lista de compras": "Crear enlace", el enlace en un campo de solo lectura, "Compartir por WhatsApp" (`https://wa.me/?text=` con el nombre del plan, las fechas y el enlace), "Copiar enlace" y, si el sistema lo ofrece, "Compartir…". El diálogo avisa que quien lo reciba necesita una cuenta de Despensa y muestra "Compartida con: @ana y @luis".
- **`/compartida/?t=`** pide sesión: sin ella lleva a iniciar sesión o crear cuenta y regresa a la lista. Quien la abre queda como miembro. La página muestra solo la lista: nombre del plan, fechas, "Lista de {dueño}", el progreso, "Ocultar comprados" (como en Compras; el foco pasa al siguiente producto) y los productos por tienda con sus casillas y etiquetas. Sin PDF, imprimir, revisar despensa ni pestaña Plan. Se actualiza sola cada 30 segundos y al volver a la pestaña.
- Los miembros solo marcan y desmarcan; no cambian cantidades ni productos. Despensa muestra **Compartidas contigo** con las listas compartidas con el usuario (requiere conexión).
- **Dejar de compartir** (con confirmación) anula el enlace y saca a todos los miembros: el enlace muestra "Este enlace ya no está disponible". Compartir de nuevo crea un enlace nuevo.

## 7. Buscar

- Recetas públicas de todos los usuarios. Requiere conexión; sin red se muestra un estado explicativo y un acceso a Recetas.
- Mismos filtros que Recetas.
- Sin filtros: selección al azar que cambia como máximo una vez al día. Con filtros o texto: resultados actuales.
- 18 recetas por página, con "Cargar más".
- Tarjetas cuadradas como en Recetas.
- Detalle: información general, ingredientes, preparación, imagen y propietario. Botón **Guardar receta** (requiere conexión): crea una copia editable en Recetas, sin los valores de "Dónde comprar" y con la referencia al autor; luego aparece "Ver mi copia" y la tarjeta dice "Guardada". Las recetas propias que aparezcan se indican como tales y abren su detalle normal.
- La copia es independiente: queda disponible sin conexión, entra en los planes nuevos y no cambia si el autor edita, hace privada o elimina la original. Las recetas guardadas antes del 14 dic 2026 se convirtieron en copias.
- No hay ninguna acción de edición sobre recetas ajenas.

## 8. Cuenta

- Nombre de usuario y correo.
- **Mis tiendas:** agregar, editar y eliminar. Eliminar advierte: "Las recetas que usan esta tienda no se modifican; sus ingredientes quedarán sin lugar de compra asignado en listas nuevas."
- **Sincronización:** última sincronización, cambios pendientes, conflictos por resolver y "Sincronizar ahora".
- **Cerrar sesión**, con la advertencia de cambios pendientes si los hay.
- Sección "Configuración" preparada para opciones futuras (notificaciones).

## 9. Estados transversales

| Estado | Comportamiento |
|---|---|
| Carga | Esqueletos con la forma del contenido; nunca pantalla en blanco |
| Vacío | Mensaje, ilustración ligera y una acción |
| Error | Qué pasó, en lenguaje llano, y cómo reintentar |
| Sin conexión | La app sigue funcionando; solo Buscar y autenticación lo indican como bloqueo |
| Acción destructiva | Diálogo de confirmación que nombra lo que se elimina |
| Acción completada | Aviso breve, anunciado a lectores de pantalla |
