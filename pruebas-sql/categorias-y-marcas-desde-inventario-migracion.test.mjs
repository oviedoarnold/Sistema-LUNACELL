/*
  0068 aplicada sobre una base con la 0067 y operaciones, como llegaría a producción:
  ventas, productos con categoría escrita a mano y categorías, marcas y códigos ya
  asignados. Solo reemplaza el cuerpo de tres funciones (misma firma, modo, search_path,
  resultado y permisos de ejecución); no cambia ninguna otra función, política,
  disparador, tabla ni fila; la versión publicada (`main`) sigue vendiendo, configurando,
  creando y generando igual; y se puede aplicar otra vez.
*/

import { randomUUID } from "node:crypto"

import { describe, it, expect, beforeAll } from "vitest"

import { aplicarMigracion, filaComo } from "./arnes.mjs"
import { crearVendedor } from "./fixtures.mjs"
import { baseConOperaciones, estructuraPublica, fotoDeDatos, venderComoLaVersionPublicada } from "./migracion-sobre-operaciones.mjs"

const contexto = baseConOperaciones("0067_cargo_por_ubicacion.sql")
const MIGRACION = "0068_categorias_y_marcas_desde_inventario.sql"

const CAMBIADAS = [
  "eliminar_categoria_de_producto(uuid)",
  "guardar_categoria_de_producto(uuid,text,text,integer,boolean)",
  "guardar_marca_de_producto(uuid,text,text,boolean)",
]

// Lo que no debe moverse: ventas, inventario, productos, catálogo y números asignados.
const datos = async () => ({
  ...(await fotoDeDatos(contexto, { tablas: ["pagos", "movimientos_inventario", "categorias_producto", "marcas_producto"] })),
  asignados: (await contexto.db.query("select * from codigos_de_producto_asignados order by empresa_id, categoria_id, numero")).rows,
})

const sinCuerpo = (funciones) => funciones.map(({ cuerpo, ...resto }) => resto)

describe("0068 sobre una base con la 0067 y operaciones", () => {
  const como = (quien, consulta, valores) => filaComo(contexto.db, quien.authId, consulta, valores)
  let antes
  let estructuraAntes
  let editor
  let cat
  let marca
  let clave

  beforeAll(async () => {
    const { db, e } = contexto

    editor = await crearVendedor(db, { empresa: e.empresa, ubicacion: e.camion1, permisos: ["products"] })
    clave = randomUUID()
    await venderComoLaVersionPublicada(contexto, [{ medio: "efectivo", monto: 115 }], clave)

    // Categoría y marca configuradas por el administrador, un código generado y dos productos escritos a mano.
    cat = await como(e.admin, "select public.guardar_categoria_de_producto(null, 'Cargadores', 'CAR', 1, true) as r")
    marca = await como(e.admin, "select public.guardar_marca_de_producto(null, 'Genérica', 'GEN', true) as r")

    const { codigo } = await como(editor, "select public.sugerir_codigo_de_producto($1, $2) as r", [cat.id, marca.id])
    await como(
      editor,
      `select public.crear_producto_con_codigo(p_clave => $1, p_categoria => $2, p_marca => $3, p_codigo => $4, p_nombre => 'Cubo',
         p_precio => 120, p_costo => null, p_stock_minimo => 5, p_proveedor => null, p_ubicacion => null, p_existencia => 0) as r`,
      [randomUUID(), cat.id, marca.id, codigo]
    )
    await db.query(
      "insert into productos (empresa_id, codigo, nombre, categoria, precio) values ($1, 'MANUAL-A', 'Previo', 'cargadores', 10), ($1, 'MANUAL-B', 'Otro', 'Cables', 10)",
      [e.empresa]
    )

    antes = await datos()
    estructuraAntes = await estructuraPublica(db)

    await aplicarMigracion(db, MIGRACION)
  })

  it("solo cambia el cuerpo de sus tres funciones; nada más de la estructura se mueve", async () => {
    const despues = await estructuraPublica(contexto.db)
    const cambiadas = despues.funciones.filter((f) => estructuraAntes.funciones.find((a) => a.firma === f.firma)?.cuerpo !== f.cuerpo)

    expect(cambiadas.map((f) => f.firma).sort()).toEqual(CAMBIADAS)
    expect(sinCuerpo(despues.funciones)).toEqual(sinCuerpo(estructuraAntes.funciones))
    expect({ ...despues, funciones: null }).toEqual({ ...estructuraAntes, funciones: null })
  })

  it("no cambia ventas, inventario, productos, catálogo ni números asignados", async () => {
    expect(await datos()).toEqual(antes)
  })

  it("la versión publicada sigue vendiendo, configurando, creando y generando igual", async () => {
    const { e } = contexto

    expect((await venderComoLaVersionPublicada(contexto, [{ medio: "efectivo", monto: 115 }], clave)).repetida).toBe(true)

    const cables = await como(e.admin, "select public.guardar_categoria_de_producto(null, 'Cables', 'CAB', null, true) as r")
    expect(cables).toMatchObject({ bloque: 2, rango_desde: 20001, rango_hasta: 29999 })
    await como(e.admin, "select public.eliminar_categoria_de_producto($1) as r", [cables.id])
    expect(await como(e.admin, "select public.guardar_marca_de_producto(null, 'Demo', 'DEM', true) as r")).toHaveProperty("id")

    const aud = await como(editor, "select public.crear_categoria_de_producto('Auriculares', 'AUD') as r")
    expect((await como(editor, "select public.sugerir_codigo_de_producto($1, $2) as r", [aud.id, marca.id])).codigo).toBe("LC-AUD-GEN-30001")
    expect(await como(e.admin, "select public.catalogo_de_codigos() as r")).toHaveProperty("bloques_libres")
  })

  it("con la 0068 quien tiene «products» corrige el nombre: sus productos lo siguen y los códigos no cambian", async () => {
    const { db, e } = contexto
    const codigos = async () => (await db.query("select id, codigo from productos order by id")).rows
    const codigosAntes = await codigos()

    expect((await como(editor, "select public.guardar_categoria_de_producto($1, 'Cargadores de pared', 'CAR', null, true) as r", [cat.id])).productos).toBe(2)
    expect((await db.query("select codigo, categoria from productos where empresa_id = $1 and codigo like 'MANUAL-%' order by codigo", [e.empresa])).rows).toEqual([
      { codigo: "MANUAL-A", categoria: "Cargadores de pared" },
      { codigo: "MANUAL-B", categoria: "Cables" },
    ])
    expect(await codigos()).toEqual(codigosAntes)
    expect((await como(editor, "select public.sugerir_codigo_de_producto($1, $2) as r", [cat.id, marca.id])).codigo).toBe("LC-CAR-GEN-10002")
  })

  it("se puede aplicar otra vez sin cambiar nada", async () => {
    const estructura = await estructuraPublica(contexto.db)
    const actuales = await datos()

    await aplicarMigracion(contexto.db, MIGRACION)

    expect(await estructuraPublica(contexto.db)).toEqual(estructura)
    expect(await datos()).toEqual(actuales)
  })
})
