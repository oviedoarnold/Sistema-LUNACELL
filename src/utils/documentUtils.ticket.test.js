import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

/*
  La impresión y el PDF del ticket. html2canvas y jsPDF se simulan: aquí se
  comprueba qué se les pide. La impresión no usa ninguno de los dos: imprime
  el HTML del ticket desde un marco oculto.
*/

const canvas = { width: 720, height: 3000, toDataURL: vi.fn(() => "data:image/png;base64,IMAGEN") }
const html2canvas = vi.fn(async () => canvas)
const pdf = { addImage: vi.fn(), save: vi.fn() }
const jsPDF = vi.fn(function () {
  return pdf
})

vi.mock("html2canvas", () => ({ default: (...args) => html2canvas(...args) }))
vi.mock("jspdf", () => ({ default: function (...args) { return jsPDF(...args) } }))

const { AVANCE_AL_CORTE_MM, MARGEN_FINAL_MM, altoDeLaPagina, descargarTicketPDF, htmlDelTicket, imprimirTicket, reglaDePagina } =
  await import("./documentUtils")

function ticketDePrueba(ancho = 80) {
  const envoltura = document.createElement("div")
  envoltura.innerHTML = `<div class="tk" data-ancho-de-papel="${ancho}"><style>.tk{font-size:9pt}</style><p>FACTURA</p><p>000-001-01-00000777</p></div>`
  document.body.appendChild(envoltura)

  return envoltura
}

beforeEach(() => {
  vi.clearAllMocks()
  document.body.innerHTML = ""
})

describe("htmlDelTicket", () => {
  /*
    El controlador de la impresora (POS-80 de la 3nStar RPT006S) ofrece una
    página de 72.1 mm y empieza a contar desde el área imprimible: si la página
    midiera 80 mm, el ticket de 72 centrado empezaría 4 mm a la derecha y se
    perderían sus últimos 4 mm.
  */
  it.each([
    [80, 72],
    [58, 48],
  ])("papel de %i mm: la página y el body miden el área imprimible (%i mm)", (papel, imprimible) => {
    const html = htmlDelTicket({ cuerpo: "<div class=\"tk\">X</div>", titulo: "Factura <1>", anchoDelPapel: papel })

    expect(html).toContain("<title>Factura &lt;1&gt;</title>")
    expect(html).toContain(`body { width: ${imprimible}mm;`)
    expect(html).toContain('<div class="tk">X</div>')
    expect(html).toContain(`@page { size: ${imprimible}mm 297mm; margin: 0; }`)
    expect(html).not.toContain(`${papel}mm`)
  })

  it("un ancho desconocido usa el papel de 80 mm", () => {
    expect(htmlDelTicket({ cuerpo: "", anchoDelPapel: 99 })).toContain("body { width: 72mm;")
  })

  it("el alto de la página es el del ticket más el avance para que el corte caiga en blanco", () => {
    // 96 px son 25.4 mm. Con los 4 mm de abajo del ticket quedan 16 mm en blanco tras el último texto.
    expect(AVANCE_AL_CORTE_MM).toBe(12)
    expect(altoDeLaPagina(960)).toBe(Math.ceil(254 + 12))
    // El PDF no pasa por la cuchilla: conserva su margen de 6 mm.
    expect(MARGEN_FINAL_MM).toBe(6)
    expect(reglaDePagina(80, 260)).toBe("@page { size: 80mm 260mm; margin: 0; }")
  })
})

/*
  La impresión del ticket se prepara en un marco oculto dentro de la misma
  página y se imprime ese marco: no se abre ninguna ventana. jsdom no imprime;
  aquí print() hace lo que hace el navegador: toma el contenido y, al terminar
  o al cancelar, avisa con afterprint.
*/
const marcos = () => Array.from(document.querySelectorAll("iframe"))

function ventanaEmergente() {
  const escrito = []
  const regla = { textContent: "" }

  return {
    escrito,
    regla,
    document: {
      images: [],
      open: vi.fn(),
      write: vi.fn((html) => escrito.push(html)),
      close: vi.fn(),
      querySelector: vi.fn(() => ({ getBoundingClientRect: () => ({ height: 1920 }) })),
      getElementById: vi.fn((id) => (id === "pagina-del-ticket" ? regla : null)),
    },
    focus: vi.fn(),
    print: vi.fn(),
    close: vi.fn(),
  }
}

describe("imprimirTicket: en un marco oculto de la misma página", () => {
  let impresiones

  // Lo que hace el navegador con print(): toma el contenido del marco y, si se pide, avisa que terminó.
  function navegador(marco, { avisa = true, falla = false } = {}) {
    marco.contentWindow.print = vi.fn(() => {
      if (falla) throw new Error("este navegador no imprime marcos")
      impresiones.push({
        enLaPagina: marco.isConnected,
        tituloDeLaPagina: document.title,
        html: marco.contentDocument.documentElement.outerHTML,
      })
      if (avisa) marco.contentWindow.dispatchEvent(new marco.contentWindow.Event("afterprint"))
    })
  }

  // Prepara la impresión hasta el momento de llamar a print(): el marco ya tiene el ticket medido.
  async function preparar(elemento, titulo, opciones) {
    const promesa = imprimirTicket(elemento, titulo)
    await vi.advanceTimersByTimeAsync(0)
    const [marco] = marcos()
    if (marco) navegador(marco, opciones)
    return { promesa, marco }
  }

  beforeEach(() => {
    vi.useFakeTimers()
    impresiones = []
    document.title = "LUNACELL"
    vi.spyOn(window, "open").mockReturnValue(null)
  })

  afterEach(async () => {
    // Una prueba que falla no deja una impresión en curso para la siguiente.
    await vi.runAllTimersAsync()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it("no abre ninguna ventana: imprime el HTML del ticket desde el marco, una vez, y la página toma el alto del ticket", async () => {
    const { promesa, marco } = await preparar(ticketDePrueba(80), "Factura 000-001-01-00000777")

    const pagina = marco.contentDocument
    expect(pagina.body.firstElementChild.outerHTML).toBe('<div class="tk" data-ancho-de-papel="80"><style>.tk{font-size:9pt}</style><p>FACTURA</p><p>000-001-01-00000777</p></div>')
    expect(pagina.title).toBe("Factura 000-001-01-00000777")
    // jsdom no mide: el alto sale de 0 px más el avance al corte.
    expect(pagina.getElementById("pagina-del-ticket").textContent).toBe(reglaDePagina(72, altoDeLaPagina(0)))
    expect(pagina.documentElement.outerHTML).toContain("body { width: 72mm;")

    await vi.advanceTimersByTimeAsync(251)
    await promesa

    expect(impresiones).toHaveLength(1)
    expect(window.open).not.toHaveBeenCalled()
    expect(html2canvas).not.toHaveBeenCalled()
  })

  it("en papel de 58 mm la página mide 48 mm de ancho, el área imprimible", async () => {
    const { promesa, marco } = await preparar(ticketDePrueba(58))

    expect(marco.contentDocument.documentElement.outerHTML).toContain("body { width: 48mm;")
    expect(marco.contentDocument.getElementById("pagina-del-ticket").textContent).toMatch(/^@page \{ size: 48mm \d+mm; margin: 0; \}$/)

    await vi.advanceTimersByTimeAsync(251)
    await promesa
  })

  it("el marco se puede medir: está fuera de la vista, sin display: none, y no se anuncia", async () => {
    const { promesa, marco } = await preparar(ticketDePrueba(80))

    expect(marco.style.display).not.toBe("none")
    expect(marco.style.visibility).not.toBe("hidden")
    expect(marco.style.position).toBe("fixed")
    expect(marco.style.left).toBe("-10000px")
    expect(marco.getAttribute("aria-hidden")).toBe("true")
    expect(marco.tabIndex).toBe(-1)

    await vi.advanceTimersByTimeAsync(251)
    await promesa
  })

  it("el trabajo se llama como la factura y al terminar la página recupera su título", async () => {
    const { promesa } = await preparar(ticketDePrueba(80), "Factura 000-001-01-00000777")

    await vi.advanceTimersByTimeAsync(251)
    await promesa

    expect(impresiones[0].tituloDeLaPagina).toBe("Factura 000-001-01-00000777")
    expect(document.title).toBe("LUNACELL")
  })

  it("el marco se quita al terminar, nunca antes de que el navegador tome el contenido", async () => {
    const { promesa } = await preparar(ticketDePrueba(80))

    await vi.advanceTimersByTimeAsync(251)
    await promesa

    expect(impresiones[0].enLaPagina).toBe(true)
    expect(marcos()).toHaveLength(0)
  })

  it("si el navegador vuelve de print() antes de imprimir, el marco espera a que avise", async () => {
    const { promesa, marco } = await preparar(ticketDePrueba(80), "Factura 1", { avisa: false })
    let terminada = false
    promesa.then(() => { terminada = true })

    await vi.advanceTimersByTimeAsync(250 + 30_000)
    expect(marcos()).toEqual([marco])
    expect(terminada).toBe(false)
    expect(document.title).toBe("Factura 1")

    marco.contentWindow.dispatchEvent(new marco.contentWindow.Event("afterprint"))
    await vi.advanceTimersByTimeAsync(0)
    await promesa

    expect(marcos()).toHaveLength(0)
    expect(document.title).toBe("LUNACELL")
  })

  it("al cancelar (el navegador también avisa con afterprint) el marco se quita igual", async () => {
    const { promesa, marco } = await preparar(ticketDePrueba(80))
    marco.contentWindow.print = vi.fn(() => marco.contentWindow.dispatchEvent(new marco.contentWindow.Event("afterprint")))

    await vi.advanceTimersByTimeAsync(251)
    await promesa

    expect(impresiones).toHaveLength(0)
    expect(marcos()).toHaveLength(0)
    expect(document.title).toBe("LUNACELL")
  })

  it("si el navegador nunca avisa, el marco se quita después de un minuto y no se queda", async () => {
    const { promesa } = await preparar(ticketDePrueba(80), "Factura 1", { avisa: false })

    await vi.advanceTimersByTimeAsync(251 + 60_000)
    await promesa

    expect(impresiones).toHaveLength(1)
    expect(marcos()).toHaveLength(0)
    expect(document.title).toBe("LUNACELL")
  })

  it("dos impresiones seguidas no dejan marcos", async () => {
    for (const titulo of ["Factura 1", "Factura 2"]) {
      const { promesa } = await preparar(ticketDePrueba(80), titulo)
      await vi.advanceTimersByTimeAsync(251)
      await promesa
    }

    expect(impresiones.map((i) => i.tituloDeLaPagina)).toEqual(["Factura 1", "Factura 2"])
    expect(marcos()).toHaveLength(0)
  })

  it("un segundo clic mientras se prepara no saca otro ejemplar", async () => {
    const elemento = ticketDePrueba(80)
    const primera = imprimirTicket(elemento, "Factura 1")
    const segunda = imprimirTicket(elemento, "Factura 1")
    await vi.advanceTimersByTimeAsync(0)

    expect(marcos()).toHaveLength(1)
    navegador(marcos()[0])
    await vi.advanceTimersByTimeAsync(251)
    await Promise.all([primera, segunda])

    expect(impresiones).toHaveLength(1)
    expect(window.open).not.toHaveBeenCalled()
    expect(marcos()).toHaveLength(0)
  })

  it("si el navegador no imprime el marco, usa la ventana de antes, sin imprimir dos veces", async () => {
    const ventana = ventanaEmergente()
    window.open.mockReturnValue(ventana)

    const { promesa } = await preparar(ticketDePrueba(80), "Factura 000-001-01-00000777", { falla: true })
    await vi.advanceTimersByTimeAsync(251)
    await promesa
    await vi.advanceTimersByTimeAsync(251)

    expect(impresiones).toHaveLength(0)
    expect(window.open).toHaveBeenCalledTimes(1)
    expect(ventana.print).toHaveBeenCalledTimes(1)
    expect(ventana.escrito.at(-1)).toContain("<title>Factura 000-001-01-00000777</title>")
    expect(ventana.escrito.at(-1)).toContain("<p>FACTURA</p><p>000-001-01-00000777</p>")
    expect(ventana.regla.textContent).toBe(reglaDePagina(72, altoDeLaPagina(1920)))
    expect(marcos()).toHaveLength(0)
    expect(document.title).toBe("LUNACELL")
  })

  it.each([
    ["Android", "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0 Mobile Safari/537.36"],
    ["iPhone", "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1"],
  ])("en el teléfono (%s) usa la ventana de antes: ahí un marco puede imprimir la página entera", async (_, agente) => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(agente)
    const ventana = ventanaEmergente()
    window.open.mockReturnValue(ventana)

    const promesa = imprimirTicket(ticketDePrueba(58), "Factura 1")
    // En el mismo clic, antes de cualquier espera: así el navegador no la bloquea.
    expect(window.open).toHaveBeenCalledTimes(1)
    await promesa
    await vi.advanceTimersByTimeAsync(251)

    expect(marcos()).toHaveLength(0)
    expect(ventana.print).toHaveBeenCalledTimes(1)
    expect(ventana.escrito.at(-1)).toContain("body { width: 48mm;")
  })

  it("si tampoco puede abrir la ventana, lo dice claro y no deja nada", async () => {
    const { promesa } = await preparar(ticketDePrueba(80), "Factura 1", { falla: true })
    const resultado = promesa.catch((error) => error)
    await vi.advanceTimersByTimeAsync(251)

    expect((await resultado).message).toBe(
      "El navegador no pudo imprimir el ticket. Permite ventanas emergentes para este sitio o usa «Descargar PDF»."
    )
    expect(marcos()).toHaveLength(0)
    expect(document.title).toBe("LUNACELL")
  })

  it("sin documento, lo dice", async () => {
    await expect(imprimirTicket(null)).rejects.toThrow("No se encontró el documento para imprimir.")
    expect(marcos()).toHaveLength(0)
  })
})

describe("descargarTicketPDF", () => {
  it("una sola página del ancho del papel y del alto del ticket, con el contenido a tamaño real", async () => {
    const envoltura = ticketDePrueba(80)
    const ticket = envoltura.querySelector(".tk")
    // jsdom no mide: 72 mm (el área imprimible del papel de 80) en píxeles de CSS.
    Object.defineProperty(ticket, "offsetWidth", { value: (72 * 96) / 25.4 })

    await descargarTicketPDF(envoltura, "Factura-000-001-01-00000777")

    expect(html2canvas).toHaveBeenCalledWith(ticket, expect.objectContaining({ scale: 3, backgroundColor: "#ffffff" }))
    // La misma cuenta que el código (72 mm salen con un error de coma flotante mínimo).
    const anchoDelTicket = ((72 * 96) / 25.4) * (25.4 / 96)
    const alto = (3000 / 720) * anchoDelTicket
    expect(jsPDF).toHaveBeenCalledWith({ orientation: "portrait", unit: "mm", format: [80, Math.ceil(alto + 6)] })
    const [, , x, y, ancho, altoDeLaImagen] = pdf.addImage.mock.calls[0]
    expect(x).toBeCloseTo(4, 5)
    expect(y).toBe(0)
    expect(ancho).toBeCloseTo(72, 5)
    expect(altoDeLaImagen).toBeCloseTo(alto, 5)
    expect(pdf.save).toHaveBeenCalledWith("Factura-000-001-01-00000777.pdf")
  })
})
