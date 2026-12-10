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
| Precios especiales | ver y cambiar todos | ver todos | ver y cambiar (con «Clientes») los de su cartera | — |
| Cotizaciones | todas; asigna la ubicación de las «no determinadas» | todas | las de su ubicación | ninguna (CU006 al crear) |
| Saldos iniciales | registra; el saldo asocia al cliente a la cartera de esa ubicación | como en la 0058 | como en la 0058 | — |

Sin cambios:

- Cuentas por Cobrar mantiene el alcance global del cobro administrativo.
- El permiso de PR #116 para que el vendedor con «Clientes» cambie precios especiales se conserva, ahora limitado a su cartera.
- Los precios siguen siendo por cliente, como decidió la 0057.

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

1. Fusionar el PR, sin publicar todavía. El frontend nuevo funciona con y sin la 0059, pero sin ella no puede registrar clientes.
2. PASO 1 (`LISTO PARA INSTALAR`) y PASO 1B (`SIMULACIÓN CORRECTA`), en una ventana sin ventas.
3. PASO 2 y, **enseguida**, publicar el frontend. En ese intervalo la versión anterior:
   - no puede dar de alta clientes;
   - si vende a un cliente ajeno a esa ubicación, recibe LV004.
4. PASOS 3, 4 y 5.

Hay dos reversiones, ninguna destructiva:

- **A**, exacta, mientras la 0059 no se haya usado;
- **B**, que vuelve el acceso de antes y conserva la cartera, la bitácora y las columnas.

## Protección de la 0058

- La 0059 no toca el cobro, los reportes ni los saldos iniciales.
- Agrega un disparador `after insert` que asocia al cliente del saldo a la cartera de su ubicación.
- La prueba de migración y el PASO 2 comprueban que todas las demás funciones (182) y todos los datos quedan idénticos.

## Decisiones pendientes y deuda documentada

- **Precios especiales por ubicación (propuesta, sin implementar).** Hoy el precio especial es del cliente y vale en cualquier ubicación de su cartera. Si se quisiera un precio distinto por ubicación:
  - `precios_por_cliente` tendría que llevar `ubicacion_id`, con NULL como precio general;
  - el servidor de ventas tendría que elegir primero el de la ubicación.

  Es una regla comercial nueva y necesita autorización. No se convirtió en función exclusiva del administrador.
- **B1, movimientos de inventario (diferido).** `movimientos_inventario` se lee en toda la empresa (`empresa_id = empresa_del_usuario()`), y también sus vistas `productos_con_stock` y `stock_actual`.
  - No expone costos, precios ni clientes: solo producto, cantidad, tipo, ubicación y referencias.
  - Restringirlo por ubicación afecta traslados, pedidos y Kardex. Queda para una tarea aparte.
- **Secuencia de `cambios_de_cartera`.** Los privilegios por defecto de Supabase dan `USAGE` sobre las secuencias nuevas, como en las tablas con identidad de la 0026, la 0027, la 0044 y la 0045.
  - Lo único que permite es consumir números de id.
  - Revocarlo en todas a la vez es una tarea aparte.
