import { describe, it, expect, vi } from "vitest"
import { screen, fireEvent, within, waitFor } from "@testing-library/react"

import { AuthProvider } from "../context/AuthContext"
import ProductProvider from "../context/ProductContext"
import LocationsProvider from "../context/LocationsContext"
import { EMPRESA, renderizarPantalla } from "../test/pantallas"
import Products from "./Products"

vi.mock("../lib/supabase", () => ({
  get supabase() {
    return globalThis.__supabaseFalso
  },
  hayConexionConfigurada: true,
}))

/*
  Filtro por categoría y marca en Inventario (/products). Solo cambia lo que se ve:
  las alertas de stock bajo siguen con todos los productos.
*/
const PRODUCTOS = [
  { id: "p1", code: "CAR-1", name: "Cargador rápido", category: "Cargador", brandId: "m1", price: 180, stock: 20, minStock: 5 },
  { id: "p2", code: "CAR-2", name: "Cargador carro", category: "Cargador", brandId: "m2", price: 250, stock: 2, minStock: 5 },
  { id: "p3", code: "COB-1", name: "Cobertor iPhone", category: "Cobertor", brandId: "m1", price: 90, stock: 1, minStock: 5 },
  { id: "p4", code: "AUD-1", name: "Audífonos", category: "", price: 300, stock: 8, minStock: 1 },
  { id: "p5", code: "COB-2", name: "Cobertor viejo", category: "Cobertor", brandId: "m3", price: 50, stock: 4, minStock: 1 },
]

const MARCAS = [
  { id: "m1", empresa_id: EMPRESA, nombre: "Samsung", abreviatura: "SAM", activa: true },
  { id: "m2", empresa_id: EMPRESA, nombre: "DADU", abreviatura: "DAD", activa: true },
  // Desactivada, pero con productos: sigue apareciendo.
  { id: "m3", empresa_id: EMPRESA, nombre: "Marca vieja", abreviatura: "VIE", activa: false },
]

const BODEGA = { id: "bodega", name: "Lunacell Bodega", type: "bodega" }

const EXISTENCIAS = PRODUCTOS.map((p) => ({ locationId: "bodega", productId: p.id, quantity: p.stock }))

async function montar({ marcas = MARCAS, fallarEn } = {}) {
  const resultado = await renderizarPantalla(
    <AuthProvider>
      <ProductProvider>
        <LocationsProvider>
          <Products />
        </LocationsProvider>
      </ProductProvider>
    </AuthProvider>,
    {
      productos: PRODUCTOS,
      ubicaciones: [BODEGA],
      existencias: EXISTENCIAS,
      ubicacionOperativa: "bodega",
      tablasExtra: marcas ? { marcas_producto: marcas } : {},
      fallarEn,
      esperar: ["productos_con_stock", "ubicaciones", "existencias_por_ubicacion"],
    }
  )

  if (marcas && !fallarEn) await screen.findByRole("combobox", { name: "Filtrar por marca" })

  return resultado
}

const categoria = () => screen.getByRole("combobox", { name: "Filtrar por categoría" })
const marca = () => screen.queryByRole("combobox", { name: "Filtrar por marca" })
const elegir = (selector, texto) => {
  const opcion = within(selector).getByRole("option", { name: texto })
  fireEvent.change(selector, { target: { value: opcion.value } })
}
const buscar = (texto) => fireEvent.change(screen.getByPlaceholderText(/buscar producto/i), { target: { value: texto } })
const filas = () => within(screen.getByRole("table")).queryAllByRole("row").slice(1)
const nombres = () => filas().map((f) => f.querySelector(".product-name")?.textContent)
const opciones = (selector) => within(selector).getAllByRole("option").map((o) => o.textContent)

describe("Inventario: filtro por categoría y marca", () => {
  it("ofrece las categorías y marcas de los productos, con «Sin categoría» al final y la marca desactivada que tiene productos", async () => {
    await montar()

    expect(opciones(categoria())).toEqual(["Todas las categorías", "Cargador", "Cobertor", "Sin categoría"])
    expect(opciones(marca())).toEqual(["Todas las marcas", "DADU", "Marca vieja", "Samsung", "Sin marca"])
  })

  it("solo categoría, solo texto, los dos juntos y volver a «Todas»", async () => {
    await montar()

    elegir(categoria(), "Cobertor")
    expect(nombres()).toEqual(["Cobertor iPhone", "Cobertor viejo"])

    elegir(categoria(), "Todas las categorías")
    buscar("cargador")
    expect(nombres()).toEqual(["Cargador carro", "Cargador rápido"])

    elegir(categoria(), "Cargador")
    elegir(marca(), "DADU")
    expect(nombres()).toEqual(["Cargador carro"])

    elegir(categoria(), "Todas las categorías")
    elegir(marca(), "Todas las marcas")
    buscar("")
    expect(nombres()).toHaveLength(5)
  })

  it("las marcas son las de la categoría elegida; si la marca deja de estar, vuelve a «Todas las marcas»", async () => {
    await montar()

    elegir(marca(), "DADU")
    expect(nombres()).toEqual(["Cargador carro"])

    elegir(categoria(), "Cobertor")
    expect(opciones(marca())).toEqual(["Todas las marcas", "Marca vieja", "Samsung"])
    expect(marca()).toHaveValue("")
    expect(nombres()).toEqual(["Cobertor iPhone", "Cobertor viejo"])
  })

  it("producto sin categoría y sin marca: sus opciones lo encuentran", async () => {
    await montar()

    elegir(categoria(), "Sin categoría")
    expect(nombres()).toEqual(["Audífonos"])

    elegir(categoria(), "Todas las categorías")
    elegir(marca(), "Sin marca")
    expect(nombres()).toEqual(["Audífonos"])
  })

  it("sin resultados, el mensaje nombra el texto, la categoría y la marca", async () => {
    await montar()

    elegir(categoria(), "Cobertor")
    elegir(marca(), "Samsung")
    buscar("carro")

    expect(nombres()).toEqual([])
    expect(screen.getByText("Ningún producto coincide con «carro» en la categoría «Cobertor» y la marca «Samsung».")).toBeInTheDocument()
  })

  it("las alertas de stock bajo siguen mostrando todos los productos con un filtro puesto", async () => {
    await montar()

    const alerta = () => screen.getByText(/con stock bajo/).closest(".alert-banner")
    const antes = alerta().textContent

    elegir(categoria(), "Sin categoría")
    buscar("audí")

    expect(alerta().textContent).toBe(antes)
    expect(within(alerta()).getByText(/Cargador carro/)).toBeInTheDocument()
    expect(within(alerta()).getByText(/Cobertor iPhone/)).toBeInTheDocument()
  })

  it("sin la 0071 (o si fallan las marcas) no hay selector de marca y lo demás funciona", async () => {
    await montar({ marcas: null })

    expect(marca()).toBeNull()
    elegir(categoria(), "Cargador")
    expect(nombres()).toEqual(["Cargador carro", "Cargador rápido"])
  })

  it("si la consulta de marcas falla, igual: solo se oculta ese selector", async () => {
    await montar({ fallarEn: { marcas_para_buscar_productos: { rpc: { message: "caída" } } } })

    await waitFor(() => expect(globalThis.__supabaseFalso.rpc).toHaveBeenCalledWith("marcas_para_buscar_productos"))
    expect(marca()).toBeNull()
    expect(nombres()).toHaveLength(5)
  })
})
