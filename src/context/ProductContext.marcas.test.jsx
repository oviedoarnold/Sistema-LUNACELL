import { describe, it, expect, vi } from "vitest"
import { renderHook, act, waitFor } from "@testing-library/react"
import { useContext } from "react"

import { AuthProvider } from "./AuthContext"
import ProductProvider from "./ProductContext"
import { ProductContext } from "./contexts"
import { EMPRESA, esperarQueSeAsiente, montarDatos } from "../test/pantallas"

vi.mock("../lib/supabase", () => ({
  get supabase() {
    return globalThis.__supabaseFalso
  },
  hayConexionConfigurada: true,
}))

/*
  Las marcas para el filtro (0071) se cargan aparte: no retrasan los productos, si
  fallan solo quedan en null, y se vuelven a leer al guardar un producto o al avisar
  de un cambio de marca.
*/
const CARGADOR = { id: "p1", code: "CAR-1", name: "Cargador", category: "Cargador", brandId: "m1", price: 100, stock: 0, minStock: 1 }

const MARCAS = [
  { id: "m1", empresa_id: EMPRESA, nombre: "Samsung" },
  { id: "m2", empresa_id: EMPRESA, nombre: "DADU" },
]

function Envoltura({ children }) {
  return (
    <AuthProvider>
      <ProductProvider>{children}</ProductProvider>
    </AuthProvider>
  )
}

async function montar(datos = {}) {
  const falso = montarDatos({ productos: [CARGADOR], tablasExtra: { marcas_producto: MARCAS }, ...datos })
  const vista = renderHook(() => useContext(ProductContext), { wrapper: Envoltura })

  await waitFor(() => expect(vista.result.current.cargando).toBe(false))
  await esperarQueSeAsiente(falso)

  return { ...vista, falso }
}

const llamadasAMarcas = (falso) => falso.rpc.mock.calls.filter(([nombre]) => nombre === "marcas_para_buscar_productos").length

describe("ProductContext: marcas para el filtro", () => {
  it("carga la marca de cada producto aparte de los productos", async () => {
    const { result } = await montar()

    await waitFor(() => expect(result.current.marcasDeProductos?.get("p1")).toBe("Samsung"))
    expect(result.current.products.map((p) => p.id)).toEqual(["p1"])
  })

  it("si fallan, los productos cargan igual y las marcas quedan en null", async () => {
    const { result, falso } = await montar({ fallarEn: { marcas_para_buscar_productos: { rpc: { message: "caída" } } } })

    await waitFor(() => expect(llamadasAMarcas(falso)).toBeGreaterThan(0))
    expect(result.current.products).toHaveLength(1)
    expect(result.current.marcasDeProductos).toBeNull()
  })

  it("se vuelven a leer al guardar un producto con otra marca", async () => {
    const { result } = await montar()
    await waitFor(() => expect(result.current.marcasDeProductos?.get("p1")).toBe("Samsung"))

    await act(async () => {
      await result.current.editarProducto("p1", { ...CARGADOR, brandId: "m2" })
    })

    await waitFor(() => expect(result.current.marcasDeProductos?.get("p1")).toBe("DADU"))
  })

  it("refrescarMarcas las vuelve a pedir (al cambiar una marca en Categorías y marcas)", async () => {
    const { result, falso } = await montar()
    await waitFor(() => expect(result.current.marcasDeProductos).not.toBeNull())
    const antes = llamadasAMarcas(falso)

    falso.datos.marcas_producto[0].nombre = "Samsung Electronics"

    act(() => result.current.refrescarMarcas())

    await waitFor(() => expect(result.current.marcasDeProductos?.get("p1")).toBe("Samsung Electronics"))
    expect(llamadasAMarcas(falso)).toBeGreaterThan(antes)
  })
})
