import ModalShell from "../forms/ModalShell"
import { ESTADOS_DE_CONSOLIDADO, ESTADOS_DE_PEDIDO } from "../../lib/api/pedidos"
import { claseDelConsolidado, claseDelPedido } from "../../utils/coloresDeEstado"
import { fechaYHora, formatMoney } from "../../utils/format"

/*
  Un pedido consolidado (0061): sus envíos agrupados por la ubicación que los entregó,
  cada uno con su número PED, sus productos y lo que se cobró en origen, y lo que saldría
  en la factura única. Lo que se ve lo decide la base (D3): un origen recibe solo sus
  envíos, y del consolidado su número, fecha, cantidad de envíos y orígenes.
*/

const RETIRO = { cancelado: "cancelado: ya no se factura aquí", reenviado: "enviado a otra ubicación: ya no se factura aquí" }

function EnvioDelConsolidado({ envio }) {
  return (
    <article className={envio.activo ? "consolidado-envio" : "consolidado-envio is-retirado"}>
      <header className="consolidado-envio-cabeza">
        <b>{envio.numero}</b>
        <span className={claseDelPedido(envio.estado)}>{ESTADOS_DE_PEDIDO[envio.estado] || envio.estado}</span>
        <small>
          {fechaYHora(envio.entregadoEn)} · {envio.formaPago === "credito" ? `Crédito${envio.fechaVencimiento ? ` · vence ${envio.fechaVencimiento}` : ""}` : "Contado"}
          {envio.activo ? "" : ` · ${RETIRO[envio.motivoRetiro] || "fuera del consolidado"}`}
        </small>
      </header>

      <div className="table-wrap">
        <table className="tabla-compacta">
          <thead>
            <tr>
              <th scope="col">Producto</th>
              <th scope="col" className="celda-cifra">Cant.</th>
              <th scope="col" className="celda-cifra">Precio</th>
              <th scope="col" className="celda-cifra">Subtotal</th>
            </tr>
          </thead>
          <tbody>
            {envio.productos.map((producto) => (
              <tr key={producto.id}>
                <td>{producto.nombre}</td>
                <td className="celda-cifra">{producto.cantidad}</td>
                <td className="celda-cifra">{formatMoney(producto.precio)}</td>
                <td className="celda-cifra pos-importe">{formatMoney(producto.subtotal)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="consolidado-envio-pie">
        Total {formatMoney(envio.total)} · cobrado en {envio.origen} {formatMoney(envio.cobrado)} · pendiente {formatMoney(envio.saldo)}
      </p>
    </article>
  )
}

function ResumenParaFacturar({ cuentas }) {
  const filas = [
    ["Subtotal", formatMoney(cuentas.subtotal)],
    ["ISV", formatMoney(cuentas.isv)],
    ["Total de la factura", formatMoney(cuentas.total)],
    ["Cobrado en los orígenes", formatMoney(cuentas.cobrado)],
    ["Pendiente del cliente", formatMoney(cuentas.saldo)],
    ["Forma de pago", cuentas.formaPago === "credito" ? "Crédito" : "Contado (todo cobrado)"],
  ]

  if (cuentas.formaPago === "credito" && cuentas.vencimientoSugerido) filas.push(["Vencimiento más próximo acordado", cuentas.vencimientoSugerido])

  return (
    <div className="totals pedidos-totales">
      {filas.map(([termino, valor]) => (
        <div className={termino === "Pendiente del cliente" ? "totals-row grand" : "totals-row"} key={termino}>
          <span>{termino}</span>
          <span className="v">{valor}</span>
        </div>
      ))}
    </div>
  )
}

function DetalleDeConsolidado({ consolidado, cargando, error, operando, sinConexion, onCerrarConsolidado, onFacturar, onCancelarTodo, onCerrar }) {
  const c = consolidado
  const ocupado = Boolean(operando) || sinConexion
  const porOrigen = c
    ? Object.entries(
        c.lista.reduce((grupos, envio) => {
          ;(grupos[envio.origen] ||= []).push(envio)

          return grupos
        }, {})
      )
    : []

  const acciones = (
    <>
      <button type="button" className="btn btn-secondary" onClick={onCerrar}>
        Cerrar
      </button>
      {c?.puedeCancelar && (
        <button type="button" className="btn btn-ghost" disabled={ocupado} onClick={onCancelarTodo}>
          {operando === "cancelar" ? "Cancelando…" : "Cancelar todo"}
        </button>
      )}
      {c?.puedeCerrar && (
        <button type="button" className="btn btn-secondary" disabled={ocupado} onClick={onCerrarConsolidado}>
          {operando === "cerrar" ? "Cerrando…" : "Cerrar pedido"}
        </button>
      )}
      {c?.puedeFacturar && (
        <button type="button" className="btn btn-primary" disabled={ocupado} onClick={onFacturar}>
          {operando === "facturar" ? "Facturando…" : "Facturar"}
        </button>
      )}
    </>
  )

  return (
    <ModalShell titulo={c ? `Pedido consolidado ${c.numero}` : "Pedido consolidado"} onCerrar={onCerrar} cerrarAlPulsarFuera ancho="modal-wide" acciones={acciones}>
      <div className="pedidos-detalle">
        {cargando && <p className="crud-cargando" role="status">Cargando el pedido consolidado…</p>}
        {error && <p className="alert-banner" role="alert">{error}</p>}

        {c && (
          <>
            {sinConexion && (c.puedeFacturar || c.puedeCerrar || c.puedeCancelar) && (
              <p className="alert-banner" role="alert">
                Cerrar, facturar o cancelar un pedido consolidado necesita conexión. Podrás hacerlo cuando vuelva.
              </p>
            )}

            {!c.completo && (
              <p className="pos-aviso-precios" role="note">
                Ves tus envíos. Del resto del pedido solo se muestran la cantidad de envíos y las ubicaciones que los entregaron.
              </p>
            )}

            {c.cuentas?.bloqueos.length > 0 && (
              <p className="alert-banner" role="alert">
                No se puede facturar todavía: {c.cuentas.bloqueos.map((b) => `${b.numero} está ${ESTADOS_DE_PEDIDO[b.estado]?.toLowerCase() || b.estado}`).join("; ")}.
                Resuélvelo o cancélalo primero.
              </p>
            )}

            <dl className="ficha-datos">
              {[
                ["Estado", <span className={claseDelConsolidado(c.estado)}>{ESTADOS_DE_CONSOLIDADO[c.estado] || c.estado}</span>],
                ["Creado", `${fechaYHora(c.creadoEn)}${c.creadoPor ? ` · ${c.creadoPor}` : ""}`],
                ["Envíos", `${c.envios} · ${c.origenes.join(", ")}`],
                ...(c.completo
                  ? [
                      ["Cliente", c.cliente],
                      ["Factura", c.numeroFactura ? `${c.destino} · ${c.numeroFactura}${c.estadoFactura === "anulada" ? " (anulada)" : ""}` : `La emite ${c.destino}`],
                    ]
                  : []),
              ].map(([termino, valor]) => (
                <div className="ficha-dato" key={termino}>
                  <dt>{termino}</dt>
                  <dd>{valor}</dd>
                </div>
              ))}
            </dl>

            {porOrigen.map(([origen, envios]) => (
              <section className="ficha-seccion" aria-label={`Envíos de ${origen}`} key={origen}>
                <h4>
                  {origen} ({envios.length} {envios.length === 1 ? "envío" : "envíos"})
                </h4>
                {envios.map((envio) => (
                  <EnvioDelConsolidado envio={envio} key={envio.id} />
                ))}
              </section>
            ))}

            {c.cuentas && <ResumenParaFacturar cuentas={c.cuentas} />}
          </>
        )}
      </div>
    </ModalShell>
  )
}

export default DetalleDeConsolidado
