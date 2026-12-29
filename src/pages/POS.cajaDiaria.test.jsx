import { describe, it, expect, vi } from "vitest"
import { screen, fireEvent, waitFor } from "@testing-library/react"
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
  Caja diaria (0070) en Facturar: con la caja apagada todo es como hoy; usada sin
  exigir, la venta sigue igual; donde se exige, el rechazo de la base ofrece abrir
  la caja y el carrito no se pierde. Lo que hace la base está en
  pruebas-sql/caja-diaria.test.mjs. Datos ficticios.
*/

const PRODUCTOS = [{ id: "p1", code: "A-001", name: "Cargador de prueba", category: "Carga", price: 100, stock: 10, minStock: 1 }]
const BODEGA = { id: "bodega", name: "Bodega de prueba", type: "bodega" }

const ESTADO = {
  ubicacion_id: "bodega",
  ubicacion: "Bodega de prueba",
  usa: true,
  exige: false,
  puede_operar: true,
  estado: "sin_abrir",
  caja: null,
  ultima_cerrada: null,
  sin_caja: null,
}

function renderPOS({ bodega = BODEGA, fallarEn = {}, estado = ESTADO } = {}) {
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
      clientes: [],
      ubicaciones: [bodega],
      existencias: [{ locationId: "bodega", productId: "p1", quantity: 10 }],
      ubicacionOperativa: "bodega",
      fallarEn,
      rpcsExtra: { estado_de_caja: () => ({ data: estado, error: null }) },
      esperar: ["ventas", "ubicaciones"],
    }
  )
}

const elegirEfectivo = () => fireEvent.click(screen.getByRole("radio", { name: "Efectivo" }))
const facturar = () => fireEvent.click(screen.getByRole("button", { name: /generar factura/i }))
const llamadasA = (falso, nombre) => falso.rpc.mock.calls.filter(([n]) => n === nombre)

describe("POS: caja diaria", () => {
  it("con la caja apagada no hay barra, no se consulta la caja y se vende como hoy", async () => {
    const { falso } = await renderPOS({ bodega: { ...BODEGA, usesCashRegister: false } })

    agregar("Cargador de prueba")
    elegirEfectivo()
    facturar()

    await waitFor(() => expect(falso.datos.ventas).toHaveLength(1))
    expect(llamadasA(falso, "estado_de_caja")).toHaveLength(0)
    expect(screen.queryByText("Caja sin abrir")).not.toBeInTheDocument()
  })

  it("usada sin exigir: la barra avisa, la venta sale igual y la caja vuelve a leerse", async () => {
    const { falso } = await renderPOS({ bodega: { ...BODEGA, usesCashRegister: true, requiresCashOpening: false } })

    expect(await screen.findByText("Caja sin abrir")).toBeInTheDocument()
    const antes = llamadasA(falso, "estado_de_caja").length

    agregar("Cargador de prueba")
    elegirEfectivo()
    facturar()

    await waitFor(() => expect(falso.datos.ventas).toHaveLength(1))
    await waitFor(() => expect(llamadasA(falso, "estado_de_caja").length).toBeGreaterThan(antes))
  })

  it("donde se exige y la base la rechaza (CJ001): ofrece abrir la caja y el carrito sigue", async () => {
    const { falso } = await renderPOS({
      bodega: { ...BODEGA, usesCashRegister: true, requiresCashOpening: true },
      estado: { ...ESTADO, exige: true },
      fallarEn: { registrar_venta_con_medios: { rpc: { code: "CJ001", message: "Abre la caja para vender: en esta ubicación se exige la apertura de caja" } } },
    })

    expect(await screen.findByText("Aquí se exige abrir la caja para vender.")).toBeInTheDocument()

    agregar("Cargador de prueba")
    elegirEfectivo()
    Swal.fire.mockClear()
    Swal.fire.mockImplementation(() => Promise.resolve({ isConfirmed: true }))
    facturar()

    await waitFor(() => expect(Swal.fire).toHaveBeenCalledWith(expect.objectContaining({ title: "Abre la caja para vender", confirmButtonText: "Abrir caja" })))
    expect(await screen.findByRole("dialog")).toBeInTheDocument()
    expect(falso.datos.ventas || []).toHaveLength(0)
    expect(document.querySelector(".cart-row")).not.toBeNull()
  })
})
