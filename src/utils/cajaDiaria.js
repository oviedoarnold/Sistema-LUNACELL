import { formatMoney } from "./format"
import { fechaYHoraEnHonduras } from "./reporteDiario"

/*
  Caja diaria (0070): lo que la pantalla y el ticket muestran a partir de lo que
  calcula la base. Aquí no se calcula ningún importe de la caja: solo se traducen
  nombres y se elige cómo decirlo.
*/

export const MOTIVOS_DE_RETIRO = [
  { valor: "deposito_banco", texto: "Depósito al banco" },
  { valor: "entrega_propietario", texto: "Entrega al propietario" },
  { valor: "otro", texto: "Otro" },
]

export const textoDeMotivo = (motivo) => MOTIVOS_DE_RETIRO.find((m) => m.valor === motivo)?.texto || "Otro"

export const MEDIOS_DE_CAJA = [
  { clave: "efectivo", texto: "Efectivo" },
  { clave: "tarjeta", texto: "Tarjeta" },
  { clave: "transferencia", texto: "Transferencia" },
  { clave: "enlace", texto: "Link de pago" },
]

const numero = (valor) => {
  const n = Number(valor ?? 0)

  return Number.isFinite(n) ? n : 0
}

const centavos = (valor) => Math.round(numero(valor) * 100)

/* Cuadra, Falta o Sobra, con el importe, a partir de la diferencia (contado − debe haber). */
export function cuadreDe(diferencia) {
  const c = centavos(diferencia)

  if (c === 0) return { estado: "cuadra", texto: "Cuadra", importe: 0 }

  return c < 0
    ? { estado: "falta", texto: `Falta ${formatMoney(-c / 100)}`, importe: -c / 100 }
    : { estado: "sobra", texto: `Sobra ${formatMoney(c / 100)}`, importe: c / 100 }
}

/*
  La diferencia que verá el usuario mientras escribe el conteo. La que vale es la
  que guarda la base al cerrar; esta solo adelanta lo mismo con centavos exactos.
*/
export function diferenciaDelConteo(contado, debeHaber) {
  if (contado === "" || contado === null || contado === undefined) return null

  const c = Number(contado)

  if (!Number.isFinite(c) || c < 0) return null

  return (centavos(c) - centavos(debeHaber)) / 100
}

/* Un importe escrito por el usuario: cero o más, con dos decimales como máximo. */
export function importeValido(texto, { permitirCero = false } = {}) {
  const limpio = String(texto ?? "").trim().replace(",", ".")

  if (!/^\d+(\.\d{1,2})?$/.test(limpio)) return null

  const valor = Number(limpio)

  if (!Number.isFinite(valor) || valor >= 1e10) return null
  if (!permitirCero && valor <= 0) return null

  return valor
}

/* El resumen de la base con números (la base los manda como texto o número). */
export function resumenDeCaja(resumen) {
  const r = resumen || {}
  const de = (grupo, clave) => numero(r[grupo]?.[clave])

  return {
    ventas: {
      efectivo: de("ventas", "efectivo"),
      tarjeta: de("ventas", "tarjeta"),
      transferencia: de("ventas", "transferencia"),
      enlace: de("ventas", "enlace"),
      total: de("ventas", "total"),
      cargo: de("ventas", "cargo"),
      dePedidos: de("ventas", "de_pedidos"),
    },
    credito: { total: de("credito", "total"), cantidad: de("credito", "cantidad") },
    abonos: {
      efectivo: de("abonos", "efectivo"),
      tarjeta: de("abonos", "tarjeta"),
      transferencia: de("abonos", "transferencia"),
      enlace: de("abonos", "enlace"),
      total: de("abonos", "total"),
    },
    entradas: { liquidaciones: de("entradas_efectivo", "liquidaciones_recibidas"), total: de("entradas_efectivo", "total") },
    salidas: {
      reembolsos: de("salidas_efectivo", "reembolsos"),
      liquidaciones: de("salidas_efectivo", "liquidaciones_entregadas"),
      total: de("salidas_efectivo", "total"),
    },
    sinMedio: { total: de("sin_medio", "total"), cantidad: de("sin_medio", "cantidad") },
    anuladasConReembolso: (r.avisos?.anulaciones_con_reembolso_pendiente || []).map((a) => ({
      numero: a.numero_documento,
      total: numero(a.total),
      deOtraCaja: Boolean(a.de_otra_caja),
    })),
    porConciliar: { cantidad: numero(r.avisos?.por_conciliar?.cantidad), total: numero(r.avisos?.por_conciliar?.total) },
    efectivoInicial: numero(r.efectivo_inicial),
    gastos: { total: de("gastos", "total"), cantidad: de("gastos", "cantidad") },
    retiros: { total: de("retiros", "total"), cantidad: de("retiros", "cantidad") },
    debeHaber: numero(r.debe_haber),
  }
}

/*
  Las líneas del cuadre del efectivo, en el orden del ticket y del panel. Solo
  aparecen las que tienen importe, salvo la apertura y el total.
*/
export function lineasDelCuadre(r) {
  const lineas = [
    { texto: "Efectivo inicial", importe: r.efectivoInicial, signo: "", siempre: true },
    { texto: "Ventas en efectivo", importe: r.ventas.efectivo, signo: "+" },
    { texto: "Abonos en efectivo", importe: r.abonos.efectivo, signo: "+" },
    { texto: "Liquidaciones recibidas", importe: r.entradas.total, signo: "+" },
    { texto: "Gastos", importe: r.gastos.total, signo: "−" },
    { texto: "Retiros", importe: r.retiros.total, signo: "−" },
    { texto: "Reembolsos en efectivo", importe: r.salidas.reembolsos, signo: "−" },
    { texto: "Liquidaciones entregadas", importe: r.salidas.liquidaciones, signo: "−" },
  ]

  return lineas.filter((l) => l.siempre || centavos(l.importe) !== 0)
}

/* Los avisos que la caja muestra sin bloquear nada. */
export function avisosDeCaja(r) {
  const avisos = []

  if (r.sinMedio.cantidad > 0) {
    avisos.push(`${formatMoney(r.sinMedio.total)} cobrados sin medio de pago registrado (${r.sinMedio.cantidad}): no entran en el cuadre.`)
  }

  for (const a of r.anuladasConReembolso) {
    avisos.push(`${a.numero} anulada con reembolso pendiente (${formatMoney(a.total)})${a.deOtraCaja ? ", vendida en otra caja" : ""}: revisa que el dinero se haya devuelto.`)
  }

  if (r.porConciliar.cantidad > 0) {
    avisos.push(`${r.porConciliar.cantidad} venta(s) sin conexión por conciliar (${formatMoney(r.porConciliar.total)}): todavía no cuentan.`)
  }

  return avisos
}

export const numeroDeCaja = (numero) => `CAJA-${String(numero ?? 0).padStart(6, "0")}`
export const numeroDeRetiro = (numero) => `RET-${String(numero ?? 0).padStart(6, "0")}`

const formatoDeHora = new Intl.DateTimeFormat("es-HN", { timeZone: "America/Tegucigalpa", hour: "2-digit", minute: "2-digit", hour12: false })

/* La hora en Honduras de un instante, para la barra de la caja. */
export const horaEnHonduras = (fecha) => (fecha ? formatoDeHora.format(new Date(fecha)) : "")

/* Lo que dice la barra de la caja según su estado. */
export function textoDeLaBarra(estado) {
  if (!estado) return "Caja: cargando…"

  if (estado.estado === "abierta") {
    const caja = estado.caja || {}

    return caja.de_otro_dia
      ? `Caja ${numeroDeCaja(caja.numero)} abierta desde el ${caja.dia}: no se cerró`
      : `Caja abierta desde las ${horaEnHonduras(caja.abierta_en)}`
  }

  if (estado.estado === "cerrada") return `Caja cerrada a las ${horaEnHonduras(estado.ultima_cerrada?.cerrada_en)}`

  return "Caja sin abrir"
}

/* Fecha y hora en Honduras; vacío si no hay fecha (una fecha inválida no rompe el ticket). */
export function cuandoEnHonduras(fecha) {
  const instante = fecha ? new Date(fecha) : null

  return instante && !Number.isNaN(instante.getTime()) ? fechaYHoraEnHonduras(instante) : ""
}
