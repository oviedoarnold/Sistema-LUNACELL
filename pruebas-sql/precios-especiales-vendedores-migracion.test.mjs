/*
  0057 aplicada sobre una base con la 0056 y operaciones, como en producción:
  ventas y precios especiales guardados por el administrador con la versión
  anterior. Los precios existentes quedan intactos, con actualizado_por en NULL
  (no se sabe quién los puso); ninguna otra fila, función, política o privilegio
  cambia; la versión publicada sigue guardando y vendiendo igual.
*/

import { describe, it, expect, beforeAll } from "vitest"

import { aplicarMigracion, consultarComo } from "./arnes.mjs"
import { baseConOperaciones, fotoDeDatos, venderComoLaVersionPublicada, firmaDe, cuerpoDe } from "./migracion-sobre-operaciones.mjs"
import { crearCliente, crearVendedor } from "./fixtures.mjs"

const contexto = baseConOperaciones("0056_recepcion_de_traslados.sql")
const MIGRACION = "0057_precios_especiales_vendedores.sql"
const CAMBIA = "guardar_precios_de_cliente"
const TABLAS = ["pagos", "abonos", "movimientos_inventario", "traslados", "regalias_venta"]

const filas = async (consulta, valores) => (await contexto.db.query(consulta, valores)).rows
const falla = (promesa) => promesa.then(() => null, (error) => error)

const guardar = (authId, cliente, lista) =>
  consultarComo(contexto.db, authId, "select public.guardar_precios_de_cliente($1, $2::jsonb) as r", [cliente, JSON.stringify(lista)])

const precios = () => filas("select id, empresa_id, cliente_id, producto_id, precio, creado_en, actualizado_en from precios_por_cliente order by id")

// Todo el código de las funciones, menos la que cambia.
const funciones = () =>
  filas(`select p.oid::regprocedure::text as firma, replace(p.prosrc, chr(13), '') as cuerpo, p.prosecdef, p.proconfig::text as config,
                p.proacl::text as acl, p.proowner::regrole::text as dueno
           from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname <> '${CAMBIA}' order by 1`)

const permisosDeLaBase = async () => ({
  politicas: await filas("select tablename, policyname, cmd, roles::text, qual, with_check from pg_policies where schemaname = 'public' order by 1, 2"),
  tablas: await filas("select table_name, grantee, privilege_type from information_schema.role_table_grants where table_schema = 'public' order by 1, 2, 3"),
  columnas: await filas(`select table_name, column_name, grantee, privilege_type from information_schema.column_privileges
                          where table_schema = 'public' and not (table_name = 'precios_por_cliente' and column_name = 'actualizado_por')
                          order by 1, 2, 3, 4`),
  rls: await filas("select relname, relrowsecurity, relforcerowsecurity from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' order by 1"),
  disparadores: await filas(`select tgrelid::regclass::text as tabla, tgname, pg_get_triggerdef(oid) as def from pg_trigger
                              where tgrelid::regclass::text like 'precios_por_cliente%' and not tgisinternal order by 1, 2`),
  asignados: await filas("select usuario_id, empresa_id, seccion from permisos_usuario order by 1, 3"),
})

// La función que cambia: misma firma, respuesta, SECURITY DEFINER, search_path, dueño y permisos.
const atributos = async () =>
  (
    await filas(`select p.oid::regprocedure::text as firma, pg_get_function_result(p.oid) as resultado, p.prosecdef,
                        p.proconfig::text as config, p.proacl::text as acl, p.proowner::regrole::text as dueno
                   from pg_proc p where p.proname = '${CAMBIA}' and p.pronamespace = 'public'::regnamespace`)
  )[0]

describe("la 0057 sobre una base con ventas y precios especiales", () => {
  let antes
  let preciosAntes
  let funcionesAntes
  let permisosAntes
  let atributosAntes
  let cuerpoAntes
  let vendedor
  let otroCliente

  beforeAll(async () => {
    const { db, e } = contexto

    await guardar(e.admin.authId, e.clienteId, [{ producto_id: e.cargador.id, precio: 80 }, { producto_id: e.cubo.id, precio: 45 }])
    otroCliente = await crearCliente(db, e.empresa, "Otro cliente")
    await guardar(e.admin.authId, otroCliente, [{ producto_id: e.cargador.id, precio: 90 }])
    vendedor = await crearVendedor(db, { empresa: e.empresa, ubicacion: e.camion1, permisos: ["pos", "clients"] })

    // Antes de la 0057 el vendedor con permiso de Clientes no podía.
    expect((await falla(guardar(vendedor.authId, otroCliente, []))).code).toBe("42501")

    await venderComoLaVersionPublicada(contexto, [{ medio: "efectivo", monto: 92 }])

    antes = await fotoDeDatos(contexto, { tablas: TABLAS })
    preciosAntes = await precios()
    funcionesAntes = await funciones()
    permisosAntes = await permisosDeLaBase()
    atributosAntes = await atributos()
    cuerpoAntes = await cuerpoDe(db, await firmaDe(db, CAMBIA))

    await aplicarMigracion(db, MIGRACION)
  })

  it("no cambia ninguna fila: los precios quedan como estaban y sin autor inventado", async () => {
    expect(await fotoDeDatos(contexto, { tablas: TABLAS })).toEqual(antes)
    expect(await precios()).toEqual(preciosAntes)
    expect(await filas("select count(*)::int as n from precios_por_cliente where actualizado_por is not null")).toEqual([{ n: 0 }])
  })

  it("solo cambia la regla de guardar_precios_de_cliente: sus atributos y las demás funciones siguen iguales", async () => {
    const { db } = contexto

    expect(await funciones()).toEqual(funcionesAntes)
    expect(await atributos()).toEqual(atributosAntes)
    expect(await cuerpoDe(db, await firmaDe(db, CAMBIA))).not.toBe(cuerpoAntes)
  })

  it("no amplía políticas, privilegios, RLS ni permisos asignados: la tabla sigue sin escritura directa", async () => {
    expect(await permisosDeLaBase()).toEqual(permisosAntes)
    expect(await filas(`select privilege_type from information_schema.role_table_grants
                         where table_name = 'precios_por_cliente' and grantee = 'authenticated'`)).toEqual([{ privilege_type: "SELECT" }])
  })

  it("la versión publicada sigue guardando y vendiendo igual, y el vendedor con Clientes ya puede", async () => {
    const { e } = contexto

    await guardar(e.admin.authId, otroCliente, [{ producto_id: e.cargador.id, precio: 90 }])
    expect(await filas("select count(*)::int as n from precios_por_cliente where actualizado_por is not null")).toEqual([{ n: 0 }])

    await guardar(vendedor.authId, otroCliente, [{ producto_id: e.cargador.id, precio: 85 }])
    expect(await filas("select precio::float8 as precio, actualizado_por from precios_por_cliente where cliente_id = $1", [otroCliente])).toEqual([
      { precio: 85, actualizado_por: vendedor.usuario },
    ])

    expect((await venderComoLaVersionPublicada(contexto, [{ medio: "efectivo", monto: 92 }])).venta_id).toBeTruthy()
  })

  it("aplicarla otra vez no cambia nada", async () => {
    const despues = await precios()
    const permisos = await permisosDeLaBase()

    await aplicarMigracion(contexto.db, MIGRACION)

    expect(await precios()).toEqual(despues)
    expect(await permisosDeLaBase()).toEqual(permisos)
  })
})
