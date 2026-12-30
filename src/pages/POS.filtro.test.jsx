import { describe, it, expect, vi } from "vitest"
import { screen, fireEvent, within, waitFor } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import Swal from "sweetalert2"

import { AuthProvider } from "../context/AuthContext"
import ProductProvider from "../context/ProductContext"
import ClientsProvider from "../context/ClientsContext"
import SalesProvider from "../context/SalesContext"
import LocationsProvider from "../context/LocationsContext"
import { EMPRESA, renderizarPantalla } from "../test/pantallas"
import { agregarProducto as agregar, filaDelCarrito, filasDelCarrito, paso } from "../test/carrito"
import POS from "./POS"

vi.mock("../lib/supabase", () => ({
  get supabase() {
    return globalThis.__supabaseFalso
  },
  hayConexionConfigurada: true,
}))

/*
  Facturar: el filtro por categoría y marca solo cambia lo que se ve. Los cargadores
  del carrito siguen ahí, con su cantidad y su precio, aunque se elija «Cobertor».
  Donde se limpia la búsqueda (vaciar la venta), los dos filtros vuelven a «Todas».
*/
const PRODUCTOS = [
  { id: "p1", code: "CAR-1", name: "Cargador rápido", category: "Cargador", brandId: "m1", price: 180, stock: 10, minStock: 1 },
  { id: "p2", code: "COB-1", name: "Cobertor iPhone", category: "Cobertor", brandId: "m2", price: 90, stock: 10, minStock: 1 },
  { id: "p3", code: "COB-2", name: "Cobertor Samsung", category: "Cobertor", brandId: "m1", price: 95, stock: 10, minStock: 1 },
]

const MARCAS = [
  { id: "m1", empresa_id: EMPRESA, nombre: "Samsung" },
  { id: "m2", empresa_id: EMPRESA, nombre: "IPHONE" },
]

const BODEGA = { id: "bodega", name: "Lunacell Store", type: "tienda" }

async function montar() {
  const resultado = await renderizarPantalla(
    <AuthProvider>
      <ProductProvider>
        <ClientsProvider>
          <LocationsProvider>
            <SalesProvider>
              <MemoryRouter initialEntries={["/pos"]}>
                <POS />
              </MemoryRouter>
            </SalesProvider>
          </LocationsProvider>
        </ClientsProvider>
      </ProductProvider>
    </AuthProvider>,
    {
      productos: PRODUCTOS,
      ubicaciones: [BODEGA],
      existencias: PRODUCTOS.map((p) => ({ locationId: "bodega", productId: p.id, quantity: p.stock })),
      ubicacionOperativa: "bodega",
      tablasExtra: { marcas_producto: MARCAS },
      esperar: ["ventas"],
    }
  )

  await screen.findByRole("combobox", { name: "Filtrar por marca" })

  return resultado
}

const categoria = () => screen.getByRole("combobox", { name: "Filtrar por categoría" })
const marca = () => screen.getByRole("combobox", { name: "Filtrar por marca" })
const elegir = (selector, texto) =>
  fireEvent.change(selector, { target: { value: within(selector).getByRole("option", { name: texto }).value } })
const enElCatalogo = () => [...document.querySelectorAll(".pos-catalogo .picker-item .info strong")].map((n) => n.textContent)
const buscar = (texto) => fireEvent.change(screen.getByPlaceholderText("Buscar producto para agregar..."), { target: { value: texto } })

describe("Facturar: filtro por categoría y marca", () => {
  it("2 cargadores en el carrito y se elige «Cobertor»: la lista muestra cobertores y el carrito no cambia", async () => {
    await montar()

    agregar("Cargador rápido")
    paso("Cargador rápido", "+")
    const antes = filaDelCarrito("Cargador rápido").textContent

    elegir(categoria(), "Cobertor")

    expect(enElCatalogo()).toEqual(["Cobertor iPhone", "Cobertor Samsung"])
    expect(filasDelCarrito()).toHaveLength(1)
    expect(filaDelCarrito("Cargador rápido").textContent).toBe(antes)
    // 2 × L 180.00: la misma cantidad y el mismo precio.
    expect(within(filaDelCarrito("Cargador rápido")).getByText("L 360.00")).toBeInTheDocument()
  })

  it("categoría, marca y texto se combinan; las marcas son las de la categoría", async () => {
    await montar()

    elegir(categoria(), "Cobertor")
    expect(within(marca()).getAllByRole("option").map((o) => o.textContent)).toEqual(["Todas las marcas", "IPHONE", "Samsung"])

    elegir(marca(), "Samsung")
    expect(enElCatalogo()).toEqual(["Cobertor Samsung"])

    buscar("iphone")
    expect(enElCatalogo()).toEqual([])
    expect(screen.getByText("Ningún producto coincide con «iphone» en la categoría «Cobertor» y la marca «Samsung».")).toBeInTheDocument()
  })

  it("al vaciar la venta vuelven a «Todas» la búsqueda, la categoría y la marca", async () => {
    await montar()

    agregar("Cargador rápido")
    buscar("cob")
    elegir(categoria(), "Cobertor")
    elegir(marca(), "IPHONE")

    Swal.fire.mockResolvedValueOnce({ isConfirmed: true })
    fireEvent.click(screen.getByRole("button", { name: "Vaciar venta" }))

    await waitFor(() => expect(filasDelCarrito()).toHaveLength(0))
    expect(categoria()).toHaveValue("")
    expect(marca()).toHaveValue("")
    expect(screen.getByPlaceholderText("Buscar producto para agregar...")).toHaveValue("")
    expect(enElCatalogo()).toHaveLength(3)
  })
})
