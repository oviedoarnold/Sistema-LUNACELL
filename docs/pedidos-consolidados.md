# Pedidos consolidados: varios envíos, una factura (0061)

## El problema

Bodega y Store mandan productos del mismo cliente a Ruta Gira 1, y Ruta Gira 1 tiene que emitir **una** factura. Hasta la 0060 cada pedido interubicación (PED) se facturaba solo: dos envíos daban dos facturas, y la columna `pedidos_ubicacion.venta_id` era única.

## La solución

Cada envío sigue siendo un PED, con todo lo que ya tenía: su origen, el inventario que descontó al entregarse, los precios, el ISV y el cargo congelados, los cobros en el origen, las liquidaciones, la cancelación, el rechazo y el reenvío.

Lo nuevo es el **pedido consolidado** (PCO-000001): reúne envíos del mismo cliente para el mismo destino, y el destino los factura juntos.

| | Pedido individual | Pedido consolidado |
|---|---|---|
| Número | PED-000123 | PCO-000001, que agrupa varios PED |
| Factura | Una por PED (`ventas.pedido_id`) | Una por PCO (`ventas.consolidado_id`) |
| Renglones | Del PED | De todos los envíos activos, cada uno con su `detalle_venta.pedido_id` |
| Inventario | Se descuenta al entregar, en el origen | Igual. Facturar no mueve inventario |
| Cobros | En el origen; al facturar, la prima entra como abono | Igual, por cada envío |

Los pedidos ya facturados no se agrupan, y la migración no modifica ninguna fila existente.

## Base de datos: `0061_pedidos_consolidados.sql`

### Tablas y columnas

- **`pedidos_consolidados`**
  - Contiene número, correlativo, empresa, cliente, destino, estado (`abierto`, `cerrado`, `facturado`, `cancelado`), la factura y quién y cuándo hizo cada paso.
  - Las claves foráneas son compuestas con la empresa.
  - Unicidad de número, correlativo, clave de idempotencia y factura.
- **`envios_de_consolidado`**: la membresía.
  - Una fila por envío: `activo`, `retirado_en` y `motivo_retiro` (`cancelado` o `reenviado`).
  - Un envío está activo en un solo consolidado. La historia no se borra.
- **`ventas.consolidado_id`**: es único, y una venta no puede tener a la vez `pedido_id` y `consolidado_id`.
- **`detalle_venta.pedido_id`** y **`devolucion_venta_detalle.pedido_id`**: el envío del renglón.
- La unicidad de `pedidos_ubicacion.venta_id` se sustituye por el disparador de restricción `factura_del_pedido_valida`:
  - una factura normal sigue siendo de un solo pedido;
  - solo los envíos activos de un mismo consolidado comparten su factura.

  Así, todo lo que va del pedido a su factura (resumen, bandeja, saldos, obligaciones, liquidaciones y reembolsos) sigue funcionando por envío.

### Funciones nuevas

| Función | Quién | Qué hace |
|---|---|---|
| `consolidados_abiertos(destino, cliente)` | Quien tiene «pos» | Los PCO abiertos y los PED pendientes del cliente en ese destino. Solo da número, fecha, envíos, orígenes y si lleva ISV. |
| `entregar_envio(…, p_consolidado, p_pedido_base)` | Quien tiene «pos», en el origen | Llama a `entregar_pedido` y asocia el envío al PCO elegido. Con `p_pedido_base` crea el PCO con ese PED y el nuevo. |
| `incorporar_pedido_a_consolidado(pedido, consolidado, base, clave)` | Origen o destino | Agrega un PED pendiente, sin volver a descontar inventario. |
| `detalle_de_consolidado(id)` y `bandeja_de_consolidados(estado)` | Destino, administrador y contador (completo); origen (limitado) | El detalle por envío, las cuentas y lo que se puede hacer. |
| `cerrar_consolidado(id)` | Destino | No admite más envíos. No factura. |
| `facturar_consolidado(id, vencimiento)` | Destino | Emite la factura única. Es idempotente. |
| `cancelar_consolidado(id, motivo, envios, clave)` | Destino | Cancela cada envío con `cancelar_pedido`. |
| `anular_factura_de_consolidado(venta, motivo, clave)` | Destino o administrador | Las reglas de la 0051 aplicadas a cada envío. |

**Funciones internas**, sin permiso para la sesión: `usuario_de_consolidados`, `motivo_de_incompatibilidad`, `agregar_envio`, `crear_consolidado`, `consolidado_del_envio`, `cuentas_de_consolidado`, `renglones_de_la_venta` y `productos_con_su_envio`.

Todas las funciones son `SECURITY DEFINER`, con `search_path` vacío y con privilegios explícitos. `anon` y `PUBLIC` no ejecutan ninguna.

### Funciones reescritas (cambio mínimo)

| Función | Cambio |
|---|---|
| `resumen_de_pedido` y `bandeja_de_pedidos` | Agregan el consolidado del envío (`consolidado`, `en_consolidado`). |
| `dinero_de_la_venta` | Los cobros del envío se buscan por los pedidos de la venta, no por `ventas.pedido_id`. |
| `caja_de_pedidos_del_dia` | Una fila por factura, con los PED y orígenes agregados. |
| `reporte_medios_de_caja_base` | Une por `pedidos_ubicacion.venta_id`. |
| `venta_con_cliente_de_cartera` | Una venta consolidada se trata como la de un pedido: el cliente se validó al entregar cada envío. |
| `registrar_devolucion_de_venta` y `devolucion_de_venta` | En una venta consolidada trabajan por renglón (producto y envío). Sin consolidado, el camino es idéntico al anterior. |

### Reglas (decisiones del propietario)

- **D3 · Visibilidad**
  - El destino ve el consolidado completo.
  - Un origen ve de los demás envíos solo el número, la fecha, la cantidad de envíos y los orígenes.
  - El administrador conserva sus permisos y el contador su lectura.
- **D4 · Cierre**: el destino puede cerrarlo. Cerrar no factura; facturar lo cierra para siempre. No hay reapertura.
- **D5 · Contado y crédito se combinan**
  - Todo al contado: factura de contado pagada, sin abonos.
  - Con algún envío a crédito: factura a crédito, y lo cobrado en cada envío queda como abono, igual que la prima de hoy.
  - El vencimiento lo confirma el destino. Se sugiere el más próximo de los acordados y no se acepta uno posterior, porque no se extiende el crédito.
- **D6 · Cancelar**: un envío se cancela como hoy. «Cancelar todo» procesa cada envío en una sola transacción.
- **D7 · Envío por resolver**: bloquea la factura (PC006). Si se reenvía o se factura en su origen, sale de la membresía activa y conserva la histórica.
- **D8 · Renglones**: cada renglón conserva su envío. Si un producto viene de más de un envío, la devolución pide elegir el renglón (DV007) y se valora a su precio exacto, nunca a un promedio.
- **D9 · Quién**: crean y agregan quienes tienen «pos»; factura el destino. Todo se valida en el servidor.
- **ISV**: todos los envíos tienen que llevar el mismo ISV (PC003). El ISV de la factura es la suma de los congelados.

### Concurrencia e idempotencia

- **Orden de bloqueos**: primero los pedidos, ordenados por id, y después el consolidado.
- **Correlativo**: el PCO usa un bloqueo consultivo por empresa, y la tabla de correlativos no deja huecos si hay rollback.
- **Repetir una operación** con la misma clave devuelve el resultado de la primera; una clave usada para otra cosa da PC005.
- **Probado con dos conexiones reales**:
  - dos facturaciones a la vez emiten una sola factura;
  - un envío que llega durante la facturación recibe PC004;
  - una cancelación durante la facturación recibe PI012.

### Errores

| Código | Significado |
|---|---|
| PC001 | Datos inválidos |
| PC002 | No existe |
| PC003 | Incompatible: otro cliente, destino o ISV |
| PC004 | Su estado no lo permite |
| PC005 | La clave se usó para otra operación |
| PC006 | Un envío bloquea la facturación |
| PC007 | Vencimiento no válido |
| PC008 | Cambió mientras se operaba |
| PC009 | Actualizar la aplicación |
| DV007 | Devolución sin indicar el envío del renglón |

## Aplicación

**POS · «Enviar pedido»**
- Destino → cliente → «Crear nuevo pedido» (por omisión) o «Agregar a un pedido existente».
- La lista muestra solo los abiertos del cliente en ese destino. Los que llevan otro ISV aparecen sin poder elegirse.
- La elección es expresa y se pierde al cambiar de cliente o de destino.

**Pedidos · «Consolidados»** (sin menú nuevo)
- Una lista con filtro por estado.
- El detalle agrupa los envíos por origen, con sus productos y su dinero.
- Antes de facturar muestra un resumen financiero (subtotal, ISV, cargo, total, cobrado en los orígenes y pendiente) y, si es a crédito, pide confirmar el vencimiento.
- Acciones: Facturar, Cerrar pedido y Cancelar todo.

**Anulación y devolución**
- La factura consolidada se anula por su propia ruta.
- En la devolución, cada renglón dice de qué PED y de qué origen viene.

## Compatibilidad

- Las PWA anteriores siguen con los pedidos individuales sin cambios.
- Lo que no deben hacer con un envío consolidado lo rechaza la base:
  - facturarlo solo (PC009, «actualiza la aplicación»);
  - devolver un producto ambiguo sin el envío (DV007).
- `anular_venta()` rechaza la factura consolidada igual que la de un pedido (AV005 o AV007). Si se llegara a registrar otra anulación, el disparador la detiene con PC009.

## Pruebas

**SQL**
- `pruebas-sql/pedidos-consolidados.test.mjs`, 19 casos:
  - el caso 2500 / 800 / 1700;
  - contado, crédito y la combinación de ambos;
  - vencimiento e ISV;
  - incompatibles, envío por resolver y reenvío;
  - cancelaciones, versiones anteriores, anulación, devolución e idempotencia;
  - concurrencia real, permisos, pedido individual y reportes de caja.
- `pruebas-sql/pedidos-consolidados-migracion.test.mjs`, sobre una base con operaciones hasta la 0060:
  - la lista exacta de funciones nuevas y reescritas;
  - seguridad y privilegios intactos;
  - ninguna fila cambia;
  - las pantallas publicadas dan lo mismo;
  - se puede aplicar dos veces;
  - la versión publicada sigue facturando.

**Frontend**
- API: `src/lib/api/pedidos.consolidados.test.js`.
- POS: `src/pages/POS.consolidados.test.jsx`.
- Vista Consolidados: `src/pages/Pedidos.consolidados.test.jsx`.
- Devoluciones por renglón y anulación de la factura consolidada.
