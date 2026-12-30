import { normalizarTexto } from "./texto"

/*
  El filtro por categoría y marca de los buscadores de productos. Solo decide qué se
  ve: no cambia carrito, cantidades, precios, existencias ni la ubicación elegida.

  Las opciones salen de los productos que la pantalla ya cargó, no del catálogo de
  categorías y marcas: una desactivada que todavía tiene productos sigue apareciendo,
  y una sin productos no se ofrece. «Camión», «camion» y «CAMIÓN » son la misma
  opción, igual que en la búsqueda por texto. Los productos sin el dato se agrupan en
  «Sin categoría» o «Sin marca», al final y solo si hay alguno.
*/

// Lo que se elige para ver todo; y el valor de «Sin categoría» y «Sin marca».
export const TODAS = ""
export const SIN_DATO = "__sin_dato__"

export const claveDe = (valor) => normalizarTexto(valor).trim().replace(/\s+/g, " ")

/*
  Las opciones de un selector, ordenadas, con el primer texto visto de cada una y
  «Sin …» al final si algún producto no tiene el dato.
*/
export function opcionesDe(items, valorDe, textoSinDato) {
  const porClave = new Map()
  let haySinDato = false

  for (const item of items) {
    const valor = valorDe(item)
    const clave = claveDe(valor)

    if (!clave) haySinDato = true
    else if (!porClave.has(clave)) porClave.set(clave, String(valor).trim())
  }

  const opciones = [...porClave]
    .map(([valor, texto]) => ({ valor, texto }))
    .sort((a, b) => a.texto.localeCompare(b.texto, "es", { sensitivity: "base" }))

  return haySinDato ? [...opciones, { valor: SIN_DATO, texto: textoSinDato }] : opciones
}

export function cumple(valor, elegido) {
  if (!elegido) return true

  return elegido === SIN_DATO ? !claveDe(valor) : claveDe(valor) === elegido
}

// Lo elegido si todavía está entre las opciones; si dejó de estar, «Todas».
export const vigente = (elegido, opciones) => (opciones.some((o) => o.valor === elegido) ? elegido : TODAS)

export const textoDe = (elegido, opciones) => opciones.find((o) => o.valor === elegido)?.texto || ""

/*
  El mensaje de una lista vacía: nombra el texto, la categoría y la marca que estén
  puestos. Sin ninguno, null: la pantalla dice lo suyo (no hay productos todavía).
    «Ningún producto coincide con «cubo» en la categoría «Cobertor» y la marca «DADU».»
    «No hay productos de la categoría «Cobertor».»
*/
export function mensajeSinResultados({ texto = "", categoria = "", marca = "" } = {}) {
  const buscado = texto.trim()
  const filtros = [categoria && `la categoría «${categoria}»`, marca && `la marca «${marca}»`].filter(Boolean).join(" y ")

  if (buscado) return `Ningún producto coincide con «${buscado}»${filtros ? ` en ${filtros}` : ""}.`

  return filtros ? `No hay productos de ${filtros}.` : null
}

// Lo que está puesto, para otra frase: «cubo», la categoría «Cobertor» y la marca «DADU».
export function filtrosPuestos({ texto = "", categoria = "", marca = "" } = {}) {
  const partes = [texto.trim() && `«${texto.trim()}»`, categoria && `la categoría «${categoria}»`, marca && `la marca «${marca}»`].filter(Boolean)

  return partes.length > 1 ? `${partes.slice(0, -1).join(", ")} y ${partes.at(-1)}` : partes[0] || ""
}
