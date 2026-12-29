import { describe, it, expect } from "vitest"
import { render, screen } from "@testing-library/react"

import TicketDeCaja from "./TicketDeCaja"

/*
  Los tickets de la caja (0070): documentos internos, sin CAI, rango, RTN ni
  número fiscal, con su propio correlativo. Datos ficticios.
*/
const EMPRESA = { name: "Empresa de prueba", razonSocial: "Empresa de prueba S. de R.L.", address: "Calle 1", phone: "0000-0000" }

const CAJA = {
  id: "c1",
  numero: 12,
  ubicacion: "Tienda de prueba",
  abierta_en: "2026-12-28T14:00:00Z",
  abierta_por_nombre: "Cajera de prueba",
  efectivo_inicial: 5000,
  nota_apertura: "Billetes de 100",
}

const CERRADA = {
  ...CAJA,
  estado: "cerrada",
  cerrada_en: "2026-12-29T00:00:00Z",
  cerrada_por_nombre: "Cajera de prueba",
  efectivo_contado: 7480,
  debe_haber: 7500,
  diferencia: -20,
  nota_cierre: "Faltan 20",
  resumen: {
    ventas: { efectivo: 8450, tarjeta: 3200, transferencia: 2600, enlace: 1150, total: 15400, cargo: 54.4 },
    credito: { total: 1800 },
    abonos: { efectivo: 500, total: 500 },
    entradas_efectivo: { liquidaciones_recibidas: 0, total: 0 },
    salidas_efectivo: { reembolsos: 25, liquidaciones_entregadas: 0, total: 25 },
    sin_medio: { total: 0, cantidad: 0 },
    efectivo_inicial: 5000,
    gastos: { total: 450 },
    retiros: { total: 6000 },
    debe_haber: 7475,
  },
  movimientos: [
    { id: "g1", tipo: "gasto", descripcion: "Agua purificada para la tienda durante todo el mes de diciembre", monto: 300, anulado: false },
    { id: "g2", tipo: "gasto", descripcion: "Bolsas", monto: 150, anulado: false },
    { id: "g3", tipo: "gasto", descripcion: "Repetido", monto: 99, anulado: true },
    { id: "r1", tipo: "retiro", numero: 4, motivo: "entrega_propietario", recibe: "Propietario", monto: 6000, anulado: false },
  ],
}

const texto = (container) => container.textContent

describe("tickets de la caja", () => {
  it("apertura: empresa, ubicación, número propio, responsable, efectivo inicial y firma; documento interno", () => {
    const { container } = render(<TicketDeCaja tipo="apertura" caja={CAJA} empresa={EMPRESA} />)

    expect(screen.getByText("APERTURA DE CAJA")).toBeInTheDocument()
    expect(screen.getByText("CAJA-000012")).toBeInTheDocument()
    expect(screen.getByText("Documento interno")).toBeInTheDocument()
    expect(screen.getByText("Tienda de prueba")).toBeInTheDocument()
    expect(screen.getByText("L 5,000.00")).toBeInTheDocument()
    expect(screen.getByText("Firma: Cajera de prueba")).toBeInTheDocument()
    expect(texto(container)).not.toMatch(/CAI|RTN|Rango/)
    expect(container.querySelector(".tk").dataset.anchoDePapel).toBe("80")
  })

  it("retiro: motivo, quién recibe, quién registró, monto y dos firmas; la reimpresión lo dice", () => {
    const movimiento = { numero: 4, motivo: "otro", descripcion: "Pago de flete", recibe: "Transportes", registrado_por_nombre: "Cajera de prueba", registrado_en: "2026-12-28T16:00:00Z", monto: 1234567.89 }

    render(<TicketDeCaja tipo="retiro" caja={CAJA} movimiento={movimiento} empresa={EMPRESA} reimpresion />)

    expect(screen.getByText("REIMPRESIÓN")).toBeInTheDocument()
    expect(screen.getByText("RET-000004")).toBeInTheDocument()
    expect(screen.getByText("Otro")).toBeInTheDocument()
    expect(screen.getByText("Detalle: Pago de flete")).toBeInTheDocument()
    expect(screen.getByText("L 1,234,567.89")).toBeInTheDocument()
    expect(screen.getByText("Entrega: nombre y firma")).toBeInTheDocument()
    expect(screen.getByText("Recibe: Transportes")).toBeInTheDocument()
  })

  it("cierre: ventas por medio, crédito, abonos, gastos y retiros uno por uno, cuadre, contado, diferencia y nota", () => {
    const { container } = render(<TicketDeCaja tipo="cierre" caja={CERRADA} empresa={EMPRESA} />)

    expect(screen.getByText("CIERRE DE CAJA")).toBeInTheDocument()
    expect(screen.getByText("15,400.00")).toBeInTheDocument()
    expect(screen.getByText(/Incluye L 54.40 de cargo/)).toBeInTheDocument()
    expect(screen.getByText("Crédito (no se suma)")).toBeInTheDocument()
    expect(screen.getByText(/Agua purificada para la tienda durante todo el mes/)).toBeInTheDocument()
    expect(screen.getByText("ANULADO")).toBeInTheDocument()
    expect(screen.getByText(/RET-000004 Entrega al propietario · Propietario/)).toBeInTheDocument()
    expect(screen.getByText("− Reembolsos en efectivo")).toBeInTheDocument()
    expect(screen.getByText("7,500.00")).toBeInTheDocument()
    expect(screen.getByText("FALTA L 20.00")).toBeInTheDocument()
    expect(screen.getByText("Nota: Faltan 20")).toBeInTheDocument()
    expect(texto(container)).not.toMatch(/CAI|RTN/)
  })

  it("sin datos no dibuja nada", () => {
    const { container } = render(<TicketDeCaja tipo="retiro" caja={CAJA} />)

    expect(container).toBeEmptyDOMElement()
  })
})
