import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"

const impresion = vi.hoisted(() => ({
  imprimirTicket: vi.fn(async () => {}),
  descargarTicketPDF: vi.fn(async () => {}),
  printDocumentOnePage: vi.fn(async () => {}),
  downloadDocumentPDF: vi.fn(async () => {}),
}))

vi.mock("../../utils/documentUtils", () => impresion)

// Si imprimir tocara la base, esta llamada lo delataría.
const supabase = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn() }))
vi.mock("../../lib/supabase", () => ({ supabase, hayConexionConfigurada: true }))

import VentanaDeVenta from "./VentanaDeVenta"
import { LocationsContext } from "../../context/contexts"
import { CLAVE_DEL_PAPEL } from "../../utils/papelDeFactura"
import { EMPRESA_FICTICIA, documentoInternoDePrueba, facturaDePrueba } from "../../test/facturaDePrueba"

const UBICACIONES = {
  obtenerUbicacionPorId: (id) => ({ tienda: { name: "Tienda de Prueba" }, bodega: { name: "Bodega de Prueba" } })[id] || null,
}

const abrir = (sale) =>
  render(
    <LocationsContext.Provider value={UBICACIONES}>
      <VentanaDeVenta sale={sale} onClose={() => {}} />
    </LocationsContext.Provider>
  )

beforeEach(() => {
  localStorage.clear()
  vi.clearAllMocks()
})

afterEach(() => localStorage.clear())

describe("VentanaDeVenta: factura fiscal", () => {
  it("sale en ticket de 80 mm por omisión, con título y archivo de factura", () => {
    abrir(facturaDePrueba())

    expect(screen.getByRole("dialog", { name: "Factura 000-001-01-00000777" })).toBeInTheDocument()
    expect(document.querySelector(".tk").dataset.anchoDePapel).toBe("80")
    expect(screen.getByLabelText("Papel")).toHaveValue("ticket-80")
    expect(screen.getByLabelText("Ejemplar")).toHaveValue("original")
  })

  it("imprime y descarga el ticket como ticket, con el nombre de la factura, sin tocar la base", async () => {
    abrir(facturaDePrueba())

    fireEvent.click(screen.getByRole("button", { name: /imprimir/i }))
    await waitFor(() => expect(impresion.imprimirTicket).toHaveBeenCalledTimes(1))
    expect(impresion.imprimirTicket.mock.calls[0][1]).toBe("Factura 000-001-01-00000777")

    fireEvent.click(screen.getByRole("button", { name: /descargar pdf/i }))
    await waitFor(() => expect(impresion.descargarTicketPDF).toHaveBeenCalledTimes(1))
    expect(impresion.descargarTicketPDF.mock.calls[0][1]).toBe("Factura-000-001-01-00000777.pdf")

    expect(impresion.printDocumentOnePage).not.toHaveBeenCalled()
    expect(supabase.rpc).not.toHaveBeenCalled()
    expect(supabase.from).not.toHaveBeenCalled()
  })

  it("un clic imprime un solo ejemplar: mientras se prepara el botón queda desactivado", async () => {
    let terminar
    impresion.imprimirTicket.mockImplementationOnce(() => new Promise((listo) => { terminar = listo }))
    abrir(facturaDePrueba())
    const boton = screen.getByRole("button", { name: /imprimir/i })

    fireEvent.click(boton)
    fireEvent.click(boton)
    fireEvent.click(screen.getByRole("button", { name: /preparando/i }))

    expect(impresion.imprimirTicket).toHaveBeenCalledTimes(1)
    expect(screen.getByRole("button", { name: /preparando/i })).toBeDisabled()

    terminar()
    await waitFor(() => expect(screen.getByRole("button", { name: /imprimir/i })).toBeEnabled())
    expect(impresion.imprimirTicket).toHaveBeenCalledTimes(1)
  })

  it("junto a Papel avisa cómo imprimir el ticket, fuera del documento", () => {
    abrir(facturaDePrueba())

    const aviso = screen.getByText("Al imprimir: escala 100 %, sin márgenes y sin encabezados")
    expect(aviso.closest(".tk")).toBeNull()
    expect(aviso.closest(".document-preview-controles")).not.toBeNull()

    fireEvent.change(screen.getByLabelText("Papel"), { target: { value: "carta" } })
    expect(screen.queryByText("Al imprimir: escala 100 %, sin márgenes y sin encabezados")).toBeNull()
  })

  it("el papel elegido se guarda en este dispositivo y vale para la siguiente factura", () => {
    const { unmount } = abrir(facturaDePrueba())

    fireEvent.change(screen.getByLabelText("Papel"), { target: { value: "ticket-58" } })
    expect(document.querySelector(".tk").dataset.anchoDePapel).toBe("58")
    expect(JSON.parse(localStorage.getItem(CLAVE_DEL_PAPEL))).toEqual({ formato: "ticket", ancho: 58 })
    unmount()

    abrir(facturaDePrueba())
    expect(document.querySelector(".tk").dataset.anchoDePapel).toBe("58")
  })

  it("con hoja carta elegida usa la plantilla carta, que también lleva el RTN del emisor", async () => {
    abrir(facturaDePrueba())

    fireEvent.change(screen.getByLabelText("Papel"), { target: { value: "carta" } })

    expect(document.querySelector(".tk")).toBeNull()
    expect(document.querySelector(".document-letter")).not.toBeNull()
    expect(screen.queryByLabelText("Ejemplar")).toBeNull()
    expect(screen.getByText(EMPRESA_FICTICIA.fiscal.rtn)).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: /imprimir/i }))
    await waitFor(() => expect(impresion.printDocumentOnePage).toHaveBeenCalledTimes(1))
    expect(impresion.imprimirTicket).not.toHaveBeenCalled()
  })

  it("el ejemplar del emisor se elige al imprimir y no se guarda", () => {
    const { unmount } = abrir(facturaDePrueba())

    fireEvent.change(screen.getByLabelText("Ejemplar"), { target: { value: "copia" } })
    expect(document.querySelector(".tk").textContent).toContain("COPIA: EMISOR")
    unmount()

    abrir(facturaDePrueba())
    expect(document.querySelector(".tk").textContent).toContain("ORIGINAL: CLIENTE")
  })
})

describe("VentanaDeVenta: documento interno", () => {
  it("sigue en carta aunque este dispositivo use ticket, sin selector de papel", () => {
    localStorage.setItem(CLAVE_DEL_PAPEL, JSON.stringify({ formato: "ticket", ancho: 58 }))
    abrir(documentoInternoDePrueba())

    expect(document.querySelector(".tk")).toBeNull()
    expect(document.querySelector(".document-letter")).not.toBeNull()
    expect(screen.queryByLabelText("Papel")).toBeNull()
  })

  it("no se llama factura ni en el título, ni en la impresión, ni en el archivo", async () => {
    abrir(documentoInternoDePrueba())

    expect(screen.getByRole("dialog", { name: "Documento INT-000045" })).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: /imprimir/i }))
    await waitFor(() => expect(impresion.printDocumentOnePage).toHaveBeenCalledTimes(1))
    expect(impresion.printDocumentOnePage.mock.calls[0][1]).toBe("Documento INT-000045")

    fireEvent.click(screen.getByRole("button", { name: /descargar pdf/i }))
    await waitFor(() => expect(impresion.downloadDocumentPDF).toHaveBeenCalledTimes(1))
    expect(impresion.downloadDocumentPDF.mock.calls[0][1]).toBe("Documento-INT-000045.pdf")
  })

  it("dice que es interno, lleva la ubicación y no lleva datos de factura ni de la empresa", () => {
    abrir(documentoInternoDePrueba())
    const hoja = document.querySelector(".document-letter")
    const texto = hoja.textContent

    expect(texto).toContain("DOCUMENTO INTERNO")
    expect(texto).toContain("Solo para control. No es una factura")
    expect(texto).toContain("Bodega de Prueba")

    for (const prohibido of [
      EMPRESA_FICTICIA.address,
      EMPRESA_FICTICIA.phone,
      EMPRESA_FICTICIA.razonSocial,
      EMPRESA_FICTICIA.correo,
      EMPRESA_FICTICIA.fiscal.rtn,
      EMPRESA_FICTICIA.fiscal.cai,
      "CAI",
      "Rango autorizado",
      "Fecha límite",
      "Conserve esta factura",
      "FACTURA",
    ]) {
      expect(texto).not.toContain(prohibido)
    }
  })

  it("lo decide la venta: un documento interno de la tienda sigue siendo interno", () => {
    abrir(documentoInternoDePrueba({ extra: { ubicacion_id: "tienda" } }))

    expect(document.querySelector(".document-letter").textContent).toContain("DOCUMENTO INTERNO")
    expect(document.querySelector(".tk")).toBeNull()
  })
})
