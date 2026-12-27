import { describe, it, expect, vi, beforeEach } from "vitest"
import { fireEvent, screen, waitFor } from "@testing-library/react"
import Swal from "sweetalert2"

import { AuthProvider } from "../../context/AuthContext"
import LocationsProvider from "../../context/LocationsContext"
import { renderizarPantalla } from "../../test/pantallas"
import CargoPorUbicacion from "./CargoPorUbicacion"

vi.mock("../../lib/supabase", () => ({
  get supabase() {
    return globalThis.__supabaseFalso
  },
  hayConexionConfigurada: true,
}))

vi.mock("sweetalert2", () => ({ default: { fire: vi.fn(() => Promise.resolve({ isConfirmed: true })) } }))

/*
  Dónde se cobra el porcentaje adicional (0067). Datos ficticios: una tienda,
  una bodega y un camión de prueba.
*/
const TIENDA = { id: "tienda", name: "Tienda de prueba", type: "tienda", chargesFee: true }
const BODEGA = { id: "bodega", name: "Bodega de prueba", type: "bodega", chargesFee: true }
const CAMION = { id: "camion", name: "Camión de prueba", type: "camion", chargesFee: true }
const INACTIVA = { id: "vieja", name: "Ubicación cerrada", type: "tienda", chargesFee: true, active: false }

function renderSeccion({ ubicaciones = [TIENDA, BODEGA, CAMION, INACTIVA], ...opciones } = {}) {
  return renderizarPantalla(
    <AuthProvider>
      <LocationsProvider>
        <CargoPorUbicacion cargos={{ tarjeta: 1.7, enlace: 1.7 }} />
      </LocationsProvider>
    </AuthProvider>,
    { ubicaciones, tablasExtra: { cambios_de_cargo_por_ubicacion: [] }, esperar: ["ubicaciones"], ...opciones }
  )
}

const interruptor = (nombre) => screen.getByRole("switch", { name: `Cobra el porcentaje adicional en ${nombre}` })
const llamadas = (falso) => falso.rpc.mock.calls.filter(([n]) => n === "configurar_cargo_de_ubicacion")

beforeEach(() => {
  Swal.fire.mockClear()
  Swal.fire.mockImplementation(() => Promise.resolve({ isConfirmed: true }))
})

describe("Configuración: dónde se cobra el porcentaje adicional", () => {
  it("lista cada ubicación activa con su interruptor, todas cobrando al instalar", async () => {
    await renderSeccion()

    expect(await screen.findByRole("switch", { name: /tienda de prueba/i })).toBeChecked()
    expect(interruptor("Bodega de prueba")).toBeChecked()
    expect(interruptor("Camión de prueba")).toBeChecked()
    expect(screen.queryByRole("switch", { name: /ubicación cerrada/i })).not.toBeInTheDocument()
  })

  it("el administrador apaga una tienda: confirma, se guarda y queda en el historial", async () => {
    const { falso } = await renderSeccion()

    fireEvent.click(await screen.findByRole("switch", { name: /tienda de prueba/i }))

    await waitFor(() => expect(llamadas(falso)).toHaveLength(1))
    expect(Swal.fire.mock.calls[0][0].title).toMatch(/dejar de cobrar el porcentaje adicional en «tienda de prueba»/i)
    expect(Swal.fire.mock.calls[0][0].text).toMatch(/lo ya cobrado conserva su cargo/i)
    expect(llamadas(falso)[0][1]).toEqual({ p_ubicacion: "tienda", p_cobra: false })
    expect(falso.datos.ubicaciones.find((u) => u.id === "tienda").cobra_cargo).toBe(false)

    await waitFor(() => expect(interruptor("Tienda de prueba")).not.toBeChecked())
    expect(await screen.findByText("Tienda de prueba: cobraba → no cobra")).toBeInTheDocument()
    expect(interruptor("Camión de prueba")).toBeChecked()
  })

  it("si cancela la confirmación, no cambia nada", async () => {
    Swal.fire.mockImplementation(() => Promise.resolve({ isConfirmed: false }))
    const { falso } = await renderSeccion()

    fireEvent.click(await screen.findByRole("switch", { name: /camión de prueba/i }))

    await waitFor(() => expect(Swal.fire).toHaveBeenCalled())
    expect(llamadas(falso)).toHaveLength(0)
    expect(interruptor("Camión de prueba")).toBeChecked()
  })

  it("quien no es administrador lo ve en solo lectura", async () => {
    const { falso } = await renderSeccion({ rolDelUsuario: "vendedor", permisosDelUsuario: ["settings", "locations"] })

    const tienda = await screen.findByRole("switch", { name: /tienda de prueba/i })

    expect(tienda).toBeDisabled()
    expect(screen.getByText(/solo un administrador puede cambiarlo/i)).toBeInTheDocument()
    expect(screen.queryByRole("list", { name: /últimos cambios/i })).not.toBeInTheDocument()

    fireEvent.click(tienda)

    expect(llamadas(falso)).toHaveLength(0)
  })

  it("sin la 0067 (la base no tiene la marca) no muestra nada", async () => {
    const sinMarca = [TIENDA, CAMION].map((u) => Object.fromEntries(Object.entries(u).filter(([k]) => k !== "chargesFee")))
    const { container } = await renderSeccion({ ubicaciones: sinMarca })

    await waitFor(() => expect(container.querySelector(".config-cargo-ubicaciones")).toBeNull())
    expect(screen.queryByRole("switch")).not.toBeInTheDocument()
  })
})
