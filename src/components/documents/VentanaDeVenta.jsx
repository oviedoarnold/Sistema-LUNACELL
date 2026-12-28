import { useId, useState } from "react"

import InvoiceTemplate from "../InvoiceTemplate"
import DocumentPreviewModal from "./DocumentPreviewModal"
import TicketDeFactura from "./TicketDeFactura"
import { usePapelDeFactura } from "../../hooks/usePapelDeFactura"
import { archivoDeLaVenta, tituloDeLaVenta } from "../../lib/nombreDelDocumento"
import { EJEMPLARES, OPCIONES_DE_PAPEL, papelDeValor, valorDelPapel } from "../../utils/papelDeFactura"

/*
  Una venta guardada, para ver, imprimir o descargar.

  El formato lo decide la venta, no la ubicación ni su configuración de hoy:
  - factura fiscal (sale.fiscal): ticket de 80 o 58 mm, o carta si este
    dispositivo lo eligió;
  - documento interno: siempre la carta, sin selector.

  El título de la ventana, el del trabajo de impresión y el nombre del PDF
  dicen lo mismo que el documento: «Factura» solo si es fiscal.

  Imprimir o descargar no guarda nada ni pide números: solo lee la venta.
*/
function ControlesDeFactura({ papel, onPapel, ejemplar, onEjemplar }) {
  const id = useId()

  return (
    <>
      <label htmlFor={`${id}-papel`}>
        Papel
        <select id={`${id}-papel`} value={valorDelPapel(papel)} onChange={(e) => onPapel(papelDeValor(e.target.value))}>
          {OPCIONES_DE_PAPEL.map((o) => (
            <option key={o.valor} value={o.valor}>
              {o.etiqueta}
            </option>
          ))}
        </select>
      </label>

      {papel.formato === "ticket" && (
        <p className="document-preview-aviso">Al imprimir: escala 100 %, sin márgenes y sin encabezados</p>
      )}

      {papel.formato === "ticket" && (
        <label htmlFor={`${id}-ejemplar`}>
          Ejemplar
          <select id={`${id}-ejemplar`} value={ejemplar} onChange={(e) => onEjemplar(e.target.value)}>
            {Object.entries(EJEMPLARES).map(([valor, texto]) => (
              <option key={valor} value={valor}>
                {texto}
              </option>
            ))}
          </select>
        </label>
      )}
    </>
  )
}

function VentanaDeVenta({ sale, onClose, open = Boolean(sale) }) {
  const [papel, setPapel] = usePapelDeFactura()
  const [ejemplar, setEjemplar] = useState("original")

  const fiscal = Boolean(sale?.fiscal)
  const enTicket = fiscal && papel.formato === "ticket"
  const titulo = tituloDeLaVenta(sale)

  const cerrar = () => {
    setEjemplar("original")
    onClose?.()
  }

  return (
    <DocumentPreviewModal
      open={open && Boolean(sale)}
      title={titulo}
      fileName={archivoDeLaVenta(sale)}
      printTitle={titulo}
      canExport
      ticket={enTicket}
      controles={
        fiscal ? <ControlesDeFactura papel={papel} onPapel={setPapel} ejemplar={ejemplar} onEjemplar={setEjemplar} /> : null
      }
      onClose={cerrar}
    >
      {enTicket ? <TicketDeFactura sale={sale} ancho={papel.ancho} ejemplar={ejemplar} /> : <InvoiceTemplate sale={sale} />}
    </DocumentPreviewModal>
  )
}

export default VentanaDeVenta
