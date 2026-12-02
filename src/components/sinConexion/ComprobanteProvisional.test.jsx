import { describe, it, expect } from "vitest"
import { render, screen } from "@testing-library/react"

import ComprobanteProvisional from "./ComprobanteProvisional"

/*
  El comprobante de una venta sin conexión lleva el emblema oficial, el
  mismo de la factura y el Sidebar, y sigue diciendo con claridad que no es
  una factura.
*/
const VENTA = {
  numeroProvisional: "PROV-AB12-000001",
  registradaEn: "2026-12-01T20:00:00.000Z",
  formaPago: "contado",
  estado: "pendiente",
  tasaIsv: 0,
  renglones: [{ productoId: "p1", nombre: "Cargador", codigo: "C1", cantidad: 1, precio: 100 }],
  cobros: [],
}

describe("Comprobante provisional: logo oficial", () => {
  it("muestra el emblema del Sidebar y conserva el aviso y el número provisional", () => {
    const { container } = render(<ComprobanteProvisional venta={VENTA} empresa={{ nombre: "LUNACELL" }} />)

    const logo = container.querySelector(".inv-header img")

    expect(logo).toHaveAttribute("src", "/brand/lunacell-emblema.png")
    expect(logo).toHaveAttribute("alt", "LunaCell & Asociados")
    expect(screen.getByText("COMPROBANTE PROVISIONAL")).toBeInTheDocument()
    expect(screen.getAllByText("PROV-AB12-000001").length).toBeGreaterThan(0)
    expect(screen.getByText(/no es una factura\./i)).toBeInTheDocument()
    expect(container.textContent).not.toContain("📱")
  })
})
