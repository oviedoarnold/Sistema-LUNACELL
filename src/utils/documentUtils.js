import html2canvas from "html2canvas"
import jsPDF from "jspdf"
import { ANCHOS_DE_TICKET } from "./papelDeFactura"

const LETTER_WIDTH_MM = 215.9
const LETTER_HEIGHT_MM = 279.4

/*
  html2canvas no captura la pantalla: copia la página en un marco aparte y
  dibuja esa copia. Antes de dibujarla se deja el documento a tamaño real.

  1. En el teléfono la vista previa muestra la hoja reducida para que quepa
     a lo ancho (R-3); la reducción va en estilos en línea de los elementos
     marcados con data-reduccion-de-vista, y en la copia se quitan.
  2. En la copia la animación de entrada de la ventana vuelve a empezar, y
     la hoja se dibujaba a medio aparecer: algo más pequeña y transparente.
     En la copia no hay animaciones.

  3. Sin conexión, la copia salía sin estilos ni logo. El marco de la copia
     no lo controla el service worker, y vuelve a pedir a la red la hoja de
     estilos y las imágenes que la página ya tiene. En la copia, cada hoja
     propia va escrita dentro, en el mismo lugar, y cada imagen propia del
     documento va como datos, sacada de la que la página ya cargó. Con
     conexión el resultado es el mismo; sin ella, la copia ya no pide nada
     a la red.

     El texto de la hoja se pide desde la página, que sí controla el service
     worker (sin red responde su caché). No se rearma con cssRules: Chrome
     deja en blanco un atajo con var() —background: var(--charcoal)— cuando
     otra propiedad lo pisa después, y el encabezado salía sin fondo. Si no
     se puede pedir, se usa cssRules como último recurso.

  La pantalla no se toca: el PDF y la impresión salen siempre a tamaño real.
*/
export function prepararCopiaParaCaptura(documento, elementoCopiado = null, original = globalThis.document) {
  for (const elemento of documento.querySelectorAll("[data-reduccion-de-vista]")) {
    elemento.style.removeProperty("transform")
    elemento.style.removeProperty("width")
    elemento.style.removeProperty("height")
  }

  const sinAnimaciones = documento.createElement("style")
  sinAnimaciones.textContent = "*, *::before, *::after { animation: none !important; transition: none !important; }"
  documento.head.appendChild(sinAnimaciones)

  if (!original || original === documento) return undefined

  const pendientes = [
    ...escribirHojasPropias(documento, original),
    ...incrustarImagenesPropias(elementoCopiado || documento, original),
  ]

  // html2canvas espera a onclone: así dibuja con las hojas escritas y las imágenes decodificadas.
  return pendientes.length ? Promise.all(pendientes) : undefined
}

const reglasDe = (hoja) => {
  try {
    return Array.from(hoja.cssRules, (regla) => regla.cssText).join("\n")
  } catch {
    // Una hoja de otro origen (las fuentes) no deja leerse: se queda como enlace.
    return null
  }
}

const direccion = (ruta, base) => {
  try {
    return new URL(ruta, base).href
  } catch {
    return ""
  }
}

function escribirHojasPropias(documento, original) {
  const hojas = new Map()

  for (const hoja of Array.from(original.styleSheets || [])) {
    if (hoja.href && new URL(hoja.href).origin === original.location?.origin) hojas.set(hoja.href, hoja)
  }

  const textoDe = async (url) => {
    try {
      const respuesta = await globalThis.fetch(url)
      if (respuesta.ok) return await respuesta.text()
    } catch {
      // Sin respuesta: se intenta con las reglas que la página ya tiene.
    }
    return reglasDe(hojas.get(url))
  }

  return Array.from(documento.querySelectorAll('link[rel="stylesheet"]'))
    .map((enlace) => [enlace, direccion(enlace.getAttribute("href"), original.baseURI)])
    .filter(([, url]) => hojas.has(url))
    .map(async ([enlace, url]) => {
      const css = await textoDe(url)
      if (css === null) return

      const estilo = documento.createElement("style")
      estilo.textContent = css
      enlace.replaceWith(estilo)
    })
}

function imagenComoDatos(imagen, original) {
  if (!imagen.complete || !imagen.naturalWidth) return null

  try {
    const lienzo = original.createElement("canvas")
    lienzo.width = imagen.naturalWidth
    lienzo.height = imagen.naturalHeight
    const contexto = lienzo.getContext("2d")
    if (!contexto) return null
    contexto.drawImage(imagen, 0, 0)
    return lienzo.toDataURL("image/png")
  } catch {
    return null
  }
}

function incrustarImagenesPropias(raiz, original) {
  const origen = original.location?.origin
  const cargadas = new Map()
  const decodificando = []

  for (const imagen of Array.from(original.images || [])) {
    const url = direccion(imagen.getAttribute("src"), original.baseURI)
    if (url && !cargadas.has(url) && imagen.complete && imagen.naturalWidth) cargadas.set(url, imagen)
  }

  for (const copia of Array.from(raiz.querySelectorAll("img"))) {
    const url = direccion(copia.getAttribute("src"), original.baseURI)
    if (!url || !origen || new URL(url).origin !== origen || !cargadas.has(url)) continue

    const datos = imagenComoDatos(cargadas.get(url), original)
    if (!datos) continue

    copia.removeAttribute("srcset")
    copia.setAttribute("src", datos)
    if (typeof copia.decode === "function") decodificando.push(copia.decode().catch(() => undefined))
  }

  return decodificando
}


export async function downloadDocumentPDF(
  element,
  fileName = "documento.pdf"
) {
  if (!element) {
    throw new Error(
      "No se encontró el documento para generar el PDF."
    )
  }

  const canvas = await html2canvas(element, {
    scale: 2,
    useCORS: true,
    backgroundColor: "#ffffff",
    scrollX: 0,
    scrollY: 0,
    logging: false,
    onclone: prepararCopiaParaCaptura,
  })

  const imageData = canvas.toDataURL(
    "image/png",
    1.0
  )

  const pdf = new jsPDF({
    orientation: "portrait",
    unit: "mm",
    format: "letter",
  })

  const canvasRatio =
    canvas.height / canvas.width

  let imageWidth = LETTER_WIDTH_MM
  let imageHeight =
    imageWidth * canvasRatio

  if (imageHeight > LETTER_HEIGHT_MM) {
    imageHeight = LETTER_HEIGHT_MM
    imageWidth =
      imageHeight / canvasRatio
  }

  const x =
    (LETTER_WIDTH_MM - imageWidth) / 2

  pdf.addImage(
    imageData,
    "PNG",
    x,
    0,
    imageWidth,
    imageHeight
  )

  const finalFileName =
    fileName
      .toLowerCase()
      .endsWith(".pdf")
      ? fileName
      : `${fileName}.pdf`

  pdf.save(finalFileName)
}


export async function printDocumentOnePage(
  element,
  title = "Documento"
) {
  if (!element) {
    throw new Error(
      "No se encontró el documento para imprimir."
    )
  }

  
  const printWindow = window.open(
    "",
    "_blank",
    "width=950,height=850"
  )

  if (!printWindow) {
    throw new Error(
      "El navegador bloqueó la ventana de impresión. Permite ventanas emergentes para este sitio."
    )
  }

  
  printWindow.document.open()

  printWindow.document.write(`
    <!DOCTYPE html>
    <html lang="es">
      <head>
        <meta charset="UTF-8" />
        <title>${title}</title>

        <style>
          html,
          body {
            margin: 0;
            padding: 0;
            background: #ffffff;
            font-family: Arial, sans-serif;
          }

          .loading {
            min-height: 100vh;
            display: flex;
            align-items: center;
            justify-content: center;
            color: #555;
            font-size: 16px;
          }
        </style>
      </head>

      <body>
        <div class="loading">
          Preparando impresión...
        </div>
      </body>
    </html>
  `)

  printWindow.document.close()

  try {
   
    const canvas = await html2canvas(
      element,
      {
        scale: 2,
        useCORS: true,
        backgroundColor:
          "#ffffff",
        scrollX: 0,
        scrollY: 0,
        logging: false,
        onclone: prepararCopiaParaCaptura,
      }
    )

    const imageData =
      canvas.toDataURL(
        "image/png",
        1.0
      )

  
    printWindow.document.open()

    printWindow.document.write(`
      <!DOCTYPE html>

      <html lang="es">

        <head>

          <meta charset="UTF-8" />

          <title>${title}</title>

          <style>

            @page {
              size: letter portrait;
              margin: 0;
            }

            * {
              box-sizing: border-box;
            }

            html,
            body {
              margin: 0 !important;
              padding: 0 !important;

              width: 100% !important;
              height: 100% !important;

              background: #ffffff !important;
            }

            body {
              display: flex;

              justify-content: center;
              align-items: flex-start;
            }

            .print-page {
              width: 8.5in;
              height: 11in;

              display: flex;

              justify-content: center;
              align-items: flex-start;

              overflow: hidden;

              background: #ffffff;
            }

            .print-page img {
              display: block;

              width: 100%;
              height: 100%;

              object-fit: contain;

              object-position:
                top center;
            }

            @media print {

              html,
              body {
                width: 8.5in !important;
                height: 11in !important;
              }

              .print-page {
                width: 8.5in !important;
                height: 11in !important;
              }

            }

          </style>

        </head>

        <body>

          <div class="print-page">

            <img
              id="document-image"
              src="${imageData}"
              alt="${title}"
            />

          </div>

        </body>

      </html>
    `)

    printWindow.document.close()

  
    const startPrinting = () => {
      window.setTimeout(() => {
        printWindow.focus()
        printWindow.print()
      }, 250)
    }

    const image =
      printWindow.document.getElementById(
        "document-image"
      )

    if (!image) {
      throw new Error(
        "No se pudo preparar la imagen para impresión."
      )
    }

    if (image.complete) {
      startPrinting()
    } else {
      image.onload =
        startPrinting
    }
  } catch (error) {
    printWindow.close()
    throw error
  }
}

/*
  EL TICKET (factura fiscal en impresora térmica)

  No se imprime una imagen: la ventana de impresión recibe el HTML del
  ticket, con sus estilos dentro (ESTILOS_DEL_TICKET) y sus imágenes como
  datos, así que el texto sale nítido y funciona sin conexión. La página
  mide de ancho el área imprimible (72 mm en papel de 80, 48 en papel de 58)
  y de alto lo que el ticket: un ticket largo es una tira larga, nunca una
  hoja con la letra reducida. El controlador de la impresora empieza a contar
  en el área imprimible: con una página del ancho del papel, el ticket
  centrado se corría 4 mm a la derecha y perdía su orilla derecha.
*/
const MM_POR_PIXEL = 25.4 / 96
// PDF: un poco de papel en blanco al final.
export const MARGEN_FINAL_MM = 6
/*
  Impresión: lo que avanza el papel después del ticket. Entre el cabezal y la
  cuchilla quedan unos milímetros: si el blanco del final fuera menor, el corte
  caería sobre las últimas líneas y su resto saldría al principio del ticket
  siguiente. Con los 4 mm de abajo del ticket quedan 16 mm en blanco.
*/
export const AVANCE_AL_CORTE_MM = 12

const escaparHtml = (texto) =>
  String(texto).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c])

export const altoDeLaPagina = (altoEnPixeles) => Math.ceil(altoEnPixeles * MM_POR_PIXEL + AVANCE_AL_CORTE_MM)

export const reglaDePagina = (anchoMm, altoMm) => `@page { size: ${anchoMm}mm ${altoMm}mm; margin: 0; }`

const medidaDelPapel = (anchoDelPapel) => ANCHOS_DE_TICKET[anchoDelPapel] || ANCHOS_DE_TICKET[80]

export function htmlDelTicket({ cuerpo, titulo = "Factura", anchoDelPapel = 80 }) {
  const { imprimible } = medidaDelPapel(anchoDelPapel)

  return `<!DOCTYPE html>
<html lang="es">
  <head>
    <meta charset="UTF-8" />
    <title>${escaparHtml(titulo)}</title>
    <style>
      html, body { margin: 0; padding: 0; background: #fff; }
      body { width: ${imprimible}mm; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    </style>
    <style id="pagina-del-ticket">${reglaDePagina(imprimible, 297)}</style>
  </head>
  <body>${cuerpo}</body>
</html>`
}

const ticketDentroDe = (elemento) => elemento?.querySelector?.(".tk") || elemento

const anchoDelPapelDe = (ticket) => Number(ticket?.dataset?.anchoDePapel) || 80

function esperarImagenes(documento) {
  const pendientes = Array.from(documento.images || [])
    .filter((imagen) => !imagen.complete)
    .map((imagen) => new Promise((listo) => {
      imagen.onload = listo
      imagen.onerror = listo
    }))

  return Promise.all(pendientes)
}

export async function imprimirTicket(element, title = "Factura") {
  const ticket = ticketDentroDe(element)

  if (!ticket) {
    throw new Error("No se encontró el documento para imprimir.")
  }

  const printWindow = window.open("", "_blank", "width=420,height=850")

  if (!printWindow) {
    throw new Error("El navegador bloqueó la ventana de impresión. Permite ventanas emergentes para este sitio.")
  }

  try {
    const copia = ticket.cloneNode(true)
    await Promise.all(incrustarImagenesPropias(copia, globalThis.document))

    const anchoDelPapel = anchoDelPapelDe(ticket)

    printWindow.document.open()
    printWindow.document.write(htmlDelTicket({ cuerpo: copia.outerHTML, titulo: title, anchoDelPapel }))
    printWindow.document.close()

    await esperarImagenes(printWindow.document)

    // Con todo dibujado se mide el ticket y la página toma su alto.
    const impreso = printWindow.document.querySelector(".tk")
    const alto = altoDeLaPagina(impreso?.getBoundingClientRect().height || 0)
    const regla = printWindow.document.getElementById("pagina-del-ticket")
    if (regla) regla.textContent = reglaDePagina(medidaDelPapel(anchoDelPapel).imprimible, alto)

    window.setTimeout(() => {
      printWindow.focus()
      printWindow.print()
    }, 250)
  } catch (error) {
    printWindow.close()
    throw error
  }
}

/*
  El PDF del ticket: una sola página del ancho del papel y del alto del
  ticket. El contenido va a su tamaño real (72 o 48 mm), centrado, así que
  la letra mide lo mismo que en la impresora.
*/
export async function descargarTicketPDF(element, fileName = "factura.pdf") {
  const ticket = ticketDentroDe(element)

  if (!ticket) {
    throw new Error("No se encontró el documento para generar el PDF.")
  }

  const anchoDelPapel = anchoDelPapelDe(ticket)
  const anchoDelTicket = ticket.offsetWidth * MM_POR_PIXEL

  const canvas = await html2canvas(ticket, {
    scale: 3,
    useCORS: true,
    backgroundColor: "#ffffff",
    scrollX: 0,
    scrollY: 0,
    logging: false,
    onclone: prepararCopiaParaCaptura,
  })

  const altoDelTicket = (canvas.height / canvas.width) * anchoDelTicket
  const pdf = new jsPDF({
    orientation: "portrait",
    unit: "mm",
    format: [anchoDelPapel, Math.ceil(altoDelTicket + MARGEN_FINAL_MM)],
  })

  pdf.addImage(canvas.toDataURL("image/png", 1.0), "PNG", (anchoDelPapel - anchoDelTicket) / 2, 0, anchoDelTicket, altoDelTicket)
  pdf.save(fileName.toLowerCase().endsWith(".pdf") ? fileName : `${fileName}.pdf`)
}
