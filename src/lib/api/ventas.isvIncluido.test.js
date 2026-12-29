import { describe, it, expect, vi, beforeEach } from "vitest"

import { crearVenta } from "./ventas"

const rpc = vi.fn()

vi.mock("../supabase", () => ({
  supabase: { rpc: (...a) => rpc(...a) },
}))

beforeEach(() => {
  rpc.mockReset()
  rpc.mockResolvedValue({ data: { venta_id: "v1" }, error: null })
})

/*
  El total que vio el vendedor (0069): en la ubicación fiscal viaja con la venta,
  también a crédito, para que la base rechace un total distinto.
*/
const venta = (cambios = {}) => ({
  items: [{ productId: "p1", qty: 1 }],
  paymentType: "contado",
  cobros: [{ medio: "efectivo", monto: 299, referencia: "" }],
  ...cambios,
})

describe("crearVenta con el total visto", () => {
  it("al contado lo manda a registrar_venta_con_medios", async () => {
    await crearVenta(venta({ totalVisto: 299 }), { clave: "k1" })

    expect(rpc.mock.calls[0][0]).toBe("registrar_venta_con_medios")
    expect(rpc.mock.calls[0][1]).toMatchObject({ p_total_visto: 299, p_cobros: [{ medio: "efectivo", monto: 299, referencia: "" }] })
  })

  it("a crédito también va por registrar_venta_con_medios, sin medios", async () => {
    await crearVenta(venta({ paymentType: "credito", cobros: [], clientId: "c1", dueDate: "2031-01-31", totalVisto: 299 }), { clave: "k2" })

    expect(rpc.mock.calls[0][0]).toBe("registrar_venta_con_medios")
    expect(rpc.mock.calls[0][1]).toMatchObject({ p_total_visto: 299, p_cobros: [], p_forma_pago: "credito" })
  })

  it("sin total visto, el crédito sigue por el camino de siempre", async () => {
    await crearVenta(venta({ paymentType: "credito", cobros: [], clientId: "c1", dueDate: "2031-01-31" }), { clave: "k3" })

    expect(rpc.mock.calls[0][0]).toBe("registrar_venta_ubicacion")
    expect(rpc.mock.calls[0][1]).not.toHaveProperty("p_total_visto")
  })

  it("con regalías no lo manda: esa función no lo recibe", async () => {
    await crearVenta(venta({ totalVisto: 299, regalias: [{ productId: "p2", qty: 1 }], motivoRegalia: "cortesia_comercial" }), { clave: "k4" })

    expect(rpc.mock.calls[0][0]).toBe("registrar_venta_con_regalias")
    expect(rpc.mock.calls[0][1]).not.toHaveProperty("p_total_visto")
  })

  it.each([
    ["II002", "total-cambiado"],
    ["II003", "actualizar-aplicacion"],
  ])("el rechazo %s llega como «%s» con el mensaje de la base", async (code, motivo) => {
    rpc.mockResolvedValue({ data: null, error: { code, message: "El total cambió" } })

    await expect(crearVenta(venta({ totalVisto: 299 }), { clave: "k5" })).rejects.toMatchObject({ motivo, codigo: code, message: "El total cambió" })
  })
})

/*
  Caja diaria (0070): donde se exige abrir la caja, la venta viaja por
  registrar_venta_con_medios(), que es la que lo comprueba, también a crédito.
  El rechazo CJ001 llega como «caja-sin-abrir».
*/
describe("crearVenta donde se exige abrir la caja", () => {
  it("a crédito sin total visto va por registrar_venta_con_medios", async () => {
    await crearVenta(venta({ paymentType: "credito", cobros: [], clientId: "c1", dueDate: "2031-01-31", exigeCaja: true }), { clave: "k9" })

    expect(rpc.mock.calls[0][0]).toBe("registrar_venta_con_medios")
    expect(rpc.mock.calls[0][1]).toMatchObject({ p_cobros: [], p_forma_pago: "credito" })
  })

  it("el rechazo CJ001 llega como «caja-sin-abrir»", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "CJ001", message: "Abre la caja para vender" } })

    await expect(crearVenta(venta({ exigeCaja: true }), { clave: "k10" })).rejects.toMatchObject({ motivo: "caja-sin-abrir", codigo: "CJ001" })
  })
})
