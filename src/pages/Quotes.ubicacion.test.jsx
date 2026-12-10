import { describe, it, expect, vi } from "vitest"
import { screen, fireEvent, waitFor, within } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"

import { AuthProvider } from "../context/AuthContext"
import ProductProvider from "../context/ProductContext"
import ClientsProvider from "../context/ClientsContext"
import QuotesProvider from "../context/QuotesContext"
import LocationsProvider from "../context/LocationsContext"
import { renderizarPantalla } from "../test/pantallas"
import Quotes from "./Quotes"

vi.mock("../lib/supabase", () => ({
  get supabase() {
    return globalThis.__supabaseFalso
  },
  hayConexionConfigurada: true,
}))

/*
  Cotizaciones por ubicación (0059) en el historial del administrador: empieza en la
  suya, ve las de ubicación no determinada (anteriores a la 0059) y les asigna una.
*/
const UBICACIONES = [
  { id: "tienda", name: "LUNACELL Store", type: "tienda" },
  { id: "ruta", name: "Ruta Local", type: "camion" },
]

const cotizacion = (id, numero, cliente, locationId) => ({
  id,
  quoteNumber: numero,
  clientName: cliente,
  total: 100,
  subtotal: 100,
  items: [],
  locationId,
})

const montar = () =>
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
      ubicaciones: UBICACIONES,
      ubicacionOperativa: "tienda",
      cotizaciones: [
        cotizacion("q1", "COT-00001", "Cliente de la tienda", "tienda"),
        cotizacion("q2", "COT-00002", "Cliente de la ruta", "ruta"),
        cotizacion("q3", "COT-00003", "Cliente antiguo", ""),
      ],
      esperar: ["cotizaciones", "ubicaciones"],
    }
  )

describe("Cotizaciones: ubicación", () => {
  it("el administrador empieza en su ubicación y asigna la de una cotización anterior", async () => {
    await montar()

    const selector = screen.getByRole("combobox", { name: "Ubicación" })
    expect(screen.getByText("Cliente de la tienda")).toBeInTheDocument()
    expect(screen.queryByText("Cliente antiguo")).not.toBeInTheDocument()

    fireEvent.change(selector, { target: { value: "sin-ubicacion" } })
    const tarjeta = screen.getByText("Cliente antiguo").closest(".sale-card")
    expect(tarjeta).toHaveTextContent("Ubicación no determinada")

    fireEvent.change(within(tarjeta).getByRole("combobox", { name: /asignar la ubicación de la cotización COT-00003/i }), {
      target: { value: "ruta" },
    })

    await waitFor(() => expect(globalThis.__supabaseFalso.datos.cotizaciones.find((q) => q.id === "q3").ubicacion_id).toBe("ruta"))

    fireEvent.change(selector, { target: { value: "ruta" } })
    expect(await screen.findByText("Cliente antiguo")).toBeInTheDocument()
    expect(screen.getByText("Cliente antiguo").closest(".sale-card")).toHaveTextContent("Ruta Local")
  })
})
