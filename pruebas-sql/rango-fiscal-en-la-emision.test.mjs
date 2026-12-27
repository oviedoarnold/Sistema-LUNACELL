/*
  0065: la factura fiscal solo sale dentro del rango autorizado.

  El caso que la motivó: el rango se guardó con el número completo del SAR,
  0000010100000001 a 0000010100001500, que el bigint guarda como
  10100000001 y 10100001500. El motor no lo comparaba con nada, así que
  tampoco impedía salirse del rango. Estas pruebas fijan:

  - que el rango completo se lee por partes (correlativo 1 a 1500);
  - que la numeración sigue desde el contador, con sus ocho dígitos;
  - que no se emite fuera del rango y que el rechazo no gasta número;
  - que dos ventas simultáneas no se llevan el mismo número ni pasan las
    dos por el último;
  - que lo ya emitido no cambia y que los documentos internos y las
    cotizaciones siguen igual.
*/

import { describe, it, expect, beforeAll, afterAll } from "vitest"

import { levantarBase, consultarComo, enDosSesiones, aplicarMigracion } from "./arnes.mjs"
import { crearEmpresa, crearVendedor } from "./fixtures.mjs"
import { fallo } from "./escenario-sin-conexion.mjs"

let base
let db

beforeAll(async () => {
  base = await levantarBase()
  db = base.admin
}, 180000)

afterAll(async () => {
  await base?.cerrar()
})

const RANGO_DESDE = "0000010100000001"
const RANGO_HASTA = "0000010100001500"

/*
  Una empresa con la numeración del caso real, una tienda fiscal, un camión
  interno y un vendedor por ubicación.
*/
// Datos ficticios: el repositorio es público y no lleva el CAI ni el RTN de la empresa.
const CAI_FICTICIO = "AAAAAA-BBBBBB-CCCCCC-DDDDDD-EEEEEE-00"
const RTN_FICTICIO = "99999999999999"

/*
  vigencia: días desde hoy (fecha de Honduras) hasta la fecha límite del
  CAI. 0 es el día límite; -1, vencido desde ayer. Relativa a hoy para que
  las pruebas no caduquen solas.
*/
async function escenario({ proximo = 777, desde = RANGO_DESDE, hasta = RANGO_HASTA, punto = "001", vigencia = 365 } = {}) {
  const admin = await crearEmpresa(db, "Empresa del rango fiscal")
  const { empresa } = admin

  await db.query(
    `update empresas
        set cai = $7, rtn = $8,
            establecimiento = '000', punto_emision = $5, tipo_documento = '01',
            rango_desde = $2::bigint, rango_hasta = $3::bigint,
            fecha_limite_emision = (now() at time zone 'America/Tegucigalpa')::date + $6::int,
            proximo_correlativo_factura = $4,
            proximo_correlativo_interno = 50,
            proximo_correlativo_cotizacion = 60
      where id = $1`,
    [empresa, desde, hasta, proximo, punto, vigencia, CAI_FICTICIO, RTN_FICTICIO]
  )

  // La tienda emite factura fiscal; el camión, documento interno.
  const { rows: lugares } = await db.query(
    `insert into ubicaciones (empresa_id, nombre, tipo, emite_fiscal)
     values ($1, 'Tienda', 'tienda', true), ($1, 'Camión 01', 'camion', false)
     returning id, tipo`,
    [empresa]
  )
  const tienda = lugares.find((l) => l.tipo === "tienda").id
  const camion = lugares.find((l) => l.tipo === "camion").id

  const { rows: alta } = await db.query(
    `with nuevo as (
       insert into productos (empresa_id, codigo, nombre, precio, costo)
       values ($1, 'R-' || substr(md5(random()::text), 1, 8), 'Cargador', 100, 10)
       returning id
     ), existencia as (
       insert into inventario_ubicacion (empresa_id, ubicacion_id, producto_id, cantidad)
       select $1, u, nuevo.id, 50 from nuevo, unnest($2::uuid[]) u
     )
     select id from nuevo`,
    [empresa, [tienda, camion]]
  )
  const producto = alta[0].id

  const vendedor = await crearVendedor(db, { empresa, ubicacion: tienda, permisos: ["pos", "quotes"] })
  const otro = await crearVendedor(db, { empresa, ubicacion: tienda, permisos: ["pos"] })
  const deCamion = await crearVendedor(db, { empresa, ubicacion: camion, permisos: ["pos"] })

  return { admin, empresa, tienda, camion, producto, vendedor, otro, deCamion }
}

const VENTA = "select registrar_venta_ubicacion($1::jsonb, 'contado', null, null, '', null, '', null) as res"
const renglones = (producto) => [JSON.stringify([{ producto_id: producto, cantidad: 1 }])]

const vender = (authId, producto) => consultarComo(db, authId, VENTA, renglones(producto)).then((r) => r.rows[0].res)

const venderEn = (conexion, producto) => conexion.query(VENTA, renglones(producto)).then((r) => r.rows[0].res)

const proximaFactura = async (empresa) =>
  Number((await db.query("select proximo_correlativo_factura from empresas where id = $1", [empresa])).rows[0].proximo_correlativo_factura)

const ventaDe = async (id) =>
  (
    await db.query(
      `select numero_factura, correlativo::int, es_fiscal,
              rango_desde_emision::text as desde, rango_hasta_emision::text as hasta
         from ventas where id = $1`,
      [id]
    )
  ).rows[0]

const ventasDe = async (empresa) =>
  Number((await db.query("select count(*) from ventas where empresa_id = $1", [empresa])).rows[0].count)

describe("cómo se lee el rango", () => {
  it("1. el número completo se lee por partes y el correlativo solo, tal cual", async () => {
    const { rows } = await db.query(`
      select correlativo_del_rango(10100000001, '000', '001', '01') as desde,
             correlativo_del_rango(10100001500, '000', '001', '01') as hasta,
             correlativo_del_rango(5000, '000', '001', '01') as corto,
             correlativo_del_rango(10100001500, '000', '002', '01') as otro_punto,
             correlativo_del_rango(10200001500, '000', '001', '01') as otro_tipo,
             correlativo_del_rango(10100000000, '000', '001', '01') as correlativo_cero,
             correlativo_del_rango(null, '000', '001', '01') as vacio`)

    expect(rows[0]).toEqual({
      desde: "1",
      hasta: "1500",
      corto: "5000",
      otro_punto: null,
      otro_tipo: null,
      correlativo_cero: null,
      vacio: null,
    })
  })
})

describe("la numeración sigue desde el contador", () => {
  it("2. con la próxima en 777 sale la 000-001-01-00000777 y el rango queda en la factura", async () => {
    const esc = await escenario({ proximo: 777 })

    const res = await vender(esc.vendedor.authId, esc.producto)

    expect(await ventaDe(res.venta_id)).toEqual({
      numero_factura: "000-001-01-00000777",
      correlativo: 777,
      es_fiscal: true,
      desde: "10100000001",
      hasta: "10100001500",
    })
    expect(await proximaFactura(esc.empresa)).toBe(778)
  })

  it("3. el correlativo 9 no se rechaza por compararlo con el número completo", async () => {
    const esc = await escenario({ proximo: 9 })

    const res = await vender(esc.vendedor.authId, esc.producto)

    expect((await ventaDe(res.venta_id)).numero_factura).toBe("000-001-01-00000009")
  })

  it("4. la última del rango, la 1500, todavía sale", async () => {
    const esc = await escenario({ proximo: 1500 })

    const res = await vender(esc.vendedor.authId, esc.producto)

    expect((await ventaDe(res.venta_id)).numero_factura).toBe("000-001-01-00001500")
    expect(await proximaFactura(esc.empresa)).toBe(1501)
  })
})

describe("no se emite fuera del rango", () => {
  it("5. pasada la 1500 se rechaza, sin gastar número ni dejar venta", async () => {
    const esc = await escenario({ proximo: 1501 })

    const error = await fallo(vender(esc.vendedor.authId, esc.producto))

    expect(error.code).toBe("FS001")
    expect(error.message).toContain("00001500")
    expect(await proximaFactura(esc.empresa)).toBe(1501)
    expect(await ventasDe(esc.empresa)).toBe(0)
  })

  it("6. antes del inicio del rango también se rechaza", async () => {
    const esc = await escenario({ proximo: 9, desde: "0000010100000100" })

    const error = await fallo(vender(esc.vendedor.authId, esc.producto))

    expect(error.code).toBe("FS001")
    expect(error.message).toContain("00000100")
    expect(await proximaFactura(esc.empresa)).toBe(9)
  })

  it("7. un rango de otro punto de emisión no autoriza nada", async () => {
    const esc = await escenario({ proximo: 777, punto: "002" })

    const error = await fallo(vender(esc.vendedor.authId, esc.producto))

    expect(error.code).toBe("FS001")
    expect(await proximaFactura(esc.empresa)).toBe(777)
    expect(await ventasDe(esc.empresa)).toBe(0)
  })

  it("8. un rango de solo correlativos sigue funcionando como antes", async () => {
    const esc = await escenario({ proximo: 100, desde: "1", hasta: "5000" })

    const res = await vender(esc.vendedor.authId, esc.producto)

    expect((await ventaDe(res.venta_id)).numero_factura).toBe("000-001-01-00000100")
  })
})

describe("dos ventas a la vez", () => {
  it("9. esperan su turno y reciben números consecutivos distintos", async () => {
    const esc = await escenario({ proximo: 777 })

    let primera
    const { respuesta, error } = await enDosSesiones(base, db, {
      primera: { authId: esc.vendedor.authId, hacer: async (c) => (primera = await venderEn(c, esc.producto)) },
      segunda: { authId: esc.otro.authId, hacer: (c) => venderEn(c, esc.producto) },
    })

    expect(error).toBeUndefined()
    expect((await ventaDe(primera.venta_id)).numero_factura).toBe("000-001-01-00000777")
    expect((await ventaDe(respuesta.venta_id)).numero_factura).toBe("000-001-01-00000778")
    expect(await proximaFactura(esc.empresa)).toBe(779)
  })

  it("10. por la última del rango solo pasa una", async () => {
    const esc = await escenario({ proximo: 1500 })

    let primera
    const { error } = await enDosSesiones(base, db, {
      primera: { authId: esc.vendedor.authId, hacer: async (c) => (primera = await venderEn(c, esc.producto)) },
      segunda: { authId: esc.otro.authId, hacer: (c) => venderEn(c, esc.producto) },
    })

    expect(error?.code).toBe("FS001")
    expect((await ventaDe(primera.venta_id)).numero_factura).toBe("000-001-01-00001500")
    expect(await proximaFactura(esc.empresa)).toBe(1501)
    expect(await ventasDe(esc.empresa)).toBe(1)
  })
})

describe("con el CAI vencido no sale factura fiscal", () => {
  it("15. el día de la fecha límite todavía se factura", async () => {
    const esc = await escenario({ proximo: 777, vigencia: 0 })

    const res = await vender(esc.vendedor.authId, esc.producto)

    expect((await ventaDe(res.venta_id)).numero_factura).toBe("000-001-01-00000777")
  })

  it("16. desde el día siguiente se rechaza con FS002, sin gastar número ni dejar venta", async () => {
    const esc = await escenario({ proximo: 777, vigencia: -1 })

    const error = await fallo(vender(esc.vendedor.authId, esc.producto))

    expect(error.code).toBe("FS002")
    expect(error.message).toMatch(/venció/)
    expect(await proximaFactura(esc.empresa)).toBe(777)
    expect(await ventasDe(esc.empresa)).toBe(0)
  })

  /*
    La fecha que cuenta es la de Honduras (UTC-6), no la del servidor. Se
    prueba con instantes fijos para no depender de la hora a la que corra.
  */
  it("17. cuando en UTC ya es el día siguiente pero en Honduras sigue el día límite, se factura", async () => {
    await db.query("set timezone = 'UTC'")

    const { rows } = await db.query(`
      select cai_vigente('2027-04-30', '2027-05-01 03:00:00+00') as noche_del_limite,
             cai_vigente('2027-04-30', '2027-05-01 05:59:59+00') as ultimo_segundo,
             cai_vigente('2027-04-30', '2027-05-01 06:00:00+00') as dia_siguiente,
             cai_vigente('2027-04-30', '2027-04-30 06:00:00+00') as madrugada_del_limite,
             cai_vigente(null, now()) as sin_fecha`)

    await db.query("reset timezone")

    expect(rows[0]).toEqual({
      noche_del_limite: true,
      ultimo_segundo: true,
      dia_siguiente: false,
      madrugada_del_limite: true,
      sin_fecha: false,
    })
  })

  it("18. el documento interno y la cotización siguen funcionando con el CAI vencido", async () => {
    const esc = await escenario({ vigencia: -1 })

    const res = await vender(esc.deCamion.authId, esc.producto)
    const cotizacion = await consultarComo(db, esc.vendedor.authId, "select siguiente_correlativo('cotizacion') as n")

    expect(await ventaDe(res.venta_id)).toMatchObject({ es_fiscal: false, correlativo: 50 })
    expect(Number(cotizacion.rows[0].n)).toBe(60)
    expect(await proximaFactura(esc.empresa)).toBe(777)
  })
})

describe("lo que no cambia", () => {
  it("11. el documento interno y la cotización no miran el rango fiscal", async () => {
    const esc = await escenario({ proximo: 1501 })

    const res = await vender(esc.deCamion.authId, esc.producto)
    const cotizacion = await consultarComo(db, esc.vendedor.authId, "select siguiente_correlativo('cotizacion') as n")

    const venta = await ventaDe(res.venta_id)
    expect(venta.es_fiscal).toBe(false)
    expect(venta.correlativo).toBe(50)
    expect(Number(cotizacion.rows[0].n)).toBe(60)
  })

  it("12. la aplicación sigue sin poder pedir un número de factura", async () => {
    const esc = await escenario()

    const error = await fallo(consultarComo(db, esc.admin.authId, "select siguiente_correlativo('factura')"))

    expect(error.code).toBe("42501")
    expect(await proximaFactura(esc.empresa)).toBe(777)
  })

  it("13. volver a aplicar la migración no toca facturas emitidas ni contadores", async () => {
    const esc = await escenario({ proximo: 777 })
    const res = await vender(esc.vendedor.authId, esc.producto)
    const antes = await ventaDe(res.venta_id)

    await aplicarMigracion(db, "0065_rango_fiscal_en_la_emision.sql")

    expect(await ventaDe(res.venta_id)).toEqual(antes)
    expect(await proximaFactura(esc.empresa)).toBe(778)
  })

  /*
    numero_de_factura se recrea para que funcione con search_path vacío (la
    factura fiscal del consolidado). Mismo resultado, misma volatilidad y
    mismos permisos que la de la 0016.
  */
  it("19. numero_de_factura da lo mismo, también con search_path vacío, y conserva sus permisos", async () => {
    const llamadas = `
      select public.numero_de_factura(777, 'CAI', 10100001500, '2027-04-30', '000', '001', '01') as fiscal,
             public.numero_de_factura(7, 'A', 5000, '2027-04-30', 'X-2', '1', '1') as relleno,
             public.numero_de_factura(8, '', 5000, '2027-04-30', '000', '001', '01') as sin_cai,
             public.numero_de_factura(8, 'CAI', null, '2027-04-30', '000', '001', '01') as sin_rango`
    const esperado = { fiscal: "000-001-01-00000777", relleno: "002-001-01-00000007", sin_cai: "FAC-00008", sin_rango: "FAC-00008" }

    expect((await db.query(llamadas)).rows[0]).toEqual(esperado)

    const c = await base.conectar()
    try {
      await c.query("set search_path = ''")
      expect((await c.query(llamadas)).rows[0]).toEqual(esperado)
    } finally {
      await c.end()
    }

    const { rows } = await db.query(`
      select p.provolatile as volatilidad, p.prosecdef as definer, p.proconfig as config,
             pg_get_function_result(p.oid) as retorno,
             has_function_privilege('anon', p.oid, 'execute') as anon,
             has_function_privilege('authenticated', p.oid, 'execute') as authenticated
        from pg_proc p
       where p.oid = 'public.numero_de_factura(bigint, text, bigint, date, text, text, text)'::regprocedure`)

    expect(rows[0]).toEqual({ volatilidad: "i", definer: false, config: ['search_path=""'], retorno: "text", anon: true, authenticated: true })
  })

  it("14. conserva la firma, SECURITY INVOKER y los permisos de siguiente_correlativo", async () => {
    const { rows } = await db.query(`
      select p.prosecdef as definer, pg_get_function_result(p.oid) as retorno,
             has_function_privilege('anon', p.oid, 'execute') as anon,
             has_function_privilege('authenticated', p.oid, 'execute') as authenticated
        from pg_proc p
       where p.oid = 'public.siguiente_correlativo(text)'::regprocedure`)

    expect(rows[0]).toEqual({ definer: false, retorno: "bigint", anon: false, authenticated: true })
  })
})
