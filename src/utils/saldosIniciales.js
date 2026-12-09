/*
  Reglas de pantalla de los saldos iniciales (0058). Son cortesía: explican el
  problema antes de enviar. La autoridad es la base, que vuelve a comprobarlo todo.
*/

import Swal from "sweetalert2"

import { formatMoney } from "./format"
import { claveDeIdempotencia } from "./ids"
import { getSaleBalance, isCreditSale } from "./salesUtils"

export const MONTO_QUE_PIDE_CONFIRMACION = 50000

// La fecha de hoy en Honduras, como «AAAA-MM-DD»: la base no admite un corte futuro.
export function hoyEnHonduras(ahora = new Date()) {
  const partes = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Tegucigalpa",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(ahora)

  const de = (tipo) => partes.find((p) => p.type === tipo)?.value

  return `${de("year")}-${de("month")}-${de("day")}`
}

// «2026-11-30» → «30/11/2026», sin pasar por Date: una fecha sola no tiene zona horaria.
export function fechaDeCorte(iso) {
  const [anio, mes, dia] = String(iso || "").split("-")

  return anio && mes && dia ? `${dia}/${mes}/${anio}` : "—"
}

export const montoDelTexto = (texto) => (String(texto ?? "").trim() === "" ? Number.NaN : Number(texto))

export const pideConfirmacion = (monto) => Number(monto) >= MONTO_QUE_PIDE_CONFIRMACION

// Un importe de dinero válido: mayor que cero y con hasta dos decimales.
export function problemaDelMonto(monto) {
  if (!Number.isFinite(monto) || monto <= 0) return "El monto debe ser mayor que cero."
  if (Math.round(monto * 100) / 100 !== monto) return "El monto admite hasta dos decimales."
  if (monto >= 10000000000) return "El monto es demasiado grande."

  return null
}

/* Null si el saldo nuevo se puede enviar; si no, qué falta. */
export function problemaDelSaldoInicial({ monto, fechaCorte, ubicacionId, referencia = "", confirmado }, hoy = hoyEnHonduras()) {
  const problema = problemaDelMonto(monto)

  if (problema) return problema
  if (!ubicacionId) return "Elige la ubicación de la deuda."
  if (!fechaCorte) return "Escribe la fecha de corte."
  if (fechaCorte > hoy) return "La fecha de corte no puede ser futura."
  if (referencia.trim().length > 200) return "La referencia admite hasta 200 caracteres."
  if (!confirmado) return "Confirma que el monto no incluye deudas ya registradas en LUNACELL."

  return null
}

/* Las facturas a crédito que el cliente ya debe en LUNACELL: no van en su saldo inicial. */
export function facturasPendientesDe(ventas = [], clienteId) {
  const suyas = ventas.filter(
    (venta) => venta.clientId === clienteId && isCreditSale(venta) && venta.status !== "anulada" && getSaleBalance(venta) > 0
  )

  return {
    cantidad: suyas.length,
    total: Math.round(suyas.reduce((suma, venta) => suma + getSaleBalance(venta), 0) * 100) / 100,
  }
}

export const borradorVacio = () => ({
  monto: "",
  fechaCorte: hoyEnHonduras(),
  ubicacionId: "",
  referencia: "",
  confirmado: false,
  // La intención de registro: reintentar con ella no registra dos veces.
  clave: claveDeIdempotencia(),
})

export async function confirmarMontoAlto(monto, moneda, accion) {
  if (!pideConfirmacion(monto)) return true

  const respuesta = await Swal.fire({
    icon: "warning",
    title: "Confirma el monto",
    text: `Vas a ${accion} un saldo inicial de ${formatMoney(monto, moneda)}. ¿Es correcto?`,
    showCancelButton: true,
    confirmButtonText: "Sí, es correcto",
    cancelButtonText: "Revisar",
  })

  return Boolean(respuesta.isConfirmed)
}
