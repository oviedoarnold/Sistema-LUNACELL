import { describe, it, expect, vi } from "vitest"
import { act, screen, fireEvent, waitFor } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import Swal from "sweetalert2"

import { AuthProvider } from "../context/AuthContext"
import ProductProvider from "../context/ProductContext"
import SalesProvider from "../context/SalesContext"
import { renderizarPantalla } from "../test/pantallas"
import Pedidos from "./Pedidos"

vi.mock("../lib/supabase", () => ({
  get supabase() {
    return globalThis.__supabaseFalso
  },
  hayConexionConfigurada: true,
}))

/*
  La vista «Consolidados» del módulo Pedidos (0061): la lista, el detalle agrupado por
  origen, el resumen antes de facturar y las acciones del destino. Lo que el servidor
  hace con cada una está en pruebas-sql/pedidos-consolidados.test.mjs.
*/

const ENVIO = (numero, origen, productos, cambios = {}) => ({
  pedido_id: `id-${numero}`,
  numero,
  estado: "pendiente",
  origen,
  destino: "Ruta Gira 1",
  nombre_cliente: "Cliente PCO",
  forma_pago: "credito",
  total: productos.reduce((n, p) => n + p.subtotal, 0),
  cobrado: origen === "Bodega" ? 500 : 300,
  saldo: productos.reduce((n, p) => n + p.subtotal, 0) - (origen === "Bodega" ? 500 : 300),
  entregado_en: "2026-12-13T15:00:00Z",
  fecha_vencimiento: origen === "Bodega" ? "2031-03-31" : "2031-02-28",
  activo: true,
  productos,
  ...cambios,
})

const DETALLE = (cambios = {}) => ({
  consolidado_id: "pco-1",
  numero: "PCO-000001",
  estado: "abierto",
  creado_en: "2026-12-13T15:00:00Z",
  creado_por: "Store",
  envios: 2,
  origenes: ["Bodega", "Store"],
  completo: true,
  nombre_cliente: "Cliente PCO",
  destino: "Ruta Gira 1",
  cuentas: {
    envios: 2,
    subtotal: 2500,
    isv: 0,
    total: 2500,
    cobrado: 800,
    saldo: 1700,
    cargo: 0,
    forma_pago: "credito",
    vencimiento_sugerido: "2031-02-28",
    bloqueos: [],
  },
  puede_facturar: true,
  puede_cerrar: true,
  puede_cancelar: true,
  lista: [
    ENVIO("PED-000001", "Bodega", [
      { producto_id: "c", nombre: "Cargador", cantidad: 5, precio: 200, subtotal: 1000 },
      { producto_id: "k", nombre: "Cable", cantidad: 3, precio: 100, subtotal: 300 },
    ]),
    ENVIO("PED-000002", "Store", [
      { producto_id: "a", nombre: "Audífonos", cantidad: 4, precio: 250, subtotal: 1000 },
      { producto_id: "v", nombre: "Vidrio", cantidad: 2, precio: 100, subtotal: 200 },
    ]),
  ],
  ...cambios,
})

async function renderConsolidados({ detalle = DETALLE(), bandeja = null } = {}) {
  const llamadas = []
  const anotar = (nombre, responder) => (a) => {
    llamadas.push([nombre, a])

    return { data: responder(a), error: null }
  }

  await renderizarPantalla(
    <AuthProvider>
      <ProductProvider>
        <SalesProvider>
          <MemoryRouter initialEntries={["/pedidos"]}>
            <Pedidos />
          </MemoryRouter>
        </SalesProvider>
      </ProductProvider>
    </AuthProvider>,
    {
      rolDelUsuario: "vendedor",
      permisosDelUsuario: ["pos"],
      ubicacionOperativa: "ruta",
      rpcsExtra: {
        bandeja_de_pedidos: () => ({ data: [], error: null }),
        avisos_de_pedidos: () => ({ data: { pendientes: 0, sin_leer: 0, ultimos: [] }, error: null }),
        bandeja_de_consolidados: anotar("bandeja_de_consolidados", () => bandeja || [{ ...detalle, total: 2500, cobrado: 800, saldo: 1700 }]),
        detalle_de_consolidado: anotar("detalle_de_consolidado", () => detalle),
        facturar_consolidado: anotar("facturar_consolidado", () => ({ ...detalle, estado: "facturado", numero_factura: "INT-000010", ya_facturado: false, es_fiscal: false })),
        cerrar_consolidado: anotar("cerrar_consolidado", () => ({ ...detalle, estado: "cerrado" })),
        cancelar_consolidado: anotar("cancelar_consolidado", () => ({ ...detalle, estado: "cancelado" })),
      },
      esperar: ["ventas"],
    }
  )

  fireEvent.click(screen.getByRole("button", { name: "Consolidados" }))
  await screen.findByRole("button", { name: /Abrir el pedido consolidado PCO-000001/ })

  return llamadas
}

const paso = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)))

async function abrir() {
  fireEvent.click(screen.getByRole("button", { name: /Abrir el pedido consolidado PCO-000001/ }))
  await screen.findByText("Pedido consolidado PCO-000001")
}

describe("Pedidos: consolidados (0061)", () => {
  it("la lista muestra número, cliente, envíos, orígenes, total, cobrado, saldo y estado", async () => {
    const llamadas = await renderConsolidados()
    const tarjeta = screen.getByRole("button", { name: /Abrir el pedido consolidado PCO-000001/ })

    expect(llamadas[0]).toEqual(["bandeja_de_consolidados", { p_estado: "abierto" }])
    expect(tarjeta).toHaveTextContent("Cliente PCO")
    expect(tarjeta).toHaveTextContent("2 envíos · Bodega, Store → Ruta Gira 1")
    expect(tarjeta).toHaveTextContent("Cobrado L 800.00")
    expect(tarjeta).toHaveTextContent("Saldo L 1,700.00")
    expect(tarjeta).toHaveTextContent("Abierto")
  })

  it("un origen sin acceso completo no ve cliente ni importes", async () => {
    const ajeno = { consolidado_id: "pco-1", numero: "PCO-000001", estado: "abierto", creado_en: "2026-12-13T15:00:00Z", envios: 2, origenes: ["Bodega", "Store"], completo: false }

    await renderConsolidados({ bandeja: [ajeno] })

    const tarjeta = screen.getByRole("button", { name: /Abrir el pedido consolidado PCO-000001/ })

    expect(tarjeta).toHaveTextContent("Pedido de otra ubicación")
    expect(tarjeta).not.toHaveTextContent("L ")
  })

  it("el detalle agrupa los envíos por origen, con su PED y sus productos, y resume lo que saldría en la factura", async () => {
    await renderConsolidados()
    await abrir()

    expect(screen.getByRole("region", { name: "Envíos de Bodega" })).toHaveTextContent("PED-000001")
    expect(screen.getByRole("region", { name: "Envíos de Store" })).toHaveTextContent("Audífonos")
    expect(screen.getByText("Total de la factura").closest(".totals-row")).toHaveTextContent("L 2,500.00")
    expect(screen.getByText("Pendiente del cliente").closest(".totals-row")).toHaveTextContent("L 1,700.00")
  })

  it("facturar a crédito pide confirmar el vencimiento, con el más próximo como tope", async () => {
    const llamadas = await renderConsolidados()

    await abrir()
    Swal.fire.mockResolvedValueOnce({ isConfirmed: true, value: "2031-02-20" })
    fireEvent.click(screen.getByRole("button", { name: "Facturar" }))
    await paso()

    const pregunta = Swal.fire.mock.calls.find(([o]) => o?.input === "date")[0]

    expect(pregunta.inputValue).toBe("2031-02-28")
    expect(pregunta.inputAttributes.max).toBe("2031-02-28")
    expect(pregunta.inputValidator("2031-03-31")).toMatch(/posterior/)
    expect(pregunta.text).toMatch(/Cobrado en los orígenes: L 800.00/)

    await waitFor(() => expect(llamadas).toContainEqual(["facturar_consolidado", { p_consolidado: "pco-1", p_fecha_vencimiento: "2031-02-20" }]))
    // Un documento interno no se anuncia como factura.
    await waitFor(() =>
      expect(Swal.fire).toHaveBeenCalledWith(
        expect.objectContaining({ title: "Documento interno INT-000010 emitido", text: expect.stringMatching(/^Un solo documento para los/) })
      )
    )
  })

  it("cerrar pide confirmación y dice que no factura; cancelar todo pide el motivo", async () => {
    const llamadas = await renderConsolidados()

    await abrir()
    Swal.fire.mockResolvedValueOnce({ isConfirmed: true })
    fireEvent.click(screen.getByRole("button", { name: "Cerrar pedido" }))
    await paso()

    expect(Swal.fire).toHaveBeenCalledWith(expect.objectContaining({ text: expect.stringMatching(/Cerrar no factura/) }))
    await waitFor(() => expect(llamadas).toContainEqual(["cerrar_consolidado", { p_consolidado: "pco-1" }]))

    Swal.fire.mockResolvedValueOnce({ isConfirmed: true, value: "  El cliente ya no lo quiere " })
    fireEvent.click(await screen.findByRole("button", { name: "Cancelar todo" }))
    await paso()

    await waitFor(() =>
      expect(llamadas).toContainEqual([
        "cancelar_consolidado",
        { p_consolidado: "pco-1", p_motivo: "El cliente ya no lo quiere", p_envios: [], p_clave_idempotencia: expect.any(String) },
      ])
    )
  })

  it("un envío por resolver bloquea la factura y lo dice", async () => {
    const bloqueado = DETALLE({
      puede_facturar: false,
      cuentas: { ...DETALLE().cuentas, bloqueos: [{ pedido_id: "id-PED-000001", numero: "PED-000001", estado: "por_resolver" }] },
    })

    await renderConsolidados({ detalle: bloqueado })
    await abrir()

    expect(screen.getByRole("alert")).toHaveTextContent("PED-000001 está por resolver")
    expect(screen.queryByRole("button", { name: "Facturar" })).not.toBeInTheDocument()
  })
})
