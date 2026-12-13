# Clientes y precios del destino en «Enviar pedido» (0060)

## El problema

Con la 0059 cada ubicación ve solo su cartera, y el cliente de un pedido interubicación es de la cartera de la ubicación que factura (el destino).

| | Antes |
|---|---|
| Selector del POS | La misma lista en «Vender aquí» y en «Enviar pedido». |
| Vendedor | Veía su propia cartera. El cliente del destino solo se podía identificar con su RTN exacto, así que los clientes sin RTN no se podían enviar. |
| Administrador | Veía a todos los clientes de la empresa, incluso los que el destino rechaza (PI004). |
| Precios mostrados | Se calculaban con la ubicación del usuario (el origen), y el servidor cobra los del destino. |
| «Registrar cliente nuevo» | Dejaba al cliente en la cartera del origen, y el pedido fallaba con PI004. |

## Lo que cambia

### Base de datos: `0060_clientes_del_destino_para_pedidos.sql`

La migración es aditiva: no cambia tablas, políticas, privilegios, datos ni otras funciones.

| Función | Qué devuelve |
|---|---|
| `clientes_para_pedido(p_destino)` | `id`, `nombre`, `rtn` y `telefono` de la cartera activa del destino. Nada más. |
| `precios_de_pedido(p_cliente, p_destino)` | `{ producto_id: precio }` especiales que valen en el destino. Usa el mismo `precio_especial()` que `entregar_pedido()`. |
| `empresa_para_pedido_a(p_destino)` | Auxiliar de validación; la sesión no puede ejecutarla. |

**Atributos:** las tres son `SECURITY DEFINER`, con `search_path` vacío y estables. `EXECUTE` es solo para `authenticated`; `public` y `anon` no tienen ninguno.

**Validan en la base** lo mismo que exige `entregar_pedido()`:
- usuario activo que no debe cambiar su contraseña;
- que no sea contador y que tenga «pos»;
- origen asignado y activo;
- destino de su empresa, activo, que facture y distinto del origen.

`precios_de_pedido` exige además que el cliente esté en la cartera activa del destino.

Un cliente «activo» es uno con su asociación activa en esa cartera: la tabla de clientes no tiene otro estado.

**Errores:** `42501`, `PI002`, `PI003` y `PI004`.

### Aplicación (POS)

**Selector**
- «Enviar pedido»: el selector muestra la cartera del destino, igual para el administrador y el vendedor.
- Se busca por nombre, RTN o teléfono, y los clientes sin RTN se eligen normalmente. El campo «Cliente de la ubicación que factura (RTN)» ya no existe.
- El aviso bajo el selector distingue cargando, error (con «Reintentar») y cartera vacía.
- Cada respuesta se guarda con su destino, así que una respuesta tardía de otro destino no se muestra.

**Cambio de destino y de operación**
- Al cambiar de destino, el cliente se revalida contra la nueva cartera: si no está, se suelta.
- Al volver a «Vender aquí», el cliente se queda solo si es de la cartera de la ubicación.
- El envío se bloquea mientras la cartera carga o si falló, y se rechaza si el cliente no es del destino. PI004 sigue protegiendo en el servidor.

**Precios**
- En «Enviar pedido» los precios salen de `precios_de_pedido` con el destino. Orden: el del destino, luego el general y luego el del catálogo.
- Antes de entregar se vuelven a pedir. Si cambiaron, no se envía: se actualizan, se avisa y quien vende revisa. Los negociados se conservan.
- Si el total que registra el servidor no es el mostrado, se dice al confirmar el envío.

**Registro de clientes**
- En un pedido, el vendedor no registra clientes; se le indica que pida el registro al destino o al administrador.
- El administrador registra al cliente nuevo en la cartera del destino con `crear_cliente(p_ubicacion)`. Si el RTN ya es de un cliente de la empresa, no lo duplica: ofrece agregarlo a la cartera del destino con `asociar_cliente_a_ubicacion`.
- En «Vender aquí» todo sigue como en la 0059.

**Lo que no cambia:** pedidos, inventario, cobros, caja, liquidaciones, saldos iniciales, ventas sin conexión, service worker, actualizador y autenticación.

## Ventana de transición

`buscar_cliente_por_rtn()` y las firmas de las funciones de pedidos no cambian.

**Entre la instalación de la 0060 y la publicación del frontend:** la versión publicada sigue igual, con sus limitaciones (selector con la cartera propia y campo por RTN). Nada deja de funcionar.

**Después de publicar:** cada PWA pasa a la versión nueva con el aviso de 6 segundos. Una PWA que todavía no se actualizó conserva la versión anterior hasta hacerlo.

Los pedidos siguen siendo solo en línea.

**Orden:** instalar la 0060 → verificar (PASOS 3 a 5) → fusionar el PR → validar.

Si el frontend se publicara antes de instalar la 0060, el modo pedido mostraría «No se pudieron cargar los clientes…» y no enviaría nada. Por eso la 0060 se instala primero.

## Trabajo siguiente: consolidar envíos en una factura (0061, no implementado)

La arquitectura aceptada preliminarmente es la **A adaptada**:

- **Cada envío es un pedido individual** (`PED-`), con su origen, usuario, productos, precios acordados, cobros, medios, movimientos de inventario, liquidación, cancelación y reembolso, como hoy.
- **Un pedido consolidado** (`PCO-`, correlativo propio) agrupa explícitamente envíos del mismo cliente y destino. Nunca se agrupan automáticamente.
- **El destino emite una sola factura.** Facturar cierra el consolidado a nuevos envíos.
- **Inventario:** se descuenta solo en cada origen al entregar; la factura no mueve inventario.
- **Factura:** conserva por renglón el envío de origen (`detalle_venta.pedido_id`). El mismo producto llegado de dos orígenes va en renglones separados, con su precio acordado.
- **Cobros:** quedan donde se recibieron (`cobros_por_medio.pedido_id`). La factura reconoce lo cobrado por cada envío sin cobrarlo otra vez; la venta, el ISV y la cuenta por cobrar cuentan una sola vez.
- **Liquidaciones:** siguen por envío.
- **Cancelaciones:** por envío, y del consolidado (cancela cada envío).
- **Un envío reenviado a otro destino** conserva sus relaciones históricas.
- **Devoluciones:** con trazabilidad de precio, cantidad y procedencia, aunque se presenten agrupadas.
- **Requiere:** quitar la unicidad de `pedidos_ubicacion.venta_id` (reemplazada por un disparador) y adaptar la caja, los medios, el dinero de la venta, la anulación y la bandeja.

**Antes de implementarla** hay que decidir: contado y crédito mezclados, vencimientos, reembolsos, devoluciones, cancelaciones y qué ve un origen de los envíos de otros orígenes (D3 a D9 de la FASE A).
