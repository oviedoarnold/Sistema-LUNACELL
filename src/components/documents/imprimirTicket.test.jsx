import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { render } from "@testing-library/react"

import TicketDeFactura from "./TicketDeFactura"
import { htmlDelTicket, imprimirTicket, reglaDePagina } from "../../utils/documentUtils"
import { facturaDePrueba, renglonesDePrueba } from "../../test/facturaDePrueba"

/*
  El ticket que sale por el marco oculto es el mismo documento que antes
  recibía la ventana de impresión: el HTML de htmlDelTicket con el ticket
  completo dentro y la página del ancho del área imprimible. Datos ficticios.
*/

const VENTAS = {
  contado: () => facturaDePrueba({ renglones: renglonesDePrueba(3) }),
  credito: () =>
    facturaDePrueba({
      renglones: renglonesDePrueba(3),
      formaPago: "credito",
      abonos: [{ id: "a1", monto: 400, fecha: "2026-12-26T16:31:00Z" }],
    }),
  "40 productos": () => facturaDePrueba({ renglones: renglonesDePrueba(40, { precio: 987.65 }) }),
}

const CASOS = [80, 58].flatMap((ancho) =>
  ["original", "copia"].flatMap((ejemplar) => Object.keys(VENTAS).map((venta) => [ancho, ejemplar, venta]))
)

const IMPRIMIBLE = { 80: 72, 58: 48 }

describe("imprimirTicket con el ticket real", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.spyOn(window, "open").mockReturnValue(null)
  })

  afterEach(async () => {
    await vi.runAllTimersAsync()
    vi.useRealTimers()
    vi.restoreAllMocks()
    document.body.innerHTML = ""
  })

  it.each(CASOS)("papel de %i mm, %s, %s: el marco recibe el ticket completo y se imprime una vez", async (ancho, ejemplar, venta) => {
    const { container } = render(<TicketDeFactura sale={VENTAS[venta]()} ancho={ancho} ejemplar={ejemplar} />)
    const ticket = container.querySelector(".tk")
    const esperado = new DOMParser().parseFromString(
      htmlDelTicket({ cuerpo: ticket.outerHTML, titulo: "Factura 000-001-01-00000777", anchoDelPapel: ancho }),
      "text/html"
    )

    let impreso = null
    const promesa = imprimirTicket(container, "Factura 000-001-01-00000777")
    await vi.advanceTimersByTimeAsync(0)
    const marcos = document.querySelectorAll("iframe")
    expect(marcos).toHaveLength(1)
    const [marco] = marcos
    // jsdom no carga imágenes: el logo «carga» como en el navegador.
    for (const imagen of marco.contentDocument.images) imagen.dispatchEvent(new marco.contentWindow.Event("load"))
    marco.contentWindow.print = vi.fn(() => {
      impreso = marco.contentDocument
      marco.contentWindow.dispatchEvent(new marco.contentWindow.Event("afterprint"))
    })
    const html = marco.contentDocument.documentElement.outerHTML

    await vi.advanceTimersByTimeAsync(251)
    await promesa

    expect(impreso).not.toBeNull()
    expect(window.open).not.toHaveBeenCalled()
    expect(document.querySelectorAll("iframe")).toHaveLength(0)

    // Lo mismo que antes recibía la ventana: el ticket entero y los estilos de la página.
    const pagina = new DOMParser().parseFromString(html, "text/html")
    expect(pagina.body.firstElementChild.outerHTML).toBe(ticket.outerHTML)
    expect(pagina.body.children).toHaveLength(1)
    expect(pagina.title).toBe(esperado.title)
    expect(pagina.head.querySelector("style").textContent).toBe(esperado.head.querySelector("style").textContent)
    expect(pagina.getElementById("pagina-del-ticket").textContent).toMatch(
      new RegExp(`^${reglaDePagina(IMPRIMIBLE[ancho], 0).replace(" 0mm", " \\d+mm").replace(/[{}]/g, "\\$&")}$`)
    )
    expect(pagina.querySelector(".tk").dataset.anchoDePapel).toBe(String(ancho))
    expect(pagina.querySelectorAll(".tk-renglon")).toHaveLength(venta === "40 productos" ? 40 : 3)
    expect(pagina.querySelector(".tk-ejemplar").textContent).toBe(ticket.querySelector(".tk-ejemplar").textContent)
    expect(pagina.querySelectorAll(".tk-firma")).toHaveLength(venta === "credito" ? 1 : 0)
  })
})
