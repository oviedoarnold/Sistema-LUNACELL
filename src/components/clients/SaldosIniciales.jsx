import { useState } from "react"

import FormField from "../forms/FormField"
import EtiquetaSaldoInicial from "../receivables/EtiquetaSaldoInicial"
import { anularSaldoInicial, corregirSaldoInicial } from "../../lib/api/saldosIniciales"
import { formatMoney, fechaYHora } from "../../utils/format"
import { claveDeIdempotencia } from "../../utils/ids"
import { CAMPO_DE_IMPORTE } from "../../utils/camposNumericos"
import { confirmarMontoAlto, fechaDeCorte, hoyEnHonduras, montoDelTexto, pideConfirmacion, problemaDelMonto } from "../../utils/saldosIniciales"

/*
  Saldo inicial de cuentas por cobrar (0058), dentro de la ficha del cliente. Solo
  la ve el administrador.

  Lo ya registrado no se edita en el formulario: se corrige (monto nuevo y motivo)
  o, si no tiene abonos, se anula. Cada cambio se guarda en el acto y queda en el
  historial. Un saldo nuevo, en cambio, se registra al guardar el cliente.
*/

function textoDelCambio(cambio, moneda) {
  const quien = `${fechaYHora(cambio.fecha)} · ${cambio.usuario}`

  if (cambio.tipo === "anulacion") return `${quien}: anulado (era ${formatMoney(cambio.montoAnterior, moneda)}). ${cambio.motivo}`

  return `${quien}: ${formatMoney(cambio.montoAnterior, moneda)} → ${formatMoney(cambio.montoNuevo, moneda)}. ${cambio.motivo}`
}

/* Un saldo registrado: sus cifras, su historial y, si sigue vigente, corregir o anular. */
function TarjetaDeSaldo({ saldo, ubicacion, moneda, onCambio }) {
  const [accion, setAccion] = useState(null)
  const [monto, setMonto] = useState("")
  const [motivo, setMotivo] = useState("")
  const [aviso, setAviso] = useState("")
  const [enviando, setEnviando] = useState(false)
  const [clave, setClave] = useState(null)

  const abrir = (cual) => {
    setAccion(cual)
    setMonto(String(saldo.monto))
    setMotivo("")
    setAviso("")
    setClave(claveDeIdempotencia())
  }

  const cerrar = () => setAccion(null)

  const enviar = async (evento) => {
    evento.preventDefault()

    if (enviando) return

    const nuevo = montoDelTexto(monto)
    const problema = accion === "corregir" ? problemaDelMonto(nuevo) : null

    if (problema) return setAviso(problema)
    if (motivo.trim().length < 5) return setAviso("Escribe el motivo (al menos 5 caracteres).")
    if (accion === "corregir" && nuevo < saldo.abonado) return setAviso(`No puede ser menor que lo ya abonado (${formatMoney(saldo.abonado, moneda)}).`)

    const alto = accion === "corregir" && pideConfirmacion(nuevo)

    if (alto && !(await confirmarMontoAlto(nuevo, moneda, "dejar"))) return

    setEnviando(true)
    setAviso("")

    try {
      if (accion === "corregir") {
        await corregirSaldoInicial(saldo.id, { monto: nuevo, motivo: motivo.trim(), clave, confirmarMontoAlto: alto })
      } else {
        await anularSaldoInicial(saldo.id, { motivo: motivo.trim(), clave })
      }

      setAccion(null)
      await onCambio?.()
    } catch (problemaDelServidor) {
      setAviso(problemaDelServidor.message)
    } finally {
      setEnviando(false)
    }
  }

  const anulado = saldo.estado === "anulado"

  return (
    <article className="saldo-inicial-tarjeta" aria-label={`Saldo inicial en ${ubicacion}`}>
      <div className="saldo-inicial-acciones">
        <EtiquetaSaldoInicial />
        <strong>{ubicacion}</strong>
        <span className="celda-secundaria">Corte {fechaDeCorte(saldo.fechaCorte)}</span>
        {anulado && <span className="badge badge-out">Anulado</span>}
      </div>

      <dl className="saldo-inicial-cifras">
        <div><dt>Monto original</dt><dd>{formatMoney(saldo.montoOriginal, moneda)}</dd></div>
        <div><dt>Monto vigente</dt><dd>{formatMoney(saldo.monto, moneda)}</dd></div>
        <div><dt>Abonado</dt><dd>{formatMoney(saldo.abonado, moneda)}</dd></div>
        <div><dt>Pendiente</dt><dd>{formatMoney(saldo.pendiente, moneda)}</dd></div>
      </dl>

      {saldo.referencia && <p className="saldo-inicial-nota">Referencia: {saldo.referencia}</p>}

      <p className="saldo-inicial-nota">
        Registrado por {saldo.registradoPor} el {fechaYHora(saldo.registradoEn)}.
        {anulado && ` Anulado por ${saldo.anuladoPor} el ${fechaYHora(saldo.anuladoEn)}: ${saldo.motivoAnulacion}`}
      </p>

      {saldo.cambios.length > 0 && (
        <details>
          <summary>Historial de cambios ({saldo.cambios.length})</summary>
          <ul className="saldo-inicial-historial">
            {saldo.cambios.map((cambio) => (
              <li key={cambio.id}>{textoDelCambio(cambio, moneda)}</li>
            ))}
          </ul>
        </details>
      )}

      {!anulado && !accion && (
        <div className="saldo-inicial-acciones">
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => abrir("corregir")}>
            Corregir monto
          </button>

          {saldo.abonado === 0 && (
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => abrir("anular")}>
              Anular
            </button>
          )}
        </div>
      )}

      {accion && (
        <form onSubmit={enviar} noValidate className="form-grid">
          {accion === "corregir" && (
            <FormField etiqueta="Monto corregido" ayuda={`No puede ser menor que lo abonado (${formatMoney(saldo.abonado, moneda)}).`}>
              <input
                id={`saldo-${saldo.id}-monto`}
                type="number" {...CAMPO_DE_IMPORTE}
                step="0.01"
                min="0"
                value={monto}
                onChange={(e) => setMonto(e.target.value)}
              />
            </FormField>
          )}

          <FormField etiqueta={accion === "corregir" ? "Motivo de la corrección" : "Motivo de la anulación"} error={aviso || null} ancho={accion === "anular" ? "full" : undefined}>
            <input id={`saldo-${saldo.id}-motivo`} value={motivo} maxLength={500} onChange={(e) => setMotivo(e.target.value)} />
          </FormField>

          <div className="saldo-inicial-acciones">
            <button type="submit" className="btn btn-primary btn-sm" disabled={enviando}>
              {accion === "corregir" ? "Guardar corrección" : "Confirmar anulación"}
            </button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={cerrar} disabled={enviando}>
              Cancelar
            </button>
          </div>
        </form>
      )}
    </article>
  )
}

function SaldosIniciales({ saldos = [], ubicaciones = [], borrador, onCambiarBorrador, facturasPendientes, moneda, onCambio }) {
  const nombreDe = (id) => ubicaciones.find((u) => u.id === id)?.name || "Ubicación"
  const conVigente = new Set(saldos.filter((s) => s.estado === "vigente").map((s) => s.ubicacionId))
  const disponibles = ubicaciones.filter((u) => u.active && !conVigente.has(u.id))
  const cambiar = (campo) => (evento) =>
    onCambiarBorrador({ ...borrador, [campo]: evento.target.type === "checkbox" ? evento.target.checked : evento.target.value })

  return (
    <section className="precios-especiales" aria-labelledby="saldo-inicial-titulo">
      <h3 id="saldo-inicial-titulo" className="precios-especiales-titulo">Saldo inicial de cuentas por cobrar</h3>

      <p className="saldo-inicial-nota">
        Registra las deudas anteriores al uso de LUNACELL. Este registro no genera facturas ni movimientos de inventario o caja.
      </p>

      {saldos.map((saldo) => (
        <TarjetaDeSaldo key={saldo.id} saldo={saldo} ubicacion={nombreDe(saldo.ubicacionId)} moneda={moneda} onCambio={onCambio} />
      ))}

      {disponibles.length === 0 ? (
        <p className="saldo-inicial-nota">
          {saldos.length ? "Ya tiene un saldo inicial vigente en cada ubicación activa." : "No hay ubicaciones activas para asignar la deuda."}
        </p>
      ) : (
        <>
          <h4 className="precios-especiales-titulo">{conVigente.size ? "Registrar otro saldo inicial (otra ubicación)" : "Registrar saldo inicial"}</h4>

          {facturasPendientes?.cantidad > 0 && (
            <p className="precios-especiales-aviso" role="note">
              Este cliente ya tiene {facturasPendientes.cantidad === 1 ? "1 factura pendiente" : `${facturasPendientes.cantidad} facturas pendientes`} en
              LUNACELL por {formatMoney(facturasPendientes.total, moneda)}. No las incluyas en el saldo inicial.
            </p>
          )}

          <div className="form-grid">
            <FormField etiqueta="Monto pendiente (opcional)">
              <input id="saldo-inicial-monto" type="number" {...CAMPO_DE_IMPORTE} step="0.01" min="0" placeholder="0.00" value={borrador.monto} onChange={cambiar("monto")} />
            </FormField>

            <FormField etiqueta="Fecha de corte">
              <input id="saldo-inicial-fecha" type="date" max={hoyEnHonduras()} value={borrador.fechaCorte} onChange={cambiar("fechaCorte")} />
            </FormField>

            <FormField etiqueta="Ubicación de la deuda">
              <select id="saldo-inicial-ubicacion" value={borrador.ubicacionId} onChange={cambiar("ubicacionId")}>
                <option value="">Elige una ubicación</option>
                {disponibles.map((u) => (
                  <option key={u.id} value={u.id}>{u.name}</option>
                ))}
              </select>
            </FormField>

            <FormField etiqueta="Observación o referencia del libro">
              <input id="saldo-inicial-referencia" maxLength={200} placeholder="Libro 2, página 45" value={borrador.referencia} onChange={cambiar("referencia")} />
            </FormField>
          </div>

          <label className="saldo-inicial-confirmacion">
            <input type="checkbox" checked={borrador.confirmado} onChange={cambiar("confirmado")} />
            Confirmo que el monto no incluye deudas que ya estén registradas en LUNACELL.
          </label>

          <p className="saldo-inicial-nota">Se registra al pulsar «Guardar cliente». Si dejas el monto vacío, no se registra nada.</p>
        </>
      )}
    </section>
  )
}

export default SaldosIniciales
