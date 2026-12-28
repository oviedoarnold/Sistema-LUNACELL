import { describe, it, expect, vi } from "vitest"
import { screen } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"

import { AuthProvider } from "../context/AuthContext"
import ProductProvider from "../context/ProductContext"
import ClientsProvider from "../context/ClientsContext"
import QuotesProvider from "../context/QuotesContext"
import LocationsProvider from "../context/LocationsContext"
import { renderizarPantalla } from "../test/pantallas"
import { agregarProducto as agregar } from "../test/carrito"
import Quotes from "./Quotes"

vi.mock("../lib/supabase", () => ({
  get supabase() {
    return globalThis.__supabaseFalso
  },
  hayConexionConfigurada: true,
}))

/*
  Cotizar en la ubicación cuyos precios incluyen el ISV (0069): el mismo cálculo que
  la venta y la casilla de ISV fija. Datos ficticios.
*/
const PRODUCTOS = [{ id: "p1", code: "A-001", name: "Audífonos de prueba", category: "Audio", price: 299, stock: 10, minStock: 1 }]

const montar = (store) =>
  renderizarPantalla(
    <AuthProvider>
      <LocationsProvider>
        <ProductProvider>
          <ClientsProvider>
            <QuotesProvider>
              <MemoryRouter initialEntries={["/quotes"]}>
                <Quotes />
              </MemoryRouter>
            </QuotesProvider>
          </ClientsProvider>
        </ProductProvider>
      </LocationsProvider>
    </AuthProvider>,
    {
      productos: PRODUCTOS,
      ubicaciones: [store],
      ubicacionOperativa: "store",
      existencias: [{ locationId: "store", productId: "p1", quantity: 10 }],
      esperar: ["cotizaciones", "ubicaciones"],
    }
  )

const totales = () => document.querySelector(".totals")
const fila = (texto) => [...totales().querySelectorAll(".totals-row")].find((f) => f.textContent.includes(texto))
const casilla = () => screen.getByRole("checkbox", { name: /incluir isv/i })

describe("Cotizaciones: los precios incluyen ISV", () => {
  it("en Store con la propiedad: 299.00 cotiza 299.00 (260.00 + 39.00) con el ISV fijo", async () => {
    await montar({ id: "store", name: "Store de prueba", type: "tienda", fiscal: true, pricesIncludeTax: true })

    agregar("Audífonos de prueba")

    expect(fila("Subtotal")).toHaveTextContent("L 260.00")
    expect(fila("ISV")).toHaveTextContent("L 39.00")
    expect(totales().querySelector(".grand")).toHaveTextContent("L 299.00")
    expect(casilla()).toBeChecked()
    expect(casilla()).toBeDisabled()
  })

  it("con la propiedad apagada, como hasta hoy", async () => {
    await montar({ id: "store", name: "Store de prueba", type: "tienda", fiscal: true, pricesIncludeTax: false })

    agregar("Audífonos de prueba")

    expect(totales().querySelector(".grand")).toHaveTextContent("L 343.85")
    expect(casilla()).toBeEnabled()
  })
})
