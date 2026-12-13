/*
  Clientes y precios del destino para enviar un pedido (0060).

  Escenario del caso real: LUNACELL Bodega, LUNACELL Store, Ruta gira 1 y Ruta local.
  Store envía a Ruta gira 1 y Bodega a Ruta local. Cada ubicación tiene su cartera
  (0059); al enviar un pedido, el origen recibe la cartera activa del destino con nombre,
  RTN y teléfono, y los precios que valen en el destino, sin ganar acceso a nada más.
*/

import { randomUUID } from "node:crypto"
import { describe, it, expect, beforeAll } from "vitest"

import { usarBaseDePrueba, falla, num } from "./ayudantes.mjs"
import { asociarCliente, crearEmpresa, crearVendedor } from "./fixtures.mjs"

let db
const { como, fila } = usarBaseDePrueba((base) => {
  db = base.admin
})

const e = {}
const filas = async (consulta, valores) => (await db.query(consulta, valores)).rows
const cuantos = async (quien, consulta, valores) => (await como(quien.authId, consulta, valores)).rowCount

const clientesPara = async (quien, destino) =>
  (await como(quien.authId, "select * from public.clientes_para_pedido($1)", [destino])).rows

const preciosDe = async (quien, cliente, destino) => {
  const precios = await fila(quien.authId, "select public.precios_de_pedido($1, $2) as r", [cliente, destino])

  return Object.fromEntries(Object.entries(precios).map(([producto, precio]) => [producto, num(precio)]))
}

const entregar = (quien, destino, cliente, items, cobros = [], forma = "credito") =>
  fila(
    quien.authId,
    `select public.entregar_pedido(p_destino => $1, p_cliente_id => $2, p_items => $3::jsonb, p_forma_pago => $4,
       p_cobros => $5::jsonb, p_fecha_vencimiento => $6, p_clave_idempotencia => $7) as r`,
    [destino, cliente, JSON.stringify(items), forma, JSON.stringify(cobros), forma === "credito" ? "2030-01-01" : null, randomUUID()]
  )

const cliente = async (nombre, rtn, telefono, ubicaciones) => {
  const id = (
    await db.query(
      "insert into clientes (empresa_id, nombre, rtn, telefono, direccion, email) values ($1, $2, $3, $4, 'Dirección privada', 'privado@correo.hn') returning id",
      [e.empresa, nombre, rtn, telefono]
    )
  ).rows[0].id

  for (const ubicacion of ubicaciones) await asociarCliente(db, { empresa: e.empresa, clienteId: id, ubicacion })

  return id
}

const especiales = (clienteId, ubicacion, precios) =>
  fila(e.admin.authId, "select public.guardar_precios_especiales($1, $2, $3::jsonb) as r", [clienteId, ubicacion, JSON.stringify(precios)])

beforeAll(async () => {
  const admin = await crearEmpresa(db, "LUNACELL")
  Object.assign(e, { admin, empresa: admin.empresa })

  await db.query("update empresas set tasa_isv = 15 where id = $1", [e.empresa])

  const ubicacion = async (nombre, tipo) =>
    (await db.query("insert into ubicaciones (empresa_id, nombre, tipo) values ($1, $2, $3) returning id", [e.empresa, nombre, tipo])).rows[0].id

  e.bodega = await ubicacion("LUNACELL Bodega", "bodega")
  e.store = await ubicacion("LUNACELL Store", "tienda")
  e.gira = await ubicacion("Ruta gira 1", "camion")
  e.local = await ubicacion("Ruta local", "camion")
  e.vacia = await ubicacion("Ruta sin clientes", "camion")

  const producto = async (nombre, precio) =>
    (
      await db.query("insert into productos (empresa_id, codigo, nombre, precio, costo) values ($1, $2, $3, $4, 10) returning id", [
        e.empresa, `C-${randomUUID().slice(0, 8)}`, nombre, precio,
      ])
    ).rows[0].id

  e.cargador = await producto("Cargador", 100)
  e.cable = await producto("Cable", 50)
  e.vidrio = await producto("Vidrio templado", 30)

  for (const origen of [e.store, e.bodega]) {
    for (const p of [e.cargador, e.cable, e.vidrio]) {
      await db.query("insert into inventario_ubicacion (empresa_id, ubicacion_id, producto_id, cantidad) values ($1, $2, $3, 100)", [e.empresa, origen, p])
    }
  }

  e.vStore = await crearVendedor(db, { empresa: e.empresa, ubicacion: e.store, permisos: ["pos", "clients"] })
  e.vBodega = await crearVendedor(db, { empresa: e.empresa, ubicacion: e.bodega, permisos: ["pos"] })
  e.vGira = await crearVendedor(db, { empresa: e.empresa, ubicacion: e.gira, permisos: ["pos", "clients"] })
  e.sinPos = await crearVendedor(db, { empresa: e.empresa, ubicacion: e.store, permisos: ["clients", "quotes"] })
  e.sinUbicacion = await crearVendedor(db, { empresa: e.empresa, ubicacion: null, permisos: ["pos"] })
  e.contador = await crearVendedor(db, { empresa: e.empresa, ubicacion: e.store, permisos: ["pos", "sales-history"] })
  await db.query("update usuarios set rol = 'contador' where id = $1", [e.contador.usuario])
  await db.query("update usuarios set ubicacion_id = $2 where id = $1", [e.admin.usuario, e.bodega])

  // Las carteras: Arnold es de Store; Ruta gira 1 tiene uno con RTN, uno sin RTN y uno compartido con Store.
  e.arnold = await cliente("Arnold", "0801199900001", "9999-0001", [e.store])
  e.conRtn = await cliente("Ferretería La Gira", "08011999000022", "9999-0002", [e.gira])
  e.sinRtn = await cliente("Doña Marta", "", "9999-0003", [e.gira])
  e.compartido = await cliente("Celulares El Centro", "0801199900004", "9999-0004", [e.store, e.gira])
  e.deLocal = await cliente("Cliente de Ruta local", "0801199900005", "9999-0005", [e.local])
  e.sinCartera = await cliente("Cliente sin asignar", "0801199900006", "", [])

  // El ejemplo del propietario: catálogo 100, general 90, Store 88, Ruta gira 1 85.
  await especiales(e.compartido, null, [{ producto_id: e.cargador, precio: 90 }, { producto_id: e.cable, precio: 45 }])
  await especiales(e.compartido, e.store, [{ producto_id: e.cargador, precio: 88 }])
  await especiales(e.compartido, e.gira, [{ producto_id: e.cargador, precio: 85 }])
}, 180000)

describe("clientes_para_pedido: la cartera activa del destino", () => {
  it("Store envía a Ruta gira 1: recibe la cartera del destino, con y sin RTN, y no la suya", async () => {
    const lista = await clientesPara(e.vStore, e.gira)

    expect(lista).toEqual([
      { id: e.compartido, nombre: "Celulares El Centro", rtn: "0801199900004", telefono: "9999-0004" },
      { id: e.sinRtn, nombre: "Doña Marta", rtn: "", telefono: "9999-0003" },
      { id: e.conRtn, nombre: "Ferretería La Gira", rtn: "08011999000022", telefono: "9999-0002" },
    ])
    expect(lista.some((c) => c.id === e.arnold)).toBe(false)
  })

  it("solo nombre, RTN y teléfono: nada de dirección, correo ni datos financieros", async () => {
    const [primero] = await clientesPara(e.vStore, e.gira)

    expect(Object.keys(primero).sort()).toEqual(["id", "nombre", "rtn", "telefono"])
  })

  it("Bodega envía a Ruta local: recibe solo la cartera de Ruta local", async () => {
    expect((await clientesPara(e.vBodega, e.local)).map((c) => c.id)).toEqual([e.deLocal])
  })

  it("el administrador recibe solo los clientes del destino, no los de toda la empresa", async () => {
    const lista = (await clientesPara(e.admin, e.gira)).map((c) => c.id)

    expect(lista.sort()).toEqual([e.compartido, e.sinRtn, e.conRtn].sort())
    expect(lista).not.toContain(e.arnold)
    expect(lista).not.toContain(e.sinCartera)
  })

  it("un destino sin clientes responde una lista vacía, no un error", async () => {
    expect(await clientesPara(e.vStore, e.vacia)).toEqual([])
  })

  it("un cliente quitado de la cartera del destino deja de aparecer", async () => {
    const quitado = await cliente("Cliente que se va", "0801199900007", "9999-0007", [e.gira, e.local])

    expect((await clientesPara(e.vStore, e.gira)).map((c) => c.id)).toContain(quitado)

    await fila(e.admin.authId, "select public.desasociar_cliente_de_ubicacion($1, $2, 'Ya no compra en la gira') as r", [quitado, e.gira])

    expect((await clientesPara(e.vStore, e.gira)).map((c) => c.id)).not.toContain(quitado)
    expect((await clientesPara(e.vBodega, e.local)).map((c) => c.id)).toContain(quitado)
  })

  it("el destino tiene que ser de la empresa, estar activo, facturar y no ser el origen (PI003)", async () => {
    const otra = await crearEmpresa(db, "Otra empresa")
    const ajena = (await filas("insert into ubicaciones (empresa_id, nombre, tipo) values ($1, 'Ajena', 'tienda') returning id", [otra.empresa]))[0].id
    const inactiva = (await filas("insert into ubicaciones (empresa_id, nombre, tipo, activa) values ($1, 'Cerrada', 'camion', false) returning id", [e.empresa]))[0].id
    const noVende = (await filas("insert into ubicaciones (empresa_id, nombre, tipo, vende) values ($1, 'Solo bodega', 'bodega', false) returning id", [e.empresa]))[0].id
    await asociarCliente(db, { empresa: e.empresa, clienteId: e.conRtn, ubicacion: inactiva })

    for (const destino of [ajena, inactiva, noVende, e.store, randomUUID()]) {
      expect((await falla(clientesPara(e.vStore, destino))).code).toBe("PI003")
    }
    expect((await falla(clientesPara(e.vStore, null))).code).toBe("PI003")
  })

  it("sin «pos», contador, sin ubicación, inactivo o con contraseña por cambiar: no recibe nada", async () => {
    expect((await falla(clientesPara(e.sinPos, e.gira))).code).toBe("42501")
    expect((await falla(clientesPara(e.contador, e.gira))).code).toBe("42501")
    expect((await falla(clientesPara(e.sinUbicacion, e.gira))).code).toBe("PI002")

    const inactivo = await crearVendedor(db, { empresa: e.empresa, ubicacion: e.store, permisos: ["pos"], activo: false })
    expect((await falla(clientesPara(inactivo, e.gira))).code).toBe("42501")

    const conClaveTemporal = await crearVendedor(db, { empresa: e.empresa, ubicacion: e.store, permisos: ["pos"] })
    await db.query("update usuarios set debe_cambiar_contrasena = true where id = $1", [conClaveTemporal.usuario])
    expect((await falla(clientesPara(conClaveTemporal, e.gira))).code).toBe("42501")
  })

  it("con el origen desactivado no se preparan pedidos (PI002)", async () => {
    const cerrada = (await filas("insert into ubicaciones (empresa_id, nombre, tipo) values ($1, 'Origen cerrado', 'camion') returning id", [e.empresa]))[0].id
    const vendedor = await crearVendedor(db, { empresa: e.empresa, ubicacion: cerrada, permisos: ["pos"] })

    // La base no deja desactivar la ubicación de un usuario; si llegara a pasar (datos
    // forzados sin disparadores), la función igual se niega.
    await expect(db.query("update ubicaciones set activa = false where id = $1", [cerrada])).rejects.toThrow(/No se puede desactivar/)
    await db.query("set session_replication_role = replica")
    try {
      await db.query("update ubicaciones set activa = false where id = $1", [cerrada])
    } finally {
      await db.query("set session_replication_role = origin")
    }

    expect((await falla(clientesPara(vendedor, e.gira))).code).toBe("PI002")
  })

  it("otra empresa no recibe clientes de esta, ni con los identificadores", async () => {
    const otra = await crearEmpresa(db, "Empresa ajena")
    const suya = (await filas("insert into ubicaciones (empresa_id, nombre, tipo) values ($1, 'Suya', 'tienda') returning id", [otra.empresa]))[0].id
    await db.query("update usuarios set ubicacion_id = $2 where id = $1", [otra.usuario, suya])

    expect((await falla(clientesPara(otra, e.gira))).code).toBe("PI003")
    expect((await falla(preciosDe(otra, e.compartido, e.gira))).code).toBe("PI003")
  })
})

describe("precios_de_pedido: los precios que valen en el destino", () => {
  it("Store envía a Ruta gira 1: vale el del destino (85) sobre el general (90) y el de Store (88)", async () => {
    expect(await preciosDe(e.vStore, e.compartido, e.gira)).toEqual({ [e.cargador]: 85, [e.cable]: 45 })
  })

  it("sin precio del destino vale el general; sin precio especial, el catálogo (lista vacía)", async () => {
    await asociarCliente(db, { empresa: e.empresa, clienteId: e.compartido, ubicacion: e.local })

    expect(await preciosDe(e.vBodega, e.compartido, e.local)).toEqual({ [e.cargador]: 90, [e.cable]: 45 })
    expect(await preciosDe(e.vStore, e.conRtn, e.gira)).toEqual({})
  })

  it("un cliente fuera de la cartera del destino, inexistente o de otra empresa: PI004", async () => {
    const otra = await crearEmpresa(db, "Empresa con clientes")
    const ajeno = (await filas("insert into clientes (empresa_id, nombre) values ($1, 'Ajeno') returning id", [otra.empresa]))[0].id

    for (const id of [e.arnold, e.deLocal, e.sinCartera, ajeno, randomUUID()]) {
      expect((await falla(preciosDe(e.vStore, id, e.gira))).code).toBe("PI004")
    }
  })

  it("las mismas validaciones de quién pregunta y del destino", async () => {
    expect((await falla(preciosDe(e.sinPos, e.compartido, e.gira))).code).toBe("42501")
    expect((await falla(preciosDe(e.contador, e.compartido, e.gira))).code).toBe("42501")
    expect((await falla(preciosDe(e.sinUbicacion, e.compartido, e.gira))).code).toBe("PI002")
    expect((await falla(preciosDe(e.vStore, e.compartido, e.store))).code).toBe("PI003")
  })
})

describe("lo que muestra la pantalla es lo que se registra", () => {
  it("el precio del destino que devuelve precios_de_pedido es el que guarda entregar_pedido", async () => {
    const precios = await preciosDe(e.vStore, e.compartido, e.gira)
    const pedido = await entregar(e.vStore, e.gira, e.compartido, [
      { producto_id: e.cargador, cantidad: 2 },
      { producto_id: e.cable, cantidad: 1 },
      { producto_id: e.vidrio, cantidad: 3 },
    ])

    const renglones = await filas("select producto_id, precio from pedido_detalle where pedido_id = $1", [pedido.pedido_id])
    const registrado = Object.fromEntries(renglones.map((r) => [r.producto_id, num(r.precio)]))

    expect(registrado).toEqual({ [e.cargador]: precios[e.cargador], [e.cable]: precios[e.cable], [e.vidrio]: 30 })
    expect(registrado[e.cargador]).toBe(85)
  })

  it("el precio editado con autorización se conserva y queda como negociado sobre el del destino", async () => {
    const pedido = await entregar(e.vStore, e.gira, e.compartido, [{ producto_id: e.cargador, cantidad: 1, precio_negociado: 80, motivo_negociacion: "mayoreo" }])
    const [renglon] = await filas("select precio, precio_referencia, motivo_negociacion from pedido_detalle where pedido_id = $1", [pedido.pedido_id])

    expect({ precio: num(renglon.precio), referencia: num(renglon.precio_referencia), motivo: renglon.motivo_negociacion }).toEqual({
      precio: 80,
      referencia: 85,
      motivo: "mayoreo",
    })
  })

  it("un cliente sin RTN del destino se envía normalmente", async () => {
    const pedido = await entregar(e.vStore, e.gira, e.sinRtn, [{ producto_id: e.vidrio, cantidad: 1 }], [{ medio: "efectivo", monto: 34.5 }], "contado")
    const [guardado] = await filas("select cliente_id, rtn_comprador, total from pedidos_ubicacion where id = $1", [pedido.pedido_id])

    expect({ ...guardado, total: num(guardado.total) }).toEqual({ cliente_id: e.sinRtn, rtn_comprador: "", total: 34.5 })
  })

  it("PI004 sigue protegiendo la entrega con un cliente que no es del destino", async () => {
    expect((await falla(entregar(e.vStore, e.gira, e.arnold, [{ producto_id: e.vidrio, cantidad: 1 }]))).code).toBe("PI004")
  })
})

describe("solo lee y no amplía el acceso", () => {
  it("consultar no cambia carteras, bitácora ni precios, ni asocia al cliente con el origen", async () => {
    const foto = async () => ({
      cartera: await filas("select * from clientes_ubicaciones order by id"),
      bitacora: await filas("select * from cambios_de_cartera order by id"),
      generales: await filas("select * from precios_por_cliente order by id"),
      porUbicacion: await filas("select * from precios_por_ubicacion order by id"),
    })
    const antes = await foto()

    await clientesPara(e.vStore, e.gira)
    await preciosDe(e.vStore, e.compartido, e.gira)
    await clientesPara(e.admin, e.gira)

    expect(await foto()).toEqual(antes)
  })

  it("el vendedor de Store sigue sin ver, editar ni leer precios o saldos de los clientes del destino", async () => {
    await clientesPara(e.vStore, e.gira)

    expect(await cuantos(e.vStore, "select 1 from clientes where id = $1", [e.conRtn])).toBe(0)
    expect(await cuantos(e.vStore, "update clientes set nombre = 'Cambiado' where id = $1", [e.conRtn])).toBe(0)
    expect(await cuantos(e.vStore, "select 1 from precios_por_ubicacion where ubicacion_id = $1", [e.gira])).toBe(0)
    expect(await cuantos(e.vStore, "select 1 from ventas where cliente_id = $1", [e.conRtn])).toBe(0)
    const cambiarPrecios = fila(e.vStore.authId, "select public.guardar_precios_especiales($1, $2, '[]'::jsonb) as r", [e.compartido, e.gira])
    expect((await falla(cambiarPrecios)).code).toBe("42501")
    expect(await preciosDe(e.vStore, e.compartido, e.gira)).toEqual({ [e.cargador]: 85, [e.cable]: 45 })
    expect((await filas("select nombre from clientes where id = $1", [e.conRtn]))[0].nombre).toBe("Ferretería La Gira")
  })

  it("permisos explícitos: la sesión ejecuta las dos funciones, anónimos nada y nadie la auxiliar", async () => {
    const puede = async (rol, firma) => (await filas("select has_function_privilege($1, $2, 'execute') as r", [rol, firma]))[0].r
    const funciones = ["public.clientes_para_pedido(uuid)", "public.precios_de_pedido(uuid,uuid)"]

    for (const firma of funciones) {
      expect(await puede("authenticated", firma)).toBe(true)
      expect(await puede("anon", firma)).toBe(false)
    }
    expect(await puede("authenticated", "public.empresa_para_pedido_a(uuid)")).toBe(false)
    expect(await puede("anon", "public.empresa_para_pedido_a(uuid)")).toBe(false)
    expect((await falla(fila(e.vStore.authId, "select public.empresa_para_pedido_a($1) as r", [e.gira]))).code).toBe("42501")

    const atributos = await filas(
      `select p.proname, p.prosecdef, p.proconfig::text as config, p.provolatile from pg_proc p
        where p.pronamespace = 'public'::regnamespace and p.proname in ('clientes_para_pedido', 'precios_de_pedido', 'empresa_para_pedido_a') order by 1`
    )
    expect(atributos).toEqual(
      ["clientes_para_pedido", "empresa_para_pedido_a", "precios_de_pedido"].map((proname) => ({ proname, prosecdef: true, config: '{"search_path=\\"\\""}', provolatile: "s" }))
    )
  })

  it("buscar_cliente_por_rtn sigue disponible para la versión anterior de la aplicación", async () => {
    const hallado = await fila(e.vStore.authId, "select public.buscar_cliente_por_rtn($1, $2) as r", ["08011999000022", e.gira])

    expect(hallado.estado).toBe("encontrado")
    expect(hallado.cliente.id).toBe(e.conRtn)
  })
})
