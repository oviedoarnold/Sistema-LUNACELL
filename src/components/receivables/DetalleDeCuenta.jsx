import ModalShell from "../forms/ModalShell"
import EtiquetaSaldoInicial from "./EtiquetaSaldoInicial"
import { formatMoney } from "../../utils/format"
import { fechaDeCorte } from "../../utils/saldosIniciales"

/*
  De dónde sale la deuda de un cliente.

  Es una ventana de solo lectura, y lo es a propósito: aquí no hay forma de
  elegir a qué factura va el dinero ni de abonar a una suelta. El orden en
  que se listan es el orden en que el motor las va a cobrar: primero los
  saldos iniciales (lo que ya se debía antes de LUNACELL) y después las
  facturas, la más antigua primero. Leerla de arriba abajo ya dice qué se
  cancela antes.
*/
function DetalleDeCuenta({ cuenta, moneda, onCerrar }) {
  const saldos = cuenta.saldosIniciales || []

  return (
    <ModalShell
      titulo={`${saldos.length ? "Detalle de la cuenta" : "Facturas pendientes"} · ${cuenta.nombre}`}
      onCerrar={onCerrar}
      cerrarAlPulsarFuera
      ancho="modal-lg"
      acciones={
        <button type="button" className="btn btn-secondary" onClick={onCerrar}>
          Cerrar
        </button>
      }
    >
      <div className="table-wrap">
        <table>
          <caption className="tabla-leyenda">
            {saldos.length
              ? "Se cobra primero el saldo inicial y después las facturas, de la más antigua a la más reciente."
              : "Se aplican de la más antigua a la más reciente."}
          </caption>

          <thead>
            <tr>
              <th scope="col">Concepto</th>
              <th scope="col">Fecha</th>
              <th scope="col" className="celda-numero">Monto</th>
              <th scope="col" className="celda-numero">Abonado</th>
              <th scope="col" className="celda-numero">Pendiente</th>
            </tr>
          </thead>

          <tbody>
            {saldos.map((saldo) => (
              <tr key={saldo.clave} className="cxc-fila-saldo-inicial">
                <td>
                  <EtiquetaSaldoInicial />

                  {saldo.referencia && <span className="product-cat">{saldo.referencia}</span>}
                </td>

                <td className="celda-secundaria">Corte {fechaDeCorte(saldo.fechaCorte)}</td>

                <td className="celda-numero">{formatMoney(saldo.total, moneda)}</td>

                <td className="celda-numero celda-secundaria">{formatMoney(saldo.abonado, moneda)}</td>

                <td className="celda-numero cxc-saldo">{formatMoney(saldo.saldo, moneda)}</td>
              </tr>
            ))}

            {cuenta.facturas.map((factura) => (
              <tr key={factura.ventaId}>
                <td>
                  <span className="celda-codigo">{factura.numero}</span>
                </td>

                <td className="celda-secundaria">{factura.fecha}</td>

                <td className="celda-numero">
                  {formatMoney(factura.total, moneda)}
                </td>

                <td className="celda-numero celda-secundaria">
                  {formatMoney(factura.abonado, moneda)}
                </td>

                <td className="celda-numero cxc-saldo">
                  {formatMoney(factura.saldo, moneda)}
                </td>
              </tr>
            ))}
          </tbody>

          <tfoot>
            {saldos.length > 0 && (
              <>
                <tr>
                  <th scope="row" colSpan={4}>Saldo inicial pendiente</th>
                  <td className="celda-numero">{formatMoney(cuenta.saldoInicialPendiente, moneda)}</td>
                </tr>

                <tr>
                  <th scope="row" colSpan={4}>Facturas pendientes</th>
                  <td className="celda-numero">{formatMoney(cuenta.deudaDeFacturas, moneda)}</td>
                </tr>
              </>
            )}

            <tr>
              <th scope="row" colSpan={4}>
                Deuda total
              </th>

              <td className="celda-numero cxc-saldo">
                {formatMoney(cuenta.deudaTotal, moneda)}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
    </ModalShell>
  )
}

export default DetalleDeCuenta
