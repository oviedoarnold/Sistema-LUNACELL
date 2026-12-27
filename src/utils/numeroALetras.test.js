import { describe, expect, it } from "vitest"

import { totalEnLetras } from "./numeroALetras"

describe("totalEnLetras", () => {
  it.each([
    [0, "CERO LEMPIRAS CON 00/100"],
    [0.5, "CERO LEMPIRAS CON 50/100"],
    [1, "UN LEMPIRA CON 00/100"],
    [1.01, "UN LEMPIRA CON 01/100"],
    [2, "DOS LEMPIRAS CON 00/100"],
    [16, "DIECISÉIS LEMPIRAS CON 00/100"],
    [21, "VEINTIÚN LEMPIRAS CON 00/100"],
    [22.5, "VEINTIDÓS LEMPIRAS CON 50/100"],
    [31, "TREINTA Y UN LEMPIRAS CON 00/100"],
    [100, "CIEN LEMPIRAS CON 00/100"],
    [101, "CIENTO UN LEMPIRAS CON 00/100"],
    [115, "CIENTO QUINCE LEMPIRAS CON 00/100"],
    [500, "QUINIENTOS LEMPIRAS CON 00/100"],
    [1000, "MIL LEMPIRAS CON 00/100"],
    [1001, "MIL UN LEMPIRAS CON 00/100"],
    [1581.25, "MIL QUINIENTOS OCHENTA Y UN LEMPIRAS CON 25/100"],
    [21000, "VEINTIÚN MIL LEMPIRAS CON 00/100"],
    [100000, "CIEN MIL LEMPIRAS CON 00/100"],
    [101000, "CIENTO UN MIL LEMPIRAS CON 00/100"],
    [987654.32, "NOVECIENTOS OCHENTA Y SIETE MIL SEISCIENTOS CINCUENTA Y CUATRO LEMPIRAS CON 32/100"],
    [1000000, "UN MILLÓN DE LEMPIRAS CON 00/100"],
    [2000000, "DOS MILLONES DE LEMPIRAS CON 00/100"],
    [1500000.99, "UN MILLÓN QUINIENTOS MIL LEMPIRAS CON 99/100"],
    [21000001, "VEINTIÚN MILLONES UN LEMPIRAS CON 00/100"],
  ])("%s → %s", (monto, letras) => {
    expect(totalEnLetras(monto)).toBe(letras)
  })

  it("redondea a centavos sin perder el centavo por la coma flotante", () => {
    expect(totalEnLetras(0.1 + 0.2)).toBe("CERO LEMPIRAS CON 30/100")
  })

  it("un importe vacío o inválido no rompe la factura", () => {
    expect(totalEnLetras(undefined)).toBe("CERO LEMPIRAS CON 00/100")
    expect(totalEnLetras("abc")).toBe("CERO LEMPIRAS CON 00/100")
  })
})
