/*
  0064 contra PostgreSQL de verdad: el acceso sigue a la ubicación asignada (vendedores
  de una ubicación habilitada, sin permisos nuevos ni «products»), el administrador ve
  todo, y nadie más ve nada. La lista sale del cálculo y cambia sola con la existencia;
  el tránsito cubre sin contar como existencia; los mínimos no se pisan entre usuarios;
  ninguna respuesta trae costos. Las concurrencias usan dos conexiones reales y no
  siguen hasta que PostgreSQL confirma que la segunda espera el candado.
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

const RESUMEN = "select public.resumen_de_reabastecimiento() as r"
const LISTA = "select * from public.necesidades_de_reabastecimiento($1)"
const GUARDAR = "select public.guardar_minimo_de_reabastecimiento($1, $2, $3, $4) as r"
const HABILITAR = "select public.configurar_ubicacion_de_reabastecimiento($1, $2) as r"
const CONFIGURACION = "select public.configuracion_de_reabastecimiento() as r"

const filas = async (consulta, valores) => (await db.query(consulta, valores)).rows

/*
  Una empresa como la del cliente: Bodega, Store, Ruta local y una gira, con vendedores
  sin «products» en Bodega y en Store, uno con «products» en Bodega, un rutero, un
  contador, un inactivo y uno con contraseña temporal (ambos asignados a Bodega).
*/
async function empresa(nombre = "Reabastecimiento") {
  const admin = await crearEmpresa(db, nombre)
  const id = admin.empresa
  const ubicacion = async (n, tipo) => (await filas("insert into ubicaciones (empresa_id, nombre, tipo) values ($1, $2, $3) returning id", [id, n, tipo]))[0].id

  const bodega = await ubicacion("Lunacell Bodega", "bodega")
  const store = await ubicacion("Lunacell Store", "tienda")
  const rutaLocal = await ubicacion("Ruta local", "camion")
  const gira = await ubicacion("Ruta gira 1", "camion")
  const vendedor = (u, permisos = ["pos"], extra = {}) => crearVendedor(db, { empresa: id, ubicacion: u, permisos, ...extra })

  const v = {
    bodega: await vendedor(bodega),
    bodega2: await vendedor(bodega),
    bodegaProducts: await vendedor(bodega, ["pos", "products", "inventory-own"]),
    store: await vendedor(store),
    rutaLocal: await vendedor(rutaLocal, ["pos", "inventory-own"]),
    gira: await vendedor(gira, ["pos", "inventory-own"]),
    contador: await vendedor(bodega, ["dashboard", "products-read", "sales-history", "inventory-all"]),
    inactivo: await vendedor(bodega, ["pos"], { activo: false }),
    temporal: await vendedor(bodega, ["pos"]),
    sinUbicacion: await vendedor(null, ["pos"]),
  }

  await db.query("update usuarios set rol = 'contador' where id = $1", [v.contador.usuario])
  await db.query("update usuarios set debe_cambiar_contrasena = true where id = $1", [v.temporal.usuario])

  const producto = async (n, codigo, costo = 777.77) =>
    (await filas("insert into productos (empresa_id, codigo, nombre, categoria, precio, costo) values ($1, $2, $3, 'Accesorios', 100, $4) returning id", [id, codigo, n, costo]))[0].id

  // La existencia entra como entrada del administrador: libro y celda juntos, como siempre.
  const entrada = (prod, u, cantidad) =>
    fila(admin.authId, "select public.registrar_movimiento_ubicacion($1, $2, 'entrada', $3, 'Prueba') as r", [prod, u, cantidad])

  const habilitar = (u, si = true) => fila(admin.authId, HABILITAR, [u, si])
  const resumen = (quien) => fila(quien.authId, RESUMEN)
  const lista = async (quien, u = null) => (await como(quien.authId, LISTA, [u])).rows
  const guardar = (quien, prod, u, minimo, version = null) => fila(quien.authId, GUARDAR, [prod, u, minimo, version])

  return { admin, id, bodega, store, rutaLocal, gira, v, producto, entrada, habilitar, resumen, lista, guardar }
}

const fila1 = (lista, producto, ubicacion = null) =>
  lista.find((f) => f.producto_id === producto && (ubicacion === null || f.ubicacion_id === ubicacion))

const enviar = (quien, origen, destino, pares) =>
  fila(quien.authId, "select public.registrar_traslado($1, $2, $3::jsonb, '') as r",
    [origen, destino, JSON.stringify(pares.map(([producto_id, cantidad]) => ({ producto_id, cantidad })))])

const confirmar = (quien, traslado) => fila(quien.authId, "select public.confirmar_recepcion_traslado($1, $2) as r", [traslado, "Recibido en la prueba"])

describe("0064: acceso automático por la ubicación asignada", () => {
  it("sin ubicaciones habilitadas nadie tiene el módulo; el administrador sí, para configurarlo", async () => {
    const e = await empresa()

    expect(await e.resumen(e.v.bodega)).toEqual({ acceso: false })
    expect((await falla(e.lista(e.v.bodega))).code).toBe("42501")

    const delAdmin = await e.resumen(e.admin)
    expect(delAdmin.acceso).toBe(true)
    expect(delAdmin.administrador).toBe(true)
    expect(delAdmin.ubicaciones).toEqual([])
    expect(await e.lista(e.admin)).toEqual([])

    // La instalación no habilita nada: la configuración empieza toda en false.
    const config = await fila(e.admin.authId, CONFIGURACION)
    expect(config.map((u) => u.habilitada)).toEqual([false, false, false, false])
    expect(await contar(db, "ubicaciones_reabastecimiento", "empresa_id = $1", [e.id])).toBe(0)
  })

  it("al habilitar Bodega y Store, sus vendedores entran solos, sin «products» ni permisos nuevos", async () => {
    const e = await empresa()

    await e.habilitar(e.bodega)
    await e.habilitar(e.store)

    const deBodega = await e.resumen(e.v.bodega)
    expect(deBodega.acceso).toBe(true)
    expect(deBodega.administrador).toBe(false)
    expect(deBodega.propia).toEqual({ id: e.bodega, nombre: "Lunacell Bodega" })
    expect(deBodega.ubicaciones).toEqual([{ id: e.bodega, nombre: "Lunacell Bodega" }])

    const deStore = await e.resumen(e.v.store)
    expect(deStore.ubicaciones).toEqual([{ id: e.store, nombre: "Lunacell Store" }])

    // Ninguno de los dos tiene «products»: el acceso es de la asignación.
    expect(await contar(db, "permisos_usuario", "usuario_id = any($1) and seccion = 'products'", [[e.v.bodega.usuario, e.v.store.usuario]])).toBe(0)

    const p = await e.producto("Cable", "C-1")
    expect((await e.guardar(e.v.bodega, p, e.bodega, 100)).minimo).toBe(100)
    expect((await e.guardar(e.v.store, p, e.store, 50)).minimo).toBe(50)

    // Cada uno ve solo su ubicación: la otra es 42501, también a mínimos.
    expect(new Set((await e.lista(e.v.bodega)).map((f) => f.ubicacion_id))).toEqual(new Set([e.bodega]))
    expect((await falla(e.lista(e.v.bodega, e.store))).code).toBe("42501")
    expect((await falla(e.lista(e.v.store, e.bodega))).code).toBe("42501")
    expect((await falla(e.guardar(e.v.bodega, p, e.store, 1))).code).toBe("42501")
    expect((await falla(e.guardar(e.v.store, p, e.bodega, 1))).code).toBe("42501")

    // El administrador ve las dos y el mismo producto en cada una, con su mínimo.
    const todo = await e.lista(e.admin)
    expect(fila1(todo, p, e.bodega).minimo).toBe(100)
    expect(fila1(todo, p, e.store).minimo).toBe(50)
  })

  it("rutas, contador, inactivos, contraseña temporal, sin ubicación y otra empresa: sin acceso", async () => {
    const e = await empresa()
    const otra = await empresa("Otra")
    const p = await e.producto("Cable", "C-1")

    await e.habilitar(e.bodega)
    await e.habilitar(e.store)
    await otra.habilitar(otra.bodega)

    for (const quien of [e.v.rutaLocal, e.v.gira, e.v.contador, e.v.inactivo, e.v.temporal, e.v.sinUbicacion]) {
      expect(await e.resumen(quien)).toEqual({ acceso: false })
      expect((await falla(e.lista(quien))).code).toBe("42501")
      expect((await falla(e.guardar(quien, p, e.bodega, 10))).code).toBe("42501")
    }

    // El vendedor de la otra empresa, aunque su Bodega esté habilitada, no ve ni toca esta.
    expect((await falla(e.lista(otra.v.bodega, e.bodega))).code).toBe("42501")
    expect((await falla(e.guardar(otra.v.bodega, p, e.bodega, 10))).code).toBe("42501")
    expect((await falla(e.guardar(otra.v.bodega, p, otra.bodega, 10))).code).toBe("RB002")
    expect((await e.lista(otra.v.bodega)).some((f) => f.producto_id === p)).toBe(false)

    // El administrador de la otra empresa tampoco.
    expect((await falla(e.lista(otra.admin, e.bodega))).code).toBe("42501")
    expect((await falla(fila(otra.admin.authId, HABILITAR, [e.store, true]))).code).toBe("42501")

    // Anónimo: ni ejecuta.
    for (const consulta of [RESUMEN, "select * from public.necesidades_de_reabastecimiento()", CONFIGURACION]) {
      expect((await falla(como(null, consulta))).code).toBe("42501")
    }
  })

  it("el acceso sigue a la asignación vigente: nuevo, trasladado, de vuelta en ruta, deshabilitado y rehabilitado", async () => {
    const e = await empresa()
    const p = await e.producto("Cable", "C-1")

    await e.habilitar(e.bodega)

    // Un vendedor nuevo en Bodega entra solo.
    const nuevo = await crearVendedor(db, { empresa: e.id, ubicacion: e.bodega, permisos: [] })
    expect((await e.resumen(nuevo)).acceso).toBe(true)
    expect((await e.guardar(nuevo, p, e.bodega, 80)).minimo).toBe(80)

    // El rutero llevado a Bodega entra; devuelto a su ruta, sale.
    expect((await e.resumen(e.v.rutaLocal)).acceso).toBe(false)
    await db.query("update usuarios set ubicacion_id = $2 where id = $1", [e.v.rutaLocal.usuario, e.bodega])
    expect((await e.resumen(e.v.rutaLocal)).propia.id).toBe(e.bodega)
    expect((await e.guardar(e.v.rutaLocal, p, e.bodega, 90, 1)).minimo).toBe(90)
    await db.query("update usuarios set ubicacion_id = $2 where id = $1", [e.v.rutaLocal.usuario, e.rutaLocal])
    expect((await e.resumen(e.v.rutaLocal)).acceso).toBe(false)
    expect((await falla(e.guardar(e.v.rutaLocal, p, e.bodega, 95, 2))).code).toBe("42501")

    // Deshabilitar revoca a todos los de Bodega; rehabilitar los devuelve, con sus mínimos.
    await e.habilitar(e.bodega, false)
    expect((await e.resumen(e.v.bodega)).acceso).toBe(false)
    expect((await falla(e.lista(e.v.bodega))).code).toBe("42501")
    expect((await falla(e.guardar(e.admin, p, e.bodega, 5, 2))).code).toBe("RB003")

    await e.habilitar(e.bodega, true)
    expect((await e.resumen(e.v.bodega)).acceso).toBe(true)
    expect(fila1(await e.lista(e.v.bodega), p).minimo).toBe(90)

    /*
      Una ubicación desactivada no da acceso aunque siga habilitada. La base no deja
      desactivar una ubicación con usuarios asignados (0011), así que se prueba con una
      vacía: el administrador deja de verla.
    */
    const vacia = (await filas("insert into ubicaciones (empresa_id, nombre, tipo) values ($1, 'Vacía', 'bodega') returning id", [e.id]))[0].id
    await e.habilitar(vacia)
    expect((await e.resumen(e.admin)).ubicaciones.map((u) => u.id)).toContain(vacia)
    await db.query("update ubicaciones set activa = false where id = $1", [vacia])
    expect((await e.resumen(e.admin)).ubicaciones.map((u) => u.id)).not.toContain(vacia)
    expect((await falla(e.lista(e.admin, vacia))).code).toBe("42501")
  })

  it("solo el administrador habilita; repetir no cambia nada y no habilita ubicaciones desactivadas", async () => {
    const e = await empresa()

    expect((await falla(fila(e.v.bodega.authId, HABILITAR, [e.bodega, true]))).code).toBe("42501")
    expect((await falla(fila(e.v.bodegaProducts.authId, HABILITAR, [e.bodega, true]))).code).toBe("42501")
    expect((await falla(fila(e.v.contador.authId, CONFIGURACION))).code).toBe("42501")
    expect((await falla(fila(e.v.bodega.authId, CONFIGURACION))).code).toBe("42501")

    expect((await e.habilitar(e.bodega)).sin_cambios).toBe(false)
    expect((await e.habilitar(e.bodega)).sin_cambios).toBe(true)

    const vacia = (await filas("insert into ubicaciones (empresa_id, nombre, tipo) values ($1, 'Camión 9', 'camion') returning id", [e.id]))[0].id
    await db.query("update ubicaciones set activa = false where id = $1", [vacia])
    expect((await falla(e.habilitar(vacia))).code).toBe("RB003")

    const config = await fila(e.admin.authId, CONFIGURACION)
    expect(config.find((u) => u.id === e.bodega)).toMatchObject({ habilitada: true, vendedores: 4 })
    expect(config.some((u) => u.id === vacia)).toBe(false)

    const auditoria = await filas("select tipo, habilitada, usuario_nombre from cambios_de_reabastecimiento where empresa_id = $1", [e.id])
    expect(auditoria).toHaveLength(1)
    expect(auditoria[0]).toMatchObject({ tipo: "ubicacion", habilitada: true })
  })

  it("las tablas no se leen ni se escriben directamente desde la sesión", async () => {
    const e = await empresa()
    await e.habilitar(e.bodega)

    for (const tabla of ["ubicaciones_reabastecimiento", "minimos_de_reabastecimiento", "cambios_de_reabastecimiento"]) {
      for (const quien of [e.admin, e.v.bodega]) {
        expect((await falla(como(quien.authId, `select * from public.${tabla}`))).code).toBe("42501")
      }
    }

    const p = await e.producto("Cable", "C-1")
    expect((await falla(como(e.v.bodega.authId, "insert into public.minimos_de_reabastecimiento (ubicacion_id, producto_id, empresa_id, minimo, actualizado_por_nombre) values ($1, $2, $3, 1, 'x')", [e.bodega, p, e.id]))).code).toBe("42501")
    expect((await falla(como(e.admin.authId, "update public.ubicaciones_reabastecimiento set habilitada = false"))).code).toBe("42501")

    // Las funciones internas no se ejecutan desde la sesión.
    expect((await falla(como(e.admin.authId, "select * from public.calculo_de_reabastecimiento($1, $2)", [e.id, [e.bodega]]))).code).toBe("42501")
    expect((await falla(como(e.admin.authId, "select * from public.ubicaciones_de_reabastecimiento_del_usuario()"))).code).toBe("42501")
    expect((await falla(como(e.admin.authId, "select * from public.quien_usa_reabastecimiento()"))).code).toBe("42501")
  })
})

describe("0064: detección automática", () => {
  it("mínimos de 0, 5, 50, 80, 100 y 200: en el mínimo, debajo, encima, agotado, sin celda y sin configurar", async () => {
    const e = await empresa()
    await e.habilitar(e.bodega)

    const casos = [
      // nombre, existencia, mínimo, estado, faltante
      ["Normal 150/100", 150, 100, "normal", 0],
      ["En el mínimo 100/100", 100, 100, "bajo", 0],
      ["Debajo 80/100", 80, 100, "bajo", 20],
      ["Agotado 0/100", 0, 100, "agotado", 100],
      ["Doscientos 199/200", 199, 200, "bajo", 1],
      ["Cincuenta 51/50", 51, 50, "normal", 0],
      ["Ochenta 80/80", 80, 80, "bajo", 0],
      ["Cinco 5/5", 5, 5, "bajo", 0],
      ["Cero con existencia 3/0", 3, 0, "normal", 0],
      ["Cero sin existencia 0/0", 0, 0, "agotado", 0],
    ]

    const ids = {}
    for (const [nombre, existencia, minimo] of casos) {
      ids[nombre] = await e.producto(nombre, `P-${Object.keys(ids).length}`)
      if (existencia > 0) await e.entrada(ids[nombre], e.bodega, existencia)
      await e.guardar(e.v.bodega, ids[nombre], e.bodega, minimo)
    }

    const sinConfigurar = await e.producto("Sin configurar", "P-SC")
    await e.entrada(sinConfigurar, e.bodega, 2)

    const lista = await e.lista(e.v.bodega)

    for (const [nombre, existencia, minimo, estado, faltante] of casos) {
      const f = fila1(lista, ids[nombre])
      expect({ nombre, existencia: f.existencia, minimo: f.minimo, estado: f.estado, faltante: f.faltante }).toEqual({ nombre, existencia, minimo, estado, faltante })
    }

    // Configurado sin celda: existencia 0, agotado, y se dice que no hay celda.
    expect(fila1(lista, ids["Agotado 0/100"])).toMatchObject({ tiene_celda: false, existencia: 0, estado: "agotado" })

    // Sin configurar: no es agotado ni bajo, y no tiene faltante.
    expect(fila1(lista, sinConfigurar)).toMatchObject({ estado: "sin_configurar", minimo: null, faltante: null, faltante_neto: null, existencia: 2 })

    // Primero lo agotado, después lo bajo; lo normal y lo sin configurar al final.
    const orden = lista.map((f) => f.estado)
    expect(orden.indexOf("bajo")).toBeGreaterThan(orden.lastIndexOf("agotado"))
    expect(orden.indexOf("normal")).toBeGreaterThan(orden.lastIndexOf("bajo"))
    expect(orden.indexOf("sin_configurar")).toBeGreaterThan(orden.lastIndexOf("normal"))

    const resumen = await e.resumen(e.v.bodega)
    expect(resumen).toMatchObject({
      productos_por_reabastecer: 7,
      productos_agotados: 2,
      faltante: 121,
      productos_sin_configurar: 1,
    })
  })

  it("la lista cambia sola con ventas, ajustes y entradas, sin escribir nada propio", async () => {
    const e = await empresa()
    await e.habilitar(e.bodega)

    const p = await e.producto("Cable", "C-1")
    await e.entrada(p, e.bodega, 150)
    await e.guardar(e.v.bodega, p, e.bodega, 100)

    const antes = await contar(db, "minimos_de_reabastecimiento", "empresa_id = $1", [e.id])
    expect(fila1(await e.lista(e.v.bodega), p).estado).toBe("normal")

    // Un ajuste baja la existencia: entra a la lista sin que nadie lo agregue.
    await fila(e.admin.authId, "select public.registrar_movimiento_ubicacion($1, $2, 'ajuste', -70, 'Conteo') as r", [p, e.bodega])
    expect(fila1(await e.lista(e.v.bodega), p)).toMatchObject({ existencia: 80, estado: "bajo", faltante: 20 })

    // Una entrada la sube: sale de la lista.
    await e.entrada(p, e.bodega, 50)
    expect(fila1(await e.lista(e.v.bodega), p)).toMatchObject({ existencia: 130, estado: "normal" })

    // Consultar no escribe: ni mínimos nuevos, ni movimientos, ni celdas.
    expect(await contar(db, "minimos_de_reabastecimiento", "empresa_id = $1", [e.id])).toBe(antes)
    expect(await totalDelLibro(db, p)).toBe(130)
    expect(await totalEnCeldas(db, p)).toBe(130)
  })

  it("mínimos independientes por ubicación y un producto consolidado una sola vez por id", async () => {
    const e = await empresa()
    await e.habilitar(e.bodega)
    await e.habilitar(e.store)

    const p = await e.producto("Cargador", "CAR-1")
    await e.entrada(p, e.bodega, 80)
    await e.entrada(p, e.store, 8)
    await e.guardar(e.v.bodega, p, e.bodega, 100)
    await e.guardar(e.v.store, p, e.store, 50)

    const todo = (await e.lista(e.admin)).filter((f) => f.producto_id === p)
    expect(todo.map((f) => [f.ubicacion, f.existencia, f.minimo, f.faltante])).toEqual([
      ["Lunacell Bodega", 80, 100, 20],
      ["Lunacell Store", 8, 50, 42],
    ])

    // Un producto único con dos necesidades: el consolidado los separa.
    const resumen = await e.resumen(e.admin)
    expect(resumen).toMatchObject({ productos_por_reabastecer: 1, necesidades: 2, faltante: 62 })

    // Las existencias no se mezclan: cada celda sigue con lo suyo.
    expect(await totalEnCeldas(db, p)).toBe(88)
  })

  it("productos sin proveedor e inactivos: los primeros se configuran; los inactivos no aparecen", async () => {
    const e = await empresa()
    await e.habilitar(e.bodega)

    const p = await e.producto("Sin proveedor", "SP-1")
    expect((await filas("select proveedor_id from productos where id = $1", [p]))[0].proveedor_id).toBe(null)
    expect((await e.guardar(e.v.bodega, p, e.bodega, 10)).minimo).toBe(10)

    await db.query("update productos set activo = false where id = $1", [p])
    expect(fila1(await e.lista(e.v.bodega), p)).toBe(undefined)
    expect((await falla(e.guardar(e.v.bodega, p, e.bodega, 11, 1))).code).toBe("RB002")
  })
})

describe("0064: mercancía en tránsito", () => {
  it("un traslado pendiente cubre sin ser existencia; recibido pasa a existencia; los históricos no cuentan", async () => {
    const e = await empresa()
    await e.habilitar(e.bodega)
    await e.habilitar(e.store)

    const p = await e.producto("Cargador", "CAR-1")
    await e.entrada(p, e.bodega, 200)
    await e.entrada(p, e.store, 30)
    await e.guardar(e.v.store, p, e.store, 50)

    expect(fila1(await e.lista(e.v.store), p)).toMatchObject({ existencia: 30, en_transito: 0, faltante: 20, faltante_neto: 20, cubierto: false, estado: "bajo" })

    // Viene una parte: el faltante neto baja, pero no cubre todavía.
    const t1 = await enviar(e.admin, e.bodega, e.store, [[p, 10]])
    expect(fila1(await e.lista(e.v.store), p)).toMatchObject({ existencia: 30, en_transito: 10, faltante: 20, faltante_neto: 10, cubierto: false, estado: "bajo" })

    // Viene lo que falta: cubierto, pero sigue en la lista porque la existencia física no subió.
    const t2 = await enviar(e.admin, e.bodega, e.store, [[p, 15]])
    expect(fila1(await e.lista(e.v.store), p)).toMatchObject({ existencia: 30, en_transito: 25, faltante: 20, faltante_neto: 0, cubierto: true, estado: "bajo" })

    // Una incidencia no lo saca del tránsito: sigue sin recibir.
    await fila(e.admin.authId, "select public.reportar_incidencia_traslado($1, $2) as r", [t2.traslado_id, "Faltó una caja"])
    expect(fila1(await e.lista(e.v.store), p)).toMatchObject({ en_transito: 25, cubierto: true })

    // Recibir el primero lo pasa a existencia y lo saca del tránsito.
    await confirmar(e.admin, t1.traslado_id)
    expect(fila1(await e.lista(e.v.store), p)).toMatchObject({ existencia: 40, en_transito: 15, faltante: 10, faltante_neto: 0, cubierto: true })

    // Recibir el segundo: 55 > 50, normal.
    await confirmar(e.admin, t2.traslado_id)
    expect(fila1(await e.lista(e.v.store), p)).toMatchObject({ existencia: 55, en_transito: 0, estado: "normal", cubierto: false })

    // Un traslado histórico («aplicado») no es tránsito.
    // Como los de producción anteriores a la 0056: se cargan sin disparadores, como dueño.
    await db.query("begin")
    await db.query("set local session_replication_role = replica")
    const historico = (await filas(
      "insert into traslados (empresa_id, origen_id, destino_id, estado, correlativo, numero) values ($1, $2, $3, 'aplicado', 999, 'TR-000999') returning id", [e.id, e.bodega, e.store]))[0].id
    await db.query("insert into traslado_detalle (traslado_id, empresa_id, producto_id, cantidad) values ($1, $2, $3, 99)", [historico, e.id, p])
    await db.query("commit")
    expect(fila1(await e.lista(e.v.store), p).en_transito).toBe(0)

    // Bodega, de donde salió, solo ve su existencia descontada: el tránsito es del destino.
    expect(fila1(await e.lista(e.admin, e.bodega), p)).toMatchObject({ existencia: 175, en_transito: 0 })
  })
})

describe("0064: mínimos sin sobrescrituras silenciosas", () => {
  it("valida la cantidad, guarda la versión y audita cada cambio", async () => {
    const e = await empresa()
    await e.habilitar(e.bodega)
    const p = await e.producto("Cable", "C-1")

    expect((await falla(e.guardar(e.v.bodega, p, e.bodega, -1))).code).toBe("RB001")
    expect((await falla(e.guardar(e.v.bodega, p, e.bodega, null))).code).toBe("RB001")
    expect((await falla(e.guardar(e.v.bodega, randomUUID(), e.bodega, 5))).code).toBe("RB002")

    const primero = await e.guardar(e.v.bodega, p, e.bodega, 100)
    expect(primero).toMatchObject({ minimo: 100, version: 1, anterior: null, sin_cambios: false })

    // Sin límite comercial arbitrario: cantidades grandes valen.
    const grande = await e.guardar(e.v.bodega2, p, e.bodega, 2000000, 1)
    expect(grande).toMatchObject({ minimo: 2000000, version: 2, anterior: 100 })

    // Una versión vieja con otro valor: rechazo con el valor vigente, sin tocar nada.
    const conflicto = await falla(e.guardar(e.v.bodega, p, e.bodega, 150, 1))
    expect(conflicto.code).toBe("RB004")
    expect(conflicto.message).toContain("2000000")
    expect(fila1(await e.lista(e.v.bodega), p)).toMatchObject({ minimo: 2000000, version: 2 })

    // «No había mínimo» cuando ya hay uno: también es un conflicto.
    expect((await falla(e.guardar(e.v.bodega, p, e.bodega, 7, null))).code).toBe("RB004")

    // Repetir el valor vigente (un reintento) no falla, no sube la versión ni audita.
    const repetido = await e.guardar(e.v.bodega, p, e.bodega, 2000000, 1)
    expect(repetido).toMatchObject({ minimo: 2000000, version: 2, sin_cambios: true })

    const auditoria = await filas(
      `select c.minimo_anterior, c.minimo_nuevo, c.usuario_id, c.usuario_nombre
         from cambios_de_reabastecimiento c where c.producto_id = $1 order by c.id`, [p])
    const nombres = await filas("select id, nombre from usuarios where id = any($1)", [[e.v.bodega.usuario, e.v.bodega2.usuario]])
    const nombreDe = (u) => nombres.find((n) => n.id === u.usuario).nombre

    expect(auditoria).toEqual([
      { minimo_anterior: null, minimo_nuevo: 100, usuario_id: e.v.bodega.usuario, usuario_nombre: nombreDe(e.v.bodega) },
      { minimo_anterior: 100, minimo_nuevo: 2000000, usuario_id: e.v.bodega2.usuario, usuario_nombre: nombreDe(e.v.bodega2) },
    ])

    // Quién cambió el mínimo por última vez se ve en la lista.
    expect(fila1(await e.lista(e.v.bodega), p).actualizado_por_nombre).toBe(nombreDe(e.v.bodega2))
  })

  const guardarEn = (e, quien, p, minimo, version) => ({
    authId: quien.authId,
    hacer: (c) => c.query(GUARDAR, [p, e.bodega, minimo, version]),
  })

  it("dos vendedores configuran a la vez el mismo producto nuevo: un solo mínimo y el segundo no pisa", async () => {
    const e = await empresa()
    await e.habilitar(e.bodega)
    const p = await e.producto("Cable", "C-1")

    const r = await enDosSesiones(base, db, {
      primera: guardarEn(e, e.v.bodega, p, 100, null),
      segunda: guardarEn(e, e.v.bodega2, p, 120, null),
    })

    expect(r.espera).toMatch(/^Lock\//)
    expect(r.error.code).toBe("RB004")
    expect(await contar(db, "minimos_de_reabastecimiento", "producto_id = $1", [p])).toBe(1)
    expect(fila1(await e.lista(e.v.bodega), p).minimo).toBe(100)
  })

  it("dos vendedores con el mismo valor a la vez: los dos terminan bien y queda un solo cambio", async () => {
    const e = await empresa()
    await e.habilitar(e.bodega)
    const p = await e.producto("Cable", "C-1")

    const r = await enDosSesiones(base, db, {
      primera: guardarEn(e, e.v.bodega, p, 100, null),
      segunda: guardarEn(e, e.v.bodega2, p, 100, null),
    })

    expect(r.error).toBeUndefined()
    expect(r.respuesta.rows[0].r.sin_cambios).toBe(true)
    expect(await contar(db, "cambios_de_reabastecimiento", "producto_id = $1", [p])).toBe(1)
  })

  it("dos cambios simultáneos sobre la misma versión: el segundo espera y recibe el conflicto", async () => {
    const e = await empresa()
    await e.habilitar(e.bodega)
    const p = await e.producto("Cable", "C-1")
    await e.guardar(e.v.bodega, p, e.bodega, 50)

    const r = await enDosSesiones(base, db, {
      primera: guardarEn(e, e.v.bodega, p, 80, 1),
      segunda: guardarEn(e, e.admin, p, 90, 1),
    })

    expect(r.espera).toMatch(/^Lock\//)
    expect(r.error.code).toBe("RB004")
    expect(JSON.parse(r.error.detail)).toMatchObject({ minimo: 80, version: 2 })
    expect(fila1(await e.lista(e.admin, e.bodega), p)).toMatchObject({ minimo: 80, version: 2 })
  })
})

describe("0064: carga inicial con varios vendedores de Bodega a la vez", () => {
  const CREAR = `select public.crear_producto_con_codigo($1, $2, $3, $4, $5, 100, null, 5, null, $6, $7) as r`

  async function catalogo(e) {
    const cat = (await fila(e.admin.authId, "select public.guardar_categoria_de_producto(null, 'Cargadores', 'CAR', null, true) as r")).id
    const sam = (await fila(e.admin.authId, "select public.guardar_marca_de_producto(null, 'Samsung', 'SAM', true) as r")).id
    return { cat, sam }
  }

  it("altas simultáneas con código, existencia inicial y mínimo: sin códigos ni entradas duplicadas", async () => {
    const e = await empresa()
    await e.habilitar(e.bodega)
    const { cat, sam } = await catalogo(e)
    const vendedores = []
    for (let i = 0; i < 5; i++) vendedores.push(await crearVendedor(db, { empresa: e.id, ubicacion: e.bodega, permisos: ["products"] }))

    // Lo que hace el formulario de cada uno: sugerencia, alta (con reintento si el código se le adelantó) y mínimo.
    const alta = async (quien, i) => {
      const conexion = await base.conectar()
      const clave = randomUUID()
      try {
        await conexion.query("select set_config('request.jwt.claims', $1, false)", [JSON.stringify({ sub: quien.authId, role: "authenticated" })])
        await conexion.query("set role authenticated")
        let codigo = (await conexion.query("select public.sugerir_codigo_de_producto($1, $2) as r", [cat, sam])).rows[0].r.codigo
        for (let intento = 0; intento < 10; intento++) {
          try {
            const r = (await conexion.query(CREAR, [clave, cat, sam, codigo, `Producto ${i}`, e.bodega, 12])).rows[0].r
            const minimo = (await conexion.query(GUARDAR, [r.producto_id, e.bodega, 100 + i, null])).rows[0].r
            return { ...r, minimo: minimo.minimo }
          } catch (error) {
            if (error.code !== "SK004") throw error
            codigo = error.detail
          }
        }
        throw new Error("Sin código después de diez intentos")
      } finally {
        await conexion.end()
      }
    }

    const hechos = await Promise.all(vendedores.map((v, i) => alta(v, i)))

    expect(new Set(hechos.map((h) => h.codigo)).size).toBe(5)
    expect(new Set(hechos.map((h) => h.producto_id)).size).toBe(5)
    expect(await contar(db, "productos", "empresa_id = $1", [e.id])).toBe(5)
    expect(await contar(db, "minimos_de_reabastecimiento", "empresa_id = $1", [e.id])).toBe(5)

    for (const h of hechos) {
      expect(await contar(db, "movimientos_inventario", "producto_id = $1 and tipo = 'entrada'", [h.producto_id])).toBe(1)
      expect(await totalEnCeldas(db, h.producto_id)).toBe(12)
      expect(await totalDelLibro(db, h.producto_id)).toBe(12)
    }

    const lista = await e.lista(e.v.bodega)
    for (const h of hechos) expect(fila1(lista, h.producto_id)).toMatchObject({ existencia: 12, minimo: h.minimo, estado: "bajo" })
  })

  it("un reintento tras un corte repite el alta y el mínimo sin duplicar producto, entrada ni mínimo", async () => {
    const e = await empresa()
    await e.habilitar(e.bodega)
    const { cat, sam } = await catalogo(e)
    const quien = e.v.bodegaProducts
    const clave = randomUUID()
    const codigo = (await fila(quien.authId, "select public.sugerir_codigo_de_producto($1, $2) as r", [cat, sam])).codigo

    const primera = await fila(quien.authId, CREAR, [clave, cat, sam, codigo, "Cable", e.bodega, 40])
    await e.guardar(quien, primera.producto_id, e.bodega, 80)

    // La respuesta se perdió: el formulario vuelve a mandar lo mismo.
    const segunda = await fila(quien.authId, CREAR, [clave, cat, sam, codigo, "Cable", e.bodega, 40])
    const minimo = await e.guardar(quien, segunda.producto_id, e.bodega, 80)

    expect(segunda).toMatchObject({ producto_id: primera.producto_id, repetido: true })
    expect(minimo.sin_cambios).toBe(true)
    expect(await contar(db, "productos", "empresa_id = $1", [e.id])).toBe(1)
    expect(await contar(db, "movimientos_inventario", "producto_id = $1", [primera.producto_id])).toBe(1)
    expect(await contar(db, "cambios_de_reabastecimiento", "producto_id = $1", [primera.producto_id])).toBe(1)
  })

  it("si el mínimo falla después del alta, el producto y su existencia quedan y el mínimo se configura después", async () => {
    const e = await empresa()
    await e.habilitar(e.bodega)
    const { cat, sam } = await catalogo(e)
    const quien = e.v.bodegaProducts
    const codigo = (await fila(quien.authId, "select public.sugerir_codigo_de_producto($1, $2) as r", [cat, sam])).codigo
    const alta = await fila(quien.authId, CREAR, [randomUUID(), cat, sam, codigo, "Cable", e.bodega, 40])

    // Mientras tanto el administrador deshabilitó Bodega: el mínimo no se guarda.
    await e.habilitar(e.bodega, false)
    expect((await falla(e.guardar(quien, alta.producto_id, e.bodega, 80))).code).toBe("42501")
    expect(await totalEnCeldas(db, alta.producto_id)).toBe(40)

    // Al volver a habilitarla, se configura sin crear otro producto.
    await e.habilitar(e.bodega)
    expect((await e.guardar(quien, alta.producto_id, e.bodega, 80)).minimo).toBe(80)
    expect(await contar(db, "productos", "empresa_id = $1", [e.id])).toBe(1)
  })
})

describe("0064: costos y compatibilidad", () => {
  it("ninguna respuesta del módulo trae costos, ni a vendedores ni al administrador", async () => {
    const e = await empresa()
    await e.habilitar(e.bodega)
    const p = await e.producto("Cable", "C-1", 4321.98)
    await e.entrada(p, e.bodega, 3)
    const minimo = await e.guardar(e.v.bodega, p, e.bodega, 10)

    const respuestas = [
      await e.resumen(e.v.bodega),
      await e.lista(e.v.bodega),
      await e.lista(e.admin),
      await e.resumen(e.admin),
      minimo,
      await fila(e.admin.authId, CONFIGURACION),
    ]

    for (const r of respuestas) {
      const texto = JSON.stringify(r)
      expect(texto).not.toMatch(/cost/i)
      expect(texto).not.toContain("4321")
    }

    // Las columnas de la lista son exactamente estas: ninguna de costo.
    expect(Object.keys((await e.lista(e.v.bodega))[0]).sort()).toEqual([
      "actualizado_en", "actualizado_por_nombre", "categoria", "codigo", "cubierto", "en_transito", "estado",
      "existencia", "faltante", "faltante_neto", "minimo", "producto", "producto_id", "tiene_celda", "ubicacion",
      "ubicacion_id", "version",
    ])

    // Y el vendedor sigue sin poder leer el costo por la vía de siempre (0035).
    expect((await falla(como(e.v.bodega.authId, "select costo from productos"))).code).toBe("42501")
  })

  it("el mínimo global y el inventario no cambian al configurar ni al consultar", async () => {
    const e = await empresa()
    await e.habilitar(e.bodega)
    const p = await e.producto("Cable", "C-1")
    await e.entrada(p, e.bodega, 7)

    const antes = await filas("select stock_minimo, costo from productos where id = $1", [p])
    const movimientos = await contar(db, "movimientos_inventario", "empresa_id = $1", [e.id])

    await e.guardar(e.v.bodega, p, e.bodega, 200)
    await e.lista(e.admin)
    await e.resumen(e.v.bodega)

    expect(await filas("select stock_minimo, costo from productos where id = $1", [p])).toEqual(antes)
    expect(antes[0].stock_minimo).toBe(5)
    expect(await contar(db, "movimientos_inventario", "empresa_id = $1", [e.id])).toBe(movimientos)
    expect(await totalEnCeldas(db, p)).toBe(7)
  })
})
