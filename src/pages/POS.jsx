import { useContext, useEffect, useMemo, useState } from "react"
import { useLocation, useNavigate } from "react-router-dom"
import Swal from "sweetalert2"

import {
  FaMoneyBillWave,
  FaPlus,
  FaRegCreditCard,
  FaSearch,
  FaShoppingCart,
  FaTrash,
} from "react-icons/fa"

import EmptyState from "../components/crud/EmptyState"
import PageHeader from "../components/crud/PageHeader"
import SearchInput from "../components/crud/SearchInput"
import FiltroDeProductos from "../components/crud/FiltroDeProductos"
import { useFiltroDeProductos } from "../hooks/useFiltroDeProductos"
import { ProductContext } from "../context/contexts"
import { MiniaturaDeProducto } from "../components/ImagenDeProducto"
import { claveDeIdempotencia } from "../utils/ids"
import { SalesContext } from "../context/contexts"
import { ClientsContext } from "../context/contexts"
import { LocationsContext } from "../context/contexts"
import InvoiceTemplate from "../components/InvoiceTemplate"
import ClientAutocomplete from "../components/documents/ClientAutocomplete"
import ModalDeCliente from "../components/documents/ModalDeCliente"
import { useCarrito } from "../hooks/useCarrito"
import { useExistenciaDeMiUbicacion } from "../hooks/useExistenciaDeMiUbicacion"
import SelectorDeMedios, { AvisoDeMedios } from "../components/pagos/SelectorDeMedios"
import AvisoDeRecepciones from "../components/transfers/AvisoDeRecepciones"
import CajaDiaria from "../components/caja/CajaDiaria"
import {
  cargoDeCobros,
  cobrosDelSelector,
  etiquetaDelCargo,
  problemaDelSelector,
  selectorVacio,
  tasasDondeSeCobra,
  textoDeTasas,
} from "../utils/mediosDePago"
import { tipoDeUbicacion } from "../lib/api/ubicaciones"
import { usePreciosDeCliente } from "../hooks/usePreciosDeCliente"
import { totalesDe } from "../lib/sinConexion/venta"
import { precioSinIsv, totalesConIsvIncluido } from "../utils/isvIncluido"
import { useClienteDelDocumento } from "../hooks/useClienteDelDocumento"
import DocumentPreviewModal from "../components/documents/DocumentPreviewModal"
import TicketDeFactura from "../components/documents/TicketDeFactura"
import VentanaDeVenta from "../components/documents/VentanaDeVenta"
import { avisoDelDocumento } from "../lib/nombreDelDocumento"
import ComprobanteProvisional from "../components/sinConexion/ComprobanteProvisional"
import EstadoSinConexion from "../components/sinConexion/EstadoSinConexion"
import PrecioDeLinea from "../components/pos/PrecioDeLinea"
import OpcionesDePedido from "../components/pos/OpcionesDePedido"
import AvisoDeClientesDelDestino from "../components/pos/AvisoDeClientesDelDestino"
import PagoParcialDelPedido from "../components/pos/PagoParcialDelPedido"
import PedidoDelEnvio from "../components/pos/PedidoDelEnvio"
import { entregarPedido, traerPreciosDePedido } from "../lib/api/pedidos"
import { asociarClienteAUbicacion } from "../lib/api/carteras"
import { useClientesDelDestino } from "../hooks/useClientesDelDestino"
import { usePedidosAbiertos } from "../hooks/usePedidosAbiertos"
import { avisarCambioDePedidos } from "../hooks/useAvisosDePedidos"
import { useBloqueoDeActualizacion } from "../hooks/useBloqueoDeActualizacion"
import { esPrecioValido, necesitaMotivo, problemaDelPrecioNegociado } from "../utils/preciosNegociados"
import PanelDeVentasLocales from "../components/sinConexion/PanelDeVentasLocales"
import { useAuth } from "../hooks/useAuth"
import { useSinConexion } from "../hooks/useSinConexion"
import { CERRAR_SIN_REINTENTAR, textoSinRespuesta } from "../utils/sinRespuesta"

import {
  formatMoney,
  toISODateInDays,
  todayForDisplay,
} from "../utils/format"

import {
  calculateCartTotals,
  filterProductsBySearchText,
  hasEnoughStock,
} from "../utils/cart"
import { CAMPO_DE_CANTIDAD } from "../utils/camposNumericos"
import RegaliasDeLaVenta from "../components/pos/RegaliasDeLaVenta"
import { useRegaliasDeLaVenta } from "../hooks/useRegaliasDeLaVenta"
import { bloqueoDeRegalias } from "../utils/regalias"
import { isFiscalConfigured } from "../utils/fiscal"
import { leerPapel } from "../utils/papelDeFactura"

const ISV_POR_OMISION = 15

// Una venta en línea sin respuesta que el cajero decide reintentar.
const REINTENTAR = Symbol("reintentar")

const aProductoDeLaCopia = (p) => ({
  id: p.id,
  code: p.codigo,
  name: p.nombre,
  price: p.precio,
  category: p.categoria,
  // La marca de la copia (0071); una copia anterior no la trae.
  brand: p.marca,
  imageUrl: "",
})

const aClienteDeLaCopia = (c) => ({
  id: c.id,
  name: c.nombre,
  rtn: c.rtn,
  phone: c.telefono,
  address: c.direccion,
  email: "",
})

/*
  Qué decirle al cajero cuando no hay servidor y la ubicación no puede
  vender sin conexión.
*/
function motivoDelBloqueo(copia) {
  if (copia?.ubicacion?.emiteFiscal) {
    return "Sin conexión con el servidor. Esta ubicación emite facturas fiscales y no vende sin conexión: podrás facturar cuando vuelva la conexión."
  }

  return "Sin conexión con el servidor. Esta ubicación no está habilitada para vender sin conexión: podrás facturar cuando vuelva la conexión."
}

// El pago parcial escrito a mano: vacío es cero; con más de dos decimales no vale.
function leerPrima(texto) {
  const limpio = String(texto || "").trim()

  if (limpio === "") return 0

  return /^\d{1,10}(\.\d{1,2})?$/.test(limpio) ? Number(limpio) : null
}

function textoDelBotonDeVenta(facturando, modoSinConexion, esPedido) {
  if (esPedido) return facturando ? "Enviando…" : "Entregar y enviar pedido"

  if (facturando) return modoSinConexion ? "Guardando…" : "Registrando…"

  return modoSinConexion ? "Guardar venta sin conexión" : "Generar factura"
}

function POS() {
  const { products = [], company, refrescarEmpresa } = useContext(ProductContext)
  const { addSale } = useContext(SalesContext)

  /*
    Lo que se puede vender: la existencia de la ubicación operativa del
    usuario, la misma de la que descuenta registrar_venta_ubicacion(). El
    `stock` del catálogo es el total de todas las ubicaciones y aquí no se
    usa para nada.
  */
  const existenciasDeMiUbicacion = useExistenciaDeMiUbicacion()

  /*
    El modo sin conexión (OFF-1.3). Sin su proveedor vale null y la
    pantalla es exactamente la de siempre.

    Sin servidor (o con un perfil todavía sin confirmar) y con la ubicación
    habilitada, se vende con la copia local: productos, precios, clientes y
    existencia tal como se descargaron, menos lo que este teléfono ya vendió
    y el servidor no confirmó. La venta se guarda en el teléfono con un
    comprobante provisional; nunca se presenta como factura.
  */
  const sinConexion = useSinConexion()
  const { user, hasPermission, permissions, isAdmin } = useAuth()
  const puedeNegociar = hasPermission(permissions.POS)
  const sinServidor =
    Boolean(sinConexion) &&
    (Boolean(user?.sinConexion) || sinConexion.conexion === "sin_red" || sinConexion.conexion === "sin_servidor")
  const modoSinConexion = sinServidor && Boolean(sinConexion?.ubicacionAutorizada)
  const bloqueadoSinConexion = sinServidor && !modoSinConexion
  const copiaLocal = modoSinConexion ? sinConexion.copia : null
  const mostrarEstado =
    Boolean(sinConexion) &&
    (sinConexion.ubicacionAutorizada ||
      sinConexion.ventas.length > 0 ||
      sinConexion.ventasDeOtrosUsuarios > 0 ||
      sinServidor ||
      sinConexion.actualizacionPendiente)

  const productosDeLaCopia = useMemo(() => (copiaLocal?.productos || []).map(aProductoDeLaCopia), [copiaLocal])
  const clientesDeLaCopia = useMemo(() => (copiaLocal?.clientes || []).map(aClienteDeLaCopia), [copiaLocal])
  const productosEnVenta = modoSinConexion ? productosDeLaCopia : products

  const disponibleSinConexion = sinConexion?.disponibleDe
  const existenciaDe = useMemo(
    () => (modoSinConexion ? (producto) => disponibleSinConexion(producto?.id) : existenciasDeMiUbicacion.existenciaDe),
    [modoSinConexion, disponibleSinConexion, existenciasDeMiUbicacion.existenciaDe]
  )
  const existenciaLista = modoSinConexion || existenciasDeMiUbicacion.lista

  const [panelAbierto, setPanelAbierto] = useState(false)
  const [comprobante, setComprobante] = useState(null)

  /*
    La tasa sale de la configuración de la empresa. Tenerla fija aquí
    hacía que cambiarla en Configuración no afectara lo que se cobra.
  */
  const tasaDeLaEmpresa = Number(
    modoSinConexion ? copiaLocal?.empresa?.tasaIsv ?? ISV_POR_OMISION : company?.taxRate ?? ISV_POR_OMISION
  )

  /*
    La casilla de ISV nace marcada solo en la tienda, y el vendedor la cambia si
    hace falta. Hasta saber el tipo de la ubicación no se puede facturar: una venta
    de la tienda no debe salir sin ISV por haber pulsado antes de tiempo.
  */
  const ubicacionId = user?.locationId || ""
  const [tipoEnLinea, setTipoEnLinea] = useState()
  const [isvElegido, setIsvElegido] = useState(null)

  /*
    Enviar un pedido a otra ubicación (0045): esta entrega y descuenta, la otra
    factura. Solo con conexión y hacia una ubicación activa que facture. Si la
    conexión se cae con el modo elegido, el pedido no se envía: no se convierte
    en una venta de aquí.
  */
  const { locations = [], refrescar: refrescarUbicaciones } = useContext(LocationsContext) || {}
  const [operacion, setOperacion] = useState("venta")
  const [destinoId, setDestinoId] = useState("")
  const [primaTexto, setPrimaTexto] = useState("")
  // «Hacer pago parcial»: sin marcarla, el pedido a crédito no lleva ningún cobro.
  const [pagoParcial, setPagoParcial] = useState(false)
  const destinos = useMemo(
    () => locations.filter((u) => u.active && u.sells && String(u.id) !== String(ubicacionId)),
    [locations, ubicacionId]
  )
  const esPedido = operacion === "pedido"
  const puedeEnviarPedido = Boolean(ubicacionId) && !modoSinConexion && destinos.length > 0
  const destino = esPedido ? destinos.find((u) => String(u.id) === String(destinoId)) || null : null
  const nombreDeAqui = locations.find((u) => String(u.id) === String(ubicacionId))?.name || ""

  /*
    El porcentaje adicional de tarjeta y enlace: el de la empresa, o el de la copia
    local sin conexión, y solo si esta ubicación lo cobra (0067); si no, rige 0 y no
    aparece la línea del cargo. Lo mismo vale para el pedido, que se cobra aquí. Si
    el administrador cambia el porcentaje o la ubicación, el servidor rechaza lo
    calculado con lo anterior y la pantalla lo vuelve a leer.
  */
  const cobraAqui = modoSinConexion
    ? copiaLocal?.ubicacion?.cobraCargo
    : locations.find((u) => String(u.id) === String(ubicacionId))?.chargesFee
  const tasasDeCargo = tasasDondeSeCobra(modoSinConexion ? copiaLocal?.empresa?.cargos : company?.cargos, cobraAqui)

  useEffect(() => {
    if (!ubicacionId || modoSinConexion) return undefined

    let vigente = true

    void tipoDeUbicacion(ubicacionId).then((tipo) => {
      if (vigente) setTipoEnLinea(tipo)
    })

    return () => {
      vigente = false
    }
  }, [ubicacionId, modoSinConexion])

  const tipoDeMiUbicacion = modoSinConexion ? copiaLocal?.ubicacion?.tipo : tipoEnLinea
  const tipoPendiente = !modoSinConexion && Boolean(ubicacionId) && tipoEnLinea === undefined
  /*
    Los precios incluyen el ISV (0069) donde lo decidió el administrador: en la
    ubicación fiscal que factura (la propia, o el destino del pedido). Ahí el ISV
    se saca del precio, y la venta siempre lo lleva. Sin conexión no aplica: una
    ubicación fiscal no vende sin conexión.
  */
  const ubicacionQueFactura = esPedido ? destino : locations.find((u) => String(u.id) === String(ubicacionId))
  /*
    Caja diaria (0070) de la ubicación propia. «Exigir apertura» solo cambia por qué
    función viaja la venta en línea: la base decide si la rechaza. Sin conexión no aplica.
  */
  const miUbicacion = locations.find((u) => String(u.id) === String(ubicacionId)) || null
  const exigeCaja = !modoSinConexion && Boolean(miUbicacion?.requiresCashOpening)
  const [pedirCaja, setPedirCaja] = useState(0)
  const [ventasRegistradas, setVentasRegistradas] = useState(0)
  const isvIncluido = !modoSinConexion && Boolean(ubicacionQueFactura?.pricesIncludeTax) && tasaDeLaEmpresa > 0
  // En un pedido manda el destino: si factura con numeración fiscal, lleva ISV siempre.
  const isvFijo = esPedido ? Boolean(destino?.fiscal) : isvIncluido
  const conIsv = isvFijo || (esPedido ? isvElegido ?? destino?.type === "tienda" : isvElegido ?? tipoDeMiUbicacion === "tienda")
  /*
    En la ubicación fiscal el total que vio el vendedor viaja con la venta: si la
    propiedad cambió con el carrito abierto, la base lo rechaza en vez de cobrar otro.
  */
  const mandaTotalVisto = !modoSinConexion && Boolean(ubicacionQueFactura?.fiscal)
  const tasaISV = conIsv ? tasaDeLaEmpresa : 0
  let tituloDeLaCasillaIsv
  if (isvIncluido) tituloDeLaCasillaIsv = "En esta ubicación los precios ya incluyen el ISV: la venta siempre lo lleva"
  else if (isvFijo) tituloDeLaCasillaIsv = "La ubicación que factura emite facturas fiscales: lleva ISV"

  /*
    Identifica al intento de cobro, no al clic. Se conserva mientras la
    venta no se haya emitido: si el cajero vuelve a pulsar porque la red
    tardo y no vio respuesta, viaja la misma clave y la base devuelve la
    factura que ya existe en vez de emitir otra. Se renueva al limpiar la
    venta, que es cuando empieza un cobro distinto.
  */
  const [claveDeVenta, setClaveDeVenta] = useState(claveDeIdempotencia)

  const [facturando, setFacturando] = useState(false)

  // Una venta o un pedido que se está enviando no se interrumpe por actualizar.
  useBloqueoDeActualizacion(facturando, "venta")
  const { clients: clientesEnLinea = [], addClient } = useContext(ClientsContext)
  const clients = modoSinConexion ? clientesDeLaCopia : clientesEnLinea

  /*
    En «Enviar pedido» el cliente es de la cartera de la ubicación que factura (0059) y
    el selector muestra esa cartera, la que da la base (0060): la misma para el
    administrador y el vendedor. En «Vender aquí», la de siempre.
  */
  const clientesDelDestino = useClientesDelDestino(esPedido && !sinServidor ? destino?.id || "" : "")
  const clientesDelSelector = esPedido ? clientesDelDestino.clientes : clients
  const esClienteDelDestino = (cliente) => clientesDelDestino.clientes.some((c) => String(c.id) === String(cliente?.id))

  /*
    Registrar un cliente nuevo. En un pedido solo el administrador, y en la cartera del
    destino: el vendedor no registra en una cartera ajena (ni, por error, en la suya). Si
    el RTN ya es de un cliente de la empresa, no se duplica: se ofrece agregar ese cliente
    a la cartera del destino.
  */
  const registrarCliente = async (cliente) => {
    if (!esPedido) return addClient(cliente)

    if (!isAdmin || !destino) throw new Error(`Pide a ${destino?.name || "la ubicación que factura"} o al administrador que registre al cliente.`)

    const rtn = String(cliente.rtn || "").replace(/\D/g, "")
    const existente = rtn ? clients.find((c) => String(c.rtn || "").replace(/\D/g, "") === rtn) : null

    if (existente) {
      const agregar = await Swal.fire({
        icon: "question",
        title: "Ese cliente ya existe",
        text: `${existente.name} ya está registrado con ese RTN. ¿Agregarlo a la cartera de ${destino.name}?`,
        showCancelButton: true,
        confirmButtonText: "Agregar a la cartera",
        cancelButtonText: "Volver",
      })

      if (!agregar.isConfirmed) throw new Error("No se registró: ese RTN ya es de un cliente de la empresa.")

      await asociarClienteAUbicacion(existente.id, destino.id)
      clientesDelDestino.recargar()

      return existente
    }

    const creado = await addClient(cliente, { ubicacionId: destino.id })
    clientesDelDestino.recargar()

    return creado
  }

  const location = useLocation()
  const navigate = useNavigate()

  const saleDraft = location.state?.saleDraft

  const [search, setSearch] = useState("")
  const [paymentType, setPaymentType] = useState("contado")
  const [medios, setMedios] = useState(selectorVacio)

  const [buyerRTN, setBuyerRTN] = useState(
    () => saleDraft?.rtn || ""
  )

  const [dueDate, setDueDate] = useState(toISODateInDays(30))

  /*
    El carrito y el alta de cliente son los mismos que en cotizaciones y
    viven en hooks compartidos. Se renombran al vocabulario que ya usaba
    esta pantalla para no reescribir el resto del archivo.
  */
  const {
    lineas: lineasDelCarrito,
    cantidadPedida: qtyMap,
    setCantidadPedida: setQtyMap,
    agregar: addToCartWithQty,
    quitar: removeFromCart,
    cambiarCantidad: changeQuantity,
    vaciar: vaciarCarrito,
    disponibleDe: availableStockFor,
  } = useCarrito({
    productos: productosEnVenta,
    lineasIniciales: saleDraft?.cart || [],
    existenciaDe,
  })

  const {
    busqueda: clientSearch,
    seleccionado: selectedClient,
    formulario: clientForm,
    setFormulario: setClientForm,
    modalAbierto: clientModalOpen,
    guardando: guardandoCliente,
    seleccionar: handleSelectClient,
    escribirBusqueda: handleClientSearchChange,
    soltar: handleClearClient,
    abrirAlta: openNewClientModal,
    cerrarAlta: cerrarModalDeCliente,
    guardarNuevo: saveNewClient,
  } = useClienteDelDocumento({
    addClient: registrarCliente,
    busquedaInicial: saleDraft?.clientName || "",
    clienteInicial:
      clients.find(
        (candidate) =>
          String(candidate.id) === String(saleDraft?.clientId)
      ) || null,
    // El RTN del comprador acompaña al cliente que se elija.
    alCambiar: (cliente) => setBuyerRTN(cliente?.rtn || ""),
  })

  const [previewOpen, setPreviewOpen] = useState(false)
  const [previewSale, setPreviewSale] = useState(null)
  const [previewMode, setPreviewMode] = useState("preview")

  /*
    Se limpia el borrador del historial para que recargar la pagina
    no vuelva a cargar la cotizacion ya facturada.
  */
  useEffect(() => {
    if (!saleDraft) return

    navigate("/pos", {
      replace: true,
      state: null,
    })

    Swal.fire({
      icon: "success",
      title: "Cotización cargada",
      text: `Se cargaron los productos de ${saleDraft.quoteNumber}. Revisa antes de facturar.`,
    })
  }, [saleDraft, navigate])

  /*
    El precio de cada producto para este cliente, y primero sus habituales. Las
    líneas del carrito también lo toman de aquí: cambiar de cliente las actualiza
    sin tocar lo que se pidió. Quien decide al facturar es el servidor (0042).
  */
  /*
    En un pedido el cliente tiene que ser de la cartera del destino: si al cambiar de
    destino (o al volver a cargarla) ya no está, se suelta, y con él sus precios. Una
    lista que todavía carga o que falló no suelta a nadie: el envío espera.
  */
  const clienteFueraDelDestino = esPedido && Boolean(selectedClient?.id) && clientesDelDestino.listo && !esClienteDelDestino(selectedClient)

  /*
    ¿Pedido nuevo o agregar el envío a uno abierto del cliente? (0061). La elección vale
    para ese destino y ese cliente: si cambia cualquiera de los dos, vuelve a «nuevo» y
    hay que elegir otra vez.
  */
  const claveDelEnvio = `${destino?.id || ""}|${selectedClient?.id || ""}`
  const [eleccionDelEnvio, setEleccionDelEnvio] = useState({ clave: claveDelEnvio, modo: "nuevo" })

  // Cualquier cambio de destino o de cliente la anula, también si después se vuelve al mismo.
  if (eleccionDelEnvio.clave !== claveDelEnvio) setEleccionDelEnvio({ clave: claveDelEnvio, modo: "nuevo" })

  const elegirPedidoDelEnvio = (eleccion) => setEleccionDelEnvio({ ...eleccion, clave: claveDelEnvio })
  const pedidosAbiertos = usePedidosAbiertos(
    destino?.id || "",
    selectedClient?.id || "",
    esPedido && !sinServidor && eleccionDelEnvio.modo === "agregar"
  )

  useEffect(() => {
    if (clienteFueraDelDestino) handleClearClient()
  }, [clienteFueraDelDestino, handleClearClient])

  const {
    precios: preciosDelCliente,
    cargando: preciosCargando,
    fallo: preciosFallo,
    recargar: recargarPrecios,
  } = usePreciosDeCliente({
    clienteId: selectedClient?.id || null,
    ubicacionId: user?.locationId || null,
    // En un pedido factura el destino: valen sus precios, no los de aquí.
    destinoId: esPedido ? destino?.id || null : null,
    sinConexion: modoSinConexion,
    copia: copiaLocal,
  })

  const catalogoDelCliente = useMemo(() => {
    const conPrecio = productosEnVenta.map((producto) => {
      const especial = preciosDelCliente[producto.id]

      return especial === undefined ? producto : { ...producto, price: especial, precioEspecial: true }
    })

    return [
      ...conPrecio.filter((p) => p.precioEspecial),
      ...conPrecio.filter((p) => !p.precioEspecial),
    ]
  }, [productosEnVenta, preciosDelCliente])

  /*
    El precio negociado vale solo para esta venta y manda sobre los demás. Se escribe
    directo en la línea: se guarda lo escrito y el motivo. Igual al de referencia no
    es una negociación: pasa si al cambiar de cliente coinciden. Lo que no sea un
    precio válido deja la línea con su referencia y no deja facturar.
  */
  const [negociaciones, setNegociaciones] = useState({})

  const cart = useMemo(
    () =>
      lineasDelCarrito.map((linea) => {
        const producto = catalogoDelCliente.find((p) => String(p.id) === String(linea.id))
        const base = producto ? { ...linea, price: producto.price, precioEspecial: Boolean(producto.precioEspecial) } : linea
        const referencia = Number(base.price)
        const negociacion = negociaciones[linea.id]

        if (!negociacion) return { ...base, precioReferencia: referencia }

        const conEscrito = { ...base, precioReferencia: referencia, precioEscrito: negociacion.texto }
        const problema = problemaDelPrecioNegociado(negociacion.texto, referencia, negociacion.motivo)
        const valor = Number(negociacion.texto)

        if (!esPrecioValido(negociacion.texto)) return { ...conEscrito, problemaDePrecio: problema }

        if (valor === referencia) return conEscrito

        return {
          ...conEscrito,
          price: valor,
          negociado: true,
          motivoNegociacion: necesitaMotivo(valor, referencia) ? negociacion.motivo || null : null,
          problemaDePrecio: problema,
        }
      }),
    [lineasDelCarrito, catalogoDelCliente, negociaciones]
  )

  // Un producto que sale del carrito pierde su negociación: al volver, usa su precio.
  const negociacionesSobrantes = Object.keys(negociaciones).filter(
    (id) => !lineasDelCarrito.some((linea) => String(linea.id) === id)
  )

  if (negociacionesSobrantes.length > 0) {
    setNegociaciones(
      Object.fromEntries(Object.entries(negociaciones).filter(([id]) => !negociacionesSobrantes.includes(id)))
    )
  }

  // Un precio no válido o un motivo que falta: la venta no se confirma.
  const precioPendiente = cart.some((linea) => linea.problemaDePrecio)

  /*
    Regalías (0054): productos sin cargo para el cliente de esta venta. Se
    regala de la misma ubicación, así que lo disponible es la existencia menos
    lo que ya se vende. Sin conexión, en un pedido, sin cliente registrado o en
    una factura fiscal no se registran; la base vuelve a comprobarlo todo.
  */
  const puedeRegalar = hasPermission(permissions.REGALIAS)
  const productoPorId = (id) => productosEnVenta.find((p) => String(p.id) === String(id))
  const nombreDelProducto = (id) => productoPorId(id)?.name || "el producto"
  const disponibleParaRegalar = (id) => {
    const producto = productoPorId(id)
    const vendido = cart.filter((linea) => String(linea.id) === String(id)).reduce((suma, linea) => suma + Number(linea.quantity || 0), 0)

    return producto ? Math.max(existenciaDe(producto) - vendido, 0) : 0
  }
  /*
    Si la base emitirá esta venta como factura fiscal: la ubicación emite factura y la
    empresa tiene la numeración completa. Decide las regalías y el papel de la vista
    previa; la base lo vuelve a decidir al guardar.
  */
  const ventaFiscal = Boolean(locations.find((u) => String(u.id) === String(ubicacionId))?.fiscal) && isFiscalConfigured(company?.fiscal)
  const regalias = useRegaliasDeLaVenta(disponibleParaRegalar)
  const llevaRegalias = regalias.renglones.length > 0
  const bloqueoRegalias = bloqueoDeRegalias({
    sinConexion: sinServidor,
    esPedido,
    clienteRegistrado: Boolean(selectedClient?.id),
    ventaFiscal,
  })

  const validarRegalias = () => {
    const problema = bloqueoRegalias || regalias.problema(nombreDelProducto)

    if (problema) Swal.fire({ icon: "warning", title: "Revisa las regalías", text: problema })

    return !problema
  }

  // Lo que se entrega sin cargo, para la factura y su vista previa.
  const regaliasParaElDocumento = () =>
    regalias.paraEnviar().map((r) => ({
      ...r,
      name: nombreDelProducto(r.productId),
      code: productoPorId(r.productId)?.code || "",
      motivo: regalias.motivo,
      detalleMotivo: regalias.detalle,
    }))

  const restaurarPrecio = (id) => {
    setNegociaciones((actuales) => Object.fromEntries(Object.entries(actuales).filter(([clave]) => clave !== String(id))))
  }

  const escribirPrecio = (id, texto) => {
    setNegociaciones((actuales) => ({ ...actuales, [id]: { motivo: "", ...actuales[id], texto } }))
  }

  const elegirMotivo = (id, motivo) => {
    setNegociaciones((actuales) => ({ ...actuales, [id]: { ...actuales[id], motivo } }))
  }

  // Al salir del campo: un precio válido queda con dos decimales; el de referencia, sin negociación.
  const terminarPrecio = (linea) => {
    const texto = negociaciones[linea.id]?.texto

    if (texto === undefined || !esPrecioValido(texto)) return

    if (Number(texto) === linea.precioReferencia) {
      restaurarPrecio(linea.id)
      return
    }

    escribirPrecio(linea.id, Number(texto).toFixed(2))
  }

  /*
    Avisa si un producto que ya estaba en el carrito cambió de precio. Se compara
    al terminar de cargar: mientras carga, el precio general es solo de paso.
  */
  const [preciosVistos, setPreciosVistos] = useState({})
  const [avisoDePrecios, setAvisoDePrecios] = useState("")
  const firmaDePrecios = cart.map((l) => `${l.id}:${l.precioReferencia}`).join("|")
  const [firmaVista, setFirmaVista] = useState("")

  if (!preciosCargando && firmaDePrecios !== firmaVista) {
    const cambio = cart.some((l) => preciosVistos[l.id] !== undefined && preciosVistos[l.id] !== l.precioReferencia)

    setFirmaVista(firmaDePrecios)
    setPreciosVistos(Object.fromEntries(cart.map((l) => [l.id, l.precioReferencia])))

    if (cambio) {
      const conservados = cart.some((l) => l.negociado) ? " Se conservan los precios negociados." : ""

      setAvisoDePrecios(
        selectedClient
          ? `Precios actualizados para ${selectedClient.name}.${conservados}`
          : `Precios actualizados: se usan los precios generales.${conservados}`
      )
    }
  }

  /*
    Categoría y marca sobre lo que ya filtró el texto. Solo cambia lo que se ve: el
    carrito, sus cantidades y precios no se tocan. Sin conexión, la marca sale de la
    copia; una copia anterior, sin marcas, solo oculta ese selector.
  */
  const filtroDeLaCopia = modoSinConexion
    ? { marcaDe: (p) => p.brand ?? "", marcasDisponibles: Boolean(copiaLocal?.marcasDisponibles) }
    : {}
  const filtro = useFiltroDeProductos(catalogoDelCliente, filtroDeLaCopia)

  const porTexto = useMemo(
    () =>
      filterProductsBySearchText(
        catalogoDelCliente,
        search
      ),
    [catalogoDelCliente, search]
  )

  const filteredProducts = filtro.filtrar(porTexto)

  const {
    subtotal,
    tax,
    total,
  } = useMemo(
    () =>
      isvIncluido
        ? totalesConIsvIncluido(cart.map((item) => ({ precio: item.price, cantidad: item.quantity })), tasaISV)
        : calculateCartTotals(cart, tasaISV),
    [cart, tasaISV, isvIncluido]
  )

  /*
    El total que se reparte entre los medios, con la misma fórmula que la base:
    redondeo por línea e ISV sobre el subtotal. Si el precio cambió desde que se
    cargó el catálogo, el servidor lo rechaza en vez de cobrar otro importe.
  */
  const totalACobrar = useMemo(
    () =>
      isvIncluido
        ? total
        : totalesDe(cart.map((item) => ({ precio_unitario: item.price, cantidad: item.quantity })), tasaISV).total,
    [cart, tasaISV, isvIncluido, total]
  )

  /*
    Un pedido a crédito puede llevar un pago parcial cobrado aquí (en la base,
    la «prima»): los medios se reparten ese pago y no el total. Solo cuenta con
    la casilla marcada; sin ella, no lleva medios ni cobros.
  */
  const prima = esPedido && paymentType === "credito" && pagoParcial ? leerPrima(primaTexto) : 0
  const conPrima = esPedido && paymentType === "credito" && prima > 0
  const llevaMedios = paymentType === "contado" || conPrima
  const totalDeLosMedios = conPrima ? prima : totalACobrar

  const cobrosDeLaVenta = () => (llevaMedios ? cobrosDelSelector(medios, totalDeLosMedios, tasasDeCargo) : [])

  // Mientras los medios no sumen el total, la venta no se puede confirmar.
  const mediosSinCuadrar =
    llevaMedios && problemaDelSelector(medios, totalDeLosMedios, tasasDeCargo) !== null

  // Lo que tarjeta y enlace suman a lo que paga el comprador.
  const cargo = cargoDeCobros(cobrosDeLaVenta())

  // Productos distintos y unidades son cifras diferentes: dos cargadores son un producto.
  const unidades = cart.reduce((suma, item) => suma + Number(item.quantity), 0)

  const handlePaymentTypeChange = (
    type
  ) => {
    setPaymentType(type)
    setMedios(selectorVacio())
    setPrimaTexto("")
    setPagoParcial(false)

    // En un pedido el cliente siempre es uno registrado: vale para las dos formas.
    if (!esPedido) handleClearClient()

    if (type === "credito") {
      setDueDate(toISODateInDays(30))
    }
  }

  const validateSale = () => {
    if (bloqueadoSinConexion) {
      Swal.fire({
        icon: "warning",
        title: "No se puede facturar sin conexión",
        text: motivoDelBloqueo(sinConexion?.copia),
      })

      return false
    }

    if (!existenciaLista) {
      Swal.fire({
        icon: "warning",
        title: "No se puede facturar todavía",
        text: existenciasDeMiUbicacion.motivo,
      })

      return false
    }

    if (cart.length === 0) {
      Swal.fire({
        icon: "warning",
        title: "Factura vacía",
        text:
          "Agrega al menos un producto antes de continuar.",
      })

      return false
    }

    for (const item of cart) {
      const product = productosEnVenta.find(
        (candidate) =>
          String(candidate.id) ===
          String(item.id)
      )

      if (!product) {
        Swal.fire({
          icon: "error",
          title:
            "Producto no encontrado",
          text: `${item.name} ya no existe en el inventario.`,
        })

        return false
      }

      const existencia = existenciaDe(product)

      if (
        !hasEnoughStock(
          item.quantity,
          existencia
        )
      ) {
        Swal.fire({
          icon: "warning",
          title:
            "Stock insuficiente",
          text: `${item.name} solo tiene ${existencia} unidades disponibles.`,
        })

        return false
      }
    }

    if (
      paymentType === "credito" &&
      !selectedClient
    ) {
      Swal.fire({
        icon: "warning",
        title: "Cliente requerido",
        text:
          "Para vender al crédito debes seleccionar un cliente registrado.",
      })

      return false
    }

    if (esPedido && !validarPedido()) {
      return false
    }

    if (llevaRegalias && !validarRegalias()) {
      return false
    }

    if (
      paymentType === "credito" &&
      !dueDate
    ) {
      Swal.fire({
        icon: "warning",
        title: "Fecha requerida",
        text:
          "Indica la fecha de vencimiento de la venta a crédito.",
      })

      return false
    }

    return true
  }

  // Lo propio de un pedido, además de lo que se exige a cualquier venta.
  const validarPedido = () => {
    let problema = null

    if (!destino) problema = ["Ubicación requerida", "Elige la ubicación que va a facturar el pedido."]
    else if (!selectedClient) problema = ["Cliente requerido", "Un pedido para otra ubicación necesita un cliente registrado."]
    else if (!esClienteDelDestino(selectedClient)) problema = ["Cliente de otra cartera", `Elige un cliente de la cartera de ${destino.name}.`]
    else if (prima === null) problema = ["Pago parcial no válido", "Escribe el monto del pago parcial con hasta dos decimales."]
    else if (pagoParcial && paymentType === "credito" && prima === 0) problema = ["Falta el pago parcial", "Escribe cuánto entrega el cliente, o desmarca «Hacer pago parcial»."]
    else if (prima >= totalACobrar) problema = ["Pago parcial no válido", "El pago parcial debe ser menor que el total. Si el cliente paga todo, envíalo al contado."]
    else if (eleccionDelEnvio.modo === "agregar" && !eleccionDelEnvio.id) problema = ["Elige el pedido", "Elige el pedido abierto al que se agrega este envío, o crea un pedido nuevo."]

    if (problema) Swal.fire({ icon: "warning", title: problema[0], text: problema[1] })

    return !problema
  }

  const getCustomerName = () => {
    if (selectedClient) {
      return selectedClient.name
    }

    if (
      paymentType === "contado" &&
      clientSearch.trim()
    ) {
      return clientSearch.trim()
    }

    return "Consumidor Final"
  }

  /*
    Lo mismo que dirá la factura: el encabezado de la empresa y quién la emite. El
    número queda «VISTA PREVIA» para que no se confunda con un documento emitido.
  */
  const buildPreviewSale = () => ({
    invoiceNumber: "VISTA PREVIA",
    date: todayForDisplay(),
    locationId: ubicacionId || null,

    company: {
      name: company?.name || "",
      address: company?.address || "",
      phone: company?.phone || "",
      // Razón social y correo (0066): el ticket de vista previa los muestra como el final.
      razonSocial: company?.razonSocial || "",
      correo: company?.correo || "",
      currency: company?.currency || "L",
      taxRate: tasaISV,
    },

    soldBy: user?.name || "",

    clientId:
      selectedClient?.id || null,

    clientName:
      getCustomerName(),

    client:
      getCustomerName(),

    clientPhone:
      selectedClient?.phone || "",

    clientAddress:
      selectedClient?.address || "",

    rtn:
      buyerRTN.trim() ||
      selectedClient?.rtn ||
      "",

    // Con el ISV incluido, cada línea muestra el precio sin ISV, como la factura que guardará la base.
    items: cart.map((item) => {
      const price = isvIncluido ? precioSinIsv(item.price, tasaISV) : item.price

      return {
        productId: item.id,
        code: item.code,
        name: item.name,
        qty: item.quantity,
        price,
        subtotal: isvIncluido ? Math.round(price * 100 * item.quantity) / 100 : price * item.quantity,
      }
    }),

    subtotal,
    tax,
    taxRate: tasaISV,
    total,
    cargo,
    cobros: cobrosDeLaVenta(),
    regalias: regaliasParaElDocumento(),

    paymentType,

    dueDate:
      paymentType === "credito"
        ? dueDate
        : null,

    status:
      paymentType === "credito"
        ? "pendiente"
        : "pagada",
  })

  const buildSalePayload = () => ({
    items: cart.map((item) => ({
      id: item.id,
      productId: item.id,
      qty: item.quantity,
      price: item.price,
      ...(item.negociado ? { precioNegociado: item.price, motivoNegociacion: item.motivoNegociacion } : {}),
    })),

    type: paymentType,
    paymentType,

    clientId:
      selectedClient?.id || null,

    customerName:
      getCustomerName(),

    customer:
      getCustomerName(),

    rtn:
      buyerRTN.trim() ||
      selectedClient?.rtn ||
      "",

    dueDate:
      paymentType === "credito"
        ? dueDate
        : null,

    subtotal,
    tax,
    total,
    note: "",
    cobros: cobrosDeLaVenta(),
    conIsv,
    ...(mandaTotalVisto ? { totalVisto: totalACobrar } : {}),
    ...(exigeCaja ? { exigeCaja: true } : {}),
    regalias: llevaRegalias ? regalias.paraEnviar() : [],
    motivoRegalia: regalias.motivo,
    detalleMotivoRegalia: regalias.detalle.trim(),
  })

  /*
    La venta tal como se guardaría sin conexión, para la vista previa del
    comprobante provisional.
  */
  const buildVentaSinConexion = () => ({
    numeroProvisional: "VISTA PREVIA",
    registradaEn: new Date().toISOString(),
    renglones: cart.map((item) => ({
      producto_id: item.id,
      codigo: item.code || "",
      nombre: item.name,
      cantidad: Number(item.quantity),
      precio_unitario: Number(item.price),
    })),
    tasaIsv: tasaISV,
    cobros: cobrosDeLaVenta(),
    formaPago: paymentType,
    nombreCliente: getCustomerName(),
    rtnComprador: buyerRTN.trim() || selectedClient?.rtn || "",
    fechaVencimiento: paymentType === "credito" ? dueDate : null,
  })

  /*
    En una ubicación fiscal la vista previa sale en el papel que eligió este dispositivo
    para la factura: el ancho del ticket, o null si eligió carta. Se lee al abrirla porque
    se puede cambiar en la ventana de la factura guardada. Sin factura fiscal, carta.
  */
  const anchoDelTicketDeVistaPrevia = () => {
    if (!ventaFiscal) return null

    const papel = leerPapel()

    return papel.formato === "ticket" ? papel.ancho : null
  }

  const openPreview = () => {
    if (!validateSale()) return

    setPreviewMode("preview")
    setPreviewSale(
      modoSinConexion ? { sinConexion: true, venta: buildVentaSinConexion() } : { ...buildPreviewSale(), ticket: anchoDelTicketDeVistaPrevia() }
    )
    setPreviewOpen(true)
  }

  const clearSaleForm = () => {
    // Termino un cobro: el siguiente es una operacion distinta.
    setClaveDeVenta(claveDeIdempotencia())

    vaciarCarrito()
    setSearch("")
    filtro.limpiar()
    setPaymentType("contado")
    setMedios(selectorVacio())
    setIsvElegido(null)
    setOperacion("venta")
    setPagoParcial(false)
    setDestinoId("")
    setPrimaTexto("")
    setAvisoDePrecios("")
    setNegociaciones({})
    regalias.vaciar()
    handleClearClient()
    setDueDate(toISODateInDays(30))
  }

  /*
    Guarda la venta en el teléfono. `claveEnLinea` es la del intento en
    línea que se quedó sin respuesta, si la venta nace de uno: antes de
    enviarla se comprobará si ese intento ya se había registrado.
  */
  const guardarSinConexion = async ({ claveEnLinea = null } = {}) => {
    try {
      const venta = await sinConexion.guardarVentaSinConexion({
        carrito: cart.map((item) => ({
          productoId: item.id,
          cantidad: Number(item.quantity),
          ...(item.negociado ? { precioNegociado: item.price, motivoNegociacion: item.motivoNegociacion } : {}),
        })),
        formaPago: paymentType,
        clienteId: selectedClient?.id || null,
        nombreCliente: getCustomerName(),
        rtnComprador: buyerRTN.trim() || selectedClient?.rtn || "",
        fechaVencimiento: paymentType === "credito" ? dueDate : null,
        /*
          Si nace de un intento en línea sin respuesta, queda escrito: si el
          vendedor cambia de ubicación antes de sincronizar, no se puede
          comprobar ese intento y un administrador lo revisa en conciliación.
        */
        nota: claveEnLinea ? `Intento en línea sin respuesta: ${claveEnLinea}` : "",
        claveEnLinea,
        cobros: cobrosDeLaVenta(),
        conIsv,
      })

      setPreviewOpen(false)
      setPreviewSale(null)
      setComprobante(venta)
      clearSaleForm()

      Swal.fire({
        icon: "success",
        title: "Venta guardada en este teléfono",
        text: `Comprobante provisional ${venta.numeroProvisional}. Queda pendiente de sincronizar: no es una factura. El número de factura lo asigna el servidor al sincronizar.`,
      })

      return venta
    } catch (error) {
      Swal.fire({
        icon: "error",
        title: "No se pudo guardar la venta",
        text: error?.message || "No se pudo guardar la venta en este teléfono.",
      })

      return null
    }
  }

  // Sin respuesta del servidor: la venta pudo haberse registrado o no.
  const preguntarSinRespuesta = async () => {
    const eleccion = await Swal.fire({
      icon: "warning",
      title: "No hubo respuesta del servidor",
      text: textoSinRespuesta(
        "La venta pudo haberse registrado o no. Reintentar es seguro: esta misma venta no se duplica. Si sigues sin conexión, guárdala en este teléfono: antes de enviarla se comprobará si ya se había registrado."
      ),
      showDenyButton: true,
      showCancelButton: true,
      confirmButtonText: "Reintentar",
      denyButtonText: "Guardar sin conexión",
      cancelButtonText: CERRAR_SIN_REINTENTAR,
    })

    if (eleccion.isConfirmed) return "reintentar"
    if (eleccion.isDenied) return "guardar"

    return null
  }

  /*
    Entrega aquí y envía el pedido. Sin respuesta, reintentar con la misma
    clave es seguro: el servidor devuelve el pedido ya entregado sin descontar
    otra vez.
  */
  /*
    Antes de entregar se vuelven a pedir los precios del cliente en el destino. Si ya no
    son los de la pantalla (los cambiaron mientras se armaba el pedido), no se envía: se
    actualizan, se avisa y quien vende revisa. Los negociados se conservan.
  */
  const preciosSiguenIguales = async () => {
    let vigentes

    try {
      vigentes = await traerPreciosDePedido(selectedClient.id, destino.id)
    } catch (error) {
      Swal.fire({ icon: "error", title: "No se pudieron revisar los precios", text: error?.message || "Vuelve a intentarlo." })

      return false
    }

    const cambiados = cart.filter((linea) => {
      const vale = vigentes[linea.id] ?? productoPorId(linea.id)?.price ?? linea.precioReferencia

      return Number(vale) !== Number(linea.precioReferencia)
    })

    if (cambiados.length === 0) return true

    recargarPrecios()
    await Swal.fire({
      icon: "warning",
      title: "Los precios cambiaron",
      text: `Los precios de ${selectedClient.name} en ${destino.name} cambiaron (${cambiados.map((l) => l.name).join(", ")}). Ya se actualizaron: revisa el pedido antes de enviarlo.`,
    })

    return false
  }

  const enviarPedido = async () => {
    if (!(await preciosSiguenIguales())) return null

    const mostrado = totalACobrar
    const confirmacion = await Swal.fire({
      icon: "question",
      title: `¿Entregar y enviar a ${destino.name}?`,
      text: `${nombreDeAqui || "Esta ubicación"} entrega ${unidades} ${unidades === 1 ? "unidad" : "unidades"} ahora y su inventario baja. ${
        eleccionDelEnvio.id
          ? `El envío se agrega al pedido ${eleccionDelEnvio.numero}: ${destino.name} emitirá una sola factura con todos sus envíos.`
          : `${destino.name} recibe el pedido y emite la factura.`
      }`,
      showCancelButton: true,
      confirmButtonText: "Entregar y enviar",
      cancelButtonText: "Volver",
    })

    if (!confirmacion.isConfirmed) return null

    const pedido = {
      destinoId: destino.id,
      clienteId: selectedClient.id,
      items: buildSalePayload().items,
      formaPago: paymentType,
      cobros: cobrosDeLaVenta(),
      conIsv,
      ...(mandaTotalVisto ? { totalVisto: totalACobrar } : {}),
      fechaVencimiento: dueDate,
      rtn: buyerRTN.trim() || selectedClient?.rtn || "",
      consolidadoId: eleccionDelEnvio.tipo === "consolidado" ? eleccionDelEnvio.id : null,
      pedidoBaseId: eleccionDelEnvio.tipo === "pedido" ? eleccionDelEnvio.id : null,
    }

    for (;;) {
      try {
        const enviado = await entregarPedido(pedido, claveDeVenta)

        clearSaleForm()
        avisarCambioDePedidos()
        await existenciasDeMiUbicacion.recargar()
        void sinConexion?.actualizarCopia({ forzar: true })

        // Quien decide el importe es el servidor: si no coincide con lo mostrado, se dice.
        const distinto = enviado.total !== null && Math.abs(enviado.total - mostrado) >= 0.005

        Swal.fire({
          icon: distinto ? "warning" : "success",
          title: enviado.consolidado ? `Envío ${enviado.numero} agregado al pedido ${enviado.consolidado}` : `Pedido ${enviado.numero} enviado`,
          text: `Se descontó el inventario de ${enviado.origen}. ${enviado.destino} lo verá en su campanita y lo facturará.${
            distinto ? ` El servidor registró un total de ${formatMoney(enviado.total)}; la pantalla mostraba ${formatMoney(mostrado)}.` : ""
          }`,
        })

        return enviado
      } catch (error) {
        if (error?.motivo === "sin-respuesta") {
          const otraVez = await Swal.fire({
            icon: "warning",
            title: "No hubo respuesta del servidor",
            text: textoSinRespuesta("El pedido pudo haberse registrado o no. Reintentar es seguro: no se descuenta dos veces."),
            showCancelButton: true,
            confirmButtonText: "Reintentar",
            cancelButtonText: CERRAR_SIN_REINTENTAR,
          })

          if (otraVez.isConfirmed) continue

          return null
        }

        if (error?.motivo === "porcentaje-cambiado") {
          await Promise.all([refrescarEmpresa?.(), refrescarUbicaciones?.()]).catch(() => {})
          Swal.fire({ icon: "warning", title: "El porcentaje adicional cambió", text: `${error.message} El total ya muestra el porcentaje vigente.` })

          return null
        }

        if (error?.motivo === "total-cambiado") {
          await Promise.resolve(refrescarUbicaciones?.()).catch(() => {})
          Swal.fire({ icon: "warning", title: "El total cambió", text: `${error.message} El carrito ya muestra el total vigente.` })

          return null
        }

        Swal.fire({ icon: "error", title: "No se pudo enviar el pedido", text: error?.message || "Ocurrió un error al enviar el pedido." })

        return null
      }
    }
  }

  const generateSale = async () => {
    let resultado

    do {
      resultado = await intentarVenta()
    } while (resultado === REINTENTAR)

    return resultado
  }

  /*
    Lo que se hace cuando la venta no se registró, o no se sabe. Sin respuesta,
    una venta con regalías solo se reintenta: guardarla sin conexión las dejaría
    fuera sin decirlo, y sin conexión no se registran.
  */
  const resolverFalloDeVenta = async (error) => {
    if (error?.motivo === "sin-respuesta" && llevaRegalias) {
      const otraVez = await Swal.fire({
        icon: "warning",
        title: "No hubo respuesta del servidor",
        text: textoSinRespuesta(
          "La venta y sus regalías pudieron haberse registrado o no. Reintentar es seguro: no se duplican. Una venta con regalías no se guarda sin conexión."
        ),
        showCancelButton: true,
        confirmButtonText: "Reintentar",
        cancelButtonText: CERRAR_SIN_REINTENTAR,
      })

      return otraVez.isConfirmed ? REINTENTAR : null
    }

    if (error?.motivo === "sin-respuesta" && sinConexion?.ubicacionAutorizada) {
      const eleccion = await preguntarSinRespuesta()

      if (eleccion === "reintentar") return REINTENTAR

      if (eleccion === "guardar") {
        void sinConexion.comprobarConexion()
        return await guardarSinConexion({ claveEnLinea: claveDeVenta })
      }

      return null
    }

    /*
      0069: los precios de la ubicación pasaron a incluir el ISV, o dejaron de incluirlo,
      con el carrito abierto. Se lee la ubicación otra vez y el total se recalcula.
    */
    if (error?.motivo === "total-cambiado" || error?.motivo === "actualizar-aplicacion") {
      await Promise.resolve(refrescarUbicaciones?.()).catch(() => {})

      Swal.fire({
        icon: "warning",
        title: "El total cambió",
        text: `${error.message} El carrito ya muestra el total vigente.`,
      })

      return null
    }

    // 0070: en esta ubicación se exige abrir la caja para vender. No se gastó número.
    if (error?.motivo === "caja-sin-abrir") {
      await Promise.resolve(refrescarUbicaciones?.()).catch(() => {})

      const abrir = await Swal.fire({
        icon: "info",
        title: "Abre la caja para vender",
        text: `${error.message}. La venta no se registró y el carrito sigue igual.`,
        showCancelButton: true,
        confirmButtonText: "Abrir caja",
        cancelButtonText: "Cerrar",
      })

      if (abrir.isConfirmed) setPedirCaja((n) => n + 1)

      return null
    }

    // Se cobró con un porcentaje que ya no rige: se lee el vigente y el total se recalcula.
    if (error?.motivo === "porcentaje-cambiado") {
      await Promise.all([refrescarEmpresa?.(), refrescarUbicaciones?.()]).catch(() => {})

      Swal.fire({
        icon: "warning",
        title: "El porcentaje adicional cambió",
        text: `${error.message} El total ya muestra el porcentaje vigente.`,
      })

      return null
    }

    Swal.fire({
      icon: "error",

      title:
        "No se pudo registrar la venta",

      text:
        error.message ||
        "Ocurrió un error al generar la factura.",
    })

    return null
  }

  const intentarVenta = async () => {
    if (!validateSale()) {
      return null
    }

    if (facturando) {
      return null
    }

    if (esPedido && sinServidor) {
      Swal.fire({ icon: "warning", title: "Sin conexión", text: "Los pedidos para otra ubicación necesitan conexión. Podrás enviarlo cuando vuelva." })

      return null
    }

    if (llevaMedios) {
      const problema = problemaDelSelector(medios, totalDeLosMedios, tasasDeCargo)

      if (problema) {
        Swal.fire({ icon: "warning", title: "Revisa el medio de pago", text: problema })

        return null
      }
    }

    setFacturando(true)

    try {
      if (esPedido) {
        return await enviarPedido()
      }

      if (modoSinConexion) {
        return await guardarSinConexion()
      }

      const createdSale = await addSale(
        buildSalePayload(),
        claveDeVenta,
        { existenciaDe: existenciasDeMiUbicacion.existenciaDe }
      )

      if (!createdSale) {
        throw new Error(
          "SalesContext no devolvió la venta creada."
        )
      }

      const invoiceForDisplay = {
        ...createdSale,

        /*
          Con qué se cobró, para el ticket. La base guarda los medios, pero
          solo el administrador puede leerlos: al reimprimir no aparecen.
        */
        cobros: cobrosDeLaVenta(),

        clientPhone:
          selectedClient?.phone ||
          "",

        clientAddress:
          selectedClient?.address ||
          "",
      }

      setPreviewMode("saved")

      setPreviewSale(
        invoiceForDisplay
      )

      setPreviewOpen(true)

      clearSaleForm()

      // La venta ya descontó en la base: la pantalla tiene que mostrarlo.
      await existenciasDeMiUbicacion.recargar()

      // La caja (si la ubicación la usa) vuelve a leer su resumen. No espera ni falla la venta.
      setVentasRegistradas((n) => n + 1)

      /*
        Y la copia para vender sin conexión también: si la conexión se cae
        ahora, lo que se acaba de vender no puede seguir apareciendo como
        disponible.
      */
      void sinConexion?.actualizarCopia({ forzar: true })

      Swal.fire({
        icon: "success",

        // «Factura» solo si la base la emitió como fiscal; si no, «Documento interno».
        title: `${avisoDelDocumento(createdSale)} ${
          createdSale.invoiceNumber ||
          "generado"
        }`,

        text:
          "La venta fue registrada y el inventario fue actualizado.",
      })

      return createdSale
    } catch (error) {
      return await resolverFalloDeVenta(error)
    } finally {
      setFacturando(false)
    }
  }

  const confirmPreviewSale = async () => {
    const createdSale =
      await generateSale()

    if (!createdSale) return

    setPreviewMode("saved")
  }

  const clearCurrentSale =
    async () => {
      if (cart.length === 0) {
        return
      }

      const result =
        await Swal.fire({
          icon: "question",

          title:
            "¿Vaciar la venta actual?",

          text:
            "Se quitarán todos los productos del carrito.",

          showCancelButton: true,

          confirmButtonText:
            "Sí, vaciar",

          cancelButtonText:
            "Cancelar",
        })

      if (result.isConfirmed) {
        clearSaleForm()
      }
    }

  return (
    <div className="view active crud pos">
      {/*
        El nombre del módulo lo escribe la barra superior. El h2 que había
        aquí lo repetía justo debajo, que es la duplicación que se venía
        arrastrando; PageHeader deja solo la frase que explica la pantalla,
        igual que en el resto del sistema.
      */}
      <PageHeader descripcion="Arma la venta, revisa el total y genera la factura." />

      {/* Traslados por recibir (0056): solo informa, no toca la venta. */}
      {!sinServidor && <AvisoDeRecepciones />}

      {/* Caja diaria (0070): solo donde la ubicación la usa; nunca bloquea la venta. */}
      {!sinServidor && <CajaDiaria ubicacion={miUbicacion} empresa={company} solicitud={pedirCaja} version={ventasRegistradas} />}

      {mostrarEstado && (
        <EstadoSinConexion
          estado={sinConexion}
          perfilSinConexion={Boolean(user?.sinConexion)}
          onVerVentas={() => setPanelAbierto(true)}
        />
      )}

      {modoSinConexion && (
        <div className="alert-banner pos-modo-sin-conexion" role="status">
          <span>
            <strong>Modo sin conexión</strong>
            Las ventas se guardan en este teléfono con un comprobante provisional y se envían solas cuando vuelva la
            conexión. Precios y existencias son los de la última copia descargada.
            {!copiaLocal?.clientesDisponibles && " La copia no tiene clientes: solo se puede vender al contado."}
            {copiaLocal?.preciosDisponibles === false && " La copia no tiene los precios especiales: se usan los generales."}
          </span>
        </div>
      )}

      {bloqueadoSinConexion && (
        <div className="alert-banner" role="alert">
          <span>{motivoDelBloqueo(sinConexion?.copia)}</span>
        </div>
      )}

      <div className="bill-grid">
        {/* ── CATÁLOGO ─────────────────────────────────── */}
        <section className="pos-catalogo" aria-labelledby="pos-titulo-catalogo">
          <h2 id="pos-titulo-catalogo" className="pos-titulo">
            Productos
          </h2>

          <SearchInput
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Buscar producto para agregar..."
            etiqueta="Buscar producto por nombre o código"
          />

          <FiltroDeProductos filtro={filtro} />

          {/*
            Sin la existencia de la ubicación no se vende: el catálogo
            muestra 0 y aquí se dice por qué. Nunca el total global.
          */}
          {!existenciaLista && !bloqueadoSinConexion && (
            <div className="alert-banner" role="alert">
              <span>{existenciasDeMiUbicacion.motivo}</span>

              {existenciasDeMiUbicacion.error && (
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => existenciasDeMiUbicacion.recargar()}
                >
                  Reintentar
                </button>
              )}
            </div>
          )}

          <div className="picker-list">
            {filteredProducts.length === 0 ? (
              <EmptyState
                Icono={FaSearch}
                titulo="No se encontraron resultados"
                descripcion={filtro.activo ? filtro.mensaje(search) : "Prueba con otro nombre o código."}
              />
            ) : (
              filteredProducts.map((product) => {
                const available = availableStockFor(product)
                const disabled = available <= 0
                const quantity = qtyMap[product.id] ?? 1

                return (
                  <div
                    key={product.id}
                    className={`picker-item${disabled ? " disabled" : ""}`}
                  >
                    <MiniaturaDeProducto
                      url={product.imageUrl}
                      nombre={product.name}
                      codigo={product.code}
                      tamano={44}
                    />

                    <div className="info">
                      <strong>{product.name}</strong>

                      <span>
                        {product.code || "S/C"} ·{" "}
                        {product.category || "Sin categoría"} ·{" "}
                        <span
                          className={
                            disabled ? "pos-sin-stock" : "pos-con-stock"
                          }
                        >
                          {available} disp.
                        </span>
                      </span>
                    </div>

                    <div className="picker-actions">
                      <span className="price">
                        {formatMoney(product.price)}
                        {product.precioEspecial && <small className="pos-precio-especial">Precio especial</small>}
                      </span>

                      <input
                        type="number" {...CAMPO_DE_CANTIDAD}
                        className="qty-input"
                        min="1"
                        max={Math.max(available, 1)}
                        disabled={disabled}
                        value={quantity}
                        aria-label={`Cantidad de ${product.name}`}
                        onChange={(event) =>
                          setQtyMap((current) => ({
                            ...current,
                            [product.id]: event.target.value,
                          }))
                        }
                      />

                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        disabled={disabled}
                        onClick={() => addToCartWithQty(product, quantity)}
                      >
                        <FaPlus aria-hidden="true" />
                        Agregar
                      </button>
                    </div>
                  </div>
                )
              })
            )}
          </div>
        </section>

        {/* ── VENTA ACTUAL ─────────────────────────────── */}
        <aside
          className="card cart-card"
          aria-labelledby="pos-titulo-venta"
        >
          <div className="card-pad pos-panel">
            <div className="pos-panel-cuerpo">
              <h2 id="pos-titulo-venta" className="pos-titulo">
                {esPedido ? "Pedido para otra ubicación" : "Venta actual"}
              </h2>

              {(puedeEnviarPedido || esPedido) && (
                <OpcionesDePedido
                  esPedido={esPedido}
                  onCambiar={(pedido) => {
                    // Cada operación tiene su alcance de clientes: el elegido se queda solo si está en el nuevo.
                    if (pedido ? !destino : selectedClient?.id && !clients.some((c) => String(c.id) === String(selectedClient.id))) handleClearClient()
                    setOperacion(pedido ? "pedido" : "venta")
                    setIsvElegido(null)
                    setPagoParcial(false)
                    setPrimaTexto("")
                  }}
                  destinos={destinos}
                  destinoId={destinoId}
                  onDestino={(id) => {
                    // Con otro destino, el cliente se revalida contra su cartera en cuanto llega.
                    if (!id) handleClearClient()
                    setDestinoId(id)
                    setIsvElegido(null)
                  }}
                  sinConexion={sinServidor}
                  nombreDeAqui={nombreDeAqui}
                />
              )}

              {/*
                No es la etiqueta de un campo sino el nombre de un grupo de
                botones. Como <label> no anunciaba nada y dejaba el grupo sin
                nombre, pasa a rotularlo con aria-labelledby.
              */}
              <div
                className="field"
                role="group"
                aria-labelledby="pos-forma-pago"
              >
                <span id="pos-forma-pago" className="rotulo-de-grupo">
                  Forma de pago
                </span>

                <div className="pay-toggle">
                  <button
                    type="button"
                    className={paymentType === "contado" ? "active" : ""}
                    aria-pressed={paymentType === "contado"}
                    onClick={() => handlePaymentTypeChange("contado")}
                  >
                    <FaMoneyBillWave aria-hidden="true" />
                    Contado
                  </button>

                  <button
                    type="button"
                    className={paymentType === "credito" ? "active" : ""}
                    aria-pressed={paymentType === "credito"}
                    onClick={() => handlePaymentTypeChange("credito")}
                  >
                    <FaRegCreditCard aria-hidden="true" />
                    Crédito
                  </button>
                </div>
              </div>

              <div className="pos-cliente-rtn">
                <div className="pos-campo">
                  <ClientAutocomplete
                    clients={clientesDelSelector}
                    label={
                      paymentType === "credito"
                        ? "Cliente requerido para crédito"
                        : esPedido
                          ? "Cliente requerido para el pedido"
                          : "Cliente"
                    }
                    placeholder={
                      esPedido
                        ? "Busca por nombre, RTN o teléfono..."
                        : paymentType === "credito"
                          ? "Busca el nombre del cliente..."
                          : "Nombre o buscar cliente..."
                    }
                    value={clientSearch}
                    selectedClient={selectedClient}
                    required={paymentType === "credito" || esPedido}
                    allowFreeText={paymentType === "contado" && !esPedido}
                    onChange={handleClientSearchChange}
                    onSelect={handleSelectClient}
                    onClear={handleClearClient}
                    onCreateNew={modoSinConexion || (esPedido && !(isAdmin && destino)) ? undefined : openNewClientModal}
                  />

                  {esPedido && !sinServidor && (
                    <AvisoDeClientesDelDestino destino={destino} clientes={clientesDelDestino} esAdmin={isAdmin} />
                  )}
                </div>

                {esPedido && !sinServidor && destino && selectedClient?.id && (
                  <PedidoDelEnvio
                    eleccion={eleccionDelEnvio}
                    onElegir={elegirPedidoDelEnvio}
                    abiertos={pedidosAbiertos}
                    conIsv={conIsv}
                    destino={destino}
                  />
                )}

                <div className="field pos-campo">
                  <label htmlFor="pos-rtn-del-comprador-opcional">
                    RTN del comprador{" "}
                    <span className="etiqueta-suave">(opcional)</span>
                  </label>

                  <input
                    id="pos-rtn-del-comprador-opcional"
                    type="text"
                    maxLength="20"
                    placeholder="Ej. 0801-1990-01234"
                    value={buyerRTN}
                    onChange={(event) => setBuyerRTN(event.target.value)}
                  />
                </div>
              </div>

              {paymentType === "credito" && (
                <div className="field pos-campo">
                  <label htmlFor="pos-fecha-de-vencimiento">
                    Fecha de vencimiento
                  </label>

                  <input
                    id="pos-fecha-de-vencimiento"
                    type="date"
                    value={dueDate}
                    onChange={(event) => setDueDate(event.target.value)}
                  />
                </div>
              )}

              {esPedido && paymentType === "credito" && (
                <PagoParcialDelPedido
                  activo={pagoParcial}
                  onActivar={(activo) => {
                    setPagoParcial(activo)
                    setPrimaTexto("")
                    setMedios(selectorVacio())
                  }}
                  montoTexto={primaTexto}
                  onMonto={(texto) => {
                    setPrimaTexto(texto)
                    setMedios(selectorVacio())
                  }}
                  monto={leerPrima(primaTexto)}
                  total={totalACobrar}
                  nombreDeAqui={nombreDeAqui}
                  onPasarAContado={() => {
                    // El cliente paga todo: mismo cliente, productos y medios; sin crédito.
                    setPaymentType("contado")
                    setPagoParcial(false)
                    setPrimaTexto("")
                  }}
                />
              )}

              {llevaMedios && (
                <SelectorDeMedios
                  valor={medios}
                  total={totalDeLosMedios}
                  onCambiar={setMedios}
                />
              )}

              <section className="pos-articulos" aria-labelledby="pos-titulo-articulos">
                <div className="pos-articulos-cabecera">
                  <h3 id="pos-titulo-articulos" className="pos-titulo">
                    Artículos facturados
                  </h3>

                  <span className="pos-articulos-cuenta">
                    {cart.length} {cart.length === 1 ? "producto" : "productos"} · {unidades}{" "}
                    {unidades === 1 ? "unidad" : "unidades"}
                  </span>
                </div>

                {avisoDePrecios && cart.length > 0 && (
                  <p className="pos-aviso-precios" role="status">{avisoDePrecios}</p>
                )}

                {preciosFallo && (
                  <p className="pos-aviso-precios is-error" role="alert">
                    No se pudieron cargar los precios de este cliente. Vuelve a elegirlo para facturar.
                  </p>
                )}

                <div className="cart-items">
                  {cart.length === 0 ? (
                    <EmptyState
                      Icono={FaShoppingCart}
                      titulo="Todavía no hay productos"
                      descripcion="Agrega productos de la lista para iniciar la venta."
                    />
                  ) : (
                    cart.map((item, indice) => (
                      <div key={item.id} className="cart-row">
                        {/* Solo se ve aquí: no cambia el orden ni los datos de la factura. */}
                        <span className="pos-linea-numero">{indice + 1}.</span>

                        {/* El nombre y el subtotal: en un teléfono comparten la primera fila sin cortarse. */}
                        <div className="pos-linea-cabecera">
                          <div className="name">
                            {item.name}

                            {!puedeNegociar && <small>{formatMoney(item.price)} c/u</small>}

                            {item.negociado && (
                              <small className="pos-precio-especial">
                                Precio negociado · antes{" "}
                                <span className="pos-importe">{formatMoney(item.precioReferencia)}</span>
                                {puedeNegociar && (
                                  <>
                                    {" · "}
                                    <button
                                      type="button"
                                      className="pos-precio-enlace"
                                      aria-label={`Restaurar el precio de ${item.name}`}
                                      onClick={() => restaurarPrecio(item.id)}
                                    >
                                      Restaurar
                                    </button>
                                  </>
                                )}
                              </small>
                            )}

                            {!item.negociado && item.precioEspecial && (
                              <small className="pos-precio-especial">Precio especial</small>
                            )}
                          </div>

                          <div className="sub">
                            {formatMoney(item.price * item.quantity)}
                          </div>
                        </div>

                        <div className="stepper">
                          <button
                            type="button"
                            aria-label={`Quitar una unidad de ${item.name}`}
                            onClick={() => changeQuantity(item.id, -1)}
                          >
                            −
                          </button>

                          <span>{item.quantity}</span>

                          <button
                            type="button"
                            aria-label={`Agregar una unidad de ${item.name}`}
                            onClick={() => changeQuantity(item.id, 1)}
                          >
                            +
                          </button>
                        </div>

                        {puedeNegociar && (
                          <PrecioDeLinea
                            linea={item}
                            onEscribir={(texto) => escribirPrecio(item.id, texto)}
                            onTerminar={() => terminarPrecio(item)}
                            onMotivo={(motivo) => elegirMotivo(item.id, motivo)}
                          />
                        )}

                        <button
                          type="button"
                          className="icon-btn danger cart-remove-button"
                          onClick={() => removeFromCart(item.id)}
                          aria-label={`Eliminar ${item.name} de la venta`}
                          title="Eliminar producto"
                        >
                          <FaTrash aria-hidden="true" />
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </section>

              {puedeRegalar && (!esPedido || llevaRegalias) && (
                <RegaliasDeLaVenta
                  regalias={regalias}
                  productos={productosEnVenta}
                  filtroDeMarca={filtroDeLaCopia}
                  disponibleDe={disponibleParaRegalar}
                  bloqueo={bloqueoRegalias}
                />
              )}
            </div>

            <div className="pos-panel-pie">
              <div className="totals">
                <div className="totals-row">
                  <span>Subtotal</span>

                  <span className="v">{formatMoney(subtotal)}</span>
                </div>

                <div className="totals-row">
                  <label className="pos-isv">
                    <input
                      type="checkbox"
                      checked={conIsv}
                      disabled={isvFijo}
                      title={tituloDeLaCasillaIsv}
                      onChange={(event) => setIsvElegido(event.target.checked)}
                    />
                    ISV ({tasaDeLaEmpresa}%)
                  </label>

                  <span className="v">{formatMoney(tax)}</span>
                </div>

                {cargo > 0 && !conPrima && (
                  <div className="totals-row pos-cargo">
                    <span>{etiquetaDelCargo(textoDeTasas(cobrosDeLaVenta()))}</span>

                    <span className="v">{formatMoney(cargo)}</span>
                  </div>
                )}

                <div className="totals-row grand">
                  <span>{conPrima ? "Total del pedido" : "Total"}</span>

                  <span className="v">{formatMoney(conPrima ? total : total + cargo)}</span>
                </div>

                {/* El cargo se suma a lo que entrega el cliente; no reduce el saldo. */}
                {conPrima && (
                  <>
                    <div className="totals-row pos-pago-parcial-fila">
                      <span>Pago parcial</span>

                      <span className="v">{formatMoney(prima)}</span>
                    </div>

                    {cargo > 0 && (
                      <div className="totals-row pos-pago-parcial-fila">
                        <span>{etiquetaDelCargo(textoDeTasas(cobrosDeLaVenta()))}</span>

                        <span className="v">{formatMoney(cargo)}</span>
                      </div>
                    )}

                    <div className="totals-row pos-pago-parcial-fila">
                      <span>El cliente entrega aquí</span>

                      <span className="v">{formatMoney(prima + cargo)}</span>
                    </div>

                    <div className="totals-row pos-pago-parcial-fila">
                      <span>Saldo pendiente del crédito</span>

                      <span className="v">{formatMoney(total - prima)}</span>
                    </div>
                  </>
                )}
              </div>

              {llevaMedios && (
                <AvisoDeMedios valor={medios} total={totalDeLosMedios} tasas={tasasDeCargo} />
              )}

              <div className="pos-acciones">
                <button
                  type="button"
                  className="btn btn-primary btn-lg btn-block"
                  disabled={cart.length === 0 || facturando || !existenciaLista || bloqueadoSinConexion || mediosSinCuadrar || (!esPedido && tipoPendiente) || preciosCargando || preciosFallo || precioPendiente || (esPedido && (!destino || sinServidor || !clientesDelDestino.listo))}
                  onClick={generateSale}
                >
                  {textoDelBotonDeVenta(facturando, modoSinConexion, esPedido)}
                </button>

                <div className="pos-acciones-secundarias">
                  {!esPedido && (
                    <button
                      type="button"
                      className="btn btn-secondary"
                      disabled={cart.length === 0 || precioPendiente}
                      onClick={openPreview}
                    >
                      Vista previa
                    </button>
                  )}

                  <button
                    type="button"
                    className="btn btn-ghost"
                    disabled={cart.length === 0}
                    onClick={clearCurrentSale}
                  >
                    Vaciar venta
                  </button>
                </div>
              </div>
            </div>
          </div>
        </aside>
      </div>

      <ModalDeCliente
        abierto={clientModalOpen}
        prefijo="pos"
        formulario={clientForm}
        onCambiar={setClientForm}
        onGuardar={saveNewClient}
        onCerrar={cerrarModalDeCliente}
        guardando={guardandoCliente}
      />

      {/*
        La venta ya guardada: factura (ticket o carta) o documento interno,
        según lo que decidió la base. Imprimirla no crea otra venta.
      */}
      <VentanaDeVenta
        open={previewOpen && previewMode === "saved"}
        sale={previewMode === "saved" ? previewSale : null}
        onClose={() => {
          setPreviewOpen(false)
          setPreviewSale(null)
        }}
      />

      {/*
        Antes de guardar la venta no tiene número: la ventana se llama «Vista previa» y
        no se puede imprimir ni exportar. En una ubicación fiscal se ve el ticket del papel
        de este dispositivo, sin CAI, rango ni número; si no, la carta. Sin conexión, el
        comprobante provisional.
      */}
      <DocumentPreviewModal
        open={previewOpen && previewMode !== "saved" && !!previewSale}
        title="Vista previa"
        fileName="Vista-previa.pdf"
        printTitle="Vista previa"
        canExport={false}
        ticket={Boolean(previewSale?.ticket)}
        onConfirm={confirmPreviewSale}
        confirmLabel={modoSinConexion ? "Guardar venta sin conexión" : "Generar factura"}
        confirmDisabled={mediosSinCuadrar}
        onClose={() => {
          setPreviewOpen(false)
          setPreviewSale(null)
        }}
      >
        {previewSale?.sinConexion && (
          <ComprobanteProvisional venta={previewSale.venta} empresa={copiaLocal?.empresa} vistaPrevia />
        )}
        {!previewSale?.sinConexion && previewSale?.ticket && (
          <TicketDeFactura sale={{ ...previewSale, fiscal: { rtn: company?.fiscal?.rtn || "" } }} ancho={previewSale.ticket} vistaPrevia />
        )}
        {!previewSale?.sinConexion && !previewSale?.ticket && <InvoiceTemplate sale={previewSale} vistaPrevia />}
      </DocumentPreviewModal>

      <DocumentPreviewModal
        open={Boolean(comprobante)}
        title="Comprobante provisional"
        fileName={`Comprobante-provisional-${comprobante?.numeroProvisional || "venta"}.pdf`}
        printTitle="Comprobante provisional"
        canExport
        onClose={() => setComprobante(null)}
      >
        <ComprobanteProvisional venta={comprobante} empresa={sinConexion?.copia?.empresa} />
      </DocumentPreviewModal>

      {panelAbierto && sinConexion && (
        <PanelDeVentasLocales
          estado={sinConexion}
          onCerrar={() => setPanelAbierto(false)}
          onVerComprobante={(venta) => {
            setPanelAbierto(false)
            setComprobante(venta)
          }}
        />
      )}
    </div>
  )
}

export default POS
