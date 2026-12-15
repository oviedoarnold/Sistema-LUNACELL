import { coincideBusqueda } from "./texto"

/*
  Reabastecimiento (0064): cómo se muestra la lista que calcula la base. Aquí no se
  decide qué necesita reabastecerse: el estado, el faltante y el tránsito vienen hechos.
  Solo se ordena, se filtra, se agrupa por producto y se cuenta lo que está a la vista.
*/

// Lo que sale en la lista: agotado o en su mínimo o por debajo.
export const porReabastecer = (fila) => fila.status === "agotado" || fila.status === "bajo"

/*
  El estado de la existencia física y, aparte, si lo que viene en traslados cubre el
  faltante: «Cubierto por traslado» nunca sustituye a «Agotado» o «Stock bajo».
*/
export function estadoDeLaFila(fila) {
  switch (fila.status) {
    case "agotado":
      return { texto: "Agotado", variante: "out" }
    case "bajo":
      return { texto: fila.stock === fila.minimum ? "En el mínimo" : "Stock bajo", variante: "low" }
    case "normal":
      return { texto: "Stock normal", variante: "ok" }
    default:
      return { texto: "Sin configurar", variante: "neutral" }
  }
}

export const FILTROS_DE_ESTADO = [
  { id: "por-reabastecer", texto: "Por reabastecer" },
  { id: "agotado", texto: "Agotados" },
  { id: "bajo", texto: "Stock bajo o en el mínimo" },
  { id: "cubierto", texto: "Cubiertos por traslado" },
  { id: "normal", texto: "Stock normal" },
  { id: "sin_configurar", texto: "Sin configurar" },
  { id: "todos", texto: "Todos" },
]

export function cumpleEstado(fila, estado) {
  if (estado === "todos") return true
  if (estado === "por-reabastecer") return porReabastecer(fila)
  if (estado === "cubierto") return fila.covered

  return fila.status === estado
}

/*
  Primero lo agotado, después lo bajo que nada cubre, lo bajo que ya viene en camino,
  lo normal y al final lo que falta configurar. Dentro de cada grupo, lo que más falta.
*/
const PRIORIDAD = { agotado: 0, bajo: 1, normal: 3, sin_configurar: 4 }

export const prioridad = (fila) => (fila.status === "bajo" && fila.covered ? 2 : PRIORIDAD[fila.status] ?? 5)

export function ordenar(filas) {
  return [...filas].sort(
    (a, b) =>
      prioridad(a) - prioridad(b) ||
      (b.netShortfall ?? 0) - (a.netShortfall ?? 0) ||
      String(a.name).localeCompare(String(b.name), "es")
  )
}

export function filtrar(filas, { busqueda = "", categoria = "", estado = "por-reabastecer" } = {}) {
  return filas.filter(
    (f) =>
      cumpleEstado(f, estado) &&
      (!categoria || f.category === categoria) &&
      (!busqueda.trim() || coincideBusqueda(f.name, busqueda) || coincideBusqueda(f.code, busqueda))
  )
}

export const categoriasDe = (filas) =>
  [...new Set(filas.map((f) => f.category).filter(Boolean))].sort((a, b) => a.localeCompare(b, "es"))

/*
  Una fila por producto (por su id), con lo de cada ubicación aparte. Las existencias no
  se suman entre ubicaciones: solo los faltantes y el tránsito, que son necesidades.
*/
export function consolidar(filas) {
  const productos = new Map()

  for (const f of filas) {
    if (!productos.has(f.productId)) {
      productos.set(f.productId, { productId: f.productId, code: f.code, name: f.name, category: f.category, porUbicacion: {} })
    }

    productos.get(f.productId).porUbicacion[f.locationId] = f
  }

  return [...productos.values()].map((p) => {
    const filasDelProducto = Object.values(p.porUbicacion)
    const necesitan = filasDelProducto.filter(porReabastecer)

    return {
      ...p,
      filas: filasDelProducto,
      shortfall: necesitan.reduce((s, f) => s + (f.shortfall ?? 0), 0),
      netShortfall: necesitan.reduce((s, f) => s + (f.netShortfall ?? 0), 0),
      inTransit: filasDelProducto.reduce((s, f) => s + (f.inTransit ?? 0), 0),
      prioridad: Math.min(...filasDelProducto.map(prioridad)),
    }
  })
}

// Un producto consolidado entra en el filtro si alguna de sus ubicaciones entra.
export function filtrarConsolidado(productos, criterio) {
  return productos
    .filter((p) => filtrar(p.filas, criterio).length > 0)
    .sort(
      (a, b) =>
        a.prioridad - b.prioridad || b.netShortfall - a.netShortfall || String(a.name).localeCompare(String(b.name), "es")
    )
}

/*
  Los indicadores de lo que está a la vista. Productos únicos (un producto cuenta una
  vez aunque falte en dos ubicaciones) y necesidades (cada par ubicación–producto).
*/
export function indicadores(filas) {
  const unicos = (lista) => new Set(lista.map((f) => f.productId)).size
  const necesitan = filas.filter(porReabastecer)
  const agotadas = filas.filter((f) => f.status === "agotado")
  const sinConfigurar = filas.filter((f) => f.status === "sin_configurar")

  return {
    productos: unicos(necesitan),
    necesidades: necesitan.length,
    agotados: unicos(agotadas),
    necesidadesAgotadas: agotadas.length,
    faltante: necesitan.reduce((s, f) => s + (f.shortfall ?? 0), 0),
    faltanteNeto: necesitan.reduce((s, f) => s + (f.netShortfall ?? 0), 0),
    enTransito: filas.reduce((s, f) => s + (f.inTransit ?? 0), 0),
    sinConfigurar: unicos(sinConfigurar),
    paresSinConfigurar: sinConfigurar.length,
  }
}

/*
  Lo que escribe el usuario como mínimo: un entero de 0 en adelante, sin tope
  comercial. Vacío vale null («sin configurar»). Cualquier otra cosa no es válida.
*/
export function leerMinimo(texto) {
  const limpio = String(texto ?? "").trim()

  if (limpio === "") return { valido: true, valor: null }
  if (!/^\d+$/.test(limpio)) return { valido: false, valor: null }

  const valor = Number(limpio)

  return valor <= 2147483647 ? { valido: true, valor } : { valido: false, valor: null }
}
