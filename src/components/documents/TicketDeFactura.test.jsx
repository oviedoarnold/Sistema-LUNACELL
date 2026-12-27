import { describe, expect, it } from "vitest"
import { render, screen, within } from "@testing-library/react"

import TicketDeFactura from "./TicketDeFactura"
import { ESTILOS_DEL_TICKET } from "./estilosDelTicket"
import {
  EMPRESA_FICTICIA,
  NOMBRE_LARGO,
  documentoInternoDePrueba,
  facturaDePrueba,
  renglonesDePrueba,
} from "../../test/facturaDePrueba"

const ticket = (sale, props = {}) => render(<TicketDeFactura sale={sale} {...props} />).container.querySelector(".tk")

// El valor de una fila «etiqueta … valor» del ticket.
const valorDe = (raiz, etiqueta) =>
  Array.from(raiz.querySelectorAll(".tk-fila > span"))
    .find((s) => s.textContent === etiqueta)
    ?.parentElement.querySelector("b")?.textContent

describe("TicketDeFactura: contenido de la factura fiscal", () => {
  it("lleva los datos del emisor, el CAI, el número y el cliente, en el orden de la factura", () => {
    const raiz = ticket(facturaDePrueba())
    const texto = raiz.textContent

    const enOrden = [
      "Tienda de Prueba",
      "Comercial Ficticia S. de R.L.",
      "RTN: 00000000000000",
      "Barrio Ejemplo",
      "Tel: 0000-0000",
      "ventas@ejemplo.test",
      "CAI",
      "FACTURA",
      "000-001-01-00000777",
      "Fecha",
      "Condición",
      "Cliente",
      "RTN cliente",
      "Vendedor",
      "PRODUCTO",
      "Importe gravado 15 %",
      "ISV 15 %",
      "LEMPIRAS CON",
      "Rango autorizado",
      "Fecha límite de emisión",
      "ORIGINAL: CLIENTE",
      "¡Gracias por su compra!",
    ]
    const posiciones = enOrden.map((t) => texto.indexOf(t))

    expect(posiciones.every((p) => p >= 0)).toBe(true)
    expect([...posiciones].sort((a, b) => a - b)).toEqual(posiciones)

    expect(valorDe(raiz, "CAI")).toBe(EMPRESA_FICTICIA.fiscal.cai)
    expect(valorDe(raiz, "Condición")).toBe("CONTADO")
    expect(valorDe(raiz, "Cliente")).toBe("Cliente de Prueba")
    expect(valorDe(raiz, "RTN cliente")).toBe("11111111111111")
    expect(valorDe(raiz, "Vendedor")).toBe("Vendedora de Prueba")
    expect(valorDe(raiz, "Rango autorizado")).toBe("000-001-01-00000001 al 000-001-01-00009999")
    expect(valorDe(raiz, "Fecha límite de emisión")).toBe("2099-12-31")
  })

  it("cada producto lleva cantidad, precio guardado, código y su total", () => {
    const raiz = ticket(facturaDePrueba({ renglones: renglonesDePrueba(1, { precio: 60 }) }))
    const renglon = raiz.querySelector(".tk-renglon")

    expect(renglon.querySelector(".tk-producto")).toHaveTextContent("Producto de prueba 1")
    expect(within(renglon).getByText("10 x 60.00 · CAB-001")).toBeInTheDocument()
    expect(renglon.querySelector("b")).toHaveTextContent("600.00")
  })

  it("muestra los importes guardados en la venta, sin recalcularlos", () => {
    // Importes guardados a propósito distintos de lo que daría la cuenta: deben salir tal cual.
    const raiz = ticket(facturaDePrueba({ subtotal: 1375, isv: 206.25, total: 1581.25 }))

    expect(valorDe(raiz, "Importe gravado 15 %")).toBe("1,375.00")
    expect(valorDe(raiz, "ISV 15 %")).toBe("206.25")
    expect(valorDe(raiz, "TOTAL L")).toBe("1,581.25")
    expect(raiz.querySelector(".tk-letras")).toHaveTextContent("MIL QUINIENTOS OCHENTA Y UN LEMPIRAS CON 25/100")
  })

  it("sin cliente dice CONSUMIDOR FINAL", () => {
    const raiz = ticket(facturaDePrueba({ extra: { nombre_cliente: "", rtn_comprador: "" } }))

    expect(valorDe(raiz, "Cliente")).toBe("CONSUMIDOR FINAL")
    expect(raiz.textContent).not.toContain("RTN cliente")
  })

  it("el cargo por medio de pago va aparte y suma al total, como en la carta", () => {
    const raiz = ticket(facturaDePrueba({ subtotal: 100, isv: 15, total: 115, cargo: 1.96, tasaCargo: 1.7 }))

    expect(valorDe(raiz, "Cargo por medio de pago (1.7 %)")).toBe("1.96")
    expect(valorDe(raiz, "TOTAL L")).toBe("116.96")
  })

  it("con los medios del cobro recién hecho los muestra; al reimprimir sin ellos no inventa ninguno", () => {
    const nueva = { ...facturaDePrueba({ subtotal: 100, isv: 15, total: 115 }), cobros: [{ medio: "efectivo", monto: 115 }] }

    expect(valorDe(ticket(nueva), "Efectivo")).toBe("115.00")
    expect(ticket(facturaDePrueba()).textContent).not.toMatch(/Efectivo|Tarjeta|Transferencia/)
  })

  it("un total de seis cifras con decimales se escribe completo en números y en letras", () => {
    const raiz = ticket(facturaDePrueba({ subtotal: 858829.85, isv: 128824.47, total: 987654.32 }))

    expect(valorDe(raiz, "TOTAL L")).toBe("987,654.32")
    expect(raiz.querySelector(".tk-letras")).toHaveTextContent(
      "NOVECIENTOS OCHENTA Y SIETE MIL SEISCIENTOS CINCUENTA Y CUATRO LEMPIRAS CON 32/100"
    )
  })
})

describe("TicketDeFactura: crédito, abonos, regalías y anulación", () => {
  const credito = (opciones) =>
    facturaDePrueba({
      formaPago: "credito",
      subtotal: 1000,
      isv: 150,
      total: 1150,
      abonos: [{ id: "a1", monto: 400, fecha: "2026-12-26T16:31:00Z", nota: "" }],
      ...opciones,
    })

  it("dice CRÉDITO, cuándo vence, lo abonado, el saldo, el sello y la firma", () => {
    const raiz = ticket(credito())

    expect(valorDe(raiz, "Condición")).toBe("CRÉDITO")
    expect(valorDe(raiz, "Vence")).toBe("2027-01-25")
    expect(valorDe(raiz, "Abonado")).toBe("400.00")
    expect(valorDe(raiz, "SALDO PENDIENTE L")).toBe("750.00")
    expect(screen.getByText("PENDIENTE DE PAGO")).toHaveTextContent("Vence el 2027-01-25")
    expect(raiz.querySelector(".tk-firma")).toHaveTextContent("Recibí conforme: nombre y firma")
  })

  it("al contado no lleva firma, ni saldo, ni sello de pendiente", () => {
    const raiz = ticket(facturaDePrueba())

    expect(raiz.querySelector(".tk-firma")).toBeNull()
    expect(raiz.textContent).not.toMatch(/SALDO PENDIENTE|PENDIENTE DE PAGO|Vence/)
  })

  it("un crédito saldado ya no lleva el sello de pendiente", () => {
    const raiz = ticket(credito({ estado: "pagada", abonos: [{ id: "a1", monto: 1150, fecha: "2026-12-27T10:00:00Z" }] }))

    expect(valorDe(raiz, "SALDO PENDIENTE L")).toBe("0.00")
    expect(raiz.textContent).not.toContain("PENDIENTE DE PAGO")
  })

  it("conserva las regalías y el sello de anulada con su motivo", () => {
    const raiz = ticket(
      facturaDePrueba({
        estado: "anulada",
        extra: {
          anulaciones_venta: [{ id: "an1", anulada_en: "2026-12-26T18:00:00Z", motivo: "Venta registrada por error", usuario_nombre: "Admin" }],
          regalias_venta: [{ id: "r1", producto_id: "p9", nombre: "Funda de regalo", codigo: "FUN-001", cantidad: 1, motivo: "cortesia" }],
        },
      })
    )

    expect(screen.getByRole("note")).toHaveTextContent("DOCUMENTO ANULADO")
    expect(screen.getByRole("note")).toHaveTextContent("Motivo: Venta registrada por error")
    expect(raiz.textContent).toContain("REGALÍAS / CORTESÍAS")
    expect(valorDe(raiz, "1 · FUN-001")).toBe("SIN CARGO")
    expect(raiz.textContent).toContain("la regalía se entregó y no volvió al inventario")
  })

  it("el ejemplar del emisor dice COPIA: EMISOR", () => {
    expect(ticket(facturaDePrueba(), { ejemplar: "copia" }).textContent).toContain("COPIA: EMISOR")
  })
})

describe("TicketDeFactura: tamaño", () => {
  it.each([1, 10, 60])("con %i productos dibuja todos los renglones con la misma letra", (n) => {
    const raiz = ticket(facturaDePrueba({ renglones: renglonesDePrueba(n) }))

    expect(raiz.querySelectorAll(".tk-renglon")).toHaveLength(n)
    expect(raiz.textContent).toContain(`CAB-${String(n).padStart(3, "0")}`)
    // La letra se fija en puntos en la hoja del ticket; nada en línea la cambia según el contenido.
    expect(raiz.querySelector("[style*='font-size']")).toBeNull()
    expect(raiz.getAttribute("style")).not.toMatch(/scale|zoom|font-size/)
  })

  it("la letra está fija en puntos y los importes no se parten", () => {
    expect(ESTILOS_DEL_TICKET).toMatch(/\.tk \{[^}]*font-size: 9pt;/)
    expect(ESTILOS_DEL_TICKET).toMatch(/\.tk-fila > b \{[^}]*white-space: nowrap;/)
    expect(ESTILOS_DEL_TICKET).toMatch(/\.tk-fila \{[^}]*flex-wrap: wrap;/)
    expect(ESTILOS_DEL_TICKET).not.toMatch(/#[0-9a-f]{3,6}(?<!#000)(?<!#fff)\b/i)
  })

  it("un nombre largo se escribe entero y su importe va completo aparte", () => {
    const raiz = ticket(facturaDePrueba({ renglones: renglonesDePrueba(1, { nombre: NOMBRE_LARGO, precio: 12345.67 }) }))
    const renglon = raiz.querySelector(".tk-renglon")

    expect(renglon.querySelector(".tk-producto").textContent).toBe(NOMBRE_LARGO)
    expect(renglon.querySelector("b").textContent).toBe("123,456.70")
  })

  it("80 mm: área de 72 mm; 58 mm: área de 48 mm", () => {
    const de80 = ticket(facturaDePrueba())
    expect(de80.style.getPropertyValue("--tk-ancho")).toBe("72mm")
    expect(de80.dataset.anchoDePapel).toBe("80")

    const de58 = ticket(facturaDePrueba(), { ancho: 58 })
    expect(de58.style.getPropertyValue("--tk-ancho")).toBe("48mm")
    expect(de58.dataset.anchoDePapel).toBe("58")
  })

  it("la hoja de estilos va dentro del ticket, para imprimirlo sin la aplicación", () => {
    expect(ticket(facturaDePrueba()).querySelector("style").textContent).toBe(ESTILOS_DEL_TICKET)
  })
})

describe("TicketDeFactura: solo para la factura fiscal", () => {
  it("un documento interno no se dibuja como ticket", () => {
    const { container } = render(<TicketDeFactura sale={documentoInternoDePrueba()} />)

    expect(container).toBeEmptyDOMElement()
  })
})
