/*
  0068 aplicada sobre una base con la 0067 y operaciones, como llegaría a producción:
  ventas, un pedido facturado, productos con códigos históricos y categorías, marcas y
  códigos ya asignados. Solo reemplaza tres funciones, con la misma firma, el mismo
  modo y los mismos permisos de ejecución; no cambia ninguna otra función, política,
  tabla ni fila; la versión publicada (`main`) sigue vendiendo, configurando, creando y
  generando igual; y se puede aplicar otra vez.
*/

import { randomUUID } from "node:crypto"

import { describe, it, expect, beforeAll } from "vitest"

import { aplicarMigracion, filaComo } from "./arnes.mjs"
import { crearVendedor } from "./fixtures.mjs"
import { baseConOperaciones, fotoDeDatos, pedirEntrega, salidasDeLaAplicacion, venderComoLaVersionPublicada } from "./migracion-sobre-operaciones.mjs"

const contexto = baseConOperaciones("0067_cargo_por_ubicacion.sql")
const MIGRACION = "0068_categorias_y_marcas_desde_inventario.sql"
const TABLAS = ["pagos", "abonos", "pedidos_ubicacion", "pedido_detalle", "movimientos_inventario", "categorias_producto", "marcas_producto"]

const CAMBIADAS = [
  "eliminar_categoria_de_producto(uuid)",
  "guardar_categoria_de_producto(uuid,text,text,integer,boolean)",
  "guardar_marca_de_producto(uuid,text,text,boolean)",
]

const EFECTIVO = [{ medio: "efectivo", monto: 115 }]

const filas = async (consulta, valores) => (await contexto.db.query(consulta, valores)).rows

const asignados = () => filas("select * from codigos_de_producto_asignados order by empresa_id, categoria_id, numero")

const funciones = () =>
  filas(`select replace(p.oid::regprocedure::text, 'public.', '') as firma, md5(p.prosrc) as cuerpo, p.prosecdef, p.provolatile,
                p.proconfig::text as config, p.proacl::text as acl, pg_get_function_result(p.oid) as resultado
           from pg_proc p where p.pronamespace = 'public'::regnamespace order by 1`)

const sinCuerpo = (lista) => lista.map(({ cuerpo, ...resto }) => resto)

const politicas = () => filas("select tablename, policyname, cmd, roles::text, qual, with_check from pg_policies where schemaname = 'public' order by 1, 2")

// Columnas, restricciones, índices, disparadores y privilegios de las tablas públicas.
const esquema = () =>
  filas(`select md5(string_agg(x, '|' order by x)) as huella from (
           select 'c:' || table_name || '.' || column_name || ':' || data_type || ':' || is_nullable || ':' || coalesce(column_default, '') as x
             from information_schema.columns where table_schema = 'public'
           union all select 'r:' || conrelid::regclass::text || '.' || conname || ':' || pg_get_constraintdef(oid) from pg_constraint where connamespace = 'public'::regnamespace
           union all select 'i:' || indexname || ':' || indexdef from pg_indexes where schemaname = 'public'
           union all select 't:' || tgrelid::regclass::text || '.' || tgname || ':' || tgenabled::text from pg_trigger where not tgisinternal and tgrelid::regclass::text not like 'auth.%'
           union all select 'g:' || table_name || ':' || grantee || ':' || privilege_type from information_schema.role_table_grants where table_schema = 'public'
         ) t`)

const sugerir = (authId, categoria, marca) => filaComo(contexto.db, authId, "select public.sugerir_codigo_de_producto($1, $2) as r", [categoria, marca])

describe("la 0068 sobre una base con la 0067 y operaciones", () => {
  let antes
  let funcionesAntes
  let politicasAntes
  let esquemaAntes
  let salidasAntes
  let claveDeVenta
  let cargadores
  let samsung
  let conProducts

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

    for (const codigo of ["LCCOBERESAM", "LCVIDRIOCJ01"]) {
      await db.query("insert into productos (empresa_id, codigo, nombre, categoria, precio) values ($1, $2, 'Histórico', 'Cargadores', 10)", [e.empresa, codigo])
    }

    // Lo que ya está configurado y generado antes de instalar.
    cargadores = (await filaComo(db, e.admin.authId, "select public.guardar_categoria_de_producto(null, 'Cargadores', 'CAR', 1, true) as r")).id
    samsung = (await filaComo(db, e.admin.authId, "select public.guardar_marca_de_producto(null, 'Samsung', 'SAM', true) as r")).id

    const { codigo } = await sugerir(conProducts.authId, cargadores, samsung)
    await filaComo(
      db,
      conProducts.authId,
      `select public.crear_producto_con_codigo(p_clave => $1, p_categoria => $2, p_marca => $3, p_codigo => $4, p_nombre => 'Cubo',
         p_precio => 120, p_costo => null, p_stock_minimo => 5, p_proveedor => null, p_ubicacion => null, p_existencia => 0) as r`,
      [randomUUID(), cargadores, samsung, codigo]
    )

    antes = { ...(await fotoDeDatos(contexto, { tablas: TABLAS })), asignados: await asignados() }
    funcionesAntes = await funciones()
    politicasAntes = await politicas()
    esquemaAntes = await esquema()
    salidasAntes = await salidasDeLaAplicacion(contexto, facturado.pedido_id)

    await aplicarMigracion(db, MIGRACION)
  })

  it("solo cambia el cuerpo de sus tres funciones: ni firma, ni modo, ni search_path, ni permisos de ejecución; ninguna nueva", async () => {
    const despues = await funciones()
    const distintas = despues.filter((f) => funcionesAntes.find((a) => a.firma === f.firma)?.cuerpo !== f.cuerpo).map((f) => f.firma)

    expect(despues.map((f) => f.firma)).toEqual(funcionesAntes.map((f) => f.firma))
    expect(distintas.sort()).toEqual(CAMBIADAS)
    expect(sinCuerpo(despues)).toEqual(sinCuerpo(funcionesAntes))
  })

  it("no cambia ninguna fila, tabla, privilegio ni política", async () => {
    expect({ ...(await fotoDeDatos(contexto, { tablas: TABLAS })), asignados: await asignados() }).toEqual(antes)
    expect(await politicas()).toEqual(politicasAntes)
    expect(await esquema()).toEqual(esquemaAntes)
  })

  it("las pantallas de la versión publicada dan lo mismo", async () => {
    const facturado = (await filas("select id from pedidos_ubicacion where estado = 'facturado' order by entregado_en desc limit 1"))[0].id

    expect(await salidasDeLaAplicacion(contexto, facturado)).toEqual(salidasAntes)
  })

  it("la versión publicada sigue vendiendo, configurando, creando y generando igual", async () => {
    const { db, e } = contexto
    const repetida = await venderComoLaVersionPublicada(contexto, EFECTIVO, claveDeVenta)

    expect(repetida.repetida).toBe(true)
    expect((await sugerir(conProducts.authId, cargadores, samsung)).codigo).toBe("LC-CAR-SAM-10002")

    // Configuración (administrador): la respuesta trae lo de siempre y, además, `productos`.
    const cables = await filaComo(db, e.admin.authId, "select public.guardar_categoria_de_producto(null, 'Cables', 'CAB', null, true) as r")
    expect(cables).toMatchObject({ bloque: 2, rango_desde: 20001, rango_hasta: 29999 })
    expect(await filaComo(db, e.admin.authId, "select public.guardar_marca_de_producto(null, 'Apple', 'APP', true) as r")).toHaveProperty("id")
    await filaComo(db, e.admin.authId, "select public.eliminar_categoria_de_producto($1) as r", [cables.id])

    // Formulario de producto (0063).
    const aud = await filaComo(db, conProducts.authId, "select public.crear_categoria_de_producto('Auriculares', 'AUD') as r")
    const gen = await filaComo(db, conProducts.authId, "select public.crear_marca_de_producto('Genérica', 'GEN') as r")
    expect((await sugerir(conProducts.authId, aud.id, gen.id)).codigo).toBe("LC-AUD-GEN-30001")
    expect(await filaComo(db, e.admin.authId, "select public.catalogo_de_codigos() as r")).toHaveProperty("bloques_libres")
  })

  it("con la 0068 el vendedor con «products» corrige el nombre y sus productos lo siguen; los códigos no cambian", async () => {
    const { db, e } = contexto
    const codigosAntes = await filas("select id, codigo from productos order by id")

    const r = await filaComo(db, conProducts.authId, "select public.guardar_categoria_de_producto($1, 'Cargadores de pared', 'CAR', null, true) as r", [cargadores])

    expect(r.productos).toBe(3)
    expect(await filas("select count(*)::int as n from productos where empresa_id = $1 and categoria = 'Cargadores'", [e.empresa])).toEqual([{ n: 0 }])
    expect(await filas("select id, codigo from productos order by id")).toEqual(codigosAntes)
    expect((await sugerir(conProducts.authId, cargadores, samsung)).codigo).toBe("LC-CAR-SAM-10002")
  })

  it("se puede aplicar otra vez sin cambiar nada", async () => {
    const funcionesDespues = await funciones()
    const datos = { ...(await fotoDeDatos(contexto, { tablas: TABLAS })), asignados: await asignados() }

    await aplicarMigracion(contexto.db, MIGRACION)

    expect(await funciones()).toEqual(funcionesDespues)
    expect(await politicas()).toEqual(politicasAntes)
    expect(await esquema()).toEqual(esquemaAntes)
    expect({ ...(await fotoDeDatos(contexto, { tablas: TABLAS })), asignados: await asignados() }).toEqual(datos)
  })
})
