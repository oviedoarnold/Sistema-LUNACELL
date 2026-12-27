/*
  Datos fiscales de la factura.

  En Honduras el SAR exige que una factura
  autorizada lleve el CAI, el rango de
  numeración autorizado y la fecha límite
  de emisión.

  ⚠ La normativa cambia. Estos campos y su
  formato deben confirmarse con un contador
  o con el SAR antes de facturar formalmente.
  El sistema los almacena y los valida, pero
  no sustituye esa verificación.
*/

export const FISCAL_VACIO = {
  rtn: "",
  cai: "",
  establecimiento: "000",
  puntoEmision: "001",
  tipoDocumento: "01",
  rangoDesde: "",
  rangoHasta: "",
  fechaLimiteEmision: "",
}

/*
  Avisa cuando quedan pocos correlativos
  para que dé tiempo de tramitar el
  siguiente rango.
*/
export const UMBRAL_AVISO = 50

function soloDigitos(value, largo, porDefecto) {
  const limpio = String(value ?? "").replace(/\D/g, "")

  if (!limpio) {
    return porDefecto
  }

  return limpio.slice(-largo).padStart(largo, "0")
}

export function padCorrelativo(correlativo) {
  const n = Number(correlativo)

  if (!Number.isFinite(n) || n < 0) {
    return "00000000"
  }

  return String(Math.trunc(n)).padStart(8, "0")
}

/*
  Arma el número con la estructura
  establecimiento-punto-tipo-correlativo.
*/
export function formatDocumentNumber(correlativo, fiscal = {}) {
  const establecimiento = soloDigitos(fiscal.establecimiento, 3, "000")
  const puntoEmision = soloDigitos(fiscal.puntoEmision, 3, "001")
  const tipoDocumento = soloDigitos(fiscal.tipoDocumento, 2, "01")

  return `${establecimiento}-${puntoEmision}-${tipoDocumento}-${padCorrelativo(
    correlativo
  )}`
}

/*
  El rango autorizado se guarda de una de dos formas:

  - solo el correlativo (hasta 8 dígitos), o
  - el número completo del SAR sin guiones, 16 dígitos:
    establecimiento (3) + punto (3) + tipo (2) + correlativo (8).

  La columna es bigint, así que 0000010100000001 vuelve de la base como
  10100000001: por eso todo lo que pasa de 8 dígitos se rellena a 16 y se
  lee por partes, como texto. Convertir el número completo con Number() y
  compararlo con el correlativo es justo el error que esto corrige.

  Devuelve { correlativo, prefijo } —prefijo es "000-001-01" o null si solo
  vino el correlativo— o null si el valor no se puede leer.
*/
export function interpretarNumeroDeRango(valor) {
  const digitos = String(valor ?? "").replace(/\D/g, "")

  if (!digitos || digitos.length > 16) {
    return null
  }

  if (digitos.length <= 8) {
    const correlativo = Number(digitos)

    return correlativo >= 1 ? { correlativo, prefijo: null } : null
  }

  const completo = digitos.padStart(16, "0")
  const correlativo = Number(completo.slice(8))

  if (correlativo < 1) {
    return null
  }

  return {
    correlativo,
    prefijo: `${completo.slice(0, 3)}-${completo.slice(3, 6)}-${completo.slice(6, 8)}`,
  }
}

function prefijoConfigurado(fiscal = {}) {
  return `${soloDigitos(fiscal.establecimiento, 3, "000")}-${soloDigitos(
    fiscal.puntoEmision,
    3,
    "001"
  )}-${soloDigitos(fiscal.tipoDocumento, 2, "01")}`
}

/*
  El valor del rango como se muestra en el formulario: el número completo
  con sus 16 dígitos, o el correlativo tal como se guardó.
*/
export function textoDelRango(valor) {
  const digitos = String(valor ?? "").replace(/\D/g, "")

  return digitos.length > 8 && digitos.length <= 16 ? digitos.padStart(16, "0") : digitos
}

/*
  El número del rango como se imprime: 000-001-01-00000001. El número
  completo lleva su propio establecimiento, punto y tipo; el correlativo
  solo, los configurados.
*/
export function formatRangeNumber(valor, fiscal = {}) {
  const leido = interpretarNumeroDeRango(valor)

  if (!leido) {
    return String(valor ?? "")
  }

  return leido.prefijo
    ? `${leido.prefijo}-${padCorrelativo(leido.correlativo)}`
    : formatDocumentNumber(leido.correlativo, fiscal)
}

/*
  Por qué no se puede guardar el rango, o null si se puede. Vacío es
  válido: la empresa todavía no tiene numeración autorizada.
*/
export function validarRangoFiscal(fiscal = {}) {
  const vacio = (v) => String(v ?? "").trim() === ""

  if (vacio(fiscal.rangoDesde) && vacio(fiscal.rangoHasta)) {
    return null
  }

  // Sin inicio, el rango empieza en el primer correlativo (igual que la base).
  const desde = vacio(fiscal.rangoDesde)
    ? { correlativo: 1, prefijo: null }
    : interpretarNumeroDeRango(fiscal.rangoDesde)
  const hasta = interpretarNumeroDeRango(fiscal.rangoHasta)

  if (!desde || !hasta) {
    return "Escribe el rango con el correlativo o con el número completo de 16 dígitos que figura en la autorización, sin guiones."
  }

  const prefijo = prefijoConfigurado(fiscal)

  for (const leido of [desde, hasta]) {
    if (leido.prefijo && leido.prefijo !== prefijo) {
      return `El rango autorizado es de la numeración ${leido.prefijo}, pero el establecimiento, punto de emisión y tipo configurados son ${prefijo}.`
    }
  }

  if (desde.correlativo > hasta.correlativo) {
    return "El inicio del rango autorizado no puede ser mayor que el final."
  }

  return null
}

/*
  Solo se considera configurado si están
  los tres datos que vuelven fiscal a la
  factura.
*/
export function isFiscalConfigured(fiscal) {
  if (!fiscal) {
    return false
  }

  return Boolean(
    String(fiscal.cai || "").trim() &&
      Number(fiscal.rangoHasta) > 0 &&
      String(fiscal.fechaLimiteEmision || "").trim()
  )
}

function parseFechaLimite(valor) {
  if (!valor) {
    return null
  }

  const fecha = new Date(`${valor}T23:59:59`)

  return Number.isNaN(fecha.getTime()) ? null : fecha
}

/*
  Estado del rango autorizado frente al
  correlativo que se va a emitir.

  level: "ok" | "aviso" | "bloqueo"
*/
export function getFiscalStatus(fiscal, correlativo, hoy = new Date()) {
  if (!isFiscalConfigured(fiscal)) {
    return {
      level: "aviso",
      code: "sin-configurar",
      restantes: null,
      message:
        "Sin datos fiscales. Las facturas se emiten con numeración interna, no autorizada.",
    }
  }

  const fechaLimite = parseFechaLimite(fiscal.fechaLimiteEmision)

  if (fechaLimite && hoy > fechaLimite) {
    return {
      level: "bloqueo",
      code: "vencido",
      restantes: 0,
      message: `El CAI venció el ${fiscal.fechaLimiteEmision}. Debes tramitar uno nuevo antes de seguir facturando.`,
    }
  }

  /*
    Se compara correlativo con correlativo. Lo mismo comprueba la base al
    emitir (0065): esto es solo el aviso.
  */
  const problemaDelRango = validarRangoFiscal(fiscal)

  if (problemaDelRango) {
    return {
      level: "bloqueo",
      code: "rango-invalido",
      restantes: null,
      message: problemaDelRango,
    }
  }

  const desde = interpretarNumeroDeRango(fiscal.rangoDesde)?.correlativo ?? 1
  const hasta = interpretarNumeroDeRango(fiscal.rangoHasta).correlativo
  const actual = Number(correlativo) || 0

  if (actual < desde) {
    return {
      level: "bloqueo",
      code: "fuera-de-rango",
      restantes: hasta - actual,
      message: `La próxima factura, la ${formatDocumentNumber(actual, fiscal)}, es anterior al rango autorizado, que inicia en la ${formatDocumentNumber(desde, fiscal)}.`,
    }
  }

  if (actual > hasta) {
    return {
      level: "bloqueo",
      code: "agotado",
      restantes: 0,
      message: `Se agotó el rango autorizado, que terminaba en la ${formatDocumentNumber(hasta, fiscal)}.`,
    }
  }

  const restantes = hasta - actual

  if (restantes <= UMBRAL_AVISO) {
    return {
      level: "aviso",
      code: "por-agotarse",
      restantes,
      message: `Quedan ${restantes} facturas del rango autorizado. Conviene tramitar el siguiente.`,
    }
  }

  return {
    level: "ok",
    code: "ok",
    restantes,
    message: `Rango vigente. Quedan ${restantes} facturas autorizadas.`,
  }
}

/*
  Congela los datos fiscales dentro de la
  factura al emitirla.

  Es a propósito una copia y no una
  referencia: cuando el CAI cambie, las
  facturas viejas deben seguir mostrando
  el que tenían.
*/
export function buildFiscalSnapshot(fiscal, correlativo) {
  if (!isFiscalConfigured(fiscal)) {
    return null
  }

  return {
    cai: String(fiscal.cai).trim(),
    rtn: String(fiscal.rtn || "").trim(),
    establecimiento: soloDigitos(fiscal.establecimiento, 3, "000"),
    puntoEmision: soloDigitos(fiscal.puntoEmision, 3, "001"),
    tipoDocumento: soloDigitos(fiscal.tipoDocumento, 2, "01"),
    rangoDesde: Number(fiscal.rangoDesde) || 0,
    rangoHasta: Number(fiscal.rangoHasta) || 0,
    fechaLimiteEmision: fiscal.fechaLimiteEmision,
    correlativo: Number(correlativo) || 0,
    numero: formatDocumentNumber(correlativo, fiscal),
  }
}
