import { useCallback, useEffect, useMemo, useState } from "react"

import { ProductContext } from "./contexts"
import { useAuth } from "../hooks/useAuth"

import {
  traerProductos,
  crearProducto,
  actualizarProducto,
  exigirUbicacion,
  desactivarProducto,
  subirImagenDeProducto,
  borrarImagenDeProducto,
  traerProveedores,
  crearProveedor,
  actualizarProveedor,
  eliminarProveedor,
  traerEmpresa,
  actualizarEmpresa,
  configurarCargosPorMedio,
} from "../lib/api/catalogos"
import { crearProductoConCodigo } from "../lib/api/codigosDeProducto"
import { traerMarcasParaBuscar } from "../lib/api/marcasParaBuscar"

function ProductProvider({ children }) {
  const { user } = useAuth()

  const [products, setProducts] = useState([])
  const [suppliers, setSuppliers] = useState([])
  const [company, setCompanyState] = useState(null)
  const [empresaCargada, setEmpresaCargada] = useState(null)
  const [error, setError] = useState("")

  const empresaId = user?.empresa_id

  /*
    Se deriva en lugar de encenderse dentro del efecto: mientras la empresa
    del usuario no coincida con la ya cargada, la pantalla está esperando.
  */
  const cargando = Boolean(empresaId) && empresaCargada !== empresaId

  const recargar = useCallback(async () => {
    const [listaProductos, listaProveedores, datosEmpresa] = await Promise.all([
      traerProductos(),
      traerProveedores(),
      traerEmpresa(),
    ])

    return { listaProductos, listaProveedores, datosEmpresa }
  }, [])

  useEffect(() => {
    if (!empresaId) {
      return
    }

    let vigente = true

    recargar()
      .then(({ listaProductos, listaProveedores, datosEmpresa }) => {
        if (!vigente) return

        setProducts(listaProductos)
        setSuppliers(listaProveedores)
        setCompanyState(datosEmpresa)
        setError("")
      })
      .catch((e) => {
        if (vigente) setError(e.message)
      })
      .finally(() => {
        if (vigente) setEmpresaCargada(empresaId)
      })

    return () => {
      vigente = false
    }
  }, [empresaId, recargar])

  const refrescarProductos = useCallback(async () => {
    setProducts(await traerProductos())
  }, [])

  /*
    La marca de cada producto, para el filtro de los buscadores (0071). Va aparte y
    después de pedir los productos: nunca los retrasa, y si falla (o falta la 0071)
    solo se oculta el filtro por marca. Se vuelve a leer al guardar un producto o
    cambiar una marca. `marcasDeProductos` es null mientras no hay una lista vigente
    de la empresa del usuario.
  */
  const [marcas, setMarcas] = useState({ empresa: null, porProducto: null })
  const [versionDeMarcas, setVersionDeMarcas] = useState(0)

  const refrescarMarcas = useCallback(() => setVersionDeMarcas((v) => v + 1), [])

  useEffect(() => {
    if (!empresaId) return undefined

    let vigente = true

    traerMarcasParaBuscar().then(
      (porProducto) => vigente && setMarcas({ empresa: empresaId, porProducto }),
      () => vigente && setMarcas({ empresa: empresaId, porProducto: null })
    )

    return () => {
      vigente = false
    }
  }, [empresaId, versionDeMarcas])

  const marcasDeProductos = marcas.empresa === empresaId ? marcas.porProducto : null

  /*
    La imagen se sube después de crear el producto porque su ruta lleva el
    id, y ese id lo asigna la base.

    Con código automático (0062) el alta va por crear_producto_con_codigo():
    código, producto y existencia inicial en una sola transacción, y un
    reintento con la misma clave devuelve el mismo producto.
  */
  const agregarProducto = useCallback(
    async (producto, imagen, { ubicacionId, codigoAutomatico = null, alCrear = null } = {}) => {
      const id = codigoAutomatico
        ? (await crearProductoConCodigo(producto, { ...codigoAutomatico, ubicacionId })).id
        : await crearProducto(producto, empresaId, { ubicacionId })

      /*
        Lo que la pantalla quiera guardar con el producto ya creado (el mínimo de
        Reabastecimiento, 0064). Va antes de la foto y no debe lanzar: si falla, el
        producto ya existe y la pantalla lo dice sin volver a crearlo.
      */
      if (alCrear) await alCrear(id)

      if (imagen) {
        const url = await subirImagenDeProducto(imagen, id, empresaId)

        // La existencia ya entró al crear: aquí solo se guarda la foto.
        await actualizarProducto(
          id,
          { ...producto, imageUrl: url },
          { empresaId, stockAnterior: producto.stock }
        )
      }

      await refrescarProductos()
      refrescarMarcas()

      return id
    },
    [empresaId, refrescarProductos, refrescarMarcas]
  )

  /*
    La existencia solo se ajusta si la pantalla da la referencia: cuánto
    hay en la ubicación elegida. Sin ella, editar es cambiar los datos del
    producto y nada más. Antes se tomaba el total global como referencia, y
    la diferencia acababa en una ubicación que no tenía ese total.
  */
  const editarProducto = useCallback(
    async (id, producto, imagen, { ubicacionId, existenciaAnterior } = {}) => {
      const anterior = products.find((p) => String(p.id) === String(id))
      const stockAnterior = existenciaAnterior ?? producto.stock

      // Antes de subir la foto: un rechazo después la dejaría huérfana.
      if (Number(producto.stock) !== Number(stockAnterior)) {
        exigirUbicacion(ubicacionId)
      }

      const conImagen = imagen
        ? { ...producto, imageUrl: await subirImagenDeProducto(imagen, id, empresaId) }
        : producto

      await actualizarProducto(id, conImagen, {
        empresaId,
        stockAnterior,
        ubicacionId,
      })

      /*
        La foto anterior se borra solo después de que la nueva quedó
        guardada: al revés, un fallo dejaría al producto sin ninguna.
      */
      const anteriorUrl = anterior?.imageUrl

      if (anteriorUrl && anteriorUrl !== conImagen.imageUrl) {
        await borrarImagenDeProducto(anteriorUrl)
      }

      await refrescarProductos()
      refrescarMarcas()
    },
    [products, empresaId, refrescarProductos, refrescarMarcas]
  )

  const quitarProducto = useCallback(
    async (id) => {
      await desactivarProducto(id)
      await refrescarProductos()
    },
    [refrescarProductos]
  )

  const refrescarProveedores = useCallback(async () => {
    setSuppliers(await traerProveedores())
  }, [])

  const agregarProveedor = useCallback(
    async (proveedor) => {
      await crearProveedor(proveedor, empresaId)
      await refrescarProveedores()
    },
    [empresaId, refrescarProveedores]
  )

  const editarProveedor = useCallback(
    async (id, proveedor) => {
      await actualizarProveedor(id, proveedor, empresaId)
      await refrescarProveedores()
    },
    [empresaId, refrescarProveedores]
  )

  const quitarProveedor = useCallback(
    async (id) => {
      await eliminarProveedor(id)
      await refrescarProveedores()
    },
    [refrescarProveedores]
  )

  const setCompany = useCallback(
    async (datos) => {
      await actualizarEmpresa(company?.id, datos)
      setCompanyState(await traerEmpresa())
    },
    [company]
  )

  /*
    Vuelve a leer la empresa: el POS lo pide cuando el servidor dice que el
    porcentaje adicional cambió desde que se cargó la pantalla.
  */
  const refrescarEmpresa = useCallback(async () => {
    setCompanyState(await traerEmpresa())
  }, [])

  const guardarCargos = useCallback(async (tasas) => {
    await configurarCargosPorMedio(tasas)
    setCompanyState(await traerEmpresa())
  }, [])

  const value = useMemo(
    () => ({
      products,
      suppliers,
      company,
      cargando,
      error,
      marcasDeProductos,

      agregarProducto,
      editarProducto,
      quitarProducto,
      refrescarProductos,
      refrescarMarcas,

      agregarProveedor,
      editarProveedor,
      quitarProveedor,

      setCompany,
      refrescarEmpresa,
      guardarCargos,
    }),
    [
      products,
      suppliers,
      company,
      cargando,
      error,
      marcasDeProductos,
      agregarProducto,
      editarProducto,
      quitarProducto,
      refrescarProductos,
      refrescarMarcas,
      agregarProveedor,
      editarProveedor,
      quitarProveedor,
      setCompany,
      refrescarEmpresa,
      guardarCargos,
    ]
  )

  return (
    <ProductContext.Provider value={value}>
      {children}
    </ProductContext.Provider>
  )
}

export default ProductProvider
