import { describe, it, expect, vi } from "vitest"
import { screen, fireEvent, within, waitFor } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import Swal from "sweetalert2"

import { AuthProvider } from "../context/AuthContext"
import ProductProvider from "../context/ProductContext"
import ClientsProvider from "../context/ClientsContext"
import QuotesProvider from "../context/QuotesContext"
import { EMPRESA, renderizarPantalla } from "../test/pantallas"
import { agregarProducto as agregar, filaDelCarrito, filasDelCarrito } from "../test/carrito"
import Quotes from "./Quotes"

vi.mock("../lib/supabase", () => ({
  get supabase() {
    return globalThis.__supabaseFalso
  },
  hayConexionConfigurada: true,
}))

/*
  Cotizar: el filtro solo cambia el catálogo a la vista. Lo cotizado no cambia, y al
  vaciar la cotización la búsqueda y los dos filtros vuelven a «Todas».
*/
const PRODUCTOS = [
  { id: "p1", code: "CAR-1", name: "Cargador rápido", category: "Cargador", brandId: "m1", price: 180, stock: 10, minStock: 1 },
  { id: "p2", code: "COB-1", name: "Cobertor iPhone", category: "Cobertor", brandId: "m2", price: 90, stock: 10, minStock: 1 },
]

async function montar() {
  await renderizarPantalla(
    <AuthProvider>
      <ProductProvider>
        <ClientsProvider>
          <QuotesProvider>
            <MemoryRouter initialEntries={["/quotes"]}>
              <Quotes />
            </MemoryRouter>
          </QuotesProvider>
        </ClientsProvider>
      </ProductProvider>
    </AuthProvider>,
    {
      productos: PRODUCTOS,
      tablasExtra: { marcas_producto: [{ id: "m1", empresa_id: EMPRESA, nombre: "Samsung" }, { id: "m2", empresa_id: EMPRESA, nombre: "IPHONE" }] },
      esperar: ["cotizaciones"],
    }
  )

  await screen.findByRole("combobox", { name: "Filtrar por marca" })
}

const categoria = () => screen.getByRole("combobox", { name: "Filtrar por categoría" })
const marca = () => screen.getByRole("combobox", { name: "Filtrar por marca" })
const elegir = (selector, texto) =>
  fireEvent.change(selector, { target: { value: within(selector).getByRole("option", { name: texto }).value } })
const enElCatalogo = () => [...document.querySelectorAll(".quotes-catalogo .picker-item strong")].map((n) => n.textContent.trim())

describe("Cotizar: filtro por categoría y marca", () => {
  it("filtra el catálogo sin tocar lo cotizado", async () => {
    await montar()

    agregar("Cargador rápido")
    const antes = filaDelCarrito("Cargador rápido").textContent

    elegir(categoria(), "Cobertor")
    elegir(marca(), "IPHONE")

    expect(enElCatalogo()).toEqual(["Cobertor iPhone"])
    expect(filasDelCarrito()).toHaveLength(1)
    expect(filaDelCarrito("Cargador rápido").textContent).toBe(antes)
  })

  it("al vaciar la cotización vuelven a «Todas» la búsqueda, la categoría y la marca", async () => {
    await montar()

    agregar("Cargador rápido")
    fireEvent.change(screen.getByPlaceholderText("Buscar producto para cotizar..."), { target: { value: "cob" } })
    elegir(categoria(), "Cobertor")

    Swal.fire.mockResolvedValueOnce({ isConfirmed: true })
    fireEvent.click(screen.getByRole("button", { name: /^vaciar$/i }))

    await waitFor(() => expect(filasDelCarrito()).toHaveLength(0))
    expect(categoria()).toHaveValue("")
    expect(marca()).toHaveValue("")
    expect(screen.getByPlaceholderText("Buscar producto para cotizar...")).toHaveValue("")
    expect(enElCatalogo()).toHaveLength(2)
  })
})
