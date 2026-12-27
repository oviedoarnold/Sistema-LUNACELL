import { describe, it, expect } from "vitest"

import {
  MIXTO,
  cambiarModalidad,
  cargoDe,
  cargoDeCobros,
  cobrosDelSelector,
  elegirMedio,
  escribirImporte,
  escribirReferencia,
  etiquetaDelMedio,
  faltaPorAsignar,
  importeCalculado,
  importeDe,
  tasasDelAbono,
  tasasDondeSeCobra,
  leerPorcentaje,
  limpiarImporte,
  problemaDeCobros,
  problemaDelSelector,
  selectorVacio,
  textoDeMedios,
  textoDeTasas,
  etiquetaDelCargo,
} from "./mediosDePago"

// El porcentaje adicional vigente de la empresa, como llega de la base (0044).
const TASAS = { tarjeta: 1.7, enlace: 1.7 }

const marcados = (...medios) => medios.reduce((v, m) => elegirMedio(v, m), selectorVacio(MIXTO))

const conImporte = (total, medio, monto) =>
  escribirImporte(marcados("efectivo", "tarjeta"), medio, monto, total).valor

describe("pago único", () => {
  const unico = (medio) => elegirMedio(selectorVacio(), medio)

  it("nace en pago único y sin medio elegido", () => {
    expect(selectorVacio().modalidad).toBe("unico")
    expect(selectorVacio().elegidos).toEqual([])
    expect(cobrosDelSelector(selectorVacio(), 100)).toEqual([])
  })

  it("lleva el total, redondeado a centavos", () => {
    expect(cobrosDelSelector(unico("efectivo"), 391.004)).toEqual([{ medio: "efectivo", monto: 391, referencia: "" }])
  })

  it("sigue al total aunque el total cambie después", () => {
    expect(cobrosDelSelector(unico("efectivo"), 500)[0].monto).toBe(500)
  })

  it("elegir otro reemplaza al anterior y suelta su referencia", () => {
    const valor = elegirMedio(escribirReferencia(unico("tarjeta"), "tarjeta", "AUT-1"), "enlace")

    expect(valor.elegidos).toEqual(["enlace"])
    expect(valor.referencias.tarjeta).toBe("")
  })

  it("la referencia es opcional: sin ella se confirma, y no se inventa una", () => {
    for (const medio of ["efectivo", "transferencia", "tarjeta", "enlace"]) {
      expect(problemaDelSelector(unico(medio), 100, TASAS)).toBeNull()
      expect(cobrosDelSelector(unico(medio), 100, TASAS)[0].referencia).toBe("")
    }
  })

  it("sin medio dice que falta elegirlo", () => {
    expect(problemaDelSelector(selectorVacio(), 100)).toMatch(/elige el medio/i)
  })
})

describe("pago mixto", () => {
  it("el primero lleva el total y su cargo sin escribir nada, como en pago único", () => {
    const uno = marcados("tarjeta")

    expect(importeDe(uno, "tarjeta", 120)).toBe("120.00")
    expect(cobrosDelSelector(uno, 120, TASAS)).toEqual([{ medio: "tarjeta", monto: 120, referencia: "", tasa: 1.7, cargo: 2.04 }])
    expect(problemaDelSelector(uno, 120)).toMatch(/elige 2 medios/i)
  })

  it("el segundo nace vacío y el primero conserva el total, aunque se elijan en cualquier orden", () => {
    const valor = marcados("tarjeta", "efectivo")

    expect(valor.primero).toBe("tarjeta")
    expect(importeDe(valor, "tarjeta", 391)).toBe("391.00")
    expect(importeDe(valor, "efectivo", 391)).toBe("")
    expect(problemaDelSelector(valor, 391)).toMatch(/el otro se calcula solo/i)
  })

  it("un tercer medio se rechaza, aunque la pantalla no lo hubiera impedido", () => {
    const dos = marcados("efectivo", "tarjeta")

    expect(elegirMedio(dos, "enlace")).toBe(dos)
  })

  it("con un importe, el otro se calcula", () => {
    const valor = escribirImporte(marcados("efectivo", "tarjeta"), "efectivo", "300", 391).valor

    expect(importeDe(valor, "tarjeta", 391)).toBe("91.00")
    expect(importeCalculado(valor, "tarjeta")).toBe(true)
    expect(importeCalculado(valor, "efectivo")).toBe(false)
    expect(cobrosDelSelector(valor, 391).map((c) => c.monto)).toEqual([300, 91])
  })

  it("el que se escribe manda: el otro pasa a calcularse", () => {
    let valor = escribirImporte(marcados("efectivo", "tarjeta"), "efectivo", "300", 391).valor

    valor = escribirImporte(valor, "tarjeta", "100", 391).valor

    expect(importeDe(valor, "efectivo", 391)).toBe("291.00")
    expect(importeCalculado(valor, "efectivo")).toBe(true)
  })

  it("el calculado sigue al total", () => {
    const valor = escribirImporte(marcados("efectivo", "tarjeta"), "efectivo", "100", 391).valor

    expect(importeDe(valor, "tarjeta", 500)).toBe("400.00")
    expect(importeDe(valor, "tarjeta", 150.25)).toBe("50.25")
  })

  it("cuenta en centavos: no deja residuo con decimales", () => {
    const valor = escribirImporte(marcados("efectivo", "tarjeta"), "efectivo", "0.10", 0.3).valor

    expect(importeDe(valor, "tarjeta", 0.3)).toBe("0.20")
    expect(faltaPorAsignar(cobrosDelSelector(valor, 0.3), 0.3)).toBe(0)
  })

  it("borrar el importe escrito devuelve el total al primero", () => {
    let valor = escribirImporte(marcados("efectivo", "tarjeta"), "tarjeta", "100", 391).valor

    valor = escribirImporte(valor, "tarjeta", "", 391).valor

    expect(valor.escrito).toBeNull()
    expect(importeDe(valor, "efectivo", 391)).toBe("391.00")
    expect(importeDe(valor, "tarjeta", 391)).toBe("")
  })

  it("soltar uno borra lo escrito y su referencia, y el que queda vuelve a llevar el total", () => {
    const base = escribirReferencia(escribirImporte(marcados("efectivo", "tarjeta"), "efectivo", "91", 391).valor, "tarjeta", "AUT-1")
    const soloEfectivo = elegirMedio(base, "tarjeta")

    expect(soloEfectivo.elegidos).toEqual(["efectivo"])
    expect(soloEfectivo.referencias.tarjeta).toBe("")
    expect(soloEfectivo.escrito).toBeNull()
    expect(soloEfectivo.primero).toBe("efectivo")
    expect(importeDe(soloEfectivo, "efectivo", 391)).toBe("391.00")

    const soloTarjeta = elegirMedio(base, "efectivo")

    expect(importeDe(soloTarjeta, "tarjeta", 391)).toBe("391.00")
    expect(soloTarjeta.referencias.tarjeta).toBe("AUT-1")
  })

  it("sin ninguno elegido, el siguiente vuelve a ser el primero", () => {
    expect(elegirMedio(elegirMedio(marcados("efectivo"), "efectivo"), "enlace").primero).toBe("enlace")
  })

  it("siempre en el mismo orden, sin importar cómo se marquen", () => {
    expect(marcados("enlace", "efectivo").elegidos).toEqual(["efectivo", "enlace"])
  })

  it.each([
    ["sin medios", () => selectorVacio(MIXTO), /elige 2 medios/i],
    ["con uno que lleva todo", () => escribirImporte(marcados("efectivo"), "efectivo", "100", 100).valor, /elige 2 medios/i],
    ["sin importes", () => marcados("efectivo", "tarjeta"), /se calcula solo/i],
    ["con el otro en cero", () => conImporte(100, "efectivo", "100"), /baja el otro importe/i],
    ["con el escrito en cero", () => conImporte(100, "efectivo", "0"), /baja el otro importe/i],
  ])("no se confirma %s", (_, valor, mensaje) => {
    expect(problemaDelSelector(valor(), 100)).toMatch(mensaje)
  })

  it("con un importe y sin referencias, se confirma", () => {
    const valor = conImporte(100, "efectivo", "40")

    expect(problemaDelSelector(valor, 100, TASAS)).toBeNull()
    expect(cobrosDelSelector(valor, 100, TASAS)).toEqual([
      { medio: "efectivo", monto: 40, referencia: "" },
      { medio: "tarjeta", monto: 60, referencia: "", tasa: 1.7, cargo: 1.02 },
    ])
  })

  it("con un importe y las referencias, se confirma", () => {
    const valor = escribirReferencia(conImporte(100, "efectivo", "40"), "tarjeta", "AUT-1")

    expect(problemaDelSelector(valor, 100, TASAS)).toBeNull()
    expect(cobrosDelSelector(valor, 100, TASAS)).toEqual([
      { medio: "efectivo", monto: 40, referencia: "" },
      { medio: "tarjeta", monto: 60, referencia: "AUT-1", tasa: 1.7, cargo: 1.02 },
    ])
  })
})

describe("el porcentaje adicional de la empresa", () => {
  const unico = (medio) => elegirMedio(selectorVacio(), medio)
  const totalDe = (cobros) => cobros.reduce((s, c) => s + c.monto, 0) + cargoDeCobros(cobros)

  it.each([
    ["efectivo", 1000],
    ["transferencia", 1000],
    ["tarjeta", 1017],
    ["enlace", 1017],
  ])("al 1.7 %%, una venta de 1,000 con %s da %d en total", (medio, total) => {
    expect(totalDe(cobrosDelSelector(unico(medio), 1000, TASAS))).toBe(total)
  })

  it("600 en efectivo y 400 con tarjeta dan 1,006.80", () => {
    const cobros = cobrosDelSelector(conImporte(1000, "efectivo", "600"), 1000, TASAS)

    expect(cobros).toEqual([
      { medio: "efectivo", monto: 600, referencia: "" },
      { medio: "tarjeta", monto: 400, referencia: "", tasa: 1.7, cargo: 6.8 },
    ])
    expect(cargoDeCobros(cobros)).toBe(6.8)
    expect(totalDe(cobros)).toBe(1006.8)
  })

  it("cada medio usa el suyo: tarjeta al 2 % y enlace al 1.5 %", () => {
    const tasas = { tarjeta: 2, enlace: 1.5 }

    expect(cobrosDelSelector(unico("tarjeta"), 1000, tasas)[0]).toMatchObject({ tasa: 2, cargo: 20 })
    expect(cobrosDelSelector(unico("enlace"), 1000, tasas)[0]).toMatchObject({ tasa: 1.5, cargo: 15 })
  })

  it("se suma y nunca se resta, y efectivo y transferencia no mandan cargo ni tasa", () => {
    expect(cargoDe("tarjeta", 100, 1.7)).toBe(1.7)
    expect(cargoDe("efectivo", 100, 1.7)).toBe(0)

    for (const medio of ["efectivo", "transferencia"]) {
      expect(cobrosDelSelector(unico(medio), 100, TASAS)[0]).not.toHaveProperty("cargo")
      expect(cobrosDelSelector(unico(medio), 100, TASAS)[0]).not.toHaveProperty("tasa")
    }
  })

  it("con el porcentaje en 0, tarjeta viaja con tasa y cargo 0", () => {
    expect(cobrosDelSelector(unico("tarjeta"), 100, { tarjeta: 0, enlace: 0 })[0]).toMatchObject({ tasa: 0, cargo: 0 })
  })

  it.each([
    [115, 1.7, 1.96],
    [207, 1.7, 3.52],
    [0.5, 1.7, 0.01],
    [100.1, 1.7, 1.7],
    [0.05, 1.7, 0],
    [1150, 1.75, 20.13],
    [207, 2, 4.14],
  ])("redondea a centavos como la base: %d al %d %% lleva %d", (monto, tasa, cargo) => {
    expect(cargoDe("enlace", monto, tasa)).toBe(cargo)
  })

  it("sin el porcentaje de la empresa no se cobra con tarjeta ni enlace, y el efectivo sigue", () => {
    for (const tasas of [undefined, {}, { tarjeta: null, enlace: null }]) {
      expect(cobrosDelSelector(unico("tarjeta"), 100, tasas)[0]).not.toHaveProperty("cargo")
      expect(problemaDelSelector(unico("tarjeta"), 100, tasas)).toMatch(/porcentaje adicional de tarjeta/i)
      expect(problemaDelSelector(unico("enlace"), 100, tasas)).toMatch(/porcentaje adicional de enlace/i)
      expect(problemaDelSelector(unico("efectivo"), 100, tasas)).toBeNull()
    }
  })

  it("la etiqueta dice el porcentaje con que se cobró, o ninguno si no se sabe", () => {
    const tarjeta = { medio: "tarjeta", monto: 400, tasa: 1.7, cargo: 6.8 }

    expect(textoDeTasas([{ medio: "efectivo", monto: 600 }, tarjeta])).toBe("1.7 %")
    expect(textoDeTasas([tarjeta, { medio: "enlace", monto: 100, tasa: 1.7, cargo: 1.7 }])).toBe("1.7 %")
    expect(textoDeTasas([{ ...tarjeta, tasa: 2, cargo: 8 }, { medio: "enlace", monto: 100, tasa: 1.5, cargo: 1.5 }]))
      .toBe("Tarjeta 2 %, Enlace de pago 1.5 %")
    expect(textoDeTasas([{ medio: "tarjeta", monto: 100, cargo: 7 }])).toBe("")
    expect(textoDeTasas([])).toBe("")
    expect(etiquetaDelCargo("1.7 %")).toBe("Cargo por medio de pago (1.7 %)")
    expect(etiquetaDelCargo("")).toBe("Cargo por medio de pago")
  })

  it.each([
    ["1.7", 1.7],
    ["1,7", 1.7],
    [" 2 ", 2],
    ["0", 0],
    ["100", 100],
    ["1.75", 1.75],
    ["100.01", null],
    ["1.755", null],
    ["-1", null],
    ["", null],
    ["abc", null],
  ])("lee el porcentaje escrito «%s» como %s", (texto, valor) => {
    expect(leerPorcentaje(texto)).toBe(valor)
  })
})

describe("cambiar de modalidad", () => {
  it("empieza de cero: nada de la otra modalidad queda guardado", () => {
    const antes = escribirReferencia(conImporte(100, "efectivo", "40"), "tarjeta", "AUT-1")

    expect(cambiarModalidad(antes, "unico")).toEqual(selectorVacio("unico"))
    expect(cambiarModalidad(elegirMedio(selectorVacio(), "tarjeta"), MIXTO)).toEqual(selectorVacio(MIXTO))
  })

  it("volver a pulsar la misma no borra nada", () => {
    const valor = marcados("efectivo")

    expect(cambiarModalidad(valor, MIXTO)).toBe(valor)
  })
})

describe("limpiarImporte", () => {
  it.each([
    ["100", "100"],
    ["100.5", "100.5"],
    ["100.", "100."],
    ["1,125.00", "1125.00"],
    ["12,50", "12.50"],
    ["1,125", "1125"],
    ["1,125,000.75", "1125000.75"],
    ["L 391.00", "391.00"],
    [".5", "0.5"],
    ["100.999", "100.99"],
    ["1.2.3", "1.23"],
    ["-50", "50"],
    ["abc", ""],
    ["", ""],
    [null, ""],
  ])("«%s» queda «%s»", (entrada, esperado) => {
    expect(limpiarImporte(entrada)).toBe(esperado)
  })
})

describe("escribirImporte", () => {
  it("el caso real: en una factura de 391 no se puede llegar a 1,125", () => {
    const resultado = escribirImporte(marcados("efectivo", "transferencia"), "efectivo", "1,125.00", 391)

    expect(resultado.ajustado).toBe(true)
    expect(resultado.valor.montos.efectivo).toBe("391.00")
    expect(faltaPorAsignar(cobrosDelSelector(resultado.valor, 391), 391)).toBe(0)
  })

  it("lo que cabe queda tal como se escribió, también a medias", () => {
    const resultado = escribirImporte(marcados("efectivo", "tarjeta"), "efectivo", "100.", 391)

    expect(resultado).toMatchObject({ ajustado: false })
    expect(resultado.valor.montos.efectivo).toBe("100.")
  })

  it("exactamente el total no es un ajuste", () => {
    expect(escribirImporte(marcados("efectivo", "tarjeta"), "tarjeta", "391", 391)).toMatchObject({ ajustado: false })
  })

  it("si el total bajó, el importe escrito no se cambia solo, y al editarlo se limita", () => {
    const valor = conImporte(391, "efectivo", "300")

    expect(faltaPorAsignar(cobrosDelSelector(valor, 200), 200)).toBe(-100)

    const resultado = escribirImporte(valor, "efectivo", "250", 200)

    expect(resultado.valor.montos.efectivo).toBe("200.00")
    expect(resultado.ajustado).toBe(true)
  })
})

describe("cobrosDelSelector", () => {
  it("un medio en cero no viaja", () => {
    const valor = conImporte(100, "efectivo", "100")

    expect(cobrosDelSelector(valor, 100)).toEqual([{ medio: "efectivo", monto: 100, referencia: "" }])
  })

  it("limpia la referencia", () => {
    const valor = escribirReferencia(elegirMedio(selectorVacio(), "tarjeta"), "tarjeta", "  AUT-1 ")

    expect(cobrosDelSelector(valor, 100)[0].referencia).toBe("AUT-1")
  })
})

describe("faltaPorAsignar", () => {
  it("compara en centavos, sin errores de decimales binarios", () => {
    expect(faltaPorAsignar([{ monto: 0.1 }, { monto: 0.2 }], 0.3)).toBe(0)
  })

  it("dice cuánto falta o cuánto sobra", () => {
    expect(faltaPorAsignar([{ monto: 90 }], 100)).toBe(10)
    expect(faltaPorAsignar([{ monto: 110 }], 100)).toBe(-10)
  })
})

describe("problemaDeCobros", () => {
  const efectivo = (monto) => ({ medio: "efectivo", monto, referencia: "" })

  it("sin problema devuelve null", () => {
    expect(problemaDeCobros([efectivo(15), { medio: "tarjeta", monto: 100, referencia: "A", tasa: 1.7, cargo: 1.7 }], 115)).toBeNull()
    expect(problemaDeCobros([efectivo(0.1), { medio: "enlace", monto: 0.2, referencia: "L", tasa: 1.7, cargo: 0 }], 0.3)).toBeNull()
  })

  it.each([
    ["sin medios", [], 10, /elige el medio/i],
    ["medio desconocido", [{ medio: "cheque", monto: 10, referencia: "" }], 10, /no es válido/i],
    ["importe en cero", [efectivo(0)], 0, /mayor que cero/i],
    ["importe negativo", [efectivo(-1)], 10, /mayor que cero/i],
    ["importe que no es número", [efectivo(Number.NaN)], 10, /mayor que cero/i],
    ["más de dos decimales", [efectivo(9.999)], 10, /dos decimales/i],
    ["referencia larga", [{ medio: "tarjeta", monto: 10, referencia: "x".repeat(121) }], 10, /demasiado larga/i],
    ["no suman", [efectivo(9)], 10, /deben sumar/i],
    ["tarjeta sin el porcentaje", [{ medio: "tarjeta", monto: 10, referencia: "" }], 10, /porcentaje adicional/i],
    ["más de dos medios", [efectivo(1), { medio: "tarjeta", monto: 1, referencia: "A" }, { medio: "enlace", monto: 1, referencia: "L" }], 3, /hasta 2 medios/i],
  ])("%s", (_, cobros, total, mensaje) => {
    expect(problemaDeCobros(cobros, total)).toMatch(mensaje)
  })
})

describe("cómo se escriben", () => {
  it("en palabras, y lo anterior como «Sin registrar»", () => {
    expect(etiquetaDelMedio("enlace")).toBe("Enlace de pago")
    expect(etiquetaDelMedio("sin_registrar")).toBe("Sin registrar")
  })

  it("el detalle con importe y referencia", () => {
    expect(textoDeMedios([{ medio: "efectivo", monto: 15, referencia: "" }, { medio: "tarjeta", monto: 100, referencia: "AUT-1" }]))
      .toBe("Efectivo 15.00, Tarjeta 100.00 (AUT-1)")
    expect(textoDeMedios(undefined)).toBe("")
  })

  it("con el cargo y el porcentaje con que se cobró; sin porcentaje lo anterior a la 0044", () => {
    expect(textoDeMedios([{ medio: "tarjeta", monto: 400, referencia: "AUT-1", cargo: 6.8, tasa: 1.7 }]))
      .toBe("Tarjeta 400.00 (AUT-1) + cargo 6.80 al 1.7 %")
    expect(textoDeMedios([{ medio: "enlace", monto: 100, referencia: "", cargo: 7, tasa: null }]))
      .toBe("Enlace de pago 100.00 + cargo 7.00")
    expect(textoDeMedios([{ medio: "tarjeta", monto: 100, referencia: "", cargo: 0, tasa: 1.7 }])).toBe("Tarjeta 100.00")
  })
})

describe("porcentaje adicional por ubicación (0067)", () => {
  const TASAS = { tarjeta: 1.7, enlace: 1.7 }

  it("donde no se cobra rige 0; donde se cobra, o sin saberlo, las de la empresa", () => {
    expect(tasasDondeSeCobra(TASAS, false)).toEqual({ tarjeta: 0, enlace: 0 })
    expect(tasasDondeSeCobra(TASAS, true)).toBe(TASAS)
    expect(tasasDondeSeCobra(TASAS, undefined)).toBe(TASAS)
  })

  it("con tasa 0 la tarjeta no lleva cargo", () => {
    expect(cobrosDelSelector(elegirMedio(selectorVacio(), "tarjeta"), 207, tasasDondeSeCobra(TASAS, false))).toEqual([
      { medio: "tarjeta", monto: 207, referencia: "", tasa: 0, cargo: 0 },
    ])
  })

  it("el abono sigue a quien cobra cuando tiene ubicación", () => {
    expect(tasasDelAbono(TASAS, false, [true])).toEqual({ tasas: { tarjeta: 0, enlace: 0 }, mezcla: false })
    expect(tasasDelAbono(TASAS, true, [false])).toEqual({ tasas: TASAS, mezcla: false })
  })

  it("sin ubicación de quien cobra, sigue a lo cubierto; con reglas distintas, avisa", () => {
    expect(tasasDelAbono(TASAS, null, [false, false])).toEqual({ tasas: { tarjeta: 0, enlace: 0 }, mezcla: false })
    expect(tasasDelAbono(TASAS, null, [true, undefined])).toEqual({ tasas: TASAS, mezcla: false })
    expect(tasasDelAbono(TASAS, null, [true, false])).toEqual({ tasas: TASAS, mezcla: true })
    expect(tasasDelAbono(TASAS, null)).toEqual({ tasas: TASAS, mezcla: false })
  })
})
