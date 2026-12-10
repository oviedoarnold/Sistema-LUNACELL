import { describe, it, expect, vi } from "vitest"
import { screen, fireEvent, within, waitFor } from "@testing-library/react"

import { AuthProvider } from "../context/AuthContext"
import ClientsProvider from "../context/ClientsContext"
import LocationsProvider from "../context/LocationsContext"
import { renderizarPantalla } from "../test/pantallas"
import Clients from "./Clients"

vi.mock("../lib/supabase", () => ({
  get supabase() {
    return globalThis.__supabaseFalso
  },
  hayConexionConfigurada: true,
}))

/*
  Carteras por ubicación (0059) en la pantalla de Clientes. La base decide qué
  clientes llegan; aquí se prueba lo que ofrece la pantalla a cada rol.
*/
const UBICACIONES = [
  { id: "tienda", name: "LUNACELL Store", type: "tienda" },
  { id: "ruta", name: "Ruta Local", type: "camion" },
]

const CLIENTES = [
  { id: "c1", name: "Cliente de la tienda", rtn: "", phone: "1", address: "A", email: "" },
  { id: "c2", name: "Cliente de la ruta", rtn: "", phone: "2", address: "B", email: "" },
  { id: "c3", name: "Cliente pendiente", rtn: "", phone: "3", address: "C", email: "" },
]

const CARTERAS = [
  { id: "a1", cliente_id: "c1", ubicacion_id: "tienda", activa: true },
  { id: "a2", cliente_id: "c2", ubicacion_id: "ruta", activa: true },
]

const montar = ({ rpcsExtra = {}, ...opciones } = {}) =>
  renderizarPantalla(
    <AuthProvider>
      <LocationsProvider>
        <ClientsProvider>
          <Clients />
        </ClientsProvider>
      </LocationsProvider>
    </AuthProvider>,
    {
      clientes: CLIENTES,
      ubicaciones: UBICACIONES,
      tablasExtra: { clientes_ubicaciones: CARTERAS },
      rpcsExtra,
      esperar: ["clientes", "clientes_ubicaciones", "ubicaciones"],
      ...opciones,
    }
  )

describe("Clientes: carteras del administrador", () => {
  it("empieza en su ubicación; puede ver otra, todas o las que no tienen ubicación", async () => {
    await montar({ ubicacionOperativa: "tienda" })

    const selector = screen.getByRole("combobox", { name: "Ubicación" })
    expect(screen.getByText("Cliente de la tienda")).toBeInTheDocument()
    expect(screen.queryByText("Cliente de la ruta")).not.toBeInTheDocument()

    fireEvent.change(selector, { target: { value: "sin-ubicacion" } })
    expect(screen.getByText("Cliente pendiente")).toBeInTheDocument()
    expect(screen.queryByText("Cliente de la tienda")).not.toBeInTheDocument()

    fireEvent.change(selector, { target: { value: "todas" } })
    expect(screen.getByText("Cliente de la ruta").closest("tr")).toHaveTextContent("Ruta Local")
    expect(screen.getByText("Cliente pendiente").closest("tr")).toHaveTextContent("Sin ubicación asignada")
  })

  it("al crear un cliente elige la cartera; por omisión, la suya", async () => {
    await montar({ ubicacionOperativa: "tienda" })
    const falso = globalThis.__supabaseFalso

    fireEvent.click(screen.getByRole("button", { name: /nuevo cliente/i }))
    expect(screen.getByLabelText("Cartera de la ubicación")).toHaveValue("tienda")

    fireEvent.change(screen.getByLabelText("Cartera de la ubicación"), { target: { value: "ruta" } })
    fireEvent.change(screen.getByLabelText("Nombre"), { target: { value: "Nuevo" } })
    fireEvent.change(screen.getByLabelText("Teléfono"), { target: { value: "9" } })
    fireEvent.change(screen.getByLabelText("Dirección"), { target: { value: "X" } })
    fireEvent.click(screen.getByRole("button", { name: "Guardar cliente" }))

    await waitFor(() => expect(falso.rpc).toHaveBeenCalledWith("crear_cliente", expect.objectContaining({ p_nombre: "Nuevo", p_ubicacion: "ruta" })))
  })

  it("asigna una ubicación y, para quitarla, pide motivo y muestra el rechazo de la base", async () => {
    const asociar = vi.fn(() => ({ data: { estado: "asociado" }, error: null }))
    const desasociar = vi.fn(() => ({ data: null, error: { code: "CU005", message: "Tiene saldo pendiente en esa ubicación" } }))
    await montar({ ubicacionOperativa: "tienda", rpcsExtra: { asociar_cliente_a_ubicacion: asociar, desasociar_cliente_de_ubicacion: desasociar } })

    fireEvent.click(within(screen.getByText("Cliente de la tienda").closest("tr")).getByRole("button", { name: /editar/i }))
    const cartera = screen.getByRole("region", { name: "Ubicaciones de la cartera" })

    fireEvent.change(within(cartera).getByLabelText("Asignar a otra ubicación"), { target: { value: "ruta" } })
    fireEvent.click(within(cartera).getByRole("button", { name: "Asignar" }))
    await waitFor(() => expect(asociar).toHaveBeenCalledWith({ p_cliente: "c1", p_ubicacion: "ruta" }, expect.anything()))
    await waitFor(() => expect(within(cartera).getByLabelText("Asignar a otra ubicación")).toHaveValue(""))

    fireEvent.click(within(cartera).getByRole("button", { name: "Quitar" }))
    const quitar = within(cartera).getByRole("button", { name: "Quitar de la cartera" })
    expect(quitar).toBeDisabled()

    fireEvent.change(within(cartera).getByLabelText(/motivo para quitarlo/i), { target: { value: "Cambio de ruta" } })
    fireEvent.click(quitar)

    expect(await within(cartera).findByRole("alert")).toHaveTextContent("Tiene saldo pendiente en esa ubicación")
  })
})

describe("Clientes: el vendedor", () => {
  const comoVendedor = (rpcsExtra) =>
    montar({ ubicacionOperativa: "tienda", rolDelUsuario: "vendedor", permisosDelUsuario: ["clients"], rpcsExtra })

  it("no tiene selector de ubicación ni columna de ubicaciones", async () => {
    await comoVendedor()

    expect(screen.queryByRole("combobox", { name: "Ubicación" })).not.toBeInTheDocument()
    expect(screen.queryByRole("columnheader", { name: "Ubicaciones" })).not.toBeInTheDocument()
  })

  it("agrega un cliente existente solo con su RTN exacto, y la lista se refresca", async () => {
    const buscar = vi.fn(() => ({ data: { estado: "vinculado", cliente: { id: "c9", nombre: "Ferremax" } }, error: null }))
    await comoVendedor({ buscar_cliente_por_rtn: buscar })
    const falso = globalThis.__supabaseFalso

    fireEvent.click(screen.getByRole("button", { name: /agregar por rtn/i }))
    fireEvent.change(screen.getByLabelText("RTN del cliente"), { target: { value: "0801-1999-12345" } })
    const consultasAntes = falso.from.mock.calls.filter(([t]) => t === "clientes").length
    fireEvent.click(screen.getByRole("button", { name: "Buscar" }))

    expect(await screen.findByRole("status")).toHaveTextContent("Ferremax quedó en la cartera de tu ubicación.")
    expect(buscar).toHaveBeenCalledWith({ p_rtn: "0801-1999-12345", p_destino: null }, expect.anything())
    expect(falso.from.mock.calls.filter(([t]) => t === "clientes").length).toBeGreaterThan(consultasAntes)
  })

  it("si no lo encuentra o hay varios, lo dice sin mostrar datos de nadie", async () => {
    await comoVendedor({ buscar_cliente_por_rtn: () => ({ data: { estado: "ambiguo" }, error: null }) })

    fireEvent.click(screen.getByRole("button", { name: /agregar por rtn/i }))
    fireEvent.change(screen.getByLabelText("RTN del cliente"), { target: { value: "0801199912345" } })
    fireEvent.click(screen.getByRole("button", { name: "Buscar" }))

    expect(await screen.findByRole("status")).toHaveTextContent("Hay más de un cliente con ese RTN")
  })
})
