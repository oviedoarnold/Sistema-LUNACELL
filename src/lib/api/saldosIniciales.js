import { supabase } from "../supabase"
import { traerTodo } from "./paginar"

/*
  Saldos iniciales de cuentas por cobrar (0058): lo que un cliente ya debía antes
  de LUNACELL, uno por cliente y ubicación.

  El pendiente no se guarda: es el monto vigente menos lo abonado, igual que el de
  una factura. Registrar, corregir y anular son del administrador y viven en la
  base; desde aquí solo viajan los datos que el administrador escribió. Quién lo
  hace, la empresa y la fecha del registro los pone el servidor.
*/

const SELECCION = "*, abonos_saldo_inicial (id, monto, fecha, pago_id), cambios_saldo_inicial (*)"

const redondear = (valor) => Math.round(Number(valor || 0) * 100) / 100

const aCambioDeApp = (fila) => ({
  id: fila.id,
  tipo: fila.tipo,
  montoAnterior: Number(fila.monto_anterior),
  montoNuevo: Number(fila.monto_nuevo),
  motivo: fila.motivo,
  usuario: fila.usuario_nombre,
  fecha: fila.cambiado_en,
})

export function aSaldoInicialDeApp(fila) {
  const abonado = redondear((fila.abonos_saldo_inicial || []).reduce((suma, a) => suma + Number(a.monto || 0), 0))
  const monto = Number(fila.monto)
  const vigente = fila.estado === "vigente"

  return {
    id: fila.id,
    clienteId: fila.cliente_id,
    ubicacionId: fila.ubicacion_id,
    montoOriginal: Number(fila.monto_original),
    monto,
    abonado,
    // Un saldo anulado ya no se debe.
    pendiente: vigente ? redondear(monto - abonado) : 0,
    fechaCorte: fila.fecha_corte,
    referencia: fila.referencia || "",
    estado: fila.estado,
    registradoPor: fila.registrado_por_nombre,
    registradoEn: fila.registrado_en,
    anuladoPor: fila.anulado_por_nombre || null,
    anuladoEn: fila.anulado_en || null,
    motivoAnulacion: fila.motivo_anulacion || "",
    cambios: (fila.cambios_saldo_inicial || [])
      .map(aCambioDeApp)
      .sort((uno, otro) => String(uno.fecha).localeCompare(String(otro.fecha))),
  }
}

/* Los que el usuario puede ver: la base decide (administrador, su ubicación o el contador). */
export async function traerSaldosIniciales() {
  let filas

  try {
    filas = await traerTodo(() => supabase.from("saldos_iniciales_cliente").select(SELECCION))
  } catch (error) {
    console.error("No se pudieron cargar los saldos iniciales:", error)

    throw new Error("No se pudieron cargar los saldos iniciales.", { cause: error })
  }

  return filas
    .sort((a, b) => String(a.fecha_corte).localeCompare(String(b.fecha_corte)) || String(a.id).localeCompare(String(b.id)))
    .map(aSaldoInicialDeApp)
}

/*
  Los rechazos de la base que el administrador puede resolver: llevan el mensaje del
  servidor, que ya dice qué falta. LS006 es el monto alto sin confirmar.
*/
const MOTIVOS = {
  LS001: "datos",
  LS002: "ubicacion",
  LS003: "clave-reusada",
  LS004: "duplicado",
  LS005: "menor-que-lo-abonado",
  LS006: "confirmar-monto-alto",
  LS007: "con-abonos",
  LS008: "anulado",
  LS009: "sin-cambio",
  42501: "sin-permiso",
}

export class ErrorDeSaldoInicial extends Error {
  constructor(mensaje, motivo) {
    super(mensaje)

    this.name = "ErrorDeSaldoInicial"
    this.motivo = motivo
  }
}

async function llamar(funcion, argumentos, queHacia) {
  const { data, error } = await supabase.rpc(funcion, argumentos)

  if (error) {
    const motivo = MOTIVOS[error.code]

    if (motivo) throw new ErrorDeSaldoInicial(error.message, motivo)

    console.error(`No se pudo ${queHacia}:`, error)

    throw new Error(`No se pudo ${queHacia}.`)
  }

  return data
}

/* La clave identifica la intención: reintentar con ella no registra otro saldo. */
export const registrarSaldoInicial = ({ clienteId, ubicacionId, monto, fechaCorte, referencia, clave, confirmarMontoAlto = false }) =>
  llamar(
    "registrar_saldo_inicial",
    {
      p_cliente_id: clienteId,
      p_ubicacion_id: ubicacionId,
      p_monto: monto,
      p_fecha_corte: fechaCorte,
      p_referencia: referencia,
      p_clave_idempotencia: clave,
      p_confirmar_monto_alto: confirmarMontoAlto,
    },
    "registrar el saldo inicial"
  )

export const corregirSaldoInicial = (saldoId, { monto, motivo, clave, confirmarMontoAlto = false }) =>
  llamar(
    "corregir_saldo_inicial",
    { p_saldo_id: saldoId, p_monto: monto, p_motivo: motivo, p_clave_idempotencia: clave, p_confirmar_monto_alto: confirmarMontoAlto },
    "corregir el saldo inicial"
  )

export const anularSaldoInicial = (saldoId, { motivo, clave }) =>
  llamar("anular_saldo_inicial", { p_saldo_id: saldoId, p_motivo: motivo, p_clave_idempotencia: clave }, "anular el saldo inicial")
