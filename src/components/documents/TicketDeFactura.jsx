import { formatRangeNumber } from "../../utils/fiscal"
import { fechaDeTexto, hora } from "../../utils/format"
import { etiquetaDelCargo, etiquetaDelMedio } from "../../utils/mediosDePago"
import { totalEnLetras } from "../../utils/numeroALetras"
import { ANCHOS_DE_TICKET, EJEMPLARES } from "../../utils/papelDeFactura"
import { motivoParaLeer } from "../../utils/regalias"
import {
  abonadoDe,
  abonosDe,
  ajustesDe,
  estadoDe,
  formaDePagoDe,
  importe,
  importesDelRenglon,
  nombreDelClienteDe,
  renglonesDe,
  saldoDe,
  tasasDelDocumento,
  totalAPagarDe,
} from "./datosDelDocumento"
import { ESTILOS_DEL_TICKET } from "./estilosDelTicket"
import { useLogoEnUnaTinta } from "./logoEnUnaTinta"

/*
  La factura fiscal en papel de ticket (impresora térmica de 80 o 58 mm).

  Solo la usa una venta fiscal: el documento interno sigue en hoja carta.
  Muestra los importes que guardó la venta, sin recalcular ninguno; la única
  suma es la del total más el cargo por medio de pago, igual que la carta.

  El orden sigue lo que pide una factura del SAR: emisor, CAI, número, fecha,
  cliente, productos, totales, pagos, rango autorizado y destino del ejemplar.

  vistaPrevia: la venta todavía no se guardó (Facturar, en una ubicación
  fiscal). Es el mismo ticket con la leyenda «VISTA PREVIA – SIN VALOR FISCAL»
  arriba y «VISTA PREVIA» donde irá el número; no muestra el CAI, el rango, la
  fecha límite ni el ejemplar, porque la base todavía no los asignó.
*/

export const LEYENDA_DE_VISTA_PREVIA = "VISTA PREVIA – SIN VALOR FISCAL"

// El símbolo del logo (la media luna con el teléfono): se lee pequeño y en una tinta.
const LOGO = "/brand/lunacell-simbolo.png"

const esConsumidorFinal = (nombre) => !nombre.trim() || /^consumidor final$/i.test(nombre.trim())

function Fila({ etiqueta, valor, largo = false, className = "" }) {
  return (
    <div className={className ? `tk-fila ${className}` : "tk-fila"}>
      <span>{etiqueta}</span>
      <b className={largo ? "tk-largo" : undefined}>{valor}</b>
    </div>
  )
}

function Emisor({ empresa, fiscal }) {
  const logo = useLogoEnUnaTinta(LOGO)

  return (
    <header>
      <img src={logo || LOGO} alt="LunaCell & Asociados" className={logo ? "tk-logo" : "tk-logo tk-logo-gris"} />

      {empresa.name && <p className="tk-comercial">{empresa.name}</p>}
      {empresa.razonSocial && <p className="tk-razon">{empresa.razonSocial}</p>}
      {fiscal.rtn && <p className="tk-dato">RTN: {fiscal.rtn}</p>}
      {empresa.address && <p className="tk-dato">{empresa.address}</p>}
      {empresa.phone && <p className="tk-dato">Tel: {empresa.phone}</p>}
      {empresa.correo && <p className="tk-dato">{empresa.correo}</p>}
    </header>
  )
}

function Productos({ renglones }) {
  return (
    <section aria-label="Productos">
      <div className="tk-fila tk-encabezado">
        <span>PRODUCTO</span>
        <b>TOTAL L</b>
      </div>

      {renglones.map((item, indice) => {
        const { cantidad, precio, total } = importesDelRenglon(item)

        return (
          <div className="tk-renglon" key={item.productId ?? item.id ?? `${item.name}-${indice}`}>
            <p className="tk-producto">{item.name}</p>
            <Fila
              className="tk-detalle"
              etiqueta={`${cantidad} x ${importe(precio)}${item.code ? ` · ${item.code}` : ""}`}
              valor={importe(total)}
            />
          </div>
        )
      })}
    </section>
  )
}

function Regalias({ regalias, anulada }) {
  if (!regalias?.length) return null

  const { motivo, detalleMotivo } = regalias[0]

  return (
    <section aria-label="Regalías y cortesías">
      <hr className="tk-sep" />
      <p className="tk-subtitulo">REGALÍAS / CORTESÍAS</p>
      {regalias.map((r) => (
        <div className="tk-renglon" key={r.productId ?? r.name}>
          <p className="tk-producto">{r.name}</p>
          <Fila className="tk-detalle" etiqueta={`${r.qty}${r.code ? ` · ${r.code}` : ""}`} valor="SIN CARGO" />
        </div>
      ))}
      {motivo && <p className="tk-nota">Motivo: {motivoParaLeer(motivo, detalleMotivo)}</p>}
      {anulada && <p className="tk-nota">Documento anulado: la regalía se entregó y no volvió al inventario.</p>}
    </section>
  )
}

function Totales({ sale }) {
  const tasa = Number(sale.taxRate ?? sale.company?.taxRate ?? 0)
  const cargo = Number(sale.cargo || 0)
  const total = totalAPagarDe(sale)

  return (
    <section aria-label="Totales">
      <Fila etiqueta={tasa > 0 ? `Importe gravado ${tasa} %` : "Subtotal"} valor={importe(sale.subtotal)} />
      <Fila etiqueta={`ISV ${tasa} %`} valor={importe(sale.tax)} />
      {cargo > 0 && <Fila etiqueta={etiquetaDelCargo(tasasDelDocumento(sale))} valor={importe(cargo)} />}
      <Fila className="tk-total" etiqueta="TOTAL L" valor={importe(total)} />
      <p className="tk-letras">{totalEnLetras(total)}</p>
    </section>
  )
}

/*
  Lo que el cliente pagó con cada medio: el importe más el cargo de ese medio
  (tarjeta o enlace). Así la suma de los medios es el TOTAL del ticket. Son los
  importes que ya trae el cobro; aquí no se calcula ningún cargo.
*/
const pagadoCon = (cobro) => Number(cobro.monto || 0) + Number(cobro.cargo || 0)

// Un abono es una línea; varios, una línea cada uno y el total al final.
function Abonos({ abonos, total }) {
  if (abonos.length === 1) {
    const [a] = abonos

    return <Fila etiqueta={`Abonado${a.date ? ` ${fechaDeTexto(a.date)}` : ""}`} valor={importe(a.amount)} />
  }

  return (
    <>
      {abonos.map((a, i) => (
        <Fila key={a.id ?? i} etiqueta={`Abono${a.date ? ` ${fechaDeTexto(a.date)}` : ""}`} valor={importe(a.amount)} />
      ))}
      {abonos.length > 1 && <Fila etiqueta="Total abonado" valor={importe(total)} />}
    </>
  )
}

function Pagos({ sale, credito }) {
  const medios = Array.isArray(sale.cobros) ? sale.cobros : []
  const abonos = abonosDe(sale)
  const ajustes = ajustesDe(sale)

  if (!medios.length && !abonos.length && !ajustes.length && !credito) return null

  return (
    <section aria-label="Pagos">
      <hr className="tk-sep" />
      {medios.map((c) => (
        <Fila key={c.medio} etiqueta={etiquetaDelMedio(c.medio)} valor={importe(pagadoCon(c))} />
      ))}
      <Abonos abonos={abonos} total={abonadoDe(sale)} />
      {ajustes.map((a, i) => (
        <Fila key={a.id ?? `ajuste-${i}`} etiqueta="Ajuste por devolución" valor={importe(a.amount)} />
      ))}
      {credito && <Fila className="tk-saldo" etiqueta="SALDO PENDIENTE L" valor={importe(saldoDe(sale))} />}
    </section>
  )
}

// El rango autorizado y la fecha límite de la emisión: solo en la factura guardada.
function DatosDeLaAutorizacion({ fiscal }) {
  return (
    <>
      <hr className="tk-sep" />
      <Fila
        etiqueta="Rango autorizado"
        valor={
          <>
            <span className="tk-entero">{formatRangeNumber(fiscal.rangoDesde, fiscal)}</span> al{" "}
            <span className="tk-entero">{formatRangeNumber(fiscal.rangoHasta, fiscal)}</span>
          </>
        }
        largo
      />
      <Fila etiqueta="Fecha límite de emisión" valor={fechaDeTexto(fiscal.fechaLimiteEmision)} />
    </>
  )
}

function TicketDeFactura({ sale, ancho = 80, ejemplar = "original", leyenda = "", vistaPrevia = false }) {
  if (!sale || (!sale.fiscal && !vistaPrevia)) return null

  const fiscal = sale.fiscal || {}
  const empresa = sale.company || {}
  const medida = ANCHOS_DE_TICKET[ancho] || ANCHOS_DE_TICKET[80]
  const credito = formaDePagoDe(sale) === "credito"
  const estado = estadoDe(sale)
  const anulada = estado === "anulada"
  const cliente = nombreDelClienteDe(sale)
  const fecha = sale.isoDate ? `${fechaDeTexto(sale.date)} ${hora(sale.isoDate)}` : fechaDeTexto(sale.date)
  const vence = fechaDeTexto(sale.dueDate)

  return (
    <div className="tk" style={{ "--tk-ancho": `${medida.imprimible}mm` }} data-ancho-de-papel={medida.papel}>
      <style>{ESTILOS_DEL_TICKET}</style>

      {vistaPrevia && <p className="tk-leyenda">{LEYENDA_DE_VISTA_PREVIA}</p>}
      {leyenda && <p className="tk-leyenda">{leyenda}</p>}

      <Emisor empresa={empresa} fiscal={fiscal} />

      <hr className="tk-sep" />
      {!vistaPrevia && (
        <>
          <p className="tk-centro">CAI</p>
          <p className="tk-cai">{fiscal.cai}</p>
          <hr className="tk-sep" />
        </>
      )}

      <p className="tk-titulo">FACTURA</p>
      <p className="tk-numero">{vistaPrevia ? "VISTA PREVIA" : sale.invoiceNumber}</p>

      {anulada && (
        <div className="tk-sello" role="note">
          DOCUMENTO ANULADO
          {sale.anulacion && (
            <span>
              Anulado el {fechaDeTexto(sale.anulacion.fecha)} · Motivo: {sale.anulacion.motivo}
            </span>
          )}
        </div>
      )}

      <hr className="tk-sep" />
      <Fila etiqueta="Fecha" valor={fecha} />
      <Fila etiqueta="Condición" valor={credito ? "CRÉDITO" : "CONTADO"} />
      {credito && vence && <Fila etiqueta="Vence" valor={vence} />}
      <Fila etiqueta="Cliente" valor={esConsumidorFinal(cliente) ? "CONSUMIDOR FINAL" : cliente} largo />
      {sale.rtn && <Fila etiqueta="RTN cliente" valor={sale.rtn} />}
      {sale.soldBy && <Fila etiqueta="Vendedor" valor={sale.soldBy} largo />}

      <hr className="tk-sep" />
      <Productos renglones={renglonesDe(sale)} />
      <Regalias regalias={sale.regalias} anulada={anulada} />

      <hr className="tk-sep" />
      <Totales sale={sale} />
      <Pagos sale={sale} credito={credito} />

      {estado === "pendiente" && (
        <div className="tk-sello">
          PENDIENTE DE PAGO
          {vence && <span>Vence el {vence}</span>}
        </div>
      )}

      {!vistaPrevia && <DatosDeLaAutorizacion fiscal={fiscal} />}

      {credito && <p className="tk-firma">Recibí conforme: nombre y firma</p>}

      {!vistaPrevia && <p className="tk-ejemplar">{EJEMPLARES[ejemplar] || EJEMPLARES.original}</p>}
      <p className="tk-gracias">¡Gracias por su compra!</p>
    </div>
  )
}

export default TicketDeFactura
