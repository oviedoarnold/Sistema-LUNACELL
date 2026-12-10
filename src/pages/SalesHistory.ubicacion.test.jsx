import { describe, it, expect, vi } from "vitest"
import { screen, fireEvent } from "@testing-library/react"

import { AuthProvider } from "../context/AuthContext"
import ProductProvider from "../context/ProductContext"
import SalesProvider from "../context/SalesContext"
import LocationsProvider from "../context/LocationsContext"
import { renderizarPantalla } from "../test/pantallas"
import SalesHistory from "./SalesHistory"

vi.mock("../lib/supabase", () => ({
  get supabase() {
    return globalThis.__supabaseFalso
  },
  hayConexionConfigurada: true,
}))

/*
  El filtro de ubicación del administrador (0059): empieza en la suya, puede ver otra o
  todas, y los totales siguen a la selección. No cambia su ubicación operativa. El
  vendedor no tiene selector: la base ya le da solo lo de su ubicación.
*/
const UBICACIONES = [
  { id: "tienda", name: "LUNACELL Store", type: "tienda" },
  { id: "ruta", name: "Ruta Local", type: "camion" },
]

const factura = (id, numero, cliente, ubicacion, total) => ({
  id,
  invoiceNumber: numero,
  date: "20/08/2026",
  timestamp: Date.now(),
  clientName: cliente,
  items: [{ productId: "p1", name: "Cargador", qty: 1, quantity: 1, price: total, subtotal: total }],
  subtotal: total,
  tax: 0,
  total,
  paymentType: "contado",
  type: "contado",
  status: "pagada",
  locationId: ubicacion,
})

const VENTAS = [factura("v1", "FAC-1", "Cliente de la tienda", "tienda", 100), factura("v2", "FAC-2", "Cliente de la ruta", "ruta", 300)]

const montar = (opciones) =>
  renderizarPantalla(
    <AuthProvider>
      <LocationsProvider>
        <ProductProvider>
          <SalesProvider>
            <SalesHistory />
          </SalesProvider>
        </ProductProvider>
      </LocationsProvider>
    </AuthProvider>,
    { ventas: VENTAS, ubicaciones: UBICACIONES, esperar: ["ventas", "ubicaciones"], ...opciones }
  )

const selector = () => screen.getByRole("combobox", { name: "Ubicación" })

describe("Historial: filtro de ubicación", () => {
  it("el administrador empieza en su ubicación y puede ver otra o todas", async () => {
    await montar({ ubicacionOperativa: "tienda" })

    expect(selector()).toHaveValue("tienda")
    expect(screen.getByText("Cliente de la tienda")).toBeInTheDocument()
    expect(screen.queryByText("Cliente de la ruta")).not.toBeInTheDocument()

    fireEvent.change(selector(), { target: { value: "ruta" } })
    expect(screen.getByText("Cliente de la ruta")).toBeInTheDocument()
    expect(screen.queryByText("Cliente de la tienda")).not.toBeInTheDocument()

    fireEvent.change(selector(), { target: { value: "todas" } })
    expect(screen.getByText("Cliente de la tienda")).toBeInTheDocument()
    expect(screen.getByText("Cliente de la ruta")).toBeInTheDocument()
  })

  it("las opciones: la suya primero, las demás y «Todas las ubicaciones»", async () => {
    await montar({ ubicacionOperativa: "tienda" })

    expect([...selector().options].map((o) => o.textContent)).toEqual(["LUNACELL Store (mi ubicación)", "Ruta Local", "Todas las ubicaciones"])
  })

  it("sin ubicación propia empieza en todas y lo avisa", async () => {
    await montar({ ubicacionOperativa: null })

    expect(selector()).toHaveValue("todas")
    expect(screen.getByRole("note")).toHaveTextContent("No tienes una ubicación asignada")
    expect(screen.getByText("Cliente de la ruta")).toBeInTheDocument()
  })

  it("el vendedor no tiene selector", async () => {
    await montar({ ubicacionOperativa: "tienda", rolDelUsuario: "vendedor", permisosDelUsuario: ["sales-history"] })

    expect(screen.queryByRole("combobox", { name: "Ubicación" })).not.toBeInTheDocument()
  })
})
