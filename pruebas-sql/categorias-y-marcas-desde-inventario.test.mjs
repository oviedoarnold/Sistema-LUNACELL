/*
  0068 contra PostgreSQL de verdad: quien tiene «products» (el administrador o un
  vendedor, en cualquier ubicación) cambia, desactiva, reactiva y elimina categorías y
  marcas con las funciones de Configuración; nadie más, y la base lo rechaza aunque la
  pantalla no lo ofreciera. Las reglas de la 0062 valen igual para el vendedor. Corregir
  el nombre de una categoría lleva el nombre nuevo a sus productos sin tocar códigos,
  precios, existencias ni ventas. Las concurrencias usan dos conexiones reales y no
  siguen hasta que PostgreSQL confirma que la segunda espera.
*/

import { randomUUID } from "node:crypto"

import { describe, it, expect } from "vitest"

import { enDosSesiones } from "./arnes.mjs"
import { crearCliente, crearEmpresa, crearFactura, crearVendedor, contar } from "./fixtures.mjs"
import { usarBaseDePrueba, totalDelLibro, totalEnCeldas } from "./ayudantes.mjs"

let base = null
let db = null

const { como, fila } = usarBaseDePrueba((b) => {
  base = b
  db = b.admin
})

const GUARDAR_CATEGORIA = "select public.guardar_categoria_de_producto($1, $2, $3, $4, $5) as r"
const ELIMINAR_CATEGORIA = "select public.eliminar_categoria_de_producto($1) as r"
const GUARDAR_MARCA = "select public.guardar_marca_de_producto($1, $2, $3, $4) as r"
const CREAR_PRODUCTO = `select public.crear_producto_con_codigo(p_clave => $1, p_categoria => $2, p_marca => $3, p_codigo => $4,
  p_nombre => $5, p_precio => 120, p_costo => null, p_stock_minimo => 5, p_proveedor => null, p_ubicacion => $6, p_existencia => $7) as r`

const filas = async (consulta, valores) => (await db.query(consulta, valores)).rows

async function rechazo(promesa) {
  try {
    await promesa
  } catch (error) {
    return { code: error.code, message: error.message }
  }

  throw new Error("Se esperaba un error y la operación pasó")
}

/*
  Una empresa con su administrador, una bodega y una ruta, un vendedor con «products»
  en cada una, uno con solo «pos», un contador (y uno con «products» marcado), y las
  acciones de la ventana de Inventario como cualquiera de ellos.
*/
async function empresa(nombre = "Inventario") {
  const admin = await crearEmpresa(db, nombre)
  const id = admin.empresa
  const ubicacion = async (nombreUbicacion, tipo) =>
    (await db.query("insert into ubicaciones (empresa_id, nombre, tipo) values ($1, $2, $3) returning id", [id, nombreUbicacion, tipo])).rows[0].id

  const bodega = await ubicacion("Bodega", "bodega")
  const ruta = await ubicacion("Ruta Local", "camion")
  const vendedor = await crearVendedor(db, { empresa: id, ubicacion: ruta, permisos: ["products"] })
  const deBodega = await crearVendedor(db, { empresa: id, ubicacion: bodega, permisos: ["products"] })
  const soloPos = await crearVendedor(db, { empresa: id, ubicacion: ruta, permisos: ["pos"] })
  const contador = await crearVendedor(db, { empresa: id, permisos: ["products-read", "inventory-all"] })
  const contadorConProducts = await crearVendedor(db, { empresa: id, permisos: ["products", "products-read"] })

  await db.query("update usuarios set rol = 'contador' where id = any($1)", [[contador.usuario, contadorConProducts.usuario]])

  const acciones = (quien) => ({
    guardarCategoria: (idCategoria, nombreCategoria, prefijo, bloque = null, activa = true) =>
      fila(quien.authId, GUARDAR_CATEGORIA, [idCategoria, nombreCategoria, prefijo, bloque, activa]),
    eliminarCategoria: (idCategoria) => fila(quien.authId, ELIMINAR_CATEGORIA, [idCategoria]),
    guardarMarca: (idMarca, nombreMarca, abreviatura, activa = true) => fila(quien.authId, GUARDAR_MARCA, [idMarca, nombreMarca, abreviatura, activa]),
  })

  // Un producto con el código que sugiere la base: deja la categoría y la marca con códigos.
  const crearProducto = async (quien, categoria, marca, { nombreProducto = "Cubo", existencia = 0 } = {}) => {
    const { codigo } = await fila(quien.authId, "select public.sugerir_codigo_de_producto($1, $2) as r", [categoria, marca])

    return fila(quien.authId, CREAR_PRODUCTO, [randomUUID(), categoria, marca, codigo, nombreProducto, existencia > 0 ? bodega : null, existencia])
  }

  return { admin, id, bodega, ruta, vendedor, deBodega, soloPos, contador, contadorConProducts, acciones, crearProducto }
}

const categoria = async (idCategoria) =>
  (await filas("select nombre, prefijo, bloque, activa from categorias_producto where id = $1", [idCategoria]))[0] ?? null

const marca = async (idMarca) => (await filas("select nombre, abreviatura, activa from marcas_producto where id = $1", [idMarca]))[0] ?? null

describe("0068: quien tiene «products» administra categorías y marcas", () => {
  for (const [quien, elegir] of [
    ["el administrador", (e) => e.admin],
    ["un vendedor con «products» en una ruta", (e) => e.vendedor],
    ["un vendedor con «products» en la bodega", (e) => e.deBodega],
  ]) {
    it(`${quien}: crea, corrige, desactiva, reactiva y elimina categorías; crea, corrige, desactiva y reactiva marcas`, async () => {
      const e = await empresa()
      const persona = elegir(e)
      const a = e.acciones(persona)
      const [usuario] = await filas("select id from usuarios where auth_id = $1", [persona.authId])

      const cat = await a.guardarCategoria(null, "Cargadores", "CAR", 3)
      expect(cat).toMatchObject({ bloque: 3, rango_desde: 30001, rango_hasta: 39999, productos: 0 })
      expect(await filas("select creada_por from categorias_producto where id = $1", [cat.id])).toEqual([{ creada_por: usuario.id }])

      await a.guardarCategoria(cat.id, "Cargadores rápidos", "CRG", 4)
      expect(await categoria(cat.id)).toEqual({ nombre: "Cargadores rápidos", prefijo: "CRG", bloque: 4, activa: true })

      await a.guardarCategoria(cat.id, "Cargadores rápidos", "CRG", null, false)
      expect((await categoria(cat.id)).activa).toBe(false)

      await a.guardarCategoria(cat.id, "Cargadores rápidos", "CRG", null, true)
      expect((await categoria(cat.id)).activa).toBe(true)

      await a.eliminarCategoria(cat.id)
      expect(await categoria(cat.id)).toBeNull()

      const mar = await a.guardarMarca(null, "Samsung", "SAM")
      expect(await filas("select creada_por from marcas_producto where id = $1", [mar.id])).toEqual([{ creada_por: usuario.id }])

      await a.guardarMarca(mar.id, "Samsung Electronics", "SMG")
      expect(await marca(mar.id)).toEqual({ nombre: "Samsung Electronics", abreviatura: "SMG", activa: true })

      await a.guardarMarca(mar.id, "Samsung Electronics", "SMG", false)
      expect((await marca(mar.id)).activa).toBe(false)

      await a.guardarMarca(mar.id, "Samsung Electronics", "SMG", true)
      expect((await marca(mar.id)).activa).toBe(true)
    })
  }

  it("lo que crea el administrador lo corrige el vendedor, y al revés", async () => {
    const e = await empresa()
    const delAdmin = await e.acciones(e.admin).guardarCategoria(null, "Cables", "CAB")
    const delVendedor = await e.acciones(e.vendedor).guardarMarca(null, "Xiaomi", "XIA")

    await e.acciones(e.vendedor).guardarCategoria(delAdmin.id, "Cables USB", "CAB")
    await e.acciones(e.admin).guardarMarca(delVendedor.id, "Xiaomi", "XIA", false)

    expect((await categoria(delAdmin.id)).nombre).toBe("Cables USB")
    expect((await marca(delVendedor.id)).activa).toBe(false)
  })
})

describe("0068: los demás siguen rechazados por la base", () => {
  it("sin «products», contador (también con «products» marcado), inactivo, con contraseña por cambiar o anónimo: nada cambia", async () => {
    const e = await empresa()
    const cat = await e.acciones(e.admin).guardarCategoria(null, "Cargadores", "CAR")
    const mar = await e.acciones(e.admin).guardarMarca(null, "Samsung", "SAM")
    const inactivo = await crearVendedor(db, { empresa: e.id, permisos: ["products"], activo: false })
    const porCambiar = await crearVendedor(db, { empresa: e.id, permisos: ["products"] })

    await db.query("update usuarios set debe_cambiar_contrasena = true where auth_id = $1", [porCambiar.authId])

    for (const quien of [e.soloPos, e.contador, e.contadorConProducts, inactivo, porCambiar]) {
      const a = e.acciones(quien)

      expect((await rechazo(a.guardarCategoria(cat.id, "Otra", "OTR", null, false))).code).toBe("42501")
      expect((await rechazo(a.guardarCategoria(null, "Nueva", "NUE"))).code).toBe("42501")
      expect((await rechazo(a.eliminarCategoria(cat.id))).code).toBe("42501")
      expect((await rechazo(a.guardarMarca(mar.id, "Otra", "OTR", false))).code).toBe("42501")
      expect((await rechazo(a.guardarMarca(null, "Nueva", "NUE"))).code).toBe("42501")
    }

    for (const [consulta, valores] of [
      [GUARDAR_CATEGORIA, [cat.id, "Otra", "OTR", null, false]],
      [ELIMINAR_CATEGORIA, [cat.id]],
      [GUARDAR_MARCA, [mar.id, "Otra", "OTR", false]],
    ]) {
      expect((await rechazo(como(null, consulta, valores))).code).toBe("42501")
    }

    expect(await categoria(cat.id)).toEqual({ nombre: "Cargadores", prefijo: "CAR", bloque: 1, activa: true })
    expect(await marca(mar.id)).toEqual({ nombre: "Samsung", abreviatura: "SAM", activa: true })
    expect(await contar(db, "categorias_producto", "empresa_id = $1", [e.id])).toBe(1)
    expect(await contar(db, "marcas_producto", "empresa_id = $1", [e.id])).toBe(1)
  })

  it("un usuario con «products» de otra empresa no encuentra ni cambia nada", async () => {
    const e = await empresa("Una")
    const otra = await empresa("Otra")
    const cat = await e.acciones(e.admin).guardarCategoria(null, "Cargadores", "CAR")
    const mar = await e.acciones(e.admin).guardarMarca(null, "Samsung", "SAM")

    await db.query("insert into productos (empresa_id, codigo, nombre, categoria, precio) values ($1, 'X-1', 'Ajeno', 'Cargadores', 10)", [e.id])

    for (const quien of [otra.admin, otra.vendedor]) {
      const a = otra.acciones(quien)

      expect((await rechazo(a.guardarCategoria(cat.id, "Otra", "OTR"))).code).toBe("SK002")
      expect((await rechazo(a.eliminarCategoria(cat.id))).code).toBe("SK002")
      expect((await rechazo(a.guardarMarca(mar.id, "Otra", "OTR"))).code).toBe("SK002")
    }

    expect(await categoria(cat.id)).toEqual({ nombre: "Cargadores", prefijo: "CAR", bloque: 1, activa: true })
    expect(await marca(mar.id)).toEqual({ nombre: "Samsung", abreviatura: "SAM", activa: true })
    expect(await filas("select categoria from productos where empresa_id = $1", [e.id])).toEqual([{ categoria: "Cargadores" }])
  })

  it("las tablas siguen cerradas a la sesión, también para quien tiene «products»", async () => {
    const e = await empresa()

    for (const quien of [e.vendedor, e.admin]) {
      for (const tabla of ["categorias_producto", "marcas_producto", "codigos_de_producto_asignados"]) {
        expect((await rechazo(como(quien.authId, `select * from ${tabla}`))).code).toBe("42501")
        expect((await rechazo(como(quien.authId, `update ${tabla} set empresa_id = empresa_id`))).code).toBe("42501")
        expect((await rechazo(como(quien.authId, `delete from ${tabla}`))).code).toBe("42501")
      }

      expect((await rechazo(como(quien.authId, "insert into categorias_producto (empresa_id, nombre, prefijo, bloque) values ($1, 'X', 'XX', 9)", [e.id]))).code).toBe("42501")
    }
  })
})

describe("0068: las reglas de la 0062 valen igual para el vendedor", () => {
  it("con códigos asignados: prefijo y bloque fijos, abreviatura fija, la categoría no se elimina; el nombre sí cambia", async () => {
    const e = await empresa()
    const a = e.acciones(e.vendedor)
    const cat = await a.guardarCategoria(null, "Cargadores", "CAR")
    const sam = await a.guardarMarca(null, "Samsung", "SAM")

    await e.crearProducto(e.vendedor, cat.id, sam.id)

    expect(await rechazo(a.guardarCategoria(cat.id, "Cargadores", "CRG"))).toEqual({
      code: "SK010",
      message: "La categoría «Cargadores» ya tiene códigos asignados: su prefijo y su bloque no cambian",
    })
    expect((await rechazo(a.guardarCategoria(cat.id, "Cargadores", "CAR", 5))).code).toBe("SK010")
    expect(await rechazo(a.eliminarCategoria(cat.id))).toEqual({
      code: "SK010",
      message: "La categoría «Cargadores» ya tiene códigos asignados: no se borra, se desactiva",
    })
    expect(await rechazo(a.guardarMarca(sam.id, "Samsung", "SMG"))).toEqual({
      code: "SK010",
      message: "La marca «Samsung» ya se usó en códigos asignados: su abreviatura no cambia",
    })

    await a.guardarCategoria(cat.id, "Cargadores de pared", "CAR", null, false)
    await a.guardarMarca(sam.id, "Samsung Electronics", "SAM", false)

    expect(await categoria(cat.id)).toEqual({ nombre: "Cargadores de pared", prefijo: "CAR", bloque: 1, activa: false })
    expect(await marca(sam.id)).toEqual({ nombre: "Samsung Electronics", abreviatura: "SAM", activa: false })
  })

  it("nombres, prefijos, bloques y abreviaturas no se repiten; los datos inválidos se rechazan", async () => {
    const e = await empresa()
    const a = e.acciones(e.deBodega)
    const car = await a.guardarCategoria(null, "Cargadores", "CAR", 1)
    const cab = await a.guardarCategoria(null, "Cables", "CAB", 2)
    const sam = await a.guardarMarca(null, "Samsung", "SAM")
    const app = await a.guardarMarca(null, "Apple", "APP")

    expect(await rechazo(a.guardarCategoria(cab.id, "cargadores", "CAB"))).toEqual({ code: "SK009", message: "Ya hay una categoría llamada «cargadores»" })
    expect(await rechazo(a.guardarCategoria(cab.id, "Cables", "CAR"))).toEqual({ code: "SK009", message: "El prefijo CAR ya es de otra categoría" })
    expect((await rechazo(a.guardarCategoria(cab.id, "Cables", "CAB", 1))).code).toBe("SK009")
    expect((await rechazo(a.guardarCategoria(null, "Cargadores", "OTR"))).code).toBe("SK009")
    expect((await rechazo(a.guardarCategoria(cab.id, "Cables", "C4B"))).code).toBe("SK001")
    expect((await rechazo(a.guardarCategoria(cab.id, " ", "CAB"))).code).toBe("SK001")
    expect((await rechazo(a.guardarCategoria(cab.id, "Cables", "CAB", 100))).code).toBe("SK001")
    expect(await rechazo(a.guardarMarca(app.id, "SAMSUNG", "APP"))).toEqual({ code: "SK009", message: "Ya hay una marca llamada «SAMSUNG»" })
    expect(await rechazo(a.guardarMarca(app.id, "Apple", "SAM"))).toEqual({ code: "SK009", message: "La abreviatura SAM ya es de otra marca" })
    expect((await rechazo(a.guardarMarca(app.id, "Apple", "A"))).code).toBe("SK001")
    expect((await rechazo(a.guardarCategoria(randomUUID(), "Nada", "NAD"))).code).toBe("SK002")
    expect((await rechazo(a.eliminarCategoria(randomUUID()))).code).toBe("SK002")

    expect(await categoria(car.id)).toEqual({ nombre: "Cargadores", prefijo: "CAR", bloque: 1, activa: true })
    expect(await categoria(cab.id)).toEqual({ nombre: "Cables", prefijo: "CAB", bloque: 2, activa: true })
    expect(await marca(sam.id)).toEqual({ nombre: "Samsung", abreviatura: "SAM", activa: true })
    expect(await marca(app.id)).toEqual({ nombre: "Apple", abreviatura: "APP", activa: true })
  })

  it("una categoría sin códigos se elimina y deja libres su prefijo y su bloque", async () => {
    const e = await empresa()
    const a = e.acciones(e.vendedor)
    const cat = await a.guardarCategoria(null, "Soportes", "SOP", 7)

    await a.eliminarCategoria(cat.id)

    expect((await a.guardarCategoria(null, "Soportes de auto", "SOP", 7)).bloque).toBe(7)
  })
})

describe("0068: corregir el nombre de una categoría", () => {
  it("sus productos pasan al nombre nuevo; códigos, precios, costos, marcas, existencias y ventas no cambian", async () => {
    const e = await empresa()
    const otra = await empresa("Ajena")
    const a = e.acciones(e.vendedor)
    const car = await a.guardarCategoria(null, "Cargadores", "CAR")
    const sam = await a.guardarMarca(null, "Samsung", "SAM")
    const generado = await e.crearProducto(e.admin, car.id, sam.id, { nombreProducto: "Cubo 20W", existencia: 9 })
    const insertar = (empresaId, codigo, categoriaTexto) =>
      db.query("insert into productos (empresa_id, codigo, nombre, categoria, precio, costo) values ($1, $2, 'Previo', $3, 50, 20)", [empresaId, codigo, categoriaTexto])

    // Escrita a mano como texto, con otras mayúsculas o espacios de más: es la misma categoría.
    await insertar(e.id, "MANUAL-1", "cargadores")
    await insertar(e.id, "MANUAL-2", "  CARGADORES  ")
    await insertar(e.id, "OTRA-1", "Cables")
    await insertar(e.id, "OTRA-2", "Cargadores rápidos de auto")
    await insertar(otra.id, "AJENO-1", "Cargadores")

    const cliente = await crearCliente(db, e.id)
    await crearFactura(db, { empresa: e.id, clienteId: cliente, total: 120 })

    const productos = (empresaId) =>
      filas(
        "select id, codigo, nombre, precio::float8 as precio, costo::float8 as costo, marca_id, stock_minimo from productos where empresa_id = $1 order by codigo",
        [empresaId]
      )
    const ventas = () => filas("select * from ventas where empresa_id = $1 order by id", [e.id])
    const asignados = () => filas("select * from codigos_de_producto_asignados where empresa_id = $1 order by numero", [e.id])
    const antes = { productos: await productos(e.id), ajenos: await filas("select * from productos where empresa_id = $1", [otra.id]), ventas: await ventas(), asignados: await asignados() }

    const r = await a.guardarCategoria(car.id, "Cargadores de pared", "CAR")

    expect(r.productos).toBe(3)
    expect(await filas("select codigo, categoria from productos where empresa_id = $1 order by codigo", [e.id])).toEqual([
      { codigo: "LC-CAR-SAM-10001", categoria: "Cargadores de pared" },
      { codigo: "MANUAL-1", categoria: "Cargadores de pared" },
      { codigo: "MANUAL-2", categoria: "Cargadores de pared" },
      { codigo: "OTRA-1", categoria: "Cables" },
      { codigo: "OTRA-2", categoria: "Cargadores rápidos de auto" },
    ])
    expect(await productos(e.id)).toEqual(antes.productos)
    expect(await filas("select * from productos where empresa_id = $1", [otra.id])).toEqual(antes.ajenos)
    expect(await ventas()).toEqual(antes.ventas)
    expect(await asignados()).toEqual(antes.asignados)
    expect(await totalDelLibro(db, generado.producto_id)).toBe(9)
    expect(await totalEnCeldas(db, generado.producto_id)).toBe(9)

    // La lista que leen Inventario, sus filtros y la copia sin conexión ya trae el nombre nuevo.
    const vista = await como(e.vendedor.authId, "select codigo, categoria from productos_con_stock where codigo like 'LC-%' or codigo like 'MANUAL-%' order by codigo")
    expect(vista.rows.map((p) => p.categoria)).toEqual(["Cargadores de pared", "Cargadores de pared", "Cargadores de pared"])

    // Y el código sigue saliendo de la misma categoría.
    expect((await fila(e.vendedor.authId, "select public.sugerir_codigo_de_producto($1, $2) as r", [car.id, sam.id])).codigo).toBe("LC-CAR-SAM-10002")
  })

  it("cambiar solo mayúsculas también llega a los productos; sin cambio de nombre no se toca ninguno", async () => {
    const e = await empresa()
    const a = e.acciones(e.admin)
    const cat = await a.guardarCategoria(null, "cables usb", "CAB")

    await db.query("insert into productos (empresa_id, codigo, nombre, categoria, precio) values ($1, 'C-1', 'Cable', 'cables usb', 10)", [e.id])

    expect((await a.guardarCategoria(cat.id, "Cables USB", "CAB")).productos).toBe(1)
    expect((await a.guardarCategoria(cat.id, "Cables USB", "CAB", null, false)).productos).toBe(0)
    expect(await filas("select categoria from productos where empresa_id = $1", [e.id])).toEqual([{ categoria: "Cables USB" }])
  })

  it("corregir el nombre de una marca no toca los productos, que la guardan por su id", async () => {
    const e = await empresa()
    const a = e.acciones(e.vendedor)
    const cat = await a.guardarCategoria(null, "Cargadores", "CAR")
    const sam = await a.guardarMarca(null, "Samsung", "SAM")
    const p = await e.crearProducto(e.vendedor, cat.id, sam.id)
    const antes = await filas("select * from productos where id = $1", [p.producto_id])

    await a.guardarMarca(sam.id, "Samsung Electronics", "SAM")

    expect(await filas("select * from productos where id = $1", [p.producto_id])).toEqual(antes)
  })

  it("si el cambio se rechaza, ningún producto cambia", async () => {
    const e = await empresa()
    const a = e.acciones(e.vendedor)
    const car = await a.guardarCategoria(null, "Cargadores", "CAR")

    await a.guardarCategoria(null, "Cables", "CAB")
    await db.query("insert into productos (empresa_id, codigo, nombre, categoria, precio) values ($1, 'C-1', 'Cubo', 'Cargadores', 10)", [e.id])

    expect((await rechazo(a.guardarCategoria(car.id, "Cables", "CAR"))).code).toBe("SK009")
    expect((await rechazo(e.acciones(e.soloPos).guardarCategoria(car.id, "Otra", "CAR"))).code).toBe("42501")
    expect(await filas("select categoria from productos where empresa_id = $1", [e.id])).toEqual([{ categoria: "Cargadores" }])
  })
})

describe("0068: dos usuarios a la vez", () => {
  const editar = (quien, valores) => ({ authId: quien.authId, hacer: (c) => c.query(GUARDAR_CATEGORIA, valores) })

  it("dos correcciones de la misma categoría: la segunda espera, gana la última y los productos quedan con ella", async () => {
    const e = await empresa()
    const cat = await e.acciones(e.admin).guardarCategoria(null, "Cargadores", "CAR")

    await db.query("insert into productos (empresa_id, codigo, nombre, categoria, precio) values ($1, 'C-1', 'Cubo', 'Cargadores', 10)", [e.id])

    const r = await enDosSesiones(base, db, {
      primera: editar(e.admin, [cat.id, "Cargadores de pared", "CAR", null, true]),
      segunda: editar(e.vendedor, [cat.id, "Cargadores USB", "CAR", null, true]),
    })

    expect(r.espera).toMatch(/^Lock\//)
    expect(r.respuesta.rows[0].r.productos).toBe(1)
    expect(await categoria(cat.id)).toEqual({ nombre: "Cargadores USB", prefijo: "CAR", bloque: 1, activa: true })
    expect(await filas("select categoria from productos where empresa_id = $1", [e.id])).toEqual([{ categoria: "Cargadores USB" }])
  })

  it("dos categorías llevadas al mismo nombre a la vez: la segunda espera y recibe SK009", async () => {
    const e = await empresa()
    const car = await e.acciones(e.admin).guardarCategoria(null, "Cargadores", "CAR")
    const cab = await e.acciones(e.admin).guardarCategoria(null, "Cables", "CAB")

    const r = await enDosSesiones(base, db, {
      primera: editar(e.vendedor, [car.id, "Accesorios", "CAR", null, true]),
      segunda: editar(e.deBodega, [cab.id, "accesorios", "CAB", null, true]),
    })

    expect(r.espera).toMatch(/^Lock\//)
    expect(r.error.code).toBe("SK009")
    expect((await categoria(car.id)).nombre).toBe("Accesorios")
    expect((await categoria(cab.id)).nombre).toBe("Cables")
  })

  it("una corrección que toma el bloque que un alta iba a usar, a la vez: el alta espera y toma otro", async () => {
    const e = await empresa()
    const cat = await e.acciones(e.admin).guardarCategoria(null, "Cargadores", "CAR", 1)

    // El bloque 4 es el recomendado para VID (0063): la corrección se lo lleva primero.
    const r = await enDosSesiones(base, db, {
      primera: editar(e.vendedor, [cat.id, "Cargadores", "CAR", 4, true]),
      segunda: { authId: e.deBodega.authId, hacer: (c) => c.query("select public.crear_categoria_de_producto('Vidrios', 'VID') as r") },
    })

    expect(r.espera).toMatch(/^Lock\//)
    expect(await filas("select prefijo, bloque from categorias_producto where empresa_id = $1 order by bloque", [e.id])).toEqual([
      { prefijo: "VID", bloque: 1 },
      { prefijo: "CAR", bloque: 4 },
    ])
  })
})

describe("0068: crear y usar enseguida", () => {
  it("el vendedor crea categoría y marca desde la ventana y genera el código del producto sin esperar nada", async () => {
    const e = await empresa()
    const a = e.acciones(e.vendedor)
    const cat = await a.guardarCategoria(null, "Parlantes", "PAR")
    const mar = await a.guardarMarca(null, "Genérica", "GEN")
    const alta = await e.crearProducto(e.vendedor, cat.id, mar.id, { nombreProducto: "Parlante mini" })

    expect(alta.codigo).toBe("LC-PAR-GEN-10001")
    expect(await filas("select categoria from productos where id = $1", [alta.producto_id])).toEqual([{ categoria: "Parlantes" }])

    const catalogo = await fila(e.vendedor.authId, "select public.catalogo_de_codigos() as r")
    expect(catalogo.categorias.map((c) => c.nombre)).toEqual(["Parlantes"])
    expect(catalogo.marcas.map((m) => m.nombre)).toEqual(["Genérica"])
  })
})
