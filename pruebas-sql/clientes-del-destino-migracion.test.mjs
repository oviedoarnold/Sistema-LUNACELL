/*
  0060 aplicada sobre una base con la 0059 y operaciones, como en producción: ventas,
  cobros, un pedido entregado y facturado, carteras y precios especiales. Solo agrega
  tres funciones; todo lo que ya existía (funciones, políticas, privilegios, tablas y
  datos) queda idéntico, y la versión publicada de la aplicación sigue funcionando.
*/

import { randomUUID } from "node:crypto"

import { describe, it, expect, beforeAll } from "vitest"

import { aplicarMigracion, filaComo } from "./arnes.mjs"
import { crearVendedor } from "./fixtures.mjs"
import { baseConOperaciones, fotoDeDatos, pedirEntrega } from "./migracion-sobre-operaciones.mjs"

const contexto = baseConOperaciones("0059_clientes_por_ubicacion.sql")
const MIGRACION = "0060_clientes_del_destino_para_pedidos.sql"
const NUEVAS = ["clientes_para_pedido(uuid)", "empresa_para_pedido_a(uuid)", "precios_de_pedido(uuid,uuid)"]
const TABLAS = [
  "pagos", "abonos", "pedidos_ubicacion", "pedido_detalle", "precios_por_cliente", "precios_por_ubicacion",
  "clientes_ubicaciones", "cambios_de_cartera", "cotizaciones",
]

const filas = async (consulta, valores) => (await contexto.db.query(consulta, valores)).rows
const como = (authId, consulta, valores) => filaComo(contexto.db, authId, consulta, valores)

const funciones = () =>
  filas(`select p.oid::regprocedure::text as firma, md5(p.prosrc) as cuerpo, p.prosecdef, p.provolatile,
                p.proconfig::text as config, p.proacl::text as acl, p.proowner::regrole::text as dueno
           from pg_proc p where p.pronamespace = 'public'::regnamespace order by 1`)

const esquema = async () => ({
  politicas: await filas("select tablename, policyname, cmd, roles::text, qual, with_check from pg_policies where schemaname = 'public' order by 1, 2"),
  tablas: await filas("select table_name, grantee, privilege_type from information_schema.role_table_grants where table_schema = 'public' order by 1, 2, 3"),
  columnas: await filas("select table_name, column_name, data_type, is_nullable, column_default from information_schema.columns where table_schema = 'public' order by 1, 2"),
  restricciones: await filas("select conrelid::regclass::text as tabla, conname, pg_get_constraintdef(oid) as def from pg_constraint where connamespace = 'public'::regnamespace order by 1, 2"),
  indices: await filas("select tablename, indexname, indexdef from pg_indexes where schemaname = 'public' order by 1, 2"),
  disparadores: await filas("select tgrelid::regclass::text as tabla, tgname, pg_get_triggerdef(oid) as def from pg_trigger where not tgisinternal order by 1, 2"),
  rls: await filas("select relname, relrowsecurity, relforcerowsecurity from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' order by 1"),
})

describe("la 0060 sobre una base con la 0059 y operaciones", () => {
  let antes
  let funcionesAntes
  let esquemaAntes
  let pedido

  beforeAll(async () => {
    const { db, e } = contexto
    const entrega = await crearVendedor(db, { empresa: e.empresa, ubicacion: e.camion2, permisos: ["pos"] })
    const destino = await crearVendedor(db, { empresa: e.empresa, ubicacion: e.camion1, permisos: ["pos"] })

    await como(e.admin.authId, "select public.guardar_precios_especiales($1, null, $2::jsonb) as r", [e.clienteId, JSON.stringify([{ producto_id: e.cargador.id, precio: 90 }])])
    await como(e.admin.authId, "select public.guardar_precios_especiales($1, $2, $3::jsonb) as r", [e.clienteId, e.camion1, JSON.stringify([{ producto_id: e.cargador.id, precio: 85 }])])
    await como(
      e.vendedor.authId,
      `select public.registrar_venta_con_medios(p_items => $1::jsonb, p_forma_pago => 'contado', p_cobros => $2::jsonb,
         p_cliente_id => $3, p_clave_idempotencia => $4) as r`,
      [JSON.stringify([{ producto_id: e.cargador.id, cantidad: 1 }]), JSON.stringify([{ medio: "efectivo", monto: 97.75 }]), e.clienteId, randomUUID()]
    )
    pedido = await pedirEntrega(contexto, entrega)("credito", [{ medio: "efectivo", monto: 20 }])
    await como(destino.authId, "select public.facturar_pedido($1) as r", [pedido.pedido_id])

    antes = await fotoDeDatos(contexto, { tablas: TABLAS })
    funcionesAntes = await funciones()
    esquemaAntes = await esquema()

    await aplicarMigracion(db, MIGRACION)
  })

  it("solo agrega las tres funciones; las demás quedan idénticas", async () => {
    const despues = await funciones()
    const nuevas = despues.filter((f) => !funcionesAntes.some((a) => a.firma === f.firma)).map((f) => f.firma.replace("public.", ""))

    expect(nuevas.sort()).toEqual(NUEVAS)
    expect(despues.filter((f) => funcionesAntes.some((a) => a.firma === f.firma))).toEqual(funcionesAntes)
  })

  it("no cambia tablas, columnas, restricciones, índices, disparadores, políticas, RLS ni privilegios", async () => {
    expect(await esquema()).toEqual(esquemaAntes)
  })

  it("no cambia ninguna fila", async () => {
    expect(await fotoDeDatos(contexto, { tablas: TABLAS })).toEqual(antes)
  })

  it("se puede aplicar otra vez sin cambiar nada", async () => {
    const funcionesDespues = await funciones()

    await aplicarMigracion(contexto.db, MIGRACION)

    expect(await funciones()).toEqual(funcionesDespues)
    expect(await esquema()).toEqual(esquemaAntes)
    expect(await fotoDeDatos(contexto, { tablas: TABLAS })).toEqual(antes)
  })

  it("la versión publicada sigue igual: identifica por RTN y entrega con el precio del destino", async () => {
    const { db, e } = contexto
    const entrega = await crearVendedor(db, { empresa: e.empresa, ubicacion: e.camion2, permisos: ["pos"] })
    const rtn = "0801199900077"

    await db.query("update clientes set rtn = $2 where id = $1", [e.clienteId, rtn])

    const hallado = await como(entrega.authId, "select public.buscar_cliente_por_rtn($1, $2) as r", [rtn, e.camion1])
    expect(hallado.estado).toBe("encontrado")
    expect(Number(hallado.precios[e.cargador.id])).toBe(85)

    const nuevo = await pedirEntrega(contexto, entrega)("credito", [])
    expect(Number((await filas("select precio from pedido_detalle where pedido_id = $1", [nuevo.pedido_id]))[0].precio)).toBe(85)
  })

  it("la nueva da los mismos precios que la publicada, y la cartera del destino", async () => {
    const { db, e } = contexto
    const entrega = await crearVendedor(db, { empresa: e.empresa, ubicacion: e.camion2, permisos: ["pos"] })

    expect(await como(entrega.authId, "select public.precios_de_pedido($1, $2) as r", [e.clienteId, e.camion1])).toEqual({ [e.cargador.id]: 85 })

    const cartera = (await filas("select cliente_id from clientes_ubicaciones where ubicacion_id = $1 and activa order by cliente_id", [e.camion1])).map((f) => f.cliente_id)
    const lista = await como(entrega.authId, "select coalesce(jsonb_agg(c.id order by c.id), '[]'::jsonb) as r from public.clientes_para_pedido($1) c", [e.camion1])

    expect(cartera).toContain(e.clienteId)
    expect(lista).toEqual(cartera)
  })
})
