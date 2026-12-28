/*
  0069 contra PostgreSQL de verdad: en la ubicación que emite factura fiscal, el
  administrador puede decidir que los precios ya incluyen el ISV. Con la propiedad
  encendida la base saca el ISV del precio en vez de sumarlo:

  - total = suma de precio final × cantidad, exacto;
  - precio de la línea = precio final ÷ (1 + tasa), a dos decimales;
  - importe gravado = suma de las líneas; ISV = total − gravado.

  Apagada (como nace), todo sigue igual. Lo que la 0069 hace sobre una base con
  operaciones está en isv-incluido-migracion.test.mjs.

  Datos ficticios: el repositorio es público y no lleva el CAI ni el RTN de la empresa.
*/

import { randomUUID } from "node:crypto"
import { describe, it, expect } from "vitest"

import { usarBaseDePrueba, num, falla } from "./ayudantes.mjs"
import { crearEmpresa, crearCliente, crearVendedor, deudaDe } from "./fixtures.mjs"

let db

const { como, fila } = usarBaseDePrueba((levantada) => {
  db = levantada.admin
})

const CAI_FICTICIO = "AAAAAA-BBBBBB-CCCCCC-DDDDDD-EEEEEE-00"
const RTN_FICTICIO = "99999999999999"

/*
  Store fiscal (tienda), Bodega y Ruta 1 con documento interno. Precios finales de
  299, 100, 150, 500, 33.33 y 0.99, con existencia en las tres.
*/
async function escenario({ tasa = 15 } = {}) {
  const admin = await crearEmpresa(db, `Lunacell ISV ${randomUUID().slice(0, 6)}`)
  const { empresa } = admin

  await db.query(
    `update empresas
        set tasa_isv = $2, tasa_cargo_tarjeta = 1.7, tasa_cargo_enlace = 1.7,
            cai = $3, rtn = $4, establecimiento = '000', punto_emision = '001', tipo_documento = '01',
            rango_desde = 10100000001, rango_hasta = 10100001500,
            fecha_limite_emision = (now() at time zone 'America/Tegucigalpa')::date + 365,
            proximo_correlativo_factura = 785, proximo_correlativo_interno = 40
      where id = $1`,
    [empresa, tasa, CAI_FICTICIO, RTN_FICTICIO]
  )
  await db.query("update usuarios set ubicacion_id = null where id = $1", [admin.usuario])

  const ubicacion = async (nombre, tipo, fiscal = false) =>
    (
      await db.query("insert into ubicaciones (empresa_id, nombre, tipo, emite_fiscal) values ($1, $2, $3, $4) returning id", [
        empresa,
        nombre,
        tipo,
        fiscal,
      ])
    ).rows[0].id

  const store = await ubicacion("Lunacell Store", "tienda", true)
  const bodega = await ubicacion("Bodega", "bodega")
  const ruta = await ubicacion("Ruta 1", "camion")

  const producto = async (nombre, precio) =>
    (
      await db.query("insert into productos (empresa_id, codigo, nombre, precio, costo) values ($1, $2, $3, $4, 10) returning id", [
        empresa,
        `ISV-${randomUUID().slice(0, 8)}`,
        nombre,
        precio,
      ])
    ).rows[0].id

  const p = {
    p299: await producto("Audífonos", 299),
    p100: await producto("Cargador", 100),
    p150: await producto("Cable", 150),
    p500: await producto("Bocina", 500),
    p3333: await producto("Vidrio", 33.33),
    p099: await producto("Sticker", 0.99),
  }

  for (const u of [store, bodega, ruta]) {
    for (const id of Object.values(p)) {
      await db.query("insert into inventario_ubicacion (empresa_id, ubicacion_id, producto_id, cantidad) values ($1, $2, $3, 100)", [empresa, u, id])
    }
  }

  const cliente = await crearCliente(db, empresa, "Cliente ISV")
  const vendedor = (u, permisos) => crearVendedor(db, { empresa, ubicacion: u, permisos })
  const contador = await vendedor(null, ["settings", "sales-history"])

  await db.query("update usuarios set rol = 'contador' where id = $1", [contador.usuario])

  return {
    admin,
    empresa,
    store,
    bodega,
    ruta,
    ...p,
    cliente,
    contador,
    enStore: await vendedor(store, ["pos", "sales-history", "sales-void", "sales-return", "regalias"]),
    enBodega: await vendedor(bodega, ["pos"]),
    enRuta: await vendedor(ruta, ["pos", "sales-history"]),
  }
}

const efectivo = (monto) => ({ medio: "efectivo", monto, referencia: "" })
const cargoDe = (monto, tasa) => Math.round((Math.round(monto * 100) * Math.round(tasa * 100)) / 10000) / 100
const tarjeta = (monto) => ({ medio: "tarjeta", monto, referencia: "AUT-1", tasa: 1.7, cargo: cargoDe(monto, 1.7) })

const renglones = (lista) => lista.map(([producto_id, cantidad, extra = {}]) => ({ producto_id, cantidad, ...extra }))

// Total con el precio final: lo que paga el cliente en la tienda.
const totalFinal = (lista, precios) => Math.round(lista.reduce((s, [id, cant, extra]) => s + Math.round((extra?.precio_negociado ?? precios[id]) * 100) * cant, 0)) / 100

const vender = (quien, e, lista, { forma = "contado", cobros, clave = randomUUID(), conIsv = true, totalVisto = null, cliente = null } = {}) =>
  fila(
    quien.authId,
    `select public.registrar_venta_con_medios(
       p_items => $1::jsonb, p_forma_pago => $2, p_cobros => $3::jsonb, p_cliente_id => $4,
       p_fecha_vencimiento => $5, p_clave_idempotencia => $6, p_con_isv => $7, p_total_visto => $8) as r`,
    [
      JSON.stringify(renglones(lista)),
      forma,
      JSON.stringify(cobros ?? (forma === "credito" ? [] : [efectivo(totalFinal(lista, preciosDe(e)))])),
      forma === "credito" ? e.cliente : cliente,
      forma === "credito" ? "2031-01-31" : null,
      clave,
      conIsv,
      totalVisto,
    ]
  )

const preciosDe = (e) => ({ [e.p299]: 299, [e.p100]: 100, [e.p150]: 150, [e.p500]: 500, [e.p3333]: 33.33, [e.p099]: 0.99 })

const configurar = (quien, ubicacion, incluye) =>
  fila(quien.authId, "select public.configurar_isv_incluido_de_ubicacion($1, $2) as r", [ubicacion, incluye])

const encender = (e) => configurar(e.admin, e.store, true)

const importes = async (ventaId) => {
  const v = (await db.query("select subtotal, isv, tasa_isv, total, es_fiscal, numero_factura from ventas where id = $1", [ventaId])).rows[0]

  return { gravado: num(v.subtotal), isv: num(v.isv), total: num(v.total), tasa: num(v.tasa_isv), fiscal: v.es_fiscal, numero: v.numero_factura }
}

const lineas = async (ventaId) =>
  (
    await db.query(
      `select p.precio::float8 as catalogo, d.cantidad, d.precio::float8 as precio, d.subtotal::float8 as subtotal,
              d.precio_con_isv::float8 as final
         from detalle_venta d join productos p on p.id = d.producto_id
        where d.venta_id = $1 order by p.precio desc`,
      [ventaId]
    )
  ).rows

const proximaFactura = async (empresa) =>
  num((await db.query("select proximo_correlativo_factura from empresas where id = $1", [empresa])).rows[0].proximo_correlativo_factura)

const contarVentas = async (empresa) => num((await db.query("select count(*) from ventas where empresa_id = $1", [empresa])).rows[0].count)

describe("la propiedad «Los precios incluyen ISV»", () => {
  it("nace apagada en todas las ubicaciones, también en las nuevas", async () => {
    const e = await escenario()
    const nueva = (await db.query("insert into ubicaciones (empresa_id, nombre, tipo) values ($1, 'Ruta 2', 'camion') returning precios_incluyen_isv", [e.empresa])).rows[0]
    const { rows } = await db.query("select precios_incluyen_isv from ubicaciones where empresa_id = $1", [e.empresa])

    expect(nueva.precios_incluyen_isv).toBe(false)
    expect(rows.every((r) => r.precios_incluyen_isv === false)).toBe(true)
  })

  it("el administrador la enciende en la ubicación fiscal y queda quién y cuándo", async () => {
    const e = await escenario()

    expect(await encender(e)).toEqual({ ubicacion_id: e.store, incluia: false, incluye: true })
    expect(await configurar(e.admin, e.store, true)).toEqual({ ubicacion_id: e.store, incluia: true, incluye: true })
    expect(await configurar(e.admin, e.store, false)).toEqual({ ubicacion_id: e.store, incluia: true, incluye: false })

    const historial = (await como(e.admin.authId, "select incluia, incluye, cambiado_por, cambiado_por_nombre, cambiado_en from cambios_de_isv_incluido_por_ubicacion where ubicacion_id = $1 order by id", [e.store])).rows

    expect(historial.map((h) => [h.incluia, h.incluye, h.cambiado_por])).toEqual([
      [false, true, e.admin.usuario],
      [true, false, e.admin.usuario],
    ])
    expect(historial.every((h) => h.cambiado_en instanceof Date && h.cambiado_por_nombre)).toBe(true)
  })

  it("solo se ofrece en la ubicación que emite factura fiscal", async () => {
    const e = await escenario()

    expect((await falla(configurar(e.admin, e.bodega, true))).code).toBe("II001")
    expect((await falla(db.query("update ubicaciones set precios_incluyen_isv = true where id = $1", [e.ruta]))).code).toBe("23514")

    // Para dejar de emitir factura fiscal primero se apaga la propiedad.
    await encender(e)
    expect((await falla(db.query("update ubicaciones set emite_fiscal = false where id = $1", [e.store]))).code).toBe("23514")
  })

  it("el vendedor, el contador y el administrador de otra empresa no la cambian ni ven el historial", async () => {
    const e = await escenario()
    const otra = await crearEmpresa(db, "Otra empresa")

    for (const quien of [e.enStore, e.contador, otra]) {
      expect((await falla(configurar(quien, e.store, true))).code).toBe("42501")
    }

    expect((await falla(como(e.enStore.authId, "update ubicaciones set precios_incluyen_isv = true where id = $1", [e.store]))).code).toBe("42501")

    await encender(e)

    for (const quien of [e.enStore, e.contador, otra]) {
      expect((await como(quien.authId, "select count(*)::int as n from cambios_de_isv_incluido_por_ubicacion")).rows[0].n).toBe(0)
    }

    expect((await falla(db.query("delete from cambios_de_isv_incluido_por_ubicacion where ubicacion_id = $1", [e.store]))).code).toBeTruthy()
    expect((await db.query("select precios_incluyen_isv from ubicaciones where id = $1", [e.store])).rows[0].precios_incluyen_isv).toBe(true)
  })
})

describe("con la propiedad encendida, el precio ya trae el ISV", () => {
  const CASOS = [
    ["299.00 × 1", (e) => [[e.p299, 1]], { gravado: 260, isv: 39, total: 299 }],
    ["100.00 × 3", (e) => [[e.p100, 3]], { gravado: 260.88, isv: 39.12, total: 300 }],
    ["150.00 × 1", (e) => [[e.p150, 1]], { gravado: 130.43, isv: 19.57, total: 150 }],
    ["500.00 × 7", (e) => [[e.p500, 7]], { gravado: 3043.46, isv: 456.54, total: 3500 }],
    ["33.33 × 1", (e) => [[e.p3333, 1]], { gravado: 28.98, isv: 4.35, total: 33.33 }],
    ["varios productos con centavos", (e) => [[e.p299, 2], [e.p3333, 3], [e.p099, 5]], { gravado: 611.24, isv: 91.7, total: 702.94 }],
  ]

  it.each(CASOS)("%s: gravado + ISV = total, con factura fiscal", async (_nombre, lista, esperado) => {
    const e = await escenario()
    await encender(e)

    const r = await vender(e.enStore, e, lista(e))
    const v = await importes(r.venta_id)

    expect({ gravado: v.gravado, isv: v.isv, total: v.total }).toEqual(esperado)
    expect({ gravado: num(r.subtotal), isv: num(r.isv), total: num(r.total) }).toEqual(esperado)
    expect(v).toMatchObject({ tasa: 15, fiscal: true, numero: "000-001-01-00000785" })

    // Cada línea: precio sin ISV a dos decimales, su subtotal y el precio final guardado.
    for (const l of await lineas(r.venta_id)) {
      expect(l.final).toBe(l.catalogo)
      expect(l.precio).toBe(Math.round((l.catalogo / 1.15) * 100) / 100)
      expect(l.subtotal).toBe(Math.round(l.precio * l.cantidad * 100) / 100)
    }
  })

  it("usa la tasa de la empresa, no 15 fijo", async () => {
    const e = await escenario({ tasa: 12 })
    await encender(e)

    const r = await vender(e.enStore, e, [[e.p100, 3]])

    // 100 ÷ 1.12 = 89.29; 89.29 × 3 = 267.87; ISV = 300 − 267.87.
    expect(await importes(r.venta_id)).toMatchObject({ gravado: 267.87, isv: 32.13, total: 300, tasa: 12 })
  })

  it("tarjeta: el cargo se calcula sobre el total con ISV incluido", async () => {
    const e = await escenario()
    await encender(e)

    const r = await vender(e.enStore, e, [[e.p299, 1]], { cobros: [tarjeta(299)] })
    const v = (await db.query("select total, cargo_por_medio from ventas where id = $1", [r.venta_id])).rows[0]

    expect([num(v.total), num(v.cargo_por_medio)]).toEqual([299, 5.08])
  })

  it("varios medios: efectivo y tarjeta suman el total", async () => {
    const e = await escenario()
    await encender(e)

    const r = await vender(e.enStore, e, [[e.p100, 3]], { cobros: [efectivo(200), tarjeta(100)] })

    expect(await importes(r.venta_id)).toMatchObject({ gravado: 260.88, isv: 39.12, total: 300 })
    expect((await falla(vender(e.enStore, e, [[e.p100, 3]], { cobros: [efectivo(345)] }))).code).toBe("LM002")
  })

  it("crédito con abono: la deuda es el total con ISV incluido", async () => {
    const e = await escenario()
    await encender(e)

    const r = await vender(e.enStore, e, [[e.p100, 3]], { forma: "credito" })

    expect(await importes(r.venta_id)).toMatchObject({ gravado: 260.88, isv: 39.12, total: 300 })
    expect(num(await deudaDe(db, e.cliente))).toBe(300)

    await db.query("insert into permisos_usuario (usuario_id, empresa_id, seccion) values ($1, $2, 'sales-history') on conflict do nothing", [e.enStore.usuario, e.empresa])
    await fila(e.enStore.authId, "select public.registrar_abono_de_cuenta($1, 100, $2::jsonb, $3) as r", [e.cliente, JSON.stringify([efectivo(100)]), randomUUID()])

    expect(num(await deudaDe(db, e.cliente))).toBe(200)
  })

  it("precio especial del cliente: también es final", async () => {
    const e = await escenario()
    await encender(e)
    await db.query("insert into precios_por_cliente (empresa_id, cliente_id, producto_id, precio) values ($1, $2, $3, 250)", [e.empresa, e.cliente, e.p299])

    const r = await vender(e.enStore, e, [[e.p299, 1]], { cobros: [efectivo(250)], cliente: e.cliente })

    expect(await importes(r.venta_id)).toMatchObject({ gravado: 217.39, isv: 32.61, total: 250 })
  })

  it("precio negociado: el vendedor escribe el final, y el reintento no cambia nada", async () => {
    const e = await escenario()
    await encender(e)

    const lista = [[e.p299, 2, { precio_negociado: 280, motivo_negociacion: "promocion" }]]
    const clave = randomUUID()
    const r = await vender(e.enStore, e, lista, { clave })

    expect(await importes(r.venta_id)).toMatchObject({ gravado: 486.96, isv: 73.04, total: 560 })
    expect((await lineas(r.venta_id))[0]).toMatchObject({ precio: 243.48, final: 280 })

    const ventas = await contarVentas(e.empresa)
    const repetida = await vender(e.enStore, e, lista, { clave })

    expect(repetida).toMatchObject({ venta_id: r.venta_id, repetida: true })
    expect(await contarVentas(e.empresa)).toBe(ventas)
    expect(await importes(r.venta_id)).toMatchObject({ gravado: 486.96, isv: 73.04, total: 560 })

    const otraNegociacion = [[e.p299, 2, { precio_negociado: 270, motivo_negociacion: "promocion" }]]
    expect((await falla(vender(e.enStore, e, otraNegociacion, { clave, cobros: [efectivo(540)] }))).code).toBe("LM005")
  })

  it("reintento con la misma clave: no duplica ni cambia importes", async () => {
    const e = await escenario()
    await encender(e)

    const clave = randomUUID()
    const r = await vender(e.enStore, e, [[e.p500, 7]], { clave })
    const antes = { ventas: await contarVentas(e.empresa), factura: await proximaFactura(e.empresa) }
    const repetida = await vender(e.enStore, e, [[e.p500, 7]], { clave })

    expect(repetida).toMatchObject({ venta_id: r.venta_id, repetida: true, total: 3500, isv: 456.54, subtotal: 3043.46 })
    expect({ ventas: await contarVentas(e.empresa), factura: await proximaFactura(e.empresa) }).toEqual(antes)
  })

  it("la venta siempre lleva ISV: sin ISV se rechaza", async () => {
    const e = await escenario()
    await encender(e)

    expect((await falla(vender(e.enStore, e, [[e.p299, 1]], { conIsv: false, cobros: [efectivo(260)] }))).code).toBe("LV009")
  })

  it("si cambió con el carrito abierto, no cobra un total distinto del que vio el vendedor ni gasta número", async () => {
    const e = await escenario()
    const factura = await proximaFactura(e.empresa)

    // Vio 343.85 con la propiedad apagada; la encendieron antes de cobrar.
    await encender(e)
    const error = await falla(vender(e.enStore, e, [[e.p299, 1]], { cobros: [efectivo(343.85)], totalVisto: 343.85 }))

    expect(error.code).toBe("II002")
    expect(error.message).toContain("343.85")
    expect(error.message).toContain("299.00")
    expect(await proximaFactura(e.empresa)).toBe(factura)

    // Al revés: vio 299 y la apagaron. A crédito no hay cobros que lo delaten.
    await configurar(e.admin, e.store, false)
    expect((await falla(vender(e.enStore, e, [[e.p299, 1]], { forma: "credito", totalVisto: 299 }))).code).toBe("II002")
    expect(await proximaFactura(e.empresa)).toBe(factura)

    // Con el total que corresponde, pasa.
    const r = await vender(e.enStore, e, [[e.p299, 1]], { forma: "credito", totalVisto: 343.85 })
    expect(await importes(r.venta_id)).toMatchObject({ total: 343.85 })
  })

  it("una aplicación vieja que llama directo a registrar_venta_ubicacion no vende con otro total", async () => {
    const e = await escenario()
    await encender(e)

    const sql = `select public.registrar_venta_ubicacion($1::jsonb, 'credito', $2, null, '', '2031-01-31', '', $3) as r`
    const error = await falla(fila(e.enStore.authId, sql, [JSON.stringify(renglones([[e.p299, 1]])), e.cliente, randomUUID()]))

    expect(error.code).toBe("II003")
    expect(await contarVentas(e.empresa)).toBe(0)

    // En Ruta 1 (sin la propiedad) sigue igual.
    const r = await fila(e.enRuta.authId, sql, [JSON.stringify(renglones([[e.p299, 1]])), e.cliente, randomUUID()])
    expect(await importes(r.venta_id)).toMatchObject({ gravado: 299, isv: 44.85, total: 343.85, fiscal: false })
  })

  it("las regalías siguen rechazadas en la venta fiscal", async () => {
    const e = await escenario()
    await encender(e)

    const error = await falla(
      fila(
        e.enStore.authId,
        `select public.registrar_venta_con_regalias(p_items => $1::jsonb, p_forma_pago => 'contado', p_cobros => $2::jsonb,
           p_regalias => $3::jsonb, p_motivo_regalia => 'cortesia_comercial', p_cliente_id => $4, p_clave_idempotencia => $5) as r`,
        [JSON.stringify(renglones([[e.p299, 1]])), JSON.stringify([efectivo(299)]), JSON.stringify(renglones([[e.p099, 1]])), e.cliente, randomUUID()]
      )
    )

    expect(error.code).toBe("RG004")
  })

  /*
    La factura fiscal todavía no se devuelve ni se anula con estos procedimientos
    (falta la nota de crédito con el contador). Sigue igual, y la venta conserva
    sus importes.
  */
  it("devolución y anulación de la factura fiscal siguen rechazadas, y la venta conserva sus importes", async () => {
    const e = await escenario()
    await encender(e)

    const r = await vender(e.enStore, e, [[e.p100, 3]])
    const devolucion = await falla(
      fila(e.enStore.authId, "select public.registrar_devolucion_de_venta($1, 'Lo devolvió', $2::jsonb, null, $3) as r", [
        r.venta_id,
        JSON.stringify([{ producto_id: e.p100, cantidad: 1, condicion: "buen_estado" }]),
        randomUUID(),
      ])
    )
    const anulacion = await falla(
      fila(e.enStore.authId, "select public.anular_venta($1, 'Se registró dos veces por error', 'reembolso_pendiente', $2) as r", [r.venta_id, randomUUID()])
    )

    expect([devolucion.code, anulacion.code]).toEqual(["DV004", "AV004"])
    expect(await importes(r.venta_id)).toMatchObject({ gravado: 260.88, isv: 39.12, total: 300 })
  })
})

describe("pedidos y consolidados: manda la ubicación que factura", () => {
  const entregar = (quien, e, lista, { destino = e.store, forma = "contado", cobros, isv = true, totalVisto = null, clave = randomUUID() } = {}) =>
    fila(
      quien.authId,
      `select public.entregar_pedido(p_destino => $1, p_cliente_id => $2, p_items => $3::jsonb, p_forma_pago => $4,
         p_cobros => $5::jsonb, p_con_isv => $6, p_fecha_vencimiento => $7, p_clave_idempotencia => $8, p_total_visto => $9) as r`,
      [destino, e.cliente, JSON.stringify(renglones(lista)), forma, JSON.stringify(cobros ?? []), isv, forma === "credito" ? "2031-01-31" : null, clave, totalVisto]
    )

  const elPedido = async (id) => {
    const p = (await db.query("select subtotal, isv, total from pedidos_ubicacion where id = $1", [id])).rows[0]
    return { gravado: num(p.subtotal), isv: num(p.isv), total: num(p.total) }
  }

  it("Bodega entrega a Store: el pedido y su factura llevan el ISV dentro del precio", async () => {
    const e = await escenario()
    await encender(e)

    const p = await entregar(e.enBodega, e, [[e.p100, 3]], { cobros: [efectivo(300)] })

    expect(await elPedido(p.pedido_id)).toEqual({ gravado: 260.88, isv: 39.12, total: 300 })

    const detalle = (await db.query("select precio::float8 as precio, subtotal::float8 as subtotal, precio_general::float8 as general from pedido_detalle where pedido_id = $1", [p.pedido_id])).rows
    expect(detalle).toEqual([{ precio: 86.96, subtotal: 260.88, general: 100 }])

    const f = await fila(e.enStore.authId, "select public.facturar_pedido($1) as r", [p.pedido_id])
    expect(await importes(f.venta_id)).toMatchObject({ gravado: 260.88, isv: 39.12, total: 300, fiscal: true })
  })

  it("a crédito con prima y con tarjeta, y rechaza un total visto distinto", async () => {
    const e = await escenario()
    await encender(e)

    const credito = await entregar(e.enBodega, e, [[e.p500, 7]], { forma: "credito", cobros: [efectivo(500)] })
    expect(await elPedido(credito.pedido_id)).toEqual({ gravado: 3043.46, isv: 456.54, total: 3500 })

    const conTarjeta = await entregar(e.enBodega, e, [[e.p299, 1]], { cobros: [tarjeta(299)] })
    expect(await elPedido(conTarjeta.pedido_id)).toEqual({ gravado: 260, isv: 39, total: 299 })

    expect((await falla(entregar(e.enBodega, e, [[e.p299, 1]], { forma: "credito", totalVisto: 343.85 }))).code).toBe("II002")
  })

  it("hacia Store el pedido lleva ISV; hacia Ruta 1 (sin la propiedad) se suma como siempre", async () => {
    const e = await escenario()
    await encender(e)

    expect((await falla(entregar(e.enBodega, e, [[e.p299, 1]], { isv: false, cobros: [efectivo(260)] }))).code).toBe("PI009")

    const aRuta = await entregar(e.enBodega, e, [[e.p299, 1]], { destino: e.ruta, cobros: [efectivo(343.85)] })
    expect(await elPedido(aRuta.pedido_id)).toEqual({ gravado: 299, isv: 44.85, total: 343.85 })
  })

  it("los pedidos anteriores conservan sus importes al facturarlos con la propiedad encendida", async () => {
    const e = await escenario()

    const antes = await entregar(e.enBodega, e, [[e.p299, 1]], { cobros: [efectivo(343.85)] })
    await encender(e)

    const f = await fila(e.enStore.authId, "select public.facturar_pedido($1) as r", [antes.pedido_id])
    expect(await importes(f.venta_id)).toMatchObject({ gravado: 299, isv: 44.85, total: 343.85 })
  })

  it("consolidado de dos envíos hacia Store: una factura con la suma exacta", async () => {
    const e = await escenario()
    await encender(e)
    await db.query("insert into permisos_usuario (usuario_id, empresa_id, seccion) values ($1, $2, 'pos') on conflict do nothing", [e.enRuta.usuario, e.empresa])

    const b = await entregar(e.enBodega, e, [[e.p299, 1]], { cobros: [efectivo(299)] })
    const s = await fila(
      e.enRuta.authId,
      `select public.entregar_envio(p_destino => $1, p_cliente_id => $2, p_items => $3::jsonb, p_forma_pago => 'contado',
         p_cobros => $4::jsonb, p_con_isv => true, p_clave_idempotencia => $5, p_pedido_base => $6) as r`,
      [e.store, e.cliente, JSON.stringify(renglones([[e.p100, 3]])), JSON.stringify([efectivo(300)]), randomUUID(), b.pedido_id]
    )

    expect(await elPedido(s.pedido_id)).toEqual({ gravado: 260.88, isv: 39.12, total: 300 })

    // El envío que se agrega tampoco cobra un total distinto del que se vio.
    const visto = await falla(
      fila(
        e.enRuta.authId,
        `select public.entregar_envio(p_destino => $1, p_cliente_id => $2, p_items => $3::jsonb, p_forma_pago => 'credito',
           p_cobros => '[]'::jsonb, p_con_isv => true, p_fecha_vencimiento => '2031-01-31', p_clave_idempotencia => $4,
           p_consolidado => $5, p_total_visto => 171.93) as r`,
        [e.store, e.cliente, JSON.stringify(renglones([[e.p150, 1]])), randomUUID(), s.consolidado_id]
      )
    )
    expect(visto.code).toBe("II002")

    const f = await fila(e.enStore.authId, "select public.facturar_consolidado($1, null) as r", [s.consolidado_id])
    expect(await importes(f.venta_id)).toMatchObject({ gravado: 520.88, isv: 78.12, total: 599, fiscal: true })
  })
})

describe("con la propiedad apagada, todo sigue igual", () => {
  it("Store suma el ISV encima como hasta hoy", async () => {
    const e = await escenario()

    const r = await vender(e.enStore, e, [[e.p299, 1]], { cobros: [efectivo(343.85)] })

    expect(await importes(r.venta_id)).toMatchObject({ gravado: 299, isv: 44.85, total: 343.85, fiscal: true })
    expect((await lineas(r.venta_id))[0]).toMatchObject({ precio: 299, final: null })
  })

  it("con Store encendida, Bodega y Ruta 1 venden igual que antes, con y sin ISV", async () => {
    const e = await escenario()
    await encender(e)

    const conIsv = await vender(e.enRuta, e, [[e.p100, 3]], { cobros: [efectivo(345)] })
    const sinIsv = await vender(e.enBodega, e, [[e.p100, 3]], { conIsv: false, cobros: [efectivo(300)] })

    expect(await importes(conIsv.venta_id)).toMatchObject({ gravado: 300, isv: 45, total: 345, fiscal: false })
    expect(await importes(sinIsv.venta_id)).toMatchObject({ gravado: 300, isv: 0, total: 300, fiscal: false })
  })
})
