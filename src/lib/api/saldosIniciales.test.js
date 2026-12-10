import { describe, it, expect, vi, beforeEach } from "vitest"

import {
  aSaldoInicialDeApp,
  anularSaldoInicial,
  corregirSaldoInicial,
  ErrorDeSaldoInicial,
  registrarSaldoInicial,
  traerSaldosIniciales,
} from "./saldosIniciales"

/*
  El contrato con la 0058: solo viajan los datos que escribió el administrador;
  quién lo hace, la empresa y las fechas del registro los pone la base.
*/

const rpc = vi.fn()
/* Cada página que pida la consulta sale de `respuestas`, en orden (paginar.js). */
let respuestas = []
const consulta = {
  select: vi.fn(),
  order: vi.fn(),
  limit: vi.fn(),
  gt: vi.fn(),
  then: (resolver, rechazar) => Promise.resolve(respuestas.shift() ?? { data: [], error: null }).then(resolver, rechazar),
}
const from = vi.fn(() => consulta)

vi.mock("../supabase", () => ({
  get supabase() {
    return { rpc, from }
  },
  hayConexionConfigurada: true,
}))

beforeEach(() => {
  rpc.mockReset()
  from.mockClear()
  respuestas = []
  for (const metodo of ["select", "order", "limit", "gt"]) consulta[metodo].mockReset().mockReturnValue(consulta)
})

const fila = (extra = {}) => ({
  id: "s1",
  cliente_id: "c1",
  ubicacion_id: "u1",
  monto_original: "15000.00",
  monto: "15000.00",
  fecha_corte: "2026-11-30",
  referencia: "Cuaderno 2025",
  estado: "vigente",
  registrado_por_nombre: "Administradora",
  registrado_en: "2026-12-01T10:00:00Z",
  abonos_saldo_inicial: [
    { id: "a1", monto: "2000.10", fecha: "2026-12-02T10:00:00Z", pago_id: "p1" },
    { id: "a2", monto: "1000.20", fecha: "2026-12-03T10:00:00Z", pago_id: "p2" },
  ],
  cambios_saldo_inicial: [
    { id: "k2", tipo: "correccion", monto_anterior: "16000", monto_nuevo: "15000", motivo: "Error de digitación", usuario_nombre: "Admin", cambiado_en: "2026-12-05T10:00:00Z" },
    { id: "k1", tipo: "correccion", monto_anterior: "15000", monto_nuevo: "16000", motivo: "Factura olvidada", usuario_nombre: "Admin", cambiado_en: "2026-12-04T10:00:00Z" },
  ],
  ...extra,
})

describe("aSaldoInicialDeApp", () => {
  it("calcula lo abonado y lo pendiente sin errores de coma flotante", () => {
    const saldo = aSaldoInicialDeApp(fila())

    expect(saldo.abonado).toBe(3000.3)
    expect(saldo.pendiente).toBe(11999.7)
    expect(saldo.montoOriginal).toBe(15000)
    expect(saldo.fechaCorte).toBe("2026-11-30")
    expect(saldo.registradoPor).toBe("Administradora")
  })

  it("ordena el historial de cambios del más antiguo al más reciente", () => {
    expect(aSaldoInicialDeApp(fila()).cambios.map((c) => c.id)).toEqual(["k1", "k2"])
  })

  it("un saldo anulado ya no tiene pendiente", () => {
    const saldo = aSaldoInicialDeApp(fila({ estado: "anulado", abonos_saldo_inicial: [], motivo_anulacion: "Duplicado" }))

    expect(saldo.pendiente).toBe(0)
    expect(saldo.motivoAnulacion).toBe("Duplicado")
  })

  it("sin abonos ni cambios, todo está pendiente", () => {
    const saldo = aSaldoInicialDeApp(fila({ abonos_saldo_inicial: null, cambios_saldo_inicial: undefined }))

    expect(saldo.abonado).toBe(0)
    expect(saldo.pendiente).toBe(15000)
    expect(saldo.cambios).toEqual([])
  })
})

describe("traerSaldosIniciales", () => {
  it("lee la tabla con sus abonos y cambios, página por página, y la ordena por fecha de corte", async () => {
    respuestas = [
      { data: [fila({ id: "s1", fecha_corte: "2026-11-30" }), fila({ id: "s2", fecha_corte: "2026-10-31" })], error: null },
      { data: [], error: null },
    ]

    const saldos = await traerSaldosIniciales()

    expect(from).toHaveBeenCalledWith("saldos_iniciales_cliente")
    expect(consulta.select).toHaveBeenCalledWith(expect.stringContaining("abonos_saldo_inicial"))
    expect(consulta.order).toHaveBeenCalledWith("id", { ascending: true })
    expect(consulta.gt).toHaveBeenCalledWith("id", "s2")
    expect(saldos.map((s) => s.id)).toEqual(["s2", "s1"])
  })

  it("si una página falla, avisa con un mensaje propio y no devuelve la lista a medias", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    respuestas = [{ data: [fila()], error: null }, { data: null, error: { message: "boom" } }]

    await expect(traerSaldosIniciales()).rejects.toThrow("No se pudieron cargar los saldos iniciales.")
  })
})

describe("registrar, corregir y anular", () => {
  it("registrar manda solo los datos del administrador y la clave", async () => {
    rpc.mockResolvedValue({ data: { saldo_inicial_id: "s1" }, error: null })

    await registrarSaldoInicial({
      clienteId: "c1",
      ubicacionId: "u1",
      monto: 15000,
      fechaCorte: "2026-11-30",
      referencia: "Cuaderno",
      clave: "k-1",
    })

    expect(rpc).toHaveBeenCalledWith("registrar_saldo_inicial", {
      p_cliente_id: "c1",
      p_ubicacion_id: "u1",
      p_monto: 15000,
      p_fecha_corte: "2026-11-30",
      p_referencia: "Cuaderno",
      p_clave_idempotencia: "k-1",
      p_confirmar_monto_alto: false,
    })
  })

  it("corregir y anular llaman a su función con el motivo y la clave", async () => {
    rpc.mockResolvedValue({ data: {}, error: null })

    await corregirSaldoInicial("s1", { monto: 60000, motivo: "Faltaba una nota", clave: "k-2", confirmarMontoAlto: true })
    await anularSaldoInicial("s1", { motivo: "Registrado por error", clave: "k-3" })

    expect(rpc.mock.calls).toEqual([
      ["corregir_saldo_inicial", { p_saldo_id: "s1", p_monto: 60000, p_motivo: "Faltaba una nota", p_clave_idempotencia: "k-2", p_confirmar_monto_alto: true }],
      ["anular_saldo_inicial", { p_saldo_id: "s1", p_motivo: "Registrado por error", p_clave_idempotencia: "k-3" }],
    ])
  })

  it.each([
    ["LS004", "duplicado"],
    ["LS005", "menor-que-lo-abonado"],
    ["LS006", "confirmar-monto-alto"],
    ["LS007", "con-abonos"],
    ["42501", "sin-permiso"],
  ])("el rechazo %s llega con el mensaje del servidor y el motivo %s", async (code, motivo) => {
    rpc.mockResolvedValue({ data: null, error: { code, message: "Mensaje del servidor" } })

    const error = await anularSaldoInicial("s1", { motivo: "x", clave: "k" }).catch((e) => e)

    expect(error).toBeInstanceOf(ErrorDeSaldoInicial)
    expect(error.motivo).toBe(motivo)
    expect(error.message).toBe("Mensaje del servidor")
  })

  it("un error desconocido no enseña el detalle técnico", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    rpc.mockResolvedValue({ data: null, error: { code: "XX000", message: "detalle interno" } })

    await expect(corregirSaldoInicial("s1", { monto: 1, motivo: "xxxxx", clave: "k" })).rejects.toThrow(
      "No se pudo corregir el saldo inicial."
    )
  })
})
