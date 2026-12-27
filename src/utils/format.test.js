import { describe, it, expect } from "vitest"

import {
  fechaDeTexto,
  formatMoney,
  toISODate,
  toISODateInDays,
  formatDateForDisplay,
  fechaYHora,
  hora,
  MONEDA_POR_DEFECTO,
} from "./format"

describe("hora", () => {
  it("solo la hora, sin segundos, en la hora local del instante", () => {
    const instante = "2026-11-16T15:04:59Z"

    expect(hora(instante)).toMatch(/^\d{2}:\d{2}\s?[ap]\.\s?m\.$/u)
    expect(hora(instante)).toContain(String(new Date(instante).getMinutes()).padStart(2, "0"))
    expect(hora(instante)).not.toMatch(/:59/)
  })

  it("sin instante dice «—»", () => {
    expect(hora(null)).toBe("—")
  })
})

describe("formatMoney", () => {
  it("usa lempiras por defecto y dos decimales", () => {
    expect(formatMoney(1500)).toBe("L 1,500.00")
  })

  it("acepta otra moneda", () => {
    expect(formatMoney(20, "$")).toBe("$ 20.00")
  })

  it("separa los miles", () => {
    expect(formatMoney(1234567.5)).toBe("L 1,234,567.50")
  })

  it("trata los valores ausentes como cero", () => {
    expect(formatMoney(null)).toBe("L 0.00")
    expect(formatMoney(undefined)).toBe("L 0.00")
    expect(formatMoney("no es número")).toBe("L 0.00")
  })

  it("conserva el signo negativo", () => {
    expect(formatMoney(-50)).toBe("L -50.00")
  })

  it("expone la moneda por defecto", () => {
    expect(MONEDA_POR_DEFECTO).toBe("L")
  })
})

describe("toISODate", () => {
  it("da el formato año-mes-día con relleno", () => {
    expect(toISODate(new Date(2026, 0, 5))).toBe("2026-01-05")
  })

  it("no se corre de mes en diciembre", () => {
    expect(toISODate(new Date(2026, 11, 31))).toBe("2026-12-31")
  })
})

describe("toISODateInDays", () => {
  const base = new Date(2026, 7, 28)

  it("suma los días pedidos", () => {
    expect(toISODateInDays(30, base)).toBe("2026-09-27")
  })

  it("cruza el fin de mes correctamente", () => {
    expect(toISODateInDays(4, new Date(2026, 0, 30))).toBe("2026-02-03")
  })

  it("cruza el fin de año correctamente", () => {
    expect(toISODateInDays(5, new Date(2026, 11, 30))).toBe("2027-01-04")
  })

  it("con cero días devuelve la fecha base", () => {
    expect(toISODateInDays(0, base)).toBe("2026-08-28")
  })

  it("acepta días negativos", () => {
    expect(toISODateInDays(-1, base)).toBe("2026-08-27")
  })

  it("no muta la fecha base recibida", () => {
    const original = new Date(2026, 7, 28)
    toISODateInDays(45, original)

    expect(toISODate(original)).toBe("2026-08-28")
  })
})

/*
  El formato único de fecha y hora del sistema (historial, traslados,
  conciliación, ventas sin conexión, pedidos): día/mes/año de cuatro
  dígitos y hora sin segundos, en la hora local del instante guardado.
*/
describe("fechaYHora", () => {
  it("usa día, mes y año de cuatro dígitos, con la hora sin segundos", () => {
    const texto = fechaYHora("2026-11-16T15:04:59Z")

    expect(texto).toMatch(/^\d{2}\/\d{2}\/\d{4}/)
    expect(texto).toMatch(/\d{1,2}:\d{2}(\s?[ap]\.?\s?m\.?)?$/i)
    expect(texto).not.toMatch(/:59/)
  })

  it("muestra el instante en la hora local, sin cambiarlo", () => {
    const instante = "2026-11-16T15:04:00Z"
    const local = new Date(instante)

    expect(fechaYHora(instante)).toContain(String(local.getDate()).padStart(2, "0"))
    expect(fechaYHora(instante)).toContain(String(local.getMinutes()).padStart(2, "0"))
  })

  it("sin fecha dice «—»", () => {
    expect(fechaYHora(null)).toBe("—")
  })
})

describe("formatDateForDisplay", () => {
  it("usa el formato de dos dígitos por parte", () => {
    expect(formatDateForDisplay(new Date(2026, 7, 28))).toMatch(
      /^\d{2}\/\d{2}\/\d{4}$/
    )
  })
})

describe("fechaDeTexto", () => {
  it("convierte la fecha de la base a dd/mm/aaaa cortando el texto", () => {
    expect(fechaDeTexto("2027-04-30")).toBe("30/04/2027")
    expect(fechaDeTexto("2027-01-01")).toBe("01/01/2027")
    expect(fechaDeTexto("2026-12-31T23:59:59Z")).toBe("31/12/2026")
  })

  it("no pasa por Date, así que la zona horaria no lo mueve un día", () => {
    const original = globalThis.Date
    globalThis.Date = function () {
      throw new Error("no debe usar Date")
    }
    try {
      expect(fechaDeTexto("2027-01-01")).toBe("01/01/2027")
    } finally {
      globalThis.Date = original
    }
  })

  it("deja igual lo que ya viene escrito y lo vacío", () => {
    expect(fechaDeTexto("26/12/2026")).toBe("26/12/2026")
    expect(fechaDeTexto("")).toBe("")
    expect(fechaDeTexto(null)).toBe("")
  })
})
