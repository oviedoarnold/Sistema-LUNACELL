/*
  0063 contra PostgreSQL de verdad: quien tiene «products», en cualquier ubicación, crea
  categorías y marcas desde el formulario de producto; nadie más, y con estas funciones
  nada se cambia, desactiva ni reactiva. El bloque respeta la asignación inicial
  recomendada sin perder capacidad. Las concurrencias usan dos conexiones reales y no
  siguen hasta que PostgreSQL confirma que la segunda espera el candado.
*/

import { randomUUID } from "node:crypto"

import { describe, it, expect } from "vitest"

import { enDosSesiones } from "./arnes.mjs"
import { crearEmpresa, crearVendedor, contar } from "./fixtures.mjs"
import { usarBaseDePrueba, totalDelLibro, totalEnCeldas } from "./ayudantes.mjs"

let base = null
let db = null

const { como, fila } = usarBaseDePrueba((b) => {
  base = b
  db = b.admin
})

const CATEGORIA = "select public.crear_categoria_de_producto($1, $2) as r"
const MARCA = "select public.crear_marca_de_producto($1, $2) as r"

const filas = async (consulta, valores) => (await db.query(consulta, valores)).rows

// El rechazo con su detalle (qué se repite), que el formulario usa para decidir.
async function rechazo(promesa) {
  try {
    await promesa
  } catch (error) {
    return { code: error.code, message: error.message, detail: error.detail ?? null }
  }

  throw new Error("Se esperaba un error y la operación pasó")
}

/*
  Una empresa con su administrador, una ubicación de cada tipo, un vendedor con
  «products» en cada una (y uno sin ubicación), uno con solo «pos», un contador y cómo
  crear como cada uno.
*/
async function empresa(nombre = "Catálogo") {
  const admin = await crearEmpresa(db, nombre)
  const id = admin.empresa
  const ubicacion = async (nombreUbicacion, tipo) =>
    (await db.query("insert into ubicaciones (empresa_id, nombre, tipo) values ($1, $2, $3) returning id", [id, nombreUbicacion, tipo])).rows[0].id

  const bodega = await ubicacion("Bodega", "bodega")
  const store = await ubicacion("Store", "tienda")
  const rutaLocal = await ubicacion("Ruta Local", "camion")
  const gira = await ubicacion("Gira Norte", "otro")
  const conProducts = (u) => crearVendedor(db, { empresa: id, ubicacion: u, permisos: ["products"] })

  const vendedores = {
    bodega: await conProducts(bodega),
    store: await conProducts(store),
    rutaLocal: await conProducts(rutaLocal),
    gira: await conProducts(gira),
    sinUbicacion: await conProducts(null),
  }

  const soloPos = await crearVendedor(db, { empresa: id, ubicacion: store, permisos: ["pos"] })
  const contador = await crearVendedor(db, { empresa: id, permisos: ["products-read", "inventory-all"] })

  await db.query("update usuarios set rol = 'contador' where id = $1", [contador.usuario])

  const categoria = (quien, nombreCategoria, prefijo) => fila(quien.authId, CATEGORIA, [nombreCategoria, prefijo])
  const marca = (quien, nombreMarca, abreviatura) => fila(quien.authId, MARCA, [nombreMarca, abreviatura])

  return { admin, id, bodega, store, vendedores, vendedor: vendedores.store, soloPos, contador, categoria, marca }
}

const bloques = async (empresaId) =>
  (await filas("select prefijo, bloque from categorias_producto where empresa_id = $1 order by bloque", [empresaId])).map((c) => `${c.prefijo}:${c.bloque}`)

// Ocupa directamente, como dueño, los bloques dados con prefijos de relleno.
async function ocupar(empresaId, desde, hasta) {
  await db.query(
    `insert into categorias_producto (empresa_id, nombre, prefijo, bloque)
     select $1, 'Relleno ' || b, chr(65 + b / 26 % 26) || chr(65 + b % 26) || 'Z', b from generate_series($2::int, $3::int) b`,
    [empresaId, desde, hasta]
  )
}

describe("0063: quién crea categorías y marcas", () => {
  it("cada vendedor con «products», en cualquier ubicación o sin ella, crea categorías y marcas activas a su nombre", async () => {
    const e = await empresa()
    const lista = Object.entries(e.vendedores)

    for (const [i, [donde, quien]] of lista.entries()) {
      const prefijo = ["BAT", "ADP", "SOP", "POW", "PAN"][i]
      const cat = await e.categoria(quien, `Categoría ${donde}`, prefijo)
      const mar = await e.marca(quien, `Marca ${donde}`, `M${i}X`)

      expect(Object.keys(cat).sort()).toEqual(["bloque", "id", "nombre", "prefijo", "rango_desde", "rango_hasta"])
      expect(Object.keys(mar).sort()).toEqual(["abreviatura", "id", "nombre"])

      const [guardada] = await filas("select activa, creada_por from categorias_producto where id = $1", [cat.id])
      const [guardadaMarca] = await filas("select activa, creada_por from marcas_producto where id = $1", [mar.id])
      const [usuario] = await filas("select id from usuarios where auth_id = $1", [quien.authId])

      expect(guardada).toEqual({ activa: true, creada_por: usuario.id })
      expect(guardadaMarca).toEqual({ activa: true, creada_por: usuario.id })
    }

    expect(await contar(db, "categorias_producto", "empresa_id = $1", [e.id])).toBe(lista.length)
  })

  it("el administrador también crea con ellas", async () => {
    const e = await empresa()

    expect((await e.categoria(e.admin, "Cargadores", "CAR")).bloque).toBe(1)
    expect((await e.marca(e.admin, "Samsung", "SAM")).abreviatura).toBe("SAM")
  })

  it("sin «products», contador, inactivo, con contraseña por cambiar o anónimo: no crean nada", async () => {
    const e = await empresa()
    const inactivo = await crearVendedor(db, { empresa: e.id, permisos: ["products"], activo: false })
    const porCambiar = await crearVendedor(db, { empresa: e.id, permisos: ["products"] })

    await db.query("update usuarios set debe_cambiar_contrasena = true where auth_id = $1", [porCambiar.authId])

    for (const quien of [e.soloPos, e.contador, inactivo, porCambiar]) {
      expect((await rechazo(e.categoria(quien, "Cargadores", "CAR"))).code).toBe("42501")
      expect((await rechazo(e.marca(quien, "Samsung", "SAM"))).code).toBe("42501")
    }

    for (const consulta of [CATEGORIA, MARCA]) {
      expect((await rechazo(como(null, consulta, ["Cargadores", "CAR"]))).code).toBe("42501")
    }

    expect(await contar(db, "categorias_producto", "empresa_id = $1", [e.id])).toBe(0)
    expect(await contar(db, "marcas_producto", "empresa_id = $1", [e.id])).toBe(0)
  })

  it("el vendedor sigue sin cambiar, desactivar ni borrar, y sin escribir directo en las tablas", async () => {
    const e = await empresa()
    const cat = await e.categoria(e.vendedor, "Cargadores", "CAR")
    const mar = await e.marca(e.vendedor, "Samsung", "SAM")

    expect((await rechazo(fila(e.vendedor.authId, "select public.guardar_categoria_de_producto($1, 'Otra', 'OTR', null, false) as r", [cat.id]))).code).toBe("42501")
    expect((await rechazo(fila(e.vendedor.authId, "select public.guardar_marca_de_producto($1, 'Otra', 'OTR', false) as r", [mar.id]))).code).toBe("42501")
    expect((await rechazo(fila(e.vendedor.authId, "select public.eliminar_categoria_de_producto($1) as r", [cat.id]))).code).toBe("42501")

    for (const tabla of ["categorias_producto", "marcas_producto", "codigos_de_producto_asignados"]) {
      expect((await rechazo(como(e.vendedor.authId, `select * from ${tabla}`))).code).toBe("42501")
      expect((await rechazo(como(e.vendedor.authId, `update ${tabla} set empresa_id = empresa_id`))).code).toBe("42501")
      expect((await rechazo(como(e.vendedor.authId, `delete from ${tabla}`))).code).toBe("42501")
    }

    expect((await rechazo(como(e.vendedor.authId, "insert into marcas_producto (empresa_id, nombre, abreviatura) values ($1, 'X', 'XX')", [e.id]))).code).toBe("42501")
    expect(await filas("select nombre, prefijo, activa from categorias_producto where id = $1", [cat.id])).toEqual([{ nombre: "Cargadores", prefijo: "CAR", activa: true }])
  })

  it("crear con el nombre de una existente no la cambia ni la reactiva", async () => {
    const e = await empresa()
    const cat = await e.categoria(e.vendedor, "Cables", "CAB")
    const mar = await e.marca(e.vendedor, "Apple", "APP")

    await fila(e.admin.authId, "select public.guardar_categoria_de_producto($1, 'Cables', 'CAB', null, false) as r", [cat.id])
    await fila(e.admin.authId, "select public.guardar_marca_de_producto($1, 'Apple', 'APP', false) as r", [mar.id])

    const deCategoria = await rechazo(e.categoria(e.vendedor, "cables", "CBL"))
    const deMarca = await rechazo(e.marca(e.vendedor, "APPLE", "APL"))

    expect(deCategoria).toEqual({ code: "SK009", detail: "nombre", message: "Ya hay una categoría llamada «Cables», desactivada: pide al administrador que la reactive" })
    expect(deMarca).toEqual({ code: "SK009", detail: "nombre", message: "Ya hay una marca llamada «Apple», desactivada: pide al administrador que la reactive" })
    expect(await filas("select nombre, prefijo, bloque, activa from categorias_producto where empresa_id = $1", [e.id])).toEqual([{ nombre: "Cables", prefijo: "CAB", bloque: 2, activa: false }])
    expect(await filas("select nombre, abreviatura, activa from marcas_producto where empresa_id = $1", [e.id])).toEqual([{ nombre: "Apple", abreviatura: "APP", activa: false }])
  })
})

describe("0063: datos y duplicados", () => {
  it("limpia espacios, pasa el prefijo a mayúsculas y rechaza datos inválidos", async () => {
    const e = await empresa()
    const cat = await e.categoria(e.vendedor, "  Power    banks  ", " pow ")
    const mar = await e.marca(e.vendedor, "  Hoco   Plus ", "hoc")

    expect([cat.nombre, cat.prefijo]).toEqual(["Power banks", "POW"])
    expect([mar.nombre, mar.abreviatura]).toEqual(["Hoco Plus", "HOC"])

    for (const [nombre, prefijo] of [["", "OTR"], ["   ", "OTR"], ["x".repeat(61), "OTR"], ["Otra", "C1"], ["Otra", "CARGA"], ["Otra", "CÁR"], ["Otra", "C"], ["Otra", null]]) {
      expect((await rechazo(e.categoria(e.vendedor, nombre, prefijo))).code).toBe("SK001")
    }

    for (const [nombre, abreviatura] of [["", "OTR"], ["Otra", "S"], ["Otra", "SAMSU"], ["Otra", "S-1"], ["Otra", "ÑA"]]) {
      expect((await rechazo(e.marca(e.vendedor, nombre, abreviatura))).code).toBe("SK001")
    }
  })

  it("nombre repetido frente a prefijo de otra categoría: dos rechazos distintos", async () => {
    const e = await empresa()

    await e.categoria(e.admin, "Cargadores", "CAR")

    expect(await rechazo(e.categoria(e.vendedor, "  CARGADORES ", "CRG"))).toEqual({ code: "SK009", detail: "nombre", message: "Ya hay una categoría llamada «Cargadores»" })
    expect(await rechazo(e.categoria(e.vendedor, "Carcasas", "car"))).toEqual({ code: "SK009", detail: "prefijo", message: "El prefijo CAR ya es de la categoría «Cargadores». Elige otro." })
    expect((await e.categoria(e.vendedor, "Carcasas", "CRC")).bloque).toBe(7)
  })

  it("nombre repetido frente a abreviatura de otra marca; GEN se crea y se usa en cualquier categoría", async () => {
    const e = await empresa()

    await e.marca(e.admin, "Samsung", "SAM")

    expect(await rechazo(e.marca(e.vendedor, "samsung", "SMG"))).toEqual({ code: "SK009", detail: "nombre", message: "Ya hay una marca llamada «Samsung»" })
    expect(await rechazo(e.marca(e.vendedor, "Sampo", "sam"))).toEqual({ code: "SK009", detail: "abreviatura", message: "La abreviatura SAM ya es de la marca «Samsung». Elige otra." })

    const gen = await e.marca(e.vendedor, "Genérica", "GEN")
    const car = await e.categoria(e.vendedor, "Cargadores", "CAR")
    const cab = await e.categoria(e.vendedor, "Cables", "CAB")

    expect((await fila(e.vendedor.authId, "select public.sugerir_codigo_de_producto($1, $2) as r", [car.id, gen.id])).codigo).toBe("LC-CAR-GEN-10001")
    expect((await fila(e.vendedor.authId, "select public.sugerir_codigo_de_producto($1, $2) as r", [cab.id, gen.id])).codigo).toBe("LC-CAB-GEN-20001")
  })

  it("cada empresa tiene las suyas: mismos nombres, prefijos y bloques en otra empresa", async () => {
    const a = await empresa("A")
    const b = await empresa("B")
    const carA = await a.categoria(a.vendedor, "Cargadores", "CAR")
    const carB = await b.categoria(b.vendedor, "Cargadores", "CAR")

    await a.marca(a.vendedor, "Samsung", "SAM")
    await b.marca(b.vendedor, "Samsung", "SAM")

    expect([carA.bloque, carB.bloque]).toEqual([1, 1])
    expect((await fila(b.vendedor.authId, "select public.catalogo_de_codigos() as r")).categorias.map((c) => c.id)).toEqual([carB.id])
    expect((await rechazo(fila(b.vendedor.authId, "select public.sugerir_codigo_de_producto($1, null) as r", [carA.id]))).code).toBe("SK002")
  })
})

describe("0063: bloques", () => {
  it("la asignación inicial recomendada se respeta en cualquier orden y las demás toman del 7 en adelante", async () => {
    const e = await empresa()

    await e.categoria(e.vendedor, "Cables", "CAB")
    await e.categoria(e.vendedor, "Baterías", "BAT")
    await e.categoria(e.vendedores.gira, "Parlantes", "PAR")
    await e.categoria(e.vendedores.bodega, "Cargadores", "CAR")
    await e.categoria(e.vendedor, "Adaptadores", "ADP")
    await e.categoria(e.vendedores.rutaLocal, "Vidrios templados", "VID")
    await e.categoria(e.vendedor, "Auriculares", "AUD")
    await e.categoria(e.vendedor, "Cobertores", "COB")
    await e.categoria(e.vendedor, "Soportes", "SOP")

    expect(await bloques(e.id)).toEqual(["CAR:1", "CAB:2", "AUD:3", "VID:4", "COB:5", "PAR:6", "BAT:7", "ADP:8", "SOP:9"])
  })

  it("los rangos salen del bloque y el código generado cae en el suyo", async () => {
    const e = await empresa()
    const aud = await e.categoria(e.vendedor, "Auriculares", "AUD")
    const bat = await e.categoria(e.vendedor, "Baterías", "BAT")

    expect([aud.bloque, aud.rango_desde, aud.rango_hasta]).toEqual([3, 30001, 39999])
    expect([bat.bloque, bat.rango_desde, bat.rango_hasta]).toEqual([7, 70001, 79999])
  })

  it("un prefijo recomendado que ya existe en otro bloque libera el suyo", async () => {
    const e = await empresa()

    await fila(e.admin.authId, "select public.guardar_categoria_de_producto(null, 'Cargadores', 'CAR', 10, true) as r")

    expect((await e.categoria(e.vendedor, "Baterías", "BAT")).bloque).toBe(1)
    expect((await e.categoria(e.vendedor, "Cables", "CAB")).bloque).toBe(2)
  })

  it("con el bloque recomendado ocupado, el prefijo recomendado toma el siguiente libre", async () => {
    const e = await empresa()

    await fila(e.admin.authId, "select public.guardar_categoria_de_producto(null, 'Otra', 'OTR', 1, true) as r")

    expect((await e.categoria(e.vendedor, "Cargadores", "CAR")).bloque).toBe(7)
  })

  it("si solo quedan bloques guardados se usan, y sin ninguno libre: SK005 sin crear nada", async () => {
    const e = await empresa()

    await ocupar(e.id, 7, 99)

    expect((await e.categoria(e.vendedor, "Baterías", "BAT")).bloque).toBe(1)
    expect((await e.categoria(e.vendedor, "Adaptadores", "ADP")).bloque).toBe(2)

    await ocupar(e.id, 3, 6)

    expect(await rechazo(e.categoria(e.vendedor, "Soportes", "SOP"))).toEqual({ code: "SK005", detail: null, message: "No quedan bloques libres para otra categoría" })
    expect(await contar(db, "categorias_producto", "empresa_id = $1", [e.id])).toBe(99)
  })
})

describe("0063: concurrencia", () => {
  const crear = (quien, consulta, valores) => ({ authId: quien.authId, hacer: (c) => c.query(consulta, valores) })

  it("la misma categoría a la vez: la segunda espera y recibe SK009 de nombre; queda una", async () => {
    const e = await empresa()
    const r = await enDosSesiones(base, db, {
      primera: crear(e.vendedores.bodega, CATEGORIA, ["Cargadores", "CAR"]),
      segunda: crear(e.vendedores.rutaLocal, CATEGORIA, ["cargadores", "CAR"]),
    })

    expect(r.espera).toMatch(/^Lock\//)
    expect([r.error.code, r.error.detail]).toEqual(["SK009", "nombre"])
    expect(await bloques(e.id)).toEqual(["CAR:1"])
  })

  it("dos categorías distintas a la vez: bloques distintos, sin repetir", async () => {
    const e = await empresa()
    const r = await enDosSesiones(base, db, {
      primera: crear(e.vendedores.bodega, CATEGORIA, ["Baterías", "BAT"]),
      segunda: crear(e.vendedores.gira, CATEGORIA, ["Adaptadores", "ADP"]),
    })

    expect(r.espera).toMatch(/^Lock\//)
    expect(r.respuesta.rows[0].r.bloque).toBe(8)
    expect(await bloques(e.id)).toEqual(["BAT:7", "ADP:8"])
  })

  it("dos nombres con el mismo prefijo a la vez: la segunda recibe SK009 de prefijo", async () => {
    const e = await empresa()
    const r = await enDosSesiones(base, db, {
      primera: crear(e.vendedor, CATEGORIA, ["Cargadores", "CAR"]),
      segunda: crear(e.vendedores.gira, CATEGORIA, ["Carcasas", "CAR"]),
    })

    expect([r.error.code, r.error.detail]).toEqual(["SK009", "prefijo"])
    expect(await bloques(e.id)).toEqual(["CAR:1"])
  })

  it("el alta del vendedor y la del administrador comparten candado: no se reparten el mismo bloque", async () => {
    const e = await empresa()
    const r = await enDosSesiones(base, db, {
      primera: crear(e.admin, "select public.guardar_categoria_de_producto(null, 'Repuestos', 'REP', null, true) as r", []),
      segunda: crear(e.vendedor, CATEGORIA, ["Baterías", "BAT"]),
    })

    expect(r.espera).toMatch(/^Lock\//)
    expect(await bloques(e.id)).toEqual(["REP:1", "BAT:7"])
  })

  it("la misma marca a la vez: la segunda espera y recibe SK009 de nombre; queda una", async () => {
    const e = await empresa()
    const r = await enDosSesiones(base, db, {
      primera: crear(e.vendedores.store, MARCA, ["Samsung", "SAM"]),
      segunda: crear(e.vendedores.gira, MARCA, ["SAMSUNG", "SMG"]),
    })

    expect(r.espera).toMatch(/^Lock\//)
    expect([r.error.code, r.error.detail]).toEqual(["SK009", "nombre"])
    expect(await filas("select nombre, abreviatura from marcas_producto where empresa_id = $1", [e.id])).toEqual([{ nombre: "Samsung", abreviatura: "SAM" }])
  })

  it("la misma abreviatura para marcas distintas a la vez: la segunda recibe SK009 de abreviatura", async () => {
    const e = await empresa()
    const r = await enDosSesiones(base, db, {
      primera: crear(e.vendedor, MARCA, ["Samsung", "SAM"]),
      segunda: crear(e.vendedores.bodega, MARCA, ["Sampo", "SAM"]),
    })

    expect([r.error.code, r.error.detail]).toEqual(["SK009", "abreviatura"])
  })
})

describe("0063: generar y crear después de crear la categoría y la marca", () => {
  it("el vendedor crea categoría y marca, genera y da de alta con existencia inicial en una transacción", async () => {
    const e = await empresa()
    const quien = e.vendedores.bodega
    const cat = await e.categoria(quien, "Cargadores", "CAR")
    const sam = await e.marca(quien, "Samsung", "SAM")
    const { codigo } = await fila(quien.authId, "select public.sugerir_codigo_de_producto($1, $2) as r", [cat.id, sam.id])

    expect(codigo).toBe("LC-CAR-SAM-10001")

    const alta = await fila(
      quien.authId,
      `select public.crear_producto_con_codigo(p_clave => $1, p_categoria => $2, p_marca => $3, p_codigo => $4, p_nombre => 'Cubo 20W',
         p_precio => 120, p_costo => null, p_stock_minimo => 5, p_proveedor => null, p_ubicacion => $5, p_existencia => 9) as r`,
      [randomUUID(), cat.id, sam.id, codigo, e.bodega]
    )

    expect(alta.codigo).toBe("LC-CAR-SAM-10001")
    expect(await totalDelLibro(db, alta.producto_id)).toBe(9)
    expect(await totalEnCeldas(db, alta.producto_id)).toBe(9)
    expect(await filas("select costo::float from productos where id = $1", [alta.producto_id])).toEqual([{ costo: 0 }])
    expect(await filas("select numero, origen from codigos_de_producto_asignados where categoria_id = $1", [cat.id])).toEqual([{ numero: 10001, origen: "automatico" }])
  })

  it("los códigos que ya tenían el prefijo quedan registrados; uno fuera del rango impide la categoría", async () => {
    const e = await empresa()
    const insertar = (codigo) => db.query("insert into productos (empresa_id, codigo, nombre, categoria, precio) values ($1, $2, 'Previo', 'X', 10) returning id", [e.id, codigo])
    const previo = (await insertar("LC-AUD-SAM-30002")).rows[0].id

    await insertar("LC-VID-SAM-10001")

    const aud = await e.categoria(e.vendedor, "Auriculares", "AUD")
    const [usuario] = await filas("select id from usuarios where auth_id = $1", [e.vendedor.authId])

    expect(await filas("select numero, origen, producto_id, usuario_id from codigos_de_producto_asignados where categoria_id = $1", [aud.id])).toEqual([
      { numero: 30002, origen: "manual", producto_id: previo, usuario_id: usuario.id },
    ])

    const error = await rechazo(e.categoria(e.vendedor, "Vidrios templados", "VID"))

    expect(error.code).toBe("SK011")
    expect(error.message).toContain("LC-VID-SAM-10001")
    expect(await contar(db, "categorias_producto", "empresa_id = $1 and prefijo = 'VID'", [e.id])).toBe(0)
    expect(await filas("select codigo from productos where empresa_id = $1 order by codigo", [e.id])).toEqual([{ codigo: "LC-AUD-SAM-30002" }, { codigo: "LC-VID-SAM-10001" }])
  })
})
