import { describe, it, expect } from "vitest"

import {
  fechaDeCorte,
  facturasPendientesDe,
  hoyEnHonduras,
  montoDelTexto,
  pideConfirmacion,
  problemaDelMonto,
  problemaDelSaldoInicial,
} from "./saldosIniciales"

const valido = {
  monto: 15000,
  fechaCorte: "2026-11-30",
  ubicacionId: "u1",
  referencia: "Cuaderno",
  confirmado: true,
}

describe("fechas", () => {
  it("hoy se calcula en la hora de Honduras", () => {
    // 03:00 UTC del 1 de diciembre son las 21:00 del 30 de noviembre en Honduras.
    expect(hoyEnHonduras(new Date("2026-12-01T03:00:00Z"))).toBe("2026-11-30")
  })

  it("la fecha de corte se escribe dd/mm/aaaa sin moverse de día", () => {
    expect(fechaDeCorte("2026-01-01")).toBe("01/01/2026")
    expect(fechaDeCorte("")).toBe("—")
    expect(fechaDeCorte(null)).toBe("—")
  })
})

describe("monto", () => {
  it("un texto vacío no es cero", () => {
    expect(montoDelTexto("  ")).toBeNaN()
    expect(montoDelTexto("150.5")).toBe(150.5)
  })

  it.each([
    [0, "El monto debe ser mayor que cero."],
    [-5, "El monto debe ser mayor que cero."],
    [Number.NaN, "El monto debe ser mayor que cero."],
    [10.555, "El monto admite hasta dos decimales."],
    [10000000000, "El monto es demasiado grande."],
    [10.55, null],
  ])("%s → %s", (monto, problema) => {
    expect(problemaDelMonto(monto)).toBe(problema)
  })

  it("desde L 50,000.00 se pide confirmación", () => {
    expect(pideConfirmacion(49999.99)).toBe(false)
    expect(pideConfirmacion(50000)).toBe(true)
  })
})

describe("problemaDelSaldoInicial", () => {
  const hoy = "2026-12-09"

  it("un saldo completo se puede enviar", () => {
    expect(problemaDelSaldoInicial(valido, hoy)).toBeNull()
  })

  it.each([
    [{ ubicacionId: "" }, "Elige la ubicación de la deuda."],
    [{ fechaCorte: "" }, "Escribe la fecha de corte."],
    [{ fechaCorte: "2026-12-10" }, "La fecha de corte no puede ser futura."],
    [{ referencia: "x".repeat(201) }, "La referencia admite hasta 200 caracteres."],
    [{ confirmado: false }, "Confirma que el monto no incluye deudas ya registradas en LUNACELL."],
  ])("%o → %s", (cambio, problema) => {
    expect(problemaDelSaldoInicial({ ...valido, ...cambio }, hoy)).toBe(problema)
  })

  it("el corte de hoy sí vale", () => {
    expect(problemaDelSaldoInicial({ ...valido, fechaCorte: hoy }, hoy)).toBeNull()
  })
})

describe("facturasPendientesDe", () => {
  const credito = (extra) => ({ clientId: "c1", paymentType: "credito", type: "credito", status: "pendiente", total: 1000, payments: [], ...extra })

  it("cuenta solo las facturas a crédito del cliente con saldo", () => {
    const ventas = [
      credito({ id: "v1" }),
      credito({ id: "v2", payments: [{ amount: 400 }] }),
      credito({ id: "v3", payments: [{ amount: 1000 }], status: "pagada" }),
      credito({ id: "v4", status: "anulada" }),
      credito({ id: "v5", clientId: "c2" }),
      { id: "v6", clientId: "c1", paymentType: "contado", type: "contado", status: "pagada", total: 500, payments: [] },
    ]

    expect(facturasPendientesDe(ventas, "c1")).toEqual({ cantidad: 2, total: 1600 })
  })

  it("un cliente sin facturas no tiene nada pendiente", () => {
    expect(facturasPendientesDe([], "c1")).toEqual({ cantidad: 0, total: 0 })
  })
})
