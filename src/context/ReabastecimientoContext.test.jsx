import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, render } from "@testing-library/react"

import { useReabastecimiento, avisarCambioDeReabastecimiento, CADA_CUANTO } from "../hooks/useReabastecimiento"

const sesion = vi.hoisted(() => ({ user: null }))
const api = vi.hoisted(() => ({ traerResumen: vi.fn() }))

vi.mock("../hooks/useAuth", () => ({ useAuth: () => ({ user: sesion.user }) }))
vi.mock("../lib/api/reabastecimiento", () => api)

const { default: ReabastecimientoProvider } = await import("./ReabastecimientoContext")

/*
  Cuándo se pregunta a la base por Reabastecimiento (0064): al entrar, cada minuto con
  la aplicación a la vista y con conexión, y cuando algo propio cambió. Nunca para el
  contador ni sin conexión, y nunca una respuesta de otro usuario.
*/
let visto

function Espia() {
  visto = useReabastecimiento()
  return null
}

const montar = () =>
  render(
    <ReabastecimientoProvider>
      <Espia />
    </ReabastecimientoProvider>
  )

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] })
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible")
  api.traerResumen.mockReset()
  api.traerResumen.mockResolvedValue({ acceso: true, porReabastecer: 2 })
  sesion.user = { id: "u1", role: "vendedor", locationId: "bodega" }
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe("ReabastecimientoProvider", () => {
  it("consulta al entrar y entrega el resumen", async () => {
    montar()
    await act(async () => {})

    expect(api.traerResumen).toHaveBeenCalledTimes(1)
    expect(visto.cargado).toBe(true)
    expect(visto.resumen).toEqual({ acceso: true, porReabastecer: 2 })
    expect(visto.actualizadoEn).toBeInstanceOf(Date)
  })

  it("vuelve a consultar cada minuto mientras está a la vista", async () => {
    montar()
    await act(async () => {})
    await act(async () => vi.advanceTimersByTime(CADA_CUANTO))
    await act(async () => vi.advanceTimersByTime(CADA_CUANTO))

    expect(api.traerResumen).toHaveBeenCalledTimes(3)
  })

  it("no consulta con la aplicación oculta ni sin conexión", async () => {
    montar()
    await act(async () => {})

    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden")
    await act(async () => vi.advanceTimersByTime(CADA_CUANTO))

    vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible")
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false)
    await act(async () => vi.advanceTimersByTime(CADA_CUANTO))

    expect(api.traerResumen).toHaveBeenCalledTimes(1)
  })

  it("un cambio propio consulta enseguida", async () => {
    montar()
    await act(async () => {})
    await act(async () => avisarCambioDeReabastecimiento())

    expect(api.traerResumen).toHaveBeenCalledTimes(2)
  })

  it("si una consulta falla, se queda lo último que se supo", async () => {
    montar()
    await act(async () => {})

    api.traerResumen.mockRejectedValueOnce(new Error("sin red"))
    await act(async () => avisarCambioDeReabastecimiento())

    expect(visto.resumen).toEqual({ acceso: true, porReabastecer: 2 })
  })

  it.each([
    ["el contador", { id: "c", role: "contador" }],
    ["la sesión sin conexión", { id: "v", role: "vendedor", sinConexion: true }],
    ["quien debe cambiar la contraseña", { id: "v", role: "vendedor", debeCambiar: true }],
    ["sin sesión", null],
  ])("%s no consulta ni tiene el módulo", async (_, user) => {
    sesion.user = user
    montar()
    await act(async () => {})

    expect(api.traerResumen).not.toHaveBeenCalled()
    expect(visto.resumen).toEqual({ acceso: false })
  })

  it("la respuesta pedida por otro usuario no se muestra al nuevo", async () => {
    let entregar
    api.traerResumen.mockReturnValueOnce(new Promise((r) => (entregar = r)))

    const { rerender } = montar()

    sesion.user = { id: "u2", role: "vendedor", locationId: "store" }
    api.traerResumen.mockResolvedValueOnce({ acceso: false })
    rerender(
      <ReabastecimientoProvider>
        <Espia />
      </ReabastecimientoProvider>
    )
    await act(async () => {})
    await act(async () => entregar({ acceso: true, porReabastecer: 9 }))

    expect(visto.resumen).toEqual({ acceso: false })
  })
})
