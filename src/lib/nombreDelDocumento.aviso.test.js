import { describe, expect, it } from "vitest"

import { archivoDeLaVenta, avisoDelDocumento, nombreDelDocumento, tituloDeLaVenta } from "./nombreDelDocumento"

describe("cómo se nombra un documento de venta fuera de él", () => {
  const fiscal = { fiscal: { cai: "X" }, invoiceNumber: "000-001-01-00000777" }
  const interno = { fiscal: null, invoiceNumber: "INT-000045" }

  it("solo la venta fiscal es «Factura», en el título, el archivo y el aviso", () => {
    expect([nombreDelDocumento(fiscal), tituloDeLaVenta(fiscal), archivoDeLaVenta(fiscal), avisoDelDocumento(fiscal)]).toEqual([
      "Factura",
      "Factura 000-001-01-00000777",
      "Factura-000-001-01-00000777.pdf",
      "Factura",
    ])
    expect([nombreDelDocumento(interno), tituloDeLaVenta(interno), archivoDeLaVenta(interno), avisoDelDocumento(interno)]).toEqual([
      "Documento",
      "Documento INT-000045",
      "Documento-INT-000045.pdf",
      "Documento interno",
    ])
  })

  it("sin venta no afirma que sea factura", () => {
    expect(tituloDeLaVenta(null)).toBe("Documento")
    expect(avisoDelDocumento(undefined)).toBe("Documento interno")
  })
})
