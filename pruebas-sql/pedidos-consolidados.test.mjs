/*
  0061 contra PostgreSQL de verdad: pedidos consolidados. Bodega manda 5
  cargadores (200) y 3 cables (100) = L 1,300; Store manda 4 audífonos (250)
  y 2 vidrios (100) = L 1,200; Ruta Gira 1 emite UNA factura de L 2,500.
  Sin ISV salvo donde se dice. Cada caso arma su propia empresa.
*/

import { randomUUID } from "node:crypto"
import { describe, it, expect } from "vitest"

import { enDosSesiones } from "./arnes.mjs"
import { usarBaseDePrueba, num, falla } from "./ayudantes.mjs"
import { crearEmpresa, crearCliente, crearVendedor, deudaDe, contar } from "./fixtures.mjs"

let base
let db

const { como, fila } = usarBaseDePrueba((levantada) => {
  base = levantada
  db = levantada.admin
})

async function escenario({ tasaIsv = 0, emiteFiscal = false } = {}) {
  const admin = await crearEmpresa(db, `Lunacell PCO ${randomUUID().slice(0, 6)}`)
  const { empresa } = admin

  await db.query("update empresas set tasa_isv = $2, tasa_cargo_tarjeta = 1.7, tasa_cargo_enlace = 1.7 where id = $1", [empresa, tasaIsv])
  await db.query("update usuarios set ubicacion_id = null where id = $1", [admin.usuario])

  const ubicacion = async (nombre, tipo) =>
    (await db.query("insert into ubicaciones (empresa_id, nombre, tipo) values ($1, $2, $3) returning id", [empresa, nombre, tipo])).rows[0].id

  const bodega = await ubicacion("Bodega", "bodega")
  const store = await ubicacion("Store", "tienda")
  const ruta = await ubicacion("Ruta Gira 1", "camion")
  const otra = await ubicacion("Camión 02", "camion")

  if (emiteFiscal) {
    await db.query("update ubicaciones set emite_fiscal = true where id = $1", [ruta])
  }

  const producto = async (nombre, precio, costo) =>
    (
      await db.query("insert into productos (empresa_id, codigo, nombre, precio, costo) values ($1, $2, $3, $4, $5) returning id", [
        empresa,
        `${nombre.slice(0, 3)}-${randomUUID().slice(0, 8)}`,
        nombre,
        precio,
        costo,
      ])
    ).rows[0].id

  const cargador = await producto("Cargador", 200, 80)
  const cable = await producto("Cable", 100, 30)
  const audifono = await producto("Audífonos", 250, 90)
  const vidrio = await producto("Vidrio", 100, 20)

  for (const [u, p, c] of [
    [bodega, cargador, 50],
    [bodega, cable, 50],
    [store, audifono, 50],
    [store, vidrio, 50],
    [store, cargador, 50],
  ]) {
    await db.query("insert into inventario_ubicacion (empresa_id, ubicacion_id, producto_id, cantidad) values ($1, $2, $3, $4)", [empresa, u, p, c])
  }

  const cliente = await crearCliente(db, empresa, "Cliente PCO")
  const otroCliente = await crearCliente(db, empresa, "Otro cliente")
  const vendedor = (u, permisos) => crearVendedor(db, { empresa, ubicacion: u, permisos })

  return {
    admin,
    empresa,
    bodega,
    store,
    ruta,
    otra,
    cargador,
    cable,
    audifono,
    vidrio,
    cliente,
    otroCliente,
    enBodega: await vendedor(bodega, ["pos", "orders-resolve"]),
    enStore: await vendedor(store, ["pos"]),
    enRuta: await vendedor(ruta, ["pos", "orders-cancel", "sales-history", "sales-void", "sales-return"]),
    enOtra: await vendedor(otra, ["pos"]),
    sinPos: await vendedor(ruta, ["sales-history"]),
  }
}

const efectivo = (monto) => ({ medio: "efectivo", monto, referencia: "" })
const tarjeta = (monto) => ({ medio: "tarjeta", monto, referencia: "AUT-1", tasa: 1.7, cargo: Math.round(monto * 1.7) / 100 })

const itemsBodega = (e) => [
  { producto_id: e.cargador, cantidad: 5 },
  { producto_id: e.cable, cantidad: 3 },
]
const itemsStore = (e) => [
  { producto_id: e.audifono, cantidad: 4 },
  { producto_id: e.vidrio, cantidad: 2 },
]

// Un envío individual de siempre.
const entregar = (quien, e, { items, forma = "contado", cobros = [], vence = null, isv = true, destino = e.ruta, cliente = e.cliente, clave = randomUUID() }) =>
  fila(
    quien.authId,
    `select public.entregar_pedido(p_destino => $1, p_cliente_id => $2, p_items => $3::jsonb, p_forma_pago => $4,
       p_cobros => $5::jsonb, p_con_isv => $6, p_fecha_vencimiento => $7, p_clave_idempotencia => $8) as r`,
    [destino, cliente, JSON.stringify(items), forma, JSON.stringify(cobros), isv, vence, clave]
  )

// Un envío que se agrega a un pedido existente (consolidado o individual).
const enviar = (quien, e, { items, forma = "contado", cobros = [], vence = null, isv = true, destino = e.ruta, cliente = e.cliente, consolidado = null, base: pedidoBase = null, clave = randomUUID() }) =>
  fila(
    quien.authId,
    `select public.entregar_envio(p_destino => $1, p_cliente_id => $2, p_items => $3::jsonb, p_forma_pago => $4,
       p_cobros => $5::jsonb, p_con_isv => $6, p_fecha_vencimiento => $7, p_clave_idempotencia => $8,
       p_consolidado => $9, p_pedido_base => $10) as r`,
    [destino, cliente, JSON.stringify(items), forma, JSON.stringify(cobros), isv, vence, clave, consolidado, pedidoBase]
  )

const facturar = (quien, consolidado, vence = null) => fila(quien.authId, "select public.facturar_consolidado($1, $2) as r", [consolidado, vence])
const detalle = (quien, consolidado) => fila(quien.authId, "select public.detalle_de_consolidado($1) as r", [consolidado])
const existencia = async (u, p) =>
  num((await db.query("select cantidad from inventario_ubicacion where ubicacion_id = $1 and producto_id = $2", [u, p])).rows[0]?.cantidad ?? 0)
const fotoInventario = async (e) => ({
  bodegaCargador: await existencia(e.bodega, e.cargador),
  bodegaCable: await existencia(e.bodega, e.cable),
  storeAudifono: await existencia(e.store, e.audifono),
  storeVidrio: await existencia(e.store, e.vidrio),
  storeCargador: await existencia(e.store, e.cargador),
  rutaCargador: await existencia(e.ruta, e.cargador),
  movimientos: Number((await db.query("select count(*) from movimientos_inventario where empresa_id = $1", [e.empresa])).rows[0].count),
})
const laVenta = async (id) => (await db.query("select * from ventas where id = $1", [id])).rows[0]
const elPedido = async (id) => (await db.query("select * from pedidos_ubicacion where id = $1", [id])).rows[0]
const elConsolidado = async (id) => (await db.query("select * from pedidos_consolidados where id = $1", [id])).rows[0]

// Bodega a crédito con prima 500 y Store a crédito con prima 300: el caso del propietario.
async function casoDelPropietario(e, { primaBodega = 500, primaStore = 300, formaBodega = "credito", formaStore = "credito" } = {}) {
  const b = await entregar(e.enBodega, e, {
    items: itemsBodega(e),
    forma: formaBodega,
    cobros: [efectivo(formaBodega === "contado" ? 1300 : primaBodega)],
    vence: formaBodega === "credito" ? "2031-03-31" : null,
  })
  const s = await enviar(e.enStore, e, {
    items: itemsStore(e),
    forma: formaStore,
    cobros: [efectivo(formaStore === "contado" ? 1200 : primaStore)],
    vence: formaStore === "credito" ? "2031-02-28" : null,
    base: b.pedido_id,
  })

  return { b, s, consolidado: s.consolidado_id }
}

describe("una factura para varios envíos", () => {
  /*
    0065: la factura fiscal del consolidado. Hasta la 0065 fallaba siempre con
    42883: facturar_consolidado corre con search_path vacío y numero_de_factura
    llamaba a solo_digitos sin esquema.
  */
  const conCaiVigente = (e, { proximo = 777, hasta = "0000010100001500" } = {}) =>
    db.query(
      `update empresas set cai = 'AAAAAA-BBBBBB-CCCCCC-DDDDDD-EEEEEE-00', rtn = '99999999999999',
         establecimiento = '000', punto_emision = '001', tipo_documento = '01',
         rango_desde = 10100000001, rango_hasta = $2::bigint,
         fecha_limite_emision = (now() at time zone 'America/Tegucigalpa')::date + 365,
         proximo_correlativo_factura = $3 where id = $1`,
      [e.empresa, hasta, proximo]
    )
  const contadorFiscal = async (e) =>
    num((await db.query("select proximo_correlativo_factura from empresas where id = $1", [e.empresa])).rows[0].proximo_correlativo_factura)
  const dosEnvios = async (e) => {
    const b = await entregar(e.enBodega, e, { items: itemsBodega(e), cobros: [efectivo(1300)] })
    return enviar(e.enStore, e, { items: itemsStore(e), cobros: [efectivo(1200)], base: b.pedido_id })
  }

  it("0a. hacia una ubicación fiscal emite la 000-001-01-00000777 con su CAI, rango y fecha límite; refacturar no gasta otro número", async () => {
    const e = await escenario({ emiteFiscal: true })
    await conCaiVigente(e)
    const s = await dosEnvios(e)

    const f = await facturar(e.enRuta, s.consolidado_id)
    const venta = await laVenta(f.venta_id)
    const limite = (await db.query("select fecha_limite_emision::text as d from empresas where id = $1", [e.empresa])).rows[0].d

    expect(f).toMatchObject({ estado: "facturado", ya_facturado: false })
    expect(venta).toMatchObject({
      numero_factura: "000-001-01-00000777",
      es_fiscal: true,
      cai_emision: "AAAAAA-BBBBBB-CCCCCC-DDDDDD-EEEEEE-00",
    })
    expect([num(venta.correlativo), num(venta.rango_desde_emision), num(venta.rango_hasta_emision)]).toEqual([777, 10100000001, 10100001500])
    expect(venta.fecha_limite_emision_emision.toISOString().slice(0, 10)).toBe(limite)
    expect(await contadorFiscal(e)).toBe(778)

    const otraVez = await facturar(e.enRuta, s.consolidado_id)

    expect(otraVez).toMatchObject({ venta_id: f.venta_id, ya_facturado: true })
    expect(await contar(db, "ventas", "empresa_id = $1", [e.empresa])).toBe(1)
    expect(await contadorFiscal(e)).toBe(778)
  })

  it("0b. fuera del rango rechaza con FS001 sin gastar número y el consolidado sigue abierto", async () => {
    const e = await escenario({ emiteFiscal: true })
    await conCaiVigente(e, { proximo: 1501 })
    const s = await dosEnvios(e)

    expect((await falla(facturar(e.enRuta, s.consolidado_id))).code).toBe("FS001")
    expect(await contadorFiscal(e)).toBe(1501)
    expect(await contar(db, "ventas", "empresa_id = $1", [e.empresa])).toBe(0)
    expect((await elConsolidado(s.consolidado_id)).estado).toBe("abierto")
  })

  it("0c. hacia una ubicación no fiscal sigue saliendo un documento interno VTA-", async () => {
    const e = await escenario()
    await conCaiVigente(e)
    const s = await dosEnvios(e)

    const venta = await laVenta((await facturar(e.enRuta, s.consolidado_id)).venta_id)

    expect(venta.es_fiscal).toBe(false)
    expect(venta.numero_factura).toMatch(/^VTA-\d+$/)
    expect(await contadorFiscal(e)).toBe(777)
  })

  // 0065: con el CAI vencido el consolidado no se factura y sigue abierto.
  it("0. en un destino fiscal con el CAI vencido rechaza con FS002, sin gastar número ni dejar venta", async () => {
    const e = await escenario({ emiteFiscal: true })

    await db.query(
      `update empresas set cai = 'CAI-PRUEBA', rango_desde = 1, rango_hasta = 100,
         fecha_limite_emision = (now() at time zone 'America/Tegucigalpa')::date - 1,
         proximo_correlativo_factura = 40 where id = $1`,
      [e.empresa]
    )

    const b = await entregar(e.enBodega, e, { items: itemsBodega(e), cobros: [efectivo(1300)] })
    const s = await enviar(e.enStore, e, { items: itemsStore(e), cobros: [efectivo(1200)], base: b.pedido_id })

    expect((await falla(facturar(e.enRuta, s.consolidado_id))).code).toBe("FS002")
    expect(num((await db.query("select proximo_correlativo_factura from empresas where id = $1", [e.empresa])).rows[0].proximo_correlativo_factura)).toBe(40)
    expect(await contar(db, "ventas", "empresa_id = $1", [e.empresa])).toBe(0)
    expect((await elConsolidado(s.consolidado_id)).estado).toBe("abierto")
  })

  it("1. Bodega + Store → Ruta Gira 1: una factura de L 2,500, 800 cobrado y 1,700 pendiente; el inventario solo se mueve al entregar", async () => {
    const e = await escenario()
    const antes = await fotoInventario(e)
    const { b, s, consolidado } = await casoDelPropietario(e)

    expect(s.consolidado).toMatch(/^PCO-\d{6}$/)
    expect(s.repetido).toBe(false)

    const entregado = await fotoInventario(e)

    expect(entregado).toMatchObject({
      bodegaCargador: antes.bodegaCargador - 5,
      bodegaCable: antes.bodegaCable - 3,
      storeAudifono: antes.storeAudifono - 4,
      storeVidrio: antes.storeVidrio - 2,
      storeCargador: antes.storeCargador,
      rutaCargador: 0,
      movimientos: antes.movimientos + 4,
    })

    const previo = await detalle(e.enRuta, consolidado)

    expect(previo).toMatchObject({ completo: true, estado: "abierto", envios: 2, puede_facturar: true })
    expect(previo.cuentas).toMatchObject({ forma_pago: "credito", vencimiento_sugerido: "2031-02-28" })
    expect([num(previo.cuentas.total), num(previo.cuentas.cobrado), num(previo.cuentas.saldo)]).toEqual([2500, 800, 1700])

    const f = await facturar(e.enRuta, consolidado, "2031-02-28")

    expect(f).toMatchObject({ estado: "facturado", ya_facturado: false })
    expect(await fotoInventario(e)).toEqual(entregado)

    const venta = await laVenta(f.venta_id)

    expect(venta).toMatchObject({ forma_pago: "credito", estado: "pendiente", consolidado_id: consolidado, pedido_id: null, ubicacion_id: e.ruta })
    expect([num(venta.subtotal), num(venta.isv), num(venta.total), num(venta.cargo_por_medio)]).toEqual([2500, 0, 2500, 0])
    expect(venta.fecha_vencimiento.toISOString().slice(0, 10)).toBe("2031-02-28")

    const renglones = (await db.query("select producto_id, pedido_id, cantidad, precio from detalle_venta where venta_id = $1 order by pedido_id, producto_id", [f.venta_id])).rows

    expect(renglones).toHaveLength(4)
    expect(renglones.reduce((t, r) => t + r.cantidad, 0)).toBe(14)
    expect(new Set(renglones.map((r) => r.pedido_id))).toEqual(new Set([b.pedido_id, s.pedido_id]))

    expect(await contar(db, "ventas", "consolidado_id = $1", [consolidado])).toBe(1)
    expect((await elPedido(b.pedido_id)).venta_id).toBe(f.venta_id)
    expect((await elPedido(s.pedido_id)).venta_id).toBe(f.venta_id)
    expect(await deudaDe(db, e.cliente)).toBe(1700)

    const abonos = (await db.query("select a.monto, g.pedido_id, g.ubicacion_id from abonos a join pagos g on g.id = a.pago_id where a.venta_id = $1 order by a.monto desc", [f.venta_id])).rows

    expect(abonos.map((a) => [num(a.monto), a.pedido_id, a.ubicacion_id])).toEqual([
      [500, b.pedido_id, e.bodega],
      [300, s.pedido_id, e.store],
    ])

    const dinero = (await db.query("select public.dinero_de_la_venta($1) as r", [f.venta_id])).rows[0].r

    expect([num(dinero.total), num(dinero.pagado), num(dinero.saldo)]).toEqual([2500, 800, 1700])
    expect(dinero.medios).toEqual([{ medio: "efectivo", cobrado: 800, reembolsado: 0 }])

    // La liquidación sigue por envío: Bodega debe 500 y Store 300 a Ruta Gira 1.
    const control = await fila(e.admin.authId, "select public.control_de_liquidaciones() as r")
    const deudas = control.pedidos.filter((p) => [b.pedido_id, s.pedido_id].includes(p.pedido_id)).map((p) => [p.origen, num(p.efectivo)])

    expect(deudas.sort()).toEqual([
      ["Bodega", 500],
      ["Store", 300],
    ])

    // Facturar otra vez no hace otra factura.
    expect(await facturar(e.enRuta, consolidado, "2031-02-28")).toMatchObject({ ya_facturado: true, venta_id: f.venta_id })
    expect(await contar(db, "ventas", "empresa_id = $1", [e.empresa])).toBe(1)
  })

  it("2. todo al contado: factura de contado pagada con la suma de los cargos y sin abonos", async () => {
    const e = await escenario()
    const b = await entregar(e.enBodega, e, { items: itemsBodega(e), cobros: [efectivo(1000), tarjeta(300)] })
    const s = await enviar(e.enStore, e, { items: itemsStore(e), cobros: [tarjeta(1200)], base: b.pedido_id })
    const f = await facturar(e.enRuta, s.consolidado_id)
    const venta = await laVenta(f.venta_id)

    expect(venta).toMatchObject({ forma_pago: "contado", estado: "pagada", fecha_vencimiento: null })
    expect([num(venta.total), num(venta.cargo_por_medio), num(venta.tasa_cargo)]).toEqual([2500, 5.1 + 20.4, 1.7])
    expect(await contar(db, "abonos", "venta_id = $1", [f.venta_id])).toBe(0)
    expect(await deudaDe(db, e.cliente)).toBe(0)

    const caja = await fila(e.admin.authId, "select public.caja_de_pedidos_del_dia(now() - interval '1 day', now() + interval '1 day', null) as r")

    expect(caja.facturas).toHaveLength(1)
    expect(caja.facturas[0]).toMatchObject({ venta_id: f.venta_id, cobrado_en: "Bodega, Store" })
    expect(caja.facturas[0].pedido).toBe(`${b.numero}, ${s.numero}`)

    const medios = await fila(e.admin.authId, "select public.reporte_medios_de_caja_base(null, null) as r")

    expect(medios.por_venta[f.venta_id].map((m) => m.medio).sort()).toEqual(["efectivo", "tarjeta", "tarjeta"])

    // Una versión anterior que la anule como venta de contado se detiene igual que con una factura de pedido (AV007)…
    expect((await falla(fila(e.enRuta.authId, "select public.anular_venta($1, $2, 'reembolso_pendiente', $3) as r", [f.venta_id, "Prueba de versión anterior", randomUUID()]))).code).toBe("AV007")

    // …y, si llegara a registrarla, el disparador de la 0061 la rechaza pidiendo actualizar.
    const anterior = await falla(
      db.query(
        `insert into anulaciones_venta (empresa_id, venta_id, numero_documento, estado_anterior, forma_pago, total, ubicacion_venta,
                                        usuario_id, usuario_nombre, usuario_rol, motivo, tratamiento_dinero)
         select v.empresa_id, v.id, v.numero_factura, v.estado, v.forma_pago, v.total, v.ubicacion_id,
                v.usuario_id, 'x', 'vendedor', 'Prueba de versión anterior', 'reembolso_pendiente'
           from ventas v where v.id = $1`,
        [f.venta_id]
      )
    )

    expect(anterior).toMatchObject({ code: "PC009" })
    expect(anterior.message).toMatch(/actualiza la aplicación/)
    expect((await laVenta(f.venta_id)).estado).toBe("pagada")
  })

  it("3. contado + crédito: factura a crédito y lo pagado al contado entra como abono, sin cobrarse dos veces", async () => {
    const e = await escenario()
    const { b, s, consolidado } = await casoDelPropietario(e, { formaBodega: "contado", primaStore: 300 })
    const f = await facturar(e.enRuta, consolidado, "2031-02-01")
    const venta = await laVenta(f.venta_id)

    expect(venta).toMatchObject({ forma_pago: "credito", estado: "pendiente" })
    expect(await deudaDe(db, e.cliente)).toBe(900)

    const pagos = (await db.query("select pedido_id, monto from pagos where pedido_id = any($1) order by monto desc", [[b.pedido_id, s.pedido_id]])).rows

    expect(pagos.map((p) => [p.pedido_id, num(p.monto)])).toEqual([
      [b.pedido_id, 1300],
      [s.pedido_id, 300],
    ])

    const caja = await fila(e.admin.authId, "select public.caja_de_pedidos_del_dia(now() - interval '1 day', now() + interval '1 day', null) as r")

    expect(caja.facturas).toHaveLength(0)
    expect(caja.primas.map((p) => num(p.monto)).sort((x, y) => x - y)).toEqual([300, 1300])
    expect(caja.cobros.map((c) => num(c.monto)).sort((x, y) => x - y)).toEqual([300, 1300])
  })

  it("4. el vencimiento lo confirma el destino y no se extiende", async () => {
    const e = await escenario()
    const { consolidado } = await casoDelPropietario(e)

    expect((await falla(facturar(e.enRuta, consolidado))).code).toBe("PC007")
    expect((await falla(facturar(e.enRuta, consolidado, "2031-03-31"))).code).toBe("PC007")
    expect((await falla(facturar(e.enRuta, consolidado, "2020-01-01"))).code).toBe("PC007")
    expect(await contar(db, "ventas", "empresa_id = $1", [e.empresa])).toBe(0)

    const f = await facturar(e.enRuta, consolidado, "2031-01-15")

    expect((await laVenta(f.venta_id)).fecha_vencimiento.toISOString().slice(0, 10)).toBe("2031-01-15")
  })

  it("5. con ISV: la factura suma los ISV congelados; ISV distinto no se combina", async () => {
    const e = await escenario({ tasaIsv: 15 })
    const b = await entregar(e.enBodega, e, { items: itemsBodega(e), cobros: [efectivo(1495)] })
    const s = await enviar(e.enStore, e, { items: itemsStore(e), cobros: [efectivo(1380)], base: b.pedido_id })
    const f = await facturar(e.enRuta, s.consolidado_id)
    const venta = await laVenta(f.venta_id)

    expect([num(venta.subtotal), num(venta.isv), num(venta.total), num(venta.tasa_isv)]).toEqual([2500, 375, 2875, 15])

    const sinIsv = await entregar(e.enBodega, e, { items: [{ producto_id: e.cable, cantidad: 1 }], cobros: [efectivo(100)], isv: false })
    const antes = await fotoInventario(e)
    const error = await falla(enviar(e.enStore, e, { items: [{ producto_id: e.vidrio, cantidad: 1 }], cobros: [efectivo(115)], base: sinIsv.pedido_id }))

    expect(error.code).toBe("PC003")
    expect(await fotoInventario(e)).toEqual(antes)
  })

  it("6. el mismo origen varias veces y varios consolidados abiertos del mismo cliente", async () => {
    const e = await escenario()
    const uno = await entregar(e.enBodega, e, { items: [{ producto_id: e.cable, cantidad: 1 }], cobros: [efectivo(100)] })
    const dos = await enviar(e.enBodega, e, { items: [{ producto_id: e.cable, cantidad: 2 }], cobros: [efectivo(200)], base: uno.pedido_id })
    const tres = await enviar(e.enBodega, e, { items: [{ producto_id: e.cargador, cantidad: 1 }], cobros: [efectivo(200)], consolidado: dos.consolidado_id })
    const otro = await entregar(e.enStore, e, { items: [{ producto_id: e.vidrio, cantidad: 1 }], cobros: [efectivo(100)] })
    const cuatro = await enviar(e.enStore, e, { items: [{ producto_id: e.vidrio, cantidad: 1 }], cobros: [efectivo(100)], base: otro.pedido_id })

    expect(tres.consolidado_id).toBe(dos.consolidado_id)
    expect(cuatro.consolidado_id).not.toBe(dos.consolidado_id)

    const lista = await fila(e.enStore.authId, "select public.consolidados_abiertos($1, $2) as r", [e.ruta, e.cliente])

    expect(lista.consolidados).toHaveLength(2)
    expect(lista.consolidados.find((c) => c.consolidado_id === dos.consolidado_id)).toMatchObject({ envios: 3, origenes: ["Bodega"] })
    expect(Object.keys(lista.consolidados[0]).sort()).toEqual(["con_isv", "consolidado_id", "creado_en", "envios", "numero", "origenes"])
    expect(lista.pedidos).toHaveLength(0)

    const f = await facturar(e.enRuta, dos.consolidado_id)

    expect(num((await laVenta(f.venta_id)).total)).toBe(500)
  })

  it("7. incompatibles: otro cliente, otro destino, cerrado o facturado; nada queda entregado", async () => {
    const e = await escenario()
    const { consolidado } = await casoDelPropietario(e)
    const antes = await fotoInventario(e)
    const items = [{ producto_id: e.cable, cantidad: 1 }]

    expect((await falla(enviar(e.enBodega, e, { items, cobros: [efectivo(100)], cliente: e.otroCliente, consolidado }))).code).toBe("PC003")
    expect((await falla(enviar(e.enBodega, e, { items, cobros: [efectivo(100)], destino: e.otra, consolidado }))).code).toBe("PC003")

    await fila(e.enRuta.authId, "select public.cerrar_consolidado($1) as r", [consolidado])
    expect((await falla(enviar(e.enBodega, e, { items, cobros: [efectivo(100)], consolidado }))).code).toBe("PC004")
    expect(await fotoInventario(e)).toEqual(antes)
    expect((await elConsolidado(consolidado)).estado).toBe("cerrado")

    // Cerrar no factura; cerrado se factura.
    expect(await contar(db, "ventas", "empresa_id = $1", [e.empresa])).toBe(0)
    await facturar(e.enRuta, consolidado, "2031-02-28")
    expect((await falla(enviar(e.enBodega, e, { items, cobros: [efectivo(100)], consolidado }))).code).toBe("PC004")
    expect((await falla(fila(e.enRuta.authId, "select public.cerrar_consolidado($1) as r", [consolidado]))).code).toBe("PC004")
  })

  it("8. un envío por resolver bloquea la factura; reenviado a otro destino sale del consolidado y deja historia", async () => {
    const e = await escenario()
    const { b, s, consolidado } = await casoDelPropietario(e)

    await fila(e.enRuta.authId, "select public.rechazar_pedido($1, $2, $3) as r", [b.pedido_id, "No lo pidió esta ruta", randomUUID()])
    expect((await falla(facturar(e.enRuta, consolidado, "2031-02-28"))).code).toBe("PC006")

    await fila(e.enBodega.authId, "select public.resolver_pedido($1, 'reenviar', $2, '', $3) as r", [b.pedido_id, e.otra, randomUUID()])

    const envios = (await db.query("select pedido_id, activo, motivo_retiro from envios_de_consolidado where consolidado_id = $1 order by activo, agregado_en", [consolidado])).rows

    expect(envios).toEqual([
      { pedido_id: b.pedido_id, activo: false, motivo_retiro: "reenviado" },
      { pedido_id: s.pedido_id, activo: true, motivo_retiro: null },
    ])

    const f = await facturar(e.enRuta, consolidado, "2031-02-28")

    expect(num((await laVenta(f.venta_id)).total)).toBe(1200)
    expect((await elPedido(b.pedido_id)).estado).toBe("pendiente")
  })

  it("9. cancelar un envío lo saca; cancelar todo cancela cada envío con su mecanismo y el consolidado", async () => {
    const e = await escenario()
    const { b, s, consolidado } = await casoDelPropietario(e)
    const motivo = "El cliente ya no lo quiere"

    await fila(e.enRuta.authId, "select public.cancelar_pedido($1, $2, null, '[]'::jsonb, $3) as r", [b.pedido_id, motivo, randomUUID()])
    expect((await elConsolidado(consolidado)).estado).toBe("abierto")

    const r = await fila(e.enRuta.authId, "select public.cancelar_consolidado($1, $2, '[]'::jsonb, $3) as r", [consolidado, motivo, randomUUID()])

    expect(r.estado).toBe("cancelado")
    expect((await elPedido(s.pedido_id)).estado).toBe("cancelado")
    expect(await contar(db, "cancelaciones_de_pedido", "pedido_id = any($1)", [[b.pedido_id, s.pedido_id]])).toBe(2)
    expect(await contar(db, "envios_de_consolidado", "consolidado_id = $1", [consolidado])).toBe(2)
    expect((await falla(facturar(e.enRuta, consolidado))).code).toBe("PC004")
  })

  it("10. una versión anterior no factura un envío consolidado ni anula la consolidada como venta normal", async () => {
    const e = await escenario()
    const { b, consolidado } = await casoDelPropietario(e)
    const error = await falla(fila(e.enRuta.authId, "select public.facturar_pedido($1) as r", [b.pedido_id]))

    expect(error).toMatchObject({ code: "PC009" })
    expect(error.message).toMatch(/actualiza la aplicación/)
    expect(await contar(db, "ventas", "empresa_id = $1", [e.empresa])).toBe(0)

    const f = await facturar(e.enRuta, consolidado, "2031-02-28")

    // A crédito con abonos, la anulación normal ya se detiene antes (AV005); sin abonos la detiene PC009 (prueba 2).
    expect((await falla(fila(e.enRuta.authId, "select public.anular_venta($1, $2, null, $3) as r", [f.venta_id, "Prueba de versión anterior", randomUUID()]))).code).toBe("AV005")
    expect((await falla(fila(e.enRuta.authId, "select public.anular_factura_de_pedido($1, $2, $3) as r", [f.venta_id, "Prueba de versión anterior", randomUUID()]))).code).toBe("AV002")
    expect((await laVenta(f.venta_id)).estado).toBe("pendiente")

    // La unicidad sustituida sigue protegiendo: otra factura no se le pega a un pedido.
    const suelto = await entregar(e.enBodega, e, { items: [{ producto_id: e.cable, cantidad: 1 }], cobros: [efectivo(100)] })

    expect((await falla(db.query("update pedidos_ubicacion set estado = 'facturado', venta_id = $2, facturado_en = now(), facturado_por_nombre = 'x' where id = $1", [suelto.pedido_id, f.venta_id]))).code).toBe("23505")
  })

  it("11. anular la factura consolidada: la factura anulada, cada envío cancelado con su dinero por devolver y el consolidado cancelado", async () => {
    const e = await escenario()
    const { b, s, consolidado } = await casoDelPropietario(e)
    const f = await facturar(e.enRuta, consolidado, "2031-02-28")
    const r = await fila(e.enRuta.authId, "select public.anular_factura_de_consolidado($1, $2, $3) as r", [f.venta_id, "El cliente devolvió todo el pedido", randomUUID()])

    expect(r).toMatchObject({ estado: "anulada", consolidado_id: consolidado })
    expect(num(r.dinero_por_devolver)).toBe(800)
    expect(num(r.saldo_cancelado)).toBe(1700)
    expect((await laVenta(f.venta_id)).estado).toBe("anulada")
    expect((await elPedido(b.pedido_id)).estado).toBe("cancelado")
    expect((await elPedido(s.pedido_id)).estado).toBe("cancelado")
    expect((await elConsolidado(consolidado)).estado).toBe("cancelado")
    expect(await deudaDe(db, e.cliente)).toBe(0)
  })

  it("12. devolución: el producto que viene de dos envíos pide el envío y se valora a su precio exacto, sin promedio", async () => {
    const e = await escenario()
    const b = await entregar(e.enBodega, e, { items: [{ producto_id: e.cargador, cantidad: 2 }], cobros: [efectivo(400)] })
    const s = await enviar(e.enStore, e, {
      items: [{ producto_id: e.cargador, cantidad: 2, precio_negociado: 150, motivo_negociacion: "cliente_frecuente" }],
      cobros: [efectivo(300)],
      base: b.pedido_id,
    })
    const f = await facturar(e.enRuta, s.consolidado_id)
    const devolver = (productos) =>
      fila(e.enRuta.authId, "select public.registrar_devolucion_de_venta($1, $2, $3::jsonb, null, $4) as r", [f.venta_id, "Producto con falla", JSON.stringify(productos), randomUUID()])

    const info = await fila(e.enRuta.authId, "select public.devolucion_de_venta($1) as r", [f.venta_id])

    expect(info.productos.map((p) => [p.pedido_id, num(p.valor_unitario)]).sort()).toEqual(
      [
        [b.pedido_id, 200],
        [s.pedido_id, 150],
      ].sort()
    )

    expect((await falla(devolver([{ producto_id: e.cargador, cantidad: 1, condicion: "buen_estado" }]))).code).toBe("DV007")

    const antes = await existencia(e.ruta, e.cargador)
    const r = await devolver([{ producto_id: e.cargador, pedido_id: s.pedido_id, cantidad: 1, condicion: "buen_estado" }])

    expect(num(r.valor)).toBe(150)
    expect(await existencia(e.ruta, e.cargador)).toBe(antes + 1)
    expect(await existencia(e.store, e.cargador)).toBe(48)

    // Del renglón de Store queda 1: devolver 2 de ahí no se puede.
    expect((await falla(devolver([{ producto_id: e.cargador, pedido_id: s.pedido_id, cantidad: 2, condicion: "buen_estado" }]))).code).toBe("DV005")
  })

  it("13. idempotencia: la misma clave devuelve el mismo envío; con otro pedido destino, PC005", async () => {
    const e = await escenario()
    const b = await entregar(e.enBodega, e, { items: itemsBodega(e), cobros: [efectivo(1300)] })
    const clave = randomUUID()
    const primero = await enviar(e.enStore, e, { items: itemsStore(e), cobros: [efectivo(1200)], base: b.pedido_id, clave })
    const antes = await fotoInventario(e)
    const otraVez = await enviar(e.enStore, e, { items: itemsStore(e), cobros: [efectivo(1200)], base: b.pedido_id, clave })

    expect(otraVez).toMatchObject({ repetido: true, pedido_id: primero.pedido_id, consolidado_id: primero.consolidado_id })
    expect(await fotoInventario(e)).toEqual(antes)
    expect(await contar(db, "pedidos_consolidados", "empresa_id = $1", [e.empresa])).toBe(1)

    const otro = await entregar(e.enBodega, e, { items: [{ producto_id: e.cable, cantidad: 1 }], cobros: [efectivo(100)] })

    expect((await falla(enviar(e.enStore, e, { items: itemsStore(e), cobros: [efectivo(1200)], base: otro.pedido_id, clave }))).code).toBe("PC005")
  })

  it("14. concurrencia real: facturar dos veces a la vez da una sola factura", async () => {
    const e = await escenario()
    const { consolidado } = await casoDelPropietario(e)
    const sql = "select public.facturar_consolidado($1, '2031-02-28') as r"
    const r = await enDosSesiones(base, db, {
      primera: { authId: e.enRuta.authId, hacer: (c) => c.query(sql, [consolidado]) },
      segunda: { authId: e.admin.authId, hacer: (c) => c.query(sql, [consolidado]) },
    })

    expect(r.error).toBeUndefined()
    expect(r.respuesta.rows[0].r.ya_facturado).toBe(true)
    expect(await contar(db, "ventas", "consolidado_id = $1", [consolidado])).toBe(1)
  })

  it("15. concurrencia real: un envío que llega mientras se factura no entra y no descuenta inventario", async () => {
    const e = await escenario()
    const { consolidado } = await casoDelPropietario(e)
    const antes = await fotoInventario(e)
    const r = await enDosSesiones(base, db, {
      primera: { authId: e.enRuta.authId, hacer: (c) => c.query("select public.facturar_consolidado($1, '2031-02-28') as r", [consolidado]) },
      segunda: {
        authId: e.enBodega.authId,
        hacer: (c) =>
          c.query(
            `select public.entregar_envio(p_destino => $1, p_cliente_id => $2, p_items => $3::jsonb, p_forma_pago => 'contado',
               p_cobros => $4::jsonb, p_clave_idempotencia => $5, p_consolidado => $6) as r`,
            [e.ruta, e.cliente, JSON.stringify([{ producto_id: e.cable, cantidad: 1 }]), JSON.stringify([efectivo(100)]), randomUUID(), consolidado]
          ),
      },
    })

    expect(r.error?.code).toBe("PC004")
    expect(await fotoInventario(e)).toEqual(antes)
    expect(await contar(db, "envios_de_consolidado", "consolidado_id = $1", [consolidado])).toBe(2)
  })

  it("16. concurrencia real: cancelar un envío mientras se factura espera y después ya no puede", async () => {
    const e = await escenario()
    const { b, consolidado } = await casoDelPropietario(e)
    const r = await enDosSesiones(base, db, {
      primera: { authId: e.enRuta.authId, hacer: (c) => c.query("select public.facturar_consolidado($1, '2031-02-28') as r", [consolidado]) },
      segunda: {
        authId: e.enRuta.authId,
        hacer: (c) => c.query("select public.cancelar_pedido($1, 'Ya no lo quiere', null, '[]'::jsonb, $2) as r", [b.pedido_id, randomUUID()]),
      },
    })

    expect(r.error?.code).toBe("PI012")
    expect((await elPedido(b.pedido_id)).estado).toBe("facturado")
  })

  it("17. permisos y visibilidad (D3, D9)", async () => {
    const e = await escenario()
    const { consolidado } = await casoDelPropietario(e)

    expect((await falla(facturar(e.enBodega, consolidado, "2031-02-28"))).code).toBe("42501")
    expect((await falla(facturar(e.sinPos, consolidado, "2031-02-28"))).code).toBe("42501")
    expect((await falla(fila(e.enBodega.authId, "select public.cerrar_consolidado($1) as r", [consolidado]))).code).toBe("42501")

    const deStore = await detalle(e.enStore, consolidado)

    expect(deStore).toMatchObject({ completo: false, envios: 2 })
    expect(deStore.origenes.sort()).toEqual(["Bodega", "Store"])
    expect(deStore.lista).toHaveLength(1)
    expect(deStore.lista[0].origen).toBe("Store")
    expect(deStore).not.toHaveProperty("cuentas")
    expect(deStore).not.toHaveProperty("nombre_cliente")

    expect((await falla(detalle(e.enOtra, consolidado))).code).toBe("PC002")
    expect((await detalle(e.enRuta, consolidado)).lista).toHaveLength(2)

    // Nadie escribe directamente en las tablas nuevas; el origen no lee la fila.
    expect((await falla(como(e.enRuta.authId, "update pedidos_consolidados set estado = 'cerrado' where id = $1", [consolidado]))).code).toBe("42501")
    expect((await falla(como(e.enRuta.authId, "insert into envios_de_consolidado (empresa_id, consolidado_id, pedido_id, agregado_por, agregado_por_nombre) values ($1, $2, $2, $2, 'x')", [e.empresa, consolidado]))).code).toBe("42501")
    expect((await como(e.enStore.authId, "select id from pedidos_consolidados")).rows).toHaveLength(0)
    expect((await como(e.enRuta.authId, "select id from pedidos_consolidados")).rows).toHaveLength(1)

    const bandeja = await fila(e.enStore.authId, "select public.bandeja_de_consolidados('todos') as r")

    expect(bandeja).toHaveLength(1)
    expect(bandeja[0]).not.toHaveProperty("total")
    expect((await fila(e.enRuta.authId, "select public.bandeja_de_consolidados('abierto') as r"))[0]).toMatchObject({ completo: true, total: 2500 })
  })

  it("18. un pedido individual sigue igual, y uno pendiente se incorpora sin volver a descontar inventario", async () => {
    const e = await escenario()
    const solo = await entregar(e.enBodega, e, { items: [{ producto_id: e.cable, cantidad: 2 }], cobros: [efectivo(200)] })
    const f = await fila(e.enRuta.authId, "select public.facturar_pedido($1) as r", [solo.pedido_id])

    expect((await laVenta(f.venta_id))).toMatchObject({ pedido_id: solo.pedido_id, consolidado_id: null })

    const uno = await entregar(e.enBodega, e, { items: [{ producto_id: e.cable, cantidad: 1 }], cobros: [efectivo(100)] })
    const dos = await entregar(e.enStore, e, { items: [{ producto_id: e.vidrio, cantidad: 1 }], cobros: [efectivo(100)] })
    const antes = await fotoInventario(e)
    const r = await fila(e.enRuta.authId, "select public.incorporar_pedido_a_consolidado($1, null, $2, $3) as r", [dos.pedido_id, uno.pedido_id, randomUUID()])

    expect(r.consolidado).toMatch(/^PCO-/)
    expect(await fotoInventario(e)).toEqual(antes)
    expect((await falla(fila(e.enOtra.authId, "select public.incorporar_pedido_a_consolidado($1, null, $2, $3) as r", [dos.pedido_id, uno.pedido_id, randomUUID()]))).code).toMatch(/42501|PC008/)
  })
  it("19. los reportes de caja cuentan una sola factura y cada cobro una vez, en su origen", async () => {
    const e = await escenario()
    const { consolidado } = await casoDelPropietario(e)
    const f = await facturar(e.enRuta, consolidado, "2031-02-28")
    const diario = await fila(e.admin.authId, "select public.reporte_diario_de_caja(null, null) as r")
    const medios = await fila(e.admin.authId, "select public.reporte_medios_de_caja(null, null) as r")

    const i = diario.indicadores

    // Una sola factura en el destino; los 800 cobrados al entregar quedan en cada origen, una vez.
    expect(diario.ventas.map((v) => [v.id, num(v.total), v.ubicacion, v.forma_pago])).toEqual([[f.venta_id, 2500, "Ruta Gira 1", "credito"]])
    expect([num(i.ventas_total), i.ventas_cantidad, num(i.credito_total), num(i.abonos_total), num(i.cobros_total)]).toEqual([2500, 1, 2500, 0, 800])
    expect([num(i.cobros_por_cuenta_de_otras), i.cobros_por_cuenta_de_otras_cantidad]).toEqual([800, 2])
    expect(diario.movimientos.filter((m) => m.clase === "entrega_pedido")).toHaveLength(4)

    expect(num(medios.totales.total_cobrado)).toBe(800)
    expect(medios.por_ubicacion.map((u) => [u.ubicacion, num(u.total)]).sort()).toEqual([["Bodega", 500], ["Store", 300]])
    expect(medios.cobros_de_pedidos.map((c) => [c.pedido, c.ubicacion, num(c.monto), c.factura]).sort()).toEqual([
      ["PED-000001", "Bodega", 500, diario.ventas[0].numero],
      ["PED-000002", "Store", 300, diario.ventas[0].numero],
    ])
  })
})
