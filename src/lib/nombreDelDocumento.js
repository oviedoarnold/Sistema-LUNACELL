/*
  Cómo se llama un documento de venta cuando hay que nombrarlo fuera del
  propio documento: el título de la ventana, el del trabajo de impresión y
  el nombre del archivo PDF.

  Vive aquí y no dentro de la pantalla porque lo usan tres sitios y porque
  tiene que mirar exactamente la misma propiedad que la cabecera de la
  plantilla —`fiscal`— para que no puedan contradecirse: una cabecera que
  dice «DOCUMENTO INTERNO» dentro de un archivo llamado
  «Factura-VTA-000009.pdf» deja al lector sin saber a cuál creer.
*/
export const nombreDelDocumento = (venta) =>
  venta?.fiscal ? "Factura" : "Documento"

/*
  El aviso que aparece al emitir: «Factura …» o «Documento interno …». Misma
  regla que el título: solo una venta fiscal es una factura.
*/
export const avisoDelDocumento = (venta) => (venta?.fiscal ? "Factura" : "Documento interno")

// «Factura 000-001-01-00000777» o «Documento VTA-000009».
export const tituloDeLaVenta = (venta) =>
  venta ? `${nombreDelDocumento(venta)} ${venta.invoiceNumber || ""}`.trim() : "Documento"

// «Factura-000-001-01-00000777.pdf» o «Documento-VTA-000009.pdf».
export const archivoDeLaVenta = (venta) => `${nombreDelDocumento(venta)}-${venta?.invoiceNumber || "documento"}.pdf`
