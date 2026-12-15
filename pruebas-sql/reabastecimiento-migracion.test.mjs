/*
  0064 aplicada sobre una base con la 0063 y operaciones, como en producción: ventas, un
  pedido facturado, traslados, categorías, marcas y productos con código. La migración
  solo agrega tres tablas cerradas y sus funciones: no cambia ninguna otra función,
  política, tabla, columna, privilegio ni fila; no habilita ninguna ubicación ni pone
  mínimos; la versión publicada sigue vendiendo y creando productos igual; y se puede
  aplicar otra vez.
*/

import { randomUUID } from "node:crypto"

import { describe, it, expect, beforeAll } from "vitest"

import { aplicarMigracion, filaComo, consultarComo } from "./arnes.mjs"
import { crearVendedor } from "./fixtures.mjs"
import { baseConOperaciones, fotoDeDatos, pedirEntrega, salidasDeLaAplicacion, venderComoLaVersionPublicada } from "./migracion-sobre-operaciones.mjs"

const contexto = baseConOperaciones("0063_categorias_y_marcas_desde_productos.sql")
const MIGRACION = "0064_reabastecimiento_por_ubicacion.sql"
const TABLAS = [
  "pagos", "abonos", "pedidos_ubicacion", "pedido_detalle", "movimientos_inventario", "categorias_producto",
  "marcas_producto", "traslados", "usuarios", "ubicaciones", "proveedores",
]
const NUEVAS_TABLAS = ["cambios_de_reabastecimiento", "minimos_de_reabastecimiento", "ubicaciones_reabastecimiento"]

const NUEVAS = [
  "calculo_de_reabastecimiento(uuid,uuid[])",
  "configuracion_de_reabastecimiento()",
  "configurar_ubicacion_de_reabastecimiento(uuid,boolean)",
  "guardar_minimo_de_reabastecimiento(uuid,uuid,integer,integer)",
  "necesidades_de_reabastecimiento(uuid)",
  "quien_usa_reabastecimiento()",
  "resumen_de_reabastecimiento()",
  "ubicaciones_de_reabastecimiento_del_usuario()",
]

// Las que la sesión puede ejecutar; las demás son internas.
const DE_LA_SESION = [
  "configuracion_de_reabastecimiento()",
  "configurar_ubicacion_de_reabastecimiento(uuid,boolean)",
  "guardar_minimo_de_reabastecimiento(uuid,uuid,integer,integer)",
  "necesidades_de_reabastecimiento(uuid)",
  "resumen_de_reabastecimiento()",
]

const filas = async (consulta, valores) => (await contexto.db.query(consulta, valores)).rows

// Las tablas sin columna id, en un orden fijo.
const sinId = async () => ({
  permisos: await filas("select * from permisos_usuario order by usuario_id, seccion"),
  detalleDeTraslados: await filas("select * from traslado_detalle order by traslado_id, producto_id"),
  ubicaciones: await filas("select * from ubicaciones_reabastecimiento order by ubicacion_id"),
  minimos: await filas("select * from minimos_de_reabastecimiento order by ubicacion_id, producto_id"),
  cambios: await filas("select * from cambios_de_reabastecimiento order by id"),
})

const EFECTIVO = [{ medio: "efectivo", monto: 115 }]

const funciones = () =>
  filas(`select replace(p.oid::regprocedure::text, 'public.', '') as firma, md5(p.prosrc) as cuerpo, p.prosecdef, p.provolatile,
                p.proconfig::text as config, p.proacl::text as acl
           from pg_proc p where p.pronamespace = 'public'::regnamespace order by 1`)

const politicas = () => filas("select tablename, policyname, cmd, roles::text, qual, with_check from pg_policies where schemaname = 'public' order by 1, 2")

// Columnas, restricciones, índices, disparadores y privilegios de las tablas públicas, sin las nuevas.
const esquema = () =>
  filas(`select md5(string_agg(x, '|' order by x)) as huella from (
           select 'c:' || table_name || '.' || column_name || ':' || data_type || ':' || is_nullable || ':' || coalesce(column_default, '') as x
             from information_schema.columns where table_schema = 'public' and not (table_name = any($1))
           union all select 'r:' || conrelid::regclass::text || '.' || conname || ':' || pg_get_constraintdef(oid) from pg_constraint
                      where connamespace = 'public'::regnamespace and not (conrelid::regclass::text = any($1))
           union all select 'i:' || indexname || ':' || indexdef from pg_indexes where schemaname = 'public' and not (tablename = any($1))
           union all select 't:' || tgrelid::regclass::text || '.' || tgname || ':' || tgenabled::text from pg_trigger
                      where not tgisinternal and tgrelid::regclass::text not like 'auth.%' and not (tgrelid::regclass::text = any($1))
           union all select 'g:' || table_name || ':' || grantee || ':' || privilege_type from information_schema.role_table_grants
                      where table_schema = 'public' and not (table_name = any($1))
         ) t`, [NUEVAS_TABLAS])

describe("la 0064 sobre una base con la 0063 y operaciones", () => {
  let antes
  let funcionesAntes
  let politicasAntes
  let esquemaAntes
  let salidasAntes
  let claveDeVenta
  let conProducts
  let cargadores
  let samsung

  beforeAll(async () => {
    const { db, e } = contexto
    const entrega = await crearVendedor(db, { empresa: e.empresa, ubicacion: e.camion2, permisos: ["pos"] })
    const destino = await crearVendedor(db, { empresa: e.empresa, ubicacion: e.camion1, permisos: ["pos"] })
    const pedir = pedirEntrega(contexto, entrega)

    conProducts = await crearVendedor(db, { empresa: e.empresa, ubicacion: e.camion1, permisos: ["products"] })
    claveDeVenta = randomUUID()
    await venderComoLaVersionPublicada(contexto, EFECTIVO, claveDeVenta)

    const facturado = await pedir("credito", [{ medio: "efectivo", monto: 20 }])
    await filaComo(db, destino.authId, "select public.facturar_pedido($1) as r", [facturado.pedido_id])

    // Un traslado en camino, como los que hay en producción entre ubicaciones.
    await filaComo(db, e.admin.authId, "select public.registrar_traslado($1, $2, $3::jsonb, '') as r",
      [e.camion2, e.camion1, JSON.stringify([{ producto_id: e.cargador.id, cantidad: 2 }])])

    cargadores = (await filaComo(db, e.admin.authId, "select public.guardar_categoria_de_producto(null, 'Cargadores', 'CAR', 1, true) as r")).id
    samsung = (await filaComo(db, conProducts.authId, "select public.crear_marca_de_producto('Samsung', 'SAM') as r")).id

    antes = await fotoDeDatos(contexto, { tablas: TABLAS })
    antes.permisos = await filas("select * from permisos_usuario order by usuario_id, seccion")
    antes.detalleDeTraslados = await filas("select * from traslado_detalle order by traslado_id, producto_id")
    funcionesAntes = await funciones()
    politicasAntes = await politicas()
    esquemaAntes = await esquema()
    salidasAntes = await salidasDeLaAplicacion(contexto, facturado.pedido_id)

    await aplicarMigracion(db, MIGRACION)
  })

  it("agrega sus ocho funciones y deja todas las demás idénticas", async () => {
    const despues = await funciones()
    const nuevas = despues.filter((f) => !funcionesAntes.some((a) => a.firma === f.firma)).map((f) => f.firma)

    expect(nuevas.sort()).toEqual(NUEVAS)
    expect(funcionesAntes).toEqual(despues.filter((f) => funcionesAntes.some((a) => a.firma === f.firma)))
  })

  it("las nuevas usan search_path vacío; la sesión ejecuta solo las cinco públicas; anon ninguna", async () => {
    const nuevas = (await funciones()).filter((f) => NUEVAS.includes(f.firma))

    expect(nuevas.every((f) => f.config === '{"search_path=\\"\\""}')).toBe(true)
    expect(nuevas.filter((f) => !f.prosecdef).map((f) => f.firma)).toEqual(["calculo_de_reabastecimiento(uuid,uuid[])"])

    const ejecutables = await filas(
      `select replace(p.oid::regprocedure::text, 'public.', '') as firma,
              has_function_privilege('authenticated', p.oid, 'execute') as sesion,
              has_function_privilege('anon', p.oid, 'execute') as anonimo,
              has_function_privilege('public', p.oid, 'execute') as publico
         from pg_proc p where p.pronamespace = 'public'::regnamespace and replace(p.oid::regprocedure::text, 'public.', '') = any($1)`,
      [NUEVAS]
    )

    expect(ejecutables.filter((f) => f.sesion).map((f) => f.firma).sort()).toEqual(DE_LA_SESION)
    expect(ejecutables.filter((f) => f.anonimo || f.publico)).toEqual([])
  })

  it("las tres tablas nuevas tienen RLS, ningún privilegio para la sesión y el bloqueo del contador", async () => {
    const tablas = await filas(
      `select c.relname, c.relrowsecurity,
              has_table_privilege('authenticated', c.oid, 'select, insert, update, delete, truncate, references, trigger') as sesion,
              has_table_privilege('anon', c.oid, 'select, insert, update, delete, truncate, references, trigger') as anonimo,
              exists (select 1 from pg_trigger t where t.tgrelid = c.oid and t.tgname = 'impedir_escritura_del_contador') as contador
         from pg_class c where c.relnamespace = 'public'::regnamespace and c.relname = any($1) order by 1`, [NUEVAS_TABLAS])

    expect(tablas).toEqual(NUEVAS_TABLAS.map((relname) => ({ relname, relrowsecurity: true, sesion: false, anonimo: false, contador: true })))
  })

  it("la secuencia de la auditoría tampoco se puede usar desde la sesión ni anon", async () => {
    const [secuencia] = await filas(
      `select has_sequence_privilege('authenticated', 'public.cambios_de_reabastecimiento_id_seq', 'usage, select, update') as sesion,
              has_sequence_privilege('anon', 'public.cambios_de_reabastecimiento_id_seq', 'usage, select, update') as anonimo`
    )

    expect(secuencia).toEqual({ sesion: false, anonimo: false })
  })

  it("no cambia ninguna fila, tabla, privilegio ni política; no habilita nada ni pone mínimos", async () => {
    const { ubicaciones, minimos, cambios, ...sinIdAhora } = await sinId()
    expect({ ...(await fotoDeDatos(contexto, { tablas: TABLAS })), ...sinIdAhora }).toEqual(antes)
    expect({ ubicaciones, minimos, cambios }).toEqual({ ubicaciones: [], minimos: [], cambios: [] })
    expect(await politicas()).toEqual(politicasAntes)
    expect(await esquema()).toEqual(esquemaAntes)

    // Sin habilitar, ningún vendedor tiene el módulo.
    expect(await filaComo(contexto.db, contexto.e.vendedor.authId, "select public.resumen_de_reabastecimiento() as r")).toEqual({ acceso: false })
  })

  it("las pantallas de la versión publicada dan lo mismo", async () => {
    const facturado = (await filas("select id from pedidos_ubicacion where estado = 'facturado' order by entregado_en desc limit 1"))[0].id

    expect(await salidasDeLaAplicacion(contexto, facturado)).toEqual(salidasAntes)
  })

  it("la versión publicada sigue vendiendo y creando productos igual", async () => {
    const { db } = contexto
    const repetida = await venderComoLaVersionPublicada(contexto, EFECTIVO, claveDeVenta)

    expect(repetida.repetida).toBe(true)

    const { codigo } = await filaComo(db, conProducts.authId, "select public.sugerir_codigo_de_producto($1, $2) as r", [cargadores, samsung])
    const alta = await filaComo(
      db,
      conProducts.authId,
      `select public.crear_producto_con_codigo(p_clave => $1, p_categoria => $2, p_marca => $3, p_codigo => $4, p_nombre => 'Cubo',
         p_precio => 120, p_costo => null, p_stock_minimo => 5, p_proveedor => null, p_ubicacion => null, p_existencia => 0) as r`,
      [randomUUID(), cargadores, samsung, codigo]
    )

    expect(alta.codigo).toBe("LC-CAR-SAM-10001")
    expect((await filas("select stock_minimo from productos where id = $1", [alta.producto_id]))[0].stock_minimo).toBe(5)
  })

  it("con la 0064 habilitada, el traslado en camino ya cuenta como tránsito del destino", async () => {
    const { db, e } = contexto

    await filaComo(db, e.admin.authId, "select public.configurar_ubicacion_de_reabastecimiento($1, true) as r", [e.camion1])
    const fila = (await consultarComo(db, e.vendedor.authId, "select * from public.necesidades_de_reabastecimiento($1) where producto_id = $2", [e.camion1, e.cargador.id])).rows[0]

    expect(fila).toMatchObject({ estado: "sin_configurar", en_transito: 2 })
  })

  it("se puede aplicar otra vez sin cambiar nada", async () => {
    const funcionesDespues = await funciones()
    const datos = { ...(await fotoDeDatos(contexto, { tablas: TABLAS })), ...(await sinId()) }

    await aplicarMigracion(contexto.db, MIGRACION)

    expect(await funciones()).toEqual(funcionesDespues)
    expect(await politicas()).toEqual(politicasAntes)
    expect(await esquema()).toEqual(esquemaAntes)
    expect({ ...(await fotoDeDatos(contexto, { tablas: TABLAS })), ...(await sinId()) }).toEqual(datos)
  })
})
