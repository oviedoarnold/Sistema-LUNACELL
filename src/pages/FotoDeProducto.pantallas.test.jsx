import { describe, it, expect, vi } from "vitest"
import { screen, fireEvent, within } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"

import { AuthProvider } from "../context/AuthContext"
import ProductProvider from "../context/ProductContext"
import ClientsProvider from "../context/ClientsContext"
import SalesProvider from "../context/SalesContext"
import LocationsProvider from "../context/LocationsContext"
import { EMPRESA, renderizarPantalla } from "../test/pantallas"
import { agregarProducto, filaDelCarrito, filasDelCarrito, paso } from "../test/carrito"
import POS from "./POS"
import Transfers from "./Transfers"
import Products from "./Products"

vi.mock("../lib/supabase", () => ({
  get supabase() {
    return globalThis.__supabaseFalso
  },
  hayConexionConfigurada: true,
}))

/*
  La foto en grande en las pantallas reales: Facturar, Nuevo traslado (que ya
  es una ventana) e Inventario con su formulario. Abrirla y cerrarla no
  cambia el carrito, los filtros, la búsqueda ni lo escrito.
*/
const FOTO_CARGADOR = "https://ejemplo.test/cargador.png"
const FOTO_COBERTOR = "https://ejemplo.test/cobertor.png"

const PRODUCTOS = [
  { id: "p1", code: "CAR-1", name: "Cargador rápido", category: "Cargador", brandId: "m1", price: 180, stock: 10, minStock: 1, imageUrl: FOTO_CARGADOR },
  { id: "p2", code: "COB-1", name: "Cobertor iPhone", category: "Cobertor", brandId: "m2", price: 90, stock: 10, minStock: 1, imageUrl: FOTO_COBERTOR },
  { id: "p3", code: "COB-2", name: "Cobertor Samsung", category: "Cobertor", brandId: "m1", price: 95, stock: 10, minStock: 1 },
]

const MARCAS = [
  { id: "m1", empresa_id: EMPRESA, nombre: "Samsung" },
  { id: "m2", empresa_id: EMPRESA, nombre: "IPHONE" },
]

const foto = (nombre) => screen.queryByRole("dialog", { name: nombre })
const verFoto = (nombre, cual = 0) => fireEvent.click(screen.getAllByRole("button", { name: `Ver foto de ${nombre}` })[cual])
const escape = () => fireEvent.keyDown(document, { key: "Escape" })
const elegir = (nombre, texto) => {
  const selector = screen.getByRole("combobox", { name: nombre })
  fireEvent.change(selector, { target: { value: within(selector).getByRole("option", { name: texto }).value } })
}

describe("Facturar: ver la foto en grande", () => {
  async function montar() {
    await renderizarPantalla(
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
        ubicaciones: [{ id: "store", name: "Lunacell Store", type: "tienda" }],
        existencias: PRODUCTOS.map((p) => ({ locationId: "store", productId: p.id, quantity: p.stock })),
        ubicacionOperativa: "store",
        tablasExtra: { marcas_producto: MARCAS },
        esperar: ["ventas"],
      }
    )

    await screen.findByRole("combobox", { name: "Filtrar por marca" })
  }

  it("muestra la foto con nombre y código; cerrarla deja carrito, filtro y búsqueda iguales", async () => {
    await montar()

    agregarProducto("Cargador rápido")
    paso("Cargador rápido", "+")
    const antes = filaDelCarrito("Cargador rápido").textContent
    elegir("Filtrar por categoría", "Cobertor")
    const buscador = screen.getByPlaceholderText("Buscar producto para agregar...")
    fireEvent.change(buscador, { target: { value: "iph" } })

    verFoto("Cobertor iPhone")

    const dialogo = foto("Cobertor iPhone")
    expect(within(dialogo).getByText("Código: COB-1")).toBeInTheDocument()
    expect(within(dialogo).getByRole("img")).toHaveAttribute("src", FOTO_COBERTOR)

    escape()

    expect(foto("Cobertor iPhone")).not.toBeInTheDocument()
    expect(filasDelCarrito()).toHaveLength(1)
    expect(filaDelCarrito("Cargador rápido").textContent).toBe(antes)
    expect(screen.getByRole("combobox", { name: "Filtrar por categoría" })).toHaveDisplayValue("Cobertor")
    expect(buscador).toHaveValue("iph")
  })

  it("tocar la foto no agrega el producto", async () => {
    await montar()

    verFoto("Cobertor iPhone")
    fireEvent.click(within(foto("Cobertor iPhone")).getByRole("img"))
    fireEvent.click(within(foto("Cobertor iPhone")).getByRole("button", { name: "Cerrar" }))

    expect(filasDelCarrito()).toHaveLength(0)
  })

  it("el producto sin foto muestra la inicial y no se puede tocar", async () => {
    await montar()

    expect(screen.queryByRole("button", { name: "Ver foto de Cobertor Samsung" })).toBeNull()
  })
})

describe("Nuevo traslado: la foto encima de la ventana", () => {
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
        ubicaciones: [
          { id: "bodega", name: "Lunacell Bodega", type: "bodega" },
          { id: "store", name: "Lunacell Store", type: "tienda" },
        ],
        existencias: PRODUCTOS.map((p) => ({ locationId: "bodega", productId: p.id, quantity: 5 })),
        tablasExtra: { marcas_producto: MARCAS },
        esperar: ["productos_con_stock", "ubicaciones", "existencias_por_ubicacion", "traslados"],
      }
    )

    fireEvent.click(screen.getByRole("button", { name: /^nuevo traslado$/i }))
    fireEvent.change(screen.getByLabelText(/^origen$/i), { target: { value: "bodega" } })
    await screen.findByRole("combobox", { name: "Filtrar por marca" })
  }

  const carrito = () => {
    const lista = screen.queryByRole("list", { name: "Productos del traslado" })
    return lista ? within(lista).getAllByRole("listitem").map((li) => li.textContent) : []
  }

  it("Escape y tocar fuera cierran solo la foto: el traslado sigue con lo elegido y lo escrito", async () => {
    await montar()

    fireEvent.click(screen.getByRole("button", { name: "Agregar Cargador rápido" }))
    fireEvent.change(screen.getByLabelText(/observación/i), { target: { value: "Para la feria" } })
    const antes = carrito()

    // La del catálogo y la del carrito.
    verFoto("Cargador rápido", 0)
    expect(within(foto("Cargador rápido")).getByText("Código: CAR-1")).toBeInTheDocument()
    escape()

    verFoto("Cargador rápido", 1)
    fireEvent.mouseDown(foto("Cargador rápido").parentElement)

    expect(foto("Cargador rápido")).not.toBeInTheDocument()
    expect(screen.getByRole("dialog", { name: "Nuevo traslado" })).toBeInTheDocument()
    expect(carrito()).toEqual(antes)
    expect(screen.getByLabelText(/observación/i)).toHaveValue("Para la feria")
    expect(screen.getByLabelText(/^origen$/i)).toHaveValue("bodega")
  })
})

describe("Inventario: la foto en la tabla y en el formulario", () => {
  async function montar() {
    await renderizarPantalla(
      <AuthProvider>
        <ProductProvider>
          <LocationsProvider>
            <Products />
          </LocationsProvider>
        </ProductProvider>
      </AuthProvider>,
      {
        productos: PRODUCTOS,
        ubicaciones: [{ id: "bodega", name: "Lunacell Bodega", type: "bodega" }],
        existencias: PRODUCTOS.map((p) => ({ locationId: "bodega", productId: p.id, quantity: 5 })),
        ubicacionOperativa: "bodega",
        tablasExtra: { marcas_producto: MARCAS },
        esperar: ["productos_con_stock", "ubicaciones", "existencias_por_ubicacion"],
      }
    )
  }

  it("la miniatura de la tabla abre la foto con el código", async () => {
    await montar()

    fireEvent.click(await screen.findByRole("button", { name: "Ver foto de Cargador rápido" }))

    expect(within(foto("Cargador rápido")).getByText("Código: CAR-1")).toBeInTheDocument()
  })

  it("en el formulario, cerrar la foto no cierra el formulario ni pierde lo escrito", async () => {
    await montar()

    fireEvent.click(await screen.findByRole("button", { name: "Editar Cargador rápido" }))
    const formulario = screen.getByRole("dialog", { name: "Editar producto" })
    const nombre = within(formulario).getByDisplayValue("Cargador rápido")
    fireEvent.change(nombre, { target: { value: "Cargador rápido 20 W" } })

    fireEvent.click(within(formulario).getByRole("button", { name: "Ver foto de Cargador rápido 20 W" }))
    expect(foto("Cargador rápido 20 W")).toBeInTheDocument()
    escape()

    expect(foto("Cargador rápido 20 W")).not.toBeInTheDocument()
    expect(screen.getByRole("dialog", { name: "Editar producto" })).toBeInTheDocument()
    expect(nombre).toHaveValue("Cargador rápido 20 W")
  })
})
