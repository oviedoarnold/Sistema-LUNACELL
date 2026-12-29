import { supabase } from "../supabase"
import { clasificarError } from "../sinConexion/clasificar"

/*
  Caja diaria (0070).

  Apertura, gastos, retiros y cierre de la caja de una ubicación. Todo lo calcula
  y lo decide la base: el resumen, el efectivo que debe haber, si un retiro
  alcanza y quién puede operar. Desde aquí viajan la intención y la clave del
  intento, que hace seguro reintentar: la base devuelve lo que ya existía en vez
  de duplicarlo.

  Nada de esto toca la venta. Si algo falla aquí, la venta sigue igual.
*/

const MOTIVOS = {
  CJ001: "caja-sin-abrir",
  CJ002: "caja-no-activa",
  CJ003: "datos-invalidos",
  CJ004: "retiro-excede",
  CJ005: "caja-sin-abrir",
  CJ006: "clave-reusada",
  CJ007: "caja-cerrada",
  CJ008: "diferencia-sin-nota",
  CJ009: "datos-invalidos",
  42501: "sin-permiso",
}

export class ErrorDeCaja extends Error {
  constructor(mensaje, motivo, codigo) {
    super(mensaje)

    this.name = "ErrorDeCaja"
    this.motivo = motivo
    this.codigo = codigo
  }
}

async function llamar(funcion, argumentos, queHacia) {
  const { data, error, status } = await supabase.rpc(funcion, argumentos)

  if (!error) return data

  const motivo = MOTIVOS[error.code]

  if (motivo) throw new ErrorDeCaja(String(error.message || `No se pudo ${queHacia}.`), motivo, error.code)

  if (clasificarError(error, status) === "red") {
    throw new ErrorDeCaja(
      `No hubo respuesta del servidor: ${queHacia} pudo haberse registrado o no. Reintentar es seguro.`,
      "sin-respuesta",
      error.code || ""
    )
  }

  console.error(`No se pudo ${queHacia}:`, error)

  throw new ErrorDeCaja(`No se pudo ${queHacia}.`, "desconocido", error.code || "")
}

// Sin ubicación, la del usuario.
const ubicacionDe = (ubicacionId) => ubicacionId || null

export const estadoDeCaja = (ubicacionId = null) =>
  llamar("estado_de_caja", { p_ubicacion: ubicacionDe(ubicacionId) }, "leer la caja")

export const abrirCaja = ({ efectivoInicial, nota = "", clave, ubicacionId = null }) =>
  llamar(
    "abrir_caja",
    { p_efectivo_inicial: efectivoInicial, p_nota: nota, p_clave_idempotencia: clave, p_ubicacion: ubicacionDe(ubicacionId) },
    "abrir la caja"
  )

export const registrarGasto = ({ descripcion, monto, clave, ubicacionId = null }) =>
  llamar(
    "registrar_gasto_de_caja",
    { p_descripcion: descripcion, p_monto: monto, p_clave_idempotencia: clave, p_ubicacion: ubicacionDe(ubicacionId) },
    "registrar el gasto"
  )

export const registrarRetiro = ({ motivo, detalle = "", recibe, monto, clave, ubicacionId = null }) =>
  llamar(
    "registrar_retiro_de_caja",
    {
      p_motivo: motivo,
      p_detalle: detalle,
      p_recibe: recibe,
      p_monto: monto,
      p_clave_idempotencia: clave,
      p_ubicacion: ubicacionDe(ubicacionId),
    },
    "registrar el retiro"
  )

export const anularMovimiento = ({ movimientoId, motivo }) =>
  llamar("anular_movimiento_de_caja", { p_movimiento: movimientoId, p_motivo: motivo }, "anular el movimiento")

export const cerrarCaja = ({ cajaId, efectivoContado, nota = "", clave }) =>
  llamar(
    "cerrar_caja",
    { p_caja: cajaId, p_efectivo_contado: efectivoContado, p_nota: nota, p_clave_idempotencia: clave },
    "cerrar la caja"
  )

export const corregirCaja = ({ cajaId, motivo, efectivoContado = null, clave }) =>
  llamar(
    "corregir_caja",
    { p_caja: cajaId, p_motivo: motivo, p_efectivo_contado: efectivoContado, p_clave_idempotencia: clave },
    "corregir la caja"
  )

export const detalleDeCaja = (cajaId) => llamar("detalle_de_caja", { p_caja: cajaId }, "leer la caja")

export const historialDeCajas = ({ desde, hasta, ubicacionId = null }) =>
  llamar("historial_de_cajas", { p_desde: desde, p_hasta: hasta, p_ubicacion: ubicacionDe(ubicacionId) }, "leer el historial de cajas")
