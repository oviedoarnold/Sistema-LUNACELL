/*
  0067 contra PostgreSQL de verdad: el porcentaje adicional de tarjeta y enlace se
  cobra solo en las ubicaciones que el administrador decide. La base calcula y valida
  el cargo según dónde se recibe el dinero: la venta, el pedido, el abono y la venta
  sin conexión. Lo ya cobrado conserva su cargo.

  Lo que la 0067 hace sobre una base con operaciones está en
  cargo-por-ubicacion-migracion.test.mjs.
*/

import { randomUUID } from "node:crypto"
import { describe, it, expect, beforeAll, afterAll } from "vitest"

import { levantarBase, consultarComo, filaComo } from "./arnes.mjs"
import { crearEmpresa, crearVendedor } from "./fixtures.mjs"
import { escenarioSinConexion, existencia, fallo, ventaSinConexion } from "./escenario-sin-conexion.mjs"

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

/*
  Camión 01 (vende, cobra el porcentaje), Camión 02 y la Tienda, con cargadores a 100
  en el Camión 01 y en la Tienda. Cobrar abonos es de quien tiene el historial.
*/
async function escenario() {
  const e = await escenarioSinConexion(db, { enCamion1: 100 })

  await db.query(
    "insert into inventario_ubicacion (empresa_id, ubicacion_id, producto_id, cantidad) values ($1, $2, $3, 100)",
    [e.empresa, e.tienda, e.cargador.id]
  )
  await db.query(
    "insert into permisos_usuario (usuario_id, empresa_id, seccion) values ($1, $2, 'sales-history') on conflict do nothing",
    [e.vendedor.usuario, e.empresa]
  )

  const enTienda = await crearVendedor(db, { empresa: e.empresa, ubicacion: e.tienda, permisos: ["pos", "sales-history"] })
  const conUbicaciones = await crearVendedor(db, { empresa: e.empresa, ubicacion: e.camion1, permisos: ["locations"] })
  const contador = await crearVendedor(db, { empresa: e.empresa, permisos: ["settings", "sales-history"] })

  await db.query("update usuarios set rol = 'contador' where id = $1", [contador.usuario])

  return { ...e, enTienda, conUbicaciones, contador }
}

// Como lo calcula el POS: en centavos y puntos básicos, sin decimales binarios.
const cargoDe = (monto, tasa) => Math.round((Math.round(monto * 100) * Math.round(tasa * 100)) / 10000) / 100

const efectivo = (monto) => ({ medio: "efectivo", monto, referencia: "" })
const conTasa = (medio, monto, tasa = 1.7) => ({ medio, monto, referencia: "", tasa, cargo: cargoDe(monto, tasa) })

// Diez cargadores sin ISV: 1,000.
const vender = (quien, e, cobros, { cantidad = 10, forma = "contado", clave = randomUUID() } = {}) =>
  unaFila(
    quien.authId,
    `select public.registrar_venta_con_medios(
       p_items => $1::jsonb, p_forma_pago => $2, p_cobros => $3::jsonb, p_cliente_id => $4,
       p_fecha_vencimiento => $5, p_clave_idempotencia => $6, p_con_isv => false) as r`,
    [
      JSON.stringify([{ producto_id: e.cargador.id, cantidad }]),
      forma,
      JSON.stringify(cobros),
      forma === "credito" ? e.clienteId : null,
      forma === "credito" ? "2030-01-01" : null,
      clave,
    ]
  )

const abonar = (quien, e, monto, cobros) =>
  unaFila(
    quien.authId,
    `select public.registrar_abono_de_cuenta(p_cliente_id => $1, p_monto => $2, p_cobros => $3::jsonb, p_clave_idempotencia => $4) as r`,
    [e.clienteId, monto, JSON.stringify(cobros), randomUUID()]
  )

const configurar = (quien, ubicacion, cobra) =>
  unaFila(quien.authId, "select public.configurar_cargo_de_ubicacion($1, $2) as r", [ubicacion, cobra])

const cobraCargo = async (ubicacion) =>
  (await db.query("select cobra_cargo from ubicaciones where id = $1", [ubicacion])).rows[0].cobra_cargo

const laVenta = async (id) =>
  (
    await db.query(
      "select total::float8 as total, cargo_por_medio::float8 as cargo, tasa_cargo::float8 as tasa from ventas where id = $1",
      [id]
    )
  ).rows[0]

const cobrosDe = async (columna, id) =>
  (
    await db.query(
      `select medio, monto::float8 as monto, cargo::float8 as cargo, tasa_cargo::float8 as tasa
         from cobros_por_medio where ${columna} = $1 order by medio, monto`,
      [id]
    )
  ).rows

const contar = async (tabla, donde, valores) =>
  (await db.query(`select count(*)::int as n from ${tabla} where ${donde}`, valores)).rows[0].n

const correlativos = async (empresa) =>
  (await db.query("select proximo_correlativo_factura as f, proximo_correlativo_interno as i from empresas where id = $1", [empresa])).rows[0]

const historial = async (ubicacion) =>
  (
    await db.query(
      `select cobraba, cobra, cambiado_por, cambiado_por_nombre as nombre
         from cambios_de_cargo_por_ubicacion where ubicacion_id = $1 order by id`,
      [ubicacion]
    )
  ).rows

describe("la marca de cada ubicación", () => {
  it("nace activada en todas las ubicaciones, también en las nuevas", async () => {
    const e = await escenario()
    const nueva = (
      await db.query("insert into ubicaciones (empresa_id, nombre, tipo) values ($1, 'Bodega nueva', 'bodega') returning id", [e.empresa])
    ).rows[0].id

    for (const u of [e.camion1, e.camion2, e.tienda, nueva]) expect(await cobraCargo(u)).toBe(true)
  })

  it("el administrador la cambia, y queda en el historial quién, qué ubicación, antes y después", async () => {
    const e = await escenario()

    expect(await configurar(e.admin, e.tienda, false)).toEqual({ ubicacion_id: e.tienda, cobraba: true, cobra: false })
    expect(await cobraCargo(e.tienda)).toBe(false)

    // Pedir el mismo valor no anota otro cambio.
    await configurar(e.admin, e.tienda, false)

    const nombre = (await db.query("select nombre from usuarios where id = $1", [e.admin.usuario])).rows[0].nombre

    expect(await historial(e.tienda)).toEqual([{ cobraba: true, cobra: false, cambiado_por: e.admin.usuario, nombre }])
  })

  it("el historial no se modifica ni se borra", async () => {
    const e = await escenario()

    await configurar(e.admin, e.tienda, false)

    await expect(db.query("update cambios_de_cargo_por_ubicacion set cobra = true where ubicacion_id = $1", [e.tienda])).rejects.toThrow(
      /no se modifica ni se borra/
    )
    await expect(db.query("delete from cambios_de_cargo_por_ubicacion where ubicacion_id = $1", [e.tienda])).rejects.toThrow(
      /no se modifica ni se borra/
    )
  })
})

describe("quién puede cambiarla", () => {
  it("un usuario con permiso de ubicaciones que no es administrador no la cambia ni por la función ni en la tabla", async () => {
    const e = await escenario()

    expect((await fallo(configurar(e.conUbicaciones, e.tienda, false))).code).toBe("42501")
    expect((await fallo(como(e.conUbicaciones.authId, "update ubicaciones set cobra_cargo = false where id = $1", [e.tienda]))).code).toBe(
      "42501"
    )
    expect(
      (
        await fallo(
          como(e.conUbicaciones.authId, "insert into ubicaciones (empresa_id, nombre, tipo, cobra_cargo) values ($1, 'Otra', 'tienda', false)", [
            e.empresa,
          ])
        )
      ).code
    ).toBe("42501")

    // Lo demás de la ubicación lo sigue editando como siempre.
    await como(e.conUbicaciones.authId, "update ubicaciones set nombre = 'Tienda centro' where id = $1", [e.tienda])

    expect(await cobraCargo(e.tienda)).toBe(true)
    expect(await historial(e.tienda)).toEqual([])
  })

  it("el contador y el vendedor tampoco, y ninguno lee el historial", async () => {
    const e = await escenario()

    await configurar(e.admin, e.tienda, false)

    for (const quien of [e.contador, e.vendedor]) {
      expect((await fallo(configurar(quien, e.tienda, true))).code).toBe("42501")
      expect((await como(quien.authId, "select * from cambios_de_cargo_por_ubicacion")).rows).toEqual([])
    }

    expect(await cobraCargo(e.tienda)).toBe(false)
  })

  it("otra empresa no ve ni cambia estas opciones", async () => {
    const e = await escenario()
    const otra = await crearEmpresa(db, "Otra empresa")

    await configurar(e.admin, e.tienda, false)

    const rechazo = await fallo(configurar(otra, e.tienda, true))

    expect(rechazo.code).toBe("42501")
    expect(rechazo.message).toMatch(/no existe en tu empresa/)
    expect((await como(otra.authId, "select * from cambios_de_cargo_por_ubicacion")).rows).toEqual([])
    expect((await como(otra.authId, "select cobra_cargo from ubicaciones where id = $1", [e.tienda])).rows).toEqual([])
    expect(await cobraCargo(e.tienda)).toBe(false)
  })
})

describe("la venta: la ubicación de la venta", () => {
  it("tienda desactivada: tarjeta, enlace y mixto sin cargo; el total es igual a lo cobrado", async () => {
    const e = await escenario()

    await configurar(e.admin, e.tienda, false)

    const tarjeta = await vender(e.enTienda, e, [conTasa("tarjeta", 1000, 0)])
    const enlace = await vender(e.enTienda, e, [conTasa("enlace", 1000, 0)])
    const mixto = await vender(e.enTienda, e, [efectivo(600), conTasa("tarjeta", 400, 0)])

    for (const v of [tarjeta, enlace, mixto]) expect(await laVenta(v.venta_id)).toEqual({ total: 1000, cargo: 0, tasa: 0 })

    expect(await cobrosDe("venta_id", mixto.venta_id)).toEqual([
      { medio: "efectivo", monto: 600, cargo: 0, tasa: 0 },
      { medio: "tarjeta", monto: 400, cargo: 0, tasa: 0 },
    ])
  })

  it("camión activado: el mismo cobro suma el 1.7 %", async () => {
    const e = await escenario()

    await configurar(e.admin, e.tienda, false)

    const v = await vender(e.vendedor, e, [conTasa("tarjeta", 1000)])

    expect(await laVenta(v.venta_id)).toEqual({ total: 1000, cargo: 17, tasa: 1.7 })
  })

  it("tienda desactivada que envía el 1.7 %: se rechaza con un mensaje claro, sin venta ni número gastado", async () => {
    const e = await escenario()

    await configurar(e.admin, e.tienda, false)

    const antes = { numeros: await correlativos(e.empresa), ventas: await contar("ventas", "empresa_id = $1", [e.empresa]) }
    const enTienda = await existencia(db, e.tienda, e.cargador.id)
    const rechazo = await fallo(vender(e.enTienda, e, [conTasa("tarjeta", 1000)]))

    expect(rechazo.code).toBe("LM007")
    expect(rechazo.message).toBe("En Tienda no se cobra porcentaje adicional por tarjeta. Revisa el total y vuelve a confirmar.")
    expect(await correlativos(e.empresa)).toEqual(antes.numeros)
    expect(await contar("ventas", "empresa_id = $1", [e.empresa])).toBe(antes.ventas)
    expect(await existencia(db, e.tienda, e.cargador.id)).toBe(enTienda)
  })

  it("camión activado que envía 0 %: se rechaza, como antes", async () => {
    const e = await escenario()

    expect((await fallo(vender(e.vendedor, e, [conTasa("tarjeta", 1000, 0)]))).code).toBe("LM007")
  })

  it("al volver a activarla, se cobra otra vez", async () => {
    const e = await escenario()

    await configurar(e.admin, e.tienda, false)
    await configurar(e.admin, e.tienda, true)

    const v = await vender(e.enTienda, e, [conTasa("enlace", 1000)])

    expect(await laVenta(v.venta_id)).toEqual({ total: 1000, cargo: 17, tasa: 1.7 })
    expect((await historial(e.tienda)).map((h) => [h.cobraba, h.cobra])).toEqual([
      [true, false],
      [false, true],
    ])
  })
})

describe("el abono: la ubicación de quien cobra", () => {
  // Una factura a crédito del camión y después una de la tienda, al mismo cliente.
  async function conDeudas() {
    const e = await escenario()
    const delCamion = await vender(e.vendedor, e, [], { forma: "credito", cantidad: 5 })
    const deLaTienda = await vender(e.enTienda, e, [], { forma: "credito", cantidad: 5 })

    await configurar(e.admin, e.tienda, false)

    return { e, delCamion, deLaTienda }
  }

  it("cobrado en la tienda: sin cargo; con el 1.7 % se rechaza", async () => {
    const { e } = await conDeudas()

    expect((await fallo(abonar(e.enTienda, e, 100, [conTasa("tarjeta", 100)]))).code).toBe("LM007")

    const pago = await abonar(e.enTienda, e, 100, [conTasa("tarjeta", 100, 0)])

    expect(await cobrosDe("pago_id", pago.pago_id)).toEqual([{ medio: "tarjeta", monto: 100, cargo: 0, tasa: 0 }])
  })

  it("cobrado en el camión: con el 1.7 %", async () => {
    const { e } = await conDeudas()
    const pago = await abonar(e.vendedor, e, 100, [conTasa("tarjeta", 100)])

    expect(await cobrosDe("pago_id", pago.pago_id)).toEqual([{ medio: "tarjeta", monto: 100, cargo: 1.7, tasa: 1.7 }])
  })

  it("por alguien sin ubicación: la de lo que cubre", async () => {
    const { e } = await conDeudas()

    // 300 cubren solo la factura del camión, la más antigua.
    expect((await fallo(abonar(e.admin, e, 300, [conTasa("tarjeta", 300, 0)]))).code).toBe("LM007")

    const pago = await abonar(e.admin, e, 300, [conTasa("tarjeta", 300)])

    expect(await cobrosDe("pago_id", pago.pago_id)).toEqual([{ medio: "tarjeta", monto: 300, cargo: 5.1, tasa: 1.7 }])

    // Lo que queda del camión (200) y una parte de la tienda: reglas distintas.
    const mixto = await fallo(abonar(e.admin, e, 400, [conTasa("tarjeta", 400)]))

    expect(mixto.code).toBe("LM008")
    expect(mixto.message).toMatch(/Regístralo por separado/)

    // En efectivo no importa la regla.
    expect((await abonar(e.admin, e, 400, [efectivo(400)])).pago_id).toBeTruthy()

    // Lo que queda es solo de la tienda: sin cargo.
    const deLaTienda = await abonar(e.admin, e, 100, [conTasa("enlace", 100, 0)])

    expect(await cobrosDe("pago_id", deLaTienda.pago_id)).toEqual([{ medio: "enlace", monto: 100, cargo: 0, tasa: 0 }])
  })

  it("un saldo inicial se cobra con la regla de su ubicación", async () => {
    const e = await escenario()

    await unaFila(e.admin.authId, "select public.registrar_saldo_inicial($1, $2, 500, '2025-12-31'::date, 'Libro', $3) as r", [
      e.clienteId,
      e.tienda,
      randomUUID(),
    ])
    await configurar(e.admin, e.tienda, false)

    expect((await fallo(abonar(e.admin, e, 200, [conTasa("tarjeta", 200)]))).code).toBe("LM007")

    const pago = await abonar(e.admin, e, 200, [conTasa("tarjeta", 200, 0)])

    expect(await cobrosDe("pago_id", pago.pago_id)).toEqual([{ medio: "tarjeta", monto: 200, cargo: 0, tasa: 0 }])
  })
})

describe("el pedido: la ubicación que lo entrega y cobra", () => {
  const entregar = (quien, e, destino, cobros) =>
    unaFila(
      quien.authId,
      `select public.entregar_pedido(p_destino => $1, p_cliente_id => $2, p_items => $3::jsonb, p_forma_pago => 'contado',
         p_cobros => $4::jsonb, p_con_isv => false, p_clave_idempotencia => $5) as r`,
      [destino, e.clienteId, JSON.stringify([{ producto_id: e.cargador.id, cantidad: 1 }]), JSON.stringify(cobros), randomUUID()]
    )

  it("cobrado en un camión y facturado en la tienda desactivada: conserva su cargo", async () => {
    const e = await escenario()

    await configurar(e.admin, e.tienda, false)

    const pedido = await entregar(e.vendedor, e, e.tienda, [conTasa("tarjeta", 100)])
    const factura = await unaFila(e.enTienda.authId, "select public.facturar_pedido($1) as r", [pedido.pedido_id])
    const ventaId = factura.venta_id

    expect(await laVenta(ventaId)).toEqual({ total: 100, cargo: 1.7, tasa: 1.7 })
    expect(await cobrosDe("pedido_id", pedido.pedido_id)).toEqual([{ medio: "tarjeta", monto: 100, cargo: 1.7, tasa: 1.7 }])
  })

  it("entregado y cobrado desde la tienda desactivada: sin cargo; con el 1.7 % se rechaza", async () => {
    const e = await escenario()

    await configurar(e.admin, e.tienda, false)

    expect((await fallo(entregar(e.enTienda, e, e.camion1, [conTasa("tarjeta", 100)]))).code).toBe("LM007")

    const pedido = await entregar(e.enTienda, e, e.camion1, [conTasa("tarjeta", 100, 0)])

    expect(await cobrosDe("pedido_id", pedido.pedido_id)).toEqual([{ medio: "tarjeta", monto: 100, cargo: 0, tasa: 0 }])
  })
})

describe("la venta sin conexión: la regla que regía en su fecha", () => {
  const PARAMETROS = `
    p_clave_idempotencia => $1, p_usuario_auth => $2, p_ubicacion_id => $3,
    p_dispositivo => $4, p_numero_provisional => $5, p_registrada_en => $6,
    p_reloj_dispositivo => $7, p_tasa_isv => $8, p_renglones => $9::jsonb,
    p_total_cobrado => $10, p_forma_pago => $11, p_cobros => $12::jsonb`

  const sincronizar = (e, v, cobros) =>
    unaFila(e.vendedor.authId, `select public.sincronizar_venta_con_medios(${PARAMETROS}) as r`, [
      v.clave_idempotencia, v.usuario_auth, v.ubicacion_id, v.dispositivo, v.numero_provisional, v.registrada_en,
      v.reloj_dispositivo, v.tasa_isv, JSON.stringify(v.renglones), v.total_cobrado, v.forma_pago, JSON.stringify(cobros),
    ])

  // Diez cargadores sin ISV: 1,000. Sin `despues`, la venta es de cinco minutos antes.
  const delTelefono = (e, { despues = false } = {}) => {
    const ahora = new Date(Date.now() + 30000).toISOString()

    return ventaSinConexion(e, {
      tasa_isv: 0,
      renglones: [{ producto_id: e.cargador.id, codigo: e.cargador.codigo, nombre: e.cargador.nombre, cantidad: 10, precio_unitario: 100 }],
      ...(despues ? { registrada_en: ahora, reloj_dispositivo: ahora } : {}),
    })
  }

  it("hecha con el 1.7 % antes de apagar el camión y sincronizada después: se registra con su cargo", async () => {
    const e = await escenario()
    const venta = delTelefono(e)

    await configurar(e.admin, e.camion1, false)

    const r = await sincronizar(e, venta, [conTasa("tarjeta", 1000)])

    expect(r.estado).toBe("registrada")
    expect(await laVenta(r.venta_id)).toEqual({ total: 1000, cargo: 17, tasa: 1.7 })
  })

  it("hecha después de apagarlo: sin cargo se registra; con el 1.7 % va a conciliación con lo cobrado", async () => {
    const e = await escenario()

    await configurar(e.admin, e.camion1, false)

    const sinCargo = await sincronizar(e, delTelefono(e, { despues: true }), [conTasa("tarjeta", 1000, 0)])

    expect(sinCargo.estado).toBe("registrada")
    expect(await laVenta(sinCargo.venta_id)).toEqual({ total: 1000, cargo: 0, tasa: 0 })

    const conCargo = await sincronizar(e, delTelefono(e, { despues: true }), [conTasa("tarjeta", 1000)])

    expect(conCargo.estado).toBe("en_conciliacion")
    expect(conCargo.detalle).toBe("Tarjeta se cobró con 1.7 %, y en la fecha de la venta Camión 01 no cobraba porcentaje adicional")
  })
})

describe("lo ya cobrado conserva su cargo", () => {
  it("al anular una venta con cargo después de apagar el interruptor, se devuelve el cargo que se cobró", async () => {
    const e = await escenario()
    const venta = await vender(e.vendedor, e, [conTasa("tarjeta", 1000)])

    await configurar(e.admin, e.camion1, false)
    await unaFila(e.admin.authId, "select public.anular_venta($1, 'Se equivocó de producto', 'reembolso_pendiente', $2) as r", [
      venta.venta_id,
      randomUUID(),
    ])

    const { rows } = await db.query("select total::float8 as total, cargo_a_devolver::float8 as cargo from anulaciones_venta where venta_id = $1", [
      venta.venta_id,
    ])

    expect(rows[0]).toEqual({ total: 1000, cargo: 17 })
    expect(await laVenta(venta.venta_id)).toEqual({ total: 1000, cargo: 17, tasa: 1.7 })
  })

  it("al devolver toda una venta con cargo después de apagar el interruptor, el cargo vuelve como se cobró", async () => {
    const e = await escenario()
    const venta = await vender(e.vendedor, e, [conTasa("tarjeta", 1000)])

    await configurar(e.admin, e.camion1, false)
    await unaFila(e.admin.authId, "select public.registrar_devolucion_de_venta($1, 'Lo devolvió', $2::jsonb, $3, $4) as r", [
      venta.venta_id,
      JSON.stringify([{ producto_id: e.cargador.id, cantidad: 10, condicion: "buen_estado" }]),
      e.camion1,
      randomUUID(),
    ])

    const { rows } = await db.query("select valor::float8 as valor, cargo::float8 as cargo from devoluciones_de_venta where venta_id = $1", [
      venta.venta_id,
    ])

    expect(rows).toEqual([{ valor: 1000, cargo: 17 }])
    expect(await cobrosDe("venta_id", venta.venta_id)).toEqual([{ medio: "tarjeta", monto: 1000, cargo: 17, tasa: 1.7 }])
  })
})
