/*
  0072 contra PostgreSQL de verdad: cancelar traslados sin recibir y el permiso
  «Eliminar productos».

  Bodega envía a Ruta local; quien envió lo cancela desde el origen, quien
  puede recibirlo lo rechaza desde el destino, o el administrador lo cancela.
  Se afirma quién puede, que lo enviado vuelve al origen una sola vez y con su
  propio movimiento, que el destino no cambia, que las existencias cuadran, que
  confirmar y cancelar a la vez gana solo uno, y que sin el permiso nadie
  desactiva un producto. Nada sale de producción: todo se inventa aquí.
*/

import { describe, it, expect } from "vitest"

import { enDosSesiones } from "./arnes.mjs"
import { usarBaseDePrueba, falla } from "./ayudantes.mjs"
import { crearEmpresa, crearVendedor, contar } from "./fixtures.mjs"

let base
let db

const { como } = usarBaseDePrueba((levantada) => {
  base = levantada
  db = levantada.admin
})

const res = async (authId, consulta, valores) => (await como(authId, consulta, valores)).rows[0].r

async function escenario(nombre = "Lunacell Cancelación") {
  const admin = await crearEmpresa(db, nombre)
  const { empresa } = admin
  const ubicacion = async (n, tipo) =>
    (await db.query("insert into ubicaciones (empresa_id, nombre, tipo) values ($1, $2, $3) returning id", [empresa, n, tipo])).rows[0].id

  const bodega = await ubicacion("Lunacell Bodega", "bodega")
  const ruta = await ubicacion("Ruta local", "camion")
  const gira = await ubicacion("Ruta gira 1", "camion")

  await db.query("update usuarios set ubicacion_id = $1 where id = $2", [bodega, admin.usuario])

  const producto = async (n) =>
    (await db.query("insert into productos (empresa_id, codigo, nombre, precio, costo) values ($1, $2, $3, 100, 10) returning id",
      [empresa, `C-${Math.random().toString(36).slice(2, 9)}`, n])).rows[0].id

  const cargador = await producto("Cargador")
  const cubo = await producto("Cubo Iphone")

  for (const [p, n] of [[cargador, 20], [cubo, 10]]) {
    await como(admin.authId, "select registrar_movimiento_ubicacion($1, $2, 'entrada', $3)", [p, bodega, n])
  }

  const vendedor = (ubic, permisos, extra = {}) => crearVendedor(db, { empresa, ubicacion: ubic, permisos, ...extra })

  const e = {
    admin, empresa, bodega, ruta, gira, cargador, cubo,
    bodeguero: await vendedor(bodega, ["inventory-own", "pos"]),
    otroBodeguero: await vendedor(bodega, ["inventory-own", "pos"]),
    rutero: await vendedor(ruta, ["inventory-own", "pos"]),
    ruteroSoloPos: await vendedor(ruta, ["pos"]),
    girero: await vendedor(gira, ["inventory-own", "inventory-all"]),
    inactivo: await vendedor(ruta, ["inventory-own"], { activo: false }),
    debeCambiar: await vendedor(ruta, ["inventory-own"]),
    contador: await vendedor(ruta, ["inventory-own", "sales-history"]),
  }

  await db.query("update usuarios set debe_cambiar_contrasena = true where id = $1", [e.debeCambiar.usuario])
  await db.query("update usuarios set rol = 'contador' where id = $1", [e.contador.usuario])

  return e
}

const lista = (pares) => JSON.stringify(pares.map(([producto_id, cantidad]) => ({ producto_id, cantidad })))

const enviar = (quien, origen, destino, pares, nota = "") =>
  res(quien.authId, "select registrar_traslado($1, $2, $3::jsonb, $4) as r", [origen, destino, lista(pares), nota])

const cancelar = (quien, traslado, motivo) =>
  res(quien.authId, "select cancelar_traslado($1, $2) as r", [traslado, motivo])

const confirmar = (quien, traslado, observacion = null) =>
  res(quien.authId, "select confirmar_recepcion_traslado($1, $2) as r", [traslado, observacion])

const reportar = (quien, traslado, nota) =>
  res(quien.authId, "select reportar_incidencia_traslado($1, $2) as r", [traslado, nota])

const existencia = async (ubicacion, producto) =>
  (await db.query("select cantidad from inventario_ubicacion where ubicacion_id = $1 and producto_id = $2", [ubicacion, producto])).rows[0]?.cantidad ?? null

const cabecera = async (id) => (await db.query("select * from traslados where id = $1", [id])).rows[0]

// Lo que hay en las ubicaciones, lo que dice el libro y lo que viene en camino.
const cuadre = async (empresa) =>
  (await db.query(
    `select (select coalesce(sum(cantidad), 0) from inventario_ubicacion where empresa_id = $1)::int as celdas,
            (select coalesce(sum(cantidad), 0) from movimientos_inventario where empresa_id = $1)::int as libro,
            (select coalesce(sum(d.cantidad), 0) from traslado_detalle d join traslados t on t.id = d.traslado_id
              where t.empresa_id = $1 and t.estado in ('pendiente', 'con_incidencia'))::int as en_camino`,
    [empresa]
  )).rows[0]

// Todo lo que una operación rechazada no debe tocar.
const foto = async (e, traslado) => ({
  celdas: (await db.query("select ubicacion_id, producto_id, cantidad from inventario_ubicacion where empresa_id = $1 order by 1, 2", [e.empresa])).rows,
  movimientos: await contar(db, "movimientos_inventario", "empresa_id = $1", [e.empresa]),
  traslado: await cabecera(traslado),
})

describe("0072: cancelar un traslado sin recibir", () => {
  it("quien lo envió lo cancela desde el origen: vuelve al origen con su movimiento y el destino no cambia", async () => {
    const e = await escenario()
    const antes = await cuadre(e.empresa)
    const t = await enviar(e.bodeguero, e.bodega, e.ruta, [[e.cargador, 5], [e.cubo, 3]])

    expect(await cuadre(e.empresa)).toEqual({ celdas: antes.celdas - 8, libro: antes.libro - 8, en_camino: 8 })

    const r = await cancelar(e.bodeguero, t.traslado_id, "  Me equivoqué de destino  ")

    expect(r).toMatchObject({ estado: "cancelado", cancelado_lado: "origen", motivo_cancelacion: "Me equivoqué de destino", unidades: 8, repetida: false })
    expect([await existencia(e.bodega, e.cargador), await existencia(e.bodega, e.cubo)]).toEqual([20, 10])
    expect([await existencia(e.ruta, e.cargador), await existencia(e.ruta, e.cubo)]).toEqual([null, null])
    expect(await cuadre(e.empresa)).toEqual(antes)

    const c = await cabecera(t.traslado_id)

    expect(c).toMatchObject({ estado: "cancelado", cancelado_por: e.bodeguero.usuario, cancelado_lado: "origen", recibido_en: null })
    expect(c.cancelado_por_nombre).toMatch(/^Vendedor/)
    expect(Date.now() - new Date(c.cancelado_en).getTime()).toBeLessThan(60000)
    expect(
      (await db.query("select tipo, ubicacion_id, cantidad, usuario_id, venta_id, motivo from movimientos_inventario where traslado_id = $1 and tipo = 'traslado_cancelado' order by cantidad", [t.traslado_id])).rows
    ).toEqual([
      { tipo: "traslado_cancelado", ubicacion_id: e.bodega, cantidad: 3, usuario_id: e.bodeguero.usuario, venta_id: null, motivo: `Cancelación del traslado ${c.numero}` },
      { tipo: "traslado_cancelado", ubicacion_id: e.bodega, cantidad: 5, usuario_id: e.bodeguero.usuario, venta_id: null, motivo: `Cancelación del traslado ${c.numero}` },
    ])

    // El stock del catálogo (la suma del libro) vuelve a ser el de antes de enviar.
    const stock = (await db.query("select id, stock from productos_con_stock where id = any($1) order by nombre", [[e.cargador, e.cubo]])).rows

    expect(stock.map((s) => s.stock)).toEqual([20, 10])
  })

  it("quien puede recibirlo lo rechaza desde el destino, también si ya tenía una incidencia", async () => {
    const e = await escenario()
    const t = await enviar(e.bodeguero, e.bodega, e.ruta, [[e.cargador, 4]])

    await reportar(e.rutero, t.traslado_id, "Llegaron 3, se enviaron 4")
    expect(await cancelar(e.rutero, t.traslado_id, "No es para esta ruta")).toMatchObject({ estado: "cancelado", cancelado_lado: "destino" })
    expect(await existencia(e.bodega, e.cargador)).toBe(20)
    expect(await existencia(e.ruta, e.cargador)).toBe(null)
    expect(await cabecera(t.traslado_id)).toMatchObject({ incidencia: "Llegaron 3, se enviaron 4", cancelado_por: e.rutero.usuario })
  })

  it("el administrador cancela siempre, también lo que él envió, como administrador", async () => {
    const e = await escenario()
    const ajeno = await enviar(e.bodeguero, e.bodega, e.ruta, [[e.cargador, 2]])
    const propio = await enviar(e.admin, e.bodega, e.gira, [[e.cubo, 1]])

    expect(await cancelar(e.admin, ajeno.traslado_id, "Corrección administrativa")).toMatchObject({ cancelado_lado: "administrador" })
    expect(await cancelar(e.admin, propio.traslado_id, "Lo envié por error")).toMatchObject({ cancelado_lado: "administrador" })
    expect([await existencia(e.bodega, e.cargador), await existencia(e.bodega, e.cubo)]).toEqual([20, 10])
  })

  it("nadie más cancela: otro del origen, una tercera ubicación, sin inventario, inactivo, contraseña por cambiar, contador ni anon", async () => {
    const e = await escenario()
    const t = await enviar(e.bodeguero, e.bodega, e.ruta, [[e.cargador, 2]])
    const antes = await foto(e, t.traslado_id)

    for (const quien of [e.otroBodeguero, e.girero, e.ruteroSoloPos, e.contador]) {
      expect((await falla(cancelar(quien, t.traslado_id, "Intento sin permiso"))).code).toBe("42501")
    }

    // Sin empresa vigente, la base ni siquiera le encuentra el traslado (como al confirmar).
    for (const quien of [e.inactivo, e.debeCambiar]) {
      expect((await falla(cancelar(quien, t.traslado_id, "Intento sin permiso"))).code).toBe("LT010")
    }

    const anon = await falla(como(null, "select cancelar_traslado($1, $2)", [t.traslado_id, "Intento anónimo"]))

    expect(anon.code).toBe("42501")
    expect(await foto(e, t.traslado_id)).toEqual(antes)
  })

  it("otra empresa no lo encuentra", async () => {
    const e = await escenario()
    const otra = await escenario("Otra empresa")
    const t = await enviar(e.bodeguero, e.bodega, e.ruta, [[e.cargador, 2]])
    const antes = await foto(e, t.traslado_id)

    expect((await falla(cancelar(otra.admin, t.traslado_id, "Intento de otra empresa"))).code).toBe("LT010")
    expect((await falla(cancelar(otra.bodeguero, t.traslado_id, "Intento de otra empresa"))).code).toBe("LT010")
    expect(await foto(e, t.traslado_id)).toEqual(antes)
  })

  it("el motivo es obligatorio, de 5 a 500 caracteres", async () => {
    const e = await escenario()
    const t = await enviar(e.bodeguero, e.bodega, e.ruta, [[e.cargador, 2]])
    const antes = await foto(e, t.traslado_id)

    for (const motivo of [null, "", "    ", "abcd", "x".repeat(501)]) {
      expect((await falla(cancelar(e.bodeguero, t.traslado_id, motivo))).code).toBe("LT018")
    }

    expect(await foto(e, t.traslado_id)).toEqual(antes)
    expect(await cancelar(e.bodeguero, t.traslado_id, "x".repeat(500))).toMatchObject({ estado: "cancelado" })
  })

  it("repetir la misma cancelación no devuelve dos veces; otra distinta se rechaza", async () => {
    const e = await escenario()
    const t = await enviar(e.bodeguero, e.bodega, e.ruta, [[e.cargador, 5]])

    await cancelar(e.bodeguero, t.traslado_id, "Destino equivocado")

    const despues = await foto(e, t.traslado_id)

    expect(await cancelar(e.bodeguero, t.traslado_id, "Destino equivocado")).toMatchObject({ estado: "cancelado", repetida: true })
    expect((await falla(cancelar(e.bodeguero, t.traslado_id, "Otro motivo distinto"))).code).toBe("LT017")
    expect((await falla(cancelar(e.admin, t.traslado_id, "Destino equivocado"))).code).toBe("LT017")
    expect(await foto(e, t.traslado_id)).toEqual(despues)
    expect(await existencia(e.bodega, e.cargador)).toBe(20)
    expect(await contar(db, "movimientos_inventario", "traslado_id = $1 and tipo = 'traslado_cancelado'", [t.traslado_id])).toBe(1)
  })

  it("lo recibido no se cancela, y lo cancelado ya no se recibe ni admite incidencia", async () => {
    const e = await escenario()
    const recibido = await enviar(e.bodeguero, e.bodega, e.ruta, [[e.cargador, 2]])
    await confirmar(e.rutero, recibido.traslado_id)

    const r = await falla(cancelar(e.admin, recibido.traslado_id, "Ya no lo quiero"))

    expect(r.code).toBe("LT011")
    expect(r.message).toMatch(/ya se recibió/)

    const cancelado = await enviar(e.bodeguero, e.bodega, e.ruta, [[e.cubo, 1]])
    await cancelar(e.bodeguero, cancelado.traslado_id, "Se queda en bodega")

    const c = await falla(confirmar(e.rutero, cancelado.traslado_id))
    const i = await falla(reportar(e.rutero, cancelado.traslado_id, "Faltan unidades"))

    expect([c.code, i.code]).toEqual(["LT020", "LT020"])
    expect(c.message).toMatch(/fue cancelado por Vendedor/)
    expect(await existencia(e.ruta, e.cubo)).toBe(null)
  })

  it("un origen desactivado no recibe la devolución hasta reactivarlo", async () => {
    const e = await escenario()
    const t = await enviar(e.bodeguero, e.bodega, e.ruta, [[e.cargador, 3]])

    // Para desactivar la bodega, nadie puede tenerla como ubicación operativa.
    await db.query("update usuarios set ubicacion_id = null where ubicacion_id = $1", [e.bodega])
    await db.query("update ubicaciones set activa = false where id = $1", [e.bodega])

    const antes = await foto(e, t.traslado_id)
    const r = await falla(cancelar(e.admin, t.traslado_id, "Bodega cerrada"))

    expect(r.code).toBe("LT019")
    expect(r.message).toMatch(/reactívala/)
    expect(await foto(e, t.traslado_id)).toEqual(antes)

    await db.query("update ubicaciones set activa = true where id = $1", [e.bodega])
    expect(await cancelar(e.admin, t.traslado_id, "Bodega cerrada")).toMatchObject({ estado: "cancelado" })
    expect(await existencia(e.bodega, e.cargador)).toBe(20)
  })

  it("si el contenido cambió por fuera, no se cancela y nada se mueve", async () => {
    const e = await escenario()
    const t = await enviar(e.bodeguero, e.bodega, e.ruta, [[e.cargador, 3]])

    await db.query("alter table traslado_detalle disable trigger traslado_detalle_protegido")
    await db.query("update traslado_detalle set cantidad = 30 where traslado_id = $1", [t.traslado_id])
    await db.query("alter table traslado_detalle enable trigger traslado_detalle_protegido")

    const antes = await foto(e, t.traslado_id)

    expect((await falla(cancelar(e.bodeguero, t.traslado_id, "Devolver todo"))).code).toBe("LT014")
    expect(await foto(e, t.traslado_id)).toEqual(antes)
  })

  it("lo cancelado deja de estar en camino para reabastecimiento", async () => {
    const e = await escenario()
    const t = await enviar(e.bodeguero, e.bodega, e.ruta, [[e.cargador, 4]])
    const enTransito = async () =>
      (await db.query("select en_transito from calculo_de_reabastecimiento($1, $2) where producto_id = $3", [e.empresa, [e.ruta], e.cargador])).rows[0].en_transito

    expect(await enTransito()).toBe(4)
    await cancelar(e.rutero, t.traslado_id, "Rechazado en ruta")
    expect(await enTransito()).toBe(0)
  })

  it("la cancelación no se edita por fuera ni el traslado vuelve atrás", async () => {
    const e = await escenario()
    const t = await enviar(e.bodeguero, e.bodega, e.ruta, [[e.cargador, 1]])

    expect((await falla(db.query("update traslados set motivo_cancelacion = 'Por fuera' where id = $1", [t.traslado_id]))).code).toBe("42501")
    expect((await falla(db.query("update traslados set estado = 'cancelado' where id = $1", [t.traslado_id]))).code).toBe("23514")

    await cancelar(e.bodeguero, t.traslado_id, "Motivo original")

    expect((await falla(db.query("update traslados set motivo_cancelacion = 'Otro motivo' where id = $1", [t.traslado_id]))).code).toBe("42501")
    expect((await falla(db.query("update traslados set estado = 'pendiente', cancelado_en = null, cancelado_por_nombre = null, cancelado_lado = null, motivo_cancelacion = null where id = $1", [t.traslado_id]))).code).toBe("42501")
    expect((await falla(db.query("update traslados set estado = 'recibido' where id = $1", [t.traslado_id]))).code).toBe("42501")
    expect((await falla(db.query(
      "insert into movimientos_inventario (empresa_id, producto_id, ubicacion_id, traslado_id, tipo, cantidad, motivo) values ($1, $2, $3, $4, 'traslado_cancelado', 1, 'otra vez')",
      [e.empresa, e.cargador, e.bodega, t.traslado_id]
    ))).code).toBe("23505")
    expect((await cabecera(t.traslado_id)).motivo_cancelacion).toBe("Motivo original")
  })
})

describe("0072: confirmar y cancelar a la vez", () => {
  const sqlConfirmar = "select confirmar_recepcion_traslado($1, null) as r"
  const sqlCancelar = "select cancelar_traslado($1, $2) as r"

  it("si confirma primero, la cancelación espera y se rechaza; la mercadería entra una sola vez", async () => {
    const e = await escenario()
    const t = await enviar(e.bodeguero, e.bodega, e.ruta, [[e.cargador, 4]])

    const { error, espera } = await enDosSesiones(base, db, {
      primera: { authId: e.rutero.authId, hacer: (s) => s.query(sqlConfirmar, [t.traslado_id]) },
      segunda: { authId: e.bodeguero.authId, hacer: (s) => s.query(sqlCancelar, [t.traslado_id, "Me equivoqué"]) },
    })

    expect(espera).toMatch(/^Lock\//)
    expect(error.code).toBe("LT011")
    expect(error.message).toMatch(/ya se recibió/)
    expect([await existencia(e.bodega, e.cargador), await existencia(e.ruta, e.cargador)]).toEqual([16, 4])
    expect(await contar(db, "movimientos_inventario", "traslado_id = $1 and tipo = 'traslado_cancelado'", [t.traslado_id])).toBe(0)
    expect((await cabecera(t.traslado_id)).estado).toBe("recibido")
  })

  it("si cancela primero, la confirmación espera y se rechaza con un mensaje claro", async () => {
    const e = await escenario()
    const t = await enviar(e.bodeguero, e.bodega, e.ruta, [[e.cargador, 4]])

    const { error, espera } = await enDosSesiones(base, db, {
      primera: { authId: e.bodeguero.authId, hacer: (s) => s.query(sqlCancelar, [t.traslado_id, "Me equivoqué"]) },
      segunda: { authId: e.rutero.authId, hacer: (s) => s.query(sqlConfirmar, [t.traslado_id]) },
    })

    expect(espera).toMatch(/^Lock\//)
    expect(error.code).toBe("LT020")
    expect([await existencia(e.bodega, e.cargador), await existencia(e.ruta, e.cargador)]).toEqual([20, null])
    expect(await contar(db, "movimientos_inventario", "traslado_id = $1 and tipo = 'traslado_entrada'", [t.traslado_id])).toBe(0)
  })

  it("dos cancelaciones iguales a la vez devuelven una sola vez", async () => {
    const e = await escenario()
    const t = await enviar(e.bodeguero, e.bodega, e.ruta, [[e.cargador, 4], [e.cubo, 2]])

    const { respuesta, error } = await enDosSesiones(base, db, {
      primera: { authId: e.bodeguero.authId, hacer: (s) => s.query(sqlCancelar, [t.traslado_id, "Duplicado por doble clic"]) },
      segunda: { authId: e.bodeguero.authId, hacer: (s) => s.query(sqlCancelar, [t.traslado_id, "Duplicado por doble clic"]) },
    })

    expect(error).toBeUndefined()
    expect(respuesta.rows[0].r).toMatchObject({ repetida: true })
    expect([await existencia(e.bodega, e.cargador), await existencia(e.bodega, e.cubo)]).toEqual([20, 10])
    expect(await contar(db, "movimientos_inventario", "traslado_id = $1 and tipo = 'traslado_cancelado'", [t.traslado_id])).toBe(2)
  })
})

describe("0072: el permiso para eliminar productos", () => {
  async function conProductos() {
    const e = await escenario("Lunacell Productos")
    const conPermiso = await crearVendedor(db, { empresa: e.empresa, ubicacion: e.bodega, permisos: ["products", "products-delete"] })
    const sinPermiso = await crearVendedor(db, { empresa: e.empresa, ubicacion: e.bodega, permisos: ["products"] })
    const soloBorrar = await crearVendedor(db, { empresa: e.empresa, ubicacion: e.bodega, permisos: ["products-delete"] })

    return { ...e, conPermiso, sinPermiso, soloBorrar }
  }

  const desactivar = (quien, id) => como(quien.authId, "update productos set activo = false where id = $1", [id])
  const activo = async (id) => (await db.query("select activo from productos where id = $1", [id])).rows[0].activo

  it("sin el permiso, desactivar un producto se rechaza con 42501; editarlo sigue igual", async () => {
    const e = await conProductos()

    expect((await falla(desactivar(e.sinPermiso, e.cargador))).code).toBe("42501")
    expect(await activo(e.cargador)).toBe(true)

    await como(e.sinPermiso.authId, "update productos set nombre = 'Cargador rápido', precio = 120 where id = $1", [e.cargador])
    expect((await db.query("select nombre, precio from productos where id = $1", [e.cargador])).rows[0]).toMatchObject({ nombre: "Cargador rápido" })

    // Cambiar a la vez nombre y activo también se rechaza entero.
    expect((await falla(como(e.sinPermiso.authId, "update productos set nombre = 'X', activo = false where id = $1", [e.cargador]))).code).toBe("42501")
    expect((await db.query("select nombre, activo from productos where id = $1", [e.cargador])).rows[0]).toEqual({ nombre: "Cargador rápido", activo: true })
  })

  it("con el permiso, o siendo administrador, se desactiva; reactivar no lo exige", async () => {
    const e = await conProductos()

    await desactivar(e.conPermiso, e.cargador)
    expect(await activo(e.cargador)).toBe(false)

    await como(e.sinPermiso.authId, "update productos set activo = true where id = $1", [e.cargador])
    expect(await activo(e.cargador)).toBe(true)

    await desactivar(e.admin, e.cubo)
    expect(await activo(e.cubo)).toBe(false)
  })

  it("el permiso solo no basta sin «products», y el contador no desactiva", async () => {
    const e = await conProductos()

    expect((await falla(desactivar(e.soloBorrar, e.cargador))).code).toBe("42501")
    expect((await falla(desactivar(e.contador, e.cargador))).code).toBe("42501")
    expect(await activo(e.cargador)).toBe(true)
  })

  it("el dueño de la base sigue pudiendo desactivar", async () => {
    const e = await conProductos()

    await db.query("update productos set activo = false where id = $1", [e.cargador])
    expect(await activo(e.cargador)).toBe(false)
  })
})

describe("0072: permisos y forma", () => {
  it("anon no ejecuta nada nuevo, las internas no son de la API y products-delete es una sección válida", async () => {
    const r = (await db.query(`
      select has_function_privilege('anon', 'public.cancelar_traslado(uuid, text)', 'EXECUTE') as anon_cancela,
             has_function_privilege('authenticated', 'public.cancelar_traslado(uuid, text)', 'EXECUTE') as cancela,
             has_function_privilege('authenticated', 'public.cancelador_de_traslado(public.traslados)', 'EXECUTE') as interna,
             has_function_privilege('authenticated', 'public.productos_baja_con_permiso()', 'EXECUTE') as disparador,
             has_table_privilege('authenticated', 'public.traslados', 'INSERT, UPDATE, DELETE') as escribe
    `)).rows[0]

    expect(r).toEqual({ anon_cancela: false, cancela: true, interna: false, disparador: false, escribe: false })

    const e = await escenario("Lunacell Forma")

    const conPermiso = () => contar(db, "permisos_usuario", "seccion = 'products-delete' and empresa_id = $1", [e.empresa])

    expect(await conPermiso()).toBe(0)
    await crearVendedor(db, { empresa: e.empresa, permisos: ["products", "products-delete"] })
    expect(await conPermiso()).toBe(1)
    expect((await falla(crearVendedor(db, { empresa: e.empresa, permisos: ["products-borrar"] }))).code).toBe("23514")
  })
})
