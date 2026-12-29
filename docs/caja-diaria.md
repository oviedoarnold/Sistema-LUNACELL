# Caja diaria (0070)

Apertura, gastos, retiros y cierre de la caja de cada ubicación, en Facturar.

**Regla principal: la caja nunca compromete las ventas.** Se vende igual con la caja abierta, cerrada o sin abrir. Un fallo de la caja no impide ni deshace una venta. La única excepción es el interruptor «Exigir apertura para vender», que nace apagado y solo actúa en la venta en línea.

## Configuración por ubicación

En Configuración → Caja diaria. Solo la cambia un administrador. Cada cambio queda en `cambios_de_caja_por_ubicacion` con quién, cuándo, el valor anterior y el nuevo.

| Interruptor | Al instalar | Qué hace |
|---|---|---|
| Usar caja diaria (`ubicaciones.usa_caja_diaria`) | Apagado en todas, también en las nuevas | Muestra en Facturar la barra y el panel de la caja de esa ubicación. |
| Exigir apertura para vender (`ubicaciones.exige_apertura_de_caja`) | Apagado en todas | Solo se enciende si «Usar» está encendido (CHECK), y se apaga junto con él. Encendido, la base rechaza la venta en línea sin caja abierta (`CJ001`) antes de gastar número, y la pantalla ofrece abrir la caja. Nunca bloquea las ventas sin conexión ni su sincronización. |

Con los dos apagados todo funciona y se ve como antes. Ninguna función de venta lee la caja, y Facturar ni siquiera la consulta.

## Cómo se calcula el efectivo

Todo lo calcula la base (`resumen_de_caja_entre()` y `resumen_de_caja()`) con lo que ya está registrado. No hay contabilidad paralela.

```
Debe haber = efectivo inicial
           + ventas cobradas en efectivo
           + abonos en efectivo
           + otras entradas de efectivo (liquidaciones recibidas en efectivo)
           − gastos − retiros
           − otras salidas de efectivo (reembolsos en efectivo y liquidaciones entregadas)

Diferencia = efectivo contado − debe haber     (Cuadra, Falta o Sobra)
```

Tarjeta, transferencia y link se muestran, pero no entran en el cuadre del efectivo. El crédito se muestra aparte y no se suma.

Ejemplo, comprobado en `pruebas-sql/caja-diaria.test.mjs`:

- Datos: apertura 5,000; ventas en efectivo 8,450, tarjeta 3,200, transferencia 2,600 y link 1,150 (total 15,400); crédito 1,800; abono en efectivo 500; gastos 300 y 150.
- Resultado: debe haber 13,500.00. Con 13,480 contados, falta 20.00.
- Con un retiro de 6,000: debe haber 7,500.00 y los gastos siguen en 450.00.

### Qué cubre cada caja

Cada caja cubre el intervalo `[cubre_desde, cerrada_en)`. La caja abierta cubre hasta ahora.

- `cubre_desde` es el inicio del día en Honduras de la apertura, o el último cierre de la ubicación si es posterior.
- Solo hay una caja abierta por ubicación (índice único parcial y candado por ubicación), así que los intervalos no se solapan y cada movimiento cuenta en una sola caja.

Situaciones:

- **Apertura tardía:** cuenta desde el inicio del día. Antes de abrir, el panel muestra lo que ya entró y aclara que el efectivo inicial es con el que empezó el día, sin esas ventas.
- **Ventas después del cierre:** salen normales y se avisan. La siguiente caja del mismo día empieza en ese cierre y las incluye.
- **Caja del día anterior sin cerrar:** sigue abierta y se avisa. No se cierra sola ni se inventa el conteo. Al cerrarla incluye todo hasta el cierre, igual que el cajón. La siguiente empieza en ese cierre.
- **Fuera de caja:** lo que queda entre un cierre y la caja siguiente (por ejemplo, de la noche a la mañana) se ve en el historial. Antes de la primera caja de una ubicación no se cuenta nada.

### Caminos del dinero

U es la ubicación de la caja. Todo se cuenta dentro del intervalo de la caja.

| Camino | Tabla | Ubicación | Fecha | Cómo no se cuenta dos veces |
|---|---|---|---|---|
| Venta de contado (cualquier medio) | `cobros_por_medio` con `venta_id` | `cobros.ubicacion_id` = la de la venta | `cobros.fecha` | Un cobro por fila y por documento. Si la venta está anulada, no cuenta, igual que en el reporte de medios de pago. |
| Venta a crédito | `ventas` (`forma_pago = credito`) | `ventas.ubicacion_id` | `ventas.fecha` | Informativo: no se suma. El dinero entra con los abonos. |
| Abono, también a saldo inicial (0058) | `cobros_por_medio` con `pago_id` y `pagos.estado = aplicado` | Donde entró el dinero | `cobros.fecha` | Los ajustes (devolución a crédito) no tienen cobros. Las primas o pagos de pedido no tienen cobros propios. |
| Pago en un pedido (entrega y cobro en el origen) | `cobros_por_medio` con `pedido_id` | Donde entró el dinero (el origen) | `cobros.fecha` | La factura del pedido en el destino no tiene cobros propios, así que cuenta solo en la caja de quien cobró. |
| Factura de un pedido o de un consolidado | `ventas.pedido_id` / `consolidado_id` | — | — | No se cuenta como venta cobrada ni como «sin medio». |
| Regalía (0054) | — | — | — | No mueve dinero. |
| Reembolso de una devolución | `reembolsos_de_venta` (efectivo) | `ubicacion_id` (de dónde salió) | `reembolsado_en` | Otra salida. Lo electrónico no tiene ubicación y no toca el cajón. |
| Reembolso de un pedido cancelado | `reembolsos_de_pedido` (efectivo) | `ubicacion_id` | `reembolsado_en` | Otra salida. |
| Anulación | `anulaciones_venta` | `ubicacion_venta` | `anulada_en` | La venta anulada deja de contar. Con «reembolso pendiente» queda un aviso para revisar que el dinero se devolvió. Si se anula después del cierre, es diferencia posterior. |
| Liquidación entregada (origen) | `liquidaciones_ubicacion` (`por_confirmar` o `confirmada`, los dos métodos) | `origen_id` | `registrada_en` | Otra salida desde que se entrega. Si se rechaza, deja de restar. |
| Liquidación recibida (destino) | `liquidaciones_ubicacion` (`confirmada`, `entrega_en_efectivo`) | `destino_id` | `resuelta_en` | Otra entrada al confirmarse. El depósito a cuenta no llega al cajón. |
| Venta sin conexión sincronizada | `cobros_por_medio` (fecha original) | La de la venta | `cobros.fecha` (la original) | Cuenta en la caja de su fecha. Si llega después del cierre, es diferencia posterior. Nunca se bloquea por la caja. |
| Venta por conciliar | `ventas_por_conciliar` (`pendiente`) | `ubicacion_id` | `registrada_en` | Sus cobros esperan en `cobros_por_conciliar` y no cuentan. Queda un aviso. |
| Cobrado sin medio | ventas de contado o pagos aplicados sin cobros | — | — | Aviso: no entra en el cuadre. |
| Gasto o retiro | `movimientos_de_caja` | La de la caja | `registrado_en` | Solo los de la propia caja, sin los anulados. |

El cargo de tarjeta o link (`cobros.cargo`) se muestra incluido en lo cobrado y nunca se suma dos veces. Lo cobrado es monto + cargo.

## La venta que se cobra mientras se cierra

El cierre no bloquea ninguna venta y ninguna venta espera al cierre.

- Si una venta empezó antes del cierre y confirma después, su fecha es anterior al cierre: pertenece a esa caja y aparece como **diferencia posterior**.
- La caja siguiente empieza en el cierre, así que no la cuenta otra vez.
- Lo mismo pasa con una venta sin conexión que se sincroniza tarde, una anulación posterior o una liquidación rechazada después del cierre.

## Foto, correcciones e historial

- Al cerrar se guarda la foto de los importes (`cajas.resumen_cierre`, `debe_haber`, `efectivo_contado`, `diferencia`, `nota_cierre`). Una caja cerrada no se modifica ni se borra: lo impiden disparadores, también para el dueño de la base.
- El detalle compara la foto con el mismo intervalo recalculado hoy (diferencia posterior). No cambia lo cerrado.
- El administrador puede agregar una corrección con motivo y, si hace falta, el conteo corregido (`correcciones_de_caja`). Queda aparte, con quién y cuándo.
- Gastos y retiros no se borran. Se anulan con motivo mientras la caja está abierta: quedan visibles y dejan de restar.
- El historial filtra por fecha (y por ubicación, para quien ve varias). Muestra el detalle, la diferencia posterior, las correcciones, lo que quedó fuera de caja y la reimpresión marcada «Reimpresión».

## Reglas

- **Retiros:**
  - Motivos: Depósito al banco, Entrega al propietario u Otro (con detalle obligatorio), con quién recibe y un monto mayor que cero.
  - No pueden superar el efectivo que debe haber en ese momento. La fila de la caja se bloquea, así que dos retiros a la vez se ponen en fila (`CJ004`).
  - No son gastos y se muestran aparte.
- **Idempotencia:** apertura, gasto, retiro, cierre y corrección llevan su clave. Un doble clic o un reintento devuelve lo que ya existía. Si la clave llega con otros datos, se rechaza (`CJ006`).
- **Dos aperturas a la vez:** la segunda espera a la primera y recibe la misma caja (`ya_abierta`), porque es compartida.
- **Quién:**
  - Operan el administrador (en cualquier ubicación de su empresa) y quien tiene permiso de facturar (`pos`), solo en la suya.
  - El contador solo consulta, y la base comprueba empresa y ubicación en cada función.
  - Las tablas solo se leen (RLS): las escrituras van por las funciones.
- **Ubicación apagada con caja abierta:** la caja queda como estaba. No se abren cajas ni se registran movimientos, pero se puede cerrar. Al volver a encender sigue donde estaba.

## Tickets

Usan el mismo papel de 80 mm, la misma letra, el logo y la impresión directa de la factura (`imprimirTicket`). Todos dicen «Documento interno» y no llevan CAI, rango, RTN ni número fiscal. Tienen su propio correlativo por ubicación: `CAJA-000001` para la caja y `RET-000001` para el retiro. Nunca gastan números de factura ni del documento interno de venta.

| Ticket | Contenido |
|---|---|
| Apertura | Empresa, ubicación, título, número de caja, fecha y hora, responsable, efectivo inicial y firma. |
| Retiro | Lo de la apertura más motivo, quién recibe, quién registró, monto y dos firmas: quien entrega y quien recibe. |
| Cierre | Datos de la apertura, ventas por medio y total, crédito, abonos, gastos uno por uno y su total, retiros uno por uno y su total, otros movimientos, cuadre completo, contado, diferencia, notas y firma. |

## Funciones

| Función | Quién | Qué hace |
|---|---|---|
| `configurar_caja_de_ubicacion(ubicacion, usa, exige)` | Administrador | Enciende o apaga los interruptores. |
| `estado_de_caja(ubicacion)` | Ver | Interruptores, caja abierta con su resumen, última cerrada de hoy y lo que entró sin caja. |
| `abrir_caja(efectivo, nota, clave, ubicacion)` | Operar | Abre la caja o devuelve la abierta. |
| `registrar_gasto_de_caja(...)` / `registrar_retiro_de_caja(...)` | Operar | En la caja abierta. |
| `anular_movimiento_de_caja(movimiento, motivo)` | Operar | Solo con la caja abierta. |
| `cerrar_caja(caja, contado, nota, clave)` | Operar | Guarda la foto. Si hay diferencia, pide nota (`CJ008`). |
| `corregir_caja(caja, motivo, contado, clave)` | Administrador | Corrección aparte. |
| `detalle_de_caja(caja)` / `historial_de_cajas(desde, hasta, ubicacion)` | Ver | Detalle, diferencia posterior, correcciones y fuera de caja. |

`registrar_venta_con_medios()` de la 0069 pasa a llamarse `registrar_venta_con_medios_sin_caja()` (interna, sin cambios). La de siempre la envuelve con la misma firma.

- **Con «Exigir» apagado:** lee una fila (la marca de la ubicación del usuario) y llama a la interna, que devuelve el mismo resultado.
- **Con «Exigir» encendido:** si no hay caja abierta, rechaza antes de gastar número. Un reintento de una venta ya registrada pasa siempre.
- Facturar manda por esa función las ventas de la ubicación que exige la caja, también las de crédito.

Códigos: `CJ001` venta sin caja abierta donde se exige · `CJ002` la ubicación no usa la caja · `CJ003` datos inválidos · `CJ004` el retiro supera el efectivo · `CJ005` no hay caja abierta · `CJ006` clave usada con otros datos · `CJ007` caja cerrada o movimiento ya anulado · `CJ008` diferencia sin nota · `CJ009` exigir sin usar.

## Decisiones y riesgos

- **Liquidación entregada:** resta en la caja del origen desde que se registra la entrega (`por_confirmar`), no solo al confirmarse, porque el efectivo sale del cajón en ese momento. Si se rechaza, deja de restar. Es la única desviación consciente de «solo confirmadas».
- **Anulación con reembolso pendiente:** la venta deja de contar, igual que en el reporte de medios de pago, porque la base no registra si el dinero se devolvió. Queda un aviso para revisarlo.
- **Ventas que no se bloquean con «Exigir»:**
  - La venta sin conexión, su sincronización y los pedidos nunca se bloquean.
  - Una versión vieja de la aplicación que llame directo a `registrar_venta_ubicacion()` tampoco se bloquea. La actualización automática reduce ese caso.
- **Costo en la venta:** con «Exigir» apagado, la venta en línea con medios hace una lectura más (la marca de la ubicación del usuario), sin bloqueo ni escritura.
