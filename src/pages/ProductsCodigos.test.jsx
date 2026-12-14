import { describe, it, expect, vi, beforeEach } from "vitest"
import { screen, fireEvent, act, within } from "@testing-library/react"
import Swal from "sweetalert2"

import { AuthProvider } from "../context/AuthContext"
import ProductProvider from "../context/ProductContext"
import LocationsProvider from "../context/LocationsContext"
import { renderizarPantalla } from "../test/pantallas"
import Products from "./Products"

vi.mock("../lib/supabase", () => ({
  get supabase() {
    return globalThis.__supabaseFalso
  },
  hayConexionConfigurada: true,
}))

/*
  El código automático en el formulario real de Products (0062). El catálogo viene de
  la base: aquí, de las tablas de la prueba. Lo que se comprueba es lo que ve y envía
  la pantalla; candados, permisos y no reutilización se prueban contra PostgreSQL.
*/

const BODEGA = { id: "bodega", name: "Lunacell Bodega", type: "bodega" }

const CATEGORIAS = [
  { id: "cat-car", nombre: "Cargadores", prefijo: "CAR", bloque: 1, activa: true, ultimo_numero: null },
  { id: "cat-cab", nombre: "Cables", prefijo: "CAB", bloque: 2, activa: true, ultimo_numero: 20004 },
  { id: "cat-vieja", nombre: "Fundas", prefijo: "FUN", bloque: 5, activa: false, ultimo_numero: null },
]

const MARCAS = [
  { id: "m-sam", nombre: "Samsung", abreviatura: "SAM", activa: true },
  { id: "m-app", nombre: "Apple", abreviatura: "APP", activa: true },
  { id: "m-old", nombre: "Nokia", abreviatura: "NOK", activa: false },
]

const PRODUCTOS = [
  { id: "p1", code: "LCCUBOESAM", name: "Cubo Iphone", category: "cargador", price: 180, stock: 0, minStock: 5, supplierId: "" },
]

function renderizar({ categorias = CATEGORIAS, marcas = MARCAS, productos = PRODUCTOS, marcaDe = {}, rpcsExtra = {} } = {}) {
  return renderizarPantalla(
    <AuthProvider>
      <ProductProvider>
        <LocationsProvider>
          <Products />
        </LocationsProvider>
      </ProductProvider>
    </AuthProvider>,
    {
      productos,
      ubicaciones: [BODEGA],
      ubicacionOperativa: "bodega",
      tablasExtra: { categorias_producto: categorias, marcas_producto: marcas },
      rpcsExtra,
      esperar: ["productos_con_stock", "ubicaciones"],
    }
  ).then((r) => {
    r.falso.datos.productos = r.falso.datos.productos.map((p) => ({ ...p, marca_id: marcaDe[p.id] ?? null }))

    return r
  })
}

const escribir = (etiqueta, valor) => fireEvent.change(screen.getByLabelText(etiqueta), { target: { value: valor } })
const botonGenerar = () => screen.getByRole("button", { name: /generar código/i })
const codigo = () => screen.getByLabelText(/^código$/i).value
const llamadas = (falso, nombre) => falso.rpc.mock.calls.filter(([n]) => n === nombre)

const abrirNuevo = () =>
  act(async () => {
    fireEvent.click(screen.getByRole("button", { name: /nuevo producto/i }))
  })

const generar = () =>
  act(async () => {
    fireEvent.click(botonGenerar())
  })

const guardar = () =>
  act(async () => {
    fireEvent.click(screen.getByRole("button", { name: /guardar producto/i }))
  })

async function nuevoConCodigo(categoria = "Cargadores", marca = "m-sam") {
  await abrirNuevo()
  escribir(/^nombre$/i, "Cargador rápido")
  escribir(/^categoría$/i, categoria)
  escribir(/^marca$/i, marca)
  await generar()
}

beforeEach(() => {
  Swal.fire.mockClear()
})

describe("Products: código automático", () => {
  it("el botón explica qué falta y se habilita con una categoría activa del catálogo y una marca", async () => {
    await renderizar()
    await abrirNuevo()

    expect(botonGenerar()).toBeDisabled()
    expect(botonGenerar()).toHaveAccessibleDescription(/elige una categoría activa del catálogo/i)

    escribir(/^categoría$/i, "  cargadores ")
    expect(botonGenerar()).toBeDisabled()
    expect(botonGenerar()).toHaveAccessibleDescription(/elige también la marca/i)

    escribir(/^marca$/i, "m-sam")
    expect(botonGenerar()).toBeEnabled()

    // Una categoría desactivada o fuera del catálogo no genera, pero se puede escribir.
    escribir(/^categoría$/i, "Fundas")
    expect(botonGenerar()).toBeDisabled()
    escribir(/^categoría$/i, "vidrio templado")
    expect(botonGenerar()).toBeDisabled()
    expect(screen.getByText(/no está en el catálogo: se guarda como texto/i)).toBeInTheDocument()
  })

  it("solo ofrece las categorías y marcas activas", async () => {
    const { container } = await renderizar()

    await abrirNuevo()

    expect([...container.querySelectorAll("#products-categorias-catalogo option")].map((o) => o.value)).toEqual(["Cargadores", "Cables"])
    expect(within(screen.getByLabelText(/^marca$/i)).getAllByRole("option").map((o) => o.textContent)).toEqual([
      "— Sin marca —",
      "Samsung (SAM)",
      "Apple (APP)",
    ])
  })

  it("genera el siguiente código de la categoría y pedirlo otra vez no consume nada", async () => {
    const { falso } = await renderizar()

    await nuevoConCodigo("Cables")
    expect(codigo()).toBe("LC-CAB-SAM-20005")
    expect(screen.getByText(/código generado para cables · samsung\. se asigna al guardar/i)).toBeInTheDocument()

    await generar()
    await generar()

    expect(codigo()).toBe("LC-CAB-SAM-20005")
    expect(llamadas(falso, "sugerir_codigo_de_producto")).toHaveLength(3)
    expect(llamadas(falso, "crear_producto_con_codigo")).toHaveLength(0)
    expect(falso.datos.categorias_producto.find((c) => c.id === "cat-cab").ultimo_numero).toBe(20004)
  })

  it("cancelar no registra nada ni consume el número", async () => {
    const { falso } = await renderizar()

    await nuevoConCodigo()
    fireEvent.click(screen.getByRole("button", { name: /cancelar/i }))

    expect(llamadas(falso, "crear_producto_con_codigo")).toHaveLength(0)
    expect(falso.datos.productos).toHaveLength(1)
    expect(falso.datos.categorias_producto.find((c) => c.id === "cat-car").ultimo_numero).toBeNull()
  })

  it("guarda con el alta automática: código, categoría, marca, clave y existencia inicial en una llamada", async () => {
    const { falso } = await renderizar()

    await nuevoConCodigo()
    escribir(/^existencia inicial$/i, "6")
    escribir(/^ubicación de la existencia$/i, "bodega")
    await guardar()

    const [[, argumentos]] = llamadas(falso, "crear_producto_con_codigo")

    expect(argumentos).toMatchObject({
      p_categoria: "cat-car",
      p_marca: "m-sam",
      p_codigo: "LC-CAR-SAM-10001",
      p_nombre: "Cargador rápido",
      p_ubicacion: "bodega",
      p_existencia: 6,
    })
    expect(argumentos.p_clave).toMatch(/^[0-9a-f-]{36}$/)
    expect(llamadas(falso, "registrar_movimiento_ubicacion")).toHaveLength(0)
    expect(falso.datos.productos.find((p) => p.codigo === "LC-CAR-SAM-10001")).toMatchObject({ categoria: "Cargadores", marca_id: "m-sam" })
    expect(falso.datos.inventario_ubicacion).toEqual([expect.objectContaining({ producto_id: expect.any(String), ubicacion_id: "bodega", cantidad: 6 })])
  })

  it("un reintento tras perder la respuesta usa la misma clave y no crea otro producto", async () => {
    let perdida = true
    const { falso } = await renderizar()
    const crear = falso.rpc.getMockImplementation()

    falso.rpc.mockImplementation(async (nombre, argumentos) => {
      const respuesta = await crear(nombre, argumentos)

      if (nombre === "crear_producto_con_codigo" && perdida) {
        perdida = false

        return { data: null, error: { message: "Failed to fetch" } }
      }

      return respuesta
    })

    await nuevoConCodigo()
    await guardar()
    expect(Swal.fire).toHaveBeenLastCalledWith(expect.objectContaining({ title: "No se pudo guardar" }))

    await guardar()

    const [primera, segunda] = llamadas(falso, "crear_producto_con_codigo").map(([, a]) => a)

    expect(segunda.p_clave).toBe(primera.p_clave)
    expect(falso.datos.productos.filter((p) => p.codigo === "LC-CAR-SAM-10001")).toHaveLength(1)
    expect(Swal.fire).toHaveBeenLastCalledWith(expect.objectContaining({ title: "Producto agregado" }))
  })

  it("cambiar la categoría o la marca retira el código generado", async () => {
    await renderizar()

    await nuevoConCodigo()
    escribir(/^marca$/i, "m-app")
    expect(codigo()).toBe("")

    await generar()
    expect(codigo()).toBe("LC-CAR-APP-10001")
    escribir(/^categoría$/i, "Cables")
    expect(codigo()).toBe("")
  })

  it("un código manual se conserva al cambiar la categoría o la marca y se guarda como siempre", async () => {
    const { falso } = await renderizar()

    await abrirNuevo()
    escribir(/^código$/i, "MANUAL-1")
    escribir(/^nombre$/i, "Funda")
    escribir(/^categoría$/i, "Cargadores")
    escribir(/^marca$/i, "m-sam")
    escribir(/^categoría$/i, "cobertor")
    expect(codigo()).toBe("MANUAL-1")

    await guardar()

    expect(llamadas(falso, "crear_producto_con_codigo")).toHaveLength(0)
    expect(falso.datos.productos.find((p) => p.codigo === "MANUAL-1")).toMatchObject({ categoria: "cobertor", marca_id: "m-sam" })
  })

  it("editar a mano el código generado lo vuelve manual", async () => {
    const { falso } = await renderizar()

    await nuevoConCodigo()
    escribir(/^código$/i, "LC-CAR-SAM-10001-B")
    expect(screen.getByText(/código manual: se guarda tal como lo escribiste/i)).toBeInTheDocument()

    await guardar()

    expect(llamadas(falso, "crear_producto_con_codigo")).toHaveLength(0)
    expect(falso.datos.productos.map((p) => p.codigo)).toContain("LC-CAR-SAM-10001-B")
  })

  it("si otro usuario usó el número, lo dice con el siguiente y no lo cambia sin confirmación", async () => {
    const { falso } = await renderizar()

    await nuevoConCodigo()

    // Mientras tanto, otro dispositivo guardó el 10001.
    falso.datos.categorias_producto = falso.datos.categorias_producto.map((c) => (c.id === "cat-car" ? { ...c, ultimo_numero: 10001 } : c))

    await guardar()

    expect(Swal.fire).toHaveBeenLastCalledWith(expect.objectContaining({
      title: "El código ya no está disponible",
      text: "El código LC-CAR-SAM-10001 ya no está disponible. El siguiente disponible es LC-CAR-SAM-10002.",
      confirmButtonText: "Usar LC-CAR-SAM-10002",
    }))
    expect(codigo()).toBe("LC-CAR-SAM-10001")
    expect(falso.datos.productos.map((p) => p.codigo)).not.toContain("LC-CAR-SAM-10002")

    Swal.fire.mockResolvedValueOnce({ isConfirmed: true })
    await guardar()
    expect(codigo()).toBe("LC-CAR-SAM-10002")
    expect(falso.datos.productos.map((p) => p.codigo)).not.toContain("LC-CAR-SAM-10002")

    await guardar()
    expect(falso.datos.productos.map((p) => p.codigo)).toContain("LC-CAR-SAM-10002")
  })

  it("sin categorías en el catálogo lo explica y el código manual sigue disponible", async () => {
    await renderizar({ categorias: [], marcas: [] })
    await abrirNuevo()

    expect(botonGenerar()).toBeDisabled()
    expect(botonGenerar()).toHaveAccessibleDescription(/crea la categoría con «nueva categoría» y la marca con «nueva marca»/i)
    expect(botonGenerar()).not.toHaveAccessibleDescription(/administrador/i)
    expect(screen.getByLabelText(/^código$/i)).toBeEnabled()
  })

  it("si el catálogo no carga, lo dice y deja escribir el código a mano", async () => {
    const { falso } = await renderizar()

    falso.rpc.mockImplementationOnce(() => Promise.resolve({ data: null, error: { code: "42501", message: "x" } }))
    await abrirNuevo()

    expect(botonGenerar()).toHaveAccessibleDescription(/no tienes permiso para cargar las categorías y marcas\. puedes escribir el código a mano/i)
  })
})

describe("Products: marca al editar", () => {
  const editar = () =>
    act(async () => {
      fireEvent.click(within(screen.getByText("Cubo Iphone").closest("tr")).getByRole("button", { name: /editar/i }))
    })

  it("no ofrece generar y muestra la marca guardada, aunque esté desactivada", async () => {
    await renderizar({ marcaDe: { p1: "m-old" } })
    await editar()

    expect(screen.queryByRole("button", { name: /generar código/i })).not.toBeInTheDocument()
    expect(screen.getByLabelText(/^marca$/i)).toHaveValue("m-old")
    expect(screen.getByRole("option", { name: "Nokia (NOK) · desactivada" })).toBeInTheDocument()
  })

  it("asignar la marca a un producto histórico no cambia su código ni su categoría", async () => {
    const { falso } = await renderizar()

    await editar()
    escribir(/^marca$/i, "m-app")
    await guardar()

    expect(falso.datos.productos.find((p) => p.id === "p1")).toMatchObject({ codigo: "LCCUBOESAM", categoria: "cargador", marca_id: "m-app" })
  })
})
