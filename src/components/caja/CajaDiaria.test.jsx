import { describe, it, expect, vi, beforeEach } from "vitest"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import Swal from "sweetalert2"

import CajaDiaria from "./CajaDiaria"
import * as api from "../../lib/api/caja"
import { imprimirTicket } from "../../utils/documentUtils"

vi.mock("sweetalert2", () => ({ default: { fire: vi.fn(() => Promise.resolve({ isConfirmed: true, value: "Registrado dos veces" })) } }))

vi.mock("../../lib/api/caja", () => ({
  estadoDeCaja: vi.fn(),
  detalleDeCaja: vi.fn(),
  abrirCaja: vi.fn(),
  registrarGasto: vi.fn(),
  registrarRetiro: vi.fn(),
  anularMovimiento: vi.fn(),
  cerrarCaja: vi.fn(),
  historialDeCajas: vi.fn(),
}))

vi.mock("../../utils/documentUtils", () => ({ imprimirTicket: vi.fn(() => Promise.resolve()) }))

/*
  La caja diaria en Facturar (0070), con la base simulada: el ejemplo del prompt
  (apertura 5,000; debe haber 13,500). Datos ficticios.
*/
const TIENDA = { id: "tienda", name: "Tienda de prueba", usesCashRegister: true, requiresCashOpening: false }

const RESUMEN = {
  ventas: { efectivo: 8450, tarjeta: 3200, transferencia: 2600, enlace: 1150, total: 15400, cargo: 0 },
  credito: { total: 1800, cantidad: 1 },
  abonos: { efectivo: 500, total: 500 },
  entradas_efectivo: { total: 0 },
  salidas_efectivo: { reembolsos: 0, liquidaciones_entregadas: 0, total: 0 },
  sin_medio: { total: 0, cantidad: 0 },
  avisos: { anulaciones_con_reembolso_pendiente: [], por_conciliar: { cantidad: 0, total: 0 } },
  efectivo_inicial: 5000,
  gastos: { total: 450, cantidad: 2 },
  retiros: { total: 0, cantidad: 0 },
  debe_haber: 13500,
}

const CAJA = {
  id: "c1",
  numero: 3,
  ubicacion: "Tienda de prueba",
  estado: "abierta",
  dia: "2026-12-28",
  abierta_en: "2026-12-28T14:00:00Z",
  abierta_por_nombre: "Cajera",
  efectivo_inicial: 5000,
  nota_apertura: "",
  de_otro_dia: false,
  resumen: RESUMEN,
}

const GASTO = { id: "m1", tipo: "gasto", numero: 1, descripcion: "Agua", monto: 300, registrado_por_nombre: "Cajera", registrado_en: "2026-12-28T15:00:00Z", anulado: false }
const RETIRO = { id: "m2", tipo: "retiro", numero: 1, motivo: "deposito_banco", recibe: "Banco", descripcion: "", monto: 6000, registrado_por_nombre: "Cajera", registrado_en: "2026-12-28T16:00:00Z", anulado: false }

const abierta = (cambios = {}) => ({ ubicacion_id: "tienda", ubicacion: "Tienda de prueba", usa: true, exige: false, puede_operar: true, estado: "abierta", caja: CAJA, ...cambios })
const sinAbrir = (cambios = {}) => ({
  ubicacion_id: "tienda",
  ubicacion: "Tienda de prueba",
  usa: true,
  exige: false,
  puede_operar: true,
  estado: "sin_abrir",
  caja: null,
  ultima_cerrada: null,
  sin_caja: { ...RESUMEN, ventas: { ...RESUMEN.ventas, efectivo: 200 }, abonos: { efectivo: 0 } },
  ...cambios,
})

const escribir = (etiqueta, valor) => fireEvent.change(screen.getByLabelText(etiqueta), { target: { value: valor } })

beforeEach(() => {
  vi.clearAllMocks()
  Swal.fire.mockImplementation(() => Promise.resolve({ isConfirmed: true, value: "Registrado dos veces" }))
  api.detalleDeCaja.mockResolvedValue({ ...CAJA, movimientos: [GASTO] })
  api.historialDeCajas.mockResolvedValue({ cajas: [], fuera_de_caja: [] })
})

describe("caja diaria en Facturar", () => {
  it("donde la ubicación no usa la caja no muestra nada ni consulta", () => {
    render(<CajaDiaria ubicacion={{ ...TIENDA, usesCashRegister: false }} />)

    expect(screen.queryByRole("status")).not.toBeInTheDocument()
    expect(api.estadoDeCaja).not.toHaveBeenCalled()
  })

  it("sin abrir es un aviso: muestra lo que ya entró y abre la caja con su ticket", async () => {
    api.estadoDeCaja.mockResolvedValueOnce(sinAbrir()).mockResolvedValueOnce(sinAbrir()).mockResolvedValue(abierta())
    api.abrirCaja.mockResolvedValue({ ...CAJA, repetida: false, ya_abierta: false })

    render(<CajaDiaria ubicacion={TIENDA} empresa={{ name: "Empresa de prueba" }} />)

    expect(await screen.findByText("Caja sin abrir")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Abrir caja" }))

    expect(await screen.findByText(/Hoy ya entraron L 200.00 en efectivo antes de abrir/)).toBeInTheDocument()
    escribir("Efectivo inicial", "5000")
    fireEvent.click(within(screen.getByRole("form", { name: "Abrir la caja" })).getByRole("button", { name: "Abrir caja" }))

    await waitFor(() => expect(api.abrirCaja).toHaveBeenCalledWith(expect.objectContaining({ efectivoInicial: 5000, nota: "", ubicacionId: "tienda" })))
    expect(api.abrirCaja.mock.calls[0][0].clave).toBeTruthy()
    await waitFor(() => expect(imprimirTicket).toHaveBeenCalledWith(expect.anything(), "Apertura de caja"))
  })

  it("si otra persona ya la abrió, es la misma caja y no imprime otra apertura", async () => {
    api.estadoDeCaja.mockResolvedValueOnce(sinAbrir()).mockResolvedValueOnce(sinAbrir()).mockResolvedValue(abierta())
    api.abrirCaja.mockResolvedValue({ ...CAJA, ya_abierta: true })

    render(<CajaDiaria ubicacion={TIENDA} />)

    fireEvent.click(await screen.findByRole("button", { name: "Abrir caja" }))
    escribir("Efectivo inicial", "0")
    fireEvent.click(within(screen.getByRole("form", { name: "Abrir la caja" })).getByRole("button", { name: "Abrir caja" }))

    await waitFor(() => expect(Swal.fire).toHaveBeenCalledWith(expect.objectContaining({ title: "La caja ya estaba abierta" })))
    expect(imprimirTicket).not.toHaveBeenCalled()
  })

  it("abierta: muestra el resumen de la base, registra gasto y retiro (con ticket), anula y cierra con nota si falta", async () => {
    api.estadoDeCaja.mockResolvedValue(abierta())
    api.registrarGasto.mockResolvedValue(GASTO)
    api.registrarRetiro.mockResolvedValue(RETIRO)
    api.anularMovimiento.mockResolvedValue({ ...GASTO, anulado: true })
    api.cerrarCaja.mockResolvedValue({ ...CAJA, estado: "cerrada" })

    render(<CajaDiaria ubicacion={TIENDA} />)

    fireEvent.click(await screen.findByRole("button", { name: "Ver caja" }))

    const resumen = await screen.findByRole("region", { name: "Resumen" })
    expect(within(resumen).getAllByText("L 15,400.00").length).toBeGreaterThan(0)
    expect(within(resumen).getByText("L 13,500.00")).toBeInTheDocument()
    expect(within(resumen).getByText(/Crédito \(no se suma\): L 1,800.00/)).toBeInTheDocument()

    // Gasto.
    const gasto = screen.getByRole("form", { name: "Registrar un gasto" })
    fireEvent.change(within(gasto).getByLabelText("En qué se gastó"), { target: { value: "Agua" } })
    fireEvent.change(within(gasto).getByLabelText("Monto"), { target: { value: "300" } })
    fireEvent.submit(gasto)
    await waitFor(() => expect(api.registrarGasto).toHaveBeenCalledWith(expect.objectContaining({ descripcion: "Agua", monto: 300 })))

    // Retiro mayor que lo disponible: no se envía.
    const retiro = screen.getByRole("form", { name: "Registrar un retiro de efectivo" })
    fireEvent.change(within(retiro).getByLabelText("Quién recibe"), { target: { value: "Banco" } })
    fireEvent.change(within(retiro).getByLabelText("Monto"), { target: { value: "13500.01" } })
    expect(within(retiro).getByText(/Supera el efectivo que debe haber/)).toBeInTheDocument()
    fireEvent.change(within(retiro).getByLabelText("Monto"), { target: { value: "6000" } })
    fireEvent.submit(retiro)
    await waitFor(() => expect(api.registrarRetiro).toHaveBeenCalledWith(expect.objectContaining({ motivo: "deposito_banco", recibe: "Banco", monto: 6000 })))
    await waitFor(() => expect(imprimirTicket).toHaveBeenCalledWith(expect.anything(), "Retiro de efectivo"))

    // Anular el gasto con motivo.
    fireEvent.click(await screen.findByRole("button", { name: "Anular" }))
    await waitFor(() => expect(api.anularMovimiento).toHaveBeenCalledWith({ movimientoId: "m1", motivo: "Registrado dos veces" }))

    // Cierre: 13,480 contados → falta 20.00 y pide nota.
    const cierre = screen.getByRole("form", { name: "Cerrar la caja" })
    fireEvent.change(within(cierre).getByLabelText("Efectivo contado"), { target: { value: "13480" } })
    expect(within(cierre).getByText("Falta L 20.00")).toBeInTheDocument()
    expect(within(cierre).getByRole("button", { name: "Cerrar caja" })).toBeDisabled()
    fireEvent.change(within(cierre).getByLabelText(/Nota/), { target: { value: "Faltan 20 por un vuelto" } })
    fireEvent.submit(cierre)

    await waitFor(() => expect(api.cerrarCaja).toHaveBeenCalledWith(expect.objectContaining({ cajaId: "c1", efectivoContado: 13480, nota: "Faltan 20 por un vuelto" })))
    await waitFor(() => expect(imprimirTicket).toHaveBeenCalledWith(expect.anything(), "Cierre de caja"))
  })

  it("si la base rechaza el retiro, lo dice y conserva lo escrito", async () => {
    api.estadoDeCaja.mockResolvedValue(abierta())
    api.registrarRetiro.mockRejectedValue(new Error("El retiro supera el efectivo que debe haber en la caja (100.00)"))

    render(<CajaDiaria ubicacion={TIENDA} />)
    fireEvent.click(await screen.findByRole("button", { name: "Ver caja" }))

    const retiro = await screen.findByRole("form", { name: "Registrar un retiro de efectivo" })
    fireEvent.change(within(retiro).getByLabelText("Motivo"), { target: { value: "otro" } })
    fireEvent.change(within(retiro).getByLabelText("Detalle"), { target: { value: "Flete" } })
    fireEvent.change(within(retiro).getByLabelText("Quién recibe"), { target: { value: "Transportes" } })
    fireEvent.change(within(retiro).getByLabelText("Monto"), { target: { value: "50" } })
    fireEvent.submit(retiro)

    expect(await within(retiro).findByRole("alert")).toHaveTextContent("supera el efectivo")
    expect(within(retiro).getByLabelText("Monto")).toHaveValue("50")
  })

  it("una caja de otro día se avisa; quien solo consulta no ve formularios", async () => {
    api.estadoDeCaja.mockResolvedValue(abierta({ puede_operar: false, caja: { ...CAJA, de_otro_dia: true, dia: "2026-12-27" } }))

    render(<CajaDiaria ubicacion={TIENDA} />)

    expect(await screen.findByText("Caja CAJA-000003 abierta desde el 2026-12-27: no se cerró")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Ver caja" }))
    expect(await screen.findByText(/nadie la cerró/)).toBeInTheDocument()
    expect(screen.queryByRole("form", { name: "Cerrar la caja" })).not.toBeInTheDocument()
  })

  it("si la caja no se puede leer, lo dice y se puede seguir vendiendo", async () => {
    api.estadoDeCaja.mockRejectedValue(new Error("sin red"))

    render(<CajaDiaria ubicacion={TIENDA} />)

    expect(await screen.findByText("Caja: no se pudo leer. Puedes seguir vendiendo.")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Reintentar" })).toBeInTheDocument()
  })

  it("Facturar pide abrir el panel cuando se exige la caja", async () => {
    api.estadoDeCaja.mockResolvedValue(sinAbrir({ exige: true }))

    const { rerender } = render(<CajaDiaria ubicacion={{ ...TIENDA, requiresCashOpening: true }} solicitud={0} />)

    expect(await screen.findByText("Aquí se exige abrir la caja para vender.")).toBeInTheDocument()
    rerender(<CajaDiaria ubicacion={{ ...TIENDA, requiresCashOpening: true }} solicitud={1} />)

    expect(await screen.findByRole("dialog")).toBeInTheDocument()
  })

  it("el historial lista las cajas, su detalle con la diferencia posterior y reimprime", async () => {
    api.estadoDeCaja.mockResolvedValue(sinAbrir({ estado: "cerrada", ultima_cerrada: { ...CAJA, estado: "cerrada", cerrada_en: "2026-12-28T23:00:00Z" } }))
    api.historialDeCajas.mockResolvedValue({
      cajas: [{ ...CAJA, estado: "cerrada", diferencia: -20 }],
      fuera_de_caja: [{ ubicacion_id: "tienda", ubicacion: "Tienda de prueba", desde: "2026-12-27T23:00:00Z", hasta: "2026-12-28T06:00:00Z", resumen: { ventas: { total: 150, efectivo: 150 }, abonos: { total: 0, efectivo: 0 } } }],
    })
    api.detalleDeCaja.mockResolvedValue({
      ...CAJA,
      estado: "cerrada",
      cerrada_en: "2026-12-28T23:00:00Z",
      cerrada_por_nombre: "Cajera",
      efectivo_contado: 13480,
      debe_haber: 13500,
      diferencia: -20,
      nota_cierre: "Faltan 20",
      posterior: { hay: true, ventas: -100, efectivo: -100, credito: 0, abonos: 0 },
      movimientos: [RETIRO],
      correcciones: [{ id: 1, motivo: "Se encontraron 20", efectivo_contado: 13500, corregida_por_nombre: "Admin", corregida_en: "2026-12-29T15:00:00Z" }],
    })

    render(<CajaDiaria ubicacion={TIENDA} />)

    fireEvent.click(await screen.findByRole("button", { name: "Abrir caja" }))
    fireEvent.click(screen.getByRole("tab", { name: "Historial" }))

    fireEvent.click(await screen.findByRole("button", { name: /CAJA-000003/ }))
    expect(await screen.findByText(/Diferencia posterior al cierre/)).toHaveTextContent("ventas L -100.00")
    expect(screen.getByText(/Corrección de Admin/)).toBeInTheDocument()
    expect(screen.getByText(/Fuera de toda caja/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "Reimprimir cierre" }))
    await waitFor(() => expect(imprimirTicket).toHaveBeenCalledWith(expect.anything(), "Cierre de caja"))
  })
})
