import { describe, it, expect } from "vitest"

import {
  avisosDeCaja,
  cuadreDe,
  diferenciaDelConteo,
  horaEnHonduras,
  importeValido,
  lineasDelCuadre,
  numeroDeCaja,
  numeroDeRetiro,
  resumenDeCaja,
  textoDeLaBarra,
  textoDeMotivo,
} from "./cajaDiaria"

// El resumen del ejemplo, como lo manda la base (importes como texto).
const DEL_EJEMPLO = {
  ventas: { efectivo: "8450.00", tarjeta: "3200.00", transferencia: "2600.00", enlace: "1150.00", total: "15400.00", cargo: "0", de_pedidos: "0" },
  credito: { total: "1800.00", cantidad: 1 },
  abonos: { efectivo: "500.00", tarjeta: 0, transferencia: 0, enlace: 0, total: "500.00" },
  entradas_efectivo: { liquidaciones_recibidas: 0, total: 0 },
  salidas_efectivo: { reembolsos: 0, liquidaciones_entregadas: 0, total: 0 },
  sin_medio: { total: 0, cantidad: 0 },
  avisos: { anulaciones_con_reembolso_pendiente: [], por_conciliar: { cantidad: 0, total: 0 } },
  efectivo_inicial: "5000.00",
  gastos: { total: "450.00", cantidad: 2 },
  retiros: { total: 0, cantidad: 0 },
  debe_haber: "13500.00",
}

describe("caja diaria: lo que se muestra", () => {
  it("lee el resumen del ejemplo con números", () => {
    const r = resumenDeCaja(DEL_EJEMPLO)

    expect(r.ventas.total).toBe(15400)
    expect(r.credito.total).toBe(1800)
    expect(r.abonos.efectivo).toBe(500)
    expect(r.gastos.total).toBe(450)
    expect(r.debeHaber).toBe(13500)
  })

  it("un resumen vacío son ceros, no errores", () => {
    const r = resumenDeCaja(null)

    expect(r.debeHaber).toBe(0)
    expect(r.anuladasConReembolso).toEqual([])
    expect(lineasDelCuadre(r)).toEqual([{ texto: "Efectivo inicial", importe: 0, signo: "", siempre: true }])
  })

  it("el cuadre lista solo lo que tiene importe, en orden", () => {
    expect(lineasDelCuadre(resumenDeCaja(DEL_EJEMPLO)).map((l) => [l.signo, l.texto, l.importe])).toEqual([
      ["", "Efectivo inicial", 5000],
      ["+", "Ventas en efectivo", 8450],
      ["+", "Abonos en efectivo", 500],
      ["−", "Gastos", 450],
    ])
  })

  it("cuadra, falta o sobra con el importe", () => {
    expect(cuadreDe(0)).toEqual({ estado: "cuadra", texto: "Cuadra", importe: 0 })
    expect(cuadreDe(-20)).toEqual({ estado: "falta", texto: "Falta L 20.00", importe: 20 })
    expect(cuadreDe("15.5")).toEqual({ estado: "sobra", texto: "Sobra L 15.50", importe: 15.5 })
    expect(cuadreDe(0.001).estado).toBe("cuadra")
  })

  it("la diferencia del conteo con centavos exactos", () => {
    expect(diferenciaDelConteo(13480, 13500)).toBe(-20)
    expect(diferenciaDelConteo("0.3", 0.1)).toBe(0.2)
    expect(diferenciaDelConteo("", 10)).toBeNull()
    expect(diferenciaDelConteo("abc", 10)).toBeNull()
    expect(diferenciaDelConteo(-1, 10)).toBeNull()
  })

  it("acepta importes con dos decimales como máximo", () => {
    expect(importeValido("5000")).toBe(5000)
    expect(importeValido("12,50")).toBe(12.5)
    expect(importeValido("0")).toBeNull()
    expect(importeValido("0", { permitirCero: true })).toBe(0)
    expect(importeValido("1.234")).toBeNull()
    expect(importeValido("-5")).toBeNull()
    expect(importeValido("99999999999")).toBeNull()
    expect(importeValido(undefined)).toBeNull()
  })

  it("avisa lo cobrado sin medio, las anulaciones con reembolso pendiente y lo que falta conciliar", () => {
    const r = resumenDeCaja({
      ...DEL_EJEMPLO,
      sin_medio: { total: 100, cantidad: 1 },
      avisos: {
        anulaciones_con_reembolso_pendiente: [{ numero_documento: "VTA-1", total: 200, de_otra_caja: true }],
        por_conciliar: { cantidad: 2, total: 300 },
      },
    })

    expect(avisosDeCaja(r)).toEqual([
      "L 100.00 cobrados sin medio de pago registrado (1): no entran en el cuadre.",
      "VTA-1 anulada con reembolso pendiente (L 200.00), vendida en otra caja: revisa que el dinero se haya devuelto.",
      "2 venta(s) sin conexión por conciliar (L 300.00): todavía no cuentan.",
    ])
    expect(avisosDeCaja(resumenDeCaja(DEL_EJEMPLO))).toEqual([])
  })

  it("números, motivos y la barra", () => {
    expect(numeroDeCaja(12)).toBe("CAJA-000012")
    expect(numeroDeRetiro(3)).toBe("RET-000003")
    expect(textoDeMotivo("deposito_banco")).toBe("Depósito al banco")
    expect(textoDeMotivo("raro")).toBe("Otro")
    expect(horaEnHonduras("2026-12-28T14:15:00Z")).toBe("08:15")
    expect(horaEnHonduras(null)).toBe("")

    expect(textoDeLaBarra(null)).toBe("Caja: cargando…")
    expect(textoDeLaBarra({ estado: "sin_abrir" })).toBe("Caja sin abrir")
    expect(textoDeLaBarra({ estado: "abierta", caja: { abierta_en: "2026-12-28T14:15:00Z" } })).toBe("Caja abierta desde las 08:15")
    expect(textoDeLaBarra({ estado: "abierta", caja: { numero: 4, dia: "2026-12-27", de_otro_dia: true } })).toBe("Caja CAJA-000004 abierta desde el 2026-12-27: no se cerró")
    expect(textoDeLaBarra({ estado: "cerrada", ultima_cerrada: { cerrada_en: "2026-12-29T00:30:00Z" } })).toBe("Caja cerrada a las 18:30")
  })
})
