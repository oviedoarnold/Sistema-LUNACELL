import { describe, it, expect, vi, beforeEach } from "vitest"

import {
  ErrorDeCaja,
  abrirCaja,
  anularMovimiento,
  cerrarCaja,
  corregirCaja,
  detalleDeCaja,
  estadoDeCaja,
  historialDeCajas,
  registrarGasto,
  registrarRetiro,
} from "./caja"
import { configurarCajaDeUbicacion, traerCambiosDeCaja } from "./ubicaciones"

const rpc = vi.fn()
const desde = vi.fn()

vi.mock("../supabase", () => ({
  supabase: { rpc: (...a) => rpc(...a), from: (...a) => desde(...a) },
}))

beforeEach(() => {
  rpc.mockReset()
  rpc.mockResolvedValue({ data: { ok: true }, error: null })
  desde.mockReset()
})

describe("API de la caja diaria", () => {
  it("cada operación llama a su función con la clave y sin ubicación (la del usuario)", async () => {
    await estadoDeCaja()
    await abrirCaja({ efectivoInicial: 5000, clave: "k1" })
    await registrarGasto({ descripcion: "Agua", monto: 300, clave: "k2" })
    await registrarRetiro({ motivo: "deposito_banco", recibe: "Banco", monto: 6000, clave: "k3" })
    await anularMovimiento({ movimientoId: "m1", motivo: "Error" })
    await cerrarCaja({ cajaId: "c1", efectivoContado: 13480, nota: "Faltan 20", clave: "k4" })
    await corregirCaja({ cajaId: "c1", motivo: "Se encontraron", efectivoContado: 13500, clave: "k5" })
    await detalleDeCaja("c1")
    await historialDeCajas({ desde: "2026-12-01", hasta: "2026-12-28" })

    expect(rpc.mock.calls).toEqual([
      ["estado_de_caja", { p_ubicacion: null }],
      ["abrir_caja", { p_efectivo_inicial: 5000, p_nota: "", p_clave_idempotencia: "k1", p_ubicacion: null }],
      ["registrar_gasto_de_caja", { p_descripcion: "Agua", p_monto: 300, p_clave_idempotencia: "k2", p_ubicacion: null }],
      ["registrar_retiro_de_caja", { p_motivo: "deposito_banco", p_detalle: "", p_recibe: "Banco", p_monto: 6000, p_clave_idempotencia: "k3", p_ubicacion: null }],
      ["anular_movimiento_de_caja", { p_movimiento: "m1", p_motivo: "Error" }],
      ["cerrar_caja", { p_caja: "c1", p_efectivo_contado: 13480, p_nota: "Faltan 20", p_clave_idempotencia: "k4" }],
      ["corregir_caja", { p_caja: "c1", p_motivo: "Se encontraron", p_efectivo_contado: 13500, p_clave_idempotencia: "k5" }],
      ["detalle_de_caja", { p_caja: "c1" }],
      ["historial_de_cajas", { p_desde: "2026-12-01", p_hasta: "2026-12-28", p_ubicacion: null }],
    ])
  })

  it.each([
    ["CJ004", "retiro-excede"],
    ["CJ008", "diferencia-sin-nota"],
    ["CJ007", "caja-cerrada"],
    ["42501", "sin-permiso"],
  ])("el rechazo %s llega como «%s» con el mensaje de la base", async (code, motivo) => {
    rpc.mockResolvedValue({ data: null, error: { code, message: "Mensaje de la base" } })

    const error = await registrarRetiro({ motivo: "otro", recibe: "X", monto: 1, clave: "k" }).catch((e) => e)

    expect(error).toBeInstanceOf(ErrorDeCaja)
    expect(error).toMatchObject({ motivo, codigo: code, message: "Mensaje de la base" })
  })

  it("sin respuesta dice que reintentar es seguro; lo desconocido no muestra detalles", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { message: "Failed to fetch" }, status: 0 })
    expect(await cerrarCaja({ cajaId: "c", efectivoContado: 1, clave: "k" }).catch((e) => e)).toMatchObject({ motivo: "sin-respuesta" })

    vi.spyOn(console, "error").mockImplementation(() => {})
    rpc.mockResolvedValueOnce({ data: null, error: { code: "XX000", message: "interno" }, status: 500 })
    expect(await estadoDeCaja("u1").catch((e) => e)).toMatchObject({ motivo: "desconocido", message: "No se pudo leer la caja." })
  })
})

describe("los interruptores de la ubicación", () => {
  it("apagar «Usar» manda «Exigir» apagado", async () => {
    rpc.mockResolvedValue({ data: { usa: false, exige: false }, error: null })

    expect(await configurarCajaDeUbicacion("u1", { usa: false, exige: true })).toEqual({ usa: false, exige: false })
    expect(rpc).toHaveBeenCalledWith("configurar_caja_de_ubicacion", { p_ubicacion: "u1", p_usa: false, p_exige: false })
  })

  it("el rechazo de permiso llega con el mensaje de la base", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    rpc.mockResolvedValue({ data: null, error: { code: "42501", message: "Solo un administrador decide" } })

    await expect(configurarCajaDeUbicacion("u1", { usa: true })).rejects.toThrow("Solo un administrador decide.")
  })

  it("lee el historial de cambios", async () => {
    const limite = vi.fn().mockResolvedValue({
      data: [{ id: 1, ubicacion_id: "u1", propiedad: "exige_apertura_de_caja", anterior: false, nuevo: true, cambiado_por_nombre: "Admin", cambiado_en: "2026-12-28" }],
      error: null,
    })
    const orden2 = vi.fn(() => ({ limit: limite }))
    const orden1 = vi.fn(() => ({ order: orden2 }))
    desde.mockReturnValue({ select: () => ({ order: orden1 }) })

    expect(await traerCambiosDeCaja()).toEqual([{ id: 1, ubicacionId: "u1", propiedad: "exige", nuevo: true, por: "Admin", en: "2026-12-28" }])
    expect(desde).toHaveBeenCalledWith("cambios_de_caja_por_ubicacion")
  })
})
