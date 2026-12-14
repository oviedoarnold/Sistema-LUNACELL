import { describe, it, expect, vi, beforeEach } from "vitest"

const rpc = vi.fn()

vi.mock("../supabase", () => ({ supabase: { rpc: (...a) => rpc(...a) } }))

const { crearCategoria, crearMarca, crearProductoConCodigo, sugerirCodigo, traerCatalogoDeCodigos, ErrorDeCodigo } = await import("./codigosDeProducto")

beforeEach(() => {
  rpc.mockReset()
  vi.spyOn(console, "error").mockImplementation(() => {})
})

describe("codigosDeProducto", () => {
  it("traduce el catálogo de la base sin inventar categorías", async () => {
    rpc.mockResolvedValue({
      data: {
        categorias: [{ id: "c", nombre: "Cargadores", prefijo: "CAR", bloque: 1, rango_desde: 10001, rango_hasta: 19999, activa: true, siguiente: 10002, libres: 9998, asignados: 1 }],
        marcas: [{ id: "m", nombre: "Samsung", abreviatura: "SAM", activa: true, usada: true }],
        bloques_libres: [2, 3],
      },
      error: null,
    })

    expect(await traerCatalogoDeCodigos()).toEqual({
      categorias: [{ id: "c", name: "Cargadores", prefix: "CAR", block: 1, from: 10001, to: 19999, active: true, next: 10002, free: 9998, assigned: 1 }],
      marcas: [{ id: "m", name: "Samsung", abbreviation: "SAM", active: true, used: true }],
      bloquesLibres: [2, 3],
    })
    expect(rpc).toHaveBeenCalledWith("catalogo_de_codigos", {})
  })

  it("la sugerencia pide categoría y marca", async () => {
    rpc.mockResolvedValue({ data: { codigo: "LC-CAR-SAM-10001", libres: 9999, categoria: "Cargadores", marca: "Samsung" }, error: null })

    expect((await sugerirCodigo({ categoriaId: "c", marcaId: "m" })).codigo).toBe("LC-CAR-SAM-10001")
    expect(rpc).toHaveBeenCalledWith("sugerir_codigo_de_producto", { p_categoria: "c", p_marca: "m" })
  })

  it("el alta manda la clave y la existencia; el costo solo si el formulario lo trae", async () => {
    rpc.mockResolvedValue({ data: { producto_id: "p", codigo: "LC-CAR-SAM-10001", repetido: true }, error: null })

    const r = await crearProductoConCodigo(
      { code: " LC-CAR-SAM-10001 ", name: " Cargador ", price: "100", minStock: "5", supplierId: "", stock: 0 },
      { clave: "k", categoriaId: "c", marcaId: "m", ubicacionId: "bodega" }
    )

    expect(r).toEqual({ id: "p", codigo: "LC-CAR-SAM-10001", repetido: true })
    expect(rpc.mock.calls[0][1]).toEqual({
      p_clave: "k", p_categoria: "c", p_marca: "m", p_codigo: "LC-CAR-SAM-10001", p_nombre: "Cargador", p_precio: 100,
      p_costo: null, p_stock_minimo: 5, p_proveedor: null, p_ubicacion: null, p_existencia: 0,
    })
  })

  it("SK004 trae el siguiente código; los demás rechazos de negocio, el mensaje de la base", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { code: "SK004", message: "El código X ya no está disponible.", details: "LC-CAR-SAM-10002" } })

    const ocupado = await crearProductoConCodigo({ code: "X", name: "Y" }, { clave: "k" }).catch((e) => e)

    expect(ocupado).toBeInstanceOf(ErrorDeCodigo)
    expect([ocupado.motivo, ocupado.sugerido, ocupado.message]).toEqual(["codigo-no-disponible", "LC-CAR-SAM-10002", "El código X ya no está disponible."])

    rpc.mockResolvedValueOnce({ data: null, error: { code: "SK005", message: "La categoría «Cargadores» agotó su rango" } })
    expect((await sugerirCodigo({}).catch((e) => e)).motivo).toBe("rango-agotado")

    rpc.mockResolvedValueOnce({ data: null, error: { code: "42501", message: "detalle interno" } })
    expect((await sugerirCodigo({}).catch((e) => e)).message).toBe("No tienes permiso para generar el código.")

    rpc.mockResolvedValueOnce({ data: null, error: { message: "Failed to fetch" } })
    expect((await sugerirCodigo({}).catch((e) => e)).message).toBe("No se pudo generar el código.")
  })

  it("las altas de la 0063 envían solo nombre y código y traducen lo creado", async () => {
    rpc.mockResolvedValueOnce({ data: { id: "c", nombre: "Baterías", prefijo: "BAT", bloque: 7, rango_desde: 70001, rango_hasta: 79999 }, error: null })
    rpc.mockResolvedValueOnce({ data: { id: "m", nombre: "Genérica", abreviatura: "GEN" }, error: null })

    expect(await crearCategoria({ name: "Baterías", prefix: "BAT" })).toEqual({ id: "c", name: "Baterías", prefix: "BAT", block: 7, from: 70001, to: 79999 })
    expect(await crearMarca({ name: "Genérica", abbreviation: "GEN" })).toEqual({ id: "m", name: "Genérica", abbreviation: "GEN" })
    expect(rpc.mock.calls).toEqual([
      ["crear_categoria_de_producto", { p_nombre: "Baterías", p_prefijo: "BAT" }],
      ["crear_marca_de_producto", { p_nombre: "Genérica", p_abreviatura: "GEN" }],
    ])
  })

  it("SK009 dice qué se repite; sin permiso, el mensaje propio", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { code: "SK009", message: "El prefijo BAT ya es de la categoría «Baterías». Elige otro.", details: "prefijo" } })

    const repetido = await crearCategoria({ name: "Batidoras", prefix: "BAT" }).catch((e) => e)

    expect([repetido.motivo, repetido.campo, repetido.sugerido]).toEqual(["ya-en-uso", "prefijo", null])

    rpc.mockResolvedValueOnce({ data: null, error: { code: "42501", message: "x" } })
    expect((await crearMarca({ name: "X", abbreviation: "XX" }).catch((e) => e)).message).toBe("No tienes permiso para crear la marca.")
  })
})
