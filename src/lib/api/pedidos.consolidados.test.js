import { describe, it, expect, vi } from "vitest"

import {
  cancelarConsolidado,
  cerrarConsolidado,
  entregarPedido,
  facturarConsolidado,
  traerBandejaDeConsolidados,
  traerDetalleDeConsolidado,
  traerPedidosAbiertos,
} from "./pedidos"
import { anularFacturaDeConsolidado } from "./ventas"
import { crearSupabaseFalso } from "../../test/supabaseFalso"

vi.mock("../supabase", () => ({
  get supabase() {
    return globalThis.__supabaseFalso
  },
  hayConexionConfigurada: true,
}))

/*
  El contrato con las funciones de la 0061: qué viaja y cómo se lee. El navegador
  nunca manda importes, formas de pago resultantes ni el número PCO.
*/

const montar = (rpcs) => {
  const llamadas = []

  globalThis.__supabaseFalso = crearSupabaseFalso({
    sesionInicial: { user: { id: "auth-1" } },
    rpcsExtra: Object.fromEntries(
      Object.entries(rpcs).map(([nombre, responder]) => [
        nombre,
        (argumentos) => {
          llamadas.push([nombre, argumentos])

          return responder(argumentos)
        },
      ])
    ),
  })

  return llamadas
}

const ENVIO = {
  pedido_id: "ped-2",
  numero: "PED-000002",
  estado: "pendiente",
  origen: "Store",
  destino: "Ruta Gira 1",
  nombre_cliente: "Cliente PCO",
  forma_pago: "credito",
  total: "1200.00",
  cobrado: "300.00",
  saldo: "900.00",
  consolidado_id: "pco-1",
  consolidado: "PCO-000001",
  en_consolidado: true,
  repetido: false,
}

const DETALLE = {
  consolidado_id: "pco-1",
  numero: "PCO-000001",
  estado: "abierto",
  creado_en: "2026-12-13T15:00:00Z",
  envios: 2,
  origenes: ["Bodega", "Store"],
  completo: true,
  nombre_cliente: "Cliente PCO",
  destino: "Ruta Gira 1",
  cuentas: {
    envios: 2,
    subtotal: "2500.00",
    isv: "0.00",
    total: "2500.00",
    cobrado: "800.00",
    saldo: "1700.00",
    cargo: "0",
    forma_pago: "credito",
    vencimiento_sugerido: "2031-02-28",
    bloqueos: [],
  },
  puede_facturar: true,
  puede_cerrar: true,
  puede_cancelar: true,
  lista: [{ ...ENVIO, activo: true, productos: [{ producto_id: "p1", nombre: "Audífonos", cantidad: 4, precio: "250", subtotal: "1000" }] }],
}

const PEDIDO = {
  destinoId: "ruta",
  clienteId: "c1",
  items: [{ productId: "p1", qty: 4 }],
  formaPago: "credito",
  cobros: [{ medio: "efectivo", monto: 300 }],
  fechaVencimiento: "2031-02-28",
}

describe("pedidos consolidados: lo que viaja y cómo se lee", () => {
  it("un envío nuevo de siempre sigue usando entregar_pedido, sin campos nuevos", async () => {
    const llamadas = montar({ entregar_pedido: () => ({ data: { ...ENVIO, consolidado_id: null, consolidado: null }, error: null }) })
    const r = await entregarPedido(PEDIDO, "clave-1")

    expect(llamadas[0][0]).toBe("entregar_pedido")
    expect(llamadas[0][1]).not.toHaveProperty("p_consolidado")
    expect(r.consolidado).toBeNull()
  })

  it("agregar a un consolidado usa entregar_envio con el consolidado elegido y la misma clave", async () => {
    const llamadas = montar({ entregar_envio: () => ({ data: ENVIO, error: null }) })
    const r = await entregarPedido({ ...PEDIDO, consolidadoId: "pco-1" }, "clave-2")

    expect(llamadas[0]).toEqual([
      "entregar_envio",
      expect.objectContaining({ p_consolidado: "pco-1", p_pedido_base: null, p_clave_idempotencia: "clave-2", p_destino: "ruta", p_cliente_id: "c1" }),
    ])
    expect(r).toMatchObject({ numero: "PED-000002", consolidado: "PCO-000001", enConsolidado: true })
  })

  it("agregar a un envío individual manda ese pedido como base", async () => {
    const llamadas = montar({ entregar_envio: () => ({ data: ENVIO, error: null }) })

    await entregarPedido({ ...PEDIDO, pedidoBaseId: "ped-1" }, "clave-3")

    expect(llamadas[0][1]).toMatchObject({ p_consolidado: null, p_pedido_base: "ped-1" })
  })

  it("los pedidos abiertos: consolidados y envíos individuales, sin importes", async () => {
    montar({
      consolidados_abiertos: () => ({
        data: {
          consolidados: [{ consolidado_id: "pco-1", numero: "PCO-000001", creado_en: "2026-12-13", envios: 2, origenes: ["Bodega", "Store"], con_isv: false }],
          pedidos: [{ pedido_id: "ped-9", numero: "PED-000009", entregado_en: "2026-12-12", origen: "Bodega", con_isv: true }],
        },
        error: null,
      }),
    })

    const r = await traerPedidosAbiertos("ruta", "c1")

    expect(r.consolidados).toEqual([{ tipo: "consolidado", id: "pco-1", numero: "PCO-000001", fecha: "2026-12-13", envios: 2, origenes: ["Bodega", "Store"], conIsv: false }])
    expect(r.pedidos).toEqual([{ tipo: "pedido", id: "ped-9", numero: "PED-000009", fecha: "2026-12-12", envios: 1, origenes: ["Bodega"], conIsv: true }])
  })

  it("el detalle y la bandeja: cuentas en números, envíos con sus productos", async () => {
    montar({
      detalle_de_consolidado: () => ({ data: DETALLE, error: null }),
      bandeja_de_consolidados: () => ({ data: [{ ...DETALLE, total: "2500.00", cobrado: "800.00", saldo: "1700.00" }], error: null }),
    })

    const d = await traerDetalleDeConsolidado("pco-1")

    expect(d.cuentas).toMatchObject({ total: 2500, cobrado: 800, saldo: 1700, formaPago: "credito", vencimientoSugerido: "2031-02-28" })
    expect(d.lista[0]).toMatchObject({ numero: "PED-000002", origen: "Store", activo: true, productos: [{ nombre: "Audífonos", cantidad: 4, precio: 250 }] })
    expect(d).toMatchObject({ puedeFacturar: true, puedeCerrar: true, puedeCancelar: true, completo: true })

    const [fila] = await traerBandejaDeConsolidados("todos")

    expect(fila).toMatchObject({ numero: "PCO-000001", total: 2500, saldo: 1700, origenes: ["Bodega", "Store"] })
  })

  it("facturar, cerrar, cancelar y anular llaman a su función con lo mínimo", async () => {
    const llamadas = montar({
      facturar_consolidado: () => ({ data: { ...DETALLE, estado: "facturado", ya_facturado: false }, error: null }),
      cerrar_consolidado: () => ({ data: { ...DETALLE, estado: "cerrado" }, error: null }),
      cancelar_consolidado: () => ({ data: { ...DETALLE, estado: "cancelado" }, error: null }),
      anular_factura_de_consolidado: () => ({ data: { estado: "anulada" }, error: null }),
    })

    expect(await facturarConsolidado("pco-1", "2031-02-28")).toMatchObject({ estado: "facturado", yaFacturado: false })
    await cerrarConsolidado("pco-1")
    await cancelarConsolidado("pco-1", "El cliente ya no lo quiere", "clave-4")
    await anularFacturaDeConsolidado("venta-1", { motivo: "El cliente devolvió todo", clave: "anular-venta-1" })

    expect(llamadas).toEqual([
      ["facturar_consolidado", { p_consolidado: "pco-1", p_fecha_vencimiento: "2031-02-28" }],
      ["cerrar_consolidado", { p_consolidado: "pco-1" }],
      ["cancelar_consolidado", { p_consolidado: "pco-1", p_motivo: "El cliente ya no lo quiere", p_envios: [], p_clave_idempotencia: "clave-4" }],
      ["anular_factura_de_consolidado", { p_venta_id: "venta-1", p_motivo: "El cliente devolvió todo", p_clave_idempotencia: "anular-venta-1" }],
    ])
  })

  it("los rechazos de la base llegan con su mensaje y su motivo", async () => {
    montar({
      facturar_consolidado: () => ({ data: null, error: { code: "PC006", message: "El envío PED-000001 está por resolver" } }),
      entregar_envio: () => ({ data: null, error: { code: "PC004", message: "El pedido consolidado PCO-000001 está cerrado" } }),
    })

    await expect(facturarConsolidado("pco-1")).rejects.toMatchObject({ motivo: "envio-por-resolver", message: "El envío PED-000001 está por resolver" })
    await expect(entregarPedido({ ...PEDIDO, consolidadoId: "pco-1" }, "k")).rejects.toMatchObject({ motivo: "estado-no-permite", codigo: "PC004" })
  })

  it("el CAI vencido (FS002) llega con su mensaje al facturar el consolidado", async () => {
    montar({ facturar_consolidado: () => ({ data: null, error: { code: "FS002", message: "El CAI venció el 30/04/2027" } }) })

    await expect(facturarConsolidado("pco-1")).rejects.toMatchObject({ motivo: "cai-vencido", codigo: "FS002", message: "El CAI venció el 30/04/2027" })
  })
})
