import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react"
import {
  FaBoxOpen,
  FaExclamationTriangle,
  FaLayerGroup,
  FaMapMarkerAlt,
  FaPen,
  FaPlus,
  FaSearch,
  FaTrash,
} from "react-icons/fa"
import Swal from "sweetalert2"
import { LocationsContext, ProductContext } from "../context/contexts"
import { PERMISSIONS } from "../context/permissions"
import { useAuth } from "../hooks/useAuth"
import { useExistencias } from "../hooks/useExistencias"
import { useRecargaDeExistencias } from "../hooks/useRecargaDeExistencias"
import { ubicacionInicial, ubicacionesPresentes } from "../utils/inventario"
import {
  MiniaturaDeProducto,
  SelectorDeImagen,
} from "../components/ImagenDeProducto"
import EmptyState from "../components/crud/EmptyState"
import PageHeader from "../components/crud/PageHeader"
import SearchInput from "../components/crud/SearchInput"
import FiltroDeProductos from "../components/crud/FiltroDeProductos"
import { useFiltroDeProductos } from "../hooks/useFiltroDeProductos"
import StatusBadge from "../components/crud/StatusBadge"
import { formatMoney } from "../utils/format"
import { coincideBusqueda } from "../utils/texto"
import { traerCostosDeProductos } from "../lib/api/catalogos"
import FormField from "../components/forms/FormField"
import ModalShell from "../components/forms/ModalShell"
import { CAMPO_DE_CANTIDAD, CAMPO_DE_IMPORTE } from "../utils/camposNumericos"
import { traerMarcaDeProducto } from "../lib/api/codigosDeProducto"
import { CampoConAlta, CampoDeCodigo, OpcionesDeCategoria, SelectorDeMarca } from "../components/productos/CodigoDeProducto"
import AltaEnCatalogo from "../components/productos/AltaEnCatalogo"
import CategoriasYMarcas from "../components/configuracion/CategoriasYMarcas"
import CampoDeMinimoDelAlta from "../components/reabastecimiento/CampoDeMinimoDelAlta"
import { useMinimoDelAlta } from "../hooks/useMinimoDelAlta"
import { categoriaDelCatalogo, useCodigoGenerado } from "../hooks/useCodigoGenerado"

/*
  Sin costPrice a propósito: el formulario solo lo lleva cuando quien
  edita es administrador y los costos se cargaron. Sin él, guardar no toca
  el costo (ver aProductoDeBase).
*/
const emptyForm = { id: null, code: "", name: "", category: "", brandId: "", price: "", stock: "", minStock: 5, supplierId: "", imageUrl: "" }

/*
  Los costos son confidenciales: solo los pide el administrador, y la base
  se los niega a cualquier otro (0035). null mientras no se tienen, sea
  porque cargan, porque fallaron o porque quien mira no es administrador:
  en los tres casos no se muestra ni se guarda ningún costo.
*/
function useCostos(esAdmin) {
  const [costos, setCostos] = useState(null)

  const recargar = useCallback(() => {
    if (!esAdmin) return

    traerCostosDeProductos().then(setCostos, (error) => {
      console.error("No se pudieron cargar los costos:", error)
      setCostos(null)
    })
  }, [esAdmin])

  useEffect(recargar, [recargar])

  return { costos: esAdmin ? costos : null, recargar }
}

/*
  Por qué no hay una ubicación a la vista. Nunca se sustituye por el total
  de la empresa ni se asume la bodega: se dice qué pasa.
*/
const AVISO_SIN_UBICACION = {
  "sin-ubicacion": {
    conOpciones: "No tienes una ubicación asignada: elige una para ver sus existencias.",
    sinOpciones: "No tienes una ubicación asignada. Pide al administrador que te asigne una para ver sus existencias.",
  },
  "no-visible": {
    conOpciones: "Tu ubicación asignada no está entre las que puedes consultar: elige una de las disponibles.",
    sinOpciones: "Tu ubicación asignada no está entre las que puedes consultar: puede estar desactivada o te falta el permiso de inventario.",
  },
}

/*
  El estado de un producto en la ubicación a la vista: un producto agotado
  en la bodega está agotado allí aunque haya unidades en otra ubicación.
*/
const estadoDeExistencia = (cantidad, minimo) =>
  cantidad <= 0 ? ["Agotado", "out"] : cantidad <= minimo ? ["Stock bajo", "low"] : ["Con existencias", "ok"]

const minimoDe = (p) => Number(p.minStock ?? 5)

/*
  Lo que se le dice al guardar. Si el producto se creó pero su mínimo de
  Reabastecimiento no se guardó, se dice exactamente eso: el producto ya existe y el
  mínimo se termina en Reabastecimiento, sin volver a crearlo.
*/
function avisoDelGuardado(editado, minimo) {
  if (editado) return { icon: "success", title: "Producto actualizado" }

  if (minimo && !minimo.ok) {
    return {
      icon: "warning",
      title: "Producto agregado sin su stock mínimo",
      text: `El producto y su existencia se guardaron, pero el stock mínimo de ${minimo.ubicacion} no: ${minimo.mensaje} Configúralo en Reabastecimiento; no vuelvas a crear el producto.`,
    }
  }

  return { icon: "success", title: "Producto agregado", text: minimo?.ok ? `Stock mínimo en ${minimo.ubicacion}: ${minimo.minimo}.` : undefined }
}

function Products() {
  const {
    products = [],
    suppliers = [],
    cargando,
    agregarProducto,
    editarProducto,
    quitarProducto,
    refrescarProductos,
    refrescarMarcas,
  } = useContext(ProductContext)

  const [search, setSearch] = useState("")
  const [form, setForm] = useState(emptyForm)
  const [modalOpen, setModalOpen] = useState(false)
  const [guardando, setGuardando] = useState(false)
  // El panel «Nueva categoría» o «Nueva marca» abierto (0063) y lo que dijo al crear.
  const [panelAlta, setPanelAlta] = useState(null)
  const [avisoAlta, setAvisoAlta] = useState(null)

  /*
    La ventana «Categorías y marcas» (0068). Si algo cambió en ella, al cerrarla se
    vuelve a leer la lista: el nombre corregido de una categoría llega a sus productos
    en la base. La búsqueda escrita se conserva, y el formulario de producto lee el
    catálogo cada vez que se abre.
  */
  const [ventanaCatalogo, setVentanaCatalogo] = useState(false)
  const cambioElCatalogo = useRef(false)
  const marcarCambioDelCatalogo = useCallback(() => { cambioElCatalogo.current = true }, [])

  /*
    El estado se pinta en el siguiente render; dos clics dentro del mismo
    turno verían los dos `guardando` en falso. La referencia se apaga y se
    enciende en el acto, y es la que impide registrar la misma entrada dos
    veces.
  */
  const enviando = useRef(false)

  const { user, isAdmin, hasPermission } = useAuth()

  /*
    Quien solo consulta (`products-read`) ve el catálogo sin nada que
    escriba. La base se lo rechazaría igual (0036): esto evita ofrecerle
    botones que fallarían.
  */
  const puedeAdministrar = hasPermission(PERMISSIONS.PRODUCTS)

  /*
    Eliminar es aparte (0072): hace falta «Eliminar productos» además de
    administrar. Sin él no hay botón; editar sigue igual. La base lo exige igual.
  */
  const puedeEliminar = puedeAdministrar && hasPermission(PERMISSIONS.PRODUCTS_DELETE)
  const { ubicacionesActivas = [] } = useContext(LocationsContext)

  const { costos, recargar: recargarCostos } = useCostos(Boolean(isAdmin))
  const conCostos = costos !== null

  /*
    La existencia por ubicación, la misma fuente que Existencias y el punto
    de venta (`existencias_por_ubicacion`). La base solo devuelve las
    ubicaciones que el usuario puede consultar. Es de este usuario: con otra
    sesión deja de valer en el acto.
  */
  const usuarioId = user?.id || ""

  // Sin permiso de inventario la base no le devolvería ninguna fila: ni se pide.
  const puedeConsultarExistencias = hasPermission(PERMISSIONS.INVENTORY_OWN)

  const {
    existencias,
    cargando: cargandoExistencias,
    error: errorDeExistencias,
    recargar: recargarExistencias,
  } = useExistencias({ clave: usuarioId, activo: puedeConsultarExistencias })

  // Ventas sincronizadas u otros dispositivos: las cantidades se vuelven a pedir solas.
  useRecargaDeExistencias(recargarExistencias, { activo: puedeConsultarExistencias })

  /*
    El stock total de la empresa solo para quien puede ver todas las
    ubicaciones. A los demás no se les presenta como si fuera el suyo.
  */
  const puedeVerElTotal = hasPermission(PERMISSIONS.INVENTORY_ALL)

  /*
    Se abre en la ubicación asignada. Otra elegida se recuerda solo en
    memoria y para este usuario: una sesión nueva vuelve a la suya.
  */
  const ubicacionesVisibles = useMemo(() => ubicacionesPresentes(existencias), [existencias])
  const inicial = ubicacionInicial(ubicacionesVisibles, user?.locationId)
  const [eleccion, setEleccion] = useState(null)

  const eligio =
    eleccion !== null &&
    eleccion.usuarioId === usuarioId &&
    ubicacionesVisibles.some((u) => String(u.locationId) === eleccion.locationId)

  const vistaId = eligio ? eleccion.locationId : String(inicial.locationId)
  const ubicacionVista = ubicacionesVisibles.find((u) => String(u.locationId) === vistaId)
  const esLaSuya = Boolean(ubicacionVista) && vistaId === String(user?.locationId)

  const cantidadEnLaVista = useMemo(
    () =>
      new Map(
        existencias
          .filter((e) => String(e.locationId) === vistaId)
          .map((e) => [String(e.productId), e.quantity])
      ),
    [existencias, vistaId]
  )

  // Lo disponible en la ubicación a la vista; null si no hay ninguna a la vista.
  const disponible = (p) => (ubicacionVista ? cantidadEnLaVista.get(String(p.id)) ?? 0 : null)

  let avisoDeUbicacion = ""

  if (!puedeConsultarExistencias) avisoDeUbicacion = "No tienes permiso para consultar existencias por ubicación: aquí ves el catálogo y sus precios."
  else if (errorDeExistencias) avisoDeUbicacion = errorDeExistencias
  else if (!cargandoExistencias && !ubicacionVista && inicial.motivo) {
    avisoDeUbicacion = AVISO_SIN_UBICACION[inicial.motivo][ubicacionesVisibles.length > 0 ? "conOpciones" : "sinOpciones"]
  }

  const [ubicacionId, setUbicacionId] = useState("")

  // La imagen elegida se sube al guardar, no al seleccionarla: cancelar el
  // formulario no debe dejar archivos sueltos en el almacenamiento.
  const [imagenElegida, setImagenElegida] = useState(null)

  const codigo = useCodigoGenerado({ abierto: modalOpen, esNuevo: !form.id })

  // El mínimo de Reabastecimiento de una ubicación, solo en el alta (0064).
  const minimoDelAlta = useMinimoDelAlta({ esNuevo: !form.id, ubicacionId })

  // Texto, categoría y marca: el producto cumple los tres. Solo cambia lo que se ve.
  const filtro = useFiltroDeProductos(products)
  const filtered = filtro.filtrar(products.filter((p) => [p.name, p.category, p.code].some((v) => coincideBusqueda(v, search))))

  /*
    Alertas, estados y resúmenes son de la ubicación a la vista, nunca del
    total: sin ubicación no hay alerta que dar.
  */
  const lowProducts = ubicacionVista ? products.filter((p) => disponible(p) <= minimoDe(p)) : []
  const outCount = lowProducts.filter((p) => disponible(p) <= 0).length

  /*
    En el ajuste, primero la ubicación que se está mirando; si no está
    activa, la operativa del usuario; si tampoco, que elija.
  */
  const ubicacionPorOmision = () => {
    if (ubicacionesActivas.some((u) => u.id === vistaId)) return vistaId

    return ubicacionesActivas.some((u) => u.id === user?.locationId) ? user.locationId : ""
  }

  const ubicacionElegida = ubicacionesActivas.find((u) => u.id === ubicacionId)

  /*
    Cuánto hay de este producto en la ubicación elegida. Null cuando no se
    sabe: todavía cargando, o una ubicación que este usuario no puede
    consultar. Sin referencia no se ofrece ajustar, porque la diferencia
    se calcularía contra un número inventado.
  */
  const referencia = useMemo(() => {
    if (!form.id || !ubicacionId) return null

    const fila = existencias.find(
      (e) => String(e.productId) === String(form.id) && e.locationId === ubicacionId
    )

    return fila ? fila.quantity : null
  }, [existencias, form.id, ubicacionId])

  const openNew = () => { setForm(conCostos ? { ...emptyForm, costPrice: "" } : emptyForm); setUbicacionId(ubicacionPorOmision()); setImagenElegida(null); codigo.reiniciar(true); minimoDelAlta.reiniciar(); setPanelAlta(null); setAvisoAlta(null); setModalOpen(true) }

  /*
    Al editar, el campo de existencia arranca vacío: vacío es «no cambiar».
    No se precarga con el total, que es justo el número que no se corrige
    aquí, y se pide la existencia fresca porque desde la última carga pudo
    haber ventas.
  */
  const openEdit = (p) => {
    // La marca llega aparte (no está en la vista): mientras no llega, guardar no la toca.
    setForm({ ...emptyForm, ...p, brandId: undefined, stock: "", ...(conCostos ? { costPrice: costos[p.id] ?? 0 } : {}) })
    setUbicacionId(ubicacionPorOmision())
    setImagenElegida(null)
    codigo.reiniciar(false)
    setPanelAlta(null)
    setAvisoAlta(null)
    setModalOpen(true)
    recargarExistencias()
    traerMarcaDeProducto(p.id).then(
      (marca) => setForm((actual) => (actual.id === p.id ? { ...actual, brandId: marca } : actual)),
      (error) => console.error("No se pudo cargar la marca:", error)
    )
  }

  // Cambiar la categoría o la marca retira el código generado; uno manual se queda.
  const cambiarParaElCodigo = (campo, valor) => {
    setAvisoAlta(null)
    setForm({ ...form, [campo]: valor, code: codigo.codigoTrasCambio(form.code) })
  }

  /*
    La categoría o la marca recién creada (o la que ya existía) queda elegida, como si
    se hubiera escogido a mano: el código generado se retira y lo demás del formulario
    se conserva tal cual.
  */
  const elegirDelCatalogo = (tipo) => (registro, mensaje) => {
    const generado = codigo.sugerencia?.codigo
    const valor = tipo === "categoria" ? { category: registro.name } : { brandId: registro.id }

    codigo.codigoTrasCambio("")
    setForm((actual) => ({ ...actual, ...valor, code: generado && actual.code.trim() === generado ? "" : actual.code }))
    setPanelAlta(null)
    setAvisoAlta({ tipo, mensaje })
  }

  const alternarPanel = (tipo) => {
    setAvisoAlta(null)
    setPanelAlta((actual) => (actual === tipo ? null : tipo))
  }

  const generarCodigo = async (pedido) => {
    try {
      const nuevo = await codigo.generar(pedido)

      setForm((actual) => ({ ...actual, code: nuevo, category: pedido.categoria.name }))
    } catch (e) {
      Swal.fire({ icon: "warning", title: "No se generó el código", text: e.message })
    }
  }

  /*
    Otro usuario usó el número mientras este formulario estaba abierto. No se
    cambia el código por su cuenta (pudo imprimirse ya): se dice cuál es el
    siguiente y se ofrece usarlo, y hay que volver a guardar.
  */
  const ofrecerElSiguiente = async (error) => {
    const r = await Swal.fire({ icon: "warning", title: "El código ya no está disponible", text: error.message, showCancelButton: true, confirmButtonText: `Usar ${error.sugerido}`, cancelButtonText: "Volver" })

    if (!r.isConfirmed) return

    codigo.aceptar(error.sugerido)
    setForm((actual) => ({ ...actual, code: error.sugerido }))
  }

  const cerrarModal = () => { setModalOpen(false); setImagenElegida(null) }

  const abrirCatalogo = () => { cambioElCatalogo.current = false; setVentanaCatalogo(true) }

  const cerrarCatalogo = () => {
    setVentanaCatalogo(false)

    if (!cambioElCatalogo.current) return

    cambioElCatalogo.current = false
    refrescarProductos?.().catch((error) => console.error("No se pudo actualizar la lista de productos:", error))
    refrescarMarcas?.()
  }

  // Otra ubicación es otra referencia: lo escrito para la anterior no vale.
  const cambiarUbicacion = (e) => {
    setUbicacionId(e.target.value)
    if (form.id) setForm((actual) => ({ ...actual, stock: "" }))
  }

  const save = async () => {
    if (enviando.current) return
    const code = form.code.trim()
    if (!code || !form.name.trim() || !form.category.trim()) { Swal.fire({ icon: "warning", title: "Faltan datos", text: "Código, nombre y categoría son obligatorios" }); return }
    if (products.some((p) => String(p.code || "").toLowerCase() === code.toLowerCase() && p.id !== form.id)) { Swal.fire({ icon: "error", title: "Producto ya existente", text: `El código ${code} ya está registrado` }); return }
    if (Number(form.stock) < 0) { Swal.fire({ icon: "warning", title: "Stock inválido" }); return }

    const existencia = Math.max(0, Number.parseInt(form.stock || 0))
    const cambiaExistencia = form.id ? String(form.stock).trim() !== "" : existencia > 0

    if (cambiaExistencia && !ubicacionId) { Swal.fire({ icon: "warning", title: "Falta la ubicación", text: "Elige en qué ubicación se registra la existencia." }); return }
    if (!form.id && !minimoDelAlta.valido) { Swal.fire({ icon: "warning", title: "Stock mínimo inválido", text: "El stock mínimo de la ubicación debe ser una cantidad entera de 0 en adelante, o quedar vacío." }); return }
    if (form.id && cambiaExistencia && referencia === null) { Swal.fire({ icon: "warning", title: "Sin existencia de referencia", text: "No se pudo leer la existencia de esa ubicación, así que no se puede ajustar desde aquí." }); return }

    const data = { ...form, code, name: form.name.trim(), category: form.category.trim(), price: Math.max(0, Number(form.price) || 0), stock: existencia, minStock: Math.max(0, Number.parseInt(form.minStock || 0)) }
    if ("costPrice" in form) data.costPrice = Math.max(0, Number(form.costPrice) || 0)

    const codigoAutomatico = codigo.automatico(form)

    enviando.current = true
    setGuardando(true)
    try {
      if (form.id) {
        await editarProducto(form.id, data, imagenElegida, cambiaExistencia ? { ubicacionId, existenciaAnterior: referencia } : {})
      } else {
        await agregarProducto(data, imagenElegida, { ubicacionId, codigoAutomatico, alCrear: minimoDelAlta.alCrear })
      }
      setModalOpen(false); setForm(emptyForm); setImagenElegida(null)
      recargarExistencias()
      recargarCostos()
      Swal.fire(avisoDelGuardado(Boolean(form.id), minimoDelAlta.tomarResultado()))
    } catch (e) {
      if (e.motivo === "codigo-no-disponible" && e.sugerido) await ofrecerElSiguiente(e)
      else Swal.fire({ icon: "error", title: "No se pudo guardar", text: e.message })
    } finally {
      enviando.current = false
      setGuardando(false)
    }
  }

  /*
    Lo que se le dice al usuario bajo el campo de existencia. Al editar
    nombra la ubicación y el número de partida, y aparte el total, para que
    no se confunda uno con otro.
  */
  const nombreUbicacion = ubicacionElegida?.name || "la ubicación elegida"

  // Crear categorías y marcas: en el alta, con el catálogo cargado (0063).
  const puedeCrearEnCatalogo = !form.id && codigo.catalogo.cargado && !codigo.catalogo.error
  const categoriaFueraDelCatalogo = Boolean(form.category.trim()) && !categoriaDelCatalogo(codigo.catalogo.categorias, form.category)

  // Una categoría escrita que no está en el catálogo se guarda igual, como siempre.
  let ayudaCategoria = categoriaFueraDelCatalogo && codigo.catalogo.categorias.length > 0
    ? "No está en el catálogo: se guarda como texto, pero no genera código."
    : ""

  if (ayudaCategoria && puedeCrearEnCatalogo) ayudaCategoria += " Para generarlo, créala con «Nueva categoría»."

  let ayudaExistencia = `Entra como existencia de ${nombreUbicacion}.`

  if (form.id) {
    if (!ubicacionId) ayudaExistencia = "Elige primero la ubicación que vas a ajustar."
    else if (referencia === null) ayudaExistencia = cargandoExistencias ? "Cargando la existencia de esta ubicación…" : `No se puede leer la existencia de ${nombreUbicacion}, así que no se puede ajustar desde aquí.`
    else {
      const total = puedeVerElTotal ? ` (${products.find((p) => p.id === form.id)?.stock ?? 0} en todas las ubicaciones)` : ""

      ayudaExistencia = `Hoy hay ${referencia} en ${nombreUbicacion}${total}. Déjalo vacío para no cambiarla; el cambio se registra como ajuste solo en ${nombreUbicacion}.`
    }
  }

  /*
    Qué existencia queda del producto, con lo que este usuario puede ver: el
    total de la empresa si ve todas las ubicaciones; si no, lo de la ubicación
    que está mirando. null si no puede ver ninguna.
  */
  const existenciaQueQueda = (p) => {
    if (puedeVerElTotal) return { cantidad: Number(p.stock) || 0, donde: "en todas las ubicaciones" }

    const aqui = disponible(p)

    return aqui === null ? null : { cantidad: aqui, donde: `en ${ubicacionVista?.locationName || "esta ubicación"}` }
  }

  const textoDeLaBaja = (p) => {
    const queda = existenciaQueQueda(p)
    const linea = `${p.name} · código ${p.code || "sin código"}`

    if (!queda) return `${linea}. No puedes ver su existencia.`
    if (queda.cantidad > 0) return `${linea}. Todavía quedan ${queda.cantidad} u. ${queda.donde}. Ya no se podrá vender ni trasladar.`

    return `${linea}. Existencia: 0 u. ${queda.donde}.`
  }

  const remove = async (id) => {
    const p = products.find((x) => x.id === id)

    if (!p) return

    const quedan = (existenciaQueQueda(p)?.cantidad || 0) > 0
    const r = await Swal.fire({
      title: `¿Eliminar "${p.name}"?`,
      text: textoDeLaBaja(p),
      icon: quedan ? "warning" : "question",
      showCancelButton: true,
      confirmButtonText: "Sí, eliminar",
      cancelButtonText: "Volver",
    })
    if (!r.isConfirmed) return
    try {
      await quitarProducto(id)
      Swal.fire({ icon: "success", title: "Producto eliminado" })
    } catch (e) {
      Swal.fire({ icon: "error", title: "No se pudo eliminar", text: e.message })
    }
  }

  return <div className="view active crud">
    <PageHeader descripcion={puedeAdministrar ? "Controla tus productos, precios y existencias." : "Consulta los productos, sus precios de venta y su stock."}>
      {puedeAdministrar && <button type="button" className="btn btn-secondary" onClick={abrirCatalogo}><FaLayerGroup aria-hidden="true" />Categorías y marcas</button>}
      {puedeAdministrar && <button className="btn btn-primary" onClick={openNew}><FaPlus aria-hidden="true" />Nuevo producto</button>}
    </PageHeader>

    {cargando && <p className="crud-cargando" role="status">Cargando inventario…</p>}

    {!!lowProducts.length && <div className="alert-banner">
      <FaExclamationTriangle aria-hidden="true" />

      <div>
        <strong>{lowProducts.length} producto{lowProducts.length !== 1 ? "s" : ""} con stock bajo{outCount ? ` (${outCount} agotado${outCount !== 1 ? "s" : ""})` : ""}</strong>

        <div className="chips">{lowProducts.map((p) => <span className="chip" key={p.id}>{p.name} · {disponible(p)}</span>)}</div>
      </div>
    </div>}

    <div className="toolbar">
      <SearchInput
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        placeholder="Buscar producto, código o categoría..."
        etiqueta="Buscar en el inventario"
      />

      <FiltroDeProductos filtro={filtro} />

      {(ubicacionesVisibles.length > 1 || (!ubicacionVista && ubicacionesVisibles.length > 0)) && (
        <select
          className="filter-select"
          value={ubicacionVista ? vistaId : ""}
          onChange={(e) => setEleccion({ usuarioId, locationId: e.target.value })}
          aria-label="Cambiar de ubicación"
        >
          {!ubicacionVista && <option value="">Elige una ubicación</option>}
          {ubicacionesVisibles.map((u) => (
            <option key={u.locationId} value={u.locationId}>{u.locationName}</option>
          ))}
        </select>
      )}

      {ubicacionVista && (
        <p className="chip-ubicacion">
          <FaMapMarkerAlt aria-hidden="true" />
          <span>Ubicación actual:</span>
          <strong>{ubicacionVista.locationName}</strong>
          {esLaSuya && <span className="chip-suya">Tu ubicación</span>}
        </p>
      )}
    </div>

    {avisoDeUbicacion && <p className="alert-banner" role="note">{avisoDeUbicacion}</p>}

    <div className="table-wrap">
      <table className="tabla-adaptable">
        <thead>
          <tr>
            <th className="celda-miniatura"></th>
            <th scope="col">Producto</th>
            <th scope="col">Código</th>
            <th scope="col" className="num">Precio</th>
            {isAdmin && <th scope="col" className="num">Costo</th>}
            <th scope="col" className="num th-envuelve">{ubicacionVista ? `Disponible en ${ubicacionVista.locationName}` : "Disponible"}</th>
            {puedeVerElTotal && <th scope="col" className="num">Stock total</th>}
            <th scope="col">Estado</th>
            {puedeAdministrar && <th scope="col" className="th-acciones">Acciones</th>}
          </tr>
        </thead>

        <tbody>
          {filtered.map((p) => {
            const aqui = disponible(p)
            const [label, variante] = aqui === null ? [] : estadoDeExistencia(aqui, minimoDe(p))

            return <tr key={p.id}>
              <td className="celda-miniatura"><MiniaturaDeProducto url={p.imageUrl} nombre={p.name} codigo={p.code} /></td>
              <td className="celda-titulo"><span className="product-name">{p.name}</span><span className="product-cat">{p.category}</span></td>
              <td data-etiqueta="Código"><span className="celda-codigo">{p.code || "—"}</span></td>
              <td className="num" data-etiqueta="Precio">{formatMoney(p.price)}</td>
              {isAdmin && <td className="num celda-secundaria" data-etiqueta="Costo">{conCostos ? formatMoney(costos[p.id]) : "—"}</td>}
              <td className="num celda-disponible" data-etiqueta="Disponible">{aqui === null ? "—" : `${aqui} u.`}</td>
              {puedeVerElTotal && <td className="num celda-secundaria" data-etiqueta="Stock total">{p.stock} u.</td>}
              <td data-etiqueta="Estado">{label ? <StatusBadge variante={variante}>{label}</StatusBadge> : "—"}</td>
              {puedeAdministrar && <td className="celda-acciones"><div className="row-actions">
                <button type="button" className="btn-icono" aria-label={`Editar ${p.name}`} title="Editar" onClick={() => openEdit(p)}><FaPen aria-hidden="true" /></button>
                {puedeEliminar && <button type="button" className="btn-icono is-peligro" aria-label={`Eliminar ${p.name}`} title="Eliminar" onClick={() => remove(p.id)}><FaTrash aria-hidden="true" /></button>}
              </div></td>}
            </tr>
          })}
        </tbody>
      </table>

      {filtered.length === 0 && (products.length ? (
        <EmptyState
          Icono={FaSearch}
          titulo="No se encontraron resultados"
          descripcion={filtro.activo ? filtro.mensaje(search) : "Prueba con otro nombre, código o categoría."}
        />
      ) : (
        <EmptyState
          Icono={FaBoxOpen}
          titulo="No hay productos todavía"
          descripcion={puedeAdministrar ? "Usa «Nuevo producto» para registrar el primero." : "Cuando se registren productos, aparecerán aquí."}
        />
      ))}
    </div>

    {ubicacionVista && (
      <p className="crud-nota">
        Estados y alertas son de {ubicacionVista.locationName}.{puedeVerElTotal ? " Stock total: la suma de todas las ubicaciones." : ""}
      </p>
    )}

    {ventanaCatalogo && (
      <ModalShell
        titulo="Categorías y marcas"
        onCerrar={cerrarCatalogo}
        ancho="modal-lg"
      >
        <CategoriasYMarcas onCambio={marcarCambioDelCatalogo} />
      </ModalShell>
    )}

    {modalOpen && (
      <ModalShell
        titulo={form.id ? "Editar producto" : "Nuevo producto"}
        onCerrar={cerrarModal}
        ancho="modal-wide"
        acciones={
          <>
            <button type="button" className="btn btn-secondary" onClick={cerrarModal}>Cancelar</button>
            <button type="button" className="btn btn-primary" onClick={save} disabled={guardando}>
              {guardando ? "Guardando…" : "Guardar producto"}
            </button>
          </>
        }
      >
        <div className="form-grid">
          <CampoDeCodigo
            form={form}
            esNuevo={!form.id}
            codigo={codigo}
            onCambiar={(valor) => setForm((actual) => ({ ...actual, code: valor }))}
            onGenerar={generarCodigo}
          />

          <FormField etiqueta="Nombre">
            <input id="products-nombre" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </FormField>

          <CampoConAlta
            id="products-categoria"
            etiqueta="Categoría"
            tipo="categoria"
            ayuda={ayudaCategoria}
            aviso={avisoAlta}
            puedeCrear={puedeCrearEnCatalogo}
            abierto={panelAlta === "categoria"}
            onAlternar={alternarPanel}
          >
            <input list="products-categorias-catalogo" autoComplete="off" value={form.category} onChange={(e) => cambiarParaElCodigo("category", e.target.value)} />
          </CampoConAlta>
          <OpcionesDeCategoria categorias={codigo.catalogo.categorias} />

          <CampoConAlta
            id="products-marca"
            etiqueta="Marca"
            tipo="marca"
            aviso={avisoAlta}
            puedeCrear={puedeCrearEnCatalogo}
            abierto={panelAlta === "marca"}
            onAlternar={alternarPanel}
          >
            <SelectorDeMarca marcas={codigo.catalogo.marcas} valor={form.brandId} onCambiar={(valor) => cambiarParaElCodigo("brandId", valor)} />
          </CampoConAlta>

          {puedeCrearEnCatalogo && panelAlta && (
            <div className="field full" id={`products-nueva-${panelAlta}`}>
              <AltaEnCatalogo
                key={panelAlta}
                tipo={panelAlta}
                id={`products-nueva-${panelAlta}`}
                catalogo={codigo.catalogo}
                nombreInicial={panelAlta === "categoria" && categoriaFueraDelCatalogo ? form.category.trim() : ""}
                onRecargar={codigo.recargar}
                onElegida={elegirDelCatalogo(panelAlta)}
                onCerrar={() => setPanelAlta(null)}
              />
            </div>
          )}

          <FormField etiqueta="Precio de venta">
            <input id="products-precio-de-venta" type="number" {...CAMPO_DE_IMPORTE} min="0" step="0.01" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} />
          </FormField>

          {"costPrice" in form && (
            <FormField etiqueta="Costo" ayuda="Confidencial: solo lo ven los administradores.">
              <input id="products-costo" type="number" {...CAMPO_DE_IMPORTE} min="0" step="0.01" value={form.costPrice} onChange={(e) => setForm({ ...form, costPrice: e.target.value })} />
            </FormField>
          )}

          <FormField etiqueta={form.id ? "Ubicación del ajuste" : "Ubicación de la existencia"}>
            <select id="products-ubicacion" value={ubicacionId} onChange={cambiarUbicacion}>
              <option value="">— Elige una ubicación —</option>
              {ubicacionesActivas.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </select>
          </FormField>

          <FormField etiqueta={form.id ? "Nueva existencia en esta ubicación" : "Existencia inicial"} ayuda={ayudaExistencia}>
            <input
              id="products-stock"
              type="number" {...CAMPO_DE_CANTIDAD}
              min="0"
              value={form.stock}
              placeholder={referencia === null ? "" : String(referencia)}
              disabled={Boolean(form.id) && referencia === null}
              onChange={(e) => setForm({ ...form, stock: e.target.value })}
            />
          </FormField>

          <FormField etiqueta="Stock mínimo general" ayuda="Marca el producto como escaso en Inventario y en el Dashboard. No es el mínimo de Reabastecimiento de cada ubicación.">
            <input id="products-stock-minimo" type="number" {...CAMPO_DE_CANTIDAD} min="0" value={form.minStock} onChange={(e) => setForm({ ...form, minStock: e.target.value })} />
          </FormField>

          <CampoDeMinimoDelAlta {...minimoDelAlta} />

          <FormField etiqueta="Proveedor" ancho="full">
            <select id="products-proveedor" value={form.supplierId} onChange={(e) => setForm({ ...form, supplierId: e.target.value })}>
              <option value="">— Sin proveedor —</option>
              {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </FormField>

          {/*
            El selector de imagen trae su propio control de archivo con el
            id que esperan las pruebas, así que aquí solo se le pone
            etiqueta y se deja el flujo de subida como estaba.
          */}
          <div className="field full">
            <label htmlFor="products-imagen">Imagen del producto</label>

            <SelectorDeImagen
              urlGuardada={form.imageUrl}
              archivo={imagenElegida}
              nombre={form.name}
              codigo={form.code}
              onElegir={setImagenElegida}
              onQuitar={() => { setImagenElegida(null); setForm((actual) => ({ ...actual, imageUrl: "" })) }}
            />
          </div>
        </div>
      </ModalShell>
    )}
  </div>
}

export default Products
