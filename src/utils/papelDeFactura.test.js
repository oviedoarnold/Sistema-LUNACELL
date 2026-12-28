import { describe, expect, it } from "vitest"

import {
  ANCHOS_DE_TICKET,
  CLAVE_DEL_PAPEL,
  OPCIONES_DE_PAPEL,
  guardarPapel,
  leerPapel,
  normalizarPapel,
  papelDeValor,
  valorDelPapel,
} from "./papelDeFactura"

const almacen = (inicial = {}) => {
  const datos = { ...inicial }

  return {
    datos,
    getItem: (k) => (k in datos ? datos[k] : null),
    setItem: (k, v) => {
      datos[k] = v
    },
  }
}

describe("papel de la factura en este dispositivo", () => {
  it("empieza en ticket de 80 mm", () => {
    expect(leerPapel(almacen())).toEqual({ formato: "ticket", ancho: 80 })
  })

  it("guarda y vuelve a leer 58 mm o carta", () => {
    const a = almacen()

    guardarPapel({ formato: "ticket", ancho: 58 }, a)
    expect(leerPapel(a)).toEqual({ formato: "ticket", ancho: 58 })

    guardarPapel({ formato: "carta" }, a)
    expect(JSON.parse(a.datos[CLAVE_DEL_PAPEL])).toEqual({ formato: "carta", ancho: null })
  })

  it("un valor dañado o de un ancho que no existe vuelve al inicial", () => {
    expect(leerPapel(almacen({ [CLAVE_DEL_PAPEL]: "{roto" }))).toEqual({ formato: "ticket", ancho: 80 })
    expect(normalizarPapel({ formato: "ticket", ancho: 110 })).toEqual({ formato: "ticket", ancho: 80 })
    expect(normalizarPapel(null)).toEqual({ formato: "ticket", ancho: 80 })
  })

  it("sin almacenamiento (modo privado) no rompe la factura", () => {
    const roto = { getItem: () => { throw new Error("bloqueado") }, setItem: () => { throw new Error("bloqueado") } }

    expect(leerPapel(roto)).toEqual({ formato: "ticket", ancho: 80 })
    expect(guardarPapel({ formato: "carta" }, roto)).toEqual({ formato: "carta", ancho: null })
  })

  it("el valor del selector va y vuelve", () => {
    for (const valor of ["ticket-80", "ticket-58", "carta"]) expect(valorDelPapel(papelDeValor(valor))).toBe(valor)
  })
})

describe("ANCHOS_DE_TICKET", () => {
  // 3nStar RPT006S con el controlador POS-80: página de 72.1 mm, sin margen propio.
  it("cada papel: su área imprimible y el ancho útil con 1 mm de seguridad por lado", () => {
    expect(ANCHOS_DE_TICKET[80]).toEqual({ papel: 80, imprimible: 72, util: 70 })
    expect(ANCHOS_DE_TICKET[58]).toEqual({ papel: 58, imprimible: 48, util: 46 })
  })

  it("las opciones siguen llamándose por el papel que se compra", () => {
    expect(OPCIONES_DE_PAPEL.map((o) => o.etiqueta)).toEqual(["Ticket 80 mm", "Ticket 58 mm", "Hoja carta"])
  })
})
