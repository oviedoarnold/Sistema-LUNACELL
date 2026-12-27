/*
  En qué papel se imprime la factura fiscal en este dispositivo.

  Se guarda en el navegador y no en la base porque depende de la impresora
  conectada a este equipo: la tienda puede tener una de tickets y la oficina
  una de hojas carta. Cambiarlo no toca ninguna venta.

  El ancho de la impresora del cliente no está confirmado: 80 mm es el valor
  inicial y 58 mm la otra opción. El área imprimible es menor que el papel
  porque el cabezal no llega a los bordes.

  El documento interno no usa esta preferencia: sigue siempre en carta.
*/

export const CLAVE_DEL_PAPEL = "lunacell.papelDeFactura"

export const ANCHOS_DE_TICKET = {
  80: { papel: 80, imprimible: 72 },
  58: { papel: 58, imprimible: 48 },
}

// El destino del ejemplar impreso. No se guarda: cada impresión empieza por el original.
export const EJEMPLARES = {
  original: "ORIGINAL: CLIENTE",
  copia: "COPIA: EMISOR",
}

export const PAPEL_INICIAL = Object.freeze({ formato: "ticket", ancho: 80 })

export const OPCIONES_DE_PAPEL = [
  { valor: "ticket-80", formato: "ticket", ancho: 80, etiqueta: "Ticket 80 mm" },
  { valor: "ticket-58", formato: "ticket", ancho: 58, etiqueta: "Ticket 58 mm" },
  { valor: "carta", formato: "carta", ancho: null, etiqueta: "Hoja carta" },
]

// Cualquier valor raro o de otra versión vuelve al inicial: nunca deja la factura sin formato.
export function normalizarPapel(valor) {
  if (valor?.formato === "carta") return { formato: "carta", ancho: null }

  const ancho = Number(valor?.ancho)

  return valor?.formato === "ticket" && ANCHOS_DE_TICKET[ancho] ? { formato: "ticket", ancho } : { ...PAPEL_INICIAL }
}

export const valorDelPapel = (papel) => (papel.formato === "carta" ? "carta" : `ticket-${papel.ancho}`)

export function papelDeValor(valor) {
  const opcion = OPCIONES_DE_PAPEL.find((o) => o.valor === valor)

  return normalizarPapel(opcion)
}

export function leerPapel(almacen = globalThis.localStorage) {
  try {
    const texto = almacen?.getItem(CLAVE_DEL_PAPEL)

    return normalizarPapel(texto ? JSON.parse(texto) : null)
  } catch {
    // Sin almacenamiento (modo privado) o con un valor dañado: el inicial.
    return { ...PAPEL_INICIAL }
  }
}

export function guardarPapel(papel, almacen = globalThis.localStorage) {
  const normal = normalizarPapel(papel)

  try {
    almacen?.setItem(CLAVE_DEL_PAPEL, JSON.stringify(normal))
  } catch {
    // Si no se puede guardar, vale para esta vez.
  }

  return normal
}
