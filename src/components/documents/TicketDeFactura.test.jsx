import { readFileSync } from "node:fs"
import path from "node:path"
import { cwd } from "node:process"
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

    expect(raiz.querySelector(".tk-cai")).toHaveTextContent(EMPRESA_FICTICIA.fiscal.cai)
    expect(valorDe(raiz, "Condición")).toBe("CONTADO")
    expect(valorDe(raiz, "Cliente")).toBe("Cliente de Prueba")
    expect(valorDe(raiz, "RTN cliente")).toBe("11111111111111")
    expect(valorDe(raiz, "Vendedor")).toBe("Vendedora de Prueba")
    expect(valorDe(raiz, "Rango autorizado")).toBe("000-001-01-00000001 al 000-001-01-00009999")
    expect(valorDe(raiz, "Fecha límite de emisión")).toBe("31/12/2099")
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
    expect(valorDe(raiz, "Vence")).toBe("25/01/2027")
    expect(valorDe(raiz, "Abonado 26/12/2026")).toBe("400.00")
    expect(valorDe(raiz, "SALDO PENDIENTE L")).toBe("750.00")
    expect(screen.getByText("PENDIENTE DE PAGO")).toHaveTextContent("Vence el 25/01/2027")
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

  it("1 mm de seguridad por lado dentro del área imprimible: el contenido útil mide 70 y 46 mm", () => {
    // El controlador informa de 71.9 a 72.1 mm: el margen evita perder el último carácter.
    expect(ESTILOS_DEL_TICKET).toMatch(/\.tk \{[^}]*--tk-margen: 1mm;/)
    expect(ESTILOS_DEL_TICKET).toMatch(/\.tk \{[^}]*padding: 3mm var\(--tk-margen\) 4mm;/)
    expect(ESTILOS_DEL_TICKET).toMatch(/\.tk \{[^}]*box-sizing: border-box;/)
    // Sin margen añadido a la izquierda: el ticket empieza donde empieza la página.
    expect(ESTILOS_DEL_TICKET).toMatch(/\.tk \{[^}]*margin: 0;/)
    expect(ESTILOS_DEL_TICKET).not.toMatch(/\.tk \{[^}]*margin: 0 auto;/)
  })

  it("al crédito deja al menos 15 mm libres para firmar sobre la línea", () => {
    expect(ESTILOS_DEL_TICKET).toMatch(/\.tk-firma \{[^}]*margin-top: 16mm;/)
    expect(ticket(facturaDePrueba({ formaPago: "credito" })).querySelector(".tk-firma")).not.toBeNull()
    expect(ticket(facturaDePrueba()).querySelector(".tk-firma")).toBeNull()
  })

  it("al imprimir, el espacio de arriba es de 1 mm; en pantalla sigue en 3 mm", () => {
    expect(ESTILOS_DEL_TICKET).toMatch(/\.tk \{[^}]*padding: 3mm var\(--tk-margen\) 4mm;/)
    expect(ESTILOS_DEL_TICKET).toMatch(/@media print \{\s*\.tk \{ padding-top: 1mm; \}\s*\}/)
    // Va después de la regla general, así la sustituye al imprimir.
    expect(ESTILOS_DEL_TICKET.indexOf("@media print")).toBeGreaterThan(ESTILOS_DEL_TICKET.indexOf(".tk {"))
  })

  it("en pantalla el contenido mide lo mismo que en el papel, así los cortes de línea coinciden", () => {
    // La vista previa suma 3 mm de borde blanco por lado alrededor del ancho de la página.
    const hoja = readFileSync(path.resolve(cwd(), "src/styles/lunacell.css"), "utf8").replaceAll("\r", "")
    const regla = hoja.match(/\.document-preview-body \.vista-hoja \.tk \{([^}]*)\}/)?.[1] || ""

    expect(regla).toMatch(/padding-inline: calc\(3mm \+ var\(--tk-margen\)\);/)
    expect(regla).toMatch(/width: calc\(var\(--tk-ancho\) \+ 6mm\);/)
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

describe("TicketDeFactura: ajustes de la revisión (pagos, fechas y abonos)", () => {
  const sumaDeMedios = (raiz, etiquetas) =>
    Math.round(etiquetas.reduce((s, e) => s + Number(valorDe(raiz, e).replaceAll(",", "")), 0) * 100) / 100

  it("con tarjeta, el medio muestra lo pagado con su cargo y cuadra con el total", () => {
    const venta = {
      ...facturaDePrueba({ subtotal: 1000, isv: 150, total: 1150, cargo: 80.5, tasaCargo: 7 }),
      cobros: [{ medio: "tarjeta", monto: 1150, tasa: 7, cargo: 80.5, referencia: "1234" }],
    }
    const raiz = ticket(venta)

    expect(valorDe(raiz, "TOTAL L")).toBe("1,230.50")
    expect(valorDe(raiz, "Tarjeta")).toBe("1,230.50")
  })

  it("en pago mixto, uno con cargo y otro sin él, la suma de los medios es el total", () => {
    const venta = {
      ...facturaDePrueba({ subtotal: 1000, isv: 150, total: 1150, cargo: 42, tasaCargo: 7 }),
      cobros: [
        { medio: "efectivo", monto: 550 },
        { medio: "tarjeta", monto: 600, tasa: 7, cargo: 42, referencia: "1234" },
      ],
    }
    const raiz = ticket(venta)

    expect(valorDe(raiz, "Efectivo")).toBe("550.00")
    expect(valorDe(raiz, "Tarjeta")).toBe("642.00")
    expect(sumaDeMedios(raiz, ["Efectivo", "Tarjeta"])).toBe(1192)
    expect(valorDe(raiz, "TOTAL L")).toBe("1,192.00")
  })

  it("todas las fechas salen como dd/mm/aaaa, sin correrse un día", () => {
    const raiz = ticket(
      facturaDePrueba({
        formaPago: "credito",
        abonos: [{ id: "a1", monto: 100, fecha: "2026-12-26T16:31:00Z" }],
        extra: { fecha_vencimiento: "2027-01-01", fecha_limite_emision_emision: "2027-04-30" },
      })
    )

    expect(valorDe(raiz, "Vence")).toBe("01/01/2027")
    expect(valorDe(raiz, "Fecha límite de emisión")).toBe("30/04/2027")
    expect(raiz.querySelector(".tk-sello")).toHaveTextContent("Vence el 01/01/2027")
    expect(raiz.textContent).not.toMatch(/\d{4}-\d{2}-\d{2}/)
  })

  it("un solo abono es una sola línea", () => {
    const raiz = ticket(facturaDePrueba({ formaPago: "credito", abonos: [{ id: "a1", monto: 1000, fecha: "2026-12-26T16:31:00Z" }] }))
    const lineas = Array.from(raiz.querySelectorAll(".tk-fila > b")).filter((b) => b.textContent === "1,000.00")

    expect(lineas).toHaveLength(1)
    expect(valorDe(raiz, "Abonado 26/12/2026")).toBe("1,000.00")
    expect(raiz.textContent).not.toContain("Total abonado")
  })

  it("con varios abonos, cada uno y al final el total abonado", () => {
    const raiz = ticket(
      facturaDePrueba({
        formaPago: "credito",
        abonos: [
          { id: "a1", monto: 300, fecha: "2026-12-26T16:31:00Z" },
          { id: "a2", monto: 200, fecha: "2026-12-28T16:31:00Z" },
        ],
      })
    )

    expect(valorDe(raiz, "Abono 26/12/2026")).toBe("300.00")
    expect(valorDe(raiz, "Abono 28/12/2026")).toBe("200.00")
    expect(valorDe(raiz, "Total abonado")).toBe("500.00")
  })

  it("un crédito sin abonos no muestra una línea en 0.00", () => {
    const raiz = ticket(facturaDePrueba({ formaPago: "credito" }))

    expect(raiz.textContent).not.toMatch(/Abonado|Abono|Total abonado/)
    expect(valorDe(raiz, "SALDO PENDIENTE L")).toBeTruthy()
  })

  it("el CAI va en su propia línea, sin partirse en papel de 80 mm", () => {
    const raiz = ticket(facturaDePrueba())
    const cai = raiz.querySelector(".tk-cai")

    expect(cai).toHaveTextContent(EMPRESA_FICTICIA.fiscal.cai)
    expect(ESTILOS_DEL_TICKET).toMatch(/\.tk-cai \{[^}]*white-space: nowrap;/)
    expect(ESTILOS_DEL_TICKET).toMatch(/\.tk\[data-ancho-de-papel="58"\] \.tk-cai \{[^}]*white-space: normal;/)
  })
})

describe("TicketDeFactura: cada caso en 80 y en 58 mm", () => {
  const base = { subtotal: 1000, isv: 150, total: 1150 }
  const abono = (id, monto, dia) => ({ id, monto, fecha: `2026-12-${dia}T16:31:00Z` })
  const casos = [
    ["efectivo", { ...facturaDePrueba(base), cobros: [{ medio: "efectivo", monto: 1150 }] }, { Efectivo: "1,150.00", "TOTAL L": "1,150.00" }],
    [
      "tarjeta con cargo",
      { ...facturaDePrueba({ ...base, cargo: 80.5, tasaCargo: 7 }), cobros: [{ medio: "tarjeta", monto: 1150, tasa: 7, cargo: 80.5 }] },
      { Tarjeta: "1,230.50", "TOTAL L": "1,230.50" },
    ],
    [
      "mixto",
      {
        ...facturaDePrueba({ ...base, cargo: 42, tasaCargo: 7 }),
        cobros: [{ medio: "efectivo", monto: 550 }, { medio: "tarjeta", monto: 600, tasa: 7, cargo: 42 }],
      },
      { Efectivo: "550.00", Tarjeta: "642.00", "TOTAL L": "1,192.00" },
    ],
    ["crédito sin abonos", facturaDePrueba({ ...base, formaPago: "credito" }), { "SALDO PENDIENTE L": "1,150.00" }],
    ["crédito con un abono", facturaDePrueba({ ...base, formaPago: "credito", abonos: [abono("a1", 400, 26)] }), { "Abonado 26/12/2026": "400.00", "SALDO PENDIENTE L": "750.00" }],
    [
      "crédito con varios abonos",
      facturaDePrueba({ ...base, formaPago: "credito", abonos: [abono("a1", 400, 26), abono("a2", 100, 27)] }),
      { "Abono 26/12/2026": "400.00", "Abono 27/12/2026": "100.00", "Total abonado": "500.00", "SALDO PENDIENTE L": "650.00" },
    ],
    [
      "anulada",
      facturaDePrueba({
        ...base,
        estado: "anulada",
        extra: { anulaciones_venta: [{ id: "an1", anulada_en: "2026-12-26T18:00:00Z", motivo: "Error de captura", usuario_nombre: "Admin" }] },
      }),
      { "TOTAL L": "1,150.00" },
    ],
  ]

  for (const ancho of [80, 58]) {
    it.each(casos)(`${ancho} mm: %s`, (_, venta, esperado) => {
      const raiz = ticket(venta, { ancho })

      expect(raiz.dataset.anchoDePapel).toBe(String(ancho))
      for (const [etiqueta, valor] of Object.entries(esperado)) expect(valorDe(raiz, etiqueta)).toBe(valor)
      expect(raiz.textContent).not.toMatch(/\d{4}-\d{2}-\d{2}/)
      if (venta.status === "anulada") expect(raiz.textContent).toContain("Anulado el 26/12/2026")
    })
  }

  // 0067: donde no se cobra el porcentaje adicional, la tarjeta y el enlace llegan con tasa 0 y cargo 0.
  for (const ancho of [80, 58]) {
    it.each([
      ["tarjeta", "Tarjeta"],
      ["enlace", "Enlace de pago"],
    ])(`${ancho} mm: %s cobrada donde no se cobra el porcentaje adicional, sin línea de cargo ni 0.00`, (medio, etiqueta) => {
      const venta = { ...facturaDePrueba({ ...base, cargo: 0, tasaCargo: 0 }), cobros: [{ medio, monto: 1150, tasa: 0, cargo: 0 }] }
      const raiz = ticket(venta, { ancho })

      expect(raiz.textContent).not.toMatch(/cargo por medio de pago/i)
      expect(valorDe(raiz, etiqueta)).toBe("1,150.00")
      expect(valorDe(raiz, "TOTAL L")).toBe("1,150.00")
    })
  }
})

/*
  Vista previa en una ubicación fiscal: el vendedor ve el mismo ticket que va a salir,
  pero antes de guardar no hay número ni CAI asignados. Lleva la leyenda arriba, dice
  «VISTA PREVIA» donde irá el número y no muestra el CAI, el rango ni la fecha límite.
*/
describe("TicketDeFactura: vista previa antes de guardar", () => {
  // La venta que arma el punto de venta antes de guardar: sin CAI, rango ni número.
  const ventaSinGuardar = () => ({
    ...facturaDePrueba(),
    invoiceNumber: "VISTA PREVIA",
    fiscal: { rtn: EMPRESA_FICTICIA.fiscal.rtn },
  })

  for (const ancho of [80, 58]) {
    it(`${ancho} mm: leyenda arriba, «VISTA PREVIA» en el número y sin CAI, rango ni fecha límite`, () => {
      const raiz = ticket(ventaSinGuardar(), { ancho, vistaPrevia: true })
      const texto = raiz.textContent

      expect(raiz.dataset.anchoDePapel).toBe(String(ancho))
      expect(raiz.firstElementChild.nextElementSibling).toHaveTextContent("VISTA PREVIA – SIN VALOR FISCAL")
      expect(raiz.querySelector(".tk-numero")).toHaveTextContent(/^VISTA PREVIA$/)
      expect(raiz.querySelector(".tk-cai")).toBeNull()
      expect(texto).not.toContain(EMPRESA_FICTICIA.fiscal.cai)
      expect(texto).not.toMatch(/rango autorizado|fecha límite de emisión|000-001-01-/i)
      expect(texto).not.toMatch(/ORIGINAL: CLIENTE|COPIA: EMISOR/)
    })
  }

  it("lleva el mismo emisor que el ticket final: razón social, RTN y correo", () => {
    const texto = ticket(ventaSinGuardar(), { vistaPrevia: true }).textContent

    for (const t of ["Tienda de Prueba", "Comercial Ficticia S. de R.L.", "RTN: 00000000000000", "ventas@ejemplo.test"]) {
      expect(texto).toContain(t)
    }
  })

  it("aun si le llegara un CAI o un número, la vista previa no los muestra", () => {
    const raiz = ticket(facturaDePrueba(), { vistaPrevia: true })

    expect(raiz.textContent).not.toContain(EMPRESA_FICTICIA.fiscal.cai)
    expect(raiz.textContent).not.toContain("000-001-01-00000777")
    expect(raiz.querySelector(".tk-numero")).toHaveTextContent(/^VISTA PREVIA$/)
  })

  it("sin vista previa, una venta sin datos fiscales sigue sin ticket", () => {
    expect(render(<TicketDeFactura sale={documentoInternoDePrueba()} />).container.querySelector(".tk")).toBeNull()
  })
})
