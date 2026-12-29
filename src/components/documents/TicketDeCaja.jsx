import {
  MEDIOS_DE_CAJA,
  cuadreDe,
  lineasDelCuadre,
  numeroDeCaja,
  numeroDeRetiro,
  resumenDeCaja,
  textoDeMotivo,
  cuandoEnHonduras,
} from "../../utils/cajaDiaria"
import { ANCHOS_DE_TICKET } from "../../utils/papelDeFactura"
import { importe } from "./datosDelDocumento"
import { ESTILOS_DEL_TICKET } from "./estilosDelTicket"
import { useLogoEnUnaTinta } from "./logoEnUnaTinta"

/*
  Los tickets de la caja diaria (0070): apertura, retiro y cierre, en el mismo
  papel, letra, logo e impresión directa que la factura.

  Son documentos internos: no llevan CAI, rango, RTN ni número fiscal, y su número
  es el correlativo propio de la caja o del retiro en esa ubicación. Nunca gastan
  números de factura ni del documento interno de venta. Los importes son los que
  calculó la base; aquí no se suma nada. Una reimpresión lo dice arriba.
*/

const LOGO = "/brand/lunacell-simbolo.png"

const TITULOS = { apertura: "APERTURA DE CAJA", retiro: "RETIRO DE EFECTIVO", cierre: "CIERRE DE CAJA" }

function Fila({ etiqueta, valor, className = "" }) {
  return (
    <div className={className ? `tk-fila ${className}` : "tk-fila"}>
      <span>{etiqueta}</span>
      <b>{valor}</b>
    </div>
  )
}

function Encabezado({ empresa, caja, tipo, numero }) {
  const logo = useLogoEnUnaTinta(LOGO)

  return (
    <header>
      <img src={logo || LOGO} alt="LunaCell & Asociados" className={logo ? "tk-logo" : "tk-logo tk-logo-gris"} />
      {empresa.name && <p className="tk-comercial">{empresa.name}</p>}
      {empresa.razonSocial && <p className="tk-razon">{empresa.razonSocial}</p>}
      {empresa.address && <p className="tk-dato">{empresa.address}</p>}
      {empresa.phone && <p className="tk-dato">Tel: {empresa.phone}</p>}
      <p className="tk-dato">{caja.ubicacion}</p>
      <hr className="tk-sep" />
      <p className="tk-titulo">{TITULOS[tipo]}</p>
      <p className="tk-numero">{numero}</p>
      <p className="tk-centro">Documento interno</p>
    </header>
  )
}

function Firma({ texto }) {
  return <p className="tk-firma">{texto}</p>
}

function Apertura({ caja }) {
  return (
    <>
      <Fila etiqueta="Abierta" valor={cuandoEnHonduras(caja.abierta_en)} />
      <Fila etiqueta="Responsable" valor={caja.abierta_por_nombre} />
      <Fila className="tk-total" etiqueta="Efectivo inicial" valor={`L ${importe(caja.efectivo_inicial)}`} />
      {caja.nota_apertura && <p className="tk-nota">Nota: {caja.nota_apertura}</p>}
      <Firma texto={`Firma: ${caja.abierta_por_nombre}`} />
    </>
  )
}

function Retiro({ caja, movimiento }) {
  return (
    <>
      <Fila etiqueta="Caja" valor={numeroDeCaja(caja.numero)} />
      <Fila etiqueta="Fecha" valor={cuandoEnHonduras(movimiento.registrado_en)} />
      <Fila etiqueta="Motivo" valor={textoDeMotivo(movimiento.motivo)} />
      {movimiento.descripcion && <p className="tk-nota">Detalle: {movimiento.descripcion}</p>}
      <Fila etiqueta="Recibe" valor={movimiento.recibe} />
      <Fila etiqueta="Registró" valor={movimiento.registrado_por_nombre} />
      <Fila className="tk-total" etiqueta="Monto" valor={`L ${importe(movimiento.monto)}`} />
      {movimiento.anulado && (
        <div className="tk-sello" role="note">
          RETIRO ANULADO
          <span>{movimiento.motivo_anulacion}</span>
        </div>
      )}
      <Firma texto="Entrega: nombre y firma" />
      <Firma texto={`Recibe: ${movimiento.recibe}`} />
    </>
  )
}

function Movimientos({ titulo, lista, total }) {
  return (
    <section aria-label={titulo}>
      <p className="tk-subtitulo">{titulo}</p>
      {lista.length === 0 && <p className="tk-nota">Ninguno</p>}
      {lista.map((m) => (
        <div className="tk-renglon" key={m.id}>
          <Fila
            className="tk-detalle"
            etiqueta={m.tipo === "retiro" ? `${numeroDeRetiro(m.numero)} ${textoDeMotivo(m.motivo)} · ${m.recibe}` : m.descripcion}
            valor={m.anulado ? "ANULADO" : importe(m.monto)}
          />
        </div>
      ))}
      <Fila etiqueta={`Total ${titulo.toLowerCase()}`} valor={importe(total)} />
    </section>
  )
}

function Cierre({ caja }) {
  const r = resumenDeCaja(caja.resumen)
  const movimientos = caja.movimientos || []
  const cuadre = cuadreDe(caja.diferencia)

  return (
    <>
      <Fila etiqueta="Abierta" valor={cuandoEnHonduras(caja.abierta_en)} />
      <Fila etiqueta="Abrió" valor={caja.abierta_por_nombre} />
      <Fila etiqueta="Cerrada" valor={cuandoEnHonduras(caja.cerrada_en)} />
      <Fila etiqueta="Cerró" valor={caja.cerrada_por_nombre} />

      <hr className="tk-sep" />
      <p className="tk-subtitulo">VENTAS COBRADAS</p>
      {MEDIOS_DE_CAJA.map((m) => (
        <Fila key={m.clave} etiqueta={m.texto} valor={importe(r.ventas[m.clave])} />
      ))}
      <Fila etiqueta="Total cobrado" valor={importe(r.ventas.total)} className="tk-subtotal" />
      {r.ventas.cargo > 0 && <p className="tk-nota">Incluye L {importe(r.ventas.cargo)} de cargo de tarjeta y link.</p>}
      <Fila etiqueta="Crédito (no se suma)" valor={importe(r.credito.total)} />

      <hr className="tk-sep" />
      <p className="tk-subtitulo">ABONOS</p>
      {MEDIOS_DE_CAJA.map((m) => (
        <Fila key={m.clave} etiqueta={m.texto} valor={importe(r.abonos[m.clave])} />
      ))}

      <hr className="tk-sep" />
      <Movimientos titulo="Gastos" lista={movimientos.filter((m) => m.tipo === "gasto")} total={r.gastos.total} />
      <hr className="tk-sep" />
      <Movimientos titulo="Retiros" lista={movimientos.filter((m) => m.tipo === "retiro")} total={r.retiros.total} />

      {(r.entradas.total > 0 || r.salidas.total > 0) && (
        <>
          <hr className="tk-sep" />
          <p className="tk-subtitulo">OTROS MOVIMIENTOS DE EFECTIVO</p>
          {r.entradas.liquidaciones > 0 && <Fila etiqueta="Liquidaciones recibidas" valor={importe(r.entradas.liquidaciones)} />}
          {r.salidas.reembolsos > 0 && <Fila etiqueta="Reembolsos" valor={importe(r.salidas.reembolsos)} />}
          {r.salidas.liquidaciones > 0 && <Fila etiqueta="Liquidaciones entregadas" valor={importe(r.salidas.liquidaciones)} />}
        </>
      )}

      <hr className="tk-sep" />
      <p className="tk-subtitulo">CUADRE DEL EFECTIVO</p>
      {lineasDelCuadre(r).map((l) => (
        <Fila key={l.texto} etiqueta={`${l.signo} ${l.texto}`.trim()} valor={importe(l.importe)} />
      ))}
      <Fila className="tk-subtotal" etiqueta="Debe haber" valor={importe(caja.debe_haber)} />
      <Fila etiqueta="Contado" valor={importe(caja.efectivo_contado)} />
      <Fila className="tk-total" etiqueta="Diferencia" valor={importe(caja.diferencia)} />
      <div className="tk-sello">{cuadre.texto.toUpperCase()}</div>
      {caja.nota_cierre && <p className="tk-nota">Nota: {caja.nota_cierre}</p>}
      {r.sinMedio.total > 0 && <p className="tk-nota">Cobrado sin medio registrado: L {importe(r.sinMedio.total)} (no entra en el cuadre).</p>}
      <Firma texto={`Firma: ${caja.cerrada_por_nombre}`} />
    </>
  )
}

/*
  tipo: «apertura», «retiro» o «cierre». caja: la que devuelve la base
  (detalle_de_caja para el cierre). movimiento: el retiro. empresa: nombre,
  razón social, dirección y teléfono.
*/
function TicketDeCaja({ tipo, caja, movimiento = null, empresa = {}, reimpresion = false, ancho = 80 }) {
  if (!caja || !TITULOS[tipo] || (tipo === "retiro" && !movimiento)) return null

  const medida = ANCHOS_DE_TICKET[ancho] || ANCHOS_DE_TICKET[80]
  const numero = tipo === "retiro" ? numeroDeRetiro(movimiento.numero) : numeroDeCaja(caja.numero)

  return (
    <div className="tk" style={{ "--tk-ancho": `${medida.imprimible}mm` }} data-ancho-de-papel={medida.papel}>
      <style>{ESTILOS_DEL_TICKET}</style>
      {reimpresion && <p className="tk-leyenda">REIMPRESIÓN</p>}
      <Encabezado empresa={empresa} caja={caja} tipo={tipo} numero={numero} />
      <hr className="tk-sep" />
      {tipo === "apertura" && <Apertura caja={caja} />}
      {tipo === "retiro" && <Retiro caja={caja} movimiento={movimiento} />}
      {tipo === "cierre" && <Cierre caja={caja} />}
    </div>
  )
}

export default TicketDeCaja
