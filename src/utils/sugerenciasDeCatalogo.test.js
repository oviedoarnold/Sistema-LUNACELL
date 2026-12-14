import { describe, it, expect } from "vitest"

import { comoCodigo, mismoNombre, nombresParecidos, sugerirAbreviatura, sugerirPrefijo } from "./sugerenciasDeCatalogo"

describe("sugerencias para crear categorías y marcas", () => {
  it("el prefijo de la asignación recomendada, con o sin plural ni tildes", () => {
    expect(["Cargadores", "cargador", "Cables", "Auriculares", "Audífonos", "Vidrios templados", "vidrio", "Cobertores", "Parlantes"].map((n) => sugerirPrefijo(n))).toEqual([
      "CAR", "CAR", "CAB", "AUD", "AUD", "VID", "VID", "COB", "PAR",
    ])
  })

  it("las demás toman sus primeras letras, y otro candidato si ya está ocupado", () => {
    expect(sugerirPrefijo("Baterías")).toBe("BAT")
    expect(sugerirPrefijo("Baterías", new Set(["BAT"]))).toBe("BTR")
    expect(sugerirPrefijo("Power banks")).toBe("POW")
    expect(sugerirPrefijo("Power banks", new Set(["POW"]))).toBe("PB")
    expect(sugerirPrefijo("Cargadores", new Set(["CAR"]))).toBe("CRG")
    expect(sugerirPrefijo("Ñandú 3")).toBe("NAN")
    expect(sugerirPrefijo("x")).toBe("")
    expect(sugerirPrefijo("123")).toBe("")
  })

  it("la abreviatura admite cifras, GEN para lo genérico y una cifra si todo está ocupado", () => {
    expect(sugerirAbreviatura("Samsung")).toBe("SAM")
    expect(sugerirAbreviatura("Genérica")).toBe("GEN")
    expect(sugerirAbreviatura("Sin marca")).toBe("GEN")
    expect(sugerirAbreviatura("3M")).toBe("3M")
    expect(sugerirAbreviatura("Samsung", new Set(["SAM"]))).toBe("SMS")

    const todas = new Set(["SA", "SAM", "SMS", "SAMS", "SAS", "SAU", "SAN", "SAG"])

    expect(sugerirAbreviatura("Samsung", todas)).toBe("SA2")
  })

  it("compara nombres como la base y avisa de parecidos sin contar el mismo", () => {
    const catalogo = [{ name: "Cargadores" }, { name: "Cables" }, { name: "Vidrios templados" }]

    expect(mismoNombre("  CARGADORES ", "Cargadores")).toBe(true)
    expect(nombresParecidos("Cargador", catalogo).map((r) => r.name)).toEqual(["Cargadores"])
    expect(nombresParecidos("cable", catalogo).map((r) => r.name)).toEqual(["Cables"])
    expect(nombresParecidos("Vidrios", catalogo).map((r) => r.name)).toEqual(["Vidrios templados"])
    expect(nombresParecidos("cargadores", catalogo)).toEqual([])
    expect(nombresParecidos("Ca", catalogo)).toEqual([])
  })

  it("el código escrito pasa a mayúsculas, sin tildes ni espacios", () => {
    expect(comoCodigo(" cár ")).toBe("CAR")
    expect(comoCodigo("s m")).toBe("SM")
  })
})
