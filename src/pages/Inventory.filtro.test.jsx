import { describe, it, expect, vi } from "vitest"
import { screen, fireEvent, within } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"

import { AuthProvider } from "../context/AuthContext"
import ProductProvider from "../context/ProductContext"
import { EMPRESA, renderizarPantalla } from "../test/pantallas"
import Inventory from "./Inventory"

vi.mock("../lib/supabase", () => ({
  get supabase() {
    return globalThis.__supabaseFalso
  },
  hayConexionConfigurada: true,
}))

/*
  Existencias por ubicación: la vista no trae categoría ni marca, así que salen de
  los productos que la app ya cargó (ProductContext). Sin ellos, la lista sigue
  completa y los selectores quedan desactivados.
*/
const UBICACIONES = [
  { id: "u-bodega", name: "Lunacell Bodega", type: "bodega" },
  { id: "u-c1", name: "Camión 01", type: "camion" },
]

const PRODUCTOS = [
  { id: "p-cargador", code: "CAR-1", name: "Cargador", category: "Cargador", brandId: "m1", price: 120, stock: 0, minStock: 1 },
  { id: "p-cobertor", code: "COB-1", name: "Cobertor", category: "Cobertor", brandId: "m2", price: 90, stock: 0, minStock: 1 },
  { id: "p-cable", code: "CAB-1", name: "Cable", category: "", price: 50, stock: 0, minStock: 1 },
]

const EXISTENCIAS = [
  { locationId: "u-bodega", productId: "p-cargador", quantity: 15 },
  { locationId: "u-c1", productId: "p-cobertor", quantity: 3 },
  { locationId: "u-bodega", productId: "p-cable", quantity: 7 },
]

const MARCAS = [
  { id: "m1", empresa_id: EMPRESA, nombre: "Samsung" },
  { id: "m2", empresa_id: EMPRESA, nombre: "DADU" },
]

function montar(datos = {}) {
  return renderizarPantalla(
    <AuthProvider>
      <ProductProvider>
        <MemoryRouter>
          <Inventory />
        </MemoryRouter>
      </ProductProvider>
    </AuthProvider>,
    {
      productos: PRODUCTOS,
      ubicaciones: UBICACIONES,
      existencias: EXISTENCIAS,
      tablasExtra: { marcas_producto: MARCAS },
      esperar: ["existencias_por_ubicacion", "productos_con_stock"],
      ...datos,
    }
  )
}

const categoria = () => screen.getByRole("combobox", { name: "Filtrar por categoría" })
const marca = () => screen.queryByRole("combobox", { name: "Filtrar por marca" })
const elegir = (selector, texto) => fireEvent.change(selector, { target: { value: within(selector).getByRole("option", { name: texto }).value } })
const visibles = () => ["Cargador", "Cobertor", "Cable"].filter((n) => screen.queryByRole("rowheader", { name: n }) || screen.queryByText(n, { selector: "td *, td, th *" }))

describe("Existencias: filtro por categoría y marca", () => {
  it("filtra por la categoría y la marca de los productos cargados, combinadas con el texto", async () => {
    await montar()
    await screen.findByRole("combobox", { name: "Filtrar por marca" })

    elegir(categoria(), "Cargador")
    expect(visibles()).toEqual(["Cargador"])

    elegir(categoria(), "Todas las categorías")
    elegir(marca(), "DADU")
    expect(visibles()).toEqual(["Cobertor"])

    elegir(marca(), "Todas las marcas")
    elegir(categoria(), "Sin categoría")
    expect(visibles()).toEqual(["Cable"])

    fireEvent.change(screen.getByPlaceholderText(/buscar/i), { target: { value: "car" } })
    expect(visibles()).toEqual([])
    expect(screen.getByText("Ningún producto coincide con «car» en la categoría «Sin categoría».")).toBeInTheDocument()
  })

  it("si los productos no cargan, la lista sigue completa y los selectores quedan desactivados", async () => {
    await montar({ fallarEn: { productos_con_stock: { message: "caída" } } })

    expect(categoria()).toBeDisabled()
    expect(marca() === null || marca().disabled).toBe(true)
    expect(visibles()).toEqual(["Cargador", "Cobertor", "Cable"])
  })
})
