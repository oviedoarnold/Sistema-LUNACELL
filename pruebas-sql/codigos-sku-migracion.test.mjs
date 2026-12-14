/*
  0062 aplicada sobre una base con la 0061 y operaciones, como en producción: ventas,
  un pedido facturado y uno pendiente, y productos con códigos históricos. La migración
  agrega tablas, una columna vacía, un disparador y funciones; no cambia ninguna función,
  política ni fila existente; la versión publicada sigue vendiendo, creando y editando
  productos igual; y se puede aplicar otra vez.
*/

import { randomUUID } from "node:crypto"

import { describe, it, expect, beforeAll } from "vitest"

import { aplicarMigracion, filaComo, consultarComo } from "./arnes.mjs"
import { crearVendedor } from "./fixtures.mjs"
import { baseConOperaciones, fotoDeDatos, pedirEntrega, salidasDeLaAplicacion, venderComoLaVersionPublicada } from "./migracion-sobre-operaciones.mjs"

const contexto = baseConOperaciones("0061_pedidos_consolidados.sql")
const MIGRACION = "0062_codigos_sku_por_categoria.sql"
const TABLAS = ["pagos", "abonos", "pedidos_ubicacion", "pedido_detalle", "movimientos_inventario", "pedidos_consolidados", "envios_de_consolidado"]

const NUEVAS = [
  "catalogo_de_codigos()",
  "categoria_con_codigos_fija()",
  "codigo_asignado_permanente()",
  "codigo_de_producto_reservado()",
  "codigo_siguiente(uuid,categorias_producto,uuid)",
  "crear_producto_con_codigo(uuid,uuid,uuid,text,text,numeric,numeric,integer,uuid,uuid,integer)",
  "eliminar_categoria_de_producto(uuid)",
  "empresa_del_administrador()",
  "empresa_que_genera_codigos()",
  "formato_de_codigo_reservado(text)",
  "guardar_categoria_de_producto(uuid,text,text,integer,boolean)",
  "guardar_marca_de_producto(uuid,text,text,boolean)",
  "marca_usada_fija()",
  "numeros_libres_de_categoria(categorias_producto)",
  "registrar_codigos_previos(categorias_producto,uuid)",
  "siguiente_numero_de_categoria(categorias_producto)",
  "sugerir_codigo_de_producto(uuid,uuid)",
  "usuario_de_codigos()",
]

// Las únicas que la sesión puede ejecutar; las demás son internas.
const DE_LA_SESION = [
  "catalogo_de_codigos()",
  "crear_producto_con_codigo(uuid,uuid,uuid,text,text,numeric,numeric,integer,uuid,uuid,integer)",
  "eliminar_categoria_de_producto(uuid)",
  "guardar_categoria_de_producto(uuid,text,text,integer,boolean)",
  "guardar_marca_de_producto(uuid,text,text,boolean)",
  "sugerir_codigo_de_producto(uuid,uuid)",
]

const EFECTIVO = [{ medio: "efectivo", monto: 115 }]

const HISTORICOS = ["LCCOBERESAM", "LCCUBOESAM", "LCCOBERESAM01", "LCVIDRIOCJ01", "LCAURIUCULAR02", "LCPARLANTE03"]

const filas = async (consulta, valores) => (await contexto.db.query(consulta, valores)).rows

const funciones = () =>
  filas(`select replace(p.oid::regprocedure::text, 'public.', '') as firma, md5(p.prosrc) as cuerpo, p.prosecdef, p.provolatile,
                p.proconfig::text as config, p.proacl::text as acl
           from pg_proc p where p.pronamespace = 'public'::regnamespace order by 1`)

const politicas = () => filas("select tablename, policyname, cmd, roles::text, qual, with_check from pg_policies where schemaname = 'public' order by 1, 2")

const sinMarca = (foto) => ({ ...foto, productos: foto.productos.map(({ marca_id, ...resto }) => resto) })

describe("la 0062 sobre una base con la 0061 y operaciones", () => {
  let antes
  let funcionesAntes
  let politicasAntes
  let salidasAntes
  let claveDeVenta

  beforeAll(async () => {
    const { db, e } = contexto
    const entrega = await crearVendedor(db, { empresa: e.empresa, ubicacion: e.camion2, permisos: ["pos"] })
    const destino = await crearVendedor(db, { empresa: e.empresa, ubicacion: e.camion1, permisos: ["pos"] })
    const pedir = pedirEntrega(contexto, entrega)

    claveDeVenta = randomUUID()
    await venderComoLaVersionPublicada(contexto, EFECTIVO, claveDeVenta)

    const facturado = await pedir("credito", [{ medio: "efectivo", monto: 20 }])
    await filaComo(db, destino.authId, "select public.facturar_pedido($1) as r", [facturado.pedido_id])
    await pedir("contado", [{ medio: "efectivo", monto: 115 }])

    for (const codigo of HISTORICOS) {
      await db.query("insert into productos (empresa_id, codigo, nombre, categoria, precio) values ($1, $2, 'Histórico', 'vidrio', 10)", [e.empresa, codigo])
    }

    antes = await fotoDeDatos(contexto, { tablas: TABLAS })
    funcionesAntes = await funciones()
    politicasAntes = await politicas()
    salidasAntes = await salidasDeLaAplicacion(contexto, facturado.pedido_id)

    await aplicarMigracion(db, MIGRACION)
  })

  it("agrega sus funciones y deja todas las demás idénticas", async () => {
    const despues = await funciones()
    const nuevas = despues.filter((f) => !funcionesAntes.some((a) => a.firma === f.firma)).map((f) => f.firma)

    expect(nuevas.sort()).toEqual(NUEVAS)
    expect(funcionesAntes).toEqual(despues.filter((f) => funcionesAntes.some((a) => a.firma === f.firma)))
  })

  it("las nuevas usan search_path vacío y solo seis las ejecuta la sesión; anon ninguna", async () => {
    const nuevas = (await funciones()).filter((f) => NUEVAS.includes(f.firma))

    expect(nuevas.every((f) => f.config === '{"search_path=\\"\\""}')).toBe(true)

    const ejecutables = await filas(
      `select replace(p.oid::regprocedure::text, 'public.', '') as firma,
              has_function_privilege('authenticated', p.oid, 'execute') as sesion,
              has_function_privilege('anon', p.oid, 'execute') as anonimo
         from pg_proc p where p.pronamespace = 'public'::regnamespace and replace(p.oid::regprocedure::text, 'public.', '') = any($1)`,
      [NUEVAS]
    )

    expect(ejecutables.filter((f) => f.sesion).map((f) => f.firma).sort()).toEqual(DE_LA_SESION)
    expect(ejecutables.filter((f) => f.anonimo)).toEqual([])
  })

  it("no cambia ninguna fila ni política; la marca de todos los productos queda vacía", async () => {
    const despues = await fotoDeDatos(contexto, { tablas: TABLAS })

    expect(sinMarca(despues)).toEqual(antes)
    expect(despues.productos.every((p) => p.marca_id === null)).toBe(true)
    expect(await politicas()).toEqual(politicasAntes)
    expect(await filas("select count(*)::int as n from codigos_de_producto_asignados")).toEqual([{ n: 0 }])
    expect(await filas("select count(*)::int as n from categorias_producto")).toEqual([{ n: 0 }])
  })

  it("las pantallas de la versión publicada dan lo mismo", async () => {
    const facturado = (await filas("select id from pedidos_ubicacion where estado = 'facturado' order by entregado_en desc limit 1"))[0].id

    expect(await salidasDeLaAplicacion(contexto, facturado)).toEqual(salidasAntes)
  })

  it("la versión publicada sigue vendiendo, y crea y edita productos como siempre", async () => {
    const { db, e } = contexto
    const repetida = await venderComoLaVersionPublicada(contexto, EFECTIVO, claveDeVenta)
    const nueva = await venderComoLaVersionPublicada(contexto, EFECTIVO)

    expect([repetida.repetida, nueva.repetida, nueva.total]).toEqual([true, false, 115])

    const id = await filaComo(db, e.admin.authId, "insert into productos (empresa_id, codigo, nombre, categoria, precio, costo) values ($1, 'NUEVO-1', 'Nuevo', 'Cables', 50, 20) returning id as r", [e.empresa])

    await consultarComo(db, e.admin.authId, "update productos set codigo = 'LC-CAR-SAM-10001', precio = 55 where id = $1", [id])

    expect(await filas("select codigo, precio::float, costo::float, marca_id from productos where id = $1", [id])).toEqual([
      { codigo: "LC-CAR-SAM-10001", precio: 55, costo: 20, marca_id: null },
    ])
  })

  it("se puede aplicar otra vez sin cambiar nada", async () => {
    const funcionesDespues = await funciones()
    const politicasDespues = await politicas()
    const datos = await fotoDeDatos(contexto, { tablas: TABLAS })

    await aplicarMigracion(contexto.db, MIGRACION)

    expect(await funciones()).toEqual(funcionesDespues)
    expect(await politicas()).toEqual(politicasDespues)
    expect(await fotoDeDatos(contexto, { tablas: TABLAS })).toEqual(datos)
  })
})
