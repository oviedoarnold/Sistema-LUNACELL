/*
  0059 aplicada sobre una base con la 0058 y operaciones, como en producción. El
  vendedor de Camión 01 vendió, cobró y cotizó y después lo pasaron a la Tienda: la
  cartera nace solo de la evidencia (ventas, cobros y saldos iniciales), nunca de la
  ubicación actual de quien registró al cliente. Ninguna fila comercial cambia; lo
  que no se reemplaza queda idéntico.
*/

import { randomUUID } from "node:crypto"

import { describe, it, expect, beforeAll } from "vitest"

import { aplicarMigracion, filaComo, consultarComo } from "./arnes.mjs"
import { crearVendedor } from "./fixtures.mjs"
import { baseConOperaciones, fotoDeDatos } from "./migracion-sobre-operaciones.mjs"

const contexto = baseConOperaciones("0058_saldos_iniciales_cuentas_por_cobrar.sql")
const MIGRACION = "0059_clientes_por_ubicacion.sql"
const TABLAS = ["pagos", "abonos", "precios_por_cliente", "saldos_iniciales_cliente", "abonos_saldo_inicial", "detalle_cotizacion", "pedidos_ubicacion"]
const NUEVAS = ["clientes_ubicaciones", "cambios_de_cartera"]
const CON_POLITICAS_NUEVAS = ["clientes", "precios_por_cliente", "cotizaciones", "detalle_cotizacion", ...NUEVAS]
const DISPARADORES_NUEVOS = [
  "ventas_cliente_de_cartera", "pedidos_cliente_del_destino", "saldos_iniciales_en_cartera", "cotizaciones_de_la_ubicacion",
  "cambios_de_cartera_no_cambia", "cambios_de_cartera_no_se_vacia", "clientes_ubicaciones_no_se_vacia", "impedir_escritura_del_contador",
]
const GUARDAR = "guardar_precios_de_cliente(uuid,jsonb)"

const filas = async (consulta, valores) => (await contexto.db.query(consulta, valores)).rows
const como = (authId, consulta, valores) => filaComo(contexto.db, authId, consulta, valores)

const funciones = () =>
  filas(`select p.oid::regprocedure::text as firma, replace(p.prosrc, chr(13), '') as cuerpo, p.prosecdef, p.provolatile,
                p.proconfig::text as config, p.proacl::text as acl, p.proowner::regrole::text as dueno
           from pg_proc p where p.pronamespace = 'public'::regnamespace order by 1`)

const permisosDeLaBase = async () => ({
  politicas: (await filas("select tablename, policyname, cmd, roles::text, qual, with_check from pg_policies where schemaname = 'public' order by 1, 2"))
    .filter((p) => !CON_POLITICAS_NUEVAS.includes(p.tablename)),
  tablas: (await filas("select table_name, grantee, privilege_type from information_schema.role_table_grants where table_schema = 'public' order by 1, 2, 3"))
    .filter((g) => !NUEVAS.includes(g.table_name)),
  rls: (await filas("select relname, relrowsecurity, relforcerowsecurity from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' order by 1"))
    .filter((t) => !NUEVAS.includes(t.relname)),
  disparadores: (await filas(`select tgrelid::regclass::text as tabla, tgname, pg_get_triggerdef(oid) as def from pg_trigger
                               where not tgisinternal and tgrelid::regclass::text not like '%.%' order by 1, 2`))
    .filter((t) => !NUEVAS.includes(t.tabla) && !(DISPARADORES_NUEVOS.includes(t.tgname) && t.tabla !== "clientes")),
  asignados: await filas("select usuario_id, empresa_id, seccion from permisos_usuario order by 1, 3"),
})

const sinColumnas = (foto) => ({
  ...foto,
  ventas: foto.ventas.map(({ usuario_nombre, ...resto }) => resto),
  cotizaciones: foto.cotizaciones.map(({ ubicacion_id, ...resto }) => resto),
})

describe("la 0059 sobre una base con ventas, cobros, saldos y cotizaciones", () => {
  const ids = {}
  let antes
  let funcionesAntes
  let permisosAntes

  beforeAll(async () => {
    const { db, e } = contexto
    const cliente = async (nombre) => (await db.query("insert into clientes (empresa_id, nombre) values ($1, $2) returning id", [e.empresa, nombre])).rows[0].id

    await db.query("insert into permisos_usuario (usuario_id, empresa_id, seccion) values ($1, $2, 'sales-history')", [e.vendedor.usuario, e.empresa])
    await como(
      e.vendedor.authId,
      `select public.registrar_venta_con_medios(p_items => $1::jsonb, p_forma_pago => 'credito', p_cobros => null,
         p_cliente_id => $2, p_fecha_vencimiento => '2030-01-01') as r`,
      [JSON.stringify([{ producto_id: e.cargador.id, cantidad: 2 }]), e.clienteId]
    )
    await como(e.vendedor.authId, "select public.registrar_pago_con_medios($1, 50, $2::jsonb, $3) as r", [e.clienteId, JSON.stringify([{ medio: "efectivo", monto: 50 }]), randomUUID()])

    ids.conSaldo = await cliente("Cliente con saldo en Camión 02")
    ids.sinOperaciones = await cliente("Cliente registrado por el vendedor, sin operaciones")
    await como(e.admin.authId, "select public.registrar_saldo_inicial($1, $2, 300, '2025-12-31'::date, 'Libro', $3) as r", [ids.conSaldo, e.camion2, randomUUID()])
    await db.query(
      "insert into cotizaciones (empresa_id, usuario_id, numero, correlativo, total, cliente_id) values ($1, $2, 'COT-1', 1, 100, $3)",
      [e.empresa, e.vendedor.usuario, e.clienteId]
    )

    // El caso real: al vendedor de la ruta lo pasan a la Tienda antes de migrar.
    await db.query("update usuarios set ubicacion_id = $2 where id = $1", [e.vendedor.usuario, e.tienda])

    antes = sinColumnas({ ...(await fotoDeDatos(contexto, { tablas: TABLAS })), cotizaciones: await filas("select * from cotizaciones order by id") })
    funcionesAntes = await funciones()
    permisosAntes = await permisosDeLaBase()

    await aplicarMigracion(db, MIGRACION)
  })

  it("la cartera sale solo de la evidencia, con su fecha, y no de la ubicación actual del vendedor", async () => {
    const { e } = contexto

    expect(await filas("select cliente_id, ubicacion_id, origen, activa, creado_por from clientes_ubicaciones order by ubicacion_id = $1 desc", [e.camion1])).toEqual([
      { cliente_id: e.clienteId, ubicacion_id: e.camion1, origen: "evidencia", activa: true, creado_por: null },
      { cliente_id: ids.conSaldo, ubicacion_id: e.camion2, origen: "evidencia", activa: true, creado_por: null },
    ])
    expect(await filas("select count(*)::int as n from clientes_ubicaciones where ubicacion_id = $1", [e.tienda])).toEqual([{ n: 0 }])
    expect(await filas("select count(*)::int as n from clientes_ubicaciones where cliente_id = $1", [ids.sinOperaciones])).toEqual([{ n: 0 }])

    const [{ igual }] = await filas(
      `select c.creado_en = (select min(fecha) from ventas v where v.cliente_id = c.cliente_id and v.ubicacion_id = c.ubicacion_id) as igual
         from clientes_ubicaciones c where c.cliente_id = $1`,
      [e.clienteId]
    )
    expect(igual).toBe(true)
    expect(await filas("select count(*)::int as n from cambios_de_cartera")).toEqual([{ n: 0 }])
  })

  it("no cambia ninguna fila; las columnas nuevas quedan vacías en lo anterior", async () => {
    const despues = { ...(await fotoDeDatos(contexto, { tablas: TABLAS })), cotizaciones: await filas("select * from cotizaciones order by id") }

    expect(sinColumnas(despues)).toEqual(antes)
    expect(despues.ventas.every((v) => v.usuario_nombre === null)).toBe(true)
    expect(despues.cotizaciones.every((c) => c.ubicacion_id === null)).toBe(true)
  })

  it("las funciones que no se reemplazan quedan idénticas; guardar precios es la de la 0057 con un solo bloque", async () => {
    const despues = await funciones()
    const porFirma = new Map(despues.map((f) => [f.firma, f]))
    const nombre = (firma) => firma.slice(0, firma.indexOf("("))

    for (const f of funcionesAntes) {
      if (f.firma !== GUARDAR) expect(porFirma.get(f.firma)).toEqual(f)
    }

    expect(despues.map((f) => nombre(f.firma)).filter((n) => !funcionesAntes.some((f) => nombre(f.firma) === n)).sort()).toEqual([
      "asociar_a_cartera", "asociar_cliente_a_ubicacion", "bitacora_de_cartera_inmutable", "buscar_cliente_por_rtn",
      "cliente_asociado", "cliente_en_mi_cartera", "cotizacion_de_la_ubicacion", "cotizacion_visible", "crear_cliente",
      "desasociar_cliente_de_ubicacion", "pedido_con_cliente_del_destino", "saldo_inicial_en_cartera", "venta_con_cliente_de_cartera",
    ])

    const antesG = funcionesAntes.find((f) => f.firma === GUARDAR)
    const despuesG = porFirma.get(GUARDAR)
    const inicio = despuesG.cuerpo.indexOf("\n  -- 0059:")
    const fin = despuesG.cuerpo.indexOf("end if;\n", inicio) + "end if;\n".length
    const bloque = despuesG.cuerpo.slice(inicio, fin)

    expect(inicio).toBeGreaterThan(0)
    expect(despuesG.cuerpo.replace(bloque, "")).toBe(antesG.cuerpo)
    expect(bloque).toMatch(/cliente_en_mi_cartera\(p_cliente\)[\s\S]*errcode = '42501'/)
    expect({ ...despuesG, cuerpo: null }).toEqual({ ...antesG, cuerpo: null })
  })

  it("solo cambian las políticas de clientes, precios y cotizaciones, y el alta directa de clientes", async () => {
    const despues = await permisosDeLaBase()
    const sinAlta = permisosAntes.tablas.filter((g) => !(g.table_name === "clientes" && g.grantee === "authenticated" && g.privilege_type === "INSERT"))

    expect({ ...despues, tablas: null }).toEqual({ ...permisosAntes, tablas: null })
    expect(despues.tablas).toEqual(sinAlta)
    expect(await filas("select policyname, cmd from pg_policies where tablename = 'clientes' order by 1")).toEqual([
      { policyname: "clientes_cambio", cmd: "UPDATE" },
      { policyname: "clientes_lectura", cmd: "SELECT" },
    ])
    expect(await filas("select count(*)::int as n from pg_policies where tablename = 'clientes' and policyname = 'clientes_alta'")).toEqual([{ n: 0 }])
  })

  it("las tablas nuevas: solo lectura para la aplicación, con RLS y sin nada para anónimos", async () => {
    expect(await filas(`select table_name, grantee, privilege_type from information_schema.role_table_grants
                         where table_name = any ($1) and grantee in ('anon', 'authenticated', 'PUBLIC') order by 1, 2, 3`, [NUEVAS])).toEqual(
      NUEVAS.slice().sort().map((t) => ({ table_name: t, grantee: "authenticated", privilege_type: "SELECT" }))
    )
    expect(await filas("select relname, relrowsecurity from pg_class where relname = any ($1) order by 1", [NUEVAS])).toEqual(
      NUEVAS.slice().sort().map((t) => ({ relname: t, relrowsecurity: true }))
    )
  })

  it("después de migrar, el vendedor reasignado ya no ve el cliente de la ruta y la ruta conserva todo", async () => {
    const { e } = contexto
    const ruta = await crearVendedor(contexto.db, { empresa: e.empresa, ubicacion: e.camion1, permisos: ["pos", "clients"] })
    const ve = (quien, consulta, valores) => consultarComo(contexto.db, quien.authId, consulta, valores)

    expect((await ve(e.vendedor, "select 1 from clientes where id = $1", [e.clienteId])).rowCount).toBe(0)
    expect((await ve(ruta, "select 1 from clientes where id = $1", [e.clienteId])).rowCount).toBe(1)
    expect((await ve(e.vendedor, "select 1 from cotizaciones")).rowCount).toBe(0)
    expect((await ve(e.admin, "select 1 from cotizaciones")).rowCount).toBe(1)
  })
})
