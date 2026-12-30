/*
  0062 contra PostgreSQL de verdad: códigos SKU por categoría (LC-CAR-SAM-10001).

  La sugerencia solo lee; el alta registra el número, el producto, su existencia inicial
  y el correlativo en una transacción con la categoría bajo candado; un número asignado
  no se vuelve a usar, venga del alta automática, de un código manual o de una versión
  anterior que inserta directo en productos. Las concurrencias usan dos conexiones
  reales y no siguen hasta que PostgreSQL confirma que la segunda espera el candado.
*/

import { randomUUID } from "node:crypto"

import { describe, it, expect } from "vitest"

import { enDosSesiones } from "./arnes.mjs"
import { crearEmpresa, crearVendedor, contar } from "./fixtures.mjs"
import { usarBaseDePrueba, falla, totalDelLibro, totalEnCeldas } from "./ayudantes.mjs"

let base = null
let db = null

const { como, fila } = usarBaseDePrueba((b) => {
  base = b
  db = b.admin
})

const CREAR = `select public.crear_producto_con_codigo(
  p_clave => $1, p_categoria => $2, p_marca => $3, p_codigo => $4, p_nombre => $5, p_precio => $6,
  p_costo => $7, p_stock_minimo => $8, p_proveedor => $9, p_ubicacion => $10, p_existencia => $11) as r`

const filas = async (consulta, valores) => (await db.query(consulta, valores)).rows

/*
  Una empresa con su administrador, una bodega, un vendedor con «products», otro con
  solo «pos», un contador y cómo crear categorías, marcas y productos.
*/
async function empresa(nombre = "SKU") {
  const admin = await crearEmpresa(db, nombre)
  const id = admin.empresa
  const bodega = (await db.query("insert into ubicaciones (empresa_id, nombre, tipo) values ($1, 'Bodega', 'bodega') returning id", [id])).rows[0].id
  const vendedor = await crearVendedor(db, { empresa: id, permisos: ["products"] })
  const soloPos = await crearVendedor(db, { empresa: id, permisos: ["pos"] })
  const contador = await crearVendedor(db, { empresa: id, permisos: ["products-read", "inventory-all"] })

  await db.query("update usuarios set rol = 'contador' where id = $1", [contador.usuario])

  const categoria = async (nombreCategoria, prefijo, bloque = null) =>
    (await fila(admin.authId, "select public.guardar_categoria_de_producto(null, $1, $2, $3, true) as r", [nombreCategoria, prefijo, bloque])).id

  const marca = async (nombreMarca, abreviatura) =>
    (await fila(admin.authId, "select public.guardar_marca_de_producto(null, $1, $2, true) as r", [nombreMarca, abreviatura])).id

  const sugerir = (quien, cat, mar) => fila(quien.authId, "select public.sugerir_codigo_de_producto($1, $2) as r", [cat, mar])

  // Lo que hace el formulario: pide la sugerencia y guarda con ella.
  const crear = async (quien, cat, mar, extra = {}) => {
    const codigo = extra.codigo ?? (await sugerir(quien, cat, mar)).codigo
    const datos = { clave: randomUUID(), nombre: "Producto", precio: 100, costo: 40, minimo: 5, proveedor: null, ubicacion: null, existencia: 0, ...extra }

    return fila(quien.authId, CREAR, [datos.clave, cat, mar, codigo, datos.nombre, datos.precio, datos.costo, datos.minimo, datos.proveedor, datos.ubicacion, datos.existencia])
  }

  // Un alta como la de la versión publicada: insert directo, como esa sesión.
  const altaDirecta = (quien, codigo) =>
    fila(quien.authId, "insert into productos (empresa_id, codigo, nombre, categoria, precio) values ($1, $2, 'Manual', 'X', 10) returning id as r", [id, codigo])

  return { admin, id, bodega, vendedor, soloPos, contador, categoria, marca, sugerir, crear, altaDirecta }
}

const ultimoDe = async (categoria) => (await filas("select ultimo_numero from categorias_producto where id = $1", [categoria]))[0].ultimo_numero
const asignados = (categoria) => contar(db, "codigos_de_producto_asignados", "categoria_id = $1", [categoria])

describe("0062: configuración de categorías y marcas", () => {
  it("sugiere el siguiente bloque libre, permite elegir otro y los rangos salen del bloque", async () => {
    const e = await empresa()
    const car = await e.categoria("Cargadores", "car")
    const cab = await e.categoria("Cables", "CAB")
    const par = await e.categoria("Parlantes", "PAR", 6)
    const otra = await e.categoria("Baterías", "BAT")
    const catalogo = await fila(e.admin.authId, "select public.catalogo_de_codigos() as r")
    const porId = Object.fromEntries(catalogo.categorias.map((c) => [c.id, c]))

    expect([porId[car], porId[cab], porId[par], porId[otra]].map((c) => [c.prefijo, c.bloque, c.rango_desde, c.rango_hasta, c.siguiente, c.libres])).toEqual([
      ["CAR", 1, 10001, 19999, 10001, 9999],
      ["CAB", 2, 20001, 29999, 20001, 9999],
      ["PAR", 6, 60001, 69999, 60001, 9999],
      ["BAT", 3, 30001, 39999, 30001, 9999],
    ])
    expect(catalogo.bloques_libres.slice(0, 4)).toEqual([4, 5, 7, 8])
    expect(catalogo.bloques_libres).toHaveLength(95)
  })

  it("un bloque de dos cifras da números de seis", async () => {
    const e = await empresa()
    const cat = await e.categoria("Repuestos", "REP", 10)
    const sam = await e.marca("Samsung", "SAM")

    expect((await e.sugerir(e.admin, cat, sam)).codigo).toBe("LC-REP-SAM-100001")
  })

  it("rechaza prefijos, bloques y nombres repetidos, y datos inválidos", async () => {
    const e = await empresa()

    await e.categoria("Cargadores", "CAR", 1)

    const guardar = (nombre, prefijo, bloque) => falla(fila(e.admin.authId, "select public.guardar_categoria_de_producto(null, $1, $2, $3, true) as r", [nombre, prefijo, bloque]))

    expect((await guardar("Otra", "CAR", 2)).code).toBe("SK009")
    expect((await guardar("Otra", "OTR", 1)).code).toBe("SK009")
    expect((await guardar("  cargadores ", "OTR", 2)).code).toBe("SK009")
    expect((await guardar("Otra", "C1", 2)).code).toBe("SK001")
    expect((await guardar("Otra", "CARGA", 2)).code).toBe("SK001")
    expect((await guardar("Otra", "CÁR", 2)).code).toBe("SK001")
    expect((await guardar("", "OTR", 2)).code).toBe("SK001")
    expect((await guardar("Otra", "OTR", 100)).code).toBe("SK001")
  })

  it("la base impide dos categorías en el mismo bloque aunque se salte la función", async () => {
    const e = await empresa()

    await e.categoria("Cargadores", "CAR", 1)

    const error = await falla(db.query("insert into categorias_producto (empresa_id, nombre, prefijo, bloque) values ($1, 'Otra', 'OTR', 1)", [e.id]))

    expect(error.code).toBe("23505")
  })

  it("las marcas llevan abreviatura única de 2 a 4 letras o cifras", async () => {
    const e = await empresa()

    await e.marca("Samsung", "sam")

    const guardar = (nombre, abreviatura) => falla(fila(e.admin.authId, "select public.guardar_marca_de_producto(null, $1, $2, true) as r", [nombre, abreviatura]))

    expect((await guardar("Otra", "SAM")).code).toBe("SK009")
    expect((await guardar("SAMSUNG", "SMG")).code).toBe("SK009")
    expect((await guardar("Otra", "S")).code).toBe("SK001")
    expect((await guardar("Otra", "SAMSU")).code).toBe("SK001")
    expect((await guardar("Otra", "S-1")).code).toBe("SK001")
    expect(await fila(e.admin.authId, "select public.guardar_marca_de_producto(null, 'Genérica', 'GEN', true) as r")).toHaveProperty("id")
    expect(await fila(e.admin.authId, "select public.guardar_marca_de_producto(null, '3M', '3M', true) as r")).toHaveProperty("id")
  })

  // Desde la 0068 también configura quien tiene «products» (categorias-y-marcas-desde-inventario).
  it("sin «products» no se configura; quien lo tiene consulta; nadie escribe directo en las tablas", async () => {
    const e = await empresa()

    for (const quien of [e.soloPos, e.contador]) {
      expect((await falla(fila(quien.authId, "select public.guardar_categoria_de_producto(null, 'X', 'XX', null, true) as r"))).code).toBe("42501")
      expect((await falla(fila(quien.authId, "select public.guardar_marca_de_producto(null, 'X', 'XX', true) as r"))).code).toBe("42501")
    }

    expect(await fila(e.vendedor.authId, "select public.catalogo_de_codigos() as r")).toHaveProperty("categorias")
    expect((await falla(fila(e.soloPos.authId, "select public.catalogo_de_codigos() as r"))).code).toBe("42501")
    expect((await falla(fila(e.contador.authId, "select public.catalogo_de_codigos() as r"))).code).toBe("42501")

    for (const tabla of ["categorias_producto", "marcas_producto", "codigos_de_producto_asignados"]) {
      expect((await falla(como(e.admin.authId, `select * from ${tabla}`))).code).toBe("42501")
      expect((await falla(como(e.admin.authId, `delete from ${tabla}`))).code).toBe("42501")
    }

    expect((await falla(como(e.admin.authId, "insert into categorias_producto (empresa_id, nombre, prefijo, bloque) values ($1, 'X', 'XX', 9)", [e.id]))).code).toBe("42501")
  })

  it("una categoría sin códigos se cambia o se borra; con códigos conserva prefijo y bloque y no se borra", async () => {
    const e = await empresa()
    const cat = await e.categoria("Cargadores", "CAR", 1)
    const libre = await e.categoria("Libre", "LIB", 7)
    const sam = await e.marca("Samsung", "SAM")
    const cambiar = (id, nombre, prefijo, bloque, activa = true) => fila(e.admin.authId, "select public.guardar_categoria_de_producto($1, $2, $3, $4, $5) as r", [id, nombre, prefijo, bloque, activa])

    expect((await cambiar(libre, "Libre", "LBR", 8)).rango_desde).toBe(80001)
    await fila(e.admin.authId, "select public.eliminar_categoria_de_producto($1) as r", [libre])
    expect(await contar(db, "categorias_producto", "id = $1", [libre])).toBe(0)

    await e.crear(e.admin, cat, sam)

    expect((await falla(cambiar(cat, "Cargadores", "CRG", 1))).code).toBe("SK010")
    expect((await falla(cambiar(cat, "Cargadores", "CAR", 5))).code).toBe("SK010")
    expect((await falla(fila(e.admin.authId, "select public.eliminar_categoria_de_producto($1) as r", [cat]))).code).toBe("SK010")
    expect((await cambiar(cat, "Cargadores y adaptadores", "CAR", 1, false)).bloque).toBe(1)

    const guardada = (await filas("select nombre, prefijo, bloque, activa, ultimo_numero from categorias_producto where id = $1", [cat]))[0]

    expect(guardada).toEqual({ nombre: "Cargadores y adaptadores", prefijo: "CAR", bloque: 1, activa: false, ultimo_numero: 10001 })
    expect((await falla(db.query("update categorias_producto set prefijo = 'CRG' where id = $1", [cat]))).code).toBe("SK010")
    expect((await falla(db.query("update categorias_producto set ultimo_numero = null where id = $1", [cat]))).code).toBe("SK010")
  })

  it("una marca usada conserva su abreviatura; su nombre y su estado se cambian", async () => {
    const e = await empresa()
    const cat = await e.categoria("Cargadores", "CAR")
    const sam = await e.marca("Samsung", "SAM")
    const sinUso = await e.marca("Xiaomi", "XIO")

    await fila(e.admin.authId, "select public.guardar_marca_de_producto($1, 'Xiaomi', 'XIA', true) as r", [sinUso])
    await e.crear(e.admin, cat, sam)

    expect((await falla(fila(e.admin.authId, "select public.guardar_marca_de_producto($1, 'Samsung', 'SMG', true) as r", [sam]))).code).toBe("SK010")
    await fila(e.admin.authId, "select public.guardar_marca_de_producto($1, 'Samsung Electronics', 'SAM', false) as r", [sam])

    expect(await filas("select nombre, abreviatura, activa from marcas_producto where id in ($1, $2) order by abreviatura", [sam, sinUso])).toEqual([
      { nombre: "Samsung Electronics", abreviatura: "SAM", activa: false },
      { nombre: "Xiaomi", abreviatura: "XIA", activa: true },
    ])
  })

  it("los códigos asignados no se editan, no se borran ni se vacían, ni siquiera como dueño", async () => {
    const e = await empresa()
    const cat = await e.categoria("Cargadores", "CAR")
    const sam = await e.marca("Samsung", "SAM")

    await e.crear(e.admin, cat, sam)

    expect((await falla(db.query("update codigos_de_producto_asignados set codigo = 'X' where categoria_id = $1", [cat]))).code).toBe("SK012")
    expect((await falla(db.query("delete from codigos_de_producto_asignados where categoria_id = $1", [cat]))).code).toBe("SK012")
    expect((await falla(db.query("truncate codigos_de_producto_asignados"))).code).toBe("SK012")
  })
})

describe("0062: generación", () => {
  it("la sugerencia no consume: pedirla muchas veces, cambiar de marca o no guardar deja todo igual", async () => {
    const e = await empresa()
    const cat = await e.categoria("Cargadores", "CAR")
    const sam = await e.marca("Samsung", "SAM")
    const app = await e.marca("Apple", "APP")

    const sugerencias = []

    for (let i = 0; i < 3; i += 1) sugerencias.push((await e.sugerir(e.vendedor, cat, sam)).codigo)

    sugerencias.push((await e.sugerir(e.vendedor, cat, app)).codigo)

    expect(sugerencias).toEqual(["LC-CAR-SAM-10001", "LC-CAR-SAM-10001", "LC-CAR-SAM-10001", "LC-CAR-APP-10001"])
    expect(await ultimoDe(cat)).toBeNull()
    expect(await asignados(cat)).toBe(0)
    expect(await contar(db, "productos", "empresa_id = $1", [e.id])).toBe(0)
  })

  it("el correlativo es de la categoría, compartido por sus marcas, y cada categoría lleva el suyo", async () => {
    const e = await empresa()
    const car = await e.categoria("Cargadores", "CAR", 1)
    const cab = await e.categoria("Cables", "CAB", 2)
    const sam = await e.marca("Samsung", "SAM")
    const app = await e.marca("Apple", "APP")
    const gen = await e.marca("Genérica", "GEN")

    const codigos = []

    for (const [cat, mar] of [[car, sam], [car, app], [car, gen], [cab, sam], [car, sam], [cab, gen]]) {
      codigos.push((await e.crear(e.vendedor, cat, mar)).codigo)
    }

    expect(codigos).toEqual(["LC-CAR-SAM-10001", "LC-CAR-APP-10002", "LC-CAR-GEN-10003", "LC-CAB-SAM-20001", "LC-CAR-SAM-10004", "LC-CAB-GEN-20002"])

    const producto = (await filas("select codigo, categoria, marca_id, precio::float, costo::float from productos where codigo = 'LC-CAR-APP-10002'"))[0]

    expect(producto).toEqual({ codigo: "LC-CAR-APP-10002", categoria: "Cargadores", marca_id: app, precio: 100, costo: 0 })
    expect(await filas("select numero, origen from codigos_de_producto_asignados where categoria_id = $1 order by numero", [car])).toEqual([
      { numero: 10001, origen: "automatico" },
      { numero: 10002, origen: "automatico" },
      { numero: 10003, origen: "automatico" },
      { numero: 10004, origen: "automatico" },
    ])
  })

  it("categoría o marca desactivada, o de otra empresa, no generan", async () => {
    const e = await empresa()
    const otra = await empresa("Otra")
    const cat = await e.categoria("Cargadores", "CAR")
    const sam = await e.marca("Samsung", "SAM")
    const ajena = await otra.categoria("Cargadores", "CAR")
    const marcaAjena = await otra.marca("Samsung", "SAM")

    expect((await falla(e.sugerir(e.vendedor, ajena, sam))).code).toBe("SK002")
    expect((await falla(e.sugerir(e.vendedor, cat, marcaAjena))).code).toBe("SK002")
    expect((await falla(e.sugerir(e.vendedor, cat, null))).code).toBe("SK002")

    const codigo = (await e.sugerir(e.vendedor, cat, sam)).codigo

    await fila(e.admin.authId, "select public.guardar_marca_de_producto($1, 'Samsung', 'SAM', false) as r", [sam])
    expect((await falla(e.sugerir(e.vendedor, cat, sam))).code).toBe("SK003")
    expect((await falla(e.crear(e.vendedor, cat, sam, { codigo }))).code).toBe("SK003")

    await fila(e.admin.authId, "select public.guardar_marca_de_producto($1, 'Samsung', 'SAM', true) as r", [sam])
    await fila(e.admin.authId, "select public.guardar_categoria_de_producto($1, 'Cargadores', 'CAR', null, false) as r", [cat])
    expect((await falla(e.sugerir(e.vendedor, cat, sam))).code).toBe("SK003")
    expect((await falla(e.crear(e.vendedor, cat, sam, { codigo }))).code).toBe("SK003")
    expect(await asignados(cat)).toBe(0)
  })

  it("un rango agotado lo dice y no extiende nada", async () => {
    const e = await empresa()
    const cat = await e.categoria("Cargadores", "CAR")
    const sam = await e.marca("Samsung", "SAM")

    await db.query("update categorias_producto set ultimo_numero = 19998 where id = $1", [cat])

    expect((await e.crear(e.vendedor, cat, sam)).codigo).toBe("LC-CAR-SAM-19999")

    const agotado = await falla(e.sugerir(e.vendedor, cat, sam))

    expect(agotado.code).toBe("SK005")
    expect(agotado.message).toContain("agotó su rango")
    expect((await falla(e.crear(e.vendedor, cat, sam, { codigo: "LC-CAR-SAM-20000" }))).code).toBe("SK005")
    expect((await fila(e.admin.authId, "select public.catalogo_de_codigos() as r")).categorias[0]).toMatchObject({ siguiente: null, libres: 0 })
  })

  it("un código sugerido que ya no es el siguiente se rechaza con el nuevo, sin sustituirlo", async () => {
    const e = await empresa()
    const cat = await e.categoria("Cargadores", "CAR")
    const sam = await e.marca("Samsung", "SAM")
    const viejo = (await e.sugerir(e.vendedor, cat, sam)).codigo

    await e.crear(e.admin, cat, sam)

    const error = await falla(e.crear(e.vendedor, cat, sam, { codigo: viejo }))

    expect(error.code).toBe("SK004")
    expect(error.message).toBe("El código LC-CAR-SAM-10001 ya no está disponible. El siguiente disponible es LC-CAR-SAM-10002.")
    expect(await contar(db, "productos", "empresa_id = $1", [e.id])).toBe(1)
    expect(await ultimoDe(cat)).toBe(10001)
  })
})

describe("0062: códigos manuales", () => {
  it("un código manual sin el formato reservado sigue como siempre y no se registra", async () => {
    const e = await empresa()
    const cat = await e.categoria("Cargadores", "CAR")

    await e.altaDirecta(e.vendedor, "LCCUBOESAM")
    await e.altaDirecta(e.vendedor, "LC-CAR-SAM-1")

    expect(await asignados(cat)).toBe(0)
  })

  it("un código manual con el formato queda registrado y la generación lo salta", async () => {
    const e = await empresa()
    const cat = await e.categoria("Cargadores", "CAR")
    const sam = await e.marca("Samsung", "SAM")
    const manual = await e.altaDirecta(e.vendedor, "LC-CAR-XIA-10002")

    expect(await filas("select numero, origen, producto_id from codigos_de_producto_asignados where categoria_id = $1", [cat])).toEqual([
      { numero: 10002, origen: "manual", producto_id: manual },
    ])

    const codigos = []

    for (let i = 0; i < 3; i += 1) codigos.push((await e.crear(e.vendedor, cat, sam)).codigo)

    expect(codigos).toEqual(["LC-CAR-SAM-10001", "LC-CAR-SAM-10003", "LC-CAR-SAM-10004"])
  })

  it("rechaza el formato reservado en minúsculas, con ceros de más o fuera del rango", async () => {
    const e = await empresa()

    await e.categoria("Cargadores", "CAR", 1)

    expect((await falla(e.altaDirecta(e.vendedor, "lc-car-sam-10001"))).code).toBe("SK007")
    expect((await falla(e.altaDirecta(e.vendedor, "LC-CAR-SAM-010001"))).code).toBe("SK007")
    expect((await falla(e.altaDirecta(e.vendedor, "LC-CAR-SAM-20001"))).code).toBe("SK007")
    expect((await falla(e.altaDirecta(e.vendedor, "LC-CAR-SAM-10000"))).code).toBe("SK007")
  })

  it("un número asignado no se reutiliza: ni con otra marca, ni por otro producto, ni tras cambiar el código", async () => {
    const e = await empresa()
    const cat = await e.categoria("Cargadores", "CAR")
    const sam = await e.marca("Samsung", "SAM")
    const { producto_id: primero } = await e.crear(e.vendedor, cat, sam)

    expect((await falla(e.altaDirecta(e.vendedor, "LC-CAR-APP-10001"))).code).toBe("SK008")

    // El producto deja su código: el número sigue ocupado para cualquier otro.
    await como(e.vendedor.authId, "update productos set codigo = 'OTRO-1' where id = $1", [primero])
    expect((await falla(e.altaDirecta(e.vendedor, "LC-CAR-SAM-10001"))).code).toBe("SK008")
    expect((await falla(como(e.vendedor.authId, "update productos set codigo = 'LC-CAR-APP-10001' where id = $1", [primero]))).code).toBe("SK008")

    // Recuperar su propio código, idéntico, sí puede.
    await como(e.vendedor.authId, "update productos set codigo = 'LC-CAR-SAM-10001' where id = $1", [primero])

    // Desactivado, el número tampoco vuelve. (Desactivar exige «Eliminar productos» desde la
    // 0072; aquí lo hace el dueño de la base: lo que se prueba es el número.)
    await db.query("update productos set activo = false where id = $1", [primero])
    expect((await e.crear(e.vendedor, cat, sam)).codigo).toBe("LC-CAR-SAM-10002")

    // Borrado por el dueño, igual: el registro no depende del producto.
    await db.query("delete from productos where id = $1", [primero])
    expect((await falla(e.altaDirecta(e.vendedor, "LC-CAR-SAM-10001"))).code).toBe("SK008")
    expect((await e.crear(e.vendedor, cat, sam)).codigo).toBe("LC-CAR-SAM-10003")
  })

  it("editar otros datos de un producto con código reservado no lo vuelve a validar", async () => {
    const e = await empresa()
    const cat = await e.categoria("Cargadores", "CAR")
    const sam = await e.marca("Samsung", "SAM")
    const { producto_id: id } = await e.crear(e.vendedor, cat, sam)

    await fila(e.admin.authId, "select public.guardar_categoria_de_producto($1, 'Cargadores', 'CAR', null, false) as r", [cat])
    await como(e.vendedor.authId, "update productos set precio = 120, nombre = 'Otro nombre', codigo = codigo where id = $1", [id])

    expect((await filas("select precio::float from productos where id = $1", [id]))[0].precio).toBe(120)
    expect((await falla(e.altaDirecta(e.vendedor, "LC-CAR-SAM-10005"))).code).toBe("SK003")
  })

  it("con un prefijo sin categoría el código es manual común; al crear la categoría se registra", async () => {
    const e = await empresa()
    const previo = await e.altaDirecta(e.vendedor, "LC-AUD-SAM-30002")

    await e.altaDirecta(e.vendedor, "LC-VID-SAM-10001")

    const aud = await e.categoria("Auriculares", "AUD", 3)
    const sam = await e.marca("Samsung", "SAM")

    expect(await filas("select numero, origen, producto_id, marca_id from codigos_de_producto_asignados where categoria_id = $1", [aud])).toEqual([
      { numero: 30002, origen: "manual", producto_id: previo, marca_id: null },
    ])
    expect((await e.crear(e.vendedor, aud, sam)).codigo).toBe("LC-AUD-SAM-30001")
    expect((await e.crear(e.vendedor, aud, sam)).codigo).toBe("LC-AUD-SAM-30003")

    // Uno que no encaja en el rango impide la categoría, sin tocar el producto.
    const error = await falla(fila(e.admin.authId, "select public.guardar_categoria_de_producto(null, 'Vidrios templados', 'VID', 4, true) as r"))

    expect(error.code).toBe("SK011")
    expect(error.message).toContain("LC-VID-SAM-10001")
    expect(await contar(db, "categorias_producto", "empresa_id = $1 and prefijo = 'VID'", [e.id])).toBe(0)
  })
})

describe("0062: concurrencia e idempotencia", () => {
  const conCandado = (e, quien, cat, mar, codigo, clave = randomUUID()) => ({
    authId: quien.authId,
    hacer: (c) => c.query(CREAR, [clave, cat, mar, codigo, "Producto", 100, 0, 5, null, null, 0]),
  })

  it("dos usuarios con la misma sugerencia: el primero la usa y el segundo espera y recibe la nueva", async () => {
    const e = await empresa()
    const cat = await e.categoria("Cargadores", "CAR")
    const sam = await e.marca("Samsung", "SAM")
    const codigo = (await e.sugerir(e.vendedor, cat, sam)).codigo

    const r = await enDosSesiones(base, db, {
      primera: conCandado(e, e.admin, cat, sam, codigo),
      segunda: conCandado(e, e.vendedor, cat, sam, codigo),
    })

    expect(r.espera).toMatch(/^Lock\//)
    expect(r.error.code).toBe("SK004")
    expect(r.error.detail).toBe("LC-CAR-SAM-10002")
    expect(await asignados(cat)).toBe(1)
    expect(await contar(db, "productos", "empresa_id = $1", [e.id])).toBe(1)
  })

  it("un alta manual de una versión anterior y una automática simultáneas no comparten número", async () => {
    const e = await empresa()
    const cat = await e.categoria("Cargadores", "CAR")
    const sam = await e.marca("Samsung", "SAM")
    const codigo = (await e.sugerir(e.vendedor, cat, sam)).codigo

    const r = await enDosSesiones(base, db, {
      primera: {
        authId: e.vendedor.authId,
        hacer: (c) => c.query("insert into productos (empresa_id, codigo, nombre, categoria, precio) values ($1, 'LC-CAR-APP-10001', 'Manual', 'X', 10)", [e.id]),
      },
      segunda: conCandado(e, e.admin, cat, sam, codigo),
    })

    expect(r.error.code).toBe("SK004")
    expect(r.error.detail).toBe("LC-CAR-SAM-10002")

    // Y al revés: la automática primero, la manual con el mismo número después.
    const siguiente = (await e.sugerir(e.vendedor, cat, sam)).codigo
    const r2 = await enDosSesiones(base, db, {
      primera: conCandado(e, e.admin, cat, sam, siguiente),
      segunda: {
        authId: e.vendedor.authId,
        hacer: (c) => c.query("insert into productos (empresa_id, codigo, nombre, categoria, precio) values ($1, 'LC-CAR-XIA-10002', 'Manual', 'X', 10)", [e.id]),
      },
    })

    expect(r2.error.code).toBe("SK008")
    expect(await filas("select numero, codigo from codigos_de_producto_asignados where categoria_id = $1 order by numero", [cat])).toEqual([
      { numero: 10001, codigo: "LC-CAR-APP-10001" },
      { numero: 10002, codigo: "LC-CAR-SAM-10002" },
    ])
  })

  it("un reintento tras perder la respuesta devuelve el mismo producto sin crear otro ni consumir otro número", async () => {
    const e = await empresa()
    const cat = await e.categoria("Cargadores", "CAR")
    const sam = await e.marca("Samsung", "SAM")
    const codigo = (await e.sugerir(e.vendedor, cat, sam)).codigo
    const datos = { codigo, clave: randomUUID(), ubicacion: e.bodega, existencia: 4 }

    const primera = await e.crear(e.vendedor, cat, sam, datos)
    const reintento = await e.crear(e.vendedor, cat, sam, datos)

    expect(primera.repetido).toBe(false)
    expect(reintento).toEqual({ ...primera, repetido: true })
    expect(await contar(db, "productos", "empresa_id = $1", [e.id])).toBe(1)
    expect(await contar(db, "movimientos_inventario", "producto_id = $1", [primera.producto_id])).toBe(1)
    expect(await totalEnCeldas(db, primera.producto_id)).toBe(4)
    expect(await ultimoDe(cat)).toBe(10001)

    // La misma clave con otros datos no crea nada y lo dice.
    const otro = await falla(e.crear(e.vendedor, cat, sam, { ...datos, nombre: "Otro" }))

    expect(otro.code).toBe("SK006")
    expect(otro.message).toContain("LC-CAR-SAM-10001")
  })

  it("dos reintentos simultáneos con la misma clave: el segundo espera y recibe el producto del primero", async () => {
    const e = await empresa()
    const cat = await e.categoria("Cargadores", "CAR")
    const sam = await e.marca("Samsung", "SAM")
    const codigo = (await e.sugerir(e.vendedor, cat, sam)).codigo
    const clave = randomUUID()

    const r = await enDosSesiones(base, db, {
      primera: conCandado(e, e.vendedor, cat, sam, codigo, clave),
      segunda: conCandado(e, e.vendedor, cat, sam, codigo, clave),
    })

    expect(r.respuesta.rows[0].r).toMatchObject({ codigo, repetido: true })
    expect(await contar(db, "productos", "empresa_id = $1", [e.id])).toBe(1)
  })
})

describe("0062: existencia inicial, costos y permisos", () => {
  it("el producto y su existencia inicial entran juntos, con el libro igual a las celdas", async () => {
    const e = await empresa()
    const cat = await e.categoria("Cargadores", "CAR")
    const sam = await e.marca("Samsung", "SAM")
    const { producto_id: id } = await e.crear(e.vendedor, cat, sam, { ubicacion: e.bodega, existencia: 7 })

    expect(await filas("select tipo, cantidad, motivo, ubicacion_id from movimientos_inventario where producto_id = $1", [id])).toEqual([
      { tipo: "entrada", cantidad: 7, motivo: "Existencia inicial", ubicacion_id: e.bodega },
    ])
    expect(await totalDelLibro(db, id)).toBe(7)
    expect(await totalEnCeldas(db, id)).toBe(7)
  })

  it("si la existencia no puede entrar no queda nada: ni producto, ni número, ni correlativo", async () => {
    const e = await empresa()
    const cat = await e.categoria("Cargadores", "CAR")
    const sam = await e.marca("Samsung", "SAM")

    await db.query("update ubicaciones set activa = false where id = $1", [e.bodega])

    expect((await falla(e.crear(e.vendedor, cat, sam, { ubicacion: e.bodega, existencia: 3 }))).code).toBe("LI001")
    expect((await falla(e.crear(e.vendedor, cat, sam, { existencia: 3 }))).code).toBe("SK001")
    expect(await contar(db, "productos", "empresa_id = $1", [e.id])).toBe(0)
    expect(await asignados(cat)).toBe(0)
    expect(await ultimoDe(cat)).toBeNull()
    expect((await e.sugerir(e.vendedor, cat, sam)).codigo).toBe("LC-CAR-SAM-10001")
  })

  it("el costo lo guarda solo el administrador, como en el alta de siempre", async () => {
    const e = await empresa()
    const cat = await e.categoria("Cargadores", "CAR")
    const sam = await e.marca("Samsung", "SAM")
    const delVendedor = await e.crear(e.vendedor, cat, sam, { costo: 50 })
    const delAdmin = await e.crear(e.admin, cat, sam, { costo: 50 })

    expect(await filas("select id, costo::float from productos where id in ($1, $2) order by codigo", [delVendedor.producto_id, delAdmin.producto_id])).toEqual([
      { id: delVendedor.producto_id, costo: 0 },
      { id: delAdmin.producto_id, costo: 50 },
    ])
  })

  it("sin «products», contador, inactivo o de otra empresa: no sugiere ni crea", async () => {
    const e = await empresa()
    const otra = await empresa("Otra")
    const cat = await e.categoria("Cargadores", "CAR")
    const sam = await e.marca("Samsung", "SAM")
    const inactivo = await crearVendedor(db, { empresa: e.id, permisos: ["products"], activo: false })
    const codigo = (await e.sugerir(e.vendedor, cat, sam)).codigo

    for (const quien of [e.soloPos, e.contador, inactivo]) {
      expect((await falla(e.sugerir(quien, cat, sam))).code).toBe("42501")
      expect((await falla(e.crear(quien, cat, sam, { codigo }))).code).toBe("42501")
    }

    expect((await falla(e.crear(otra.admin, cat, sam, { codigo }))).code).toBe("SK002")
    expect(await asignados(cat)).toBe(0)
  })

  it("un proveedor de otra empresa no se acepta", async () => {
    const e = await empresa()
    const otra = await empresa("Otra")
    const cat = await e.categoria("Cargadores", "CAR")
    const sam = await e.marca("Samsung", "SAM")
    const proveedor = (await db.query("insert into proveedores (empresa_id, nombre) values ($1, 'Ajeno') returning id", [otra.id])).rows[0].id

    expect((await falla(e.crear(e.vendedor, cat, sam, { proveedor }))).code).toBe("SK001")
  })

  it("cada empresa tiene sus categorías, marcas y correlativos", async () => {
    const a = await empresa("A")
    const b = await empresa("B")
    const carA = await a.categoria("Cargadores", "CAR", 1)
    const carB = await b.categoria("Cargadores", "CAR", 1)
    const samA = await a.marca("Samsung", "SAM")
    const samB = await b.marca("Samsung", "SAM")

    await a.crear(a.vendedor, carA, samA)
    await a.crear(a.vendedor, carA, samA)

    expect((await b.crear(b.vendedor, carB, samB)).codigo).toBe("LC-CAR-SAM-10001")
    expect((await fila(b.admin.authId, "select public.catalogo_de_codigos() as r")).categorias.map((c) => c.id)).toEqual([carB])
    expect((await falla(fila(b.admin.authId, "select public.guardar_categoria_de_producto($1, 'X', 'CAR', 1, true) as r", [carA]))).code).toBe("SK002")
  })

  it("la marca de un producto es opcional, de su empresa, y cambiarla no cambia el código", async () => {
    const e = await empresa()
    const otra = await empresa("Otra")
    const cat = await e.categoria("Cargadores", "CAR")
    const sam = await e.marca("Samsung", "SAM")
    const app = await e.marca("Apple", "APP")
    const ajena = await otra.marca("Ajena", "AJE")
    const { producto_id: id } = await e.crear(e.vendedor, cat, sam)
    const historico = await e.altaDirecta(e.vendedor, "LCCUBOESAM")

    await como(e.vendedor.authId, "update productos set marca_id = $2 where id = $1", [id, app])
    await como(e.vendedor.authId, "update productos set marca_id = $2 where id = $1", [historico, sam])

    expect(await filas("select codigo, marca_id from productos where id in ($1, $2) order by codigo", [id, historico])).toEqual([
      { codigo: "LC-CAR-SAM-10001", marca_id: app },
      { codigo: "LCCUBOESAM", marca_id: sam },
    ])
    expect((await falla(como(e.vendedor.authId, "update productos set marca_id = $2 where id = $1", [id, ajena]))).code).toBe("23503")
    expect((await como(e.soloPos.authId, "select marca_id from productos where id = $1", [id])).rows[0].marca_id).toBe(app)
  })
})
