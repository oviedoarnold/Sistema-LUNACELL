import { describe, it, expect, vi } from "vitest"
import { act, screen, fireEvent, waitFor } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import Swal from "sweetalert2"

import { AuthProvider } from "../context/AuthContext"
import ProductProvider from "../context/ProductContext"
import ClientsProvider from "../context/ClientsContext"
import SalesProvider from "../context/SalesContext"
import LocationsProvider from "../context/LocationsContext"
import { renderizarPantalla } from "../test/pantallas"
import { agregarProducto as agregar } from "../test/carrito"
import POS from "./POS"

vi.mock("../lib/supabase", () => ({
  get supabase() {
    return globalThis.__supabaseFalso
  },
  hayConexionConfigurada: true,
}))

/*
  «Enviar pedido» con pedidos consolidados (0061): lo normal sigue siendo un pedido
  nuevo; agregar a uno existente es una elección expresa entre los pedidos abiertos del
  mismo cliente y destino, y cambiar de cliente o de destino la anula. Lo que hace el
  servidor está en pruebas-sql/pedidos-consolidados.test.mjs.
*/

const PRODUCTOS = [{ id: "p1", code: "A-001", name: "Audífonos", category: "Accesorios", price: 250, stock: 10, minStock: 1 }]
const CLIENTES = [
  { id: "c1", name: "Cliente PCO", rtn: "", phone: "9999-0001", address: "", email: "" },
  { id: "c2", name: "Otro cliente", rtn: "", phone: "9999-0002", address: "", email: "" },
]
const STORE = { id: "store", name: "Store", type: "tienda" }
const RUTA = { id: "ruta", name: "Ruta Gira 1", type: "camion" }
const CAMION = { id: "camion-02", name: "Camión 02", type: "camion" }

const ABIERTOS = {
  consolidados: [{ consolidado_id: "pco-1", numero: "PCO-000001", creado_en: "2026-12-13T15:00:00Z", envios: 2, origenes: ["Bodega", "Store"], con_isv: false }],
  pedidos: [{ pedido_id: "ped-9", numero: "PED-000009", entregado_en: "2026-12-13T14:00:00Z", origen: "Bodega", con_isv: true }],
}

const RESUMEN = {
  pedido_id: "ped-3",
  numero: "PED-000003",
  estado: "pendiente",
  origen: "Store",
  destino: "Ruta Gira 1",
  nombre_cliente: "Cliente PCO",
  forma_pago: "contado",
  total: 250,
  cobrado: 250,
  saldo: 0,
  repetido: false,
}

async function renderPOS() {
  const llamadas = []
  const anotar = (nombre, respuesta) => (argumentos) => {
    llamadas.push([nombre, argumentos])

    return { data: respuesta, error: null }
  }

  await renderizarPantalla(
    <AuthProvider>
      <ProductProvider>
        <ClientsProvider>
          <LocationsProvider>
            <SalesProvider>
              <MemoryRouter initialEntries={["/pos"]}>
                <POS />
              </MemoryRouter>
            </SalesProvider>
          </LocationsProvider>
        </ClientsProvider>
      </ProductProvider>
    </AuthProvider>,
    {
      productos: PRODUCTOS,
      clientes: CLIENTES,
      ubicaciones: [STORE, RUTA, CAMION],
      rolDelUsuario: "vendedor",
      permisosDelUsuario: ["pos"],
      existencias: [{ locationId: "store", productId: "p1", quantity: 10 }],
      ubicacionOperativa: "store",
      rpcsExtra: {
        clientes_para_pedido: () => ({ data: CLIENTES.map((c) => ({ id: c.id, nombre: c.name, rtn: c.rtn, telefono: c.phone })), error: null }),
        precios_de_pedido: () => ({ data: {}, error: null }),
        consolidados_abiertos: anotar("consolidados_abiertos", ABIERTOS),
        entregar_pedido: anotar("entregar_pedido", RESUMEN),
        entregar_envio: anotar("entregar_envio", { ...RESUMEN, consolidado_id: "pco-1", consolidado: "PCO-000001", en_consolidado: true }),
      },
      esperar: ["ventas", "ubicaciones"],
    }
  )

  return llamadas
}

const esperar = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)))

async function armarPedido(destino = "ruta", cliente = "Cliente PCO") {
  fireEvent.click(screen.getByRole("button", { name: "Enviar pedido" }))
  fireEvent.change(screen.getByLabelText("Ubicación que factura"), { target: { value: destino } })
  await waitFor(() => expect(screen.queryByText(/^Cargando los clientes/)).not.toBeInTheDocument())
  fireEvent.focus(screen.getByLabelText(/^Cliente/))
  fireEvent.click(await screen.findByText(cliente))
  await esperar()
  agregar("Audífonos")
  fireEvent.click(screen.getByRole("radio", { name: "Efectivo" }))
}

async function enviar() {
  Swal.fire.mockResolvedValueOnce({ isConfirmed: true })
  fireEvent.click(screen.getByRole("button", { name: "Entregar y enviar pedido" }))
  await esperar()
}

describe("POS: agregar el envío a un pedido existente (0061)", () => {
  it("lo normal es un pedido nuevo: no consulta los abiertos y envía con entregar_pedido", async () => {
    const llamadas = await renderPOS()

    await armarPedido()

    expect(screen.getByRole("button", { name: "Crear nuevo pedido" })).toHaveAttribute("aria-pressed", "true")

    await enviar()

    await waitFor(() => expect(llamadas.map((l) => l[0])).toEqual(["entregar_pedido"]))
  })

  it("muestra los pedidos abiertos del cliente con número, envíos y orígenes; el de otro ISV no se puede elegir", async () => {
    await renderPOS()
    await armarPedido()

    fireEvent.click(screen.getByRole("button", { name: "Agregar a un pedido existente" }))

    const consolidado = await screen.findByRole("radio", { name: /PCO-000001.*2 envíos.*Bodega, Store/ })
    const individual = screen.getByRole("radio", { name: /PED-000009.*1 envío.*Bodega/ })

    expect(consolidado).not.toBeDisabled()
    expect(individual).toBeDisabled()
    expect(screen.getByText(/lleva ISV: no se combina/)).toBeInTheDocument()
  })

  it("sin elegir uno, no envía y lo pide", async () => {
    const llamadas = await renderPOS()

    await armarPedido()
    fireEvent.click(screen.getByRole("button", { name: "Agregar a un pedido existente" }))
    await screen.findByRole("radio", { name: /PCO-000001/ })
    fireEvent.click(screen.getByRole("button", { name: "Entregar y enviar pedido" }))
    await esperar()

    expect(Swal.fire).toHaveBeenCalledWith(expect.objectContaining({ title: "Elige el pedido" }))
    expect(llamadas.filter((l) => l[0].startsWith("entregar"))).toHaveLength(0)
  })

  it("elegido un consolidado, el envío viaja con él y se avisa que se agregó", async () => {
    const llamadas = await renderPOS()

    await armarPedido()
    fireEvent.click(screen.getByRole("button", { name: "Agregar a un pedido existente" }))
    fireEvent.click(await screen.findByRole("radio", { name: /PCO-000001/ }))
    await enviar()

    await waitFor(() => expect(llamadas.some((l) => l[0] === "entregar_envio")).toBe(true))

    const [, argumentos] = llamadas.find((l) => l[0] === "entregar_envio")

    expect(argumentos).toMatchObject({ p_consolidado: "pco-1", p_pedido_base: null, p_destino: "ruta", p_cliente_id: "c1" })
    await waitFor(() => expect(Swal.fire).toHaveBeenCalledWith(expect.objectContaining({ title: "Envío PED-000003 agregado al pedido PCO-000001" })))
  })

  it("cambiar de cliente o de destino anula la elección: vuelve a «Crear nuevo pedido»", async () => {
    await renderPOS()
    await armarPedido()

    fireEvent.click(screen.getByRole("button", { name: "Agregar a un pedido existente" }))
    fireEvent.click(await screen.findByRole("radio", { name: /PCO-000001/ }))

    // Otro destino (el cliente sigue: también es de su cartera) y de vuelta al mismo: no reaparece.
    for (const destino of ["camion-02", "ruta"]) {
      fireEvent.change(screen.getByLabelText("Ubicación que factura"), { target: { value: destino } })
      await waitFor(() => expect(screen.queryByText(/^Cargando los clientes/)).not.toBeInTheDocument())
      await esperar()

      expect(screen.getByRole("button", { name: "Crear nuevo pedido" })).toHaveAttribute("aria-pressed", "true")
      expect(screen.queryByRole("radio", { name: /PCO-000001/ })).not.toBeInTheDocument()
    }
  })
})
