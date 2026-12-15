import { beforeEach, describe, expect, it, vi } from "vitest"

const rpc = vi.fn()

vi.mock("../supabase", () => ({ supabase: { rpc: (...a) => rpc(...a) } }))

const { configurarUbicacion, guardarMinimo, traerConfiguracion, traerNecesidades, traerResumen } = await import("./reabastecimiento")

/*
  La traducción entre la base (0064) y la aplicación: nombres, rechazos y el valor
  vigente cuando otro usuario cambió un mínimo. Ninguna respuesta trae costos.
*/
beforeEach(() => {
  rpc.mockReset()
  vi.spyOn(console, "error").mockImplementation(() => {})
})

describe("resumen", () => {
  it("sin acceso no es un error", async () => {
    rpc.mockResolvedValue({ data: { acceso: false }, error: null })

    expect(await traerResumen()).toEqual({ acceso: false })
  })

  it("traduce los contadores y las ubicaciones", async () => {
    rpc.mockResolvedValue({
      data: {
        acceso: true,
        administrador: false,
        propia: { id: "b", nombre: "Bodega" },
        ubicaciones: [{ id: "b", nombre: "Bodega" }],
        productos_por_reabastecer: 3,
        necesidades: 3,
        productos_agotados: 1,
        necesidades_agotadas: 1,
        cubiertos: 1,
        faltante: 120,
        faltante_neto: 100,
        en_transito: 20,
        productos_sin_configurar: 4,
        sin_configurar: 4,
      },
      error: null,
    })

    expect(await traerResumen()).toEqual({
      acceso: true,
      administrador: false,
      propia: { id: "b", name: "Bodega" },
      ubicaciones: [{ id: "b", name: "Bodega" }],
      porReabastecer: 3,
      necesidades: 3,
      agotados: 1,
      necesidadesAgotadas: 1,
      cubiertos: 1,
      faltante: 120,
      faltanteNeto: 100,
      enTransito: 20,
      sinConfigurar: 4,
      paresSinConfigurar: 4,
    })
    expect(rpc).toHaveBeenCalledWith("resumen_de_reabastecimiento", {})
  })
})

describe("lista", () => {
  it("pide la ubicación indicada y traduce cada fila", async () => {
    rpc.mockResolvedValue({
      data: [
        {
          ubicacion_id: "b",
          ubicacion: "Bodega",
          producto_id: "p",
          codigo: "SKU",
          producto: "Cargador",
          categoria: "Cargadores",
          existencia: 0,
          tiene_celda: false,
          minimo: 100,
          version: 2,
          faltante: 100,
          en_transito: 0,
          faltante_neto: 100,
          estado: "agotado",
          cubierto: false,
          actualizado_por_nombre: "Ana",
          actualizado_en: "2026-12-14T10:00:00Z",
        },
      ],
      error: null,
    })

    const [f] = await traerNecesidades("b")

    expect(rpc).toHaveBeenCalledWith("necesidades_de_reabastecimiento", { p_ubicacion: "b" })
    expect(f).toMatchObject({ locationId: "b", productId: "p", stock: 0, hasCell: false, minimum: 100, version: 2, status: "agotado", covered: false })
    expect(Object.keys(f).some((k) => /cost|costo/i.test(k))).toBe(false)
  })

  it("sin acceso es un rechazo con motivo", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "42501", message: "No tienes Reabastecimiento." } })

    await expect(traerNecesidades("otra")).rejects.toMatchObject({ motivo: "sin-acceso", message: "No tienes Reabastecimiento." })
  })
})

describe("guardar un mínimo", () => {
  it("envía la versión que vio quien edita", async () => {
    rpc.mockResolvedValue({ data: { minimo: 80, version: 3, anterior: 50, sin_cambios: false }, error: null })

    const r = await guardarMinimo({ productoId: "p", ubicacionId: "b", minimo: 80, version: 2 })

    expect(rpc).toHaveBeenCalledWith("guardar_minimo_de_reabastecimiento", { p_producto: "p", p_ubicacion: "b", p_minimo: 80, p_version: 2 })
    expect(r).toEqual({ minimum: 80, version: 3, previous: 50, unchanged: false })
  })

  it("si otro lo cambió, el error trae el valor vigente y quién lo puso", async () => {
    rpc.mockResolvedValue({
      data: null,
      error: { code: "RB004", message: "Otro usuario cambió este mínimo.", details: JSON.stringify({ minimo: 120, version: 4, por: "Luis" }) },
    })

    await expect(guardarMinimo({ productoId: "p", ubicacionId: "b", minimo: 80, version: 2 })).rejects.toMatchObject({
      motivo: "cambio-concurrente",
      vigente: { minimo: 120, version: 4, por: "Luis" },
    })
  })

  it.each([
    ["RB001", "dato-invalido"],
    ["RB002", "producto"],
    ["RB003", "no-habilitada"],
  ])("%s se traduce a %s", async (code, motivo) => {
    rpc.mockResolvedValue({ data: null, error: { code, message: "rechazo" } })

    await expect(guardarMinimo({ productoId: "p", ubicacionId: "b", minimo: 1 })).rejects.toMatchObject({ motivo })
  })

  it("un fallo técnico no muestra tecnicismos", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "08006", message: "connection failure" } })

    await expect(guardarMinimo({ productoId: "p", ubicacionId: "b", minimo: 1 })).rejects.toMatchObject({
      motivo: "fallo",
      message: "No se pudo guardar el stock mínimo. Revisa la conexión e inténtalo de nuevo.",
    })
  })
})

describe("configuración", () => {
  it("lista y cambia ubicaciones", async () => {
    rpc.mockResolvedValueOnce({ data: [{ id: "b", nombre: "Bodega", tipo: "bodega", habilitada: true, vendedores: 3 }], error: null })
    expect(await traerConfiguracion()).toEqual([{ id: "b", name: "Bodega", type: "bodega", enabled: true, updatedBy: undefined, updatedAt: undefined, sellers: 3 }])

    rpc.mockResolvedValueOnce({ data: { habilitada: false, sin_cambios: false }, error: null })
    expect(await configurarUbicacion("b", false)).toEqual({ enabled: false, unchanged: false })
    expect(rpc).toHaveBeenLastCalledWith("configurar_ubicacion_de_reabastecimiento", { p_ubicacion: "b", p_habilitada: false })
  })
})
