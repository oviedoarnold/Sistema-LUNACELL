import { describe, it, expect } from "vitest"

import { SIN_DATO, TODAS, cumple, filtrosPuestos, mensajeSinResultados, opcionesDe, textoDe, vigente } from "./filtroDeProductos"

const categoria = (p) => p.category

const PRODUCTOS = [
  { id: "p1", category: "Cargador" },
  { id: "p2", category: "CARGADOR " },
  { id: "p3", category: "Audífonos" },
  { id: "p4", category: "" },
  { id: "p5", category: "audifonos" },
  { id: "p6" },
]

describe("opcionesDe", () => {
  it("une mayúsculas, tildes y espacios en una sola opción, ordena y deja «Sin categoría» al final", () => {
    expect(opcionesDe(PRODUCTOS, categoria, "Sin categoría")).toEqual([
      { valor: "audifonos", texto: "Audífonos" },
      { valor: "cargador", texto: "Cargador" },
      { valor: SIN_DATO, texto: "Sin categoría" },
    ])
  })

  it("sin productos sin el dato no ofrece «Sin …»", () => {
    expect(opcionesDe([{ category: "Cable" }], categoria, "Sin categoría")).toEqual([{ valor: "cable", texto: "Cable" }])
  })

  it("las opciones salen de los productos: una categoría sin productos no aparece", () => {
    expect(opcionesDe([], categoria, "Sin categoría")).toEqual([])
  })
})

describe("cumple", () => {
  it("«Todas» deja pasar todo; una categoría, solo la suya sin importar mayúsculas ni tildes", () => {
    expect(PRODUCTOS.filter((p) => cumple(p.category, TODAS))).toHaveLength(6)
    expect(PRODUCTOS.filter((p) => cumple(p.category, "cargador")).map((p) => p.id)).toEqual(["p1", "p2"])
    expect(PRODUCTOS.filter((p) => cumple(p.category, "audifonos")).map((p) => p.id)).toEqual(["p3", "p5"])
  })

  it("«Sin categoría» deja pasar solo los productos sin el dato", () => {
    expect(PRODUCTOS.filter((p) => cumple(p.category, SIN_DATO)).map((p) => p.id)).toEqual(["p4", "p6"])
  })
})

describe("vigente y textoDe", () => {
  const opciones = [{ valor: "cable", texto: "Cable" }]

  it("lo elegido sigue si está entre las opciones; si no, vuelve a «Todas»", () => {
    expect(vigente("cable", opciones)).toBe("cable")
    expect(vigente("cobertor", opciones)).toBe(TODAS)
    expect(textoDe("cable", opciones)).toBe("Cable")
    expect(textoDe("", opciones)).toBe("")
  })
})

describe("mensajeSinResultados", () => {
  it("nombra el texto, la categoría y la marca que estén puestos", () => {
    expect(mensajeSinResultados({ texto: " cubo ", categoria: "Cobertor", marca: "DADU" })).toBe(
      "Ningún producto coincide con «cubo» en la categoría «Cobertor» y la marca «DADU»."
    )
    expect(mensajeSinResultados({ categoria: "Cobertor" })).toBe("No hay productos de la categoría «Cobertor».")
    expect(mensajeSinResultados({ marca: "DADU" })).toBe("No hay productos de la marca «DADU».")
    expect(mensajeSinResultados({ texto: "cubo" })).toBe("Ningún producto coincide con «cubo».")
    expect(mensajeSinResultados({})).toBeNull()
  })

  it("filtrosPuestos describe lo puesto para otra frase", () => {
    expect(filtrosPuestos({ texto: "cubo", categoria: "Cobertor", marca: "DADU" })).toBe("«cubo», la categoría «Cobertor» y la marca «DADU»")
    expect(filtrosPuestos({ categoria: "Cobertor" })).toBe("la categoría «Cobertor»")
    expect(filtrosPuestos({})).toBe("")
  })
})
