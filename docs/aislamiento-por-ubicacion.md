# Aislamiento por ubicación (0059)

Cada ubicación ve y gestiona su cartera de clientes y sus cotizaciones. La base de datos lo decide (RLS, disparadores y funciones); la pantalla solo lo refleja.

## Modelo (alternativa B, decidida por el propietario)

- El **cliente es único por empresa**: la empresa es dueña del registro (nombre, RTN, teléfono).
- La **cartera** (`clientes_ubicaciones`) asocia cada cliente a una o varias ubicaciones.
  - Guarda de dónde salió la asociación: `evidencia`, `alta`, `rtn`, `admin`, `venta_admin` o `saldo_inicial`.
  - Guarda también quién la hizo y cuándo.
  - Una asociación se desactiva con un motivo; nunca se borra.
- La **bitácora** (`cambios_de_cartera`) es inmutable.
  - Registra altas, asociaciones, desasociaciones, vinculaciones por RTN y búsquedas, también las fallidas.
  - No guarda el RTN buscado.
- El usuario solo identifica al responsable. **Reasignarlo de ubicación no traslada** clientes, facturas, cotizaciones, saldos ni operaciones: deja de verlos y los ve quien quede en esa ubicación.

## Matriz de acceso

| | Administrador | Contador | Vendedor (con ubicación) | Vendedor sin ubicación |
|---|---|---|---|---|
| Ver clientes | todos | todos (solo lectura) | los de su cartera | ninguno |
| Registrar cliente (`crear_cliente`) | sí, en la cartera que elija (o sin asignar) | no | sí, queda en su cartera | no (CU006) |
| Vincular por RTN exacto | — | no | sí, lo agrega a su cartera | no |
| Asociar o quitar de una cartera | sí (quitar exige motivo) | no | no | no |
| Vender a un cliente | cualquiera; lo asocia a esa ubicación (`venta_admin`) | no | solo de su cartera (LV004) | — |
| Pedido interubicación | — | — | el cliente debe ser de la cartera del destino (PI004); se identifica por RTN sin asociarlo | — |
| Precio especial general | ver y cambiar todos | ver todos | ver los de su cartera (referencia) | — |
| Precio especial de una ubicación | ver y cambiar en cualquier ubicación de la cartera del cliente | ver todos | ver y cambiar (con «Clientes») los de SU ubicación, para clientes de su cartera | — |
| Cotizaciones | todas; asigna la ubicación de las «no determinadas» | todas | las de su ubicación | ninguna (CU006 al crear) |
| Saldos iniciales | registra; el saldo asocia al cliente a la cartera de esa ubicación | como en la 0058 | como en la 0058 | — |

Sin cambios:

- Cuentas por Cobrar mantiene el alcance global del cobro administrativo.
- El vendedor con «Clientes» (PR #116) conserva la gestión de precios especiales, ahora en el de su ubicación.

## Precios especiales en dos niveles

| Nivel | Tabla | Vale en | Lo cambia |
|---|---|---|---|
| General del cliente | `precios_por_cliente` (sin cambios de estructura) | todas las ubicaciones de su cartera | solo el administrador |
| De una ubicación | `precios_por_ubicacion` (nueva) | solo esa ubicación | el administrador, o el vendedor con «Clientes» de esa ubicación |

- **Prioridad:** el de la ubicación que factura → el general → el del catálogo. Lo resuelve `precio_especial(empresa, cliente, producto, ubicación)`, que usan `precio_de_venta()` (ventas en línea y sin conexión) y `entregar_pedido()` (la ubicación que factura es el destino).
- **Ejemplo:** catálogo 100, general 90, Ruta 85, Bodega 88. La Ruta cobra 85, la Bodega 88 y la Store, sin precio propio, 90. Si la Ruta quita el suyo, vuelve a 90; si además se quita el general, a 100.
- **Guardado:** `guardar_precios_especiales(cliente, ubicación|null, precios)` reemplaza la lista de UN alcance en una transacción; los demás no cambian. Valida en el servidor: el general es solo del administrador; el vendedor solo en `ubicacion_del_usuario()`, activo, sin contraseña temporal y con el cliente en esa cartera (42501). Registra `actualizado_por`.
- **Lectura (RLS):** el administrador y el contador ven todos los de su empresa; el vendedor, los de su ubicación y de su cartera.
- **Reasignación:** el precio pertenece a la ubicación, no a quien lo puso; si su autor cambia de ubicación, el precio se queda.
- **Pedidos interubicación:** `buscar_cliente_por_rtn` devuelve al origen solo los precios efectivos en el destino (no las listas). El pedido conserva el precio acordado aunque el precio cambie después.
- **Facturas emitidas:** guardan su precio; cambiar o quitar un precio especial no las altera.
- **Datos existentes:** los precios de `precios_por_cliente` quedan como generales, sin duplicarse ni atribuirse a una ubicación. `precios_por_ubicacion` empieza vacía.
- **Aplicación anterior:** `guardar_precios_de_cliente(cliente, precios)` sigue existiendo para el administrador (cambia el general); a cualquier otro le responde 42501 «Actualiza la aplicación para cambiar los precios especiales de tu ubicación».
- **Sin conexión:** la copia guarda solo la cartera, el general y los de su propia ubicación (`traerTodosLosPrecios(ubicación)`). Si el precio cambió entre la copia y la sincronización, la venta va a conciliación (`precio-distinto`), como antes.

## Datos anteriores

La cartera inicial sale **solo de la evidencia**:

- la ubicación de cada venta (las de pedido cuentan para la ubicación que factura);
- la de cada pago que no sea la prima de un pedido;
- la de cada saldo inicial vigente.

Nunca se usa la ubicación actual de quien creó al cliente. Un cliente sin evidencia queda sin asignar: lo ven el administrador y el contador hasta que el administrador lo asigne.

En producción (lectura del 2026-12-10) son 7 pares de 4 clientes, todos con evidencia, y ninguno queda pendiente:

| Cliente | Ubicación | Evidencia | Desde |
|---|---|---|---|
| `0b5cf6b5` | Ruta local | ventas | 2026-12-06 |
| `6778ed18` | Lunacell Bodega | ventas | 2026-11-04 |
| `6778ed18` | Ruta local | pagos, ventas | 2026-11-14 |
| `6eac626a` | Lunacell Bodega | saldo inicial, ventas | 2026-11-17 |
| `6eac626a` | Ruta local | ventas | 2026-11-16 |
| `dd375671` | Lunacell Bodega | ventas | 2026-11-26 |
| `dd375671` | Ruta local | ventas | 2026-11-16 |

Las 10 cotizaciones existentes quedan en «ubicación no determinada». El creador no conserva acceso como excepción: si cambia de ubicación, deja de verlas.

## Facturas: nombre del emisor

`ventas.usuario_nombre` guarda el nombre del emisor al registrar la venta, y lo pone la base. Las facturas anteriores a la 0059 muestran el nombre actual del usuario marcado «(nombre actual)», porque el nombre histórico no existe.

## Frontend

- **Selector de ubicación** para el administrador en Historial, Clientes, Cotizaciones y Dashboard.
  - Muestra por defecto su propia ubicación; también ofrece «Todas las ubicaciones» y, en Cotizaciones, «Ubicación no determinada».
  - Los totales siguen al filtro.
- **Clientes:**
  - la columna «Ubicaciones»;
  - el botón «Agregar por RTN» para vendedores;
  - la cartera al crear (administrador);
  - la sección «Ubicaciones de la cartera» al editar.
- **POS de pedido:** «Cliente de la ubicación que factura (RTN)» identifica al cliente con sus precios especiales sin asociarlo.
- **Paginación** por `id` en clientes, ventas, cotizaciones, saldos iniciales y precios. PostgREST corta en 1000 filas.
- **Perfil reasignado (B3):** se revisa cada 2 minutos y al volver a la pestaña. Si cambia el alcance (ubicación, rol o permisos), se recargan clientes, ventas y cotizaciones sin esperar la renovación de la sesión.
- **Copia sin conexión:**
  - al cambiar de ubicación se descartan solo las copias del mismo usuario en otras ubicaciones;
  - no se borran la base IndexedDB ni las colas, ni las ventas pendientes;
  - una caché vieja nunca crea asociaciones: solo la base las crea, y una venta sin conexión con un cliente ajeno pasa a conciliación (LV004).
- **Actualización bloqueada** mientras hay un cliente o la configuración de la empresa sin guardar, o una anulación o devolución abierta.

## Orden de despliegue

El procedimiento completo está en `migraciones-0059-manual/LEEME.md`, fuera del repositorio.

Cloudflare Pages y Vercel publican `main` automáticamente: **no se fusiona antes de instalar**.

1. Verificar el HEAD del PR, CI, SonarCloud y las huellas de la 0059.
2. PASO 1 (`LISTO PARA INSTALAR`) y PASO 1B (`SIMULACIÓN CORRECTA`), en una ventana sin ventas.
3. PASO 2 (instalación).
4. PASOS 3, 4 y 5.
5. Fusionar el PR, solo si su HEAD es el verificado; la publicación es inmediata.
6. Actualizar las PWA (la actualización automática lleva las instaladas a la versión nueva).
7. Validación funcional y reanudación de operaciones.

Entre el PASO 2 y la publicación, la aplicación anterior:

- no puede dar de alta clientes;
- si vende a un cliente ajeno a esa ubicación, recibe LV004;
- el vendedor no puede cambiar precios especiales (42501 «Actualiza la aplicación…»); el administrador sigue cambiando el general;
- vende con el precio que decide el servidor; con precios por ubicación aún vacíos, es el mismo de antes.

Hay dos reversiones, ninguna destructiva:

- **A**, exacta, mientras la 0059 no se haya usado;
- **B**, que vuelve el acceso de antes y conserva la cartera, la bitácora y las columnas. Restaura `guardar_precios_de_cliente`, `precio_de_venta` y `entregar_pedido` exactas y deja `precios_por_ubicacion` intacta y sin uso (congelada): no se pierde ningún precio.

## Protección de la 0058

- La 0059 no toca el cobro, los reportes ni los saldos iniciales.
- Agrega un disparador `after insert` que asocia al cliente del saldo a la cartera de su ubicación.
- La prueba de migración y el PASO 2 comprueban que todas las demás funciones (todas salvo `guardar_precios_de_cliente`, `precio_de_venta` y `entregar_pedido`) y todos los datos quedan idénticos.

## Decisiones pendientes y deuda documentada

- **B1, movimientos de inventario (diferido).** `movimientos_inventario` se lee en toda la empresa (`empresa_id = empresa_del_usuario()`), y también sus vistas `productos_con_stock` y `stock_actual`.
  - No expone costos, precios ni clientes: solo producto, cantidad, tipo, ubicación y referencias.
  - Restringirlo por ubicación afecta traslados, pedidos y Kardex. Queda para una tarea aparte.
- **Secuencia de `cambios_de_cartera`.** Los privilegios por defecto de Supabase dan `USAGE` sobre las secuencias nuevas, como en las tablas con identidad de la 0026, la 0027, la 0044 y la 0045.
  - Lo único que permite es consumir números de id.
  - Revocarlo en todas a la vez es una tarea aparte.
