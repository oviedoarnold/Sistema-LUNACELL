import { describe, expect, it } from "vitest"

import {
  categoriasDe,
  consolidar,
  estadoDeLaFila,
  filtrar,
  filtrarConsolidado,
  indicadores,
  leerMinimo,
  ordenar,
  porReabastecer,
} from "./reabastecimiento"

/*
  Reabastecimiento (0064): la base calcula estado, faltante y tránsito. Aquí solo se
  comprueba cómo se ordena, filtra, agrupa y cuenta lo que llegó.
*/
const fila = (extra) => ({
  locationId: "bodega",
  locationName: "Bodega",
  productId: "p1",
  code: "SKU-1",
  name: "Cargador",
  category: "Cargadores",
  stock: 10,
  hasCell: true,
  minimum: 5,
  version: 1,
  shortfall: 0,
  inTransit: 0,
  netShortfall: 0,
  status: "normal",
  covered: false,
  ...extra,
})

const agotado = fila({ productId: "p-ago", name: "Agotado", stock: 0, minimum: 100, shortfall: 100, netShortfall: 100, status: "agotado" })
const bajo = fila({ productId: "p-bajo", name: "Bajo", stock: 80, minimum: 100, shortfall: 20, netShortfall: 20, status: "bajo" })
const enMinimo = fila({ productId: "p-min", name: "En mínimo", stock: 100, minimum: 100, status: "bajo" })
const cubierto = fila({ productId: "p-cub", name: "Cubierto", stock: 40, minimum: 50, shortfall: 10, inTransit: 10, status: "bajo", covered: true })
const normal = fila({ productId: "p-norm", name: "Normal", stock: 150, minimum: 100 })
const sinConfigurar = fila({ productId: "p-sin", name: "Sin mínimo", minimum: null, version: null, status: "sin_configurar", category: "Fundas" })

describe("estado de cada fila", () => {
  it.each([
    [agotado, "Agotado", "out"],
    [bajo, "Stock bajo", "low"],
    [enMinimo, "En el mínimo", "low"],
    [normal, "Stock normal", "ok"],
    [sinConfigurar, "Sin configurar", "neutral"],
  ])("%#: %s", (f, texto, variante) => {
    expect(estadoDeLaFila(f)).toEqual({ texto, variante })
  })

  it("lo cubierto por traslado sigue siendo stock bajo: la cobertura va aparte", () => {
    expect(estadoDeLaFila(cubierto)).toEqual({ texto: "Stock bajo", variante: "low" })
    expect(porReabastecer(cubierto)).toBe(true)
  })

  it("solo lo agotado y lo que está en su mínimo o por debajo se reabastece", () => {
    expect([agotado, bajo, enMinimo, cubierto, normal, sinConfigurar].map(porReabastecer)).toEqual([true, true, true, true, false, false])
  })
})

describe("orden por prioridad", () => {
  it("agotados, bajos sin cubrir (los que más faltan primero), cubiertos, normales y sin configurar", () => {
    const orden = ordenar([sinConfigurar, normal, cubierto, enMinimo, bajo, agotado]).map((f) => f.name)

    expect(orden).toEqual(["Agotado", "Bajo", "En mínimo", "Cubierto", "Normal", "Sin mínimo"])
  })
})

describe("filtros", () => {
  const todas = [agotado, bajo, enMinimo, cubierto, normal, sinConfigurar]
  const nombres = (lista) => lista.map((f) => f.name).sort()

  it("por omisión, solo lo que hay que reabastecer", () => {
    expect(nombres(filtrar(todas))).toEqual(["Agotado", "Bajo", "Cubierto", "En mínimo"])
  })

  it.each([
    ["agotado", ["Agotado"]],
    ["bajo", ["Bajo", "Cubierto", "En mínimo"]],
    ["cubierto", ["Cubierto"]],
    ["normal", ["Normal"]],
    ["sin_configurar", ["Sin mínimo"]],
  ])("estado %s", (estado, esperado) => {
    expect(nombres(filtrar(todas, { estado }))).toEqual(esperado)
  })

  it("busca por nombre y por SKU, sin importar acentos ni mayúsculas", () => {
    const conSku = fila({ productId: "x", name: "Batería", code: "BAT-500", status: "agotado" })

    expect(filtrar([conSku, agotado], { estado: "todos", busqueda: "bateria" })).toEqual([conSku])
    expect(filtrar([conSku, agotado], { estado: "todos", busqueda: "bat-5" })).toEqual([conSku])
  })

  it("filtra por categoría y ofrece las categorías presentes, sin repetir", () => {
    expect(filtrar(todas, { estado: "todos", categoria: "Fundas" })).toEqual([sinConfigurar])
    expect(categoriasDe(todas)).toEqual(["Cargadores", "Fundas"])
  })
})

describe("consolidado", () => {
  const enBodega = fila({ productId: "p1", locationId: "bodega", stock: 0, minimum: 100, shortfall: 100, netShortfall: 90, inTransit: 10, status: "agotado" })
  const enStore = fila({ productId: "p1", locationId: "store", locationName: "Store", stock: 80, minimum: 100, shortfall: 20, netShortfall: 20, status: "bajo" })
  const otroNormal = fila({ productId: "p2", name: "Funda", locationId: "store", stock: 50, minimum: 10 })

  it("una fila por producto, con cada ubicación aparte y sin sumar existencias", () => {
    const [p1] = consolidar([enBodega, enStore])

    expect(p1.porUbicacion.bodega.stock).toBe(0)
    expect(p1.porUbicacion.store.stock).toBe(80)
    expect(p1).not.toHaveProperty("stock")
    expect(p1.shortfall).toBe(120)
    expect(p1.netShortfall).toBe(110)
    expect(p1.inTransit).toBe(10)
  })

  it("filtra por producto: entra si alguna de sus ubicaciones entra, y ordena por la peor", () => {
    const lista = filtrarConsolidado(consolidar([otroNormal, enStore, enBodega]), { busqueda: "", categoria: "", estado: "por-reabastecer" })

    expect(lista.map((p) => p.productId)).toEqual(["p1"])
  })

  it("indicadores: productos únicos y necesidades por ubicación", () => {
    expect(indicadores([enBodega, enStore, otroNormal, sinConfigurar])).toEqual({
      productos: 1,
      necesidades: 2,
      agotados: 1,
      necesidadesAgotadas: 1,
      faltante: 120,
      faltanteNeto: 110,
      enTransito: 10,
      sinConfigurar: 1,
      paresSinConfigurar: 1,
    })
  })
})

describe("lo que se escribe como mínimo", () => {
  it.each([
    ["0", 0],
    ["5", 5],
    ["50", 50],
    ["80", 80],
    ["100", 100],
    ["200", 200],
    ["25000", 25000],
    [" 7 ", 7],
  ])("%s es válido", (texto, valor) => {
    expect(leerMinimo(texto)).toEqual({ valido: true, valor })
  })

  it("vacío es «sin configurar»", () => {
    expect(leerMinimo("")).toEqual({ valido: true, valor: null })
  })

  it.each(["-1", "2.5", "abc", "1e3", "99999999999"])("%s no es válido", (texto) => {
    expect(leerMinimo(texto).valido).toBe(false)
  })
})
