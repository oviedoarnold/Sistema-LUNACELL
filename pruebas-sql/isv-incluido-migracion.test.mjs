/*
  0069 aplicada sobre una base con la 0068 y operaciones, como llegaría a producción.
  Deja la propiedad apagada en todas las ubicaciones, no cambia ventas, detalle,
  cobros, contadores, inventario ni políticas existentes, solo toca las funciones que
  dice, la versión publicada (`main`) sigue vendiendo (contado, tarjeta, crédito,
  reintento), entregando pedidos y sincronizando ventas sin conexión igual, y se
  puede aplicar otra vez.
*/

import { randomUUID } from "node:crypto"
import { describe, it, expect, beforeAll } from "vitest"

import { aplicarMigracion, filaComo } from "./arnes.mjs"
import { crearVendedor } from "./fixtures.mjs"
import {
  baseConOperaciones,
  cuerpoDe,
  estructuraPublica,
  fotoDeDatos,
  pedirEntrega,
  soloCodigo,
  venderComoLaVersionPublicada,
} from "./migracion-sobre-operaciones.mjs"
import { sincronizar, ventaSinConexion } from "./escenario-sin-conexion.mjs"

const contexto = baseConOperaciones("0068_categorias_y_marcas_desde_inventario.sql")
const MIGRACION = "0069_isv_incluido_en_precio.sql"

// Un cargador de 100 con ISV: 115, y el 1.7 % de la versión publicada.
const TARJETA = [{ medio: "tarjeta", monto: 115, referencia: "", tasa: 1.7, cargo: 1.96 }]

// Las funciones que la 0069 crea o cambia. Todas las demás quedan igual.
const NUEVAS_O_CAMBIADAS = [
  "anotar_cambio_de_isv_incluido",
  "cambio_de_isv_incluido_inmutable",
  "configurar_isv_incluido_de_ubicacion",
  "entregar_envio",
  "entregar_pedido",
  "incluir_isv_en_precios",
  "negociacion_distinta",
  "registrar_venta_con_medios",
  "registrar_venta_en_ubicacion",
  "registrar_venta_ubicacion",
  "ubicaciones_isv_incluido_solo_admin",
  "venta_con_isv_incluido",
]

const NUEVAS_COLUMNAS = ["ubicaciones.precios_incluyen_isv", "detalle_venta.precio_con_isv", "detalle_cotizacion.precio_con_isv"]
const TABLA_NUEVA = "cambios_de_isv_incluido_por_ubicacion"

const FIRMA_VIEJA = "registrar_venta_ubicacion(jsonb,text,uuid,text,text,date,text,text)"
const FIRMA_INTERNA = "registrar_venta_en_ubicacion(jsonb,text,uuid,text,text,date,text,text)"

const filas = async (consulta, valores) => (await contexto.db.query(consulta, valores)).rows

const nombreDe = (firma) => firma.slice(0, firma.indexOf("("))

const sinLoNuevo = (estructura) => ({
  funciones: estructura.funciones.filter((f) => !NUEVAS_O_CAMBIADAS.includes(nombreDe(f.firma))),
  politicas: estructura.politicas.filter((p) => p.tablename !== TABLA_NUEVA),
  disparadores: estructura.disparadores.filter((d) => d.tabla !== TABLA_NUEVA && !["ubicaciones_isv_incluido_solo_admin", "anotar_cambio_de_isv_incluido"].includes(d.nombre)),
  columnas: estructura.columnas.filter((c) => c.tabla !== TABLA_NUEVA && !NUEVAS_COLUMNAS.includes(`${c.tabla}.${c.columna}`)),
  restricciones: estructura.restricciones.filter(
    (r) => r.tabla !== TABLA_NUEVA && r.nombre !== "ubicaciones_isv_incluido_solo_fiscal" && r.nombre !== "detalle_cotizacion_precio_con_isv_check"
  ),
  indices: estructura.indices.filter((i) => i.tabla !== TABLA_NUEVA),
  privilegios: estructura.privilegios.filter((p) => p.tabla !== TABLA_NUEVA),
})

const ventaGuardada = (id) =>
  filas("select subtotal::float8 as subtotal, isv::float8 as isv, total::float8 as total, cargo_por_medio::float8 as cargo from ventas where id = $1", [id])

describe("0069: los precios incluyen ISV en la ubicación fiscal", () => {
  let antes
  let estructuraAntes
  let cuerpoViejo
  let ventaAnterior

  beforeAll(async () => {
    const { db, e } = contexto

    // La tienda emite factura fiscal, como Lunacell Store.
    await db.query("update ubicaciones set emite_fiscal = true where id = $1", [e.tienda])

    ventaAnterior = await venderComoLaVersionPublicada(contexto, TARJETA)

    antes = await fotoDeDatos(contexto, { tablas: ["pagos", "pedidos_ubicacion", "pedido_detalle"] })
    estructuraAntes = await estructuraPublica(db)
    cuerpoViejo = await cuerpoDe(db, `public.${FIRMA_VIEJA}`)

    await aplicarMigracion(db, MIGRACION)
  })

  it("deja la propiedad apagada en todas las ubicaciones, sin historial", async () => {
    expect(await filas("select count(*)::int as n from ubicaciones where precios_incluyen_isv")).toEqual([{ n: 0 }])
    expect(await filas(`select count(*)::int as n from ${TABLA_NUEVA}`)).toEqual([{ n: 0 }])
  })

  it("no cambia ventas, detalle, cobros, contadores, inventario ni pedidos", async () => {
    const despues = await fotoDeDatos(contexto, { tablas: ["pagos", "pedidos_ubicacion", "pedido_detalle"] })
    const detalleSinLoNuevo = despues.detalle.map(({ precio_con_isv, ...resto }) => {
      expect(precio_con_isv).toBeNull()
      return resto
    })

    expect({ ...despues, detalle: detalleSinLoNuevo }).toEqual(antes)
    expect(await ventaGuardada(ventaAnterior.venta_id)).toEqual([{ subtotal: 100, isv: 15, total: 115, cargo: 1.96 }])
  })

  it("solo crea o cambia las funciones, columnas y disparadores que dice", async () => {
    expect(sinLoNuevo(await estructuraPublica(contexto.db))).toEqual(sinLoNuevo(estructuraAntes))
  })

  it("la parte interna es la registrar_venta_ubicacion de antes, sin un cambio", async () => {
    expect(soloCodigo(await cuerpoDe(contexto.db, `public.${FIRMA_INTERNA}`))).toBe(soloCodigo(cuerpoViejo))
  })

  it("la aplicación ejecuta las de siempre; las internas, nadie", async () => {
    const puede = async (rol, firma) => (await filas("select has_function_privilege($1, $2, 'execute') as p", [rol, `public.${firma}`]))[0].p

    for (const firma of [
      FIRMA_VIEJA,
      "registrar_venta_con_medios(jsonb,text,jsonb,uuid,text,text,date,text,text,boolean,numeric)",
      "entregar_pedido(uuid,uuid,jsonb,text,jsonb,boolean,date,text,text,text,numeric)",
      "entregar_envio(uuid,uuid,jsonb,text,jsonb,boolean,date,text,text,text,uuid,uuid,numeric)",
      "configurar_isv_incluido_de_ubicacion(uuid,boolean)",
    ]) {
      expect([firma, await puede("authenticated", firma), await puede("anon", firma)]).toEqual([firma, true, false])
    }

    for (const firma of [FIRMA_INTERNA, "incluir_isv_en_precios(uuid)", "venta_con_isv_incluido(uuid)"]) {
      expect([firma, await puede("authenticated", firma), await puede("anon", firma)]).toEqual([firma, false, false])
    }
  })

  it("la versión publicada sigue vendiendo igual: contado con tarjeta, reintento y crédito directo", async () => {
    const { db, e } = contexto
    const clave = randomUUID()
    const nueva = await venderComoLaVersionPublicada(contexto, TARJETA, clave)
    const repetida = await venderComoLaVersionPublicada(contexto, TARJETA, clave)

    expect(repetida.venta_id).toBe(nueva.venta_id)
    expect(await ventaGuardada(nueva.venta_id)).toEqual([{ subtotal: 100, isv: 15, total: 115, cargo: 1.96 }])

    const credito = await filaComo(
      db,
      e.vendedor.authId,
      "select public.registrar_venta_ubicacion($1::jsonb, 'credito', $2, null, '', '2030-01-01', '', $3) as r",
      [JSON.stringify([{ producto_id: e.cargador.id, cantidad: 2 }]), e.clienteId, randomUUID()]
    )

    expect(await ventaGuardada(credito.venta_id)).toEqual([{ subtotal: 200, isv: 30, total: 230, cargo: 0 }])
  })

  it("la versión publicada sigue entregando pedidos y sincronizando ventas sin conexión", async () => {
    const { db, e } = contexto
    const entregaCamion2 = await crearVendedor(db, { empresa: e.empresa, ubicacion: e.camion2, permisos: ["pos"] })
    const pedido = await pedirEntrega(contexto, entregaCamion2)("contado", TARJETA)

    expect(await filas("select subtotal::float8 as s, isv::float8 as i, total::float8 as t from pedidos_ubicacion where id = $1", [pedido.pedido_id])).toEqual([
      { s: 100, i: 15, t: 115 },
    ])

    const r = await sincronizar(db, e.vendedor.authId, ventaSinConexion(e))
    expect(r.venta_id).toBeTruthy()
    expect(await ventaGuardada(r.venta_id)).toEqual([{ subtotal: 200, isv: 30, total: 230, cargo: 0 }])
  })

  it("se puede aplicar otra vez sin cambiar lo decidido", async () => {
    const { db, e } = contexto

    await filaComo(db, e.admin.authId, "select public.configurar_isv_incluido_de_ubicacion($1, true) as r", [e.tienda])
    await aplicarMigracion(db, MIGRACION)

    expect(await filas("select precios_incluyen_isv from ubicaciones where id = $1", [e.tienda])).toEqual([{ precios_incluyen_isv: true }])
    expect(await filas(`select count(*)::int as n from ${TABLA_NUEVA}`)).toEqual([{ n: 1 }])
    expect(soloCodigo(await cuerpoDe(db, `public.${FIRMA_INTERNA}`))).toBe(soloCodigo(cuerpoViejo))
  })
})
