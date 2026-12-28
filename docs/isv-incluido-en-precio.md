# Los precios incluyen ISV (0069)

Migración `0069_isv_incluido_en_precio.sql`.

Cada producto tiene un solo precio, igual en todas las ubicaciones, y es el final. En la
ubicación que emite factura fiscal ese precio ya trae el ISV, pero hasta la 0068 la base
lo sumaba encima: un producto de L 299.00 salía en L 343.85.

## La propiedad

- `ubicaciones.precios_incluyen_isv`. Nace **apagada** en todas las ubicaciones, también
  en las nuevas. Apagada, todo funciona exactamente igual que antes.
- Solo se puede encender en una ubicación que emite factura fiscal (restricción
  `ubicaciones_isv_incluido_solo_fiscal`). Para quitarle la factura fiscal a una
  ubicación primero hay que apagarla.
- La cambia solo un administrador, en **Configuración → Los precios incluyen ISV**
  (`configurar_isv_incluido_de_ubicacion()`). Cada cambio queda en
  `cambios_de_isv_incluido_por_ubicacion` con quién, cuándo, el valor anterior y el
  nuevo. Ese historial no se modifica ni se borra, y solo lo lee el administrador.

## El cálculo con la propiedad encendida

Con la tasa de ISV de la empresa (no 15 fijo):

| Concepto | Regla |
|---|---|
| Total | suma de precio final × cantidad, exacto |
| Precio de la línea | precio final × 100 ÷ (100 + tasa), a dos decimales |
| Importe gravado | suma de las líneas |
| ISV | total − gravado (los centavos del redondeo quedan aquí) |

| Caso | Gravado | ISV | Total |
|---|---|---|---|
| 299.00 × 1 | 260.00 | 39.00 | 299.00 |
| 100.00 × 3 | 260.88 | 39.12 | 300.00 |
| 150.00 × 1 | 130.43 | 19.57 | 150.00 |
| 500.00 × 7 | 3,043.46 | 456.54 | 3,500.00 |

El precio final de cada línea queda en `detalle_venta.precio_con_isv`; `precio` y
`subtotal` llevan el precio sin ISV, así que el ticket y la carta muestran lo mismo que
antes (líneas, importe gravado, ISV y total) sin cambiar de formato.

Vale para el precio general, el especial del cliente y el negociado (el vendedor escribe
el precio final). La venta en esa ubicación siempre lleva ISV: el POS deja la casilla
marcada y fija, y la base rechaza la venta fiscal sin ISV (LV009).

## Dónde se aplica

- **Venta:** `registrar_venta_con_medios()` aplica el paso nuevo
  `incluir_isv_en_precios()` después del precio negociado. La función de siempre,
  `registrar_venta_ubicacion()`, ahora envuelve a la interna
  `registrar_venta_en_ubicacion()` (la misma de antes, renombrada): donde la propiedad
  está encendida rechaza la venta (II003), porque solo la llama una aplicación vieja
  que mostró el ISV sumado encima.
- **Pedidos y consolidados:** manda la ubicación que factura (el destino).
  `entregar_pedido()` calcula así los importes, que quedan congelados; al facturar el
  pedido o el consolidado se copian tal cual. Los pedidos entregados antes conservan los
  suyos.
- **Cotizaciones:** la pantalla calcula igual en la ubicación con la propiedad; cada
  renglón muestra el precio sin ISV y guarda el final en
  `detalle_cotizacion.precio_con_isv`, que es el que vuelve al carrito al facturarla.
- **Carrito abierto:** en la ubicación fiscal el POS manda el total que vio el vendedor
  (`p_total_visto`). Si la propiedad cambió entre tanto, la base rechaza la venta o el
  pedido (II002) sin gastar número, y el POS vuelve a leer la ubicación.

## Lo que no cambia

Precios del catálogo, costos, existencias, ventas y facturas ya emitidas, numeración, CAI
y rango; Bodega y las rutas, en línea y sin conexión (una ubicación fiscal no vende sin
conexión, 0027); el cargo por tarjeta o enlace (se calcula sobre el total); los abonos y
el crédito (la deuda es el total). Las devoluciones devuelven en proporción al total
cobrado y la última cierra los centavos; en la factura fiscal siguen sin estar disponibles
(DV004), igual que la anulación (AV004) y las regalías (RG004).

## Códigos de error

| Código | Cuándo |
|---|---|
| II001 | se intenta encender en una ubicación que no emite factura fiscal |
| II002 | el total que vio el vendedor no es el que calcula la base |
| II003 | una aplicación vieja vende directo donde los precios incluyen el ISV |
