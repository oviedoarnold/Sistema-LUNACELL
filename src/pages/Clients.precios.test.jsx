import { describe, it, expect, vi, beforeEach } from "vitest"
import { screen, fireEvent, waitFor, within } from "@testing-library/react"
import Swal from "sweetalert2"

import { AuthProvider } from "../context/AuthContext"
import ClientsProvider from "../context/ClientsContext"
import LocationsProvider from "../context/LocationsContext"
import ProductProvider from "../context/ProductContext"
import { renderizarPantalla } from "../test/pantallas"
import Clients from "./Clients"

vi.mock("../lib/supabase", () => ({
  get supabase() {
    return globalThis.__supabaseFalso
  },
  hayConexionConfigurada: true,
}))

vi.mock("sweetalert2", () => ({ default: { fire: vi.fn(() => Promise.resolve({})) } }))

const CLIENTES = [{ id: "c1", name: "Ferremax", rtn: "", phone: "9999-0000", address: "SPS", email: "" }]

const PRODUCTOS = [
  { id: "p1", code: "M-001", name: "Martillo de uña", category: "Herramientas", price: 180, stock: 10, minStock: 3 },
  { id: "p2", code: "C-001", name: "Cemento gris", category: "Construcción", price: 250, stock: 2, minStock: 1 },
]

const UBICACIONES = [
  { id: "tienda", name: "LUNACELL Store", type: "tienda" },
  { id: "ruta", name: "Ruta Local", type: "camion" },
]

// Ferremax está en la cartera de las dos ubicaciones.
const CARTERAS = [
  { id: "a1", cliente_id: "c1", ubicacion_id: "tienda", activa: true },
  { id: "a2", cliente_id: "c1", ubicacion_id: "ruta", activa: true },
]

const VENDEDOR_DE_LA_RUTA = { rolDelUsuario: "vendedor", permisosDelUsuario: ["clients"], ubicacionOperativa: "ruta" }

/*
  Precios especiales en dos niveles (0059). El general: Cemento gris a 200. La ruta
  tiene su propio precio del Martillo (170); la tienda no tiene ninguno.
*/
async function renderClientes(opciones = {}) {
  const r = await renderizarPantalla(
    <AuthProvider>
      <LocationsProvider>
        <ProductProvider>
          <ClientsProvider>
            <Clients />
          </ClientsProvider>
        </ProductProvider>
      </LocationsProvider>
    </AuthProvider>,
    {
      clientes: CLIENTES,
      productos: PRODUCTOS,
      ubicaciones: UBICACIONES,
      tablasExtra: { clientes_ubicaciones: CARTERAS },
      esperar: ["clientes", "clientes_ubicaciones", "ubicaciones"],
      ...opciones,
    }
  )

  r.falso.datos.precios_por_cliente = [{ id: "e1", cliente_id: "c1", producto_id: "p2", precio: 200 }]
  r.falso.datos.precios_por_ubicacion = [{ id: "u1", cliente_id: "c1", ubicacion_id: "ruta", producto_id: "p1", precio: 170 }]

  return r
}

const abrirFerremax = async () => {
  fireEvent.click(screen.getByRole("button", { name: /editar/i }))
  await screen.findByRole("heading", { name: /productos y precios especiales/i })
  await waitFor(() => expect(screen.queryByText(/cargando precios/i)).not.toBeInTheDocument())
}

const elegirAlcance = (nombre) =>
  fireEvent.change(screen.getByRole("combobox", { name: /precios de/i }), {
    target: { value: within(screen.getByRole("combobox", { name: /precios de/i })).getByRole("option", { name: nombre }).value },
  })

const agregarProducto = (texto) => {
  fireEvent.change(screen.getByPlaceholderText(/buscar producto/i), { target: { value: texto } })
  fireEvent.click(within(screen.getByText(new RegExp(texto, "i"), { selector: "span" }).closest("li")).getByRole("button", { name: /agregar/i }))
}

const guardar = () => fireEvent.click(screen.getByRole("button", { name: /guardar cliente/i }))
const llamadas = (falso) => falso.rpc.mock.calls.filter(([n]) => n === "guardar_precios_especiales")
const anteriores = (falso) => falso.rpc.mock.calls.filter(([n]) => n === "guardar_precios_de_cliente")

beforeEach(() => Swal.fire.mockClear())

describe("Clientes: precios especiales generales (administrador)", () => {
  it("empieza por el general: muestra el producto con su precio del catálogo", async () => {
    await renderClientes()
    await abrirFerremax()

    expect(screen.getByRole("combobox", { name: /precios de/i })).toHaveDisplayValue(/precio general/i)
    expect(screen.getByText("Cemento gris")).toBeInTheDocument()
    expect(screen.getByText(/Catálogo: L 250.00/)).toBeInTheDocument()
    expect(screen.getByLabelText(/precio general de cemento gris/i)).toHaveValue(200)
  })

  it("ofrece el general y cada ubicación de la cartera del cliente", async () => {
    await renderClientes()
    await abrirFerremax()

    const opciones = within(screen.getByRole("combobox", { name: /precios de/i })).getAllByRole("option").map((o) => o.textContent)

    expect(opciones).toEqual(["Precio general (todas sus ubicaciones)", "LUNACELL Store", "Ruta Local"])
  })

  it("busca, agrega, edita y elimina, y guarda la lista general completa", async () => {
    const { falso } = await renderClientes()

    await abrirFerremax()
    agregarProducto("martillo")
    fireEvent.change(screen.getByLabelText(/precio general de martillo/i), { target: { value: "150.50" } })
    fireEvent.change(screen.getByLabelText(/precio general de cemento gris/i), { target: { value: "190" } })
    guardar()

    await waitFor(() => expect(llamadas(falso)).toHaveLength(1))
    expect(llamadas(falso)[0][1]).toEqual({
      p_cliente: "c1",
      p_ubicacion: null,
      p_precios: [
        { producto_id: "p2", precio: 190 },
        { producto_id: "p1", precio: 150.5 },
      ],
    })

    await abrirFerremax()
    fireEvent.click(screen.getByRole("button", { name: /quitar martillo/i }))
    guardar()

    await waitFor(() => expect(llamadas(falso)).toHaveLength(2))
    expect(llamadas(falso)[1][1]).toEqual({ p_cliente: "c1", p_ubicacion: null, p_precios: [{ producto_id: "p2", precio: 190 }] })
    // El precio de la ruta no se tocó.
    expect(falso.datos.precios_por_ubicacion).toEqual([expect.objectContaining({ ubicacion_id: "ruta", producto_id: "p1", precio: 170 })])
    expect(anteriores(falso)).toHaveLength(0)
  })

  it("un producto ya agregado no aparece en la búsqueda: no se puede repetir", async () => {
    await renderClientes()
    await abrirFerremax()

    fireEvent.change(screen.getByPlaceholderText(/buscar producto/i), { target: { value: "cemento" } })

    expect(screen.queryByRole("button", { name: /agregar/i })).not.toBeInTheDocument()
    expect(screen.getByText(/no hay más productos/i)).toBeInTheDocument()
  })

  it.each([["0"], ["-5"], ["10.123"], [""]])("no guarda un precio inválido (%s)", async (valor) => {
    const { falso } = await renderClientes()

    await abrirFerremax()
    fireEvent.change(screen.getByLabelText(/precio general de cemento gris/i), { target: { value: valor } })
    guardar()

    await waitFor(() => expect(Swal.fire).toHaveBeenCalledWith(expect.objectContaining({ title: "Revisa los precios" })))
    expect(llamadas(falso)).toHaveLength(0)
  })

  it("un precio inválido en otra ubicación también detiene el guardado", async () => {
    const { falso } = await renderClientes()

    await abrirFerremax()
    elegirAlcance("Ruta Local")
    fireEvent.change(screen.getByLabelText(/precio de martillo de uña en ruta local/i), { target: { value: "0" } })
    elegirAlcance("Precio general (todas sus ubicaciones)")
    guardar()

    await waitFor(() => expect(Swal.fire).toHaveBeenCalledWith(expect.objectContaining({ title: "Revisa los precios" })))
    expect(llamadas(falso)).toHaveLength(0)
  })

  it("si no cambió ninguna lista, no las vuelve a enviar", async () => {
    const { falso } = await renderClientes()

    await abrirFerremax()
    elegirAlcance("Ruta Local")
    guardar()

    await waitFor(() => expect(screen.queryByRole("button", { name: /guardar cliente/i })).not.toBeInTheDocument())
    expect(llamadas(falso)).toHaveLength(0)
  })

  it.each([["precios_por_cliente"], ["precios_por_ubicacion"]])(
    "si no se pudieron leer los precios (%s), guardar el cliente no los borra",
    async (tablaQueFalla) => {
      const { falso } = await renderClientes()
      const original = falso.from.getMockImplementation()

      falso.from.mockImplementation((tabla) => {
        if (tabla === tablaQueFalla) throw new Error("sin red")

        return original(tabla)
      })

      fireEvent.click(screen.getByRole("button", { name: /editar/i }))

      expect(await screen.findByText(/no se pudieron cargar los precios/i)).toBeInTheDocument()

      guardar()

      await waitFor(() => expect(screen.queryByRole("button", { name: /guardar cliente/i })).not.toBeInTheDocument())
      expect(llamadas(falso)).toHaveLength(0)
      expect(falso.datos.precios_por_cliente).toHaveLength(1)
      expect(falso.datos.precios_por_ubicacion).toHaveLength(1)
    }
  )

  it("un cliente nuevo se guarda con su lista general, ya con su identificador", async () => {
    const { falso } = await renderClientes()

    fireEvent.click(screen.getByRole("button", { name: /nuevo cliente/i }))
    fireEvent.change(screen.getByLabelText("Nombre"), { target: { value: "Taller Nuevo" } })
    fireEvent.change(screen.getByLabelText("Teléfono"), { target: { value: "9999-1111" } })
    fireEvent.change(screen.getByLabelText("Dirección"), { target: { value: "SPS" } })
    agregarProducto("martillo")
    fireEvent.change(screen.getByLabelText(/precio general de martillo/i), { target: { value: "160" } })
    guardar()

    await waitFor(() => expect(llamadas(falso)).toHaveLength(1))
    expect(llamadas(falso)[0][1].p_cliente).toBeTruthy()
    expect(llamadas(falso)[0][1].p_ubicacion).toBeNull()
    expect(llamadas(falso)[0][1].p_precios).toEqual([{ producto_id: "p1", precio: 160 }])
  })

  it("si fallan los precios del cliente nuevo, no lo duplica al reintentar", async () => {
    const { falso } = await renderClientes({ fallarEn: { guardar_precios_especiales: { rpc: { code: "XX000", message: "fallo" } } } })
    const cuantos = falso.datos.clientes.length

    fireEvent.click(screen.getByRole("button", { name: /nuevo cliente/i }))
    fireEvent.change(screen.getByLabelText("Nombre"), { target: { value: "Taller Nuevo" } })
    fireEvent.change(screen.getByLabelText("Teléfono"), { target: { value: "9999-1111" } })
    fireEvent.change(screen.getByLabelText("Dirección"), { target: { value: "SPS" } })
    agregarProducto("martillo")
    guardar()

    await waitFor(() => expect(Swal.fire).toHaveBeenCalledWith(expect.objectContaining({ title: "No se pudo guardar" })))
    await waitFor(() => expect(screen.getByRole("button", { name: /guardar cliente/i })).toBeEnabled())

    guardar()

    await waitFor(() => expect(llamadas(falso).length).toBeGreaterThan(1))
    expect(falso.datos.clientes).toHaveLength(cuantos + 1)
  })

  it("no muestra costos", async () => {
    await renderClientes()
    await abrirFerremax()

    expect(document.body.textContent).not.toMatch(/costo|margen|utilidad/i)
  })
})

describe("Clientes: precios especiales de una ubicación", () => {
  it("el administrador cambia los de una ubicación sin tocar el general ni la otra ubicación", async () => {
    const { falso } = await renderClientes()

    await abrirFerremax()
    elegirAlcance("LUNACELL Store")

    // La tienda no tiene precios propios: se cobra el general del Cemento.
    const generales = screen.getByRole("list", { name: /precios generales que se cobran/i })
    expect(within(generales).getByText("Cemento gris")).toBeInTheDocument()
    expect(within(generales).getByText("L 200.00")).toBeInTheDocument()

    agregarProducto("cemento")
    // Empieza por el precio que ya se cobra ahí: el general.
    expect(screen.getByLabelText(/precio de cemento gris en lunacell store/i)).toHaveValue(200)
    fireEvent.change(screen.getByLabelText(/precio de cemento gris en lunacell store/i), { target: { value: "188" } })
    guardar()

    await waitFor(() => expect(llamadas(falso)).toHaveLength(1))
    expect(llamadas(falso)[0][1]).toEqual({ p_cliente: "c1", p_ubicacion: "tienda", p_precios: [{ producto_id: "p2", precio: 188 }] })
    expect(falso.datos.precios_por_cliente).toEqual([expect.objectContaining({ producto_id: "p2", precio: 200 })])
    expect(falso.datos.precios_por_ubicacion).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ ubicacion_id: "ruta", producto_id: "p1", precio: 170 }),
        expect.objectContaining({ ubicacion_id: "tienda", producto_id: "p2", precio: 188 }),
      ])
    )
  })

  it("el administrador cambia el general y una ubicación a la vez: envía cada lista a su alcance", async () => {
    const { falso } = await renderClientes()

    await abrirFerremax()
    fireEvent.change(screen.getByLabelText(/precio general de cemento gris/i), { target: { value: "195" } })
    elegirAlcance("Ruta Local")
    fireEvent.change(screen.getByLabelText(/precio de martillo de uña en ruta local/i), { target: { value: "165" } })
    guardar()

    await waitFor(() => expect(llamadas(falso)).toHaveLength(2))
    expect(llamadas(falso).map(([, a]) => a)).toEqual([
      { p_cliente: "c1", p_ubicacion: null, p_precios: [{ producto_id: "p2", precio: 195 }] },
      { p_cliente: "c1", p_ubicacion: "ruta", p_precios: [{ producto_id: "p1", precio: 165 }] },
    ])
  })

  it("el vendedor ve solo su ubicación, con el general de referencia y lo que se cobra", async () => {
    await renderClientes(VENDEDOR_DE_LA_RUTA)
    await abrirFerremax()

    expect(screen.queryByRole("combobox", { name: /precios de/i })).not.toBeInTheDocument()
    expect(screen.getByText(/precios de ruta local/i, { selector: "strong" })).toBeInTheDocument()
    expect(screen.queryByText(/solo un administrador/i)).not.toBeInTheDocument()

    // Su precio, editable; el general, solo de lectura.
    expect(screen.getByLabelText(/precio de martillo de uña en ruta local/i)).toHaveValue(170)
    expect(screen.getByText("Se cobra: el de esta ubicación")).toBeInTheDocument()
    const generales = screen.getByRole("list", { name: /precios generales que se cobran/i })
    expect(within(generales).getByText("Cemento gris")).toBeInTheDocument()
    expect(within(generales).getByText("Se cobra: el general")).toBeInTheDocument()
    expect(within(generales).queryByRole("spinbutton")).not.toBeInTheDocument()
    expect(screen.queryByLabelText(/precio general de/i)).not.toBeInTheDocument()
  })

  it("el vendedor pone y quita el precio de su ubicación; el general no se envía", async () => {
    const { falso } = await renderClientes(VENDEDOR_DE_LA_RUTA)

    await abrirFerremax()
    agregarProducto("cemento")
    expect(screen.getByLabelText(/precio de cemento gris en ruta local/i)).toHaveValue(200)
    fireEvent.change(screen.getByLabelText(/precio de cemento gris en ruta local/i), { target: { value: "185" } })
    guardar()

    await waitFor(() => expect(llamadas(falso)).toHaveLength(1))
    expect(llamadas(falso)[0][1]).toEqual({
      p_cliente: "c1",
      p_ubicacion: "ruta",
      p_precios: [
        { producto_id: "p1", precio: 170 },
        { producto_id: "p2", precio: 185 },
      ],
    })

    await abrirFerremax()
    fireEvent.click(screen.getByRole("button", { name: "Quitar Cemento gris: volverá al precio general" }))
    fireEvent.click(screen.getByRole("button", { name: "Quitar Martillo de uña: volverá al precio del catálogo" }))
    guardar()

    await waitFor(() => expect(llamadas(falso)).toHaveLength(2))
    expect(llamadas(falso)[1][1]).toEqual({ p_cliente: "c1", p_ubicacion: "ruta", p_precios: [] })
    expect(falso.datos.precios_por_cliente).toEqual([expect.objectContaining({ producto_id: "p2", precio: 200 })])
    expect(anteriores(falso)).toHaveLength(0)
  })

  it("el vendedor sin ubicación asignada no puede cambiarlos", async () => {
    const { falso } = await renderClientes({ rolDelUsuario: "vendedor", permisosDelUsuario: ["clients"] })

    await abrirFerremax()

    expect(screen.getByText(/sin una ubicación asignada/i)).toBeInTheDocument()
    expect(screen.queryByPlaceholderText(/buscar producto/i)).not.toBeInTheDocument()
    guardar()
    await waitFor(() => expect(screen.queryByRole("button", { name: /guardar cliente/i })).not.toBeInTheDocument())
    expect(llamadas(falso)).toHaveLength(0)
  })

  it("el vendedor agrega precios de su ubicación a un cliente nuevo", async () => {
    const { falso } = await renderClientes(VENDEDOR_DE_LA_RUTA)

    fireEvent.click(screen.getByRole("button", { name: /nuevo cliente/i }))
    await screen.findByRole("heading", { name: /productos y precios especiales/i })
    fireEvent.change(screen.getByLabelText("Nombre"), { target: { value: "Taller Nuevo" } })
    fireEvent.change(screen.getByLabelText("Teléfono"), { target: { value: "9999-1111" } })
    fireEvent.change(screen.getByLabelText("Dirección"), { target: { value: "SPS" } })
    agregarProducto("martillo")
    guardar()

    await waitFor(() => expect(llamadas(falso)).toHaveLength(1))
    expect(llamadas(falso)[0][1]).toEqual(
      expect.objectContaining({ p_ubicacion: "ruta", p_precios: [{ producto_id: "p1", precio: 180 }] })
    )
  })

  // El contador consulta: no abre el cliente para editarlo y no hay a dónde llamar.
  it("el contador no puede cambiarlos: no edita ni crea clientes", async () => {
    const { falso } = await renderClientes({ rolDelUsuario: "contador", permisosDelUsuario: ["clients"] })

    expect(screen.getByText("Ferremax")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /editar/i })).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /nuevo cliente/i })).not.toBeInTheDocument()
    expect(screen.queryByPlaceholderText(/buscar producto/i)).not.toBeInTheDocument()
    expect(llamadas(falso)).toHaveLength(0)
  })
})
