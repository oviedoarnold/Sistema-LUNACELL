import { describe, expect, it } from "vitest"

import { aUnaTinta, logoEnUnaTinta } from "./logoEnUnaTinta"

describe("logo en una tinta", () => {
  it("lo oscuro y el dorado pasan a negro; lo blanco y lo transparente quedan sin tinta", () => {
    const pixeles = new Uint8ClampedArray([
      30, 30, 35, 255, // casi negro
      212, 160, 40, 255, // dorado
      255, 255, 255, 255, // blanco
      30, 30, 35, 0, // transparente
    ])

    expect(Array.from(aUnaTinta(pixeles))).toEqual([0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 0, 0, 0, 0, 0])
  })

  it("sin lienzo devuelve null y el ticket se queda con el logo original en gris", () => {
    const sinLienzo = { createElement: () => ({ getContext: () => null }) }

    expect(logoEnUnaTinta({ naturalWidth: 10, naturalHeight: 10 }, sinLienzo)).toBeNull()
  })
})
