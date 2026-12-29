/*
  0070 aplicada sobre una base con la 0069 y operaciones, como llegaría a producción.
  Deja los dos interruptores apagados en todas las ubicaciones y ninguna caja; no
  cambia ventas, detalle, cobros, contadores, inventario ni políticas existentes;
  solo crea o cambia lo que dice; la versión publicada (`main`) sigue vendiendo
  (contado, tarjeta, crédito, reintento), entregando pedidos y sincronizando ventas
  sin conexión igual, con el mismo resultado; y se puede aplicar otra vez.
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

const contexto = baseConOperaciones("0069_isv_incluido_en_precio.sql")
const MIGRACION = "0070_caja_diaria.sql"

const TARJETA = [{ medio: "tarjeta", monto: 115, referencia: "", tasa: 1.7, cargo: 1.96 }]

// Las funciones que la 0070 crea o cambia. Todas las demás quedan igual.
const NUEVAS_O_CAMBIADAS = [
  "abrir_caja",
  "anotar_cambio_de_caja",
  "anular_movimiento_de_caja",
  "caja_en_json",
  "caja_solo_se_cierra",
  "cerrar_caja",
  "configurar_caja_de_ubicacion",
  "corregir_caja",
  "detalle_de_caja",
  "estado_de_caja",
  "historial_de_cajas",
  "inicio_del_dia_en_honduras",
  "movimiento_de_caja_en_json",
  "movimiento_de_caja_solo_se_anula",
  "registrar_gasto_de_caja",
  "registrar_movimiento_de_caja",
  "registrar_retiro_de_caja",
  "registrar_venta_con_medios",
  "registrar_venta_con_medios_sin_caja",
  "registro_de_caja_inmutable",
  "resumen_de_caja",
  "resumen_de_caja_entre",
  "ubicacion_de_caja",
  "ubicaciones_caja_solo_admin",
  "usuario_opera_caja",
  "usuario_ve_caja",
]

const TABLAS_NUEVAS = ["cajas", "movimientos_de_caja", "correcciones_de_caja", "cambios_de_caja_por_ubicacion"]
const NUEVAS_COLUMNAS = ["ubicaciones.usa_caja_diaria", "ubicaciones.exige_apertura_de_caja"]

const FIRMA = "registrar_venta_con_medios(jsonb,text,jsonb,uuid,text,text,date,text,text,boolean,numeric)"
const FIRMA_INTERNA = "registrar_venta_con_medios_sin_caja(jsonb,text,jsonb,uuid,text,text,date,text,text,boolean,numeric)"

const filas = async (consulta, valores) => (await contexto.db.query(consulta, valores)).rows

const nombreDe = (firma) => firma.slice(0, firma.indexOf("("))

const sinLoNuevo = (estructura) => ({
  funciones: estructura.funciones.filter((f) => !NUEVAS_O_CAMBIADAS.includes(nombreDe(f.firma))),
  politicas: estructura.politicas.filter((p) => !TABLAS_NUEVAS.includes(p.tablename)),
  disparadores: estructura.disparadores.filter((d) => !TABLAS_NUEVAS.includes(d.tabla) && !["ubicaciones_caja_solo_admin", "anotar_cambio_de_caja"].includes(d.nombre)),
  columnas: estructura.columnas.filter((c) => !TABLAS_NUEVAS.includes(c.tabla) && !NUEVAS_COLUMNAS.includes(`${c.tabla}.${c.columna}`)),
  restricciones: estructura.restricciones.filter((r) => !TABLAS_NUEVAS.includes(r.tabla) && r.nombre !== "ubicaciones_exige_caja_solo_si_la_usa"),
  indices: estructura.indices.filter((i) => !TABLAS_NUEVAS.includes(i.tabla)),
  privilegios: estructura.privilegios.filter((p) => !TABLAS_NUEVAS.includes(p.tabla)),
})

const ventaGuardada = (id) =>
  filas("select subtotal::float8 as subtotal, isv::float8 as isv, total::float8 as total, cargo_por_medio::float8 as cargo from ventas where id = $1", [id])

// Lo que devuelve la venta, sin lo que cambia de una a otra (id, número, fecha).
const forma = (respuesta) => Object.keys(respuesta).sort()

describe("0070: caja diaria por ubicación", () => {
  let antes
  let estructuraAntes
  let cuerpoViejo
  let ventaAnterior

  beforeAll(async () => {
    const { db } = contexto

    ventaAnterior = await venderComoLaVersionPublicada(contexto, TARJETA)

    antes = await fotoDeDatos(contexto, { tablas: ["pagos", "pedidos_ubicacion", "pedido_detalle"] })
    estructuraAntes = await estructuraPublica(db)
    cuerpoViejo = await cuerpoDe(db, `public.${FIRMA}`)

    await aplicarMigracion(db, MIGRACION)
  })

  it("deja los dos interruptores apagados en todas las ubicaciones, sin cajas ni historial", async () => {
    expect(await filas("select count(*)::int as n from ubicaciones where usa_caja_diaria or exige_apertura_de_caja")).toEqual([{ n: 0 }])

    for (const tabla of TABLAS_NUEVAS) {
      expect([tabla, (await filas(`select count(*)::int as n from ${tabla}`))[0].n]).toEqual([tabla, 0])
    }
  })

  it("no cambia ventas, detalle, cobros, contadores, inventario ni pedidos", async () => {
    expect(await fotoDeDatos(contexto, { tablas: ["pagos", "pedidos_ubicacion", "pedido_detalle"] })).toEqual(antes)
    expect(await ventaGuardada(ventaAnterior.venta_id)).toEqual([{ subtotal: 100, isv: 15, total: 115, cargo: 1.96 }])
  })

  it("solo crea o cambia las funciones, tablas, columnas y disparadores que dice", async () => {
    expect(sinLoNuevo(await estructuraPublica(contexto.db))).toEqual(sinLoNuevo(estructuraAntes))
  })

  it("la parte interna es la registrar_venta_con_medios de antes, sin un cambio", async () => {
    expect(soloCodigo(await cuerpoDe(contexto.db, `public.${FIRMA_INTERNA}`))).toBe(soloCodigo(cuerpoViejo))
  })

  it("la aplicación ejecuta las de siempre y las de la caja; las internas, nadie", async () => {
    const puede = async (rol, firma) => (await filas("select has_function_privilege($1, $2, 'execute') as p", [rol, `public.${firma}`]))[0].p

    for (const firma of [
      FIRMA,
      "configurar_caja_de_ubicacion(uuid,boolean,boolean)",
      "estado_de_caja(uuid)",
      "abrir_caja(numeric,text,text,uuid)",
      "registrar_gasto_de_caja(text,numeric,text,uuid)",
      "registrar_retiro_de_caja(text,text,text,numeric,text,uuid)",
      "anular_movimiento_de_caja(uuid,text)",
      "cerrar_caja(uuid,numeric,text,text)",
      "corregir_caja(uuid,text,numeric,text)",
      "detalle_de_caja(uuid)",
      "historial_de_cajas(date,date,uuid)",
    ]) {
      expect([firma, await puede("authenticated", firma), await puede("anon", firma)]).toEqual([firma, true, false])
    }

    for (const firma of [
      FIRMA_INTERNA,
      "resumen_de_caja_entre(uuid,uuid,timestamp with time zone,timestamp with time zone)",
      "resumen_de_caja(uuid,timestamp with time zone)",
      "registrar_movimiento_de_caja(text,text,text,text,numeric,text,uuid)",
      "caja_en_json(uuid)",
      "inicio_del_dia_en_honduras(timestamp with time zone)",
    ]) {
      expect([firma, await puede("authenticated", firma), await puede("anon", firma)]).toEqual([firma, false, false])
    }
  })

  it("las tablas nuevas solo se leen; nadie escribe en ellas desde la aplicación", async () => {
    for (const tabla of TABLAS_NUEVAS) {
      const p = (await filas(
        `select has_table_privilege('authenticated', $1, 'select') as s, has_table_privilege('authenticated', $1, 'insert') as i,
                has_table_privilege('authenticated', $1, 'update') as u, has_table_privilege('authenticated', $1, 'delete') as d,
                has_table_privilege('anon', $1, 'select') as a,
                (select relrowsecurity from pg_class where oid = ('public.' || $1)::regclass) as rls`,
        [tabla]
      ))[0]

      expect([tabla, p]).toEqual([tabla, { s: true, i: false, u: false, d: false, a: false, rls: true }])
    }
  })

  it("la versión publicada sigue vendiendo igual: contado con tarjeta, reintento y crédito directo", async () => {
    const { db, e } = contexto
    const clave = randomUUID()
    const nueva = await venderComoLaVersionPublicada(contexto, TARJETA, clave)
    const repetida = await venderComoLaVersionPublicada(contexto, TARJETA, clave)

    expect(forma(nueva)).toEqual(forma(ventaAnterior))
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

    expect(pedido.pedido_id).toBeTruthy()

    const r = await sincronizar(db, e.vendedor.authId, ventaSinConexion(e))
    expect(r.venta_id).toBeTruthy()
    expect(await ventaGuardada(r.venta_id)).toEqual([{ subtotal: 200, isv: 30, total: 230, cargo: 0 }])
  })

  it("se puede aplicar otra vez sin cambiar lo decidido ni lo registrado", async () => {
    const { db, e } = contexto

    await filaComo(db, e.admin.authId, "select public.configurar_caja_de_ubicacion($1, true, false) as r", [e.camion1])
    await db.query("update usuarios set ubicacion_id = $2 where id = $1", [e.admin.usuario, e.camion1])
    const caja = await filaComo(db, e.admin.authId, "select public.abrir_caja(100, '', $1) as r", [randomUUID()])

    await aplicarMigracion(db, MIGRACION)

    expect(await filas("select usa_caja_diaria, exige_apertura_de_caja from ubicaciones where id = $1", [e.camion1])).toEqual([
      { usa_caja_diaria: true, exige_apertura_de_caja: false },
    ])
    expect(await filas("select estado, efectivo_inicial::float8 as e from cajas where id = $1", [caja.id])).toEqual([{ estado: "abierta", e: 100 }])
    expect(await filas("select count(*)::int as n from cambios_de_caja_por_ubicacion")).toEqual([{ n: 1 }])
    expect(soloCodigo(await cuerpoDe(db, `public.${FIRMA_INTERNA}`))).toBe(soloCodigo(cuerpoViejo))
  })
})
