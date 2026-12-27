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
  «Nueva categoría» y «Nueva marca» en el formulario real de Products (0063), como
  vendedor con «products». Lo que se comprueba es lo que ve, conserva y envía la
  pantalla; permisos, bloques y concurrencia de verdad se prueban contra PostgreSQL.
*/

const BODEGA = { id: "bodega", name: "Lunacell Bodega", type: "bodega" }

const CATEGORIAS = [
  { id: "cat-car", nombre: "Cargadores", prefijo: "CAR", bloque: 1, activa: true, ultimo_numero: null },
  { id: "cat-vieja", nombre: "Fundas", prefijo: "FUN", bloque: 8, activa: false, ultimo_numero: null },
]

const MARCAS = [
  { id: "m-sam", nombre: "Samsung", abreviatura: "SAM", activa: true },
  { id: "m-old", nombre: "Nokia", abreviatura: "NOK", activa: false },
]

const PRODUCTOS = [{ id: "p1", code: "LCCUBOESAM", name: "Cubo Iphone", category: "cargador", price: 180, stock: 0, minStock: 5, supplierId: "" }]

function renderizar({ categorias = CATEGORIAS, marcas = MARCAS, rol = "vendedor" } = {}) {
  return renderizarPantalla(
    <AuthProvider>
      <ProductProvider>
        <LocationsProvider>
          <Products />
        </LocationsProvider>
      </ProductProvider>
    </AuthProvider>,
    {
      productos: PRODUCTOS,
      ubicaciones: [BODEGA],
      ubicacionOperativa: "bodega",
      rolDelUsuario: rol,
      permisosDelUsuario: rol === "admin" ? [] : ["products", "inventory-own"],
      tablasExtra: { categorias_producto: categorias, marcas_producto: marcas },
      esperar: ["productos_con_stock", "ubicaciones"],
    }
  )
}

const escribir = (etiqueta, valor) => fireEvent.change(screen.getByLabelText(etiqueta), { target: { value: valor } })
const boton = (nombre) => screen.getByRole("button", { name: nombre })
const llamadas = (falso, nombre) => falso.rpc.mock.calls.filter(([n]) => n === nombre)
const pulsar = (nombre) =>
  act(async () => {
    fireEvent.click(boton(nombre))
  })

const abrirNuevo = () => pulsar(/nuevo producto/i)
const panel = () => screen.getByRole("group", { name: /nueva (categoría|marca)/i })

async function llenarProducto() {
  await abrirNuevo()
  escribir(/^nombre$/i, "Batería 5000 mAh")
  escribir(/^precio de venta$/i, "350")
  escribir(/^existencia inicial$/i, "12")
  escribir(/^stock mínimo general$/i, "3")
}

async function crearCategoria(nombre, prefijo = null) {
  await pulsar(/^nueva categoría$/i)
  escribir(/^nombre de la categoría$/i, nombre)
  if (prefijo !== null) escribir(/^prefijo$/i, prefijo)
  await pulsar(/^crear categoría$/i)
}

async function crearMarca(nombre, abreviatura = null) {
  await pulsar(/^nueva marca$/i)
  escribir(/^nombre de la marca$/i, nombre)
  if (abreviatura !== null) escribir(/^abreviatura$/i, abreviatura)
  await pulsar(/^crear marca$/i)
}

beforeEach(() => {
  Swal.fire.mockClear()
})

describe("Products: nueva categoría y nueva marca como vendedor", () => {
  it("con el catálogo vacío lo ofrece, crea las dos sin perder lo escrito, genera y guarda", async () => {
    const { falso } = await renderizar({ categorias: [], marcas: [] })

    await llenarProducto()

    expect(screen.queryByText(/administrador/i)).not.toBeInTheDocument()
    expect(boton(/generar código/i)).toHaveAccessibleDescription(/crea la categoría con «nueva categoría»/i)

    await pulsar(/^nueva categoría$/i)
    escribir(/^nombre de la categoría$/i, "Baterías")
    expect(screen.getByLabelText(/^prefijo$/i)).toHaveValue("BAT")
    await pulsar(/^crear categoría$/i)

    expect(llamadas(falso, "crear_categoria_de_producto")).toEqual([["crear_categoria_de_producto", { p_nombre: "Baterías", p_prefijo: "BAT" }]])
    expect(screen.getByLabelText(/^categoría$/i)).toHaveValue("Baterías")
    expect(screen.getByText(/categoría «baterías» creada \(bat, bloque 7: 70001–79999\)\. quedó elegida\./i)).toBeInTheDocument()
    expect(screen.queryByRole("group", { name: /nueva categoría/i })).not.toBeInTheDocument()

    await crearMarca("Hoco")

    expect(llamadas(falso, "crear_marca_de_producto")).toEqual([["crear_marca_de_producto", { p_nombre: "Hoco", p_abreviatura: "HOC" }]])
    expect(screen.getByLabelText(/^marca$/i)).toHaveDisplayValue("Hoco (HOC)")

    // Lo escrito antes de crear sigue ahí.
    expect(screen.getByLabelText(/^nombre$/i)).toHaveValue("Batería 5000 mAh")
    expect(screen.getByLabelText(/^precio de venta$/i)).toHaveValue(350)
    expect(screen.getByLabelText(/^existencia inicial$/i)).toHaveValue(12)
    expect(screen.getByLabelText(/^stock mínimo general$/i)).toHaveValue(3)
    expect(screen.getByLabelText(/^ubicación de la existencia$/i)).toHaveValue("bodega")

    await pulsar(/generar código/i)
    expect(screen.getByLabelText(/^código$/i)).toHaveValue("LC-BAT-HOC-70001")

    await pulsar(/guardar producto/i)

    const [[, alta]] = llamadas(falso, "crear_producto_con_codigo")

    expect(alta).toMatchObject({ p_codigo: "LC-BAT-HOC-70001", p_nombre: "Batería 5000 mAh", p_precio: 350, p_existencia: 12, p_stock_minimo: 3, p_ubicacion: "bodega", p_costo: null })
    expect(falso.datos.productos.find((p) => p.codigo === "LC-BAT-HOC-70001")).toMatchObject({ categoria: "Baterías" })
  })

  it("sugiere el prefijo de la asignación recomendada y uno libre si ya está tomado; se puede cambiar", async () => {
    await renderizar()
    await abrirNuevo()
    await pulsar(/^nueva categoría$/i)

    escribir(/^nombre de la categoría$/i, "Vidrios templados")
    expect(screen.getByLabelText(/^prefijo$/i)).toHaveValue("VID")
    escribir(/^nombre de la categoría$/i, "Parlantes")
    expect(screen.getByLabelText(/^prefijo$/i)).toHaveValue("PAR")
    escribir(/^nombre de la categoría$/i, "Carcasas")
    expect(screen.getByLabelText(/^prefijo$/i)).toHaveValue("CRC")

    escribir(/^prefijo$/i, "cás")
    expect(screen.getByLabelText(/^prefijo$/i)).toHaveValue("CAS")
    escribir(/^nombre de la categoría$/i, "Carcasas rígidas")
    expect(screen.getByLabelText(/^prefijo$/i)).toHaveValue("CAS")
  })

  it("lo escrito en Categoría que no está en el catálogo llega como nombre", async () => {
    await renderizar()
    await abrirNuevo()
    escribir(/^categoría$/i, "Soportes")

    expect(screen.getByText(/para generarlo, créala con «nueva categoría»/i)).toBeInTheDocument()

    await pulsar(/^nueva categoría$/i)

    expect(screen.getByLabelText(/^nombre de la categoría$/i)).toHaveValue("Soportes")
    expect(screen.getByLabelText(/^nombre de la categoría$/i)).toHaveFocus()
  })

  it("Genérica (GEN) se crea con un botón y queda elegida", async () => {
    const { falso } = await renderizar()

    await abrirNuevo()
    await pulsar(/^nueva marca$/i)
    await pulsar(/^genérica \(gen\)$/i)

    expect(screen.getByLabelText(/^nombre de la marca$/i)).toHaveValue("Genérica")
    expect(screen.getByLabelText(/^abreviatura$/i)).toHaveValue("GEN")

    await pulsar(/^crear marca$/i)

    expect(llamadas(falso, "crear_marca_de_producto")[0][1]).toEqual({ p_nombre: "Genérica", p_abreviatura: "GEN" })
    expect(screen.getByLabelText(/^marca$/i)).toHaveDisplayValue("Genérica (GEN)")

    await pulsar(/^nueva marca$/i)
    expect(screen.queryByRole("button", { name: /^genérica \(gen\)$/i })).not.toBeInTheDocument()
  })

  it("si el nombre ya está en el catálogo lo elige sin crear; si está desactivado, dice dónde reactivarlo", async () => {
    const { falso } = await renderizar()

    await abrirNuevo()
    await crearCategoria("  cargadores ")

    expect(screen.getByLabelText(/^categoría$/i)).toHaveValue("Cargadores")
    expect(screen.getByText(/«cargadores» ya existía: quedó elegida/i)).toBeInTheDocument()

    await crearCategoria("Fundas")

    expect(within(panel()).getByRole("alert")).toHaveTextContent("«Fundas» ya existe, desactivada: reactívala en «Categorías y marcas», en Inventario.")

    await act(async () => {
      fireEvent.click(within(panel()).getByRole("button", { name: /^cancelar$/i }))
    })
    await crearMarca("NOKIA")

    expect(within(panel()).getByRole("alert")).toHaveTextContent(/«nokia» ya existe, desactivada/i)
    expect(llamadas(falso, "crear_categoria_de_producto")).toEqual([])
    expect(llamadas(falso, "crear_marca_de_producto")).toEqual([])
  })

  it("avisa de un nombre parecido sin fusionarlo y permite usar el existente", async () => {
    const { falso } = await renderizar()

    await abrirNuevo()
    await pulsar(/^nueva categoría$/i)
    escribir(/^nombre de la categoría$/i, "Cargador")

    expect(screen.getByText(/se parece a «cargadores»/i)).toBeInTheDocument()

    await pulsar(/^usar «cargadores»$/i)

    expect(screen.getByLabelText(/^categoría$/i)).toHaveValue("Cargadores")
    expect(llamadas(falso, "crear_categoria_de_producto")).toEqual([])
  })
})

describe("Products: altas simultáneas y errores", () => {
  it("otro usuario creó la misma categoría: recarga, la elige y lo dice", async () => {
    const { falso } = await renderizar()

    await abrirNuevo()
    falso.datos.categorias_producto = [...falso.datos.categorias_producto, { id: "cat-bat", nombre: "Baterías", prefijo: "BAT", bloque: 7, activa: true, ultimo_numero: null }]

    await crearCategoria("Baterías")

    expect(llamadas(falso, "crear_categoria_de_producto")).toHaveLength(1)
    expect(screen.getByLabelText(/^categoría$/i)).toHaveValue("Baterías")
    expect(screen.getByText(/otro usuario acaba de crear «baterías»: quedó elegida/i)).toBeInTheDocument()

    escribir(/^marca$/i, "m-sam")
    expect(boton(/generar código/i)).toBeEnabled()
  })

  it("el prefijo lo tomó otra categoría: no la elige, sugiere otro y pide volver a crear", async () => {
    const { falso } = await renderizar()

    await abrirNuevo()
    escribir(/^categoría$/i, "")
    falso.datos.categorias_producto = [...falso.datos.categorias_producto, { id: "cat-bl", nombre: "Baterías de litio", prefijo: "BAT", bloque: 7, activa: true, ultimo_numero: null }]

    await crearCategoria("Baterías")

    expect(within(panel()).getByRole("alert")).toHaveTextContent("El prefijo BAT ya es de la categoría «Baterías de litio». Elige otro.")
    expect(screen.getByLabelText(/^categoría$/i)).toHaveValue("")
    expect(screen.getByLabelText(/^prefijo$/i)).not.toHaveValue("BAT")

    await pulsar(/^crear categoría$/i)

    expect(screen.getByLabelText(/^categoría$/i)).toHaveValue("Baterías")
    expect(llamadas(falso, "crear_categoria_de_producto").map(([, a]) => a.p_prefijo)).toEqual(["BAT", "BTR"])
  })

  it("la abreviatura la tomó otra marca: no la elige y pide otra", async () => {
    const { falso } = await renderizar()

    await abrirNuevo()
    falso.datos.marcas_producto = [...falso.datos.marcas_producto, { id: "m-hon", nombre: "Honor", abreviatura: "HOC", activa: true }]

    await crearMarca("Hoco", "HOC")

    expect(within(panel()).getByRole("alert")).toHaveTextContent("La abreviatura HOC ya es de la marca «Honor». Elige otra.")
    expect(screen.getByLabelText(/^marca$/i)).toHaveValue("")
  })

  it("pulsar varias veces Crear envía una sola vez", async () => {
    const { falso } = await renderizar()
    const original = falso.rpc.getMockImplementation()
    let responder

    falso.rpc.mockImplementation((nombre, args) =>
      nombre === "crear_categoria_de_producto" ? new Promise((r) => { responder = () => r(original(nombre, args)) }) : original(nombre, args)
    )

    await abrirNuevo()
    await pulsar(/^nueva categoría$/i)
    escribir(/^nombre de la categoría$/i, "Baterías")
    await pulsar(/^crear categoría$/i)

    expect(boton(/creando…/i)).toBeDisabled()

    fireEvent.click(boton(/creando…/i))
    fireEvent.keyDown(screen.getByLabelText(/^nombre de la categoría$/i), { key: "Enter" })

    await act(async () => {
      responder()
    })

    expect(llamadas(falso, "crear_categoria_de_producto")).toHaveLength(1)
    expect(screen.getByLabelText(/^categoría$/i)).toHaveValue("Baterías")
  })

  it("sin permiso lo dice en el panel y el formulario sigue abierto con sus datos", async () => {
    const { falso } = await renderizar()

    await llenarProducto()
    falso.rpc.mockImplementationOnce(() => Promise.resolve({ data: null, error: { code: "42501", message: "x" } }))
    await crearCategoria("Baterías")

    expect(within(panel()).getByRole("alert")).toHaveTextContent("No tienes permiso para crear la categoría.")
    expect(screen.getByLabelText(/^nombre$/i)).toHaveValue("Batería 5000 mAh")
  })

  it("Escape cierra solo el panel; Cancelar también; el producto sigue abierto", async () => {
    await renderizar()
    await llenarProducto()
    await pulsar(/^nueva categoría$/i)

    fireEvent.keyDown(screen.getByLabelText(/^nombre de la categoría$/i), { key: "Escape" })

    expect(screen.queryByRole("group", { name: /nueva categoría/i })).not.toBeInTheDocument()
    expect(screen.getByRole("dialog", { name: /nuevo producto/i })).toBeInTheDocument()
    expect(screen.getByLabelText(/^nombre$/i)).toHaveValue("Batería 5000 mAh")

    await pulsar(/^nueva marca$/i)
    await act(async () => {
      fireEvent.click(within(panel()).getByRole("button", { name: /^cancelar$/i }))
    })

    expect(screen.queryByRole("group", { name: /nueva marca/i })).not.toBeInTheDocument()
    expect(screen.getByRole("dialog", { name: /nuevo producto/i })).toBeInTheDocument()
  })
})

describe("Products: dónde no aparece", () => {
  it("al editar un producto no se ofrece crear categorías ni marcas", async () => {
    await renderizar()
    await act(async () => {
      fireEvent.click(within(screen.getByText("Cubo Iphone").closest("tr")).getByRole("button", { name: /editar/i }))
    })

    expect(screen.queryByRole("button", { name: /^nueva categoría$/i })).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /^nueva marca$/i })).not.toBeInTheDocument()
  })

  it("el administrador también lo tiene, con los mismos textos", async () => {
    await renderizar({ rol: "admin" })
    await abrirNuevo()

    expect(boton(/^nueva categoría$/i)).toBeInTheDocument()
    expect(boton(/^nueva marca$/i)).toBeInTheDocument()
  })
})
