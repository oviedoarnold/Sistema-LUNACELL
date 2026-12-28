# Factura en formato ticket

La factura fiscal (venta con `es_fiscal`, la de Lunacell Store) se imprime en la impresora de tickets que ya tiene el cliente. El documento interno de las demás ubicaciones sigue en hoja carta.

## Qué decide el formato

- Lo decide la venta (`sale.fiscal`). No lo deciden la ubicación ni su configuración actual. Una venta anterior que fue documento interno sigue siéndolo al reimprimirse.
- Factura fiscal: ticket de 80 mm (valor inicial) o de 58 mm, o carta si el dispositivo lo eligió.
- Documento interno: siempre carta, con estas diferencias:
  - dice «DOCUMENTO INTERNO» y «Solo para control. No es una factura»;
  - lleva el nombre de la ubicación;
  - no lleva la dirección, el teléfono, el RTN, el CAI ni el rango.
- El título de la ventana, el del trabajo de impresión y el nombre del PDF dicen «Factura» solo si es fiscal (`src/lib/nombreDelDocumento.js`).
- El comprobante provisional sin conexión y las cotizaciones no cambian.

## Papel por dispositivo

- El papel se elige en la ventana de la factura (Papel: Ticket 80 mm / Ticket 58 mm / Hoja carta).
- Se guarda en el navegador (`localStorage`, clave `lunacell.papelDeFactura`), no en la base.
- La opción se llama por el papel que se compra (80 o 58 mm), pero el ticket se imprime sobre el **área imprimible** (`ANCHOS_DE_TICKET` en `src/utils/papelDeFactura.js`):

| Papel | Área imprimible (página) | Margen de seguridad | Contenido útil |
|---|---|---|---|
| 80 mm | 72 mm | 1 mm por lado | 70 mm |
| 58 mm | 48 mm | 1 mm por lado | 46 mm |

## La impresora de la tienda

- **Modelo:** 3nStar RPT006S, térmica de 80 mm, por USB, con el controlador «POS-80» en Windows 11.
- **Papeles del controlador:** `80(72.1) x 210 mm`, `80(72.1) x 297 mm` y `80(72.1) x 3276 mm`. El ancho de página es de 71.9 a 72.1 mm, no 80. Margen propio: 0 mm. Resolución: 203 ppp.
- **Lo que esto implica:** el controlador empieza a contar desde el área imprimible. Si la página del ticket midiera 80 mm con el ticket de 72 centrado, todo se correría 4 mm a la derecha y se perderían los últimos 4 mm. Eso cortaba los decimales, «CONTADO», el final del rango y otros datos. Por eso la página y el `body` miden 72 mm (48 en papel de 58) y el ticket empieza en el borde, sin margen añadido.

## Cómo se imprime

- **Impresión** (`imprimirTicket`):
  - el HTML del ticket se arma en un marco oculto de la misma página, con sus estilos dentro (`estilosDelTicket.js`) y el logo en una tinta como datos, y se imprime ese marco (ver «Imprimir sin otra ventana»);
  - la página mide de ancho el área imprimible (72 o 48 mm) y de alto lo que el ticket, más 12 mm de avance para el corte (`AVANCE_AL_CORTE_MM`);
  - arriba el ticket deja 1 mm al imprimir (3 mm en pantalla y en el PDF);
  - abajo quedan unos 16 mm en blanco después de «¡Gracias por su compra!»: los 4 mm del ticket más el avance;
  - en las facturas al crédito quedan 16 mm libres sobre la línea de «Recibí conforme», para firmar;
  - la letra no se reduce: un ticket largo es una tira más larga.
- **PDF** (`descargarTicketPDF`): una página del ancho del papel (80 o 58 mm) y del alto del ticket, más 6 mm (`MARGEN_FINAL_MM`), con el ticket a tamaño real y centrado. No pasa por el controlador ni por la cuchilla, así que conserva el ancho del papel y el margen de 6 mm.
- **Pantalla y vista previa de Facturar:** el contenido mide lo mismo que en el papel (70 o 46 mm), así los cortes de línea coinciden. La vista previa solo añade un borde blanco alrededor.
- **Lo que no cabe:** baja de línea (nombre del cliente, del vendedor, dirección, motivo). Los importes nunca se parten: si no caben junto a su etiqueta, bajan completos a la línea siguiente.
- Imprimir o descargar solo lee la venta: no crea ventas ni consume números.

## Imprimir sin otra ventana

- «Imprimir» no abre ventanas ni pestañas: el ticket se prepara en un `iframe` oculto (fuera de la vista, no con `display: none`, para que tenga medidas) y se imprime ese `iframe`. Solo aparece el cuadro de impresión del navegador.
- El trabajo se llama «Factura 000-001-01-…»: mientras se imprime, la página toma ese título y al terminar recupera el suyo.
- El marco se quita cuando el navegador avisa que terminó o que se canceló (`afterprint`). Si el aviso no llega, se quita al minuto. Antes de cada impresión se quita cualquier marco que haya quedado.
- Un clic saca un solo ejemplar: mientras la impresión está en curso, el botón dice «Preparando...» y queda desactivado, y otro clic no imprime de nuevo.
- La CSP no cambia: el marco está en blanco y es de la propia página, así que `frame-ancestors 'none'` y `X-Frame-Options: DENY` no lo afectan.
- **Respaldo:** en el teléfono (Android, iPhone, iPad) se usa la ventana de impresión de antes, porque ahí un marco puede imprimir la página entera. Esa ventana se abre en el momento del clic para que el navegador no la bloquee. En la computadora, la ventana solo se usa si el navegador no puede imprimir el marco: nunca se imprime dos veces. Si tampoco se puede abrir la ventana, se avisa: «El navegador no pudo imprimir el ticket. Permite ventanas emergentes para este sitio o usa «Descargar PDF»».
- Sin conexión imprime igual una factura ya abierta: el marco no pide nada a la red.

### Imprimir sin preguntar (Chrome con `--kiosk-printing`)

- Con `--kiosk-printing`, Chrome y Edge imprimen sin mostrar el cuadro, en el destino que el perfil usó la última vez (si no hay ninguno, en la impresora predeterminada de Windows), y con los ajustes que el perfil recuerda.
- Antes de usarlo, imprime una vez sin `--kiosk-printing`, con el mismo `--user-data-dir`, eligiendo la POS-80 y los ajustes de «Configurar la impresora». Así el perfil los recuerda.
- La aplicación funciona igual con y sin esa opción. Una página web no puede quitar el cuadro de impresión por sí sola: solo esa opción del navegador lo hace.

## Lo que muestra el ticket

- Cada medio de pago muestra lo que se pagó con él, incluido su cargo (tarjeta o enlace): la suma de los medios es el TOTAL.
- Un solo abono es una sola línea («Abonado dd/mm/aaaa»). Con varios, cada uno y al final «Total abonado». Sin abonos, no hay línea en 0.00.
- Todas las fechas salen como dd/mm/aaaa. Se convierten cortando el texto (`fechaDeTexto`), sin pasar por la zona horaria. La carta y el documento interno usan el mismo formato.
- El CAI va completo en una línea en 80 mm (8 pt en negrita). Aun con las letras más anchas, sus 37 caracteres miden unos 69.9 mm y caben en los 70 útiles. En 58 mm puede ocupar dos.
- Los avisos al emitir dicen «Factura» solo si la venta es fiscal; si no, «Documento interno» (`avisoDelDocumento`).

## Datos del emisor

- **RTN:** el de la empresa, también al reimprimir.
- **Razón social y correo:** existen solo con la migración 0066. Sin ella, Configuración no los pide y el ticket los omite.

## Configurar la impresora

La ventana de la factura lo recuerda junto a «Papel»: «Al imprimir: escala 100 %, sin márgenes y sin encabezados». El aviso está fuera del documento y no se imprime.

- **En Windows** (Preferencias de impresión de la POS-80): papel predeterminado `80(72.1) x 3276 mm`.
- **En el cuadro de impresión del navegador** (Chrome o Edge):
  - Escala: **100 %** (Predeterminada), sin «Ajustar al área de impresión».
  - Márgenes: **Ninguno**.
  - «Encabezados y pies de página»: **desactivado**.
  - Papel: `80(72.1) x 3276 mm`.
- El navegador recuerda estos ajustes para la impresora: basta con dejarlos así una vez y comprobarlos si alguien los cambia.

### Encabezados y pies del navegador

- La fecha, el título, la dirección (por ejemplo «about:blank») y «1/1» no son del ticket: los agrega el navegador en el margen de la página.
- La página del ticket fija `margin: 0`. Con los márgenes «Predeterminados» o «Ninguno», el navegador no tiene dónde ponerlos. Así se comprobó en Chrome 159 y Edge 159, al 100 % y al 90 %.
- Si aun así salen, la casilla «Encabezados y pies de página» está marcada y el cuadro de impresión usa márgenes propios en lugar de los de la página, por ejemplo «Mínimos» o «Personalizados». Esos márgenes les abren espacio. Es lo más probable, pero no se pudo comprobar en el cuadro interactivo sin imprimir.
- Una página web no puede apagar esa casilla. Hay que dejarla desmarcada en el cuadro de impresión.

### El corte y el espacio entre el cabezal y la cuchilla

- La cuchilla está unos milímetros más adelante que el cabezal. Si la impresora cortara justo donde termina la página, el corte caería sobre las últimas líneas y su resto saldría al principio del ticket siguiente. Así apareció «about:blank 1/1», el pie de una impresión anterior.
- Por eso la página termina con unos 16 mm en blanco después del último texto.
- Si aun así se corta texto o sale un resto al principio del siguiente ticket, revisa en las Preferencias de impresión de la POS-80 el avance de papel antes del corte (o «corte al final del documento») y actívalo.
- El espacio en blanco del principio de cada ticket es justamente ese tramo entre el cabezal y la cuchilla: la aplicación no puede quitarlo.

### Tickets largos

- La página mide lo que el ticket de alto: con 40 productos son unos 555 mm en papel de 80.
- Si el papel elegido es más corto que la página (210 o 297 mm), el navegador tiene dos salidas: reducir todo para que quepa o repartirlo en varias hojas. En los dos casos el ticket sale mal.
- Con `80(72.1) x 3276 mm` caben tickets de hasta unos 3.2 m, y la tira termina donde termina el ticket, más 6 mm para el corte.
- Si el controlador avanza papel en blanco hasta completar los 3276 mm, hay que revisar en sus preferencias la opción de corte o avance al final del documento.

La guía para el cliente está junto a los PDF de prueba, fuera del repositorio.
