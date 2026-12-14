import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"

import { AuthContext, ReabastecimientoContext } from "../context/contexts"

const api = vi.hoisted(() => ({
  traerNecesidades: vi.fn(),
  guardarMinimo: vi.fn(),
  traerConfiguracion: vi.fn(),
  configurarUbicacion: vi.fn(),
}))

vi.mock("../lib/api/reabastecimiento", async (original) => ({ ...(await original()), ...api }))

const { ErrorDeReabastecimiento } = await import("../lib/api/reabastecimiento")
const { default: Reabastecimiento } = await import("./Reabastecimiento")

/*
  La página de Reabastecimiento (0064) con lo que la base devolvería. Lo que se
  comprueba es lo que ve cada quien: el vendedor su ubicación y sus mínimos, el
  administrador además el consolidado y la configuración. Nada de costos.
*/
const BODEGA = { id: "bodega", name: "Bodega" }
const STORE = { id: "store", name: "Store" }

const fila = (extra) => ({
  locationId: "bodega",
  locationName: "Bodega",
  productId: "p1",
  code: "SKU-1",
  name: "Cargador",
  category: "Cargadores",
  stock: 10,
  hasCell: true,
  minimum: 5,
  version: 1,
  shortfall: 0,
  inTransit: 0,
  netShortfall: 0,
  status: "normal",
  covered: false,
  updatedBy: null,
  updatedAt: null,
  ...extra,
})

const FILAS = [
  fila({ productId: "p-ago", code: "AGO-1", name: "Batería", stock: 0, minimum: 100, version: 3, shortfall: 100, netShortfall: 100, status: "agotado" }),
  fila({ productId: "p-bajo", code: "BAJ-1", name: "Funda", category: "Fundas", stock: 80, minimum: 100, shortfall: 20, netShortfall: 20, status: "bajo" }),
  fila({ productId: "p-cub", code: "CUB-1", name: "Cable", stock: 40, minimum: 50, shortfall: 10, inTransit: 10, status: "bajo", covered: true }),
  fila({ productId: "p-norm", code: "NOR-1", name: "Mica", stock: 150, minimum: 100 }),
  fila({ productId: "p-sin", code: "SIN-1", name: "Audífonos", minimum: null, version: null, status: "sin_configurar", hasCell: false, stock: 0 }),
]

const FILAS_STORE = [
  fila({ locationId: "store", locationName: "Store", productId: "p-ago", code: "AGO-1", name: "Batería", stock: 3, minimum: 5, shortfall: 2, netShortfall: 2, status: "bajo" }),
]

const resumenDe = (extra = {}) => ({
  acceso: true,
  administrador: false,
  propia: BODEGA,
  ubicaciones: [BODEGA],
  porReabastecer: 3,
  ...extra,
})

function montar({ resumen = resumenDe(), rol = "vendedor", cargado = true } = {}) {
  const auth = { user: { id: `u-${rol}`, role: rol, locationId: "bodega" }, hasPermission: () => rol === "admin", isAdmin: rol === "admin" }
  const reab = { resumen, cargado, actualizadoEn: new Date(2026, 11, 14, 9, 30), recargar: vi.fn() }

  render(
    <AuthContext.Provider value={auth}>
      <ReabastecimientoContext.Provider value={reab}>
        <Reabastecimiento />
      </ReabastecimientoContext.Provider>
    </AuthContext.Provider>
  )

  return reab
}

const filasDeLaTabla = () => within(screen.getByRole("table")).getAllByRole("row").slice(1)
const nombres = () => filasDeLaTabla().map((r) => within(r).getAllByRole("cell")[0].textContent)

beforeEach(() => {
  Object.values(api).forEach((f) => f.mockReset())
  api.traerNecesidades.mockResolvedValue(FILAS)
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe("acceso", () => {
  it("sin acceso no muestra nada de la lista ni la pide", () => {
    montar({ resumen: { acceso: false } })

    expect(screen.getByText(/no está disponible para tu ubicación/i)).toBeInTheDocument()
    expect(api.traerNecesidades).not.toHaveBeenCalled()
  })

  it("sin conexión y sin acceso conocido, dice que necesita conexión", () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false)
    montar({ resumen: { acceso: false } })

    expect(screen.getByText(/necesita conexión/i)).toBeInTheDocument()
  })
})

describe("vendedor de Bodega", () => {
  it("ve su ubicación, sin pestañas, con lo que hay que reabastecer primero", async () => {
    montar()

    await waitFor(() => expect(screen.getByRole("table")).toBeInTheDocument())

    expect(screen.queryByRole("tablist")).not.toBeInTheDocument()
    expect(screen.getByText(/Ubicación:/).textContent).toContain("Bodega")
    expect(nombres()).toEqual(["Batería", "Funda", "Cable"])
    expect(screen.getAllByRole("columnheader").map((c) => c.textContent)).toEqual(
      expect.arrayContaining(["SKU", "Producto", "Categoría", "Existencia", "Mínimo", "Faltante", "En tránsito", "Estado"])
    )
    expect(document.body.textContent).not.toMatch(/costo/i)
  })

  it("distingue agotado, stock bajo y lo cubierto por traslado", async () => {
    montar()
    await waitFor(() => expect(screen.getByRole("table")).toBeInTheDocument())

    const [ago, bajo, cub] = filasDeLaTabla()

    expect(ago.textContent).toContain("Agotado")
    expect(bajo.textContent).toContain("Stock bajo")
    expect(cub.textContent).toContain("Stock bajo")
    expect(cub.textContent).toContain("Cubierto por traslado")
  })

  it("los indicadores cuentan lo de su ubicación", async () => {
    montar()
    await waitFor(() => expect(screen.getByRole("table")).toBeInTheDocument())

    const valor = (id) => document.querySelector(`[data-indicador="${id}"] .value`).textContent

    expect(valor("por-reabastecer")).toBe("3")
    expect(valor("agotados")).toBe("1")
    expect(valor("faltante")).toBe("130")
    expect(valor("en-transito")).toBe("10")
    expect(valor("sin-configurar")).toBe("1")
  })

  it("filtra por estado, categoría y busca por SKU", async () => {
    montar()
    await waitFor(() => expect(screen.getByRole("table")).toBeInTheDocument())

    fireEvent.change(screen.getByLabelText(/filtrar por estado/i), { target: { value: "sin_configurar" } })
    expect(nombres()).toEqual(["Audífonos"])
    expect(filasDeLaTabla()[0].textContent).toContain("sin registro")

    fireEvent.change(screen.getByLabelText(/filtrar por estado/i), { target: { value: "todos" } })
    fireEvent.change(screen.getByLabelText(/filtrar por categoría/i), { target: { value: "Fundas" } })
    expect(nombres()).toEqual(["Funda"])

    fireEvent.change(screen.getByLabelText(/filtrar por categoría/i), { target: { value: "" } })
    fireEvent.change(screen.getByLabelText(/buscar por sku/i), { target: { value: "nor-1" } })
    expect(nombres()).toEqual(["Mica"])
  })

  it("configura el mínimo de un producto sin configurar con su versión, y recarga", async () => {
    api.guardarMinimo.mockResolvedValue({ minimum: 80, version: 1, previous: null, unchanged: false })
    const escuchado = vi.fn()
    window.addEventListener("lunacell:reabastecimiento-cambio", escuchado)

    montar()
    await waitFor(() => expect(screen.getByRole("table")).toBeInTheDocument())
    fireEvent.change(screen.getByLabelText(/filtrar por estado/i), { target: { value: "sin_configurar" } })

    fireEvent.click(screen.getByRole("button", { name: /configurar el mínimo de audífonos en bodega/i }))
    const dialogo = screen.getByRole("dialog")
    fireEvent.change(within(dialogo).getByLabelText(/stock mínimo en bodega/i), { target: { value: "80" } })

    await act(async () => {
      fireEvent.click(within(dialogo).getByRole("button", { name: /guardar mínimo/i }))
    })

    expect(api.guardarMinimo).toHaveBeenCalledWith({ productoId: "p-sin", ubicacionId: "bodega", minimo: 80, version: null })
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    expect(screen.getByText(/mínimo de audífonos en bodega: 80/i)).toBeInTheDocument()
    expect(api.traerNecesidades).toHaveBeenCalledTimes(2)
    expect(escuchado).toHaveBeenCalled()

    window.removeEventListener("lunacell:reabastecimiento-cambio", escuchado)
  })

  it.each(["-1", "2.5", ""])("no envía un mínimo inválido (%s)", async (valor) => {
    montar()
    await waitFor(() => expect(screen.getByRole("table")).toBeInTheDocument())

    fireEvent.click(screen.getByRole("button", { name: /cambiar el mínimo de batería/i }))
    fireEvent.change(screen.getByLabelText(/stock mínimo en bodega/i), { target: { value: valor } })
    fireEvent.click(screen.getByRole("button", { name: /guardar mínimo/i }))

    expect(await screen.findByText(/cantidad entera de 0 en adelante/i)).toBeInTheDocument()
    expect(api.guardarMinimo).not.toHaveBeenCalled()
  })

  it("si otro vendedor lo cambió, muestra el valor vigente y guarda con la versión nueva", async () => {
    api.guardarMinimo
      .mockRejectedValueOnce(new ErrorDeReabastecimiento("Otro usuario cambió este mínimo.", "cambio-concurrente", { minimo: 120, version: 4, por: "Luis" }))
      .mockResolvedValueOnce({ minimum: 150, version: 5, previous: 120, unchanged: false })

    montar()
    await waitFor(() => expect(screen.getByRole("table")).toBeInTheDocument())

    fireEvent.click(screen.getByRole("button", { name: /cambiar el mínimo de batería/i }))
    fireEvent.change(screen.getByLabelText(/stock mínimo en bodega/i), { target: { value: "80" } })
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /guardar mínimo/i }))
    })

    expect(api.guardarMinimo).toHaveBeenLastCalledWith({ productoId: "p-ago", ubicacionId: "bodega", minimo: 80, version: 3 })
    expect(screen.getByRole("alert").textContent).toMatch(/Luis acaba de cambiar este mínimo a 120/)
    expect(screen.getByLabelText(/stock mínimo en bodega/i)).toHaveValue(120)

    fireEvent.change(screen.getByLabelText(/stock mínimo en bodega/i), { target: { value: "150" } })
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /guardar mínimo/i }))
    })

    expect(api.guardarMinimo).toHaveBeenLastCalledWith({ productoId: "p-ago", ubicacionId: "bodega", minimo: 150, version: 4 })
  })

  it("sin conexión avisa con la hora de lo que muestra y no deja cambiar mínimos", async () => {
    montar()
    await waitFor(() => expect(screen.getByRole("table")).toBeInTheDocument())

    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false)
    act(() => {
      window.dispatchEvent(new Event("offline"))
    })

    expect(screen.getByText(/sin conexión/i).textContent).toMatch(/puede haber cambiado/)
    expect(screen.queryByRole("button", { name: /mínimo de/i })).not.toBeInTheDocument()
  })

  it("si no hay nada que reabastecer lo dice, y señala los que no tienen mínimo", async () => {
    api.traerNecesidades.mockResolvedValue([FILAS[3], FILAS[4]])
    montar()

    expect(await screen.findByText("Nada por reabastecer")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: /ver productos sin configurar/i }))
    expect(nombres()).toEqual(["Audífonos"])
  })

  it("si la lista no se puede cargar, lo dice", async () => {
    api.traerNecesidades.mockRejectedValue(new ErrorDeReabastecimiento("No se pudo cargar la lista de Reabastecimiento.", "fallo"))
    montar()

    expect(await screen.findByText(/no se pudo cargar reabastecimiento/i)).toBeInTheDocument()
  })
})

describe("administrador", () => {
  const resumenAdmin = resumenDe({ administrador: true, propia: BODEGA, ubicaciones: [BODEGA, STORE] })

  beforeEach(() => {
    api.traerNecesidades.mockResolvedValue([...FILAS, ...FILAS_STORE])
  })

  it("tiene Consolidado, una pestaña por ubicación habilitada y Configuración", async () => {
    montar({ resumen: resumenAdmin, rol: "admin" })

    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(["Consolidado", "Bodega", "Store", "Configuración"])
    await waitFor(() => expect(screen.getByRole("table")).toBeInTheDocument())
  })

  it("el consolidado: una fila por producto, cada ubicación aparte y el faltante total", async () => {
    montar({ resumen: resumenAdmin, rol: "admin" })
    await waitFor(() => expect(screen.getByRole("table")).toBeInTheDocument())

    const bateria = filasDeLaTabla().find((r) => r.textContent.includes("Batería"))
    const celdas = within(bateria).getAllByRole("cell")

    expect(celdas[3].textContent).toMatch(/^0 \/ 100/)
    expect(celdas[4].textContent).toMatch(/^3 \/ 5/)
    expect(celdas[5].textContent).toBe("102")
    expect(screen.getByText(/no es una cantidad de compra/i)).toBeInTheDocument()
    expect(document.querySelector('[data-indicador="por-reabastecer"] .sub-val').textContent).toBe("4 necesidades por ubicación")
    expect(screen.queryByRole("button", { name: /mínimo de/i })).not.toBeInTheDocument()
  })

  it("en la pestaña de una ubicación ve y configura solo esa", async () => {
    montar({ resumen: resumenAdmin, rol: "admin" })
    await waitFor(() => expect(screen.getByRole("table")).toBeInTheDocument())

    fireEvent.click(screen.getByRole("tab", { name: "Store" }))

    expect(nombres()).toEqual(["Batería"])
    expect(screen.getByRole("button", { name: /cambiar el mínimo de batería en store/i })).toBeInTheDocument()
  })

  it("habilita y deshabilita ubicaciones desde Configuración", async () => {
    api.traerConfiguracion.mockResolvedValue([
      { id: "bodega", name: "Bodega", type: "bodega", enabled: true, updatedBy: "Admin", sellers: 3 },
      { id: "ruta", name: "Ruta local", type: "camion", enabled: false, updatedBy: null, sellers: 1 },
    ])
    api.configurarUbicacion.mockResolvedValue({ enabled: true, unchanged: false })

    const reab = montar({ resumen: resumenAdmin, rol: "admin" })
    fireEvent.click(screen.getByRole("tab", { name: "Configuración" }))

    await screen.findByText("Ruta local")
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /habilitar reabastecimiento en ruta local/i }))
    })

    expect(api.configurarUbicacion).toHaveBeenCalledWith("ruta", true)
    expect(api.traerConfiguracion).toHaveBeenCalledTimes(2)
    expect(reab.recargar).toHaveBeenCalled()
  })

  it("sin ubicaciones habilitadas lo dice y deja la configuración a mano", async () => {
    montar({ resumen: resumenDe({ administrador: true, propia: null, ubicaciones: [] }), rol: "admin" })

    expect(await screen.findByText("Ninguna ubicación habilitada")).toBeInTheDocument()
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(["Consolidado", "Configuración"])
  })
})
