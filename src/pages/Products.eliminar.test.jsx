import { describe, it, expect, vi, beforeEach } from "vitest"
import { screen, fireEvent, waitFor } from "@testing-library/react"
import Swal from "sweetalert2"

import { AuthProvider } from "../context/AuthContext"
import ProductProvider from "../context/ProductContext"
import LocationsProvider from "../context/LocationsContext"
import { renderizarPantalla } from "../test/pantallas"
import Products from "./Products"

vi.mock("../lib/supabase", () => ({
  get supabase() {
    return globalThis.__supabaseFalso
  },
  hayConexionConfigurada: true,
}))

/*
  El permiso «Eliminar productos» (0072). Que la base rechace con 42501 la
  baja sin el permiso se prueba contra PostgreSQL real en
  pruebas-sql/cancelar-traslados-y-permiso-eliminar.test.mjs; aquí, que el
  botón solo aparezca con el permiso, que editar siga igual y que la
  confirmación diga el nombre, el código y la existencia que queda.
*/

const PRODUCTOS = [
  { id: "p1", code: "M-001", name: "Martillo de uña", category: "Herramientas", price: 180, costPrice: 120, stock: 20, minStock: 5, supplierId: "" },
  { id: "p3", code: "P-001", name: "Brocha 3 pulgadas", category: "Pinturas", price: 45, costPrice: 26, stock: 0, minStock: 5, supplierId: "" },
]

const BODEGA = { id: "bodega", name: "Lunacell Bodega", type: "bodega" }

function renderProducts(extra = {}) {
  return renderizarPantalla(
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
      existencias: [{ locationId: "bodega", productId: "p1", quantity: 20 }],
      ubicacionOperativa: "bodega",
      esperar: ["productos_con_stock", "ubicaciones", "existencias_por_ubicacion"],
      ...extra,
    }
  )
}

const VENDEDOR_SIN_PERMISO = { rolDelUsuario: "vendedor", permisosDelUsuario: ["products", "inventory-own"] }
const VENDEDOR_CON_PERMISO = { rolDelUsuario: "vendedor", permisosDelUsuario: ["products", "products-delete", "inventory-own"] }

beforeEach(() => {
  Swal.fire.mockClear()
})

describe("Products: permiso para eliminar", () => {
  it("con Inventario pero sin «Eliminar productos» no hay papelera y editar sigue", async () => {
    await renderProducts(VENDEDOR_SIN_PERMISO)

    expect(await screen.findByRole("button", { name: "Editar Martillo de uña" })).toBeEnabled()
    expect(screen.queryByRole("button", { name: "Eliminar Martillo de uña" })).toBeNull()
  })

  it("con el permiso aparece la papelera", async () => {
    await renderProducts(VENDEDOR_CON_PERMISO)

    expect(await screen.findByRole("button", { name: "Eliminar Martillo de uña" })).toBeEnabled()
  })

  it("el administrador ve la papelera sin filas de permiso", async () => {
    await renderProducts()

    expect(await screen.findByRole("button", { name: "Eliminar Martillo de uña" })).toBeEnabled()
  })

  it("la confirmación muestra nombre, código y advierte la existencia que queda", async () => {
    const { falso } = await renderProducts(VENDEDOR_CON_PERMISO)

    Swal.fire.mockResolvedValueOnce({ isConfirmed: true })
    fireEvent.click(await screen.findByRole("button", { name: "Eliminar Martillo de uña" }))

    await waitFor(() => expect(Swal.fire.mock.calls.find(([o]) => o?.icon === "success")).toBeTruthy())
    const pregunta = Swal.fire.mock.calls[0][0]
    expect(pregunta.icon).toBe("warning")
    expect(pregunta.text).toMatch(/^Martillo de uña · código M-001\. Todavía quedan 20 u\./)
    expect(pregunta.text).toMatch(/Ya no se podrá vender ni trasladar/)
    expect(falso.datos.productos.find((p) => p.id === "p1").activo).toBe(false)
  })

  it("sin existencia la confirmación lo dice y no advierte", async () => {
    await renderProducts()

    fireEvent.click(await screen.findByRole("button", { name: "Eliminar Brocha 3 pulgadas" }))

    await waitFor(() => expect(Swal.fire).toHaveBeenCalled())
    expect(Swal.fire.mock.calls[0][0]).toMatchObject({ icon: "question" })
    expect(Swal.fire.mock.calls[0][0].text).toMatch(/^Brocha 3 pulgadas · código P-001\. Existencia: 0 u\./)
  })

  it("si la base lo rechaza (permiso quitado mientras tanto) se muestra el error y no se borra", async () => {
    const { falso } = await renderProducts(VENDEDOR_CON_PERMISO)
    falso.datos.permisos_usuario = falso.datos.permisos_usuario.filter((p) => p.seccion !== "products-delete")

    Swal.fire.mockResolvedValueOnce({ isConfirmed: true })
    fireEvent.click(await screen.findByRole("button", { name: "Eliminar Martillo de uña" }))

    await waitFor(() => expect(Swal.fire.mock.calls.find(([o]) => o?.icon === "error")).toBeTruthy())
    expect(falso.datos.productos.find((p) => p.id === "p1").activo).not.toBe(false)
  })
})
