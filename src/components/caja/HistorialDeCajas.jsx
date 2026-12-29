import { useEffect, useState } from "react"

import { detalleDeCaja, historialDeCajas } from "../../lib/api/caja"
import { cuadreDe, numeroDeCaja, resumenDeCaja, cuandoEnHonduras } from "../../utils/cajaDiaria"
import { formatMoney } from "../../utils/format"
import { hoyEnHonduras } from "../../utils/reporteDiario"
import ResumenDeCaja from "./ResumenDeCaja"

/*
  Historial de cajas por fecha (y ubicación, para quien ve varias): cada caja con
  su cuadre, su detalle, la diferencia posterior al cierre, las correcciones y la
  reimpresión de sus tickets. También lo que quedó fuera de toda caja. La base
  decide qué ubicaciones ve cada quien: el vendedor, solo la suya.
*/

const haceDias = (dias) => hoyEnHonduras(new Date(Date.now() - dias * 86400000))

function Posterior({ posterior }) {
  if (!posterior?.hay) return null

  const partes = [
    ["ventas", "ventas"],
    ["efectivo", "efectivo esperado"],
    ["credito", "crédito"],
    ["abonos", "abonos"],
  ]
    .filter(([clave]) => Number(posterior[clave] || 0) !== 0)
    .map(([clave, texto]) => `${texto} ${Number(posterior[clave]) > 0 ? "+" : ""}${formatMoney(posterior[clave])}`)

  return (
    <p className="caja-nota caja-nota-destacada" role="note">
      Diferencia posterior al cierre (no cambia lo cerrado): {partes.join(", ")}.
    </p>
  )
}

function DetalleDeLaCaja({ caja, onReimprimir }) {
  const movimientos = caja.movimientos || []

  return (
    <div className="caja-detalle">
      <ResumenDeCaja resumen={caja.resumen} titulo={`Resumen de ${numeroDeCaja(caja.numero)}`} />
      <Posterior posterior={caja.posterior} />

      {movimientos.length > 0 && (
        <ul className="caja-movimientos" aria-label="Gastos y retiros">
          {movimientos.map((m) => (
            <li key={m.id} className={m.anulado ? "caja-movimiento-anulado" : undefined}>
              <span>{m.tipo === "retiro" ? "Retiro" : "Gasto"}: {m.tipo === "retiro" ? m.recibe : m.descripcion}</span>
              <b>{formatMoney(m.monto)}</b>
              {m.anulado && <span className="caja-nota">Anulado: {m.motivo_anulacion}</span>}
              {m.tipo === "retiro" && (
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => onReimprimir("retiro", caja, m)}>
                  Reimprimir
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {(caja.correcciones || []).map((k) => (
        <p key={k.id} className="caja-nota" role="note">
          Corrección de {k.corregida_por_nombre} ({cuandoEnHonduras(k.corregida_en)}): {k.motivo}
          {k.efectivo_contado === null ? "" : ` · contado corregido ${formatMoney(k.efectivo_contado)}`}
        </p>
      ))}

      <div className="caja-acciones">
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => onReimprimir("apertura", caja)}>
          Reimprimir apertura
        </button>
        {caja.estado === "cerrada" && (
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => onReimprimir("cierre", caja)}>
            Reimprimir cierre
          </button>
        )}
      </div>
    </div>
  )
}

function HistorialDeCajas({ onReimprimir }) {
  const [desde, setDesde] = useState(() => haceDias(7))
  const [hasta, setHasta] = useState(() => hoyEnHonduras())
  const [datos, setDatos] = useState(null)
  const [error, setError] = useState("")
  const [abierta, setAbierta] = useState(null)

  useEffect(() => {
    let vigente = true

    historialDeCajas({ desde, hasta })
      .then((r) => {
        if (!vigente) return
        setDatos(r)
        setError("")
      })
      .catch((problema) => {
        if (vigente) setError(problema.message)
      })

    return () => {
      vigente = false
    }
  }, [desde, hasta])

  const verDetalle = async (id) => {
    if (abierta?.id === id) {
      setAbierta(null)
      return
    }

    try {
      setAbierta(await detalleDeCaja(id))
    } catch (problema) {
      setError(problema.message)
    }
  }

  const cajas = datos?.cajas || []
  const fuera = datos?.fuera_de_caja || []

  return (
    <section className="caja-historial" aria-label="Historial de cajas">
      <div className="form-grid">
        <label className="field">
          Desde
          <input type="date" value={desde} max={hasta} onChange={(e) => setDesde(e.target.value)} />
        </label>
        <label className="field">
          Hasta
          <input type="date" value={hasta} min={desde} max={hoyEnHonduras()} onChange={(e) => setHasta(e.target.value)} />
        </label>
      </div>

      {error && (
        <p className="alert-banner" role="alert">
          {error}
        </p>
      )}

      {datos && cajas.length === 0 && <p className="caja-nota">No hay cajas en esas fechas.</p>}

      <ul className="caja-lista">
        {cajas.map((c) => {
          const cuadre = c.estado === "cerrada" ? cuadreDe(c.diferencia) : null

          return (
            <li key={c.id}>
              <button type="button" className="caja-lista-fila" aria-expanded={abierta?.id === c.id} onClick={() => verDetalle(c.id)}>
                <span>
                  <b>{numeroDeCaja(c.numero)}</b> · {c.ubicacion} · {cuandoEnHonduras(c.abierta_en)}
                </span>
                <span>{cuadre ? cuadre.texto : "Abierta"}</span>
              </button>
              {abierta?.id === c.id && <DetalleDeLaCaja caja={abierta} onReimprimir={onReimprimir} />}
            </li>
          )
        })}
      </ul>

      {fuera.length > 0 && (
        <div className="caja-fuera">
          <h4>Fuera de toda caja</h4>
          <ul>
            {fuera.map((f) => {
              const r = resumenDeCaja(f.resumen)

              return (
                <li key={`${f.ubicacion_id}-${f.desde}`}>
                  {f.ubicacion}: del {cuandoEnHonduras(f.desde)} al {cuandoEnHonduras(f.hasta)} · cobrado{" "}
                  {formatMoney(r.ventas.total + r.abonos.total)} (efectivo {formatMoney(r.ventas.efectivo + r.abonos.efectivo)})
                </li>
              )
            })}
          </ul>
        </div>
      )}
    </section>
  )
}

export default HistorialDeCajas
