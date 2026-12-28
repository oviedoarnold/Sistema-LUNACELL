import { describe, it, expect, vi, beforeEach } from "vitest"
import { fireEvent, screen, waitFor } from "@testing-library/react"
import Swal from "sweetalert2"

import { AuthProvider } from "../../context/AuthContext"
import LocationsProvider from "../../context/LocationsContext"
import { renderizarPantalla } from "../../test/pantallas"
import IsvIncluidoPorUbicacion from "./IsvIncluidoPorUbicacion"

vi.mock("../../lib/supabase", () => ({
  get supabase() {
    return globalThis.__supabaseFalso
  },
  hayConexionConfigurada: true,
}))

vi.mock("sweetalert2", () => ({ default: { fire: vi.fn(() => Promise.resolve({ isConfirmed: true })) } }))

/*
  «Los precios incluyen ISV» (0069). Datos ficticios: una tienda fiscal, una
  bodega y un camión de prueba.
*/
const STORE = { id: "store", name: "Store de prueba", type: "tienda", fiscal: true, pricesIncludeTax: false }
const BODEGA = { id: "bodega", name: "Bodega de prueba", type: "bodega", pricesIncludeTax: false }
const CAMION = { id: "camion", name: "Camión de prueba", type: "camion", pricesIncludeTax: false }

function renderSeccion({ ubicaciones = [STORE, BODEGA, CAMION], ...opciones } = {}) {
  return renderizarPantalla(
    <AuthProvider>
      <LocationsProvider>
        <IsvIncluidoPorUbicacion />
      </LocationsProvider>
    </AuthProvider>,
    { ubicaciones, tablasExtra: { cambios_de_isv_incluido_por_ubicacion: [] }, esperar: ["ubicaciones"], ...opciones }
  )
}

const interruptor = () => screen.findByRole("switch", { name: "Los precios incluyen ISV en Store de prueba" })
const llamadas = (falso) => falso.rpc.mock.calls.filter(([n]) => n === "configurar_isv_incluido_de_ubicacion")

beforeEach(() => {
  Swal.fire.mockClear()
  Swal.fire.mockImplementation(() => Promise.resolve({ isConfirmed: true }))
})

describe("Configuración: los precios incluyen ISV", () => {
  it("solo ofrece la ubicación que emite factura fiscal, apagada al instalar", async () => {
    await renderSeccion()

    expect(await interruptor()).not.toBeChecked()
    expect(screen.getAllByRole("switch")).toHaveLength(1)
  })

  it("el administrador la enciende: confirma con el ejemplo, se guarda y queda en el historial", async () => {
    const { falso } = await renderSeccion()

    fireEvent.click(await interruptor())

    await waitFor(() => expect(llamadas(falso)).toHaveLength(1))
    expect(Swal.fire.mock.calls[0][0].title).toMatch(/los precios de «store de prueba» ya incluyen el isv/i)
    expect(Swal.fire.mock.calls[0][0].text).toMatch(/L 299\.00 se cobra L 299\.00 \(gravado L 260\.00 \+ ISV L 39\.00\)/)
    expect(llamadas(falso)[0][1]).toEqual({ p_ubicacion: "store", p_incluye: true })
    expect(falso.datos.ubicaciones.find((u) => u.id === "store").precios_incluyen_isv).toBe(true)

    await waitFor(async () => expect(await interruptor()).toBeChecked())
    expect(await screen.findByText("Store de prueba: ISV encima → incluyen ISV")).toBeInTheDocument()
  })

  it("si cancela la confirmación, no cambia nada", async () => {
    Swal.fire.mockImplementation(() => Promise.resolve({ isConfirmed: false }))
    const { falso } = await renderSeccion()

    fireEvent.click(await interruptor())

    await waitFor(() => expect(Swal.fire).toHaveBeenCalled())
    expect(llamadas(falso)).toHaveLength(0)
  })

  it("quien no es administrador lo ve en solo lectura", async () => {
    const { falso } = await renderSeccion({ rolDelUsuario: "vendedor", permisosDelUsuario: ["settings"] })

    const store = await interruptor()

    expect(store).toBeDisabled()
    expect(screen.getByText(/solo un administrador puede cambiarlo/i)).toBeInTheDocument()

    fireEvent.click(store)
    expect(llamadas(falso)).toHaveLength(0)
  })

  it("sin la 0069, o sin ubicación fiscal, no muestra nada", async () => {
    const sinPropiedad = [STORE, BODEGA].map((u) => Object.fromEntries(Object.entries(u).filter(([k]) => k !== "pricesIncludeTax")))
    const { unmount } = await renderSeccion({ ubicaciones: sinPropiedad })

    await waitFor(() => expect(screen.queryByRole("switch")).not.toBeInTheDocument())
    expect(screen.queryByText("Los precios incluyen ISV")).not.toBeInTheDocument()
    unmount()

    await renderSeccion({ ubicaciones: [BODEGA, CAMION] })
    await waitFor(() => expect(screen.queryByRole("switch")).not.toBeInTheDocument())
  })
})
