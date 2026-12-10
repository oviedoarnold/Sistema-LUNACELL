/*
  Precios especiales por ubicación (0059, FASE B complementaria), contra PostgreSQL
  de verdad.

  Dos niveles: el general del cliente (precios_por_cliente, solo el administrador)
  y el de una ubicación (precios_por_ubicacion, el administrador o el vendedor con
  «clients» en SU ubicación). Vale el de la ubicación que factura, luego el general
  y luego el del catálogo.

  El ejemplo del propietario: catálogo 100, general 90, Camión 01 (la ruta) 85 y
  Tienda 88. En la ruta se cobra 85, en la Tienda 88 y en Camión 02, sin precio
  propio, 90. Todos con 15 % de ISV.
*/

import { randomUUID } from "node:crypto"
import { describe, it, expect, beforeAll, afterAll } from "vitest"

import { levantarBase, consultarComo, filaComo, enDosSesiones } from "./arnes.mjs"
import { crearCliente, crearVendedor } from "./fixtures.mjs"
import { conciliar, escenarioSinConexion, fallo, sincronizar, totalDe, ventaSinConexion } from "./escenario-sin-conexion.mjs"

let base
let db

beforeAll(async () => {
  base = await levantarBase()
  db = base.admin
}, 180000)

afterAll(async () => {
  await base?.cerrar()
})

const como = (authId, consulta, valores) => consultarComo(db, authId, consulta, valores)
const unaFila = (authId, consulta, valores) => filaComo(db, authId, consulta, valores)

const guardarEn = (quien, cliente, ubicacion, precios) =>
  como(quien.authId, "select public.guardar_precios_especiales($1, $2, $3::jsonb) as r", [cliente, ubicacion, JSON.stringify(precios)])

const guardarAnterior = (quien, cliente, precios) =>
  como(quien.authId, "select public.guardar_precios_de_cliente($1, $2::jsonb) as r", [cliente, JSON.stringify(precios)])

const generales = async (cliente) =>
  (await db.query("select producto_id, precio::float8 as precio from precios_por_cliente where cliente_id = $1 order by producto_id", [cliente])).rows

const deUbicacion = async (cliente, ubicacion) =>
  (
    await db.query(
      "select producto_id, precio::float8 as precio from precios_por_ubicacion where cliente_id = $1 and ubicacion_id = $2 order by producto_id",
      [cliente, ubicacion]
    )
  ).rows

const filasDe = async (cliente) =>
  (
    await db.query(
      `select ubicacion_id, producto_id, precio::float8 as precio, actualizado_por, actualizado_en
         from precios_por_ubicacion where cliente_id = $1 order by ubicacion_id, producto_id`,
      [cliente]
    )
  ).rows

const vender = (e, quien, cliente, total) =>
  unaFila(
    quien.authId,
    `select public.registrar_venta_con_medios(p_items => $1::jsonb, p_forma_pago => 'contado', p_cobros => $2::jsonb,
       p_cliente_id => $3, p_clave_idempotencia => $4) as r`,
    [JSON.stringify([{ producto_id: e.cargador.id, cantidad: 1 }]), JSON.stringify([{ medio: "efectivo", monto: total }]), cliente, randomUUID()]
  )

const precioDe = async (ventaId) =>
  Number((await db.query("select precio from detalle_venta where venta_id = $1", [ventaId])).rows[0].precio)

const conIsv = (precio) => Math.round(precio * 115) / 100

async function escenario() {
  const e = await escenarioSinConexion(db, { enCamion1: 100 })

  await db.query("insert into inventario_ubicacion (empresa_id, ubicacion_id, producto_id, cantidad) values ($1, $2, $3, 50)", [e.empresa, e.tienda, e.cargador.id])
  await db.query("update usuarios set ubicacion_id = $2 where id = $1", [e.admin.usuario, e.tienda])

  const permisos = ["pos", "clients"]
  e.ruta = await crearVendedor(db, { empresa: e.empresa, ubicacion: e.camion1, permisos })
  e.ruta2 = await crearVendedor(db, { empresa: e.empresa, ubicacion: e.camion1, permisos })
  e.tiendaVendedor = await crearVendedor(db, { empresa: e.empresa, ubicacion: e.tienda, permisos })
  e.camion2Vendedor = await crearVendedor(db, { empresa: e.empresa, ubicacion: e.camion2, permisos: ["pos"] })
  e.sinClientes = await crearVendedor(db, { empresa: e.empresa, ubicacion: e.camion1, permisos: ["pos"] })
  e.contador = await crearVendedor(db, { empresa: e.empresa, ubicacion: e.tienda, permisos: ["sales-history", "clients"] })
  await db.query("update usuarios set rol = 'contador' where id = $1", [e.contador.usuario])

  // El cliente del ejemplo, en la cartera de las tres ubicaciones.
  e.cliente = await crearCliente(db, e.empresa, "Cliente del ejemplo")
  return e
}

const ejemplo = async (e) => {
  await guardarEn(e.admin, e.cliente, null, [{ producto_id: e.cargador.id, precio: 90 }])
  await guardarEn(e.ruta, e.cliente, e.camion1, [{ producto_id: e.cargador.id, precio: 85 }])
  await guardarEn(e.tiendaVendedor, e.cliente, e.tienda, [{ producto_id: e.cargador.id, precio: 88 }])
}

describe("el precio que vale", () => {
  it("cliente sin precio especial: el del catálogo en todas las ubicaciones", async () => {
    const e = await escenario()

    expect(await precioDe((await vender(e, e.vendedor, e.cliente, 115)).venta_id)).toBe(100)
    expect(await precioDe((await vender(e, e.tiendaVendedor, e.cliente, 115)).venta_id)).toBe(100)
  })

  it("el ejemplo del propietario: ruta 85, Tienda 88 y Camión 02, sin precio propio, 90", async () => {
    const e = await escenario()
    await ejemplo(e)

    expect(await precioDe((await vender(e, e.vendedor, e.cliente, conIsv(85))).venta_id)).toBe(85)
    expect(await precioDe((await vender(e, e.tiendaVendedor, e.cliente, conIsv(88))).venta_id)).toBe(88)
    expect(await precioDe((await vender(e, e.camion2Vendedor, e.cliente, conIsv(90))).venta_id)).toBe(90)
  })

  it("quitar el de la ruta vuelve al general; quitar el general vuelve al catálogo", async () => {
    const e = await escenario()
    await ejemplo(e)

    await guardarEn(e.ruta, e.cliente, e.camion1, [])
    expect(await precioDe((await vender(e, e.vendedor, e.cliente, conIsv(90))).venta_id)).toBe(90)

    await guardarEn(e.admin, e.cliente, null, [])
    expect(await precioDe((await vender(e, e.vendedor, e.cliente, 115)).venta_id)).toBe(100)
    // La Tienda conserva el suyo.
    expect(await precioDe((await vender(e, e.tiendaVendedor, e.cliente, conIsv(88))).venta_id)).toBe(88)
  })

  it("el servidor decide: si los medios suman otro precio, rechaza la venta", async () => {
    const e = await escenario()
    await ejemplo(e)

    // La aplicación anterior mostraría el general (90): el servidor cobra el de la ruta.
    expect((await fallo(vender(e, e.vendedor, e.cliente, conIsv(90)))).message).toMatch(/medios de pago suman/)
  })

  it("cambiar o quitar un precio no toca las facturas ya emitidas", async () => {
    const e = await escenario()
    await ejemplo(e)

    const antes = (await vender(e, e.vendedor, e.cliente, conIsv(85))).venta_id
    await guardarEn(e.ruta, e.cliente, e.camion1, [{ producto_id: e.cargador.id, precio: 70 }])
    await guardarEn(e.admin, e.cliente, null, [])

    expect(await precioDe(antes)).toBe(85)
  })
})

describe("quién cambia qué", () => {
  it("el vendedor agrega, cambia y quita los de SU ubicación, sin tocar el general ni otra ubicación", async () => {
    const e = await escenario()
    await ejemplo(e)

    await guardarEn(e.ruta, e.cliente, e.camion1, [{ producto_id: e.cargador.id, precio: 84 }, { producto_id: e.cubo.id, precio: 40 }])
    expect(await deUbicacion(e.cliente, e.camion1)).toHaveLength(2)

    await guardarEn(e.ruta, e.cliente, e.camion1, [{ producto_id: e.cubo.id, precio: 42.5 }])
    expect(await deUbicacion(e.cliente, e.camion1)).toEqual([{ producto_id: e.cubo.id, precio: 42.5 }])

    await guardarEn(e.ruta, e.cliente, e.camion1, [])
    expect(await deUbicacion(e.cliente, e.camion1)).toEqual([])

    expect(await generales(e.cliente)).toEqual([{ producto_id: e.cargador.id, precio: 90 }])
    expect(await deUbicacion(e.cliente, e.tienda)).toEqual([{ producto_id: e.cargador.id, precio: 88 }])
  })

  it("el vendedor no cambia el general, ni con la función anterior, ni los de otra ubicación", async () => {
    const e = await escenario()
    await ejemplo(e)

    expect((await fallo(guardarEn(e.ruta, e.cliente, null, []))).code).toBe("42501")
    const anterior = await fallo(guardarAnterior(e.ruta, e.cliente, []))
    expect(anterior.code).toBe("42501")
    expect(anterior.message).toMatch(/Actualiza la aplicación/)
    expect((await fallo(guardarEn(e.ruta, e.cliente, e.tienda, []))).code).toBe("42501")

    expect(await generales(e.cliente)).toEqual([{ producto_id: e.cargador.id, precio: 90 }])
    expect(await deUbicacion(e.cliente, e.tienda)).toEqual([{ producto_id: e.cargador.id, precio: 88 }])
  })

  it("el administrador gestiona el general y el de cualquier ubicación de la cartera del cliente", async () => {
    const e = await escenario()
    await ejemplo(e)

    await guardarEn(e.admin, e.cliente, null, [{ producto_id: e.cargador.id, precio: 91 }])
    await guardarEn(e.admin, e.cliente, e.tienda, [{ producto_id: e.cargador.id, precio: 87 }])
    await guardarAnterior(e.admin, e.cliente, [{ producto_id: e.cargador.id, precio: 92 }])

    expect(await generales(e.cliente)).toEqual([{ producto_id: e.cargador.id, precio: 92 }])
    expect(await deUbicacion(e.cliente, e.tienda)).toEqual([{ producto_id: e.cargador.id, precio: 87 }])
    expect(await deUbicacion(e.cliente, e.camion1)).toEqual([{ producto_id: e.cargador.id, precio: 85 }])
  })

  it("cliente de una sola ubicación: nadie le pone precio en una ubicación fuera de su cartera", async () => {
    const e = await escenario()
    const soloRuta = await crearCliente(db, e.empresa, "Solo de la ruta", { cartera: false })
    await db.query("insert into clientes_ubicaciones (empresa_id, cliente_id, ubicacion_id, origen) values ($1, $2, $3, 'admin')", [e.empresa, soloRuta, e.camion1])

    await guardarEn(e.ruta, soloRuta, e.camion1, [{ producto_id: e.cargador.id, precio: 80 }])
    expect((await fallo(guardarEn(e.admin, soloRuta, e.tienda, [{ producto_id: e.cargador.id, precio: 80 }]))).code).toBe("42501")
    expect((await fallo(guardarEn(e.tiendaVendedor, soloRuta, e.tienda, []))).code).toBe("42501")
    expect(await deUbicacion(soloRuta, e.tienda)).toEqual([])
  })

  it("el contador lee todo y no escribe; sin «clients» no se escribe; nadie escribe directo en la tabla", async () => {
    const e = await escenario()
    await ejemplo(e)

    expect((await como(e.contador.authId, "select 1 from precios_por_ubicacion where cliente_id = $1", [e.cliente])).rowCount).toBe(2)
    expect((await fallo(guardarEn(e.contador, e.cliente, e.tienda, []))).code).toBe("42501")
    expect((await fallo(guardarEn(e.sinClientes, e.cliente, e.camion1, []))).code).toBe("42501")
    expect((await fallo(guardarEn({ authId: null }, e.cliente, e.camion1, []))).code).toBe("42501")

    for (const sql of [
      "update public.precios_por_ubicacion set precio = 1",
      "delete from public.precios_por_ubicacion",
    ]) {
      expect((await fallo(como(e.ruta.authId, sql))).code).toBe("42501")
      expect((await fallo(como(e.admin.authId, sql))).code).toBe("42501")
    }

    expect(await deUbicacion(e.cliente, e.tienda)).toEqual([{ producto_id: e.cargador.id, precio: 88 }])
  })

  it("no se puede hacer pasar por otro: lo que venga en la lista no cuenta", async () => {
    const e = await escenario()

    await guardarEn(e.ruta, e.cliente, e.camion1, [{ producto_id: e.cargador.id, precio: 70, actualizado_por: e.admin.usuario, ubicacion_id: e.tienda }])

    const [fila] = await filasDe(e.cliente)
    expect(fila).toMatchObject({ ubicacion_id: e.camion1, actualizado_por: e.ruta.usuario })
  })

  it.each([
    ["un producto repetido", (e) => [{ producto_id: e.cubo.id, precio: 40 }, { producto_id: e.cubo.id, precio: 41 }]],
    ["un precio en cero", (e) => [{ producto_id: e.cubo.id, precio: 0 }]],
    ["más de dos decimales", (e) => [{ producto_id: e.cubo.id, precio: 40.123 }]],
    ["un producto que no existe", () => [{ producto_id: randomUUID(), precio: 40 }]],
  ])("se rechaza %s, sin cambiar nada", async (_, lista) => {
    const e = await escenario()
    await ejemplo(e)

    expect((await fallo(guardarEn(e.ruta, e.cliente, e.camion1, lista(e)))).code).toBe("LP001")
    expect(await deUbicacion(e.cliente, e.camion1)).toEqual([{ producto_id: e.cargador.id, precio: 85 }])
  })
})

describe("lo que ve cada uno", () => {
  it("el vendedor ve el general y los de su ubicación; nunca los de otra", async () => {
    const e = await escenario()
    await ejemplo(e)

    const suyos = await como(e.ruta.authId, "select ubicacion_id, precio::float8 as precio from precios_por_ubicacion where cliente_id = $1", [e.cliente])
    expect(suyos.rows).toEqual([{ ubicacion_id: e.camion1, precio: 85 }])
    expect((await como(e.ruta.authId, "select 1 from precios_por_ubicacion where ubicacion_id = $1", [e.tienda])).rowCount).toBe(0)
    expect((await como(e.ruta.authId, "select 1 from precios_por_cliente where cliente_id = $1", [e.cliente])).rowCount).toBe(1)
  })

  it("un cliente fuera de su cartera: ni el general ni el de su ubicación", async () => {
    const e = await escenario()
    await ejemplo(e)
    await db.query("update clientes_ubicaciones set activa = false, desactivada_en = now() where cliente_id = $1 and ubicacion_id = $2", [e.cliente, e.camion1])

    expect((await como(e.ruta.authId, "select 1 from precios_por_ubicacion where cliente_id = $1", [e.cliente])).rowCount).toBe(0)
    expect((await como(e.ruta.authId, "select 1 from precios_por_cliente where cliente_id = $1", [e.cliente])).rowCount).toBe(0)
    expect((await fallo(guardarEn(e.ruta, e.cliente, e.camion1, []))).code).toBe("42501")
    // El precio que puso se conserva.
    expect(await deUbicacion(e.cliente, e.camion1)).toEqual([{ producto_id: e.cargador.id, precio: 85 }])
  })

  it("otra empresa no ve ni cambia nada, ni con identificadores ajenos", async () => {
    const e = await escenario()
    await ejemplo(e)
    const otra = await escenarioSinConexion(db, { enCamion1: 1 })
    const deOtra = await crearVendedor(db, { empresa: otra.empresa, ubicacion: otra.camion1, permisos: ["pos", "clients"] })

    expect((await como(deOtra.authId, "select 1 from precios_por_ubicacion")).rowCount).toBe(0)
    expect((await fallo(guardarEn(deOtra, e.cliente, e.camion1, []))).code).toBe("42501")
    expect((await fallo(guardarEn(otra.admin, e.cliente, e.camion1, []))).code).toBe("42501")
    // Su propio cliente con una ubicación de esta empresa: tampoco.
    expect((await fallo(guardarEn(otra.admin, otra.clienteId, e.camion1, []))).code).toBe("42501")
    expect((await fallo(guardarEn(e.ruta, e.cliente, e.camion1, [{ producto_id: otra.cargador.id, precio: 10 }]))).code).toBe("LP001")

    expect(await deUbicacion(e.cliente, e.camion1)).toEqual([{ producto_id: e.cargador.id, precio: 85 }])
  })
})

describe("auditoría, reasignación y concurrencia", () => {
  it("anota quién puso cada precio, sacado de la sesión; guardar lo mismo no cambia quién ni cuándo", async () => {
    const e = await escenario()

    await guardarEn(e.ruta, e.cliente, e.camion1, [{ producto_id: e.cargador.id, precio: 85 }])
    const [primera] = await filasDe(e.cliente)
    expect(primera.actualizado_por).toBe(e.ruta.usuario)

    await guardarEn(e.ruta2, e.cliente, e.camion1, [{ producto_id: e.cargador.id, precio: 85 }])
    expect(await filasDe(e.cliente)).toEqual([primera])

    await guardarEn(e.ruta2, e.cliente, e.camion1, [{ producto_id: e.cargador.id, precio: 84 }])
    expect((await filasDe(e.cliente))[0].actualizado_por).toBe(e.ruta2.usuario)
  })

  it("si su autor pasa a otra ubicación, el precio se queda donde lo puso y él ya no lo cambia", async () => {
    const e = await escenario()
    await guardarEn(e.ruta, e.cliente, e.camion1, [{ producto_id: e.cargador.id, precio: 85 }])

    await db.query("update usuarios set ubicacion_id = $2 where id = $1", [e.ruta.usuario, e.tienda])

    expect(await deUbicacion(e.cliente, e.camion1)).toEqual([{ producto_id: e.cargador.id, precio: 85 }])
    expect((await como(e.ruta.authId, "select 1 from precios_por_ubicacion where ubicacion_id = $1", [e.camion1])).rowCount).toBe(0)
    expect((await fallo(guardarEn(e.ruta, e.cliente, e.camion1, []))).code).toBe("42501")
    // En la ruta se sigue cobrando 85.
    expect(await precioDe((await vender(e, e.vendedor, e.cliente, conIsv(85))).venta_id)).toBe(85)
  })

  it("dos vendedores de la misma ubicación a la vez: el segundo espera y su lista queda entera", async () => {
    const e = await escenario()
    await guardarEn(e.ruta, e.cliente, e.camion1, [{ producto_id: e.cargador.id, precio: 85 }])
    const lista = (precios) => (sesion) =>
      sesion.query("select public.guardar_precios_especiales($1, $2, $3::jsonb) as r", [e.cliente, e.camion1, JSON.stringify(precios)])

    const { error, espera } = await enDosSesiones(base, db, {
      primera: { authId: e.ruta.authId, hacer: lista([{ producto_id: e.cubo.id, precio: 40 }]) },
      segunda: { authId: e.ruta2.authId, hacer: lista([]) },
    })

    expect(error).toBeUndefined()
    expect(espera).toMatch(/^Lock\//)
    expect(await deUbicacion(e.cliente, e.camion1)).toEqual([])
  })

  it("dos ubicaciones y el general a la vez: ninguno pierde los precios del otro", async () => {
    const e = await escenario()
    await ejemplo(e)
    const enUbicacion = (ubicacion, precios) => (sesion) =>
      sesion.query("select public.guardar_precios_especiales($1, $2, $3::jsonb) as r", [e.cliente, ubicacion, JSON.stringify(precios)])

    const a = await enDosSesiones(base, db, {
      primera: { authId: e.ruta.authId, hacer: enUbicacion(e.camion1, [{ producto_id: e.cubo.id, precio: 41 }]) },
      segunda: { authId: e.tiendaVendedor.authId, hacer: enUbicacion(e.tienda, [{ producto_id: e.cubo.id, precio: 43 }]) },
    })
    expect(a.error).toBeUndefined()

    const b = await enDosSesiones(base, db, {
      primera: { authId: e.admin.authId, hacer: enUbicacion(null, [{ producto_id: e.cubo.id, precio: 45 }]) },
      segunda: { authId: e.ruta2.authId, hacer: enUbicacion(e.camion1, [{ producto_id: e.cubo.id, precio: 41 }, { producto_id: e.cargador.id, precio: 83 }]) },
    })
    expect(b.error).toBeUndefined()

    expect(await generales(e.cliente)).toEqual([{ producto_id: e.cubo.id, precio: 45 }])
    expect(await deUbicacion(e.cliente, e.tienda)).toEqual([{ producto_id: e.cubo.id, precio: 43 }])
    expect((await deUbicacion(e.cliente, e.camion1)).map((f) => f.precio).sort()).toEqual([41, 83])
  })
})

describe("ventas sin conexión", () => {
  const venta = (e, precio) =>
    ventaSinConexion(e, {
      cliente_id: e.cliente,
      nombre_cliente: "Cliente del ejemplo",
      renglones: [{ producto_id: e.cargador.id, codigo: e.cargador.codigo, nombre: e.cargador.nombre, cantidad: 1, precio_unitario: precio }],
      total_cobrado: totalDe([{ cantidad: 1, precio_unitario: precio }], e.tasa),
    })

  it("con el precio de su ubicación entra registrada, con ese precio", async () => {
    const e = await escenario()
    await ejemplo(e)

    const r = await sincronizar(db, e.vendedor.authId, venta(e, 85))

    expect(r.estado).toBe("registrada")
    expect(await precioDe(r.venta_id)).toBe(85)
  })

  it("una copia vieja que cobró el general va a conciliación, conserva lo cobrado y no se recalcula", async () => {
    const e = await escenario()
    await ejemplo(e)

    const r = await sincronizar(db, e.vendedor.authId, venta(e, 90))
    expect(r).toMatchObject({ estado: "en_conciliacion", motivo: "precio-distinto" })

    // El administrador la registra con lo que se cobró, no con el precio nuevo.
    const aplicada = await conciliar(db, e.admin.authId, r.conciliacion_id, "aplicar")
    expect(await precioDe(aplicada.venta_id)).toBe(90)
  })

  it("el vendedor reasignado: su venta pendiente de la ubicación anterior va a conciliación", async () => {
    const e = await escenario()
    await ejemplo(e)
    const v = venta(e, 85)

    await db.query("update usuarios set ubicacion_id = $2 where id = $1", [e.vendedor.usuario, e.tienda])
    const r = await sincronizar(db, e.vendedor.authId, v)

    expect(r).toMatchObject({ estado: "en_conciliacion", motivo: "ubicacion-cambiada" })
    const aplicada = await conciliar(db, e.admin.authId, r.conciliacion_id, "aplicar")
    expect(await precioDe(aplicada.venta_id)).toBe(85)
  })
})
