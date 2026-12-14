import { supabase } from "../supabase"

/*
  Reabastecimiento (0064). La base decide todo: quién tiene el módulo (por su ubicación
  asignada), qué ubicaciones ve, la lista calculada y si un mínimo se puede guardar.
  Aquí solo se traducen nombres y rechazos. Ninguna ubicación vive en el frontend, y
  ninguna respuesta trae costos.
*/

const MOTIVOS = {
  RB001: "dato-invalido",
  RB002: "producto",
  RB003: "no-habilitada",
  RB004: "cambio-concurrente",
  42501: "sin-acceso",
}

export class ErrorDeReabastecimiento extends Error {
  constructor(mensaje, motivo, vigente = null) {
    super(mensaje)
    this.name = "ErrorDeReabastecimiento"
    this.motivo = motivo
    // Con RB004: el mínimo y la versión que dejó el otro usuario.
    this.vigente = vigente
  }
}

function vigenteDe(error) {
  try {
    const d = JSON.parse(error.details || "null")

    return d ? { minimo: d.minimo, version: d.version, por: d.por } : null
  } catch {
    return null
  }
}

// Los rechazos de negocio llevan el mensaje de la base; lo demás, sin tecnicismos.
function rechazo(error, queHacia) {
  const motivo = MOTIVOS[error.code]

  if (motivo) return new ErrorDeReabastecimiento(error.message, motivo, error.code === "RB004" ? vigenteDe(error) : null)

  console.error(`No se pudo ${queHacia}:`, error)

  return new ErrorDeReabastecimiento(`No se pudo ${queHacia}. Revisa la conexión e inténtalo de nuevo.`, "fallo")
}

async function llamar(funcion, argumentos, queHacia) {
  const { data, error } = await supabase.rpc(funcion, argumentos)

  if (error) throw rechazo(error, queHacia)

  return data
}

const ubicacion = (u) => ({ id: u.id, name: u.nombre })

/*
  Si el usuario tiene el módulo y sus contadores. Sin acceso no es un error: la base
  responde { acceso: false } y el menú no muestra el módulo.
*/
export async function traerResumen() {
  const r = (await llamar("resumen_de_reabastecimiento", {}, "consultar Reabastecimiento")) || {}

  if (!r.acceso) return { acceso: false }

  return {
    acceso: true,
    administrador: Boolean(r.administrador),
    propia: r.propia ? ubicacion(r.propia) : null,
    ubicaciones: (r.ubicaciones || []).map(ubicacion),
    porReabastecer: r.productos_por_reabastecer ?? 0,
    necesidades: r.necesidades ?? 0,
    agotados: r.productos_agotados ?? 0,
    necesidadesAgotadas: r.necesidades_agotadas ?? 0,
    cubiertos: r.cubiertos ?? 0,
    faltante: r.faltante ?? 0,
    faltanteNeto: r.faltante_neto ?? 0,
    enTransito: r.en_transito ?? 0,
    sinConfigurar: r.productos_sin_configurar ?? 0,
    paresSinConfigurar: r.sin_configurar ?? 0,
  }
}

const aFila = (f) => ({
  locationId: f.ubicacion_id,
  locationName: f.ubicacion,
  productId: f.producto_id,
  code: f.codigo,
  name: f.producto,
  category: f.categoria,
  stock: f.existencia,
  hasCell: f.tiene_celda,
  minimum: f.minimo,
  version: f.version,
  shortfall: f.faltante,
  inTransit: f.en_transito,
  netShortfall: f.faltante_neto,
  status: f.estado,
  covered: Boolean(f.cubierto),
  updatedBy: f.actualizado_por_nombre,
  updatedAt: f.actualizado_en,
})

// La lista de una ubicación, o de todas las que el usuario ve (ubicacionId null).
export async function traerNecesidades(ubicacionId = null) {
  const data = await llamar("necesidades_de_reabastecimiento", { p_ubicacion: ubicacionId }, "cargar la lista de Reabastecimiento")

  return (data || []).map(aFila)
}

/*
  version es la que vio quien edita (null si estaba sin configurar). Si otro la cambió,
  la base rechaza con RB004 y el error trae el valor vigente.
*/
export async function guardarMinimo({ productoId, ubicacionId, minimo, version = null }) {
  const r = await llamar(
    "guardar_minimo_de_reabastecimiento",
    { p_producto: productoId, p_ubicacion: ubicacionId, p_minimo: minimo, p_version: version },
    "guardar el stock mínimo"
  )

  return { minimum: r.minimo, version: r.version, previous: r.anterior, unchanged: Boolean(r.sin_cambios) }
}

export async function traerConfiguracion() {
  const data = await llamar("configuracion_de_reabastecimiento", {}, "cargar la configuración de Reabastecimiento")

  return (data || []).map((u) => ({
    id: u.id,
    name: u.nombre,
    type: u.tipo,
    enabled: Boolean(u.habilitada),
    updatedBy: u.actualizado_por_nombre,
    updatedAt: u.actualizado_en,
    sellers: u.vendedores ?? 0,
  }))
}

export async function configurarUbicacion(ubicacionId, habilitada) {
  const r = await llamar(
    "configurar_ubicacion_de_reabastecimiento",
    { p_ubicacion: ubicacionId, p_habilitada: habilitada },
    habilitada ? "habilitar la ubicación" : "deshabilitar la ubicación"
  )

  return { enabled: Boolean(r.habilitada), unchanged: Boolean(r.sin_cambios) }
}
