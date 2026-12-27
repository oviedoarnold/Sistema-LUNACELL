import { getSaleBalance, getSalePaid, getSalePayments, esAjuste } from "../../utils/salesUtils"
import { tasaValida, textoDePorcentaje, textoDeTasas } from "../../utils/mediosDePago"
import { formatMoney } from "../../utils/format"

/*
  Lo que la factura carta y el ticket leen igual de una venta. Solo leen: los
  importes son los que guardó la venta y aquí no se recalcula ninguno.
*/

/*
  El porcentaje con el que se cobró, nunca el vigente: una venta reimpresa
  conserva el suyo. La vista previa y la factura recién emitida traen sus
  cobros; una venta guardada, la tasa que guardó la base (vacía si tarjeta y
  enlace llevaron distintas, o si es anterior a la 0044, y entonces la
  etiqueta va sin porcentaje).
*/
export const tasasDelDocumento = (sale) => {
  if (sale.cobros) return textoDeTasas(sale.cobros)

  return tasaValida(sale.tasaCargo) ? textoDePorcentaje(sale.tasaCargo) : ""
}

export const nombreDelClienteDe = (sale) =>
  sale.clientName || sale.customerName || sale.customer || sale.client || ""

export const formaDePagoDe = (sale) => sale.paymentType || sale.type || "contado"

export function estadoDe(sale) {
  if (sale.status) return sale.status

  return formaDePagoDe(sale) === "credito" ? "pendiente" : "pagada"
}

export const renglonesDe = (sale) => sale.items || sale.products || []

// Cantidad, precio y total de un renglón tal como se guardaron.
export function importesDelRenglon(item) {
  const cantidad = Number(item.qty ?? item.quantity ?? 1)
  const precio = Number(item.price || 0)
  const total = Number(item.subtotal ?? cantidad * precio)

  return { cantidad, precio, total }
}

// Lo que paga el comprador: el total guardado más el cargo por medio de pago, si lo hubo.
export const totalAPagarDe = (sale) => Number(sale.total || 0) + Number(sale.cargo || 0)

export const abonosDe = (sale) => getSalePayments(sale).filter((p) => !esAjuste(p))
export const ajustesDe = (sale) => getSalePayments(sale).filter(esAjuste)
export const abonadoDe = getSalePaid
export const saldoDe = getSaleBalance

// Un importe sin el símbolo de la moneda, para columnas que ya dicen «L».
export const importe = (valor) => formatMoney(valor, "").trim()
