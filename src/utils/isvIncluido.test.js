import { describe, it, expect } from "vitest"

import { precioSinIsv, totalesConIsvIncluido } from "./isvIncluido"

/*
  Los mismos casos que pruebas-sql/isv-incluido.test.mjs: la pantalla debe mostrar
  lo que guarda la base.
*/
describe("importes con el ISV incluido en el precio", () => {
  it.each([
    [299, 1, { subtotal: 260, tax: 39, total: 299 }],
    [100, 3, { subtotal: 260.88, tax: 39.12, total: 300 }],
    [150, 1, { subtotal: 130.43, tax: 19.57, total: 150 }],
    [500, 7, { subtotal: 3043.46, tax: 456.54, total: 3500 }],
    [33.33, 1, { subtotal: 28.98, tax: 4.35, total: 33.33 }],
  ])("%s × %s", (precio, cantidad, esperado) => {
    expect(totalesConIsvIncluido([{ precio, cantidad }], 15)).toEqual(esperado)
  })

  it("varios productos con centavos", () => {
    const renglones = [
      { precio: 299, cantidad: 2 },
      { precio: 33.33, cantidad: 3 },
      { precio: 0.99, cantidad: 5 },
    ]

    expect(totalesConIsvIncluido(renglones, 15)).toEqual({ subtotal: 611.24, tax: 91.7, total: 702.94 })
  })

  it("usa la tasa que recibe, no 15 fijo", () => {
    expect(precioSinIsv(100, 12)).toBe(89.29)
    expect(totalesConIsvIncluido([{ precio: 100, cantidad: 3 }], 12)).toEqual({ subtotal: 267.87, tax: 32.13, total: 300 })
  })

  it("el precio de la línea, a dos decimales", () => {
    expect([299, 100, 150, 500, 33.33, 0.99, 280].map((p) => precioSinIsv(p, 15))).toEqual([260, 86.96, 130.43, 434.78, 28.98, 0.86, 243.48])
  })

  it("sin renglones, todo en cero", () => {
    expect(totalesConIsvIncluido([], 15)).toEqual({ subtotal: 0, tax: 0, total: 0 })
  })
})
