import { useCallback, useEffect, useRef, useState } from "react"
import Swal from "sweetalert2"

import ModalShell from "../forms/ModalShell"
import TicketDeCaja from "../documents/TicketDeCaja"
import { abrirCaja, anularMovimiento, cerrarCaja, detalleDeCaja, estadoDeCaja, registrarGasto, registrarRetiro } from "../../lib/api/caja"
import { numeroDeCaja, resumenDeCaja, textoDeLaBarra, textoDeMotivo, cuandoEnHonduras } from "../../utils/cajaDiaria"
import { imprimirTicket } from "../../utils/documentUtils"
import { formatMoney } from "../../utils/format"
import { FormularioDeApertura, FormularioDeCierre, FormularioDeGasto, FormularioDeRetiro } from "./FormulariosDeCaja"
import HistorialDeCajas from "./HistorialDeCajas"
import ResumenDeCaja from "./ResumenDeCaja"

/*
  La caja diaria en Facturar (0070): una barra compacta con el estado y un panel
  con la apertura, los gastos, los retiros, el resumen, el cierre y el historial.

  Nunca toca la venta: no está en el camino del cobro, el carrito vive en
  Facturar y el panel se abre y se cierra encima sin perderlo. Sin abrir es solo
  un aviso. Si la caja no se puede leer, se dice y se sigue vendiendo.

  Solo aparece donde la ubicación usa la caja; si no, no hace nada (ni una
  consulta). `solicitud` sube cuando Facturar pide abrir el panel (la venta se
  rechazó porque se exige abrir la caja); `version` sube después de cada venta.
*/

const TITULOS_DE_IMPRESION = { apertura: "Apertura de caja", retiro: "Retiro de efectivo", cierre: "Cierre de caja" }

function Movimientos({ movimientos, puedeOperar, onAnular, onReimprimir }) {
  if (movimientos.length === 0) return <p className="caja-nota">Todavía no hay gastos ni retiros.</p>

  return (
    <ul className="caja-movimientos" aria-label="Gastos y retiros de la caja">
      {movimientos.map((m) => (
        <li key={m.id} className={m.anulado ? "caja-movimiento-anulado" : undefined}>
          <span>
            {m.tipo === "retiro" ? `Retiro (${textoDeMotivo(m.motivo)}) · recibe ${m.recibe}` : `Gasto · ${m.descripcion}`}
            <small>
              {m.registrado_por_nombre} · {cuandoEnHonduras(m.registrado_en)}
            </small>
          </span>
          <b>{formatMoney(m.monto)}</b>
          {m.anulado ? (
            <span className="caja-nota">Anulado: {m.motivo_anulacion}</span>
          ) : (
            puedeOperar && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => onAnular(m)}>
                Anular
              </button>
            )
          )}
          {m.tipo === "retiro" && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => onReimprimir(m)}>
              Reimprimir
            </button>
          )}
        </li>
      ))}
    </ul>
  )
}

function CajaDiaria({ ubicacion, empresa = {}, solicitud = 0, version = 0 }) {
  const usa = Boolean(ubicacion?.usesCashRegister)
  const ubicacionId = ubicacion?.id || null

  const [estado, setEstado] = useState(null)
  const [error, setError] = useState("")
  const [panel, setPanel] = useState(false)
  const [vista, setVista] = useState("caja")
  const [movimientos, setMovimientos] = useState([])
  const [imprimir, setImprimir] = useState(null)
  const ticket = useRef(null)

  // Lee el estado y los movimientos de la caja abierta, sin tocar la pantalla.
  const traer = useCallback(async () => {
    const nuevo = await estadoDeCaja(ubicacionId)
    const detalle = nuevo?.caja?.id ? await detalleDeCaja(nuevo.caja.id) : null

    return { nuevo, movimientos: detalle?.movimientos || [] }
  }, [ubicacionId])

  const aplicar = ({ nuevo, movimientos: lista }) => {
    setEstado(nuevo)
    setMovimientos(lista)
    setError("")
  }

  const fallar = (problema) => setError(problema?.message || "No se pudo leer la caja.")

  const leer = () => traer().then(aplicar, fallar)

  // Al entrar, después de cada venta y al abrir el panel. Nada de esto espera a la venta.
  useEffect(() => {
    if (!usa || !ubicacionId) return

    let vigente = true

    traer().then(
      (r) => {
        if (vigente) aplicar(r)
      },
      (problema) => {
        if (vigente) fallar(problema)
      }
    )

    return () => {
      vigente = false
    }
  }, [usa, ubicacionId, traer, version, panel])

  // Facturar pidió abrir el panel (se exige abrir la caja para vender).
  const [solicitudAtendida, setSolicitudAtendida] = useState(solicitud)

  if (solicitud !== solicitudAtendida) {
    setSolicitudAtendida(solicitud)

    if (solicitud > 0 && usa) {
      setVista("caja")
      setPanel(true)
    }
  }

  // Imprime el ticket que se pidió, con la impresión directa de la factura.
  useEffect(() => {
    if (!imprimir || !ticket.current) return

    imprimirTicket(ticket.current, TITULOS_DE_IMPRESION[imprimir.tipo])
      .catch((problema) => Swal.fire({ icon: "warning", title: "No se pudo imprimir", text: problema?.message || "Intenta reimprimirlo desde el historial." }))
      .finally(() => setImprimir(null))
  }, [imprimir])

  if (!usa) return null

  const caja = estado?.caja || null
  const abierta = estado?.estado === "abierta"
  const puedeOperar = Boolean(estado?.puede_operar)
  const debeHaber = resumenDeCaja(caja?.resumen).debeHaber

  const abrir = async (datos) => {
    const r = await abrirCaja({ ...datos, ubicacionId })

    await leer()

    if (r?.ya_abierta) {
      Swal.fire({ icon: "info", title: "La caja ya estaba abierta", text: `${r.abierta_por_nombre} la abrió a las ${cuandoEnHonduras(r.abierta_en)}. Es la misma caja para todos.` })
      return
    }

    setImprimir({ tipo: "apertura", caja: r })
  }

  const gasto = async (datos) => {
    await registrarGasto({ ...datos, ubicacionId })
    await leer()
  }

  const retiro = async (datos) => {
    const m = await registrarRetiro({ ...datos, ubicacionId })

    await leer()
    setImprimir({ tipo: "retiro", caja, movimiento: m })
  }

  const cerrar = async (datos) => {
    const r = await cerrarCaja({ ...datos, cajaId: caja.id })
    const detalle = await detalleDeCaja(r.id)

    await leer()
    setImprimir({ tipo: "cierre", caja: detalle })
  }

  const anular = async (movimiento) => {
    const respuesta = await Swal.fire({
      icon: "question",
      title: `¿Anular este ${movimiento.tipo}?`,
      text: "Queda visible y deja de restar del efectivo. Escribe el motivo.",
      input: "text",
      inputAttributes: { maxlength: "300", "aria-label": "Motivo de la anulación" },
      showCancelButton: true,
      confirmButtonText: "Anular",
      cancelButtonText: "Volver",
      inputValidator: (valor) => (String(valor || "").trim() ? undefined : "Escribe el motivo"),
    })

    if (!respuesta.isConfirmed) return

    try {
      await anularMovimiento({ movimientoId: movimiento.id, motivo: String(respuesta.value).trim() })
      await leer()
    } catch (problema) {
      Swal.fire({ icon: "error", title: "No se anuló", text: problema.message })
    }
  }

  const reimprimir = (tipo, cajaAImprimir, movimiento = null) => setImprimir({ tipo, caja: cajaAImprimir, movimiento, reimpresion: true })

  const abrirPanel = () => {
    setVista("caja")
    setPanel(true)
  }

  let botonDeLaBarra = "Ver caja"
  if (!abierta && puedeOperar) botonDeLaBarra = "Abrir caja"

  return (
    <>
      <div className={`caja-barra caja-barra-${estado?.estado || "cargando"}`} role="status">
        <span className="caja-barra-texto">{error ? "Caja: no se pudo leer. Puedes seguir vendiendo." : textoDeLaBarra(estado)}</span>
        {estado?.exige && !abierta && <span className="caja-barra-aviso">Aquí se exige abrir la caja para vender.</span>}
        <button type="button" className="btn btn-secondary btn-sm" onClick={abrirPanel}>
          {error ? "Reintentar" : botonDeLaBarra}
        </button>
      </div>

      {panel && (
        <ModalShell
          titulo={caja ? `Caja ${numeroDeCaja(caja.numero)} · ${estado.ubicacion}` : `Caja · ${estado?.ubicacion || ubicacion.name}`}
          subtitulo={textoDeLaBarra(estado)}
          onCerrar={() => setPanel(false)}
          ancho="modal-lg"
        >
          <div className="caja-panel">
            <div className="caja-pestanas" role="tablist" aria-label="Caja diaria">
              <button type="button" role="tab" aria-selected={vista === "caja"} className={vista === "caja" ? "activa" : ""} onClick={() => setVista("caja")}>
                Caja de hoy
              </button>
              <button type="button" role="tab" aria-selected={vista === "historial"} className={vista === "historial" ? "activa" : ""} onClick={() => setVista("historial")}>
                Historial
              </button>
            </div>

            {error && (
              <p className="alert-banner" role="alert">
                {error}
              </p>
            )}

            {vista === "historial" && <HistorialDeCajas onReimprimir={reimprimir} />}

            {vista === "caja" && estado && !abierta && (
              <>
                {estado.estado === "cerrada" && <p className="caja-nota">La última caja se cerró a las {cuandoEnHonduras(estado.ultima_cerrada?.cerrada_en)}. Las ventas después del cierre entran en la próxima que se abra.</p>}
                {estado.sin_caja && <ResumenDeCaja resumen={estado.sin_caja} titulo="Sin caja abierta" />}
                {puedeOperar ? (
                  <FormularioDeApertura antesDeAbrir={estado.sin_caja} onAbrir={abrir} />
                ) : (
                  <p className="caja-nota">Solo consulta: no puedes abrir la caja de esta ubicación.</p>
                )}
              </>
            )}

            {vista === "caja" && abierta && (
              <>
                {caja.de_otro_dia && (
                  <p className="alert-banner" role="note">
                    Esta caja se abrió el {caja.dia} y nadie la cerró. Ciérrala con el efectivo que hay ahora: incluye todo lo de su cajón hasta el cierre.
                  </p>
                )}
                <p className="caja-nota">
                  Abierta por {caja.abierta_por_nombre} · {cuandoEnHonduras(caja.abierta_en)}
                  {caja.nota_apertura ? ` · ${caja.nota_apertura}` : ""}
                </p>
                <ResumenDeCaja resumen={caja.resumen} />
                <h4 className="caja-subtitulo">Gastos y retiros</h4>
                <Movimientos movimientos={movimientos} puedeOperar={puedeOperar} onAnular={anular} onReimprimir={(m) => reimprimir("retiro", caja, m)} />
                {puedeOperar && (
                  <div className="caja-formularios">
                    <details>
                      <summary>Registrar un gasto</summary>
                      <FormularioDeGasto onRegistrar={gasto} />
                    </details>
                    <details>
                      <summary>Registrar un retiro de efectivo</summary>
                      <FormularioDeRetiro disponible={debeHaber} onRegistrar={retiro} />
                    </details>
                    <details>
                      <summary>Cerrar la caja</summary>
                      <FormularioDeCierre debeHaber={debeHaber} onCerrar={cerrar} />
                    </details>
                  </div>
                )}
              </>
            )}
          </div>
        </ModalShell>
      )}

      {imprimir && (
        <div ref={ticket} className="caja-ticket-oculto" aria-hidden="true">
          <TicketDeCaja tipo={imprimir.tipo} caja={imprimir.caja} movimiento={imprimir.movimiento} empresa={empresa} reimpresion={Boolean(imprimir.reimpresion)} />
        </div>
      )}
    </>
  )
}

export default CajaDiaria
