import { useCallback, useContext, useEffect, useMemo, useState } from "react"

import { ProductContext, SalesContext } from "./contexts"
import { useAuth } from "../hooks/useAuth"
import { claveDeAlcance } from "./permissions"

import {
  traerVentas,
  conFormaDeApp,
  crearVenta,
} from "../lib/api/ventas"
import { traerSaldosIniciales } from "../lib/api/saldosIniciales"

import { hasEnoughStock } from "../utils/cart"
import { EVENTO_VENTAS_SINCRONIZADAS } from "../lib/sinConexion/eventos"
import { useAlVolverALaApp } from "../hooks/useAlVolverALaApp"
import { avisarCambioDeReabastecimiento } from "../hooks/useReabastecimiento"

function SalesProvider({ children }) {
  const { user } = useAuth()

  const {
    products,
    company,
    refrescarProductos,
  } = useContext(ProductContext)

  const [filas, setFilas] = useState([])
  const [empresaCargada, setEmpresaCargada] = useState(null)
  const [error, setError] = useState("")

  /*
    Los saldos iniciales (0058) son deuda igual que las facturas a crédito, así
    que se cargan y se refrescan con ellas: una cuenta no se enseña a medias. Si
    no se pudieron leer, se dice (errorSaldosIniciales) en vez de callarlo.
  */
  const [saldosIniciales, setSaldosIniciales] = useState([])
  const [errorSaldosIniciales, setErrorSaldosIniciales] = useState("")

  const empresaId = user?.empresa_id

  // Se recarga también si cambia la ubicación, el rol o los permisos (claveDeAlcance).
  const alcance = claveDeAlcance(user)

  const cargando = Boolean(alcance) && empresaCargada !== alcance

  useEffect(() => {
    if (!alcance) {
      return
    }

    let vigente = true

    // allSettled no se rechaza: el resultado de cada lectura se mira abajo.
    void Promise.allSettled([traerVentas(), traerSaldosIniciales()]).then(([ventas, saldos]) => {
      if (!vigente) return

      if (ventas.status === "fulfilled") {
        setFilas(ventas.value)
        setError("")
      } else {
        setError(ventas.reason.message)
      }

      if (saldos.status === "fulfilled") {
        setSaldosIniciales(saldos.value)
        setErrorSaldosIniciales("")
      } else {
        setErrorSaldosIniciales(saldos.reason.message)
      }

      setEmpresaCargada(alcance)
    })

    return () => {
      vigente = false
    }
  }, [alcance])

  /*
    Los datos de la empresa son encabezado de la factura impresa, no
    parte de la venta. Aplicarlos aquí evita recargar el historial entero
    cada vez que cambian, que era donde se perdía una venta recién hecha.
  */
  const sales = useMemo(
    () => conFormaDeApp(filas, company),
    [filas, company]
  )

  const refrescarSaldosIniciales = useCallback(async () => {
    try {
      setSaldosIniciales(await traerSaldosIniciales())
      setErrorSaldosIniciales("")
    } catch (problema) {
      setErrorSaldosIniciales(problema.message)
    }
  }, [])

  const refrescarVentas = useCallback(async () => {
    const [lista] = await Promise.all([traerVentas(), refrescarSaldosIniciales()])

    setFilas(lista)

    // Las filas leídas: quien acaba de emitir una venta puede consultarla sin esperar al siguiente render.
    return lista
  }, [refrescarSaldosIniciales])

  /*
    Las ventas que sincroniza el modo sin conexión las registra el servidor
    sin pasar por aquí. Cuando avisa, se recargan el historial y el
    catálogo; si falla, queda lo que había y se verá en la próxima carga.
  */
  useEffect(() => {
    const alSincronizar = () => {
      refrescarVentas().catch(() => {})
      refrescarProductos?.().catch(() => {})
    }

    window.addEventListener(EVENTO_VENTAS_SINCRONIZADAS, alSincronizar)

    return () => window.removeEventListener(EVENTO_VENTAS_SINCRONIZADAS, alSincronizar)
  }, [refrescarVentas, refrescarProductos])

  // Lo que vendieron otros dispositivos se ve al volver a la app.
  useAlVolverALaApp(
    () => {
      refrescarVentas().catch(() => {})
      refrescarProductos?.().catch(() => {})
    },
    { activo: Boolean(empresaId) }
  )

  const buscarProducto = useCallback(
    (id) => products.find((p) => String(p.id) === String(id)),
    [products]
  )

  /*
    `existenciaDe` la da la pantalla que vende: cuánto hay en SU ubicación
    operativa. Sin ella no se valida contra el total del catálogo, que
    suma todas las ubicaciones: se rechaza.
  */
  const validarRenglones = useCallback(
    (items = [], existenciaDe) => {
      if (!Array.isArray(items)) {
        throw new Error("Los productos de la venta no son válidos.")
      }

      if (items.length === 0) {
        throw new Error("La venta debe contener al menos un producto.")
      }

      items.forEach((item) => {
        const productId = item.productId ?? item.id
        const cantidad = Number(item.qty ?? item.quantity ?? 0)

        if (!productId) {
          throw new Error("Uno de los productos no tiene identificador.")
        }

        if (!Number.isFinite(cantidad) || cantidad <= 0) {
          throw new Error(
            "La cantidad de los productos debe ser mayor que cero."
          )
        }

        const producto = buscarProducto(productId)

        if (!producto) {
          throw new Error("Uno de los productos ya no existe en el inventario.")
        }

        if (typeof existenciaDe !== "function") {
          throw new Error(
            "No se pudo comprobar la existencia de tu ubicación. Intenta de nuevo."
          )
        }

        const existencia = existenciaDe(producto)

        if (!hasEnoughStock(cantidad, existencia)) {
          throw new Error(
            `Stock insuficiente de ${producto.name}. Solo hay ${existencia} unidades disponibles.`
          )
        }
      })
    },
    [buscarProducto]
  )

  /*
    Qué se lleva el cliente, y nada más: producto y cantidad. El precio, el
    subtotal y el impuesto que muestra la pantalla son una vista previa;
    los que quedan en la factura los calcula registrar_venta_ubicacion()
    con el catálogo y la tasa de la empresa.
  */
  const armarRenglones = useCallback(
    (items = []) =>
      items.map((item) => ({
        productId: item.productId ?? item.id,
        qty: Number(item.qty ?? item.quantity ?? 1),
        ...(item.precioNegociado === undefined
          ? {}
          : { precioNegociado: item.precioNegociado, motivoNegociacion: item.motivoNegociacion }),
      })),
    []
  )

  /*
    El número de factura, los importes, el estado y la descarga de
    inventario los decide la base. La pantalla solo manda lo que el cajero
    eligió.

    Las validaciones de aquí arriba son para avisar antes, no para
    decidir: el servidor vuelve a comprobarlo todo, y el stock que manda
    es el de la ubicación que vende, no el total del catálogo.
  */
  const addSale = useCallback(
    async (venta, clave = null, { existenciaDe } = {}) => {
      if (!venta) {
        throw new Error("No se recibieron datos de la venta.")
      }

      validarRenglones(venta.items, existenciaDe)

      const renglones = armarRenglones(venta.items)
      const formaPago = venta.paymentType || venta.type || "contado"

      if (formaPago === "credito" && !venta.clientId) {
        throw new Error(
          "Para una venta a crédito debes seleccionar un cliente registrado."
        )
      }

      const nombreCliente =
        venta.customerName || venta.customer || "Consumidor Final"

      const ventaId = await crearVenta(
        {
          items: renglones,
          paymentType: formaPago,
          clientId: venta.clientId || null,
          customerName: nombreCliente,
          rtn: venta.rtn || "",
          dueDate: venta.dueDate || null,
          note: venta.note || "",
          cobros: venta.cobros || [],
          conIsv: venta.conIsv,
          ...(typeof venta.totalVisto === "number" ? { totalVisto: venta.totalVisto } : {}),
          ...(venta.exigeCaja ? { exigeCaja: true } : {}),
          regalias: venta.regalias || [],
          motivoRegalia: venta.motivoRegalia,
          detalleMotivoRegalia: venta.detalleMotivoRegalia,
        },
        { clave }
      )

      // La venta bajó existencias: el contador de Reabastecimiento no espera al minuto.
      avisarCambioDeReabastecimiento()

      const [listaVentas] = await Promise.all([
        traerVentas(),
        refrescarProductos(),
      ])

      setFilas(listaVentas)

      return conFormaDeApp(listaVentas, company).find((v) => v.id === ventaId)
    },
    [validarRenglones, armarRenglones, company, refrescarProductos]
  )

  const buscarVenta = useCallback(
    (id) => sales.find((venta) => String(venta.id) === String(id)),
    [sales]
  )

  /*
    Cobrar ya no pasa por aquí.

    Había addPayment() y deletePayment(): un abono contra una factura
    concreta, validado contra la copia en memoria de la venta y escrito en
    dos llamadas. Ahora el dinero entra por registrar_pago_cliente(), que
    reparte el pago del cliente entre sus facturas en una sola transacción
    y con la cuenta bloqueada; Cuentas por Cobrar lo llama a través de
    lib/api/cobros.js sin pasar por este contexto.

    Este contexto sigue sirviendo las ventas y sabe refrescarlas, que es lo
    que esa pantalla necesita después de cobrar.
  */

  const getSaleByInvoiceNumber = useCallback(
    (invoiceNumber) =>
      sales.find(
        (venta) => String(venta.invoiceNumber) === String(invoiceNumber)
      ),
    [sales]
  )

  /*
    Las pantallas siguen leyendo counters.invoice; la cuenta ahora la
    lleva la empresa en la base.
  */
  const counters = useMemo(
    () => ({
      invoice: company?.nextInvoice ?? 1,
      quote: company?.nextQuote ?? 1,
    }),
    [company]
  )

  const value = useMemo(
    () => ({
      sales,
      cargando,
      error,

      addSale,

      getSaleById: buscarVenta,
      getSaleByInvoiceNumber,

      refrescarVentas,
      counters,

      saldosIniciales,
      errorSaldosIniciales,
      refrescarSaldosIniciales,
    }),
    [
      sales,
      cargando,
      error,
      addSale,
      buscarVenta,
      getSaleByInvoiceNumber,
      refrescarVentas,
      counters,
      saldosIniciales,
      errorSaldosIniciales,
      refrescarSaldosIniciales,
    ]
  )

  return (
    <SalesContext.Provider value={value}>{children}</SalesContext.Provider>
  )
}

export default SalesProvider
