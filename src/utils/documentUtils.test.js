import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

/*
  Lo que hacen el PDF y la impresión de facturas y cotizaciones, fijado
  antes de actualizar las dependencias (A-2). html2canvas y jsPDF se
  simulan: aquí se comprueba qué se les pide; que jsPDF de verdad produzca
  el archivo lo comprueba documentUtils.jspdf.test.js.
*/

const canvas = { width: 1000, height: 1200, toDataURL: vi.fn(() => "data:image/png;base64,IMAGEN") }
const html2canvas = vi.fn(async () => canvas)
const pdf = { addImage: vi.fn(), save: vi.fn() }
const jsPDF = vi.fn(function () {
  return pdf
})

vi.mock("html2canvas", () => ({ default: (...args) => html2canvas(...args) }))
vi.mock("jspdf", () => ({ default: function (...args) { return jsPDF(...args) } }))

const { downloadDocumentPDF, printDocumentOnePage, prepararCopiaParaCaptura } = await import("./documentUtils")

const CARTA = { ancho: 215.9, alto: 279.4 }
const OPCIONES_DE_CAPTURA = {
  scale: 2,
  useCORS: true,
  backgroundColor: "#ffffff",
  scrollX: 0,
  scrollY: 0,
  logging: false,
  onclone: prepararCopiaParaCaptura,
}

beforeEach(() => {
  vi.clearAllMocks()
  canvas.width = 1000
  canvas.height = 1200
})

describe("downloadDocumentPDF", () => {
  it("captura el documento indicado con fondo blanco y doble resolución", async () => {
    const elemento = document.createElement("div")

    await downloadDocumentPDF(elemento, "factura")

    expect(html2canvas).toHaveBeenCalledWith(elemento, OPCIONES_DE_CAPTURA)
    expect(canvas.toDataURL).toHaveBeenCalledWith("image/png", 1.0)
  })

  it("crea el PDF en tamaño carta, vertical y en milímetros", async () => {
    await downloadDocumentPDF(document.createElement("div"))

    expect(jsPDF).toHaveBeenCalledWith({ orientation: "portrait", unit: "mm", format: "letter" })
  })

  it("incluye la imagen capturada al ancho de la carta cuando cabe a lo alto", async () => {
    canvas.height = 1000

    await downloadDocumentPDF(document.createElement("div"))

    const [imagen, formato, x, y, ancho, alto] = pdf.addImage.mock.calls[0]
    expect([imagen, formato, x, y]).toEqual(["data:image/png;base64,IMAGEN", "PNG", 0, 0])
    expect(ancho).toBeCloseTo(CARTA.ancho)
    expect(alto).toBeCloseTo(CARTA.ancho)
  })

  it("si el documento es más alto que la carta, lo ajusta al alto y lo centra", async () => {
    canvas.height = 2000

    await downloadDocumentPDF(document.createElement("div"))

    const [, , x, y, ancho, alto] = pdf.addImage.mock.calls[0]
    expect(alto).toBeCloseTo(CARTA.alto)
    expect(ancho).toBeCloseTo(CARTA.alto / 2)
    expect(x).toBeCloseTo((CARTA.ancho - CARTA.alto / 2) / 2)
    expect(y).toBe(0)
  })

  it("guarda con el nombre del documento, añadiendo .pdf solo si falta", async () => {
    await downloadDocumentPDF(document.createElement("div"), "FAC-00008")
    await downloadDocumentPDF(document.createElement("div"), "Cotizacion-9.PDF")
    await downloadDocumentPDF(document.createElement("div"))

    expect(pdf.save.mock.calls.map(([nombre]) => nombre)).toEqual(["FAC-00008.pdf", "Cotizacion-9.PDF", "documento.pdf"])
  })

  it("sin documento avisa y no genera nada", async () => {
    await expect(downloadDocumentPDF(null)).rejects.toThrow("No se encontró el documento para generar el PDF.")

    expect(html2canvas).not.toHaveBeenCalled()
    expect(pdf.save).not.toHaveBeenCalled()
  })

  it("si la captura falla, el error llega a quien llamó y no se guarda un PDF vacío", async () => {
    html2canvas.mockRejectedValueOnce(new Error("captura fallida"))

    await expect(downloadDocumentPDF(document.createElement("div"))).rejects.toThrow("captura fallida")

    expect(pdf.save).not.toHaveBeenCalled()
  })
})

describe("prepararCopiaParaCaptura", () => {
  /*
    html2canvas copia la página para capturarla. En esa copia se deshace la
    reducción de la vista previa del teléfono (R-3) y se detienen las
    animaciones, para que el PDF y la impresión salgan a tamaño real.
  */
  it("deja a tamaño real lo que la vista previa redujo", () => {
    const copia = document.implementation.createHTMLDocument("")
    copia.body.innerHTML = `
      <div data-reduccion-de-vista style="width: 327.216px; height: 423.456px">
        <div data-reduccion-de-vista style="transform: scale(0.401)">
          <div class="receipt document-letter" style="color: red">Factura</div>
        </div>
      </div>`

    prepararCopiaParaCaptura(copia)

    for (const elemento of copia.querySelectorAll("[data-reduccion-de-vista]")) {
      expect(elemento.getAttribute("style")).toBe("")
    }
    expect(copia.querySelector(".receipt").style.color).toBe("red")
  })

  it("detiene las animaciones: la de entrada de la ventana dibujaba la hoja a medio aparecer", () => {
    const copia = document.implementation.createHTMLDocument("")

    prepararCopiaParaCaptura(copia)

    const estilo = copia.head.querySelector("style").textContent
    expect(estilo).toContain("animation: none !important")
    expect(estilo).toContain("transition: none !important")
  })

  it("sin reducción no cambia nada", () => {
    const copia = document.implementation.createHTMLDocument("")
    copia.body.innerHTML = `<div class="receipt" style="width: 816px">Factura</div>`

    prepararCopiaParaCaptura(copia)

    expect(copia.querySelector(".receipt").style.width).toBe("816px")
  })
})

/*
  Sin conexión, la copia que dibuja html2canvas no puede pedir nada a la
  red: su marco no lo controla el service worker. Las hojas propias van
  escritas dentro y las imágenes propias como datos. Lo que no es propio
  (las fuentes de otro origen, imágenes ajenas) se deja como estaba.
*/
describe("prepararCopiaParaCaptura sin conexión", () => {
  const ORIGEN = "https://lunacell.prueba"

  const copiaCon = (html) => {
    const copia = document.implementation.createHTMLDocument("")
    copia.head.innerHTML = html
    return copia
  }

  const paginaCon = ({ hojas = [], imagenes = [] } = {}) => ({
    styleSheets: hojas,
    images: imagenes,
    baseURI: `${ORIGEN}/pos`,
    location: { origin: ORIGEN },
    createElement: () => ({
      getContext: () => ({ drawImage: vi.fn() }),
      toDataURL: () => "data:image/png;base64,EMBLEMA",
    }),
  })

  const hoja = (ruta, reglas) => ({ href: `${ORIGEN}${ruta}`, cssRules: reglas.map((cssText) => ({ cssText })) })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("escribe dentro de la copia el texto de la hoja propia, en lugar del enlace", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, text: async () => ".inv-header{background:var(--charcoal)}" })))
    const copia = copiaCon('<link rel="stylesheet" href="/assets/index.css">')

    await prepararCopiaParaCaptura(copia, null, paginaCon({ hojas: [hoja("/assets/index.css", [".x{}"])] }))

    expect(copia.querySelector('link[rel="stylesheet"]')).toBeNull()
    expect([...copia.head.querySelectorAll("style")].map((e) => e.textContent)).toContain(".inv-header{background:var(--charcoal)}")
    expect(fetch).toHaveBeenCalledWith(`${ORIGEN}/assets/index.css`)
  })

  it("si no puede pedir la hoja, usa las reglas que la página ya tiene", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("sin red") }))
    const copia = copiaCon('<link rel="stylesheet" href="/assets/index.css">')

    await prepararCopiaParaCaptura(copia, null, paginaCon({ hojas: [hoja("/assets/index.css", [".a{color:red}", ".b{color:blue}"])] }))

    expect([...copia.head.querySelectorAll("style")].map((e) => e.textContent)).toContain([".a{color:red}", ".b{color:blue}"].join("\n"))
  })

  it("deja como enlace la hoja de otro origen", async () => {
    vi.stubGlobal("fetch", vi.fn())
    const copia = copiaCon('<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Oswald">')

    await prepararCopiaParaCaptura(copia, null, paginaCon({ hojas: [{ href: "https://fonts.googleapis.com/css2?family=Oswald", cssRules: [] }] }))

    expect(copia.querySelector('link[rel="stylesheet"]')).not.toBeNull()
    expect(fetch).not.toHaveBeenCalled()
  })

  it("pasa a datos la imagen propia ya cargada y deja intacta la ajena", async () => {
    const copia = document.implementation.createHTMLDocument("")
    copia.body.innerHTML = '<div class="receipt"><img src="/brand/lunacell-emblema.png"><img src="https://otro.sitio/foto.png"></div>'
    const cargada = (src) => ({ getAttribute: () => src, complete: true, naturalWidth: 256, naturalHeight: 256 })

    await prepararCopiaParaCaptura(copia, copia.querySelector(".receipt"), paginaCon({ imagenes: [cargada("/brand/lunacell-emblema.png"), cargada("https://otro.sitio/foto.png")] }))

    const [propia, ajena] = copia.querySelectorAll("img")
    expect(propia.getAttribute("src")).toBe("data:image/png;base64,EMBLEMA")
    expect(ajena.getAttribute("src")).toBe("https://otro.sitio/foto.png")
  })

  it("no toca una imagen que la página todavía no cargó", async () => {
    const copia = document.implementation.createHTMLDocument("")
    copia.body.innerHTML = '<img src="/brand/lunacell-emblema.png">'

    await prepararCopiaParaCaptura(copia, null, paginaCon({ imagenes: [{ getAttribute: () => "/brand/lunacell-emblema.png", complete: false, naturalWidth: 0 }] }))

    expect(copia.querySelector("img").getAttribute("src")).toBe("/brand/lunacell-emblema.png")
  })
})

describe("printDocumentOnePage", () => {
  let ventana
  let escrito
  let imagen

  beforeEach(() => {
    vi.useFakeTimers()
    escrito = []
    imagen = { complete: true, onload: null }
    ventana = {
      document: {
        open: vi.fn(),
        write: vi.fn((html) => escrito.push(html)),
        close: vi.fn(),
        getElementById: vi.fn((id) => (id === "document-image" ? imagen : null)),
      },
      focus: vi.fn(),
      print: vi.fn(),
      close: vi.fn(),
    }
    vi.spyOn(window, "open").mockReturnValue(ventana)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it("abre una ventana, pone la imagen del documento con su título e imprime", async () => {
    const elemento = document.createElement("div")

    await printDocumentOnePage(elemento, "Factura FAC-00008")

    expect(window.open).toHaveBeenCalledWith("", "_blank", "width=950,height=850")
    expect(html2canvas).toHaveBeenCalledWith(elemento, OPCIONES_DE_CAPTURA)
    const pagina = escrito.at(-1)
    expect(pagina).toContain('src="data:image/png;base64,IMAGEN"')
    expect(pagina).toContain("<title>Factura FAC-00008</title>")
    expect(pagina).toContain("size: letter portrait")

    expect(ventana.print).not.toHaveBeenCalled()
    vi.advanceTimersByTime(250)
    expect(ventana.focus).toHaveBeenCalled()
    expect(ventana.print).toHaveBeenCalledTimes(1)
  })

  it("si la imagen todavía no cargó, imprime cuando termina de cargar", async () => {
    imagen.complete = false

    await printDocumentOnePage(document.createElement("div"))
    vi.advanceTimersByTime(1000)
    expect(ventana.print).not.toHaveBeenCalled()

    imagen.onload()
    vi.advanceTimersByTime(250)
    expect(ventana.print).toHaveBeenCalledTimes(1)
  })

  it("sin documento avisa y no abre ninguna ventana", async () => {
    await expect(printDocumentOnePage(null)).rejects.toThrow("No se encontró el documento para imprimir.")

    expect(window.open).not.toHaveBeenCalled()
  })

  it("si el navegador bloquea la ventana, dice cómo permitirla", async () => {
    window.open.mockReturnValue(null)

    await expect(printDocumentOnePage(document.createElement("div"))).rejects.toThrow(
      "El navegador bloqueó la ventana de impresión. Permite ventanas emergentes para este sitio."
    )
    expect(html2canvas).not.toHaveBeenCalled()
  })

  it("si la captura falla, cierra la ventana y el error llega a quien llamó", async () => {
    html2canvas.mockRejectedValueOnce(new Error("captura fallida"))

    await expect(printDocumentOnePage(document.createElement("div"))).rejects.toThrow("captura fallida")

    expect(ventana.close).toHaveBeenCalled()
    expect(ventana.print).not.toHaveBeenCalled()
  })
})
