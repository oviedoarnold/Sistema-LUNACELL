import { useContext, useState } from "react"

import { ProductContext } from "../context/contexts"
import { TODAS, cumple, filtrosPuestos, mensajeSinResultados, opcionesDe, textoDe, vigente } from "../utils/filtroDeProductos"

const categoriaDelProducto = (producto) => producto.category
const idDelProducto = (producto) => producto.id

/*
  El filtro por categoría y marca de un buscador de productos. `items` es la lista
  completa que la pantalla ofrece (de ahí salen las opciones); `filtrar` se aplica
  después de la búsqueda por texto y solo decide qué se ve.

  - La marca viene de ProductContext (0071) por el id del producto. Mientras carga, si
    falla o si falta la 0071, `marcasDisponibles` es falso: el selector de marca no se
    muestra y no se filtra por marca. Facturar sin conexión pasa la suya (`marcaDe` y
    `marcasDisponibles`) desde la copia local.
  - Las marcas que se ofrecen son las de la categoría elegida. Si la categoría o la
    marca elegida deja de estar entre las opciones, vuelve a «Todas».
  - `activo`: hay alguna categoría o marca elegida.
*/
export function useFiltroDeProductos(
  items,
  { categoriaDe = categoriaDelProducto, idDe = idDelProducto, marcaDe: marcaPropia, marcasDisponibles: disponiblesPropias } = {}
) {
  const { marcasDeProductos = null } = useContext(ProductContext) ?? {}
  const marcasDisponibles = disponiblesPropias ?? Boolean(marcasDeProductos)
  const marcaDe = marcaPropia ?? ((item) => marcasDeProductos?.get(String(idDe(item))) ?? "")

  const [elegido, setElegido] = useState({ categoria: TODAS, marca: TODAS })

  const categorias = opcionesDe(items, categoriaDe, "Sin categoría")
  const categoria = vigente(elegido.categoria, categorias)
  const marcas = marcasDisponibles ? opcionesDe(items.filter((i) => cumple(categoriaDe(i), categoria)), marcaDe, "Sin marca") : []
  const marca = marcasDisponibles ? vigente(elegido.marca, marcas) : TODAS

  // Lo que dejó de estar vuelve a «Todas» y no reaparece solo si la opción regresa.
  if (elegido.categoria !== categoria || (marcasDisponibles && elegido.marca !== marca)) {
    setElegido({ categoria, marca: marcasDisponibles ? marca : elegido.marca })
  }

  const puestos = (texto) => ({ texto, categoria: textoDe(categoria, categorias), marca: textoDe(marca, marcas) })

  return {
    categoria,
    marca,
    categorias,
    marcas,
    marcasDisponibles,
    activo: Boolean(categoria || marca),
    elegirCategoria: (valor) => setElegido((actual) => ({ ...actual, categoria: valor })),
    elegirMarca: (valor) => setElegido((actual) => ({ ...actual, marca: valor })),
    limpiar: () => setElegido({ categoria: TODAS, marca: TODAS }),
    filtrar: (lista) => lista.filter((i) => cumple(categoriaDe(i), categoria) && cumple(marcaDe(i), marca)),
    mensaje: (texto = "") => mensajeSinResultados(puestos(texto)),
    puestos: (texto = "") => filtrosPuestos(puestos(texto)),
  }
}
