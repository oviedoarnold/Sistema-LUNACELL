import { describe, expect, it, vi } from "vitest"

vi.mock("../supabase", () => ({ supabase: {}, hayConexionConfigurada: true }))

import { aVentaDeApp } from "./ventas"
import { EMPRESA_FICTICIA, filaDeFactura } from "../../test/facturaDePrueba"

/*
  El RTN del emisor no se copia en la venta: es el de la empresa. Antes el
  bloque fiscal de una venta guardada no lo traía y la factura salía sin RTN,
  tanto recién emitida como reimpresa desde el historial (las dos pasan por
  aVentaDeApp con los datos de la empresa).
*/
describe("aVentaDeApp: datos del emisor de la factura fiscal", () => {
  it("la factura lleva el RTN, la razón social y el correo de la empresa", () => {
    const venta = aVentaDeApp(filaDeFactura(), EMPRESA_FICTICIA)

    expect(venta.fiscal.rtn).toBe(EMPRESA_FICTICIA.fiscal.rtn)
    expect(venta.company).toMatchObject({ razonSocial: EMPRESA_FICTICIA.razonSocial, correo: EMPRESA_FICTICIA.correo })
  })

  it("toma establecimiento, punto y tipo del número emitido, no del configurado hoy", () => {
    const venta = aVentaDeApp(filaDeFactura({ extra: { numero_factura: "002-003-01-00000010" } }), EMPRESA_FICTICIA)

    expect(venta.fiscal).toMatchObject({ establecimiento: "002", puntoEmision: "003", tipoDocumento: "01" })
  })

  it("sin la 0066 la razón social y el correo quedan vacíos, sin romper nada", () => {
    const { razonSocial, correo, ...sinContacto } = EMPRESA_FICTICIA
    const venta = aVentaDeApp(filaDeFactura(), sinContacto)

    expect([razonSocial, correo].every(Boolean)).toBe(true)
    expect(venta.company).toMatchObject({ razonSocial: "", correo: "" })
    expect(venta.fiscal.rtn).toBe(EMPRESA_FICTICIA.fiscal.rtn)
  })

  it("un documento interno no lleva bloque fiscal, ni RTN del emisor", () => {
    const venta = aVentaDeApp(filaDeFactura({ extra: { es_fiscal: false, cai_emision: "" } }), EMPRESA_FICTICIA)

    expect(venta.fiscal).toBeNull()
  })
})
