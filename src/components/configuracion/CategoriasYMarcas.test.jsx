import { describe, it, expect, vi, beforeEach } from "vitest"
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react"
import Swal from "sweetalert2"

import { AuthProvider } from "../../context/AuthContext"
import { renderizarPantalla } from "../../test/pantallas"
import CategoriasYMarcas from "./CategoriasYMarcas"

vi.mock("../../lib/supabase", () => ({
  get supabase() {
    return globalThis.__supabaseFalso
  },
  hayConexionConfigurada: true,
}))

const CATEGORIAS = [
  { id: "cat-car", nombre: "Cargadores", prefijo: "CAR", bloque: 1, activa: true, ultimo_numero: 10003 },
  { id: "cat-cab", nombre: "Cables", prefijo: "CAB", bloque: 2, activa: true, ultimo_numero: null },
]

const MARCAS = [{ id: "m-sam", nombre: "Samsung", abreviatura: "SAM", activa: true, usada: true }]

function renderSeccion({ rol = "admin", permisos = ["products"], categorias = CATEGORIAS, marcas = MARCAS, productos } = {}) {
  return renderizarPantalla(
    <AuthProvider>
      <CategoriasYMarcas />
    </AuthProvider>,
    {
      rolDelUsuario: rol,
      permisosDelUsuario: rol === "admin" ? [] : permisos,
      ...(productos ? { productos } : {}),
      tablasExtra: { categorias_producto: [...categorias], marcas_producto: [...marcas] },
    }
  )
}

const llamadas = (falso, nombre) => falso.rpc.mock.calls.filter(([n]) => n === nombre).map(([, a]) => a)
const escribir = (etiqueta, valor, dentro = document.body) => fireEvent.change(within(dentro).getByLabelText(etiqueta), { target: { value: valor } })
const formulario = (nombre) => screen.getByRole("form", { name: nombre })

const enviar = (boton) =>
  act(async () => {
    fireEvent.click(screen.getByRole("button", { name: boton }))
  })

beforeEach(() => {
  Swal.fire.mockClear()
})

describe("Categorías y marcas (ventana de Inventario)", () => {
  it("lista cada categoría con su prefijo, bloque, rango, siguiente número y disponibles", async () => {
    await renderSeccion()

    const fila = (await screen.findByRole("cell", { name: "Cargadores" })).closest("tr")

    expect(within(fila).getAllByRole("cell").map((c) => c.textContent)).toEqual([
      "Cargadores", "CAR", "Bloque 1 · 10001–19999", "10004", "9996", "Activa", "EditarDesactivar",
    ])
    expect(within(screen.getByRole("cell", { name: "Cables" }).closest("tr")).getByRole("button", { name: "Eliminar" })).toBeInTheDocument()
  })

  it("al crear sugiere el siguiente bloque libre y deja elegir otro", async () => {
    const { falso } = await renderSeccion()
    const nueva = formulario("Nueva categoría")

    await screen.findByRole("cell", { name: "Cables" })

    const bloque = within(nueva).getByLabelText("Bloque")

    expect(bloque).toHaveDisplayValue("Bloque 3 · 30001–39999 (sugerido)")
    expect(within(bloque).queryByRole("option", { name: /bloque 1 ·/i })).not.toBeInTheDocument()

    escribir("Nombre", "Parlantes", nueva)
    escribir("Prefijo", "par", nueva)
    escribir("Bloque", "6", nueva)
    await enviar("Crear categoría")

    expect(llamadas(falso, "guardar_categoria_de_producto")).toEqual([
      { p_id: null, p_nombre: "Parlantes", p_prefijo: "PAR", p_bloque: 6, p_activa: true },
    ])
    expect(await screen.findByRole("cell", { name: "Parlantes" })).toBeInTheDocument()
  })

  it("con códigos asignados, prefijo y bloque no se editan y no se ofrece eliminar", async () => {
    await renderSeccion()

    const fila = (await screen.findByRole("cell", { name: "Cargadores" })).closest("tr")

    expect(within(fila).queryByRole("button", { name: "Eliminar" })).not.toBeInTheDocument()
    fireEvent.click(within(fila).getByRole("button", { name: "Editar" }))

    const edicion = formulario("Editar categoría")

    expect(within(edicion).getByLabelText("Prefijo")).toBeDisabled()
    expect(within(edicion).getByLabelText("Bloque")).toBeDisabled()
    expect(within(edicion).getByText(/ya tiene códigos asignados/i)).toBeInTheDocument()
  })

  it("desactiva una categoría sin cambiar su prefijo ni su bloque", async () => {
    const { falso } = await renderSeccion()

    fireEvent.click(within((await screen.findByRole("cell", { name: "Cargadores" })).closest("tr")).getByRole("button", { name: "Desactivar" }))

    await waitFor(() => expect(llamadas(falso, "guardar_categoria_de_producto")).toHaveLength(1))
    expect(llamadas(falso, "guardar_categoria_de_producto")[0]).toEqual({ p_id: "cat-car", p_nombre: "Cargadores", p_prefijo: "CAR", p_bloque: 1, p_activa: false })
  })

  it("eliminar pide confirmación", async () => {
    const { falso } = await renderSeccion()
    const fila = (await screen.findByRole("cell", { name: "Cables" })).closest("tr")

    await act(async () => fireEvent.click(within(fila).getByRole("button", { name: "Eliminar" })))
    expect(llamadas(falso, "eliminar_categoria_de_producto")).toHaveLength(0)

    Swal.fire.mockResolvedValueOnce({ isConfirmed: true })
    await act(async () => fireEvent.click(within(fila).getByRole("button", { name: "Eliminar" })))
    expect(llamadas(falso, "eliminar_categoria_de_producto")).toEqual([{ p_id: "cat-cab" }])
  })

  it("registra una marca; una marca usada conserva su abreviatura", async () => {
    const { falso } = await renderSeccion()
    const nueva = formulario("Nueva marca")

    await screen.findByRole("cell", { name: "Samsung" })
    escribir("Nombre", "Genérica", nueva)
    escribir("Abreviatura", "gen", nueva)
    await enviar("Registrar marca")

    expect(llamadas(falso, "guardar_marca_de_producto")).toEqual([{ p_id: null, p_nombre: "Genérica", p_abreviatura: "GEN", p_activa: true }])

    fireEvent.click(within(screen.getByRole("cell", { name: "Samsung" }).closest("tr")).getByRole("button", { name: "Editar" }))
    expect(within(formulario("Editar marca")).getByLabelText("Abreviatura")).toBeDisabled()
  })

  it("el rechazo de la base se muestra tal cual", async () => {
    const { falso } = await renderSeccion()

    falso.rpc.mockImplementationOnce(() => Promise.resolve({ data: null, error: { code: "SK009", message: "El prefijo CAR ya es de otra categoría" } }))
    escribir("Nombre", "Otra", formulario("Nueva categoría"))
    escribir("Prefijo", "CAR", formulario("Nueva categoría"))
    await enviar("Crear categoría")

    expect(Swal.fire).toHaveBeenLastCalledWith(expect.objectContaining({ title: "No se guardó la categoría", text: "El prefijo CAR ya es de otra categoría" }))
  })

  it("un vendedor con «products» la ve y administra: crea, corrige, desactiva y elimina", async () => {
    const { falso } = await renderSeccion({ rol: "vendedor", permisos: ["products", "inventory-own"] })
    const fila = (nombre) => screen.getByRole("cell", { name: nombre }).closest("tr")

    await screen.findByRole("cell", { name: "Cables" })

    escribir("Nombre", "Parlantes", formulario("Nueva categoría"))
    escribir("Prefijo", "PAR", formulario("Nueva categoría"))
    await enviar("Crear categoría")

    fireEvent.click(within(fila("Cables")).getByRole("button", { name: "Editar" }))
    escribir("Nombre", "Cables USB", formulario("Editar categoría"))
    await enviar("Guardar categoría")

    await act(async () => fireEvent.click(within(await screen.findByRole("cell", { name: "Cargadores" }).then((c) => c.closest("tr"))).getByRole("button", { name: "Desactivar" })))

    Swal.fire.mockResolvedValueOnce({ isConfirmed: true })
    await act(async () => fireEvent.click(within(await screen.findByRole("cell", { name: "Parlantes" }).then((c) => c.closest("tr"))).getByRole("button", { name: "Eliminar" })))

    expect(llamadas(falso, "guardar_categoria_de_producto").map((a) => [a.p_nombre, a.p_activa])).toEqual([
      ["Parlantes", true],
      ["Cables USB", true],
      ["Cargadores", false],
    ])
    expect(llamadas(falso, "eliminar_categoria_de_producto")).toHaveLength(1)
    expect(screen.getByRole("cell", { name: "Cables USB" })).toBeInTheDocument()
    expect(screen.queryByRole("cell", { name: "Parlantes" })).not.toBeInTheDocument()
  })

  it("al corregir el nombre dice cuántos productos pasan al nombre nuevo y avisa a Inventario", async () => {
    const onCambio = vi.fn()
    const { falso } = await renderizarPantalla(
      <AuthProvider>
        <CategoriasYMarcas onCambio={onCambio} />
      </AuthProvider>,
      {
        rolDelUsuario: "vendedor",
        permisosDelUsuario: ["products"],
        productos: [
          { id: "p1", code: "LC-CAR-SAM-10001", name: "Cubo", category: "Cargadores", price: 10, stock: 0, minStock: 1 },
          { id: "p2", code: "MAN-1", name: "Cubo viejo", category: "cargadores ", price: 10, stock: 0, minStock: 1 },
          { id: "p3", code: "MAN-2", name: "Cable", category: "Cables", price: 10, stock: 0, minStock: 1 },
        ],
        tablasExtra: { categorias_producto: [...CATEGORIAS], marcas_producto: [...MARCAS] },
      }
    )

    fireEvent.click(within((await screen.findByRole("cell", { name: "Cargadores" })).closest("tr")).getByRole("button", { name: "Editar" }))
    escribir("Nombre", "Cargadores de pared", formulario("Editar categoría"))
    await enviar("Guardar categoría")

    expect(Swal.fire).toHaveBeenLastCalledWith(
      expect.objectContaining({ title: "Categoría guardada", text: "2 productos pasan al nombre nuevo. Sus códigos no cambian." })
    )
    expect(falso.datos.productos.map((p) => [p.codigo, p.categoria])).toEqual([
      ["LC-CAR-SAM-10001", "Cargadores de pared"],
      ["MAN-1", "Cargadores de pared"],
      ["MAN-2", "Cables"],
    ])
    expect(onCambio).toHaveBeenCalled()
  })

  it("quien no tiene «products» no la ve ni la pide: solo consulta, solo vende o contador", async () => {
    for (const [rol, permisos] of [["vendedor", ["products-read", "inventory-own"]], ["vendedor", ["pos"]], ["contador", ["products-read", "inventory-all"]]]) {
      const { falso, unmount } = await renderSeccion({ rol, permisos })

      expect(screen.queryByRole("form", { name: "Nueva categoría" })).not.toBeInTheDocument()
      expect(llamadas(falso, "catalogo_de_codigos")).toHaveLength(0)
      unmount()
    }
  })
})
