import { describe, it, expect, vi, beforeEach } from "vitest"
import { screen, fireEvent, within, waitFor } from "@testing-library/react"
import Swal from "sweetalert2"

import { AuthProvider } from "../context/AuthContext"
import ProductProvider from "../context/ProductContext"
import SalesProvider from "../context/SalesContext"
import ClientsProvider from "../context/ClientsContext"
import { EMPRESA, renderizarPantalla } from "../test/pantallas"
import Receivables from "./Receivables"

/*
  Cuentas por Cobrar con saldos iniciales (0058): una sola cuenta por cliente,
  el saldo inicial se cobra primero y se reconoce por su etiqueta dorada. El
  reparto que vale es el del servidor; la pantalla solo lo enseña.
*/

vi.mock("../lib/supabase", () => ({
  get supabase() {
    return globalThis.__supabaseFalso
  },
  hayConexionConfigurada: true,
}))

const CLIENTES = [
  { id: "c1", name: "Ferremax", rtn: "", phone: "", address: "", email: "" },
  { id: "c2", name: "Solo saldo", rtn: "", phone: "", address: "", email: "" },
]

const factura = {
  id: "v1",
  invoiceNumber: "FAC-00001",
  correlativo: 1,
  date: "01/12/2026",
  isoDate: "2026-12-01T16:00:00Z",
  timestamp: Date.parse("2026-12-01T16:00:00Z"),
  clientId: "c1",
  clientName: "Ferremax",
  items: [{ productId: "p1", name: "Cargador", qty: 1, quantity: 1, price: 5000, subtotal: 5000 }],
  subtotal: 5000,
  tax: 0,
  total: 5000,
  paymentType: "credito",
  type: "credito",
  status: "pendiente",
  payments: [],
}

const saldo = (extra = {}) => ({
  id: "s1",
  empresa_id: EMPRESA,
  cliente_id: "c1",
  ubicacion_id: "u1",
  monto_original: 15000,
  monto: 15000,
  fecha_corte: "2026-11-30",
  referencia: "Libro 2",
  estado: "vigente",
  registrado_por_nombre: "Administradora",
  registrado_en: "2026-12-01T16:00:00Z",
  ...extra,
})

const ABONO = { id: "a1", empresa_id: EMPRESA, saldo_inicial_id: "s1", monto: 3000, fecha: "2026-12-02T16:00:00Z", pago_id: "p0" }

function renderCxC({ saldos = [saldo()], abonos = [ABONO], fallarEn = {} } = {}) {
  return renderizarPantalla(
    <AuthProvider>
      <ProductProvider>
        <ClientsProvider>
          <SalesProvider>
            <Receivables />
          </SalesProvider>
        </ClientsProvider>
      </ProductProvider>
    </AuthProvider>,
    {
      ventas: [factura],
      clientes: CLIENTES,
      tablasExtra: { saldos_iniciales_cliente: saldos, abonos_saldo_inicial: abonos, cambios_saldo_inicial: [] },
      fallarEn,
      esperar: ["ventas", "clientes", "saldos_iniciales_cliente"],
    }
  )
}

const filaDe = (nombre) => screen.getByText(nombre).closest("tr")

const cobrarA = (nombre, monto) => {
  fireEvent.click(within(filaDe(nombre)).getByRole("button", { name: /abonar/i }))
  fireEvent.change(screen.getByLabelText(/monto del abono/i), { target: { value: String(monto) } })
}

beforeEach(() => {
  Swal.fire.mockClear()
})

describe("la lista de cuentas", () => {
  it("suma el saldo inicial a la deuda y lo muestra en su columna con la etiqueta", async () => {
    await renderCxC()

    const fila = filaDe("Ferremax")

    expect(within(fila).getByText("Saldo inicial")).toHaveClass("etiqueta-saldo-inicial")
    expect(fila).toHaveTextContent("L 12,000.00")
    expect(fila).toHaveTextContent("L 17,000.00")
  })

  it("un cliente que solo debe su saldo inicial también aparece, sin facturas", async () => {
    await renderCxC({ saldos: [saldo(), saldo({ id: "s2", cliente_id: "c2", monto: 800, monto_original: 800 })] })

    const fila = filaDe("Solo saldo")

    expect(fila).toHaveTextContent("L 800.00")
    expect(within(fila).getByRole("button", { name: /abonar/i })).toBeEnabled()
  })

  it("un saldo anulado no aparece ni suma", async () => {
    await renderCxC({ saldos: [saldo({ estado: "anulado", anulado_por_nombre: "A", anulado_en: "2026-12-02", motivo_anulacion: "x" })], abonos: [] })

    const fila = filaDe("Ferremax")

    expect(fila).toHaveTextContent("L 5,000.00")
    expect(within(fila).queryByText("Saldo inicial")).not.toBeInTheDocument()
  })

  it("si no se pudieron leer los saldos iniciales, lo avisa y no deja abonar", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    await renderCxC({ fallarEn: { saldos_iniciales_cliente: { message: "sin red" } } })

    expect(await screen.findByRole("alert")).toHaveTextContent(/no se pudieron cargar los saldos iniciales/i)
    expect(within(filaDe("Ferremax")).getByRole("button", { name: /abonar/i })).toBeDisabled()
  })
})

describe("el detalle y el cobro", () => {
  it("el detalle pone el saldo inicial primero, con su corte, y separa los totales", async () => {
    await renderCxC()

    fireEvent.click(within(filaDe("Ferremax")).getByRole("button", { name: /ver detalle/i }))

    const dialogo = (await screen.findByRole("heading", { name: "Detalle de la cuenta · Ferremax" })).closest("[role='dialog']")
    const tabla = within(dialogo).getByRole("table")
    const filas = within(tabla).getAllByRole("row").slice(1)

    expect(filas[0]).toHaveTextContent("Saldo inicial")
    expect(filas[0]).toHaveTextContent("Corte 30/11/2026")
    expect(filas[0]).toHaveTextContent("L 12,000.00")
    expect(filas[1]).toHaveTextContent("FAC-00001")
  })

  it("la previa reparte primero el saldo inicial y dice que queda cancelado", async () => {
    await renderCxC()

    cobrarA("Ferremax", 14000)

    expect(screen.getByText("Saldo inicial pendiente").nextSibling).toHaveTextContent("L 12,000.00")

    const previa = screen.getAllByRole("listitem").filter((li) => li.classList.contains("cxc-previa-fila"))

    expect(previa).toHaveLength(2)
    expect(within(previa[0]).getByText("Saldo inicial")).toBeInTheDocument()
    expect(previa[0]).toHaveTextContent("L 12,000.00")
    expect(previa[0]).toHaveTextContent("queda cancelado")
    expect(previa[1]).toHaveTextContent("FAC-00001")
    expect(previa[1]).toHaveTextContent("queda L 3,000.00")
  })

  it("cobra por registrar_abono_de_cuenta y el resumen nombra el saldo inicial", async () => {
    const { falso } = await renderCxC()

    falso.rpc.mockImplementation((nombre) =>
      Promise.resolve(
        nombre === "registrar_abono_de_cuenta"
          ? {
              data: {
                pago_id: "p1", cliente_id: "c1", monto: 14000, saldo_anterior: 17000, saldo_posterior: 3000,
                fecha: "2026-12-09T16:00:00Z", repetido: false,
                aplicaciones: [
                  {
                    tipo: "saldo_inicial", saldo_inicial_id: "s1", venta_id: null, numero_factura: "Saldo inicial", correlativo: null,
                    fecha_corte: "2026-11-30", monto_aplicado: 12000, saldo_anterior_factura: 12000, saldo_posterior_factura: 0,
                  },
                  {
                    tipo: "factura", venta_id: "v1", numero_factura: "FAC-00001", correlativo: 1,
                    monto_aplicado: 2000, saldo_anterior_factura: 5000, saldo_posterior_factura: 3000,
                  },
                ],
              },
              error: null,
            }
          : { data: null, error: null }
      )
    )

    cobrarA("Ferremax", 14000)
    fireEvent.click(screen.getByRole("radio", { name: "Efectivo" }))
    fireEvent.click(screen.getByRole("button", { name: /confirmar abono/i }))

    await waitFor(() => expect(Swal.fire).toHaveBeenCalledWith(expect.objectContaining({ icon: "success" })))

    const llamada = falso.rpc.mock.calls.find(([n]) => n === "registrar_abono_de_cuenta")

    expect(llamada[1]).toMatchObject({ p_cliente_id: "c1", p_monto: 14000 })

    const { text } = Swal.fire.mock.calls.find(([d]) => d.icon === "success")[0]

    expect(text).toContain("Saldo inicial: L 12,000.00 · cancelado")
    expect(text).toContain("FAC-00001: L 2,000.00 · queda L 3,000.00")
  })
})
