import { describe, it, expect } from "vitest"

import {
  padCorrelativo,
  formatDocumentNumber,
  isFiscalConfigured,
  getFiscalStatus,
  buildFiscalSnapshot,
  UMBRAL_AVISO,
  interpretarNumeroDeRango,
  textoDelRango,
  formatRangeNumber,
  validarRangoFiscal,
} from "./fiscal"

const fiscalValido = {
  rtn: "08019012345678",
  cai: "A1B2C3-D4E5F6-A7B8C9-D1E2F3-A4B5C6-D7",
  establecimiento: "000",
  puntoEmision: "001",
  tipoDocumento: "01",
  rangoDesde: 1,
  rangoHasta: 5000,
  fechaLimiteEmision: "2027-01-31",
}

const HOY = new Date("2026-08-28T12:00:00")

describe("padCorrelativo", () => {
  it("rellena a ocho dígitos", () => {
    expect(padCorrelativo(1)).toBe("00000001")
    expect(padCorrelativo(1234)).toBe("00001234")
  })

  it("no recorta un correlativo ya largo", () => {
    expect(padCorrelativo(123456789)).toBe("123456789")
  })

  it("devuelve ceros ante un valor inválido", () => {
    expect(padCorrelativo(null)).toBe("00000000")
    expect(padCorrelativo(-5)).toBe("00000000")
    expect(padCorrelativo("abc")).toBe("00000000")
  })
})

describe("formatDocumentNumber", () => {
  it("arma la estructura completa", () => {
    expect(formatDocumentNumber(1, fiscalValido)).toBe("000-001-01-00000001")
  })

  it("usa valores por defecto si faltan los prefijos", () => {
    expect(formatDocumentNumber(42, {})).toBe("000-001-01-00000042")
  })

  it("normaliza prefijos cortos", () => {
    const numero = formatDocumentNumber(7, {
      establecimiento: "5",
      puntoEmision: "2",
      tipoDocumento: "1",
    })

    expect(numero).toBe("005-002-01-00000007")
  })

  it("descarta caracteres que no son dígitos", () => {
    const numero = formatDocumentNumber(7, { establecimiento: "A-1" })
    expect(numero).toBe("001-001-01-00000007")
  })
})

describe("isFiscalConfigured", () => {
  it("acepta una configuración completa", () => {
    expect(isFiscalConfigured(fiscalValido)).toBe(true)
  })

  it("rechaza si falta el CAI", () => {
    expect(isFiscalConfigured({ ...fiscalValido, cai: "" })).toBe(false)
  })

  it("rechaza si falta la fecha límite", () => {
    expect(
      isFiscalConfigured({ ...fiscalValido, fechaLimiteEmision: "" })
    ).toBe(false)
  })

  it("rechaza si no hay rango", () => {
    expect(isFiscalConfigured({ ...fiscalValido, rangoHasta: 0 })).toBe(false)
  })

  it("rechaza valores ausentes", () => {
    expect(isFiscalConfigured(null)).toBe(false)
    expect(isFiscalConfigured({})).toBe(false)
  })
})

describe("getFiscalStatus", () => {
  it("avisa cuando no hay datos fiscales", () => {
    const estado = getFiscalStatus({}, 1, HOY)

    expect(estado.code).toBe("sin-configurar")
    expect(estado.level).toBe("aviso")
  })

  it("da rango vigente en el caso normal", () => {
    const estado = getFiscalStatus(fiscalValido, 100, HOY)

    expect(estado.code).toBe("ok")
    expect(estado.level).toBe("ok")
    expect(estado.restantes).toBe(4900)
  })

  it("bloquea cuando el CAI ya venció", () => {
    const vencido = { ...fiscalValido, fechaLimiteEmision: "2026-01-31" }
    const estado = getFiscalStatus(vencido, 100, HOY)

    expect(estado.code).toBe("vencido")
    expect(estado.level).toBe("bloqueo")
  })

  it("acepta facturar el mismo día del vencimiento", () => {
    const limite = { ...fiscalValido, fechaLimiteEmision: "2026-08-28" }
    const estado = getFiscalStatus(limite, 100, HOY)

    expect(estado.level).not.toBe("bloqueo")
  })

  it("bloquea al agotarse el rango", () => {
    const estado = getFiscalStatus(fiscalValido, 5001, HOY)

    expect(estado.code).toBe("agotado")
    expect(estado.level).toBe("bloqueo")
  })

  it("permite emitir exactamente el último del rango", () => {
    const estado = getFiscalStatus(fiscalValido, 5000, HOY)

    expect(estado.level).not.toBe("bloqueo")
    expect(estado.restantes).toBe(0)
  })

  it("bloquea un correlativo anterior al rango", () => {
    const estado = getFiscalStatus(
      { ...fiscalValido, rangoDesde: 100 },
      50,
      HOY
    )

    expect(estado.code).toBe("fuera-de-rango")
    expect(estado.level).toBe("bloqueo")
  })

  it("avisa cuando quedan pocas facturas", () => {
    const estado = getFiscalStatus(
      fiscalValido,
      fiscalValido.rangoHasta - UMBRAL_AVISO,
      HOY
    )

    expect(estado.code).toBe("por-agotarse")
    expect(estado.level).toBe("aviso")
  })

  it("el vencimiento pesa más que el rango disponible", () => {
    const vencido = { ...fiscalValido, fechaLimiteEmision: "2020-01-01" }
    const estado = getFiscalStatus(vencido, 1, HOY)

    expect(estado.code).toBe("vencido")
  })
})

describe("buildFiscalSnapshot", () => {
  it("no genera datos si la configuración está incompleta", () => {
    expect(buildFiscalSnapshot({}, 1)).toBeNull()
  })

  it("congela los datos dentro de la factura", () => {
    const snapshot = buildFiscalSnapshot(fiscalValido, 250)

    expect(snapshot.cai).toBe(fiscalValido.cai)
    expect(snapshot.correlativo).toBe(250)
    expect(snapshot.numero).toBe("000-001-01-00000250")
    expect(snapshot.rangoHasta).toBe(5000)
  })

  it("la copia sobrevive a un cambio posterior del CAI", () => {
    const empresa = { ...fiscalValido }
    const snapshot = buildFiscalSnapshot(empresa, 10)

    empresa.cai = "OTRO-CAI-DISTINTO"

    expect(snapshot.cai).toBe(fiscalValido.cai)
  })
})

/*
  El caso real: el rango se escribió con el número completo de 16 dígitos
  y la base lo devuelve como bigint, sin los ceros de la izquierda. Antes se
  comparaba ese número entero (10100000001) con el correlativo y la
  configuración respondía «El correlativo 9 es anterior al rango».
*/
describe("rango con el número completo del SAR", () => {
  const conNumeroCompleto = {
    ...fiscalValido,
    // Ficticios: el repositorio es público.
    rtn: "99999999999999",
    cai: "AAAAAA-BBBBBB-CCCCCC-DDDDDD-EEEEEE-00",
    rangoDesde: "0000010100000001",
    rangoHasta: "0000010100001500",
    fechaLimiteEmision: "2027-04-30",
  }

  // Como vuelve de la base después de guardarlo.
  const comoVuelveDeLaBase = { ...conNumeroCompleto, rangoDesde: 10100000001, rangoHasta: 10100001500 }

  it("interpreta el inicio del rango por partes", () => {
    expect(interpretarNumeroDeRango("0000010100000001")).toEqual({ correlativo: 1, prefijo: "000-001-01" })
    expect(interpretarNumeroDeRango(10100000001)).toEqual({ correlativo: 1, prefijo: "000-001-01" })
  })

  it("interpreta el final del rango por partes", () => {
    expect(interpretarNumeroDeRango("0000010100001500")).toEqual({ correlativo: 1500, prefijo: "000-001-01" })
    expect(interpretarNumeroDeRango(10100001500)).toEqual({ correlativo: 1500, prefijo: "000-001-01" })
  })

  it("acepta el número con guiones y sigue leyendo un rango de solo correlativos", () => {
    expect(interpretarNumeroDeRango("000-001-01-00001500")).toEqual({ correlativo: 1500, prefijo: "000-001-01" })
    expect(interpretarNumeroDeRango(5000)).toEqual({ correlativo: 5000, prefijo: null })
  })

  it("rechaza lo que no se puede leer", () => {
    expect(interpretarNumeroDeRango("")).toBeNull()
    expect(interpretarNumeroDeRango("00000101000000000")).toBeNull()
    expect(interpretarNumeroDeRango("0000010100000000")).toBeNull()
  })

  it("no rechaza el correlativo 00000009 por compararlo con el número completo", () => {
    for (const fiscal of [conNumeroCompleto, comoVuelveDeLaBase]) {
      const estado = getFiscalStatus(fiscal, 9, HOY)

      expect(estado.level).toBe("ok")
      expect(estado.restantes).toBe(1491)
    }
  })

  it("reconoce el 00000776 y el 00000777 como dentro del rango", () => {
    expect(getFiscalStatus(comoVuelveDeLaBase, 776, HOY).level).toBe("ok")

    const estado = getFiscalStatus(comoVuelveDeLaBase, 777, HOY)

    expect(estado.level).toBe("ok")
    expect(estado.restantes).toBe(723)
  })

  it("el 00001500 todavía se puede emitir y el 00001501 no", () => {
    expect(getFiscalStatus(comoVuelveDeLaBase, 1500, HOY).level).toBe("aviso")

    const agotado = getFiscalStatus(comoVuelveDeLaBase, 1501, HOY)

    expect(agotado.level).toBe("bloqueo")
    expect(agotado.code).toBe("agotado")
    expect(agotado.message).toContain("000-001-01-00001500")
  })

  it("el aviso de un correlativo anterior al rango muestra los números completos", () => {
    const desdeCien = { ...comoVuelveDeLaBase, rangoDesde: "0000010100000100" }
    const estado = getFiscalStatus(desdeCien, 9, HOY)

    expect(estado.code).toBe("fuera-de-rango")
    expect(estado.message).toContain("000-001-01-00000009")
    expect(estado.message).toContain("000-001-01-00000100")
  })

  it("bloquea un rango de otra numeración que la configurada", () => {
    const otroPunto = { ...comoVuelveDeLaBase, puntoEmision: "002" }

    expect(validarRangoFiscal(otroPunto)).toContain("000-001-01")
    expect(getFiscalStatus(otroPunto, 9, HOY).code).toBe("rango-invalido")
  })

  it("no deja guardar un rango al revés ni ilegible, y sí uno vacío", () => {
    expect(validarRangoFiscal({ ...conNumeroCompleto, rangoDesde: "0000010100001500", rangoHasta: "0000010100000001" })).toMatch(/mayor/)
    expect(validarRangoFiscal({ ...conNumeroCompleto, rangoHasta: "abc" })).toMatch(/16 dígitos/)
    expect(validarRangoFiscal({ ...conNumeroCompleto, rangoDesde: "", rangoHasta: "" })).toBeNull()
    expect(validarRangoFiscal(conNumeroCompleto)).toBeNull()
    expect(validarRangoFiscal(comoVuelveDeLaBase)).toBeNull()
  })

  it("conserva los ceros a la izquierda al mostrar e imprimir", () => {
    expect(textoDelRango(10100000001)).toBe("0000010100000001")
    expect(textoDelRango(5000)).toBe("5000")
    expect(formatRangeNumber(10100000001, {})).toBe("000-001-01-00000001")
    expect(formatRangeNumber(10100001500, {})).toBe("000-001-01-00001500")
    expect(formatRangeNumber(5000, { establecimiento: "002" })).toBe("002-001-01-00005000")
    expect(formatDocumentNumber(777, comoVuelveDeLaBase)).toBe("000-001-01-00000777")
  })
})
