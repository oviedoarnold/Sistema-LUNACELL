import { describe, it, expect, vi } from "vitest"
import { screen, fireEvent, within } from "@testing-library/react"

import { AuthProvider } from "../context/AuthContext"
import ProductProvider from "../context/ProductContext"
import LocationsProvider from "../context/LocationsContext"
import { EMPRESA, renderizarPantalla } from "../test/pantallas"
import Transfers from "./Transfers"

vi.mock("../lib/supabase", () => ({
  get supabase() {
    return globalThis.__supabaseFalso
  },
  hayConexionConfigurada: true,
}))

/*
  Nuevo traslado: categoría (del catálogo) y marca (0071) sobre lo que hay en el
  origen. El teclado sigue igual y al cambiar de filtro el resaltado vuelve al
  primero. Lo que ya está en el traslado no cambia.
*/
const PRODUCTOS = [
  { id: "p1", code: "CAR-1", name: "Cargador", category: "Cargador", brandId: "m1", price: 120, stock: 0, minStock: 1 },
  { id: "p2", code: "COB-1", name: "Cobertor A", category: "Cobertor", brandId: "m1", price: 90, stock: 0, minStock: 1 },
  { id: "p3", code: "COB-2", name: "Cobertor B", category: "Cobertor", brandId: "m2", price: 95, stock: 0, minStock: 1 },
]

const UBICACIONES = [
  { id: "bodega", name: "Lunacell Bodega", type: "bodega" },
  { id: "store", name: "Lunacell Store", type: "tienda" },
]

const EXISTENCIAS = PRODUCTOS.map((p) => ({ locationId: "bodega", productId: p.id, quantity: 5 }))

async function montar() {
  await renderizarPantalla(
    <AuthProvider>
      <ProductProvider>
        <LocationsProvider>
          <Transfers />
        </LocationsProvider>
      </ProductProvider>
    </AuthProvider>,
    {
      productos: PRODUCTOS,
      ubicaciones: UBICACIONES,
      existencias: EXISTENCIAS,
      tablasExtra: { marcas_producto: [{ id: "m1", empresa_id: EMPRESA, nombre: "Samsung" }, { id: "m2", empresa_id: EMPRESA, nombre: "DADU" }] },
      esperar: ["productos_con_stock", "ubicaciones", "existencias_por_ubicacion", "traslados"],
    }
  )

  fireEvent.click(screen.getByRole("button", { name: /^nuevo traslado$/i }))
  fireEvent.change(screen.getByLabelText(/^origen$/i), { target: { value: "bodega" } })
  await screen.findByRole("combobox", { name: "Filtrar por marca" })
}

const elegir = (nombre, texto) => {
  const selector = screen.getByRole("combobox", { name: nombre })
  fireEvent.change(selector, { target: { value: within(selector).getByRole("option", { name: texto }).value } })
}
const resultados = () =>
  within(screen.getByRole("list", { name: /productos disponibles en/i }))
    .getAllByRole("listitem")
    .map((li) => li.querySelector("strong").textContent)
const resaltado = () => document.querySelector(".traslado-catalogo .is-resaltado strong")?.textContent
const carrito = () => {
  const lista = screen.queryByRole("list", { name: "Productos del traslado" })
  return lista ? within(lista).getAllByRole("listitem").map((li) => li.querySelector("strong").textContent) : []
}
const buscador = () => screen.getByRole("searchbox", { name: "Buscar producto por nombre o código" })

describe("Nuevo traslado: filtro por categoría y marca", () => {
  it("filtra lo del origen; las flechas y Enter siguen funcionando sobre lo filtrado", async () => {
    await montar()

    elegir("Filtrar por categoría", "Cobertor")
    expect(resultados()).toEqual(["Cobertor A", "Cobertor B"])

    buscador().focus()
    fireEvent.keyDown(buscador(), { key: "ArrowDown" })
    expect(resaltado()).toBe("Cobertor B")

    fireEvent.keyDown(buscador(), { key: "Enter" })
    expect(carrito()).toEqual(["Cobertor B"])
  })

  it("al cambiar de categoría o de marca el resaltado vuelve al primero, y el traslado no cambia", async () => {
    await montar()

    fireEvent.click(screen.getByRole("button", { name: "Agregar Cargador" }))

    buscador().focus()
    fireEvent.keyDown(buscador(), { key: "ArrowDown" })
    fireEvent.keyDown(buscador(), { key: "ArrowDown" })
    expect(resaltado()).toBe("Cobertor B")

    elegir("Filtrar por categoría", "Cobertor")
    expect(resaltado()).toBe("Cobertor A")

    fireEvent.keyDown(buscador(), { key: "ArrowDown" })
    elegir("Filtrar por marca", "DADU")
    expect(resultados()).toEqual(["Cobertor B"])
    expect(resaltado()).toBe("Cobertor B")

    expect(carrito()).toEqual(["Cargador"])
  })
})
