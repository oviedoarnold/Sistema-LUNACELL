/*
  Clientes por ubicación (0059): cada ubicación ve y gestiona su cartera, lo decide la
  base y reasignar a un usuario no traslada nada.

  Escenario: Camión 01 (la ruta del caso real), Camión 02 (entrega pedidos) y la
  Tienda. «Camión 1» es el vendedor de la ruta que después pasa a la Tienda.
*/

import { randomUUID } from "node:crypto"
import { describe, it, expect, beforeAll } from "vitest"

import { usarBaseDePrueba, falla, num } from "./ayudantes.mjs"
import { escenarioSinConexion, ventaSinConexion, sincronizar, conciliar } from "./escenario-sin-conexion.mjs"
import { asociarCliente, crearEmpresa, crearVendedor } from "./fixtures.mjs"

let db
const { como, fila } = usarBaseDePrueba((base) => {
  db = base.admin
})

const e = {}
const PERMISOS = ["pos", "clients", "quotes", "sales-history"]

const filas = async (consulta, valores) => (await db.query(consulta, valores)).rows
const cuantos = async (authId, consulta, valores) => (await como(authId, consulta, valores)).rowCount

const crear = (quien, nombre, rtn = "", ubicacion = null) =>
  fila(quien.authId, "select public.crear_cliente($1, $2, '', '', '', $3) as r", [nombre, rtn, ubicacion]).then((c) => c.id)

const buscar = (quien, rtn, destino = null) => fila(quien.authId, "select public.buscar_cliente_por_rtn($1, $2) as r", [rtn, destino])

const cartera = (cliente) =>
  filas("select ubicacion_id, origen, activa from clientes_ubicaciones where cliente_id = $1 order by creado_en, ubicacion_id", [cliente])

const vender = (quien, cliente, cantidad = 1) =>
  fila(
    quien.authId,
    `select public.registrar_venta_con_medios(p_items => $1::jsonb, p_forma_pago => 'contado', p_cobros => $2::jsonb,
       p_cliente_id => $3, p_clave_idempotencia => $4) as r`,
    [JSON.stringify([{ producto_id: e.cargador.id, cantidad }]), JSON.stringify([{ medio: "efectivo", monto: 115 * cantidad }]), cliente, randomUUID()]
  )

const cotizar = (quien, cliente = null, ubicacion = null) =>
  fila(
    quien.authId,
    `insert into cotizaciones (empresa_id, usuario_id, numero, correlativo, total, cliente_id, ubicacion_id)
     values ($1, $2, $3, $4, 100, $5, $6) returning id as r`,
    [e.empresa, quien.usuario, `COT-${randomUUID().slice(0, 8)}`, Math.floor(Math.random() * 1e9), cliente, ubicacion]
  )

const ve = async (quien, tabla, id) => (await cuantos(quien.authId, `select 1 from ${tabla} where id = $1`, [id])) === 1

beforeAll(async () => {
  Object.assign(e, await escenarioSinConexion(db, { enCamion1: 100 }))

  await db.query("insert into inventario_ubicacion (empresa_id, ubicacion_id, producto_id, cantidad) values ($1, $2, $3, 50)", [e.empresa, e.tienda, e.cargador.id])

  for (const seccion of ["clients", "quotes", "sales-history"]) {
    await db.query("insert into permisos_usuario (usuario_id, empresa_id, seccion) values ($1, $2, $3)", [e.vendedor.usuario, e.empresa, seccion])
  }

  e.camion1Vendedor = e.vendedor
  e.ruta2 = await crearVendedor(db, { empresa: e.empresa, ubicacion: e.camion1, permisos: PERMISOS })
  e.tiendaVendedor = await crearVendedor(db, { empresa: e.empresa, ubicacion: e.tienda, permisos: PERMISOS })
  e.entregador = await crearVendedor(db, { empresa: e.empresa, ubicacion: e.camion2, permisos: ["pos"] })
  e.contador = await crearVendedor(db, { empresa: e.empresa, ubicacion: e.tienda, permisos: ["sales-history", "clients"] })
  await db.query("update usuarios set rol = 'contador' where id = $1", [e.contador.usuario])
  await db.query("update usuarios set ubicacion_id = $2 where id = $1", [e.admin.usuario, e.tienda])
}, 180000)

describe("la cartera de cada ubicación (0059)", () => {
  it("el cliente nuevo queda en la cartera de quien lo registra: su compañero lo ve, la otra ubicación ni por su id", async () => {
    const a = await crear(e.camion1Vendedor, "Cliente de la ruta", "0801199900011")

    expect(await cartera(a)).toEqual([{ ubicacion_id: e.camion1, origen: "alta", activa: true }])
    expect(await ve(e.ruta2, "clientes", a)).toBe(true)
    expect(await ve(e.tiendaVendedor, "clientes", a)).toBe(false)
    expect(await ve(e.admin, "clientes", a)).toBe(true)
    expect(await fila(e.tiendaVendedor.authId, "select public.cliente_en_mi_cartera($1) as r", [a])).toBe(false)

    const bitacora = await filas("select accion, usuario_id, ubicacion_id from cambios_de_cartera where cliente_id = $1", [a])
    expect(bitacora).toEqual([{ accion: "alta", usuario_id: e.camion1Vendedor.usuario, ubicacion_id: e.camion1 }])
  })

  it("por API, otra ubicación no inserta, no cambia, no ve ni guarda precios especiales del cliente ajeno", async () => {
    const a = await crear(e.ruta2, "Cliente con precio", "0801199900022")
    await fila(e.admin.authId, "select public.guardar_precios_especiales($1, null, $2::jsonb) as r", [a, JSON.stringify([{ producto_id: e.cargador.id, precio: 90 }])])
    await fila(e.ruta2.authId, "select public.guardar_precios_especiales($1, $2, $3::jsonb) as r", [a, e.camion1, JSON.stringify([{ producto_id: e.cargador.id, precio: 85 }])])

    expect(await cuantos(e.tiendaVendedor.authId, "update clientes set nombre = 'Cambiado' where id = $1", [a])).toBe(0)
    expect((await filas("select nombre from clientes where id = $1", [a]))[0].nombre).toBe("Cliente con precio")
    expect((await falla(como(e.tiendaVendedor.authId, "insert into clientes (empresa_id, nombre) values ($1, 'Directo')", [e.empresa]))).code).toBe("42501")
    expect(await cuantos(e.tiendaVendedor.authId, "select 1 from precios_por_cliente where cliente_id = $1", [a])).toBe(0)
    expect(await cuantos(e.camion1Vendedor.authId, "select 1 from precios_por_cliente where cliente_id = $1", [a])).toBe(1)

    expect(await cuantos(e.tiendaVendedor.authId, "select 1 from precios_por_ubicacion where cliente_id = $1", [a])).toBe(0)
    expect(await cuantos(e.camion1Vendedor.authId, "select 1 from precios_por_ubicacion where cliente_id = $1", [a])).toBe(1)

    for (const [ubicacion] of [[e.tienda], [e.camion1]]) {
      const guardar = falla(fila(e.tiendaVendedor.authId, "select public.guardar_precios_especiales($1, $2, '[]'::jsonb) as r", [a, ubicacion]))
      expect((await guardar).code).toBe("42501")
    }
    expect((await falla(fila(e.tiendaVendedor.authId, "select public.guardar_precios_de_cliente($1, '[]'::jsonb) as r", [a]))).code).toBe("42501")
    expect(num((await filas("select precio from precios_por_cliente where cliente_id = $1", [a]))[0].precio)).toBe(90)
    expect(num((await filas("select precio from precios_por_ubicacion where cliente_id = $1", [a]))[0].precio)).toBe(85)

    const visibles = await como(e.tiendaVendedor.authId, "select distinct ubicacion_id from clientes_ubicaciones")
    expect(visibles.rows.map((r) => r.ubicacion_id)).toEqual([e.tienda].slice(0, visibles.rowCount))
    expect((await falla(como(e.tiendaVendedor.authId, "insert into clientes_ubicaciones (empresa_id, cliente_id, ubicacion_id, origen) values ($1, $2, $3, 'admin')", [e.empresa, a, e.tienda]))).code).toBe("42501")
  })

  it("una venta con un cliente ajeno se rechaza y no crea cartera; la del administrador lo asocia", async () => {
    const a = await crear(e.ruta2, "Cliente solo de la ruta")

    expect((await falla(vender(e.tiendaVendedor, a))).code).toBe("LV004")
    expect(await cartera(a)).toHaveLength(1)

    const venta = await vender(e.admin, a)
    expect(venta.venta_id).toBeTruthy()
    expect((await cartera(a)).map((c) => [c.ubicacion_id, c.origen])).toEqual([
      [e.camion1, "alta"],
      [e.tienda, "venta_admin"],
    ])
  })

  it("Camión 1 pasa de la ruta a la Tienda: deja de ver la cartera de la ruta y sus operaciones se quedan allí", async () => {
    const a = await crear(e.camion1Vendedor, "Cliente histórico de la ruta", "0801199900033")
    const venta = await vender(e.camion1Vendedor, a)
    const cotizacion = await cotizar(e.camion1Vendedor, a)

    await db.query("update usuarios set ubicacion_id = $2 where id = $1", [e.camion1Vendedor.usuario, e.tienda])

    try {
      expect(await ve(e.camion1Vendedor, "clientes", a)).toBe(false)
      expect(await ve(e.camion1Vendedor, "cotizaciones", cotizacion)).toBe(false)
      expect(await ve(e.camion1Vendedor, "ventas", venta.venta_id)).toBe(false)
      expect(await cartera(a)).toEqual([{ ubicacion_id: e.camion1, origen: "alta", activa: true }])
      expect((await filas("select ubicacion_id from ventas where id = $1", [venta.venta_id]))[0].ubicacion_id).toBe(e.camion1)
      expect((await filas("select ubicacion_id from cotizaciones where id = $1", [cotizacion]))[0].ubicacion_id).toBe(e.camion1)

      // Quien sigue en la ruta conserva la cartera, la factura y la cotización.
      expect(await ve(e.ruta2, "clientes", a)).toBe(true)
      expect(await ve(e.ruta2, "cotizaciones", cotizacion)).toBe(true)
      expect(await ve(e.ruta2, "ventas", venta.venta_id)).toBe(true)

      // En la Tienda solo ve la cartera de la Tienda.
      const suyos = await como(e.camion1Vendedor.authId, "select id from clientes")
      for (const { id } of suyos.rows) {
        expect(await fila(e.tiendaVendedor.authId, "select public.cliente_en_mi_cartera($1) as r", [id])).toBe(true)
      }
    } finally {
      await db.query("update usuarios set ubicacion_id = $2 where id = $1", [e.camion1Vendedor.usuario, e.camion1])
    }
  })
})

describe("clientes de otra ubicación por RTN exacto", () => {
  it("vincula sin duplicar, sin coincidencias parciales, y anota cada búsqueda sin guardar el RTN", async () => {
    const c = await crear(e.ruta2, "Cliente compartido", "0801-1990-00044")

    expect((await falla(buscar(e.tiendaVendedor, "08011990"))).code).toBe("CU001")
    expect((await buscar(e.tiendaVendedor, "0801199099999")).estado).toBe("no_encontrado")

    const vinculado = await buscar(e.tiendaVendedor, "0801199000044")
    expect(vinculado.estado).toBe("vinculado")
    expect(vinculado.cliente.id).toBe(c)
    expect((await buscar(e.tiendaVendedor, "0801 1990 00044")).estado).toBe("ya_en_cartera")
    expect((await cartera(c)).map((x) => [x.ubicacion_id, x.origen])).toEqual([
      [e.camion1, "alta"],
      [e.tienda, "rtn"],
    ])
    expect(await ve(e.tiendaVendedor, "clientes", c)).toBe(true)
    expect(await filas("select count(*)::int as n from clientes where rtn = '0801-1990-00044'")).toEqual([{ n: 1 }])

    const bitacora = await filas(
      "select accion, motivo from cambios_de_cartera where usuario_id = $1 and accion <> 'alta' order by id",
      [e.tiendaVendedor.usuario]
    )
    expect(bitacora.slice(-2)).toEqual([
      { accion: "busqueda_sin_resultado", motivo: "" },
      { accion: "vinculacion_rtn", motivo: "" },
    ])
    expect(JSON.stringify(await filas("select * from cambios_de_cartera"))).not.toContain("0801199099999")
  })

  it("RTN repetido, ambiguo o ausente: no vincula; el vendedor no duplica un RTN existente", async () => {
    await crear(e.admin, "Duplicado uno", "0801199900055", e.camion2)
    await crear(e.admin, "Duplicado dos", "0801-1999-00055", e.camion2)
    const sinRtn = await crear(e.admin, "Sin RTN", "", e.camion2)

    expect((await buscar(e.tiendaVendedor, "0801199900055")).estado).toBe("ambiguo")
    expect((await falla(buscar(e.tiendaVendedor, ""))).code).toBe("CU001")
    expect(await ve(e.tiendaVendedor, "clientes", sinRtn)).toBe(false)
    expect((await falla(crear(e.tiendaVendedor, "Otro", "08011999-00055"))).code).toBe("CU003")

    // El administrador lo asigna.
    await fila(e.admin.authId, "select public.asociar_cliente_a_ubicacion($1, $2) as r", [sinRtn, e.tienda])
    expect(await ve(e.tiendaVendedor, "clientes", sinRtn)).toBe(true)
    expect((await falla(fila(e.tiendaVendedor.authId, "select public.asociar_cliente_a_ubicacion($1, $2) as r", [sinRtn, e.camion1]))).code).toBe("42501")
  })

  it("limita las búsquedas por hora para que no sirvan para recorrer la cartera ajena", async () => {
    const curioso = await crearVendedor(db, { empresa: e.empresa, ubicacion: e.tienda, permisos: ["pos"] })
    await db.query(
      `insert into cambios_de_cartera (empresa_id, accion, usuario_id)
       select $1, 'busqueda_sin_resultado', $2 from generate_series(1, 30)`,
      [e.empresa, curioso.usuario]
    )

    expect((await falla(buscar(curioso, "0801199000044"))).code).toBe("CU004")
  })
})

describe("pedidos interubicación", () => {
  it("el origen identifica al cliente del destino con los precios del destino, sin cartera nueva; el pedido conserva el precio", async () => {
    const p = await crear(e.ruta2, "Cliente del pedido", "0801199900066")
    const especiales = (ubicacion, precios) =>
      fila(e.admin.authId, "select public.guardar_precios_especiales($1, $2, $3::jsonb) as r", [p, ubicacion, JSON.stringify(precios)])

    // El ejemplo del propietario: general 90, el destino (Camión 01) 85 y el origen (Camión 02) 88.
    await asociarCliente(db, { empresa: e.empresa, clienteId: p, ubicacion: e.camion2 })
    await especiales(null, [{ producto_id: e.cargador.id, precio: 90 }, { producto_id: e.cubo.id, precio: 45 }])
    await especiales(e.camion1, [{ producto_id: e.cargador.id, precio: 85 }])
    await especiales(e.camion2, [{ producto_id: e.cargador.id, precio: 88 }])

    const carteraAntes = await cartera(p)

    const hallado = await buscar(e.entregador, "0801199900066", e.camion1)
    expect(hallado.estado).toBe("encontrado")
    expect(hallado.cliente).toEqual({ id: p, nombre: "Cliente del pedido", rtn: "0801199900066" })
    // Solo los precios que valen en el destino: ni el del origen ni la lista de otra ubicación.
    expect(Object.fromEntries(Object.entries(hallado.precios).map(([k, v]) => [k, num(v)]))).toEqual({ [e.cargador.id]: 85, [e.cubo.id]: 45 })
    // El origen sigue sin ver la lista del destino: solo la de su propia ubicación.
    expect(await cuantos(e.entregador.authId, "select 1 from precios_por_ubicacion where cliente_id = $1 and ubicacion_id = $2", [p, e.camion1])).toBe(0)

    const pedido = await fila(
      e.entregador.authId,
      `select public.entregar_pedido(p_destino => $1, p_cliente_id => $2, p_items => $3::jsonb, p_forma_pago => 'credito',
         p_cobros => '[]'::jsonb, p_fecha_vencimiento => '2030-01-01', p_clave_idempotencia => $4) as r`,
      [e.camion1, p, JSON.stringify([{ producto_id: e.cargador.id, cantidad: 1 }]), randomUUID()]
    )
    expect(num((await filas("select precio from pedido_detalle where pedido_id = $1", [pedido.pedido_id]))[0].precio)).toBe(85)

    // Cambiar el precio después no toca el pedido ni su factura.
    await especiales(e.camion1, [{ producto_id: e.cargador.id, precio: 70 }])
    expect(num((await filas("select precio from pedido_detalle where pedido_id = $1", [pedido.pedido_id]))[0].precio)).toBe(85)

    const factura = await fila(e.ruta2.authId, "select public.facturar_pedido($1) as r", [pedido.pedido_id])
    const venta = (await filas("select cliente_id, ubicacion_id, usuario_nombre from ventas where id = $1", [factura.venta_id]))[0]
    expect(venta).toEqual({ cliente_id: p, ubicacion_id: e.camion1, usuario_nombre: (await filas("select nombre from usuarios where id = $1", [e.ruta2.usuario]))[0].nombre })
    expect(num((await filas("select precio from detalle_venta where venta_id = $1", [factura.venta_id]))[0].precio)).toBe(85)
    // Ni buscar, ni entregar, ni facturar cambian la cartera.
    expect(await cartera(p)).toEqual(carteraAntes)
  })

  it("un cliente que no es de la cartera del destino no se puede enviar", async () => {
    const deLaTienda = await crear(e.tiendaVendedor, "Cliente de la tienda")

    const error = await falla(
      fila(
        e.entregador.authId,
        `select public.entregar_pedido(p_destino => $1, p_cliente_id => $2, p_items => $3::jsonb, p_forma_pago => 'credito',
           p_cobros => '[]'::jsonb, p_fecha_vencimiento => '2030-01-01', p_clave_idempotencia => $4) as r`,
        [e.camion1, deLaTienda, JSON.stringify([{ producto_id: e.cargador.id, cantidad: 1 }]), randomUUID()]
      )
    )
    expect(error.code).toBe("PI004")
    expect((await buscar(e.entregador, "0801199900066", e.tienda)).estado).toBe("no_encontrado")
  })
})

describe("cotizaciones por ubicación", () => {
  it("la base pone la ubicación de quien cotiza; la otra ubicación no ve ni el encabezado ni el detalle", async () => {
    const q = await cotizar(e.ruta2, null, e.tienda)
    await db.query("insert into detalle_cotizacion (empresa_id, cotizacion_id, producto_id, nombre, cantidad, precio, subtotal) values ($1, $2, $3, 'Cargador', 1, 100, 100)", [e.empresa, q, e.cargador.id])

    expect((await filas("select ubicacion_id from cotizaciones where id = $1", [q]))[0].ubicacion_id).toBe(e.camion1)
    expect(await ve(e.tiendaVendedor, "cotizaciones", q)).toBe(false)
    expect(await cuantos(e.tiendaVendedor.authId, "select 1 from detalle_cotizacion where cotizacion_id = $1", [q])).toBe(0)
    expect(await cuantos(e.camion1Vendedor.authId, "select 1 from detalle_cotizacion where cotizacion_id = $1", [q])).toBe(1)
    expect((await falla(como(e.ruta2.authId, "update cotizaciones set ubicacion_id = $2 where id = $1", [q, e.tienda]))).code).toBe("42501")
    expect(await cuantos(e.tiendaVendedor.authId, "delete from cotizaciones where id = $1", [q])).toBe(0)
  })

  it("no se cotiza a un cliente de otra cartera", async () => {
    const deLaTienda = await crear(e.tiendaVendedor, "Cliente de la tienda 2")
    expect((await falla(cotizar(e.ruta2, deLaTienda))).code).toBe("CU002")
  })

  it("las anteriores quedan sin ubicación: las ven el administrador y el contador, y el administrador las asigna una vez", async () => {
    const antigua = (
      await filas("insert into cotizaciones (empresa_id, usuario_id, numero, correlativo, total) values ($1, $2, 'COT-ANTIGUA', 1, 10) returning id", [e.empresa, e.ruta2.usuario])
    )[0].id

    expect((await filas("select ubicacion_id from cotizaciones where id = $1", [antigua]))[0].ubicacion_id).toBeNull()
    expect(await ve(e.ruta2, "cotizaciones", antigua)).toBe(false)
    expect(await ve(e.admin, "cotizaciones", antigua)).toBe(true)
    expect(await ve(e.contador, "cotizaciones", antigua)).toBe(true)

    expect(await cuantos(e.admin.authId, "update cotizaciones set ubicacion_id = $2 where id = $1", [antigua, e.camion1])).toBe(1)
    expect(await ve(e.ruta2, "cotizaciones", antigua)).toBe(true)
    expect((await falla(como(e.admin.authId, "update cotizaciones set ubicacion_id = $2 where id = $1", [antigua, e.tienda]))).code).toBe("42501")
  })
})

describe("roles y empresas", () => {
  it("el contador ve todos los clientes y no registra ni busca", async () => {
    const total = (await filas("select count(*)::int as n from clientes where empresa_id = $1", [e.empresa]))[0].n
    expect(await cuantos(e.contador.authId, "select 1 from clientes")).toBe(total)
    expect((await falla(crear(e.contador, "No"))).code).toBe("42501")
    expect((await falla(buscar(e.contador, "0801199900066"))).code).toBe("42501")
  })

  it("otra empresa no ve nada: ni por id, ni por RTN, ni puede asignar", async () => {
    const otra = await crearEmpresa(db, "Otra empresa")
    const ajeno = (await filas("select id from clientes where rtn = '0801199900066'"))[0].id

    expect(await ve(otra, "clientes", ajeno)).toBe(false)
    expect(await cuantos(otra.authId, "select 1 from clientes_ubicaciones")).toBe(0)
    expect((await falla(fila(otra.authId, "select public.asociar_cliente_a_ubicacion($1, $2) as r", [ajeno, e.tienda]))).code).toBe("42501")
  })
})

describe("emisor, ventas sin conexión y saldos iniciales", () => {
  it("la factura guarda el nombre del emisor y no cambia si después le cambian el nombre", async () => {
    const venta = await vender(e.camion1Vendedor, null)
    const antes = (await filas("select nombre from usuarios where id = $1", [e.camion1Vendedor.usuario]))[0].nombre

    await db.query("update usuarios set nombre = 'Nombre nuevo' where id = $1", [e.camion1Vendedor.usuario])

    try {
      expect((await filas("select usuario_nombre from ventas where id = $1", [venta.venta_id]))[0].usuario_nombre).toBe(antes)
    } finally {
      await db.query("update usuarios set nombre = $2 where id = $1", [e.camion1Vendedor.usuario, antes])
    }
  })

  it("una venta pendiente con un cliente que ya no es de su cartera pasa a conciliación sin crear cartera; el administrador decide", async () => {
    const legitimo = await crear(e.ruta2, "Cliente legítimo")
    const ajeno = await crear(e.tiendaVendedor, "Cliente de caché vieja")

    const buena = await sincronizar(db, e.camion1Vendedor.authId, ventaSinConexion(e, { cliente_id: legitimo, nombre_cliente: "Cliente legítimo" }))
    expect(buena.estado).toBe("registrada")
    expect((await filas("select usuario_nombre is not null as tiene from ventas where id = $1", [buena.venta_id]))[0].tiene).toBe(true)

    const mala = await sincronizar(db, e.camion1Vendedor.authId, ventaSinConexion(e, { cliente_id: ajeno, nombre_cliente: "Cliente de caché vieja" }))
    expect(mala.estado).toBe("en_conciliacion")
    expect(mala.motivo).toBe("cliente-invalido")
    expect((await cartera(ajeno)).map((x) => x.ubicacion_id)).toEqual([e.tienda])

    const aplicada = await conciliar(db, e.admin.authId, mala.conciliacion_id, "aplicar")
    expect(aplicada.venta_id ?? aplicada.estado).toBeTruthy()
    expect((await cartera(ajeno)).map((x) => [x.ubicacion_id, x.origen])).toEqual([
      [e.tienda, "alta"],
      [e.camion1, "venta_admin"],
    ])
  })

  it("un saldo inicial pone al cliente en la cartera de su ubicación, y con saldo no se le puede quitar de ella", async () => {
    const d = await crear(e.admin, "Cliente con saldo", "", e.tienda)

    await fila(e.admin.authId, "select public.registrar_saldo_inicial($1, $2, 500, '2025-12-31'::date, 'Libro', $3) as r", [d, e.camion2, randomUUID()])
    expect((await cartera(d)).map((x) => [x.ubicacion_id, x.origen])).toEqual([
      [e.tienda, "alta"],
      [e.camion2, "saldo_inicial"],
    ])
    expect(await ve(e.entregador, "clientes", d)).toBe(true)

    const quitar = (u) => fila(e.admin.authId, "select public.desasociar_cliente_de_ubicacion($1, $2, 'Reorganización') as r", [d, u])
    expect((await falla(quitar(e.camion2))).code).toBe("CU005")
    expect((await falla(fila(e.admin.authId, "select public.desasociar_cliente_de_ubicacion($1, $2, ' ') as r", [d, e.tienda]))).code).toBe("CU001")

    await quitar(e.tienda)
    expect(await ve(e.tiendaVendedor, "clientes", d)).toBe(false)
    expect((await cartera(d)).find((x) => x.ubicacion_id === e.tienda).activa).toBe(false)
    expect((await falla(db.query("delete from cambios_de_cartera where cliente_id = $1", [d]))).code).toBe("42501")

    // Volver a asignarlo lo reactiva, sin otra fila.
    await fila(e.admin.authId, "select public.asociar_cliente_a_ubicacion($1, $2) as r", [d, e.tienda])
    expect((await cartera(d)).filter((x) => x.ubicacion_id === e.tienda)).toEqual([{ ubicacion_id: e.tienda, origen: "admin", activa: true }])
  })

  it("el vendedor de la ubicación cobra el saldo y la caja lo nombra: la cartera no oculta obligaciones", async () => {
    const d = (await filas("select id from clientes where nombre = 'Cliente con saldo'"))[0].id

    const pago = await fila(
      e.entregador.authId,
      "select public.registrar_abono_de_cuenta($1, 100, $2::jsonb, $3) as r",
      [d, JSON.stringify([{ medio: "efectivo", monto: 100 }]), randomUUID()]
    ).catch((error) => error)

    // El entregador no tiene «sales-history»: no cobra. Con el permiso, sí.
    expect(pago.code).toBe("42501")
    await db.query("insert into permisos_usuario (usuario_id, empresa_id, seccion) values ($1, $2, 'sales-history')", [e.entregador.usuario, e.empresa])

    const cobro = await fila(e.entregador.authId, "select public.registrar_abono_de_cuenta($1, 100, $2::jsonb, $3) as r", [d, JSON.stringify([{ medio: "efectivo", monto: 100 }]), randomUUID()])
    expect(num(cobro.monto)).toBe(100)

    const caja = await fila(e.admin.authId, "select public.reporte_diario(null, $1) as r", [e.camion2])
    expect(num(caja.indicadores.abonos_total)).toBe(100)
  })
})
