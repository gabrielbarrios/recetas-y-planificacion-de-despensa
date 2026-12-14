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
- **Con filtros o "Ver todas":** todas las coincidencias, propias y guardadas, con una marca que distingue las guardadas.
- Tarjeta cuadrada: foto de fondo, overlay oscuro y nombre centrado en blanco; diseño alternativo si no hay foto.
- Vacío sin recetas: invitación a crear la primera o a explorar Buscar. Vacío por filtros: "Ninguna receta coincide" con botón para limpiar filtros.

### Detalle

Muestra información general, ingredientes (cantidad, unidad, nombre y tienda si tiene), preparación numerada e imagen.

| Tipo de receta | Acciones |
|---|---|
| Propia | Editar, Eliminar (con confirmación) |
| Pública ajena guardada | Quitar de mis recetas guardadas (con confirmación). Muestra el nombre del propietario |
| Guardada que ya no está disponible | Solo el aviso y "Quitar de guardadas" |

### Crear y editar

Un solo formulario para ambos casos.

1. **Información general:** nombre, estatus (Privado por defecto), raciones, tipos de comida (selección múltiple, mínimo uno), duración (horas y minutos), dificultad, costo.
2. **Imagen:** arrastrar y soltar, elegir archivo o tomar foto; reemplazar y eliminar. Se redimensiona en el dispositivo antes de subir.
3. **Ingredientes** (mínimo uno). Cada fila: nombre (autocompletado del catálogo; acepta un nombre nuevo), cantidad, unidad (autocompletado; acepta una nueva) y dónde comprar (autocompletado de las tiendas del usuario; opcional; permite crear una tienda nueva ahí mismo).
4. **Preparación** (mínimo un paso). Agregar, editar, eliminar y reordenar pasos con botones subir y bajar; arrastrar es un extra.

Reglas:
- La cantidad acepta `1`, `1/2`, `1.5`, `3`, `5 2/3`, `1 1/4`. Una cantidad inválida, cero o negativa muestra el error en el campo.
- Al guardar con errores, el foco va al primer campo inválido y hay un resumen de errores.
- Salir con cambios sin guardar pide confirmación.
- Guardar funciona sin conexión; la receta aparece de inmediato con la marca "pendiente de sincronizar".
- Cambiar una receta de Pública a Privada advierte que quienes la guardaron dejarán de verla. ⚠️ (duda Q-05)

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

- Se buscan recetas entre las privadas del usuario, sus públicas y las públicas ajenas que tenga guardadas y disponibles. Nunca otras.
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
- **Descargar PDF** e **Imprimir**. El PDF incluye nombre del plan, fechas, y por tienda: casilla vacía, cantidad, unidad e ingrediente.

## 7. Buscar

- Recetas públicas de todos los usuarios. Requiere conexión; sin red se muestra un estado explicativo y un acceso a Recetas.
- Mismos filtros que Recetas.
- Sin filtros: selección al azar que cambia como máximo una vez al día. Con filtros o texto: resultados actuales.
- 18 recetas por página, con "Cargar más".
- Tarjetas cuadradas como en Recetas.
- Detalle: información general, ingredientes, preparación, imagen y propietario. Botón **Guardar receta** (o "Quitar de guardadas" si ya lo está). Las recetas propias que aparezcan se indican como tales y abren su detalle normal.
- Una receta guardada queda disponible sin conexión y entra en los planes nuevos.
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
