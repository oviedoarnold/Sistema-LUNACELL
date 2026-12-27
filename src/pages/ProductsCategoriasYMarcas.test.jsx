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
  La ventana «Categorías y marcas» de Inventario (0068), en la pantalla real de
  Products: quién ve el botón, qué hace la ventana y qué ve la lista al cerrarla.
  Permisos, reglas y concurrencia de verdad se prueban contra PostgreSQL
  (pruebas-sql/categorias-y-marcas-desde-inventario).
*/

const RUTA = { id: "ruta", name: "Ruta Local", type: "camion" }

const CATEGORIAS = [
  { id: "cat-car", nombre: "Cargadores", prefijo: "CAR", bloque: 1, activa: true, ultimo_numero: 10001 },
  { id: "cat-fun", nombre: "Fundas", prefijo: "FUN", bloque: 8, activa: false, ultimo_numero: null },
]

const MARCAS = [{ id: "m-sam", nombre: "Samsung", abreviatura: "SAM", activa: true }]

const PRODUCTOS = [
  { id: "p1", code: "LC-CAR-SAM-10001", name: "Cubo 20W", category: "Cargadores", price: 180, stock: 0, minStock: 5, supplierId: "" },
  { id: "p2", code: "MANUAL-1", name: "Cubo viejo", category: "cargadores", price: 90, stock: 0, minStock: 5, supplierId: "" },
  { id: "p3", code: "MANUAL-2", name: "Funda lisa", category: "Fundas", price: 60, stock: 0, minStock: 5, supplierId: "" },
]

function renderizar({ rol = "vendedor", permisos = ["products", "inventory-own"] } = {}) {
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
      ubicaciones: [RUTA],
      ubicacionOperativa: "ruta",
      rolDelUsuario: rol,
      permisosDelUsuario: rol === "admin" ? [] : permisos,
      tablasExtra: { categorias_producto: CATEGORIAS.map((c) => ({ ...c })), marcas_producto: MARCAS.map((m) => ({ ...m })) },
      esperar: ["productos_con_stock", "ubicaciones"],
    }
  )
}

const boton = (nombre, dentro = document.body) => within(dentro).getByRole("button", { name: nombre })
const pulsar = (nombre, dentro) =>
  act(async () => {
    fireEvent.click(boton(nombre, dentro))
  })
const escribir = (etiqueta, valor, dentro = document.body) => fireEvent.change(within(dentro).getByLabelText(etiqueta), { target: { value: valor } })
const ventana = () => screen.getByRole("dialog", { name: "Categorías y marcas" })
const filaDe = (dentro, nombre) => within(dentro).getByRole("cell", { name: nombre }).closest("tr")
const categoriaDeLaLista = (nombreProducto) => screen.getByText(nombreProducto).closest("td").querySelector(".product-cat").textContent

async function abrirVentana() {
  await pulsar(/^categorías y marcas$/i)
  await within(ventana()).findByRole("cell", { name: "Cargadores" })
}

beforeEach(() => {
  Swal.fire.mockClear()
})

describe("Inventario: el botón «Categorías y marcas»", () => {
  for (const [quien, rol, permisos] of [
    ["un vendedor con «products»", "vendedor", ["products", "inventory-own"]],
    ["el administrador", "admin", []],
  ]) {
    it(`${quien} lo ve y abre la ventana con las categorías y las marcas`, async () => {
      await renderizar({ rol, permisos })
      await abrirVentana()

      expect(within(ventana()).getByRole("form", { name: "Nueva categoría" })).toBeInTheDocument()
      expect(within(ventana()).getByRole("form", { name: "Nueva marca" })).toBeInTheDocument()
      expect(within(ventana()).getByRole("cell", { name: "Samsung" })).toBeInTheDocument()
    })
  }

  for (const [quien, rol, permisos] of [
    ["quien solo consulta productos", "vendedor", ["products-read", "inventory-own"]],
    ["el contador", "contador", ["products-read", "inventory-all"]],
  ]) {
    it(`${quien} no lo ve y no se pide el catálogo`, async () => {
      const { falso } = await renderizar({ rol, permisos })

      expect(screen.queryByRole("button", { name: /categorías y marcas/i })).not.toBeInTheDocument()
      expect(falso.rpc.mock.calls.filter(([nombre]) => nombre === "catalogo_de_codigos")).toEqual([])
    })
  }
})

describe("Inventario: la ventana «Categorías y marcas» como vendedor", () => {
  it("corregir el nombre de una categoría: al cerrar, la lista muestra el nombre nuevo, los códigos no cambian y la búsqueda sigue escrita", async () => {
    const { falso } = await renderizar()

    fireEvent.change(screen.getByLabelText(/buscar en el inventario/i), { target: { value: "cubo" } })
    await abrirVentana()

    fireEvent.click(boton("Editar", filaDe(ventana(), "Cargadores")))
    escribir("Nombre", "Cargadores de pared", within(ventana()).getByRole("form", { name: "Editar categoría" }))
    await pulsar("Guardar categoría", ventana())

    expect(Swal.fire).toHaveBeenLastCalledWith(expect.objectContaining({ title: "Categoría guardada", text: "2 productos pasan al nombre nuevo. Sus códigos no cambian." }))

    await pulsar("Cerrar", ventana())
    await act(async () => {})

    expect(screen.queryByRole("dialog", { name: "Categorías y marcas" })).not.toBeInTheDocument()
    expect(screen.getByLabelText(/buscar en el inventario/i)).toHaveValue("cubo")
    expect(categoriaDeLaLista("Cubo 20W")).toBe("Cargadores de pared")
    expect(categoriaDeLaLista("Cubo viejo")).toBe("Cargadores de pared")
    expect(screen.getByText("LC-CAR-SAM-10001")).toBeInTheDocument()
    expect(screen.getByText("MANUAL-1")).toBeInTheDocument()
    expect(screen.queryByText("Funda lisa")).not.toBeInTheDocument()
    expect(falso.datos.productos.find((p) => p.id === "p3").categoria).toBe("Fundas")
  })

  it("reactivar una desactivada y crear una nueva: el formulario de producto las ofrece enseguida, sin recargar", async () => {
    const { falso } = await renderizar()

    await abrirVentana()
    await pulsar("Activar", filaDe(ventana(), "Fundas"))

    const nueva = within(ventana()).getByRole("form", { name: "Nueva categoría" })
    escribir("Nombre", "Baterías", nueva)
    escribir("Prefijo", "BAT", nueva)
    await pulsar("Crear categoría", ventana())
    await within(ventana()).findByRole("cell", { name: "Baterías" })

    await pulsar("Cerrar", ventana())
    await pulsar(/nuevo producto/i)
    await act(async () => {})

    const opciones = [...document.querySelectorAll("#products-categorias-catalogo option")].map((o) => o.value)
    expect(opciones).toEqual(expect.arrayContaining(["Baterías", "Fundas", "Cargadores"]))

    fireEvent.change(screen.getByLabelText(/^categoría$/i), { target: { value: "Baterías" } })
    fireEvent.change(screen.getByLabelText(/^marca$/i), { target: { value: "m-sam" } })
    await pulsar(/generar código/i)

    expect(screen.getByLabelText(/^código$/i)).toHaveValue("LC-BAT-SAM-20001")
    expect(falso.rpc.mock.calls.filter(([nombre]) => nombre === "guardar_categoria_de_producto").map(([, a]) => [a.p_nombre, a.p_activa])).toEqual([
      ["Fundas", true],
      ["Baterías", true],
    ])
  })

  it("cerrar sin cambiar nada no vuelve a pedir la lista de productos", async () => {
    const { falso } = await renderizar()
    const lecturas = () => falso.from.mock.calls.filter(([tabla]) => tabla === "productos_con_stock").length

    await abrirVentana()

    const antes = lecturas()

    await pulsar("Cerrar", ventana())
    await act(async () => {})

    expect(lecturas()).toBe(antes)
  })

  it("en el alta, una categoría desactivada dice que se reactiva en esta ventana, no que se pida al administrador", async () => {
    await renderizar()

    await pulsar(/nuevo producto/i)
    await pulsar(/^nueva categoría$/i)
    escribir(/^nombre de la categoría$/i, "Fundas")
    await pulsar(/^crear categoría$/i)

    const aviso = within(screen.getByRole("group", { name: /nueva categoría/i })).getByRole("alert")

    expect(aviso).toHaveTextContent("«Fundas» ya existe, desactivada: reactívala en «Categorías y marcas», en Inventario.")
    expect(screen.queryByText(/administrador/i)).not.toBeInTheDocument()
  })
})
