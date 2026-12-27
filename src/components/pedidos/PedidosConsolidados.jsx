import { useEffect, useState } from "react"
import Swal from "sweetalert2"
import { FaEye, FaLayerGroup } from "react-icons/fa"

import EmptyState from "../crud/EmptyState"
import DetalleDeConsolidado from "./DetalleDeConsolidado"
import { avisarCambioDePedidos } from "../../hooks/useAvisosDePedidos"
import { useBloqueoDeActualizacion } from "../../hooks/useBloqueoDeActualizacion"
import {
  ESTADOS_DE_CONSOLIDADO,
  cancelarConsolidado,
  cerrarConsolidado,
  facturarConsolidado,
  traerBandejaDeConsolidados,
  traerDetalleDeConsolidado,
} from "../../lib/api/pedidos"
import { claseDelConsolidado } from "../../utils/coloresDeEstado"
import { conReintento } from "../../utils/conReintento"
import { fechaYHora, formatMoney } from "../../utils/format"
import { claveDeIdempotencia } from "../../utils/ids"
import { avisoDelDocumento } from "../../lib/nombreDelDocumento"

/*
  Pedidos consolidados (0061), dentro del módulo Pedidos: cada uno con su número PCO,
  cliente, destino, estado, envíos, orígenes, total, cobrado y saldo (lo que la base deje
  ver a quien mira), su detalle por origen y las acciones del destino: cerrar, facturar
  y cancelar todo. Todo lo decide y lo valida el servidor; aquí solo se pregunta y se
  muestra. Necesita conexión.
*/

const FILTROS = [
  { id: "abierto", etiqueta: "Abiertos" },
  { id: "cerrado", etiqueta: "Cerrados" },
  { id: "facturado", etiqueta: "Facturados" },
  { id: "cancelado", etiqueta: "Cancelados" },
  { id: "todos", etiqueta: "Todos" },
]

const hoyEnHonduras = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "America/Tegucigalpa", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date())

// «Factura … emitida» solo si la base la emitió como fiscal (misma regla que los títulos).
const tituloDelConsolidado = (c) => {
  if (c.esFiscal === null) return `Documento ${c.numeroFactura} emitido`

  return c.esFiscal ? `${avisoDelDocumento({ fiscal: true })} ${c.numeroFactura} emitida` : `${avisoDelDocumento({ fiscal: false })} ${c.numeroFactura} emitido`
}

// El resumen financiero antes de facturar, y el vencimiento que confirma el destino si es a crédito.
async function confirmarFactura(c) {
  const k = c.cuentas
  const resumen = `Una sola factura de ${c.destino} a nombre de ${c.cliente} por ${formatMoney(k.total)}, con ${k.envios} ${
    k.envios === 1 ? "envío" : "envíos"
  } (${c.origenes.join(", ")}). Cobrado en los orígenes: ${formatMoney(k.cobrado)}, que no se cobra otra vez. Pendiente del cliente: ${formatMoney(k.saldo)}. El inventario ya salió de cada origen.`

  if (k.formaPago !== "credito") {
    const r = await Swal.fire({ icon: "question", title: `¿Facturar ${c.numero} al contado?`, text: resumen, showCancelButton: true, confirmButtonText: "Facturar", cancelButtonText: "Volver" })

    return r.isConfirmed ? { fecha: null } : null
  }

  const tope = k.vencimientoSugerido
  const r = await Swal.fire({
    icon: "question",
    title: `¿Facturar ${c.numero} a crédito?`,
    text: `${resumen} Confirma la fecha de vencimiento${tope ? `: no puede ser posterior a ${tope}, la más próxima acordada en los envíos` : ""}.`,
    input: "date",
    inputValue: tope || "",
    inputAttributes: { min: hoyEnHonduras(), ...(tope ? { max: tope } : {}), "aria-label": "Fecha de vencimiento" },
    showCancelButton: true,
    confirmButtonText: "Facturar",
    cancelButtonText: "Volver",
    inputValidator: (valor) => {
      if (!valor && tope) return "Confirma la fecha de vencimiento."
      if (valor && valor < hoyEnHonduras()) return "La fecha no puede ser anterior a hoy."
      if (valor && tope && valor > tope) return `No puede ser posterior a ${tope}.`

      return undefined
    },
  })

  return r.isConfirmed ? { fecha: r.value || null } : null
}

function PedidosConsolidados({ sinConexion, alFacturar }) {
  const [estado, setEstado] = useState("abierto")
  const [version, setVersion] = useState(0)
  const claveLista = `${estado}|${version}`
  const [lista, setLista] = useState({ clave: null, filas: [], error: "" })
  const [abiertoId, setAbiertoId] = useState(null)
  const [versionDetalle, setVersionDetalle] = useState(0)
  const claveDetalle = abiertoId ? `${abiertoId}|${versionDetalle}` : null
  const [cargado, setCargado] = useState({ clave: null, consolidado: null, error: "" })
  const [operando, setOperando] = useState(null)

  useBloqueoDeActualizacion(Boolean(operando), "operacion-de-consolidado")

  useEffect(() => {
    let vigente = true

    traerBandejaDeConsolidados(estado).then(
      (filas) => vigente && setLista({ clave: claveLista, filas, error: "" }),
      (problema) => vigente && setLista({ clave: claveLista, filas: [], error: problema.message })
    )

    return () => {
      vigente = false
    }
  }, [claveLista, estado])

  useEffect(() => {
    if (!claveDetalle) return undefined

    let vigente = true

    traerDetalleDeConsolidado(abiertoId).then(
      (consolidado) => vigente && setCargado({ clave: claveDetalle, consolidado, error: "" }),
      (problema) => vigente && setCargado({ clave: claveDetalle, consolidado: null, error: problema.message })
    )

    return () => {
      vigente = false
    }
  }, [claveDetalle, abiertoId])

  const cargando = lista.clave !== claveLista
  const detalle = cargado.clave === claveDetalle ? cargado.consolidado : null

  const operar = async (modo, llamada, { sinRespuesta, tituloDelError, exito }) => {
    setOperando(modo)

    try {
      const hecho = await conReintento(llamada, sinRespuesta)

      if (hecho) {
        avisarCambioDePedidos()
        setVersion((n) => n + 1)
        setVersionDetalle((n) => n + 1)
        await Promise.resolve(alFacturar?.()).catch(() => {})
        Swal.fire({ icon: "success", ...exito(hecho) })
      }
    } catch (problema) {
      setVersionDetalle((n) => n + 1)
      Swal.fire({ icon: "error", title: tituloDelError, text: problema?.message || "Vuelve a intentarlo." })
    } finally {
      setOperando(null)
    }
  }

  const cerrarPedido = async () => {
    const r = await Swal.fire({
      icon: "warning",
      title: `¿Cerrar ${detalle.numero}?`,
      text: "Ya no se le podrán agregar envíos y no se vuelve a abrir. Cerrar no factura: la factura se emite después con «Facturar».",
      showCancelButton: true,
      confirmButtonText: "Cerrar pedido",
      cancelButtonText: "Volver",
    })

    if (!r.isConfirmed) return

    await operar("cerrar", () => cerrarConsolidado(detalle.id), {
      sinRespuesta: "El pedido pudo haberse cerrado o no.",
      tituloDelError: "No se pudo cerrar el pedido",
      exito: (c) => ({ title: `${c.numero} cerrado`, text: "Ya no admite envíos. Factúralo cuando esté listo." }),
    })
  }

  const facturar = async () => {
    const eleccion = await confirmarFactura(detalle)

    if (!eleccion) return

    await operar("facturar", () => facturarConsolidado(detalle.id, eleccion.fecha), {
      sinRespuesta: "La factura pudo haberse emitido o no.",
      tituloDelError: "No se pudo facturar el pedido",
      exito: (c) => ({
        title: c.yaFacturado ? `${c.numero} ya estaba facturado` : tituloDelConsolidado(c),
        text: `${c.esFiscal ? "Una sola factura" : "Un solo documento"} para los ${c.envios} envíos de ${c.numero}.`,
      }),
    })
  }

  const cancelarTodo = async () => {
    const r = await Swal.fire({
      icon: "warning",
      title: `¿Cancelar ${detalle.numero} completo?`,
      text: "Se cancela cada uno de sus envíos, como si se cancelaran uno por uno: lo cobrado queda por devolver y los productos se registran al volver, desde cada envío.",
      input: "textarea",
      inputLabel: "Motivo de la cancelación",
      inputAttributes: { maxlength: "500", "aria-label": "Motivo de la cancelación" },
      showCancelButton: true,
      confirmButtonText: "Cancelar todo",
      cancelButtonText: "Volver",
      inputValidator: (valor) => (String(valor || "").trim().length < 5 ? "Escribe el motivo (al menos 5 caracteres)." : undefined),
    })

    if (!r.isConfirmed) return

    const clave = claveDeIdempotencia()

    await operar("cancelar", () => cancelarConsolidado(detalle.id, String(r.value).trim(), clave), {
      sinRespuesta: "El pedido pudo haberse cancelado o no.",
      tituloDelError: "No se pudo cancelar el pedido",
      exito: (c) => ({ title: `${c.numero} cancelado`, text: "Cada envío quedó cancelado. Lo pendiente se completa desde cada uno." }),
    })
  }

  return (
    <>
      <label className="pedidos-filtro">
        <span>Estado</span>
        <select className="filter-select" value={estado} onChange={(evento) => setEstado(evento.target.value)}>
          {FILTROS.map((f) => (
            <option key={f.id} value={f.id}>
              {f.etiqueta}
            </option>
          ))}
        </select>
      </label>

      {cargando && <p className="crud-cargando" role="status">Cargando pedidos consolidados…</p>}
      {!cargando && lista.error && <p className="alert-banner" role="alert">{lista.error}</p>}

      {!cargando && !lista.error && lista.filas.length === 0 && (
        <EmptyState
          Icono={FaLayerGroup}
          titulo="No hay pedidos consolidados con este filtro"
          descripcion="Se forman al enviar un pedido con «Agregar a un pedido existente»: varios envíos del mismo cliente, una sola factura."
        />
      )}

      {!cargando && lista.filas.length > 0 && (
        <ul className="pedidos-lista consolidados-lista">
          {lista.filas.map((c) => (
            <li key={c.id}>
              <button type="button" className="pedidos-tarjeta consolidado-tarjeta" onClick={() => setAbiertoId(c.id)} aria-label={`Abrir el pedido consolidado ${c.numero}`}>
                <span className="pedidos-col pedidos-col-numero">
                  <b>{c.numero}</b>
                  {c.bloqueado && <span className="badge badge-low">Con envío por resolver</span>}
                </span>
                <span className="pedidos-col pedidos-col-cliente">
                  <span className="pedidos-cliente">{c.completo ? c.cliente : "Pedido de otra ubicación"}</span>
                  <span className="pedidos-tarjeta-suave">
                    {c.envios} {c.envios === 1 ? "envío" : "envíos"} · {c.origenes.join(", ")}
                    {c.completo ? ` → ${c.destino}` : ""}
                    {c.numeroFactura ? ` · ${c.numeroFactura}` : ""}
                  </span>
                </span>
                <span className="pedidos-col pedidos-col-fecha pedidos-tarjeta-suave">{fechaYHora(c.creadoEn)}</span>
                <span className="pedidos-col pedidos-col-importe">
                  {c.completo && (
                    <>
                      <span className="pos-importe">{formatMoney(c.total)}</span>
                      <span className="pedidos-tarjeta-suave pedidos-pagos">
                        <span>Cobrado {formatMoney(c.cobrado)}</span>
                        <span>Saldo {formatMoney(c.saldo)}</span>
                      </span>
                    </>
                  )}
                </span>
                <span className="pedidos-col pedidos-col-estado">
                  <span className={claseDelConsolidado(c.estado)}>{ESTADOS_DE_CONSOLIDADO[c.estado] || c.estado}</span>
                </span>
                <span className="pedidos-col pedidos-col-ver" aria-hidden="true">
                  <FaEye />
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {abiertoId && (
        <DetalleDeConsolidado
          consolidado={detalle}
          cargando={!detalle && !cargado.error}
          error={cargado.clave === claveDetalle ? cargado.error : ""}
          operando={operando}
          sinConexion={sinConexion}
          onCerrarConsolidado={cerrarPedido}
          onFacturar={facturar}
          onCancelarTodo={cancelarTodo}
          onCerrar={() => setAbiertoId(null)}
        />
      )}
    </>
  )
}

export default PedidosConsolidados
