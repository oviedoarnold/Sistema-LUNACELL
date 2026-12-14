/*
  0063 aplicada sobre una base con la 0062 y operaciones, como en producción: ventas, un
  pedido facturado, productos con códigos históricos y, además, categorías, marcas y
  códigos ya asignados por el administrador. La migración solo agrega funciones: no
  cambia ninguna otra función, política, tabla ni fila; la versión publicada sigue
  vendiendo, configurando y generando igual; y se puede aplicar otra vez.
*/

import { randomUUID } from "node:crypto"

import { describe, it, expect, beforeAll } from "vitest"

import { aplicarMigracion, filaComo } from "./arnes.mjs"
import { crearVendedor } from "./fixtures.mjs"
import { baseConOperaciones, fotoDeDatos, pedirEntrega, salidasDeLaAplicacion, venderComoLaVersionPublicada } from "./migracion-sobre-operaciones.mjs"

const contexto = baseConOperaciones("0062_codigos_sku_por_categoria.sql")
const MIGRACION = "0063_categorias_y_marcas_desde_productos.sql"
const TABLAS = ["pagos", "abonos", "pedidos_ubicacion", "pedido_detalle", "movimientos_inventario", "categorias_producto", "marcas_producto"]

// Los números asignados no tienen id: se ordenan por su llave.
const asignados = () => filas("select * from codigos_de_producto_asignados order by empresa_id, categoria_id, numero")

const NUEVAS = [
  "bloque_para_categoria_nueva(uuid,text)",
  "crear_categoria_de_producto(text,text)",
  "crear_marca_de_producto(text,text)",
  "usuario_que_crea_categorias()",
]

// Las únicas que la sesión puede ejecutar; las demás son internas.
const DE_LA_SESION = ["crear_categoria_de_producto(text,text)", "crear_marca_de_producto(text,text)"]

const filas = async (consulta, valores) => (await contexto.db.query(consulta, valores)).rows

const EFECTIVO = [{ medio: "efectivo", monto: 115 }]


const funciones = () =>
  filas(`select replace(p.oid::regprocedure::text, 'public.', '') as firma, md5(p.prosrc) as cuerpo, p.prosecdef, p.provolatile,
                p.proconfig::text as config, p.proacl::text as acl
           from pg_proc p where p.pronamespace = 'public'::regnamespace order by 1`)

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

describe("la 0063 sobre una base con la 0062 y operaciones", () => {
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

    for (const codigo of ["LCCOBERESAM", "LCVIDRIOCJ01", "LC-CAR-SAM-10004"]) {
      await db.query("insert into productos (empresa_id, codigo, nombre, categoria, precio) values ($1, $2, 'Histórico', 'vidrio', 10)", [e.empresa, codigo])
    }

    // Lo que el administrador ya configuró y generó con la 0062.
    cargadores = (await filaComo(db, e.admin.authId, "select public.guardar_categoria_de_producto(null, 'Cargadores', 'CAR', 1, true) as r")).id
    samsung = (await filaComo(db, e.admin.authId, "select public.guardar_marca_de_producto(null, 'Samsung', 'SAM', true) as r")).id
    await filaComo(db, e.admin.authId, "select public.guardar_marca_de_producto(null, 'Vieja', 'VIE', false) as r")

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

  it("agrega sus cuatro funciones y deja todas las demás idénticas, incluidas las 18 de la 0062", async () => {
    const despues = await funciones()
    const nuevas = despues.filter((f) => !funcionesAntes.some((a) => a.firma === f.firma)).map((f) => f.firma)

    expect(nuevas.sort()).toEqual(NUEVAS)
    expect(funcionesAntes).toEqual(despues.filter((f) => funcionesAntes.some((a) => a.firma === f.firma)))
  })

  it("las nuevas usan search_path vacío; la sesión ejecuta solo las dos de alta; anon ninguna", async () => {
    const nuevas = (await funciones()).filter((f) => NUEVAS.includes(f.firma))

    expect(nuevas.every((f) => f.config === '{"search_path=\\"\\""}')).toBe(true)
    expect(nuevas.filter((f) => f.prosecdef).map((f) => f.firma).sort()).toEqual([
      "crear_categoria_de_producto(text,text)",
      "crear_marca_de_producto(text,text)",
      "usuario_que_crea_categorias()",
    ])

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

  it("no cambia ninguna fila, tabla, privilegio ni política", async () => {
    expect({ ...(await fotoDeDatos(contexto, { tablas: TABLAS })), asignados: await asignados() }).toEqual(antes)
    expect(await politicas()).toEqual(politicasAntes)
    expect(await esquema()).toEqual(esquemaAntes)
  })

  it("las pantallas de la versión publicada dan lo mismo", async () => {
    const facturado = (await filas("select id from pedidos_ubicacion where estado = 'facturado' order by entregado_en desc limit 1"))[0].id

    expect(await salidasDeLaAplicacion(contexto, facturado)).toEqual(salidasAntes)
  })

  it("la versión publicada sigue vendiendo, configurando y generando igual", async () => {
    const { db, e } = contexto
    const repetida = await venderComoLaVersionPublicada(contexto, EFECTIVO, claveDeVenta)

    expect(repetida.repetida).toBe(true)
    expect((await sugerir(conProducts.authId, cargadores, samsung)).codigo).toBe("LC-CAR-SAM-10002")
    expect((await filaComo(db, e.admin.authId, "select public.guardar_categoria_de_producto(null, 'Cables', 'CAB', null, true) as r")).bloque).toBe(2)
    expect(await filaComo(db, e.admin.authId, "select public.catalogo_de_codigos() as r")).toHaveProperty("bloques_libres")
  })

  it("con la 0063 el vendedor crea y genera; los códigos históricos no cambian", async () => {
    const { db } = contexto
    const productosAntes = await filas("select id, codigo from productos order by id")
    const aud = await filaComo(db, conProducts.authId, "select public.crear_categoria_de_producto('Auriculares', 'AUD') as r")
    const gen = await filaComo(db, conProducts.authId, "select public.crear_marca_de_producto('Genérica', 'GEN') as r")

    expect(aud.bloque).toBe(3)
    expect((await sugerir(conProducts.authId, aud.id, gen.id)).codigo).toBe("LC-AUD-GEN-30001")
    expect(await filas("select id, codigo from productos order by id")).toEqual(productosAntes)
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
