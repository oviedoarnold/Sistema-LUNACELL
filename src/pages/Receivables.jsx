import { useContext, useMemo, useState } from "react"
import { FaCheckCircle, FaHandHoldingUsd, FaList, FaSearch } from "react-icons/fa"
import Swal from "sweetalert2"

import { ClientsContext, LocationsContext, ProductContext, SalesContext } from "../context/contexts"
import { useAuth } from "../hooks/useAuth"
import EmptyState from "../components/crud/EmptyState"
import PageHeader from "../components/crud/PageHeader"
import SearchInput from "../components/crud/SearchInput"
import DetalleDeCuenta from "../components/receivables/DetalleDeCuenta"
import ModalDeCobro from "../components/receivables/ModalDeCobro"
import EtiquetaSaldoInicial from "../components/receivables/EtiquetaSaldoInicial"

import { cuentasPorCobrar, deudaTotalDeLasCuentas } from "../utils/cuentasPorCobrar"
import { registrarPagoCliente } from "../lib/api/cobros"
import { coincideBusqueda } from "../utils/texto"
import { claveDeIdempotencia } from "../utils/ids"
import { formatMoney } from "../utils/format"

/*
  Cuentas por cobrar, una por cliente.

  Antes esto vivía dentro del historial y mostraba una fila por factura, así
  que un cliente con cuatro facturas aparecía cuatro veces y había que
  cobrarle cuatro veces. Pero un cliente que paga no paga facturas: paga lo
  que debe.

  Las facturas siguen existiendo enteras y separadas en la base. Lo que se
  junta es la presentación y el cobro.
*/
function Receivables() {
  const {
    sales = [],
    saldosIniciales = [],
    errorSaldosIniciales = "",
    cargando,
    refrescarVentas,
  } = useContext(SalesContext)
  const { clients = [] } = useContext(ClientsContext)
  const { company, refrescarEmpresa } = useContext(ProductContext)
  const { locations = [], refrescar: refrescarUbicaciones } = useContext(LocationsContext) || {}

  // El contador consulta las cuentas; no registra cobros (0036).
  const { soloLectura, user } = useAuth()

  /*
    Dónde se cobra el porcentaje adicional (0067): en la ubicación de quien cobra;
    si no tiene una, en la de lo que el abono cubre (lo decide el modal con la previa).
  */
  const cobraEn = (ubicacionId) => locations.find((u) => String(u.id) === String(ubicacionId))?.chargesFee
  const cobraQuienCobra = user?.locationId ? cobraEn(user.locationId) !== false : null

  /*
    company llega nula —no ausente— mientras la empresa no ha cargado, así
    que el valor por omisión de la desestructuración no la cubre.
  */
  const moneda = company?.currency || "L"

  const [busqueda, setBusqueda] = useState("")
  const [detalleDe, setDetalleDe] = useState(null)
  const [cobrandoA, setCobrandoA] = useState(null)
  const [enviando, setEnviando] = useState(false)
  const [errorDeCobro, setErrorDeCobro] = useState("")

  /*
    La clave identifica la INTENCIÓN de cobro, no el clic.

    Se genera al abrir la ventana y NO se renueva al reintentar: si la red
    se cayó sin decir si el cobro entró, el segundo intento lleva la misma
    clave y el motor devuelve el pago que ya existía en vez de cobrarle al
    cliente dos veces.

    Tampoco se renueva cuando el usuario corrige el monto tras un fallo, y
    eso es deliberado. Si el primer intento sí llegó a registrarse, el
    motor rechaza la clave por venir con otro monto —que es exactamente lo
    que debe pasar— en vez de cobrar una segunda vez sin que nadie lo note.
    Cerrar y volver a abrir empieza una intención nueva.
  */
  const [claveDelCobro, setClaveDelCobro] = useState(null)

  // Facturas a crédito y saldos iniciales (0058): una sola cuenta por cliente.
  const cuentas = useMemo(
    () => cuentasPorCobrar(sales, clients, saldosIniciales),
    [sales, clients, saldosIniciales]
  )

  /*
    Sin los saldos iniciales la deuda que se ve está incompleta, y el reparto que
    haría el servidor no sería el que se enseña: no se cobra hasta poder leerlos.
  */
  const sinSaldosIniciales = Boolean(errorSaldosIniciales)

  const cuentasVisibles = useMemo(
    () =>
      cuentas.filter((cuenta) =>
        [cuenta.nombre, cuenta.rtn, cuenta.telefono].some((dato) =>
          coincideBusqueda(dato, busqueda)
        )
      ),
    [cuentas, busqueda]
  )

  const deudaTotal = deudaTotalDeLasCuentas(cuentas)

  /*
    Las ventanas leen de `cuentas` en cada render en vez de guardarse una
    copia: así, apenas se registra un abono, el detalle y el modal ven la
    deuda nueva sin que nadie tenga que sincronizarlos.
  */
  const cuentaDelDetalle = detalleDe
    ? cuentas.find((cuenta) => cuenta.clienteId === detalleDe)
    : null

  const cuentaDelCobro = cobrandoA
    ? cuentas.find((cuenta) => cuenta.clienteId === cobrandoA)
    : null

  const abrirCobro = (cuenta) => {
    setClaveDelCobro(claveDeIdempotencia())
    setErrorDeCobro("")
    setCobrandoA(cuenta.clienteId)
  }

  const cerrarCobro = () => {
    setCobrandoA(null)
    setErrorDeCobro("")
    setClaveDelCobro(null)
  }

  const confirmarCobro = async ({ monto, nota, cobros }) => {
    if (!cuentaDelCobro || enviando) return

    setEnviando(true)
    setErrorDeCobro("")

    let pago

    try {
      pago = await registrarPagoCliente(cuentaDelCobro.clienteId, {
        monto,
        nota,
        clave: claveDelCobro,
        cobros,
      })
    } catch (problema) {
      /*
        El servidor mandó. Puede haber rechazado porque otro cajero cobró
        entre que se abrió esta ventana y se pulsó Confirmar, así que además
        de decirlo se recarga: quedarse enseñando una deuda que ya no existe
        invita a intentarlo otra vez con el mismo monto equivocado.
      */
      setErrorDeCobro(problema.message)

      await refrescarVentas().catch(() => {})

      // Si cambió el porcentaje adicional o dónde se cobra, el cargo se vuelve a calcular con lo vigente.
      if (problema?.motivo === "porcentaje-cambiado" || problema?.motivo === "reglas-distintas") {
        await Promise.all([refrescarEmpresa?.(), refrescarUbicaciones?.()]).catch(() => {})
      }

      return
    } finally {
      setEnviando(false)
    }

    cerrarCobro()

    await refrescarVentas().catch(() => {})

    mostrarResumen(pago, moneda)
  }

  return (
    <div className="view active crud">
      <PageHeader descripcion="Lo que cada cliente debe, en una sola cuenta." />

      {cargando && (
        <p className="crud-cargando" role="status">
          Cargando cuentas…
        </p>
      )}

      {sinSaldosIniciales && (
        <p className="precios-especiales-aviso" role="alert">
          No se pudieron cargar los saldos iniciales: la deuda que se muestra puede
          estar incompleta y no se puede abonar. Vuelve a abrir la pantalla.
        </p>
      )}

      <div className="historial-totales">
        <div className="historial-total">
          <span className="historial-total-label">Clientes con deuda</span>
          <strong className="historial-total-valor">{cuentas.length}</strong>
        </div>

        <div className="historial-total alineado-derecha">
          <span className="historial-total-label">Total por cobrar</span>

          <strong
            className={
              deudaTotal > 0
                ? "historial-total-valor pendiente"
                : "historial-total-valor saldado"
            }
          >
            {formatMoney(deudaTotal, moneda)}
          </strong>
        </div>
      </div>

      <div className="toolbar">
        <SearchInput
          value={busqueda}
          onChange={(evento) => setBusqueda(evento.target.value)}
          placeholder="Buscar cliente..."
          etiqueta="Buscar por nombre, RTN o teléfono"
        />
      </div>

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th scope="col">Cliente</th>
              <th scope="col" className="celda-numero">Saldo inicial</th>
              <th scope="col">Facturas pendientes</th>
              <th scope="col" className="celda-numero">Deuda total</th>
              <th></th>
            </tr>
          </thead>

          <tbody>
            {cuentasVisibles.map((cuenta) => (
              <tr key={cuenta.clienteId}>
                <td>
                  <span className="product-name">{cuenta.nombre}</span>

                  <span className="product-cat">
                    {cuenta.rtn || cuenta.telefono || "—"}
                  </span>
                </td>

                <td className="celda-numero">
                  {cuenta.saldoInicialPendiente > 0 ? (
                    <>
                      <EtiquetaSaldoInicial />
                      <span className="cxc-facturas">
                        {formatMoney(cuenta.saldoInicialPendiente, moneda)}
                      </span>
                    </>
                  ) : (
                    <span className="celda-secundaria">—</span>
                  )}
                </td>

                <td>
                  <span className="cxc-facturas">
                    {cuenta.facturasPendientes}
                  </span>

                  {cuenta.masAntigua && (
                    <span className="product-cat">
                      la más antigua, {cuenta.masAntigua.fecha}
                    </span>
                  )}
                </td>

                <td className="celda-numero">
                  <strong className="cxc-saldo">
                    {formatMoney(cuenta.deudaTotal, moneda)}
                  </strong>
                </td>

                <td>
                  <div className="row-actions">
                    <button
                      className="btn btn-secondary btn-sm"
                      onClick={() => setDetalleDe(cuenta.clienteId)}
                    >
                      <FaList aria-hidden="true" />
                      Ver detalle
                    </button>

                    {!soloLectura && (
                      <button
                        className="btn btn-primary btn-sm"
                        onClick={() => abrirCobro(cuenta)}
                        disabled={sinSaldosIniciales}
                      >
                        <FaHandHoldingUsd aria-hidden="true" />
                        Abonar
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        {cuentasVisibles.length === 0 &&
          (cuentas.length ? (
            <EmptyState
              Icono={FaSearch}
              titulo="No se encontraron resultados"
              descripcion="Prueba con otro nombre, RTN o teléfono."
            />
          ) : (
            <EmptyState
              Icono={FaCheckCircle}
              titulo="Nadie debe nada"
              descripcion="Cuando una venta al crédito quede con saldo, o se registre un saldo inicial, su cliente aparecerá aquí."
            />
          ))}
      </div>

      {cuentaDelDetalle && (
        <DetalleDeCuenta
          cuenta={cuentaDelDetalle}
          moneda={moneda}
          onCerrar={() => setDetalleDe(null)}
        />
      )}

      {cuentaDelCobro && (
        <ModalDeCobro
          key={cuentaDelCobro.clienteId}
          cuenta={cuentaDelCobro}
          moneda={moneda}
          tasas={company?.cargos}
          cobraQuienCobra={cobraQuienCobra}
          cobraEn={cobraEn}
          cobrando={enviando}
          error={errorDeCobro}
          onConfirmar={confirmarCobro}
          onCerrar={cerrarCobro}
        />
      )}
    </div>
  )
}

/*
  El resumen de lo que pasó, con los números del servidor y no con los que
  se habían enseñado antes de confirmar.
*/
function mostrarResumen(pago, moneda) {
  const lineas = pago.aplicaciones
    .map((aplicacion) => {
      const esSaldo = aplicacion.tipo === "saldo_inicial"
      let resto = esSaldo ? " · cancelado" : " · cancelada"

      if (aplicacion.saldoPosterior > 0) resto = ` · queda ${formatMoney(aplicacion.saldoPosterior, moneda)}`

      return `${esSaldo ? "Saldo inicial" : aplicacion.numero}: ${formatMoney(aplicacion.aplicado, moneda)}${resto}`
    })
    .join("\n")

  const saldado = pago.saldoPosterior <= 0

  Swal.fire({
    icon: "success",

    title: pago.repetido
      ? "Este abono ya estaba registrado"
      : saldado
        ? "Cuenta cancelada"
        : "Abono registrado",

    text:
      `Se recibieron ${formatMoney(pago.monto, moneda)}. ` +
      `La deuda pasó de ${formatMoney(pago.saldoAnterior, moneda)} a ` +
      `${formatMoney(pago.saldoPosterior, moneda)}.\n\n${lineas}`,
  })
}

export default Receivables
