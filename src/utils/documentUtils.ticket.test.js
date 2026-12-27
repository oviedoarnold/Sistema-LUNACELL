import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

/*
  La impresión y el PDF del ticket. html2canvas y jsPDF se simulan: aquí se
  comprueba qué se les pide. La impresión no usa ninguno de los dos: manda
  el HTML del ticket a la ventana de impresión.
*/

const canvas = { width: 720, height: 3000, toDataURL: vi.fn(() => "data:image/png;base64,IMAGEN") }
const html2canvas = vi.fn(async () => canvas)
const pdf = { addImage: vi.fn(), save: vi.fn() }
const jsPDF = vi.fn(function () {
  return pdf
})

vi.mock("html2canvas", () => ({ default: (...args) => html2canvas(...args) }))
vi.mock("jspdf", () => ({ default: function (...args) { return jsPDF(...args) } }))

const { altoDeLaPagina, descargarTicketPDF, htmlDelTicket, imprimirTicket, reglaDePagina } = await import("./documentUtils")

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
  it("arma una página del ancho del papel con el ticket dentro y el título escapado", () => {
    const html = htmlDelTicket({ cuerpo: "<div class=\"tk\">X</div>", titulo: "Factura <1>", anchoDelPapel: 58 })

    expect(html).toContain("<title>Factura &lt;1&gt;</title>")
    expect(html).toContain("body { width: 58mm;")
    expect(html).toContain('<div class="tk">X</div>')
    expect(html).toContain("@page { size: 58mm")
  })

  it("el alto de la página es el del ticket más un margen para el corte", () => {
    // 96 px son 25.4 mm.
    expect(altoDeLaPagina(960)).toBe(Math.ceil(254 + 6))
    expect(reglaDePagina(80, 260)).toBe("@page { size: 80mm 260mm; margin: 0; }")
  })
})

describe("imprimirTicket", () => {
  let ventana
  let escrito
  let regla

  beforeEach(() => {
    vi.useFakeTimers()
    escrito = []
    regla = { textContent: "" }
    ventana = {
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
    vi.spyOn(window, "open").mockReturnValue(ventana)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it("manda el HTML del ticket, no una imagen, y la página toma el alto del ticket", async () => {
    await imprimirTicket(ticketDePrueba(80), "Factura 000-001-01-00000777")

    const pagina = escrito.at(-1)
    expect(html2canvas).not.toHaveBeenCalled()
    expect(pagina).toContain("<p>FACTURA</p><p>000-001-01-00000777</p>")
    expect(pagina).toContain("<style>.tk{font-size:9pt}</style>")
    expect(pagina).not.toContain("data:image/png;base64,IMAGEN")
    expect(pagina).toContain("<title>Factura 000-001-01-00000777</title>")
    expect(regla.textContent).toBe(reglaDePagina(80, altoDeLaPagina(1920)))

    vi.advanceTimersByTime(250)
    expect(ventana.print).toHaveBeenCalledTimes(1)
  })

  it("en papel de 58 mm la página mide 58 mm de ancho", async () => {
    await imprimirTicket(ticketDePrueba(58))

    expect(escrito.at(-1)).toContain("body { width: 58mm;")
    expect(regla.textContent).toMatch(/^@page \{ size: 58mm \d+mm; margin: 0; \}$/)
  })

  it("si el navegador bloquea la ventana, dice cómo permitirla", async () => {
    window.open.mockReturnValue(null)

    await expect(imprimirTicket(ticketDePrueba())).rejects.toThrow(/Permite ventanas emergentes/)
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
