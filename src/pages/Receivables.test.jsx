import { describe, it, expect, vi, beforeEach } from "vitest"
import { screen, fireEvent, within, waitFor } from "@testing-library/react"
import Swal from "sweetalert2"

import { AuthProvider } from "../context/AuthContext"
import ProductProvider from "../context/ProductContext"
import SalesProvider from "../context/SalesContext"
import ClientsProvider from "../context/ClientsContext"
import LocationsProvider from "../context/LocationsContext"
import { EMPRESA_PRUEBA, renderizarPantalla } from "../test/pantallas"
import Receivables from "./Receivables"

vi.mock("../lib/supabase", () => ({
  get supabase() {
    return globalThis.__supabaseFalso
  },
  hayConexionConfigurada: true,
}))

const empresa = { name: EMPRESA_PRUEBA.nombre, currency: "L", taxRate: 15 }

const CLIENTE = {
  id: "c1",
  name: "Arnold Oviedo",
  rtn: "0801199912345",
  phone: "9999-0000",
  address: "Tegucigalpa",
  email: "",
}

const aCredito = (extra = {}) => ({
  id: "v1",
  invoiceNumber: "FAC-00001",
  correlativo: 1,
  date: "01/01/2026",
  isoDate: "2026-01-01T10:00:00Z",
  timestamp: Date.parse("2026-01-01T10:00:00Z"),
  clientId: "c1",
  clientName: "Arnold Oviedo",
  items: [{ productId: "p1", name: "Cargador", qty: 1, quantity: 1, price: 1000, subtotal: 1000 }],
  subtotal: 1000,
  tax: 0,
  total: 1000,
  paymentType: "credito",
  type: "credito",
  status: "pendiente",
  dueDate: "2026-02-01",
  payments: [],
  company: empresa,
  ...extra,
})

const TRES_FACTURAS = [
  aCredito({ id: "v1", invoiceNumber: "FAC-00001", correlativo: 1, total: 1000 }),
  aCredito({
    id: "v2",
    invoiceNumber: "FAC-00002",
    correlativo: 2,
    total: 2750,
    isoDate: "2026-02-01T10:00:00Z",
    timestamp: Date.parse("2026-02-01T10:00:00Z"),
  }),
  aCredito({
    id: "v3",
    invoiceNumber: "FAC-00003",
    correlativo: 3,
    total: 5000,
    isoDate: "2026-03-01T10:00:00Z",
    timestamp: Date.parse("2026-03-01T10:00:00Z"),
  }),
]

function renderCxC(ventas = TRES_FACTURAS, clientes = [CLIENTE]) {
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
    { ventas, clientes, esperar: ["ventas", "clientes"] }
  )
}

/* Sustituye el rpc del doble para controlar lo que responde el motor. */
function responderRpc(respuesta) {
  const rpc = vi.fn(() => Promise.resolve(respuesta))

  globalThis.__supabaseFalso.rpc = rpc

  return rpc
}

const filaDe = (nombre) => screen.getByText(nombre).closest("tr")

const abrirCobro = () => {
  fireEvent.click(screen.getByRole("button", { name: /abonar/i }))
}

const escribirMonto = (valor) => {
  fireEvent.change(screen.getByLabelText(/monto del abono/i), {
    target: { value: String(valor) },
  })
}

const confirmar = () => {
  const efectivo = screen.getByRole("radio", { name: "Efectivo" })

  if (!efectivo.checked) fireEvent.click(efectivo)

  fireEvent.click(screen.getByRole("button", { name: /confirmar abono/i }))
}

const pagoDelServidor = (extra = {}) => ({
  data: {
    pago_id: "p1",
    cliente_id: "c1",
    monto: 4000,
    saldo_anterior: 8750,
    saldo_posterior: 4750,
    fecha: "2026-03-10T10:00:00Z",
    repetido: false,
    aplicaciones: [
      {
        venta_id: "v1",
        numero_factura: "FAC-00001",
        correlativo: 1,
        monto_aplicado: 1000,
        saldo_anterior_factura: 1000,
        saldo_posterior_factura: 0,
      },
      {
        venta_id: "v2",
        numero_factura: "FAC-00002",
        correlativo: 2,
        monto_aplicado: 2750,
        saldo_anterior_factura: 2750,
        saldo_posterior_factura: 0,
      },
      {
        venta_id: "v3",
        numero_factura: "FAC-00003",
        correlativo: 3,
        monto_aplicado: 250,
        saldo_anterior_factura: 5000,
        saldo_posterior_factura: 4750,
      },
    ],
    ...extra,
  },
  error: null,
})

beforeEach(() => {
  Swal.fire.mockClear()
})

describe("la cuenta consolidada en pantalla", () => {
  it("muestra una sola fila por cliente aunque tenga varias facturas", async () => {
    await renderCxC()

    expect(screen.getAllByText("Arnold Oviedo")).toHaveLength(1)
    expect(filaDe("Arnold Oviedo")).toHaveTextContent("3")
    expect(filaDe("Arnold Oviedo")).toHaveTextContent("L 8,750.00")
  })

  it("separa a clientes distintos", async () => {
    await renderCxC(
      [
        aCredito({ id: "v1", clientId: "c1", total: 1000 }),
        aCredito({ id: "v2", clientId: "c2", clientName: "Otro", total: 500 }),
      ],
      [CLIENTE, { ...CLIENTE, id: "c2", name: "Otro" }]
    )

    expect(screen.getByText("Arnold Oviedo")).toBeInTheDocument()
    expect(screen.getByText("Otro")).toBeInTheDocument()
  })

  it("avisa cuando nadie debe nada", async () => {
    await renderCxC([], [CLIENTE])

    expect(screen.getByText(/nadie debe nada/i)).toBeInTheDocument()
  })

  it("el botón Abonar es del cliente, no de una factura", async () => {
    await renderCxC()

    const botones = screen.getAllByRole("button", { name: /abonar/i })

    expect(botones).toHaveLength(1)
    expect(filaDe("Arnold Oviedo")).toContainElement(botones[0])
  })

  it("no hay ninguna acción de abono por factura", async () => {
    await renderCxC()

    fireEvent.click(screen.getByRole("button", { name: /ver detalle/i }))

    const dialogo = screen.getByRole("dialog")

    expect(
      within(dialogo).queryByRole("button", { name: /abonar/i })
    ).not.toBeInTheDocument()

    expect(
      within(dialogo).queryByRole("textbox")
    ).not.toBeInTheDocument()
  })
})

describe("ver detalle", () => {
  it("lista las facturas del cliente con su saldo", async () => {
    await renderCxC()

    fireEvent.click(screen.getByRole("button", { name: /ver detalle/i }))

    const dialogo = screen.getByRole("dialog")

    expect(dialogo).toHaveTextContent("FAC-00001")
    expect(dialogo).toHaveTextContent("FAC-00002")
    expect(dialogo).toHaveTextContent("FAC-00003")
    expect(dialogo).toHaveTextContent("L 8,750.00")
  })

  it("las ordena de la más antigua a la más reciente", async () => {
    await renderCxC()

    fireEvent.click(screen.getByRole("button", { name: /ver detalle/i }))

    const numeros = within(screen.getByRole("dialog"))
      .getAllByText(/FAC-\d+/)
      .map((n) => n.textContent)

    expect(numeros).toEqual(["FAC-00001", "FAC-00002", "FAC-00003"])
  })
})

describe("validación del monto en la pantalla", () => {
  it("rechaza un monto de cero", async () => {
    await renderCxC()
    const rpc = responderRpc(pagoDelServidor())

    abrirCobro()
    escribirMonto(0)
    confirmar()

    expect(await screen.findByRole("alert")).toHaveTextContent(/mayor que cero/i)
    expect(rpc).not.toHaveBeenCalled()
  })

  it("rechaza un monto negativo", async () => {
    await renderCxC()
    const rpc = responderRpc(pagoDelServidor())

    abrirCobro()
    escribirMonto(-50)
    confirmar()

    expect(await screen.findByRole("alert")).toHaveTextContent(/mayor que cero/i)
    expect(rpc).not.toHaveBeenCalled()
  })

  it("rechaza un monto mayor que la deuda mostrada", async () => {
    await renderCxC()
    const rpc = responderRpc(pagoDelServidor())

    abrirCobro()
    escribirMonto(9000)
    confirmar()

    expect(await screen.findByRole("alert")).toHaveTextContent(/no puede superar/i)
    expect(rpc).not.toHaveBeenCalled()
  })
})

describe("medios de pago del abono", () => {
  const unico = (nombre) => fireEvent.click(screen.getByRole("radio", { name: nombre }))

  const marcar = (nombre) => fireEvent.click(screen.getByRole("checkbox", { name: nombre }))

  const botonConfirmar = () => screen.getByRole("button", { name: /confirmar abono/i })

  const clicConfirmar = () => fireEvent.click(screen.getByRole("button", { name: /confirmar abono/i }))

  it("sin elegir el medio no se puede confirmar", async () => {
    await renderCxC()

    abrirCobro()
    escribirMonto(100)

    expect(botonConfirmar()).toBeDisabled()
  })

  it("una transferencia no exige referencia, y si se escribe se envía", async () => {
    await renderCxC()
    const rpc = responderRpc(pagoDelServidor())

    abrirCobro()
    escribirMonto(100)
    unico("Transferencia")

    expect(botonConfirmar()).toBeEnabled()

    fireEvent.change(screen.getByLabelText(/^Referencia de Transferencia/), { target: { value: "TRF-77" } })
    clicConfirmar()

    await waitFor(() => expect(rpc).toHaveBeenCalled())
    expect(rpc.mock.calls[0][1].p_cobros).toEqual([{ medio: "transferencia", monto: 100, referencia: "TRF-77" }])
  })

  it("un pago mixto manda cada importe, no supera el monto y no sale hasta sumarlo", async () => {
    await renderCxC()
    const rpc = responderRpc(pagoDelServidor())

    abrirCobro()
    escribirMonto(100)
    unico("Pago mixto")
    marcar("Efectivo")
    marcar("Tarjeta")

    expect(screen.getByRole("checkbox", { name: "Transferencia" })).toBeDisabled()

    fireEvent.change(screen.getByLabelText("Importe de Efectivo"), { target: { value: "999" } })

    expect(screen.getByLabelText("Importe de Efectivo")).toHaveValue("100.00")
    expect(botonConfirmar()).toBeDisabled()

    fireEvent.change(screen.getByLabelText("Importe de Efectivo"), { target: { value: "40" } })

    expect(screen.getByLabelText("Importe de Tarjeta")).toHaveValue("60.00")
    expect(botonConfirmar()).toBeEnabled()

    fireEvent.change(screen.getByLabelText(/^Referencia de Tarjeta/), { target: { value: "AUT-1" } })
    clicConfirmar()

    await waitFor(() => expect(rpc).toHaveBeenCalled())
    expect(rpc.mock.calls[0][1].p_cobros).toEqual([
      { medio: "efectivo", monto: 40, referencia: "" },
      { medio: "tarjeta", monto: 60, referencia: "AUT-1", tasa: 1.7, cargo: 1.02 },
    ])
  })

  it("con tarjeta muestra el cargo y lo que paga el comprador, y el abono sigue siendo el monto", async () => {
    await renderCxC()
    const rpc = responderRpc(pagoDelServidor())

    abrirCobro()
    escribirMonto(400)
    unico("Tarjeta")

    expect(screen.getByText("Cargo por medio de pago (1.7 %)").nextSibling).toHaveTextContent("L 6.80")
    expect(screen.getByText("Total a cobrar").nextSibling).toHaveTextContent("L 406.80")

    clicConfirmar()

    await waitFor(() => expect(rpc).toHaveBeenCalled())
    expect(rpc.mock.calls[0][1]).toMatchObject({
      p_monto: 400,
      p_cobros: [{ medio: "tarjeta", monto: 400, referencia: "", tasa: 1.7, cargo: 6.8 }],
    })
  })

  it("si el porcentaje cambió, lo dice, no da el abono por hecho y recalcula con el vigente", async () => {
    const { falso } = await renderCxC()
    const rpc = responderRpc({
      data: null,
      error: { code: "LM007", message: "El porcentaje adicional de Tarjeta es 2 %. Revisa el total y vuelve a confirmar." },
    })

    abrirCobro()
    escribirMonto(400)
    unico("Tarjeta")

    // El administrador lo cambió en otra pantalla.
    falso.datos.empresas[0].tasa_cargo_tarjeta = 2
    clicConfirmar()

    await waitFor(() => expect(rpc).toHaveBeenCalled())
    expect(await screen.findByText(/el porcentaje adicional de tarjeta es 2 %/i)).toBeInTheDocument()
    await waitFor(() => expect(screen.getByText("Total a cobrar").nextSibling).toHaveTextContent("L 408.00"))
    expect(screen.getByText("Cargo por medio de pago (2 %)").nextSibling).toHaveTextContent("L 8.00")
  })

  it("un pago mixto con un solo medio no se confirma, pero ya muestra su cargo", async () => {
    await renderCxC()

    abrirCobro()
    escribirMonto(100)
    unico("Pago mixto")
    marcar("Tarjeta")

    expect(screen.queryByLabelText("Importe de Tarjeta")).not.toBeInTheDocument()
    expect(screen.getByText("Total a cobrar").nextSibling).toHaveTextContent("L 101.70")
    expect(screen.queryByText(/importe asignado/i)).not.toBeInTheDocument()
    expect(screen.getByText("Elige 2 medios de pago.")).toBeInTheDocument()
    expect(botonConfirmar()).toBeDisabled()
  })

  it("cambiar de modalidad limpia importes y referencias", async () => {
    await renderCxC()
    const rpc = responderRpc(pagoDelServidor())

    abrirCobro()
    escribirMonto(100)
    unico("Pago mixto")
    marcar("Efectivo")
    marcar("Tarjeta")
    fireEvent.change(screen.getByLabelText("Importe de Tarjeta"), { target: { value: "100" } })
    fireEvent.change(screen.getByLabelText(/^Referencia de Tarjeta/), { target: { value: "VIEJA" } })
    unico("Pago único")
    unico("Efectivo")
    clicConfirmar()

    await waitFor(() => expect(rpc).toHaveBeenCalled())
    expect(rpc.mock.calls[0][1].p_cobros).toEqual([{ medio: "efectivo", monto: 100, referencia: "" }])
  })
})

describe("el monto y los medios juntos", () => {
  it("un único medio sigue al monto si este cambia", async () => {
    await renderCxC()

    abrirCobro()
    escribirMonto(100)
    fireEvent.click(screen.getByRole("radio", { name: "Tarjeta" }))
    escribirMonto(250.5)

    expect(screen.getByText("Total a cobrar").nextSibling).toHaveTextContent("L 254.76")
  })

  it("si el monto no vale, el botón sigue activo para explicar por qué", async () => {
    await renderCxC()

    abrirCobro()
    escribirMonto(9000)

    expect(screen.getByRole("button", { name: /confirmar abono/i })).toBeEnabled()
  })
})

describe("registrar el cobro", () => {
  it("manda solo cliente, monto, clave, nota y medios", async () => {
    await renderCxC()
    const rpc = responderRpc(pagoDelServidor())

    abrirCobro()
    escribirMonto(4000)
    fireEvent.change(screen.getByLabelText(/nota/i), {
      target: { value: "Depósito 881" },
    })
    confirmar()

    await waitFor(() => expect(rpc).toHaveBeenCalled())

    const [funcion, argumentos] = rpc.mock.calls[0]

    // Desde la 0058 el cobro pasa por registrar_abono_de_cuenta, que
    // reparte primero el saldo inicial y después las facturas.
    expect(funcion).toBe("registrar_abono_de_cuenta")
    expect(Object.keys(argumentos).sort()).toEqual([
      "p_clave_idempotencia",
      "p_cliente_id",
      "p_cobros",
      "p_monto",
      "p_nota",
    ])
    expect(argumentos.p_cobros).toEqual([{ medio: "efectivo", monto: 4000, referencia: "" }])
    expect(argumentos.p_cliente_id).toBe("c1")
    expect(argumentos.p_monto).toBe(4000)
    expect(argumentos.p_nota).toBe("Depósito 881")
    expect(argumentos.p_clave_idempotencia).toEqual(expect.any(String))
  })

  /*
    La regla de CxC-2: React no decide nada del reparto. Si algún día
    alguien añade la empresa o la lista de facturas a esta llamada, esta
    prueba lo para.
  */
  it("no manda empresa, usuario, saldos ni reparto", async () => {
    await renderCxC()
    const rpc = responderRpc(pagoDelServidor())

    abrirCobro()
    escribirMonto(1000)
    confirmar()

    await waitFor(() => expect(rpc).toHaveBeenCalled())

    const enviado = JSON.stringify(rpc.mock.calls[0][1])

    for (const prohibido of [
      "empresa",
      "usuario",
      "saldo",
      "facturas",
      "aplicaciones",
      "venta_id",
    ]) {
      expect(enviado).not.toContain(prohibido)
    }
  })

  it("registra un pago parcial", async () => {
    await renderCxC()
    responderRpc(
      pagoDelServidor({
        monto: 400,
        saldo_anterior: 8750,
        saldo_posterior: 8350,
        aplicaciones: [
          {
            venta_id: "v1",
            numero_factura: "FAC-00001",
            correlativo: 1,
            monto_aplicado: 400,
            saldo_anterior_factura: 1000,
            saldo_posterior_factura: 600,
          },
        ],
      })
    )

    abrirCobro()
    escribirMonto(400)
    confirmar()

    await waitFor(() => expect(Swal.fire).toHaveBeenCalled())

    const dialogo = Swal.fire.mock.calls[0][0]

    expect(dialogo.icon).toBe("success")
    expect(dialogo.text).toContain("L 400.00")
    expect(dialogo.text).toContain("FAC-00001")
  })

  it("el reparto que se muestra es el que devolvió el servidor", async () => {
    await renderCxC()
    responderRpc(pagoDelServidor())

    abrirCobro()
    escribirMonto(4000)
    confirmar()

    await waitFor(() => expect(Swal.fire).toHaveBeenCalled())

    const texto = Swal.fire.mock.calls[0][0].text

    expect(texto).toContain("FAC-00001: L 1,000.00")
    expect(texto).toContain("FAC-00002: L 2,750.00")
    expect(texto).toContain("FAC-00003: L 250.00")
    expect(texto).toContain("cancelada")
  })

  it("avisa que la cuenta quedó saldada cuando el pago la cubre", async () => {
    await renderCxC()
    responderRpc(
      pagoDelServidor({ monto: 8750, saldo_anterior: 8750, saldo_posterior: 0 })
    )

    abrirCobro()
    escribirMonto(8750)
    confirmar()

    await waitFor(() => expect(Swal.fire).toHaveBeenCalled())

    expect(Swal.fire.mock.calls[0][0].title).toMatch(/cancelada/i)
  })
})

describe("cuando el servidor rechaza", () => {
  it("muestra el sobrepago que detectó el servidor y no felicita", async () => {
    await renderCxC()

    globalThis.__supabaseFalso.rpc = vi.fn(() =>
      Promise.resolve({
        data: null,
        error: {
          code: "LC001",
          message: "El pago de 8750.00 supera la deuda del cliente, que es de 6750.00",
        },
      })
    )

    abrirCobro()
    escribirMonto(8750)
    confirmar()

    expect(await screen.findByRole("alert")).toHaveTextContent(/supera la deuda/i)
    expect(Swal.fire).not.toHaveBeenCalled()
  })

  it("un fallo de red no registra nada ni felicita", async () => {
    await renderCxC()

    globalThis.__supabaseFalso.rpc = vi.fn(() =>
      Promise.resolve({
        data: null,
        error: { code: "08006", message: "connection failure" },
      })
    )

    abrirCobro()
    escribirMonto(1000)
    confirmar()

    expect(await screen.findByRole("alert")).toBeInTheDocument()
    expect(Swal.fire).not.toHaveBeenCalled()
  })
})

describe("la clave de idempotencia", () => {
  /*
    Solo las llamadas del cobro: al recargar las ventas la pantalla también pide los
    nombres de quien emitió cada factura anterior (nombres_de_usuarios, 0059).
  */
  const cobrosDe = (rpc) => rpc.mock.calls.filter(([nombre]) => nombre === "registrar_abono_de_cuenta")

  it("un reintento del mismo cobro conserva la clave", async () => {
    await renderCxC()

    const rpc = vi.fn(() =>
      Promise.resolve({
        data: null,
        error: { code: "08006", message: "connection failure" },
      })
    )
    globalThis.__supabaseFalso.rpc = rpc

    abrirCobro()
    escribirMonto(1000)
    confirmar()
    await screen.findByRole("alert")

    confirmar()
    await waitFor(() => expect(cobrosDe(rpc)).toHaveLength(2))

    expect(cobrosDe(rpc)[0][1].p_clave_idempotencia).toBe(
      cobrosDe(rpc)[1][1].p_clave_idempotencia
    )
  })

  it("una intención nueva después de un éxito usa otra clave", async () => {
    await renderCxC()
    const rpc = responderRpc(
      pagoDelServidor({ monto: 400, saldo_anterior: 8750, saldo_posterior: 8350 })
    )

    abrirCobro()
    escribirMonto(400)
    confirmar()
    await waitFor(() => expect(Swal.fire).toHaveBeenCalled())

    abrirCobro()
    escribirMonto(400)
    confirmar()
    await waitFor(() => expect(cobrosDe(rpc)).toHaveLength(2))

    expect(cobrosDe(rpc)[0][1].p_clave_idempotencia).not.toBe(
      cobrosDe(rpc)[1][1].p_clave_idempotencia
    )
  })

  it("avisa sin volver a cobrar cuando el motor reconoce el intento", async () => {
    await renderCxC()
    responderRpc(
      pagoDelServidor({
        monto: 400,
        saldo_anterior: 8750,
        saldo_posterior: 8350,
        repetido: true,
      })
    )

    abrirCobro()
    escribirMonto(400)
    confirmar()

    await waitFor(() => expect(Swal.fire).toHaveBeenCalled())

    expect(Swal.fire.mock.calls[0][0].title).toMatch(/ya estaba registrado/i)
  })
})

/*
  0067: el abono con tarjeta o enlace sigue la regla de la ubicación de quien
  cobra; si no tiene una, la de lo que cubre, y si cubre ubicaciones con reglas
  distintas hay que registrarlo por separado.
*/
describe("porcentaje adicional por ubicación del abono (0067)", () => {
  const TIENDA = { id: "tienda", name: "Tienda Centro", type: "tienda", chargesFee: false }
  const CAMION = { id: "camion", name: "Camión 01", type: "camion", chargesFee: true }

  const DE_LA_TIENDA = [aCredito({ id: "v1", invoiceNumber: "FAC-00001", total: 1000, locationId: "tienda" })]
  const DE_LAS_DOS = [
    ...DE_LA_TIENDA,
    aCredito({ id: "v2", invoiceNumber: "FAC-00002", correlativo: 2, total: 500, locationId: "camion" }),
  ]

  const renderConUbicaciones = (ventas, ubicacionOperativa) =>
    renderizarPantalla(
      <AuthProvider>
        <ProductProvider>
          <ClientsProvider>
            <LocationsProvider>
              <SalesProvider>
                <Receivables />
              </SalesProvider>
            </LocationsProvider>
          </ClientsProvider>
        </ProductProvider>
      </AuthProvider>,
      { ventas, clientes: [CLIENTE], ubicaciones: [TIENDA, CAMION], ubicacionOperativa, esperar: ["ventas", "clientes", "ubicaciones"] }
    )

  const tarjeta = () => fireEvent.click(screen.getByRole("radio", { name: "Tarjeta" }))
  const botonConfirmar = () => screen.getByRole("button", { name: /confirmar abono/i })

  it("cobrado en una tienda que no cobra: sin cargo y sin línea de cargo", async () => {
    await renderConUbicaciones(DE_LA_TIENDA, "tienda")
    const rpc = responderRpc(pagoDelServidor())

    abrirCobro()
    escribirMonto(400)
    tarjeta()

    await waitFor(() => expect(screen.queryByText(/cargo por medio de pago/i)).not.toBeInTheDocument())
    fireEvent.click(botonConfirmar())

    await waitFor(() => expect(rpc).toHaveBeenCalled())
    expect(rpc.mock.calls[0][1].p_cobros).toEqual([{ medio: "tarjeta", monto: 400, referencia: "", tasa: 0, cargo: 0 }])
  })

  it("cobrado en un camión: 1.7 %, aunque la factura sea de la tienda", async () => {
    await renderConUbicaciones(DE_LA_TIENDA, "camion")
    const rpc = responderRpc(pagoDelServidor())

    abrirCobro()
    escribirMonto(400)
    tarjeta()

    expect(await screen.findByText("Cargo por medio de pago (1.7 %)")).toBeInTheDocument()
    fireEvent.click(botonConfirmar())

    await waitFor(() => expect(rpc).toHaveBeenCalled())
    expect(rpc.mock.calls[0][1].p_cobros).toEqual([{ medio: "tarjeta", monto: 400, referencia: "", tasa: 1.7, cargo: 6.8 }])
  })

  it("sin ubicación de quien cobra, sigue la de la factura", async () => {
    await renderConUbicaciones(DE_LA_TIENDA, null)
    const rpc = responderRpc(pagoDelServidor())

    abrirCobro()
    escribirMonto(400)
    tarjeta()

    await waitFor(() => expect(screen.queryByText(/cargo por medio de pago/i)).not.toBeInTheDocument())
    fireEvent.click(botonConfirmar())

    await waitFor(() => expect(rpc).toHaveBeenCalled())
    expect(rpc.mock.calls[0][1].p_cobros[0]).toMatchObject({ tasa: 0, cargo: 0 })
  })

  it("sin ubicación de quien cobra y con reglas mezcladas: pide registrarlo por separado, pero acepta efectivo", async () => {
    await renderConUbicaciones(DE_LAS_DOS, null)

    abrirCobro()
    escribirMonto(1500)
    tarjeta()

    expect(await screen.findByRole("alert")).toHaveTextContent(/regístralo por separado/i)
    expect(botonConfirmar()).toBeDisabled()

    fireEvent.click(screen.getByRole("radio", { name: "Efectivo" }))

    expect(screen.queryByText(/regístralo por separado/i)).not.toBeInTheDocument()
    expect(botonConfirmar()).toBeEnabled()
  })
})
