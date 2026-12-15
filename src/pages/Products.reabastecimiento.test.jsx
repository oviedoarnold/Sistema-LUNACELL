import { beforeEach, describe, expect, it, vi } from "vitest"
import { act, fireEvent, screen, within } from "@testing-library/react"
import Swal from "sweetalert2"

import { AuthProvider } from "../context/AuthContext"
import { ReabastecimientoContext } from "../context/contexts"
import LocationsProvider from "../context/LocationsContext"
import ProductProvider from "../context/ProductContext"
import { renderizarPantalla } from "../test/pantallas"
import Products from "./Products"

vi.mock("../lib/supabase", () => ({
  get supabase() {
    return globalThis.__supabaseFalso
  },
  hayConexionConfigurada: true,
}))

/*
  El stock mínimo de Reabastecimiento (0064) en «Nuevo producto»: es de una ubicación,
  se nombra, no reemplaza ni copia el mínimo general, y si no se puede guardar el
  producto queda creado una sola vez y se dice dónde terminarlo.
*/
const BODEGA = { id: "bodega", name: "Bodega", type: "bodega" }
const STORE = { id: "store", name: "Store", type: "tienda" }
const PRODUCTOS = [{ id: "p1", code: "M-001", name: "Martillo", category: "Herramientas", price: 180, stock: 0, minStock: 5, supplierId: "" }]

const VENDEDOR = { acceso: true, administrador: false, propia: { id: "bodega", name: "Bodega" }, ubicaciones: [{ id: "bodega", name: "Bodega" }], porReabastecer: 0 }
const ADMIN = { acceso: true, administrador: true, propia: { id: "bodega", name: "Bodega" }, ubicaciones: [{ id: "bodega", name: "Bodega" }], porReabastecer: 0 }

function renderizar({ resumen = VENDEDOR, rol = "vendedor", guardarMinimo } = {}) {
  const guardar =
    guardarMinimo || ((a) => ({ data: { minimo: a.p_minimo, version: 1, anterior: null, sin_cambios: false }, error: null }))

  return renderizarPantalla(
    <ReabastecimientoContext.Provider value={{ resumen, cargado: true, actualizadoEn: null, recargar: () => {} }}>
      <AuthProvider>
        <ProductProvider>
          <LocationsProvider>
            <Products />
          </LocationsProvider>
        </ProductProvider>
      </AuthProvider>
    </ReabastecimientoContext.Provider>,
    {
      productos: PRODUCTOS,
      ubicaciones: [BODEGA, STORE],
      ubicacionOperativa: "bodega",
      rolDelUsuario: rol,
      permisosDelUsuario: rol === "admin" ? [] : ["products", "inventory-own"],
      rpcsExtra: { guardar_minimo_de_reabastecimiento: vi.fn(guardar) },
      esperar: ["productos_con_stock", "ubicaciones"],
    }
  )
}

const escribir = (etiqueta, valor) => fireEvent.change(screen.getByLabelText(etiqueta), { target: { value: valor } })
const pulsar = (nombre) =>
  act(async () => {
    fireEvent.click(screen.getByRole("button", { name: nombre }))
  })
const llamadas = (falso) => falso.rpc.mock.calls.filter(([n]) => n === "guardar_minimo_de_reabastecimiento")
const campoDelMinimo = () => screen.queryByLabelText(/stock mínimo en .* \(reabastecimiento\)/i)

async function nuevo({ minimo, existencia = "12" } = {}) {
  await pulsar(/nuevo producto/i)
  escribir(/^código$/i, "B-500")
  escribir(/^nombre$/i, "Batería")
  escribir(/^categoría$/i, "Baterías")
  escribir(/^existencia inicial$/i, existencia)
  escribir(/^ubicación de la existencia$/i, "bodega")
  if (minimo !== undefined) escribir(/stock mínimo en bodega/i, minimo)
}

beforeEach(() => {
  Swal.fire.mockClear()
})

describe("Nuevo producto · stock mínimo por ubicación", () => {
  it("el vendedor ve el mínimo de su ubicación, nombrada, aparte del mínimo general", async () => {
    await renderizar()
    await pulsar(/nuevo producto/i)

    expect(campoDelMinimo()).toBeInTheDocument()
    expect(screen.getByLabelText(/stock mínimo en bodega \(reabastecimiento\)/i)).toHaveAccessibleDescription(/solo para bodega/i)
    expect(screen.getByLabelText(/^stock mínimo general$/i)).toHaveAccessibleDescription(/no es el mínimo de reabastecimiento/i)
    expect(document.body.textContent).not.toMatch(/\bcosto\b/i)
  })

  it.each(["0", "5", "50", "80", "100", "200"])("guarda el mínimo %s en su ubicación con el id del producto creado", async (minimo) => {
    const { falso } = await renderizar()

    await nuevo({ minimo })
    await pulsar(/guardar producto/i)

    const creado = falso.datos.productos.find((p) => p.codigo === "B-500")
    const [[, args]] = llamadas(falso)

    expect(args).toEqual({ p_producto: creado.id, p_ubicacion: "bodega", p_minimo: Number(minimo), p_version: null })
    // El mínimo general queda como estaba en el formulario: no se copia.
    expect(creado.stock_minimo).toBe(5)
    expect(Swal.fire).toHaveBeenLastCalledWith(expect.objectContaining({ icon: "success", text: `Stock mínimo en Bodega: ${minimo}.` }))
  })

  it("vacío crea el producto sin mínimo (queda «sin configurar»)", async () => {
    const { falso } = await renderizar()

    await nuevo()
    await pulsar(/guardar producto/i)

    expect(falso.datos.productos.map((p) => p.codigo)).toContain("B-500")
    expect(llamadas(falso)).toHaveLength(0)
  })

  it("un mínimo inválido no crea nada", async () => {
    const { falso } = await renderizar()

    await nuevo({ minimo: "-3" })
    await pulsar(/guardar producto/i)

    expect(falso.datos.productos.map((p) => p.codigo)).not.toContain("B-500")
    expect(Swal.fire).toHaveBeenLastCalledWith(expect.objectContaining({ title: "Stock mínimo inválido" }))
  })

  it("si el mínimo no se guarda, el producto queda creado una sola vez y se dice dónde terminarlo", async () => {
    const { falso } = await renderizar({ guardarMinimo: () => ({ data: null, error: { code: "08006", message: "connection failure" } }) })
    vi.spyOn(console, "error").mockImplementation(() => {})

    await nuevo({ minimo: "80" })
    await pulsar(/guardar producto/i)

    expect(falso.datos.productos.filter((p) => p.codigo === "B-500")).toHaveLength(1)
    expect(Swal.fire).toHaveBeenLastCalledWith(
      expect.objectContaining({ icon: "warning", title: "Producto agregado sin su stock mínimo", text: expect.stringMatching(/Configúralo en Reabastecimiento; no vuelvas a crear el producto/) })
    )
  })

  it("al editar un producto que ya existe no se ofrece: el mínimo se cambia en Reabastecimiento", async () => {
    await renderizar()

    const fila = screen.getByText("Martillo").closest("tr")
    await act(async () => {
      fireEvent.click(within(fila).getByRole("button", { name: /editar/i }))
    })

    expect(campoDelMinimo()).not.toBeInTheDocument()
  })

  it("sin Reabastecimiento en su ubicación no aparece", async () => {
    await renderizar({ resumen: { acceso: false } })
    await pulsar(/nuevo producto/i)

    expect(campoDelMinimo()).not.toBeInTheDocument()
    expect(screen.getByLabelText(/^stock mínimo general$/i)).toBeInTheDocument()
  })

  it("el administrador lo ve para la ubicación elegida si está habilitada, y no si no lo está", async () => {
    await renderizar({ resumen: ADMIN, rol: "admin" })
    await pulsar(/nuevo producto/i)

    escribir(/^ubicación de la existencia$/i, "bodega")
    expect(screen.getByLabelText(/stock mínimo en bodega \(reabastecimiento\)/i)).toBeInTheDocument()

    escribir(/^ubicación de la existencia$/i, "store")
    expect(campoDelMinimo()).not.toBeInTheDocument()
  })
})
