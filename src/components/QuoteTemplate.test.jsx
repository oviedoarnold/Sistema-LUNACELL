import { describe, it, expect } from "vitest"
import { render } from "@testing-library/react"

import QuoteTemplate from "./QuoteTemplate"

/*
  La cotización lleva en el encabezado el mismo emblema oficial que la
  factura y el Sidebar. Su número, su título y sus datos no cambian.
*/
const COTIZACION = {
  quoteNumber: "COT-000009",
  clientName: "Cliente de prueba",
  items: [{ name: "Cargador", quantity: 1, price: 100, subtotal: 100 }],
  subtotal: 100,
  tax: 15,
  taxRate: 15,
  total: 115,
  company: { name: "LUNACELL", address: "", currency: "L" },
}

describe("Cotización: logo oficial en el encabezado", () => {
  it("muestra el emblema del Sidebar con su título y su número", () => {
    const { container } = render(<QuoteTemplate quote={COTIZACION} />)

    const logo = container.querySelector(".inv-header img")

    expect(logo).toHaveAttribute("src", "/brand/lunacell-emblema.png")
    expect(logo).toHaveAttribute("alt", "LunaCell & Asociados")
    expect(container.querySelector(".inv-doc-label")).toHaveTextContent("COTIZACIÓN")
    expect(container.querySelector(".inv-doc-num")).toHaveTextContent("COT-000009")
    expect(container.querySelector(".inv-company-name")).toHaveTextContent("LUNACELL")
    expect(container.textContent).not.toContain("📱")
  })
})
