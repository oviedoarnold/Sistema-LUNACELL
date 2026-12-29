import { MEDIOS_DE_CAJA, avisosDeCaja, lineasDelCuadre, resumenDeCaja } from "../../utils/cajaDiaria"
import { formatMoney } from "../../utils/format"

/*
  El resumen de la caja tal como lo calculó la base: ventas cobradas por medio,
  crédito aparte, abonos, otros movimientos de efectivo, avisos y el cuadre del
  efectivo hasta «Debe haber». No suma nada.
*/
function ResumenDeCaja({ resumen, titulo = "Resumen" }) {
  const r = resumenDeCaja(resumen)
  const avisos = avisosDeCaja(r)

  return (
    <section className="caja-resumen" aria-label={titulo}>
      <div className="caja-resumen-bloques">
        <div className="caja-resumen-bloque">
          <h4>Ventas cobradas</h4>
          <dl>
            {MEDIOS_DE_CAJA.map((m) => (
              <div key={m.clave}>
                <dt>{m.texto}</dt>
                <dd>{formatMoney(r.ventas[m.clave])}</dd>
              </div>
            ))}
            <div className="caja-resumen-total">
              <dt>Total cobrado</dt>
              <dd>{formatMoney(r.ventas.total)}</dd>
            </div>
          </dl>
          {r.ventas.cargo > 0 && <p className="caja-nota">Incluye {formatMoney(r.ventas.cargo)} de cargo de tarjeta y link.</p>}
          <p className="caja-nota">
            Crédito (no se suma): {formatMoney(r.credito.total)}
            {r.credito.cantidad > 0 ? ` en ${r.credito.cantidad}` : ""}
          </p>
        </div>

        <div className="caja-resumen-bloque">
          <h4>Abonos</h4>
          <dl>
            {MEDIOS_DE_CAJA.map((m) => (
              <div key={m.clave}>
                <dt>{m.texto}</dt>
                <dd>{formatMoney(r.abonos[m.clave])}</dd>
              </div>
            ))}
          </dl>
        </div>

        <div className="caja-resumen-bloque caja-resumen-cuadre">
          <h4>Efectivo</h4>
          <dl>
            {lineasDelCuadre(r).map((l) => (
              <div key={l.texto}>
                <dt>
                  {l.signo && <span aria-hidden="true">{l.signo} </span>}
                  {l.texto}
                </dt>
                <dd>{formatMoney(l.importe)}</dd>
              </div>
            ))}
            <div className="caja-resumen-total">
              <dt>Debe haber</dt>
              <dd>{formatMoney(r.debeHaber)}</dd>
            </div>
          </dl>
          <p className="caja-nota">Tarjeta, transferencia y link no entran en el efectivo.</p>
        </div>
      </div>

      {avisos.length > 0 && (
        <ul className="caja-avisos" aria-label="Avisos de la caja">
          {avisos.map((a) => (
            <li key={a}>{a}</li>
          ))}
        </ul>
      )}
    </section>
  )
}

export default ResumenDeCaja
