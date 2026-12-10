import { useContext, useMemo, useState } from "react"
import { FaPen, FaPlus, FaSearch, FaUsers } from "react-icons/fa"
import Swal from "sweetalert2"
import { ClientsContext, LocationsContext, ProductContext, SalesContext } from "../context/contexts"
import { useAuth } from "../hooks/useAuth"
import { useBloqueoDeActualizacion } from "../hooks/useBloqueoDeActualizacion"
import { useFiltroDeUbicacion } from "../hooks/useFiltroDeUbicacion"
import SelectorDeUbicacion from "../components/ubicacion/SelectorDeUbicacion"
import CarteraDelCliente from "../components/clients/CarteraDelCliente"
import VincularPorRtn from "../components/clients/VincularPorRtn"
import EmptyState from "../components/crud/EmptyState"
import PageHeader from "../components/crud/PageHeader"
import SearchInput from "../components/crud/SearchInput"
import { coincideBusqueda } from "../utils/texto"
import FormField from "../components/forms/FormField"
import ModalShell from "../components/forms/ModalShell"
import PreciosEspeciales from "../components/clients/PreciosEspeciales"
import { problemaDePrecios } from "../utils/preciosPorCliente"
import { guardarPreciosEspeciales, traerPreciosEspeciales } from "../lib/api/preciosPorCliente"
import SaldosIniciales from "../components/clients/SaldosIniciales"
import { registrarSaldoInicial } from "../lib/api/saldosIniciales"
import { borradorVacio, confirmarMontoAlto, facturasPendientesDe, montoDelTexto, pideConfirmacion, problemaDelSaldoInicial } from "../utils/saldosIniciales"

const emptyForm = { id: null, name: "", rtn: "", phone: "", address: "", email: "" }

function Clients() {
  const { clients = [], carteras = null, cargando, addClient, updateClient, refrescarClientes } = useContext(ClientsContext)

  // El contador consulta: sin alta ni edición (0036).
  const { user, soloLectura, isAdmin, hasPermission, permissions } = useAuth()

  /*
    Precios especiales en dos niveles (0059): el general del cliente lo cambia solo
    el administrador; el de una ubicación, el administrador o quien tiene el permiso
    de Clientes, solo en SU ubicación. El contador, no. Sin conexión hasPermission
    solo concede el punto de venta, así que aquí no se editan. Es la misma regla que
    aplica la base.
  */
  const puedeCambiarPrecios = !soloLectura && (isAdmin || (hasPermission(permissions.CLIENTS) && Boolean(user?.locationId)))
  const { products = [], company } = useContext(ProductContext) || {}

  /*
    Saldo inicial de cuentas por cobrar (0058): solo el administrador lo registra,
    corrige o anula. Los saldos llegan con las ventas, que es donde se cobran.
  */
  const conSaldosIniciales = isAdmin && !soloLectura
  const { sales = [], saldosIniciales = [], refrescarSaldosIniciales } = useContext(SalesContext) || {}
  const { locations = [] } = useContext(LocationsContext) || {}
  const [borrador, setBorrador] = useState(borradorVacio)
  const [search, setSearch] = useState("")
  const [modalOpen, setModalOpen] = useState(false)
  const [form, setForm] = useState(emptyForm)
  const [guardando, setGuardando] = useState(false)

  /*
    Carteras por ubicación (0059). El administrador ve todos los clientes, filtra por
    ubicación (la suya al entrar) y asigna o quita ubicaciones; al crear elige en qué
    cartera queda (la suya por omisión). El vendedor ve solo la cartera de su
    ubicación y trae un cliente de otra con su RTN exacto.
  */
  const filtroDeUbicacion = useFiltroDeUbicacion()
  const conCarteras = isAdmin && carteras !== null
  const [ubicacionNueva, setUbicacionNueva] = useState("")
  const [vinculando, setVinculando] = useState(false)

  // Con la ficha abierta, la actualización automática espera a que se cierre.
  useBloqueoDeActualizacion(modalOpen || vinculando, "cliente")

  /*
    Lo que se leyó, para enviar la lista de cada alcance solo si cambió. Si no se pudo
    leer, no se envía: guardar una lista vacía borraría los precios que ya tiene.
    `borradores`: lo editado por alcance ("" es el general; si no, una ubicación).
  */
  const sinPrecios = (alcance = "") => ({ leidos: { general: {}, porUbicacion: {} }, borradores: {}, alcance, cargando: false, fallo: false })
  const [precios, setPrecios] = useState(sinPrecios)

  const { filtrar: filtrarPorUbicacion } = filtroDeUbicacion
  const clientesDeLaUbicacion = useMemo(
    () => (carteras === null ? clients : filtrarPorUbicacion(clients, (c) => carteras[c.id] || [])),
    [clients, carteras, filtrarPorUbicacion]
  )

  const filteredClients = useMemo(() => {
    return clientesDeLaUbicacion.filter((c) => [c.name, c.rtn, c.phone, c.email].some((v) => coincideBusqueda(v, search)))
  }, [clientesDeLaUbicacion, search])

  const nombresDeUbicaciones = (clienteId) =>
    (carteras?.[clienteId] || []).map((id) => locations.find((u) => String(u.id) === String(id))?.name || "Ubicación").join(", ")

  const aFilas = (porProducto) =>
    Object.entries(porProducto).map(([productoId, precio]) => {
      const producto = products.find((p) => p.id === productoId)

      return {
        productoId,
        nombre: producto?.name || "Producto inactivo",
        codigo: producto?.code || "",
        precioGeneral: producto?.price ?? 0,
        precio: String(precio),
      }
    })

  // El administrador empieza por el general; el vendedor, por el de su ubicación.
  const alcanceInicial = isAdmin ? "" : user?.locationId || ""
  const nombreDeUbicacion = (id) => locations.find((u) => String(u.id) === String(id))?.name || "Ubicación"

  /*
    Qué alcances se ven en la ficha: el administrador, el general y cada ubicación de
    la cartera del cliente; el vendedor, solo el de su ubicación; quien solo consulta,
    los que pudo leer.
  */
  const alcancesDePrecios = () => {
    const general = { id: "", nombre: "Precio general (todas sus ubicaciones)" }
    const deUbicacion = (id) => ({ id, nombre: nombreDeUbicacion(id) })

    if (isAdmin) return [general, ...(form.id ? carteras?.[form.id] || [] : []).map(deUbicacion)]
    if (puedeCambiarPrecios) return [deUbicacion(user.locationId)]

    return [general, ...Object.keys(precios.leidos.porUbicacion).map(deUbicacion)]
  }

  const leidosDe = (alcance) => (alcance ? precios.leidos.porUbicacion[alcance] || {} : precios.leidos.general)
  const filasDe = (alcance) => precios.borradores[alcance] ?? aFilas(leidosDe(alcance))

  const openNew = () => {
    setForm(emptyForm)
    setUbicacionNueva(user?.locationId || "")
    setBorrador(borradorVacio())
    setPrecios(sinPrecios(alcanceInicial))
    setModalOpen(true)
  }

  const openEdit = async (client) => {
    setForm({ ...emptyForm, ...client })
    setBorrador(borradorVacio())
    setPrecios({ ...sinPrecios(alcanceInicial), cargando: true })
    setModalOpen(true)

    try {
      const leidos = await traerPreciosEspeciales(client.id)

      setPrecios({ ...sinPrecios(alcanceInicial), leidos })
    } catch {
      setPrecios({ ...sinPrecios(alcanceInicial), fallo: true })
    }
  }

  const huella = (filas) =>
    JSON.stringify(filas.map((f) => [f.productoId, Number(f.precio)]).sort(([a], [b]) => String(a).localeCompare(String(b))))

  // Los alcances que cambiaron, con su lista completa.
  const preciosCambiados = () =>
    Object.entries(precios.borradores).filter(([alcance, filas]) => huella(filas) !== huella(aFilas(leidosDe(alcance))))

  const save = async () => {
    if (!form.name.trim() || !form.phone.trim() || !form.address.trim()) {
      Swal.fire({ icon: "warning", title: "Faltan datos", text: "Nombre, teléfono y dirección son obligatorios" })
      return
    }

    const conPrecios = puedeCambiarPrecios && !precios.cargando && !precios.fallo
    const cambiados = conPrecios ? preciosCambiados() : []
    const problema = cambiados.map(([, filas]) => problemaDePrecios(filas)).find(Boolean) || null

    if (problema) {
      Swal.fire({ icon: "warning", title: "Revisa los precios", text: problema })
      return
    }

    // El saldo inicial se revisa antes de guardar nada: así un dato mal escrito no deja el cliente a medias.
    const montoDelSaldo = montoDelTexto(borrador.monto)
    const conSaldo = conSaldosIniciales && borrador.monto.trim() !== ""
    const problemaDelSaldo = conSaldo ? problemaDelSaldoInicial({ ...borrador, monto: montoDelSaldo }) : null

    if (problemaDelSaldo) {
      Swal.fire({ icon: "warning", title: "Revisa el saldo inicial", text: problemaDelSaldo })
      return
    }

    if (conSaldo && !(await confirmarMontoAlto(montoDelSaldo, company?.currency, "registrar"))) return

    setGuardando(true)
    try {
      let clienteId = form.id

      if (form.id) await updateClient(form.id, form)
      else clienteId = (await addClient(form, isAdmin ? { ubicacionId: ubicacionNueva || null } : undefined))?.id

      // Si los precios fallan, el cliente ya existe: el siguiente intento lo edita.
      setForm((actual) => ({ ...actual, id: clienteId }))

      // Cada alcance por separado: guardar uno no toca el general ni las demás ubicaciones.
      if (clienteId) {
        for (const [alcance, filas] of cambiados) await guardarPreciosEspeciales(clienteId, alcance || null, filas)
      }

      if (conSaldo && clienteId && !(await registrarElSaldo(clienteId, montoDelSaldo, !form.id))) return

      setModalOpen(false)
      setForm(emptyForm)
      Swal.fire({ icon: "success", title: form.id ? "Cliente actualizado" : "Cliente agregado" })
    } catch (e) {
      Swal.fire({ icon: "error", title: "No se pudo guardar", text: e.message })
    } finally {
      setGuardando(false)
    }
  }

  /*
    El cliente ya quedó guardado. Si el saldo falla, se dice así y la ventana sigue
    abierta, ya en modo edición: «Guardar cliente» reintenta con la misma clave, sin
    duplicar el cliente ni el saldo.
  */
  async function registrarElSaldo(clienteId, monto, esNuevo) {
    try {
      await registrarSaldoInicial({
        clienteId,
        ubicacionId: borrador.ubicacionId,
        monto,
        fechaCorte: borrador.fechaCorte,
        referencia: borrador.referencia.trim(),
        clave: borrador.clave,
        confirmarMontoAlto: pideConfirmacion(monto),
      })
    } catch (fallo) {
      Swal.fire({
        icon: "error",
        title: esNuevo ? "El cliente fue creado, pero su saldo inicial no se registró" : "El saldo inicial no se registró",
        text: `${fallo.message} Revisa los datos y pulsa «Guardar cliente» para intentarlo otra vez.`,
      })

      return false
    } finally {
      await refrescarSaldosIniciales?.()
    }

    return true
  }

  return (
    <div className="view active crud">
      <PageHeader descripcion="Gestiona tus clientes y su información de contacto.">
        {!soloLectura && !isAdmin && (
          <button className="btn btn-secondary" onClick={() => setVinculando(true)}><FaSearch aria-hidden="true" />Agregar por RTN</button>
        )}
        {!soloLectura && <button className="btn btn-primary" onClick={openNew}><FaPlus aria-hidden="true" />Nuevo cliente</button>}
      </PageHeader>

      {cargando && <p className="crud-cargando" role="status">Cargando clientes…</p>}

      <div className="toolbar">
        <SearchInput
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Buscar cliente..."
          etiqueta="Buscar por nombre, RTN, teléfono o correo"
        />

        {conCarteras && <SelectorDeUbicacion filtro={filtroDeUbicacion} conSinDeterminar etiquetaSinDeterminar="Sin ubicación asignada" />}
      </div>

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th scope="col">Cliente</th>
              <th scope="col">RTN</th>
              <th scope="col">Teléfono</th>
              <th scope="col">Correo</th>
              {conCarteras && <th scope="col">Ubicaciones</th>}
              <th></th>
            </tr>
          </thead>

          <tbody>
            {filteredClients.map((c) => (
              <tr key={c.id}>
                <td><span className="product-name">{c.name}</span><span className="product-cat">{c.address || "—"}</span></td>
                <td><span className="celda-codigo">{c.rtn || "—"}</span></td>
                <td><span className="celda-codigo">{c.phone || "—"}</span></td>
                <td className="celda-secundaria">{c.email || "—"}</td>
                {conCarteras && <td className="celda-secundaria">{nombresDeUbicaciones(c.id) || "Sin ubicación asignada"}</td>}
                <td><div className="row-actions">
                  {!soloLectura && <button className="btn btn-secondary btn-sm" onClick={() => openEdit(c)}><FaPen aria-hidden="true" />Editar</button>}
                </div></td>
              </tr>
            ))}
          </tbody>
        </table>

        {filteredClients.length === 0 && (clients.length ? (
          <EmptyState
            Icono={FaSearch}
            titulo="No se encontraron resultados"
            descripcion="Prueba con otro nombre, RTN, teléfono o correo."
          />
        ) : (
          <EmptyState
            Icono={FaUsers}
            titulo="No hay clientes todavía"
            descripcion="Usa «Nuevo cliente» para registrar el primero."
          />
        ))}
      </div>

      {modalOpen && (
        <ModalShell
          titulo={form.id ? "Editar cliente" : "Nuevo cliente"}
          onCerrar={() => setModalOpen(false)}
          cerrarAlPulsarFuera
          acciones={
            <>
              <button type="button" className="btn btn-secondary" onClick={() => setModalOpen(false)}>Cancelar</button>
              <button type="button" className="btn btn-primary" onClick={save} disabled={guardando}>
                {guardando ? "Guardando…" : "Guardar cliente"}
              </button>
            </>
          }
        >
          <div className="form-grid">
            <FormField etiqueta="Nombre">
              <input id="clients-nombre" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </FormField>

            <FormField etiqueta="RTN (opcional)">
              <input id="clients-rtn-opcional" value={form.rtn} onChange={(e) => setForm({ ...form, rtn: e.target.value })} />
            </FormField>

            <FormField etiqueta="Teléfono">
              <input id="clients-telefono" type="tel" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
            </FormField>

            <FormField etiqueta="Correo">
              <input id="clients-correo" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
            </FormField>

            <FormField etiqueta="Dirección" ancho="full">
              <input id="clients-direccion" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
            </FormField>

            {isAdmin && !form.id && (
              <FormField etiqueta="Cartera de la ubicación" ayuda="Los vendedores de esa ubicación lo verán. Puedes asignarlo a más después.">
                <select id="clients-ubicacion" value={ubicacionNueva} onChange={(e) => setUbicacionNueva(e.target.value)}>
                  <option value="">Sin ubicación por ahora</option>
                  {locations.filter((u) => u.active !== false).map((u) => (
                    <option key={u.id} value={u.id}>{u.name}</option>
                  ))}
                </select>
              </FormField>
            )}
          </div>

          {conCarteras && form.id && (
            <CarteraDelCliente
              clienteId={form.id}
              ubicacionesDelCliente={carteras[form.id] || []}
              ubicaciones={locations}
              onCambio={refrescarClientes}
            />
          )}

          {(puedeCambiarPrecios || form.id) && (
            <PreciosEspeciales
              filas={filasDe(precios.alcance)}
              onCambiar={(filas) => setPrecios((actual) => ({ ...actual, borradores: { ...actual.borradores, [actual.alcance]: filas } }))}
              alcances={alcancesDePrecios()}
              alcance={precios.alcance}
              onAlcance={(alcance) => setPrecios((actual) => ({ ...actual, alcance }))}
              general={precios.leidos.general}
              productos={products}
              editable={puedeCambiarPrecios}
              notaSinPermiso={
                hasPermission(permissions.CLIENTS) && !soloLectura && !user?.locationId
                  ? "Sin una ubicación asignada no puedes cambiar precios especiales."
                  : "Solo consulta."
              }
              cargando={precios.cargando}
              fallo={precios.fallo}
              moneda={company?.currency}
            />
          )}

          {conSaldosIniciales && (
            <SaldosIniciales
              saldos={form.id ? saldosIniciales.filter((s) => s.clienteId === form.id) : []}
              ubicaciones={locations}
              borrador={borrador}
              onCambiarBorrador={setBorrador}
              facturasPendientes={form.id ? facturasPendientesDe(sales, form.id) : null}
              moneda={company?.currency}
              onCambio={refrescarSaldosIniciales}
            />
          )}
        </ModalShell>
      )}

      {vinculando && <VincularPorRtn onCerrar={() => setVinculando(false)} onVinculado={refrescarClientes} />}
    </div>
  )
}

export default Clients
