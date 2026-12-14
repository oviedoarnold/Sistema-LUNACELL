import { useEffect, useRef, useState } from "react"

import { sugerirCodigo, traerCatalogoDeCodigos } from "../lib/api/codigosDeProducto"

/*
  El código automático del formulario de producto (0062): LC-CAR-SAM-10001.

  Las categorías y marcas vienen de la base; aquí no hay ninguna escrita. Pedir la
  sugerencia no consume nada: el número se asigna recién al guardar, en la base, con
  la categoría bajo candado. Por eso abrir el formulario, pulsar varias veces o
  cancelar no gastan correlativos.

  El código generado vale solo para la categoría y la marca con que se pidió:
  cambiar cualquiera de las dos lo retira del campo. Si el usuario lo edita a mano,
  pasa a ser un código manual y se guarda como siempre. Un código manual nunca se
  borra al cambiar la categoría o la marca.
*/

const normalizar = (texto) => String(texto || "").trim().replace(/\s+/g, " ").toLowerCase()

const CATALOGO_VACIO = { categorias: [], marcas: [], error: "", cargado: false }

// La categoría activa del catálogo que coincide con lo escrito, sin distinguir mayúsculas.
export const categoriaDelCatalogo = (categorias, texto) =>
  categorias.find((c) => c.active && normalizar(c.name) === normalizar(texto)) || null

export function useCodigoGenerado({ abierto, esNuevo }) {
  const [catalogo, setCatalogo] = useState(CATALOGO_VACIO)
  const [sugerencia, setSugerencia] = useState(null)
  const [generando, setGenerando] = useState(false)
  const clave = useRef(null)

  // Cada vez que se abre el formulario, el catálogo vigente.
  useEffect(() => {
    if (!abierto) return undefined

    let vigente = true

    traerCatalogoDeCodigos().then(
      (datos) => vigente && setCatalogo({ ...datos, error: "", cargado: true }),
      (error) => vigente && setCatalogo({ ...CATALOGO_VACIO, error: error.message, cargado: true })
    )

    return () => {
      vigente = false
    }
  }, [abierto])

  /*
    Al abrir el formulario: sin sugerencia y, si es un producto nuevo, con su clave de
    alta. La clave es del formulario, no del intento: un reintento la repite.
  */
  /*
    El catálogo otra vez, después de crear una categoría o una marca (0063) o de que la
    base dijera que ya existía. Devuelve el nuevo para decidir con él; si falla, se
    queda el que había.
  */
  const recargar = async () => {
    const datos = await traerCatalogoDeCodigos()
    const nuevo = { ...datos, error: "", cargado: true }

    setCatalogo(nuevo)

    return nuevo
  }

  const reiniciar = (nuevo) => {
    setSugerencia(null)
    clave.current = nuevo ? crypto.randomUUID() : null
  }

  /*
    Lo que hay que hacer con el código cuando cambian la categoría o la marca: si
    era el generado, se retira; si era manual, se deja.
  */
  const codigoTrasCambio = (codigoActual) => {
    if (!sugerencia) return codigoActual

    setSugerencia(null)

    return codigoActual.trim() === sugerencia.codigo ? "" : codigoActual
  }

  const generar = async ({ categoria, marcaId }) => {
    setGenerando(true)

    try {
      const nueva = await sugerirCodigo({ categoriaId: categoria.id, marcaId })

      setSugerencia({ ...nueva, categoriaId: categoria.id, marcaId })

      return nueva.codigo
    } finally {
      setGenerando(false)
    }
  }

  // El usuario aceptó el código que la base dio como siguiente tras un SK004.
  const aceptar = (codigo) => setSugerencia((actual) => (actual ? { ...actual, codigo } : actual))

  /*
    Los datos del alta automática, o null si el código es manual: el del campo tiene
    que ser exactamente el generado, con la misma categoría y la misma marca.
  */
  const automatico = (form) => {
    const categoria = categoriaDelCatalogo(catalogo.categorias, form.category)

    if (!esNuevo || !sugerencia || form.code.trim() !== sugerencia.codigo) return null
    if (categoria?.id !== sugerencia.categoriaId || form.brandId !== sugerencia.marcaId) return null

    return { clave: clave.current, categoriaId: sugerencia.categoriaId, marcaId: sugerencia.marcaId }
  }

  return { catalogo, sugerencia, generando, recargar, reiniciar, generar, aceptar, codigoTrasCambio, automatico }
}

