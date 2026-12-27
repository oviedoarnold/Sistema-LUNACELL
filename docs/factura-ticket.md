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
- Área imprimible: 72 mm en papel de 80 y 48 mm en papel de 58 (`src/utils/papelDeFactura.js`).
- El ancho real de la impresora del cliente está **sin confirmar** hasta que imprima la prueba.

## Cómo se imprime

- **Impresión** (`imprimirTicket`):
  - la ventana de impresión recibe el HTML del ticket, con sus estilos dentro (`estilosDelTicket.js`) y el logo en una tinta como datos;
  - la página mide lo que el papel de ancho y lo que el ticket de alto, más 6 mm para el corte;
  - la letra no se reduce: un ticket largo es una tira más larga.
- **PDF** (`descargarTicketPDF`): una página del ancho del papel y del alto del ticket, con el contenido a tamaño real.
- Imprimir o descargar solo lee la venta: no crea ventas ni consume números.

## Lo que muestra el ticket

- Cada medio de pago muestra lo que se pagó con él, incluido su cargo (tarjeta o enlace): la suma de los medios es el TOTAL.
- Un solo abono es una sola línea («Abonado dd/mm/aaaa»). Con varios, cada uno y al final «Total abonado». Sin abonos, no hay línea en 0.00.
- Todas las fechas salen como dd/mm/aaaa. Se convierten cortando el texto (`fechaDeTexto`), sin pasar por la zona horaria. La carta y el documento interno usan el mismo formato.
- El CAI va completo en una línea en 80 mm (8 pt). En 58 mm puede ocupar dos.
- Los avisos al emitir dicen «Factura» solo si la venta es fiscal; si no, «Documento interno» (`avisoDelDocumento`).

## Datos del emisor

- **RTN:** el de la empresa, también al reimprimir.
- **Razón social y correo:** existen solo con la migración 0066. Sin ella, Configuración no los pide y el ticket los omite.

## Configurar la impresora

- Márgenes: Ninguno.
- Escala: 100 %.
- Papel: el rollo de 80 o de 58 mm.
- Sin encabezados ni pies de página.

La guía para el cliente está junto a los PDF de prueba, fuera del repositorio.
