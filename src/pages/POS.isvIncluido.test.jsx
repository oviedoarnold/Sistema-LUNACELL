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
  Los precios incluyen el ISV (0069) en el POS: lo que la pantalla muestra antes de
  cobrar y lo que viaja al servidor. Lo que hace la base está en
  pruebas-sql/isv-incluido.test.mjs. Datos ficticios.
*/

const PRODUCTOS = [{ id: "p1", code: "A-001", name: "Audífonos de prueba", category: "Audio", price: 299, stock: 10, minStock: 1 }]
const CLIENTES = [{ id: "c1", name: "Cliente de prueba", rtn: "", phone: "", address: "", email: "" }]

const STORE = { id: "store", name: "Store de prueba", type: "tienda", fiscal: true, pricesIncludeTax: true }
const STORE_APAGADA = { ...STORE, pricesIncludeTax: false }
const BODEGA = { id: "bodega", name: "Bodega de prueba", type: "bodega", pricesIncludeTax: false }

async function renderPOS({ ubicaciones = [STORE, BODEGA], ubicacionOperativa = "store", fallarEn = {}, rpcsExtra = {} } = {}) {
  return renderizarPantalla(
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
      ubicaciones,
      existencias: ["store", "bodega"].map((u) => ({ locationId: u, productId: "p1", quantity: 10 })),
      ubicacionOperativa,
      fallarEn,
      rpcsExtra,
      esperar: ["ventas", "ubicaciones"],
    }
  )
}

const totales = () => document.querySelector(".totals")
const fila = (texto) => [...totales().querySelectorAll(".totals-row")].find((f) => f.textContent.includes(texto))
const casillaIsv = () => screen.getByRole("checkbox", { name: /ISV/ })
const elegirEfectivo = () => fireEvent.click(screen.getByRole("radio", { name: "Efectivo" }))
const facturar = () => fireEvent.click(screen.getByRole("button", { name: /generar factura/i }))
const llamadaDeVenta = (falso) => falso.rpc.mock.calls.find(([n]) => n === "registrar_venta_con_medios")?.[1]

describe("POS: los precios incluyen ISV", () => {
  it("en Store con la propiedad: 299.00 se cobra 299.00 (260.00 + 39.00) y la casilla queda fija", async () => {
    await renderPOS()

    agregar("Audífonos de prueba")

    expect(fila("Subtotal")).toHaveTextContent("L 260.00")
    expect(fila("ISV")).toHaveTextContent("L 39.00")
    expect(totales().querySelector(".grand")).toHaveTextContent("L 299.00")
    expect(casillaIsv()).toBeChecked()
    expect(casillaIsv()).toBeDisabled()
  })

  it("envía el total que vio el vendedor y la base guarda lo mismo", async () => {
    const { falso } = await renderPOS()

    agregar("Audífonos de prueba")
    elegirEfectivo()
    facturar()

    await waitFor(() => expect(falso.datos.ventas).toHaveLength(1))

    expect(llamadaDeVenta(falso)).toMatchObject({
      p_total_visto: 299,
      p_cobros: [expect.objectContaining({ medio: "efectivo", monto: 299 })],
    })
    expect(llamadaDeVenta(falso)).not.toHaveProperty("p_con_isv")
    expect(falso.datos.ventas[0]).toMatchObject({ subtotal: 260, isv: 39, total: 299 })
  })

  it("con la propiedad apagada, Store suma el ISV encima como hasta hoy", async () => {
    const { falso } = await renderPOS({ ubicaciones: [STORE_APAGADA, BODEGA] })

    agregar("Audífonos de prueba")

    expect(fila("Subtotal")).toHaveTextContent("L 299.00")
    expect(totales().querySelector(".grand")).toHaveTextContent("L 343.85")
    expect(casillaIsv()).toBeEnabled()

    elegirEfectivo()
    facturar()

    await waitFor(() => expect(falso.datos.ventas).toHaveLength(1))
    expect(llamadaDeVenta(falso)).toMatchObject({ p_total_visto: 343.85 })
    expect(falso.datos.ventas[0]).toMatchObject({ subtotal: 299, total: 343.85 })
  })

  it("en Bodega (sin factura fiscal) la venta viaja igual que antes, sin el total visto", async () => {
    const { falso } = await renderPOS({ ubicacionOperativa: "bodega" })

    agregar("Audífonos de prueba")
    fireEvent.click(casillaIsv())
    elegirEfectivo()
    facturar()

    await waitFor(() => expect(falso.datos.ventas).toHaveLength(1))
    expect(llamadaDeVenta(falso)).not.toHaveProperty("p_total_visto")
    expect(falso.datos.ventas[0]).toMatchObject({ subtotal: 299, total: 343.85 })
  })

  it("si la propiedad cambió con el carrito abierto, avisa y vuelve a leer las ubicaciones", async () => {
    const mensaje = "El total cambió: viste 299.00, y con la configuración actual de la ubicación el total es 343.85. Revisa el carrito y vuelve a cobrar"
    const { falso } = await renderPOS({ fallarEn: { registrar_venta_con_medios: { rpc: { code: "II002", message: mensaje } } } })

    agregar("Audífonos de prueba")
    elegirEfectivo()

    const lecturas = () => falso.from.mock.calls.filter(([t]) => t === "ubicaciones").length
    const antes = lecturas()

    Swal.fire.mockClear()
    facturar()

    await waitFor(() => expect(Swal.fire).toHaveBeenCalledWith(expect.objectContaining({ title: "El total cambió" })))
    expect(Swal.fire.mock.calls.at(-1)[0].text).toContain(mensaje)
    await waitFor(() => expect(lecturas()).toBeGreaterThan(antes))
    expect(falso.datos.ventas || []).toHaveLength(0)
  })
})

describe("POS: pedido hacia la ubicación cuyos precios incluyen ISV", () => {
  it("Bodega envía a Store: muestra 299.00 y manda el total visto", async () => {
    const llamadas = []

    await renderPOS({
      ubicacionOperativa: "bodega",
      rpcsExtra: {
        entregar_pedido: (argumentos) => {
          llamadas.push(argumentos)

          return {
            data: { pedido_id: "ped-1", numero: "PED-000001", estado: "pendiente", destino: "Store de prueba", total: 299, cobrado: 299, saldo: 0, repetido: false },
            error: null,
          }
        },
        clientes_para_pedido: () => ({ data: [{ id: "c1", nombre: "Cliente de prueba", rtn: "", telefono: "" }], error: null }),
        precios_de_pedido: () => ({ data: {}, error: null }),
      },
    })

    fireEvent.click(screen.getByRole("button", { name: "Enviar pedido" }))
    fireEvent.change(screen.getByLabelText("Ubicación que factura"), { target: { value: "store" } })
    fireEvent.focus(screen.getByLabelText(/^Cliente/))
    fireEvent.click(await screen.findByText("Cliente de prueba"))
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    agregar("Audífonos de prueba")

    expect(fila("Subtotal")).toHaveTextContent("L 260.00")
    expect(totales().querySelector(".grand")).toHaveTextContent("L 299.00")
    expect(casillaIsv()).toBeDisabled()

    elegirEfectivo()
    Swal.fire.mockResolvedValueOnce({ isConfirmed: true })
    fireEvent.click(screen.getByRole("button", { name: "Entregar y enviar pedido" }))

    await waitFor(() => expect(llamadas).toHaveLength(1))
    expect(llamadas[0]).toMatchObject({
      p_destino: "store",
      p_con_isv: true,
      p_total_visto: 299,
      p_cobros: [expect.objectContaining({ medio: "efectivo", monto: 299 })],
    })
  })
})
