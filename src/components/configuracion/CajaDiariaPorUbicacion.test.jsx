import { describe, it, expect, vi, beforeEach } from "vitest"
import { fireEvent, screen, waitFor } from "@testing-library/react"
import Swal from "sweetalert2"

import { AuthProvider } from "../../context/AuthContext"
import LocationsProvider from "../../context/LocationsContext"
import { renderizarPantalla } from "../../test/pantallas"
import CajaDiariaPorUbicacion from "./CajaDiariaPorUbicacion"

vi.mock("../../lib/supabase", () => ({
  get supabase() {
    return globalThis.__supabaseFalso
  },
  hayConexionConfigurada: true,
}))

vi.mock("sweetalert2", () => ({ default: { fire: vi.fn(() => Promise.resolve({ isConfirmed: true })) } }))

/*
  Caja diaria por ubicación (0070). Datos ficticios: tienda, bodega y camión de
  prueba, los dos interruptores apagados como al instalar.
*/
const TIENDA = { id: "tienda", name: "Tienda de prueba", type: "tienda", usesCashRegister: false }
const BODEGA = { id: "bodega", name: "Bodega de prueba", type: "bodega", usesCashRegister: false }
const CAMION = { id: "camion", name: "Camión de prueba", type: "camion", usesCashRegister: false }

// Lo que hace la base: solo el administrador; apagar «Usar» apaga «Exigir»; cada cambio al historial.
function configurarCaja(argumentos, { datos, sesion }) {
  const usuario = (datos.usuarios || []).find((u) => u.auth_id === sesion?.user?.id)

  if (usuario?.rol !== "admin") return { data: null, error: { code: "42501", message: "Solo un administrador decide si una ubicación usa la caja diaria" } }

  const u = datos.ubicaciones.find((x) => x.id === argumentos.p_ubicacion)
  const exige = argumentos.p_usa && argumentos.p_exige

  datos.cambios_de_caja_por_ubicacion = datos.cambios_de_caja_por_ubicacion || []
  if (u.usa_caja_diaria !== argumentos.p_usa) {
    datos.cambios_de_caja_por_ubicacion.push({ id: datos.cambios_de_caja_por_ubicacion.length + 1, ubicacion_id: u.id, propiedad: "usa_caja_diaria", anterior: u.usa_caja_diaria, nuevo: argumentos.p_usa, cambiado_por_nombre: usuario.nombre, cambiado_en: "2026-12-28T15:00:00.000Z" })
  }
  if (u.exige_apertura_de_caja !== exige) {
    datos.cambios_de_caja_por_ubicacion.push({ id: datos.cambios_de_caja_por_ubicacion.length + 1, ubicacion_id: u.id, propiedad: "exige_apertura_de_caja", anterior: u.exige_apertura_de_caja, nuevo: exige, cambiado_por_nombre: usuario.nombre, cambiado_en: "2026-12-28T15:01:00.000Z" })
  }

  u.usa_caja_diaria = argumentos.p_usa
  u.exige_apertura_de_caja = exige

  return { data: { ubicacion_id: u.id, usa: argumentos.p_usa, exige }, error: null }
}

function renderSeccion({ ubicaciones = [TIENDA, BODEGA, CAMION], ...opciones } = {}) {
  return renderizarPantalla(
    <AuthProvider>
      <LocationsProvider>
        <CajaDiariaPorUbicacion />
      </LocationsProvider>
    </AuthProvider>,
    {
      ubicaciones,
      tablasExtra: { cambios_de_caja_por_ubicacion: [] },
      rpcsExtra: { configurar_caja_de_ubicacion: configurarCaja },
      esperar: ["ubicaciones"],
      ...opciones,
    }
  )
}

const usar = (nombre = "Tienda de prueba") => screen.findByRole("switch", { name: `Usar caja diaria en ${nombre}` })
const exigir = (nombre = "Tienda de prueba") => screen.findByRole("switch", { name: `Exigir apertura para vender en ${nombre}` })
const llamadas = (falso) => falso.rpc.mock.calls.filter(([n]) => n === "configurar_caja_de_ubicacion")

beforeEach(() => {
  Swal.fire.mockClear()
  Swal.fire.mockImplementation(() => Promise.resolve({ isConfirmed: true }))
})

describe("Configuración: caja diaria por ubicación", () => {
  it("muestra los dos interruptores en tienda, bodega y camión, apagados; «Exigir» no se puede sin «Usar»", async () => {
    await renderSeccion()

    for (const nombre of ["Tienda de prueba", "Bodega de prueba", "Camión de prueba"]) {
      expect(await usar(nombre)).not.toBeChecked()
      expect(await exigir(nombre)).toBeDisabled()
    }
  })

  it("el administrador enciende «Usar», después «Exigir», y apagar «Usar» apaga los dos", async () => {
    const { falso } = await renderSeccion()

    fireEvent.click(await usar())
    await waitFor(async () => expect(await usar()).toBeChecked())
    expect(llamadas(falso)[0][1]).toEqual({ p_ubicacion: "tienda", p_usa: true, p_exige: false })

    fireEvent.click(await exigir())
    await waitFor(async () => expect(await exigir()).toBeChecked())
    expect(llamadas(falso)[1][1]).toEqual({ p_ubicacion: "tienda", p_usa: true, p_exige: true })

    fireEvent.click(await usar())
    await waitFor(async () => expect(await usar()).not.toBeChecked())
    expect(llamadas(falso)[2][1]).toEqual({ p_ubicacion: "tienda", p_usa: false, p_exige: false })
    expect(await exigir()).not.toBeChecked()
    expect(Swal.fire.mock.calls[4][0].text).toMatch(/también se apaga «Exigir apertura para vender»/i)

    expect(await screen.findByText(/Tienda de prueba: Exigir apertura para vender apagado/)).toBeInTheDocument()
  })

  it("si cancela la confirmación, no cambia nada", async () => {
    Swal.fire.mockImplementation(() => Promise.resolve({ isConfirmed: false }))
    const { falso } = await renderSeccion()

    fireEvent.click(await usar())

    await waitFor(() => expect(Swal.fire).toHaveBeenCalled())
    expect(llamadas(falso)).toHaveLength(0)
  })

  it("quien no es administrador lo ve en solo lectura", async () => {
    await renderSeccion({ rolDelUsuario: "vendedor", permisosDelUsuario: ["settings"] })

    expect(await usar()).toBeDisabled()
    expect(screen.getByText("Solo un administrador puede cambiarlo.")).toBeInTheDocument()
  })

  it("si la base lo rechaza, lo dice y no cambia", async () => {
    const { falso } = await renderSeccion({
      rpcsExtra: { configurar_caja_de_ubicacion: () => ({ data: null, error: { code: "42501", message: "Solo un administrador decide" } }) },
    })

    fireEvent.click(await usar())

    await waitFor(() => expect(Swal.fire).toHaveBeenLastCalledWith(expect.objectContaining({ icon: "error", text: "Solo un administrador decide." })))
    expect(falso.datos.ubicaciones.find((u) => u.id === "tienda").usa_caja_diaria).toBe(false)
  })

  it("sin la 0070 no muestra nada", async () => {
    await renderSeccion({ ubicaciones: [{ id: "tienda", name: "Tienda de prueba", type: "tienda" }] })

    expect(screen.queryByRole("switch")).not.toBeInTheDocument()
  })
})
