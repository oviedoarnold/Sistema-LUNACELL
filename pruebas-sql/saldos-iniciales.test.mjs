/*
  0058 contra PostgreSQL de verdad: saldos iniciales de cuentas por cobrar.

  Registrar, corregir y anular (solo el administrador), cobrarlos con el motor de
  siempre (primero los saldos iniciales, después las facturas), los medios de pago y
  su porcentaje adicional, el alcance por ubicación, los candados, la versión anterior
  de la aplicación (LS010), anulaciones y devoluciones, y los reportes de caja.
*/

import { randomUUID } from "node:crypto"

import { describe, it, expect } from "vitest"

import { comoUsuario, enDosSesiones } from "./arnes.mjs"
import { usarBaseDePrueba, falla, num } from "./ayudantes.mjs"
import { crearEmpresa, crearCliente, crearFactura, crearVendedor } from "./fixtures.mjs"
import { escenarioSinConexion } from "./escenario-sin-conexion.mjs"

let base
let db

const { como, fila } = usarBaseDePrueba((b) => {
  base = b
  db = b.admin
})

const filas = async (consulta, valores) => (await db.query(consulta, valores)).rows
const CORTE = "2025-12-31"

const efectivo = (monto) => ({ medio: "efectivo", monto })
const transferencia = (monto, referencia = "TRF-9") => ({ medio: "transferencia", monto, referencia })
const tarjeta = (monto, cargo, referencia = "AUT-9") => ({ medio: "tarjeta", monto, cargo, referencia })
const enlace = (monto, cargo, referencia = "LNK-9") => ({ medio: "enlace", monto, cargo, referencia })

/*
  La empresa del escenario sin conexión (Camión 01, Camión 02 y Tienda), con un
  vendedor que cobra en cada camión, un contador con historial y un cliente.
*/
async function escenario() {
  const e = await escenarioSinConexion(db, { enCamion1: 100 })

  await db.query("update empresas set tasa_cargo_tarjeta = 1.7, tasa_cargo_enlace = 1.7 where id = $1", [e.empresa])
  await db.query("insert into permisos_usuario (usuario_id, empresa_id, seccion) values ($1, $2, 'sales-history')", [e.vendedor.usuario, e.empresa])

  const vendedor2 = await crearVendedor(db, { empresa: e.empresa, ubicacion: e.camion2, permisos: ["pos", "sales-history", "clients"] })
  const contador = await crearVendedor(db, { empresa: e.empresa, permisos: ["sales-history"] })

  await db.query("update usuarios set rol = 'contador' where id = $1", [contador.usuario])

  return { ...e, vendedor2, contador }
}

const registrar = (quien, e, { cliente = e.clienteId, ubicacion = e.camion1, monto = 1000, fecha = CORTE, referencia = "Libro 2, pág. 45", clave = randomUUID(), confirmar = false } = {}) =>
  fila(quien.authId, "select public.registrar_saldo_inicial($1, $2, $3, $4::date, $5, $6, $7) as r", [cliente, ubicacion, monto, fecha, referencia, clave, confirmar])

const corregir = (quien, saldo, monto, { motivo = "Error de transcripción", clave = randomUUID(), confirmar = false } = {}) =>
  fila(quien.authId, "select public.corregir_saldo_inicial($1, $2, $3, $4, $5) as r", [saldo, monto, motivo, clave, confirmar])

const anular = (quien, saldo, { motivo = "Registrado por error", clave = randomUUID() } = {}) =>
  fila(quien.authId, "select public.anular_saldo_inicial($1, $2, $3) as r", [saldo, motivo, clave])

// El cobro de la versión nueva.
const abonar = (quien, cliente, monto, cobros, clave = randomUUID()) =>
  fila(quien.authId, "select public.registrar_abono_de_cuenta($1, $2, $3::jsonb, $4) as r", [cliente, monto, JSON.stringify(cobros), clave])

// El cobro como lo manda la versión publicada antes de la 0058.
const cobrarComoAntes = (quien, cliente, monto, cobros, clave = randomUUID()) =>
  fila(quien.authId, "select public.registrar_pago_con_medios($1, $2, $3::jsonb, $4) as r", [cliente, monto, JSON.stringify(cobros), clave])

const venderACredito = (e, quien = e.vendedor, cantidad = 2) =>
  fila(
    quien.authId,
    `select public.registrar_venta_con_medios(p_items => $1::jsonb, p_forma_pago => 'credito', p_cobros => null,
       p_cliente_id => $2, p_fecha_vencimiento => '2030-01-01') as r`,
    [JSON.stringify([{ producto_id: e.cargador.id, cantidad }]), e.clienteId]
  )

// Una factura a crédito con el total exacto que pide el caso, en una ubicación.
async function factura(e, total, ubicacion = e.camion1, fecha = "2026-02-01T15:00:00Z") {
  const id = await crearFactura(db, { empresa: e.empresa, clienteId: e.clienteId, total, fecha, correlativo: 900000 + Math.floor(Math.random() * 99999) })

  await db.query("update ventas set ubicacion_id = $2 where id = $1", [id, ubicacion])

  return id
}

const pendienteDe = async (saldo) =>
  num(
    (
      await filas(
        `select s.monto - coalesce((select sum(a.monto) from abonos_saldo_inicial a where a.saldo_inicial_id = s.id), 0) as p
           from saldos_iniciales_cliente s where s.id = $1`,
        [saldo]
      )
    )[0].p
  )

const saldoDeFactura = async (venta) =>
  num((await filas("select v.total - coalesce((select sum(a.monto) from abonos a where a.venta_id = v.id), 0) as s from ventas v where v.id = $1", [venta]))[0].s)

const cobrosDelPago = (pago) =>
  filas("select medio, monto::float8 as monto, cargo::float8 as cargo, referencia, ubicacion_id from cobros_por_medio where pago_id = $1 order by medio, ubicacion_id", [pago])

// Lo que el registro de un saldo no debe tocar: ventas, facturas, correlativos, inventario, caja.
const fotoOperativa = async (empresa) => ({
  ventas: await filas("select * from ventas where empresa_id = $1 order by id", [empresa]),
  detalle: await filas("select d.* from detalle_venta d join ventas v on v.id = d.venta_id where v.empresa_id = $1 order by d.id", [empresa]),
  correlativos: await filas("select proximo_correlativo_factura, proximo_correlativo_interno, proximo_correlativo_cotizacion from empresas where id = $1", [empresa]),
  inventario: await filas("select * from inventario_ubicacion where empresa_id = $1 order by ubicacion_id, producto_id", [empresa]),
  movimientos: await filas("select * from movimientos_inventario where empresa_id = $1 order by id", [empresa]),
  pagos: await filas("select * from pagos where empresa_id = $1 order by id", [empresa]),
  abonos: await filas("select * from abonos where empresa_id = $1 order by id", [empresa]),
  cobros: await filas("select * from cobros_por_medio where empresa_id = $1 order by id", [empresa]),
})

const reportes = async (e) => ({
  diario: await fila(e.admin.authId, "select public.reporte_diario_de_caja() as r"),
  medios: await fila(e.admin.authId, "select public.reporte_medios_de_caja() as r"),
})

describe("registrar un saldo inicial", () => {
  it("un cliente sin facturas: queda vigente con lo registrado y no crea ventas, inventario ni caja", async () => {
    const e = await escenario()
    const antes = await fotoOperativa(e.empresa)
    const reportesAntes = await reportes(e)

    const r = await registrar(e.admin, e, { monto: 15000, referencia: "  Libro 2, pág. 45  " })

    expect(r).toMatchObject({
      cliente_id: e.clienteId,
      ubicacion_id: e.camion1,
      estado: "vigente",
      fecha_corte: CORTE,
      referencia: "Libro 2, pág. 45",
      registrado_por: e.admin.usuario,
      repetido: false,
    })
    expect([num(r.monto_original), num(r.monto), num(r.abonado), num(r.pendiente)]).toEqual([15000, 15000, 0, 15000])
    expect(r.clave_idempotencia).toBeUndefined()

    expect(await fotoOperativa(e.empresa)).toEqual(antes)
    expect(await reportes(e)).toEqual(reportesAntes)
  })

  it("la misma clave con los mismos datos devuelve el registro; con otros datos se rechaza", async () => {
    const e = await escenario()
    const clave = randomUUID()
    const primero = await registrar(e.admin, e, { clave })
    const otraVez = await registrar(e.admin, e, { clave })

    expect(otraVez).toMatchObject({ id: primero.id, repetido: true })
    expect((await falla(registrar(e.admin, e, { clave, monto: 999 }))).code).toBe("LS003")
    expect(await filas("select count(*)::int as n from saldos_iniciales_cliente where cliente_id = $1", [e.clienteId])).toEqual([{ n: 1 }])
  })

  it("uno vigente por cliente y ubicación; en otra ubicación se registra aparte", async () => {
    const e = await escenario()

    await registrar(e.admin, e)
    expect((await falla(registrar(e.admin, e, { monto: 50 }))).code).toBe("LS004")

    const otro = await registrar(e.admin, e, { ubicacion: e.camion2, monto: 300 })

    expect(otro.ubicacion_id).toBe(e.camion2)
  })

  it("rechaza montos, fechas, referencias y ubicaciones no válidos", async () => {
    const e = await escenario()
    const otra = await crearEmpresa(db, "Otra")
    const ajena = (await filas("insert into ubicaciones (empresa_id, nombre, tipo) values ($1, 'Ajena', 'tienda') returning id", [otra.empresa]))[0].id
    const manana = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10)

    await db.query("update ubicaciones set activa = false where id = $1", [e.tienda])

    for (const monto of [0, -5, 10.005, null, 10000000000]) {
      expect((await falla(registrar(e.admin, e, { monto }))).code).toBe("LS001")
    }

    expect((await falla(registrar(e.admin, e, { fecha: manana }))).code).toBe("LS001")
    expect((await falla(registrar(e.admin, e, { fecha: null }))).code).toBe("LS001")
    expect((await falla(registrar(e.admin, e, { referencia: "x".repeat(201) }))).code).toBe("LS001")
    expect((await falla(registrar(e.admin, e, { clave: "  " }))).code).toBe("LS001")
    expect((await falla(registrar(e.admin, e, { ubicacion: e.tienda }))).code).toBe("LS002")
    expect((await falla(registrar(e.admin, e, { ubicacion: ajena }))).code).toBe("LS002")

    const clienteAjeno = await crearCliente(db, otra.empresa)

    expect((await falla(registrar(e.admin, e, { cliente: clienteAjeno }))).code).toBe("42501")
    expect(await filas("select count(*)::int as n from saldos_iniciales_cliente where empresa_id = $1", [e.empresa])).toEqual([{ n: 0 }])
  })

  it("L 50,000.00 o más necesita la confirmación explícita", async () => {
    const e = await escenario()

    expect((await falla(registrar(e.admin, e, { monto: 50000 }))).code).toBe("LS006")
    expect(num((await registrar(e.admin, e, { monto: 50000, confirmar: true })).monto)).toBe(50000)
    expect(num((await registrar(e.admin, e, { ubicacion: e.camion2, monto: 49999.99 })).monto)).toBe(49999.99)
  })

  it("solo el administrador activo: ni vendedor con Clientes, ni contador, ni anónimo, ni inactivo, ni con contraseña por cambiar", async () => {
    const e = await escenario()

    expect((await falla(registrar(e.vendedor2, e))).code).toBe("42501")
    expect((await falla(registrar(e.contador, e))).code).toBe("42501")
    expect((await falla(registrar({ authId: null }, e))).code).toBe("42501")

    // Otro administrador, para que la empresa no se quede sin uno activo.
    const otro = await crearVendedor(db, { empresa: e.empresa })

    await db.query("update usuarios set rol = 'admin', debe_cambiar_contrasena = true where id = $1", [otro.usuario])
    expect((await falla(registrar(otro, e))).code).toBe("42501")

    await db.query("update usuarios set debe_cambiar_contrasena = false, activo = false where id = $1", [otro.usuario])
    expect((await falla(registrar(otro, e))).code).toBe("42501")

    expect(await filas("select count(*)::int as n from saldos_iniciales_cliente where empresa_id = $1", [e.empresa])).toEqual([{ n: 0 }])
  })

  it("nadie escribe las tablas directo, ni el administrador", async () => {
    const e = await escenario()
    const s = await registrar(e.admin, e)

    const intentos = [
      ["insert into saldos_iniciales_cliente (empresa_id, cliente_id, ubicacion_id, monto_original, monto, fecha_corte, clave_idempotencia, registrado_por, registrado_por_nombre) values ($1, $2, $3, 1, 1, '2025-01-01', 'x', $4, 'X')", [e.empresa, e.clienteId, e.camion2, e.admin.usuario]],
      ["update saldos_iniciales_cliente set monto = 1 where id = $1", [s.id]],
      ["delete from saldos_iniciales_cliente where id = $1", [s.id]],
      ["insert into abonos_saldo_inicial (empresa_id, saldo_inicial_id, pago_id, monto, saldo_anterior, saldo_posterior) values ($1, $2, $2, 1, 1, 0)", [e.empresa, s.id]],
      ["insert into cambios_saldo_inicial (empresa_id, saldo_inicial_id, tipo, monto_anterior, monto_nuevo, motivo, usuario_id, usuario_nombre, clave_idempotencia) values ($1, $2, 'anulacion', 1, 0, 'motivo', $3, 'X', 'y')", [e.empresa, s.id, e.admin.usuario]],
    ]

    for (const [sql, valores] of intentos) {
      expect((await falla(como(e.admin.authId, sql, valores))).code).toBe("42501")
    }

    expect(num((await filas("select monto from saldos_iniciales_cliente where id = $1", [s.id]))[0].monto)).toBe(1000)
  })

  it("los tres registros no se borran ni se vacían, y los abonos y cambios no se modifican, ni como dueño de la base", async () => {
    const e = await escenario()
    const s = await registrar(e.admin, e)

    await corregir(e.admin, s.id, 1200)
    await abonar(e.admin, e.clienteId, 100, [efectivo(100)])

    for (const sql of [
      "update saldos_iniciales_cliente set monto_original = 5 where id = $1",
      "update saldos_iniciales_cliente set referencia = 'otra' where id = $1",
      "delete from saldos_iniciales_cliente where id = $1",
      "update abonos_saldo_inicial set monto = 1 where saldo_inicial_id = $1",
      "delete from abonos_saldo_inicial where saldo_inicial_id = $1",
      "update cambios_saldo_inicial set motivo = 'otro motivo' where saldo_inicial_id = $1",
      "delete from cambios_saldo_inicial where saldo_inicial_id = $1",
    ]) {
      expect((await falla(db.query(sql, [s.id]))).code).toBe("42501")
    }

    for (const tabla of ["saldos_iniciales_cliente", "abonos_saldo_inicial", "cambios_saldo_inicial"]) {
      expect((await falla(db.query(`truncate ${tabla} cascade`))).code).toBe("42501")
    }

    // Ni un abono suelto que pase del saldo pendiente, aunque lo escriba el dueño.
    const pago = (await filas("select pago_id from abonos_saldo_inicial where saldo_inicial_id = $1", [s.id]))[0].pago_id

    expect((await falla(db.query("insert into abonos_saldo_inicial (empresa_id, saldo_inicial_id, pago_id, monto, saldo_anterior, saldo_posterior) values ($1, $2, $3, 5000, 5000, 0)", [e.empresa, s.id, pago]))).code).toBe("LC001")
    expect(await pendienteDe(s.id)).toBe(1100)
  })
})

describe("cobrar una cuenta con saldo inicial", () => {
  it("el ejemplo del propietario: 15,000 + 5,000, abono de 3,000, quedan 12,000 y 5,000", async () => {
    const e = await escenario()
    const s = await registrar(e.admin, e, { monto: 15000 })
    const venta = await factura(e, 5000)

    const pago = await abonar(e.admin, e.clienteId, 3000, [efectivo(3000)])

    expect([num(pago.saldo_anterior), num(pago.saldo_posterior), pago.repetido]).toEqual([20000, 17000, false])
    expect(pago.aplicaciones).toEqual([
      expect.objectContaining({
        tipo: "saldo_inicial", saldo_inicial_id: s.id, venta_id: null, numero_factura: "Saldo inicial", correlativo: null,
        monto_aplicado: 3000, saldo_anterior_factura: 15000, saldo_posterior_factura: 12000,
      }),
    ])
    expect(await pendienteDe(s.id)).toBe(12000)
    expect(await saldoDeFactura(venta)).toBe(5000)
    expect(await filas("select count(*)::int as n from abonos where pago_id = $1", [pago.pago_id])).toEqual([{ n: 0 }])
  })

  it("un pago cubre el saldo inicial y parte de una factura, en ese orden, sin aplicaciones repetidas", async () => {
    const e = await escenario()
    const s = await registrar(e.admin, e, { monto: 1000 })
    const vieja = await factura(e, 5000, e.camion1, "2020-01-01T00:00:00Z")

    const pago = await abonar(e.admin, e.clienteId, 2500, [efectivo(2500)])

    expect(pago.aplicaciones.map((a) => [a.tipo, a.monto_aplicado, a.saldo_posterior_factura])).toEqual([
      ["saldo_inicial", 1000, 0],
      ["factura", 1500, 3500],
    ])
    expect(await pendienteDe(s.id)).toBe(0)
    expect(await saldoDeFactura(vieja)).toBe(3500)
    expect(num((await filas("select sum(monto) as t from cobros_por_medio where pago_id = $1", [pago.pago_id]))[0].t)).toBe(2500)
  })

  it("la liquidación total deja todo en cero, la factura pagada y el saldo como historial", async () => {
    const e = await escenario()
    const s = await registrar(e.admin, e, { monto: 400 })
    const venta = await factura(e, 600)

    const pago = await abonar(e.admin, e.clienteId, 1000, [transferencia(1000)])

    expect(num(pago.saldo_posterior)).toBe(0)
    expect(await pendienteDe(s.id)).toBe(0)
    expect((await filas("select estado from ventas where id = $1", [venta]))[0].estado).toBe("pagada")
    expect((await filas("select estado from saldos_iniciales_cliente where id = $1", [s.id]))[0].estado).toBe("vigente")
    expect((await falla(abonar(e.admin, e.clienteId, 1, [efectivo(1)]))).code).toBe("LC002")
  })

  it("el sobrepago se rechaza entero y no deja nada", async () => {
    const e = await escenario()

    await registrar(e.admin, e, { monto: 500 })
    await factura(e, 100)

    expect((await falla(abonar(e.admin, e.clienteId, 600.01, [efectivo(600.01)]))).code).toBe("LC001")
    expect(await filas("select count(*)::int as n from pagos where cliente_id = $1", [e.clienteId])).toEqual([{ n: 0 }])
    expect(await filas("select count(*)::int as n from cobros_por_medio where empresa_id = $1", [e.empresa])).toEqual([{ n: 0 }])
  })

  it("reintentar con la misma clave devuelve el mismo pago; con otro monto u otros medios se rechaza", async () => {
    const e = await escenario()

    await registrar(e.admin, e, { monto: 800 })

    const clave = randomUUID()
    const primero = await abonar(e.admin, e.clienteId, 300, [efectivo(300)], clave)
    const otraVez = await abonar(e.admin, e.clienteId, 300, [efectivo(300)], clave)

    expect(otraVez).toEqual({ ...primero, repetido: true })
    expect((await falla(abonar(e.admin, e.clienteId, 301, [efectivo(301)], clave))).code).toBe("LC003")
    expect((await falla(abonar(e.admin, e.clienteId, 300, [transferencia(300)], clave))).code).toBe("LM005")
    expect(await filas("select count(*)::int as n from abonos_saldo_inicial a join pagos p on p.id = a.pago_id where p.cliente_id = $1", [e.clienteId])).toEqual([{ n: 1 }])
  })

  it("el vendedor solo ve y cobra lo de su ubicación; cada camión cobra su saldo", async () => {
    const e = await escenario()
    const uno = await registrar(e.admin, e, { monto: 700 })
    const dos = await registrar(e.admin, e, { ubicacion: e.camion2, monto: 300 })

    const visto = await como(e.vendedor.authId, "select id from saldos_iniciales_cliente order by id")

    expect(visto.rows.map((x) => x.id)).toEqual([uno.id])
    expect((await falla(abonar(e.vendedor, e.clienteId, 701, [efectivo(701)]))).code).toBe("LC001")

    const pago = await abonar(e.vendedor, e.clienteId, 700, [efectivo(700)])

    expect(pago.aplicaciones.map((a) => a.saldo_inicial_id)).toEqual([uno.id])
    expect((await falla(abonar(e.vendedor, e.clienteId, 1, [efectivo(1)]))).code).toBe("LC002")
    expect((await abonar(e.vendedor2, e.clienteId, 300, [efectivo(300)])).aplicaciones.map((a) => a.saldo_inicial_id)).toEqual([dos.id])
    expect(await cobrosDelPago(pago.pago_id)).toEqual([{ medio: "efectivo", monto: 700, cargo: 0, referencia: "", ubicacion_id: e.camion1 }])
  })

  it("el administrador cobra en todas: saldos por fecha de corte, después facturas, y cada medio en la ubicación de lo que cubrió", async () => {
    const e = await escenario()
    const enCamion1 = await registrar(e.admin, e, { monto: 1000, fecha: "2025-12-31" })
    const enCamion2 = await registrar(e.admin, e, { ubicacion: e.camion2, monto: 500, fecha: "2025-06-30" })
    const venta = await factura(e, 300, e.camion1)

    const pago = await abonar(e.admin, e.clienteId, 1800, [efectivo(1000), tarjeta(800, 13.6)])

    expect(pago.aplicaciones.map((a) => a.saldo_inicial_id ?? a.venta_id)).toEqual([enCamion2.id, enCamion1.id, venta])

    const cobros = await cobrosDelPago(pago.pago_id)
    const enUbicacion = (u) => cobros.filter((c) => c.ubicacion_id === u).reduce((t, c) => t + c.monto, 0)

    expect([enUbicacion(e.camion1), enUbicacion(e.camion2)]).toEqual([1300, 500])
    expect(cobros.reduce((t, c) => t + c.cargo, 0)).toBeCloseTo(13.6, 2)
    expect(num((await filas("select cargo_por_medio from pagos where id = $1", [pago.pago_id]))[0].cargo_por_medio)).toBe(13.6)
  })

  it("todos los medios de pago y la combinación de dos, con su porcentaje adicional y referencia", async () => {
    const e = await escenario()

    await registrar(e.admin, e, { monto: 5000 })

    for (const [cobros, cargo] of [
      [[efectivo(100)], 0],
      [[transferencia(100)], 0],
      [[tarjeta(100, 1.7)], 1.7],
      [[enlace(100, 1.7)], 1.7],
      [[efectivo(60), tarjeta(40, 0.68)], 0.68],
    ]) {
      const pago = await abonar(e.admin, e.clienteId, 100, cobros)
      const guardados = await cobrosDelPago(pago.pago_id)

      expect(guardados.reduce((t, c) => t + c.monto, 0)).toBe(100)
      expect(guardados.every((c) => c.ubicacion_id === e.camion1)).toBe(true)
      expect(num((await filas("select cargo_por_medio from pagos where id = $1", [pago.pago_id]))[0].cargo_por_medio)).toBe(cargo)
    }

    expect((await falla(abonar(e.admin, e.clienteId, 100, [tarjeta(100, 5)]))).code).toBe("LM007")
    expect((await falla(abonar(e.admin, e.clienteId, 100, [efectivo(90)]))).code).toBe("LM002")
  })
})

describe("la versión anterior de la aplicación", () => {
  it("no cobra a un cliente con saldo inicial pendiente (LS010) y no deja nada", async () => {
    const e = await escenario()

    await registrar(e.admin, e, { monto: 500 })
    await factura(e, 100)

    const error = await falla(cobrarComoAntes(e.admin, e.clienteId, 50, [efectivo(50)]))

    expect(error.code).toBe("LS010")
    expect(error.message).toMatch(/Actualiza la aplicación/)
    expect((await falla(fila(e.admin.authId, "select public.registrar_pago_cliente($1, 50) as r", [e.clienteId]))).code).toBe("LS010")
    expect(await filas("select count(*)::int as n from pagos where cliente_id = $1", [e.clienteId])).toEqual([{ n: 0 }])
  })

  it("sin saldos iniciales cobra exactamente como antes; con uno en otra ubicación, el vendedor sigue cobrando lo suyo", async () => {
    const e = await escenario()

    await venderACredito(e)

    const antes = await cobrarComoAntes(e.vendedor, e.clienteId, 100, [efectivo(100)])

    expect(antes.aplicaciones).toEqual([expect.objectContaining({ tipo: "factura", monto_aplicado: 100, saldo_anterior_factura: 230, saldo_posterior_factura: 130 })])

    await registrar(e.admin, e, { ubicacion: e.camion2, monto: 900 })
    expect(num((await cobrarComoAntes(e.vendedor, e.clienteId, 130, [efectivo(130)])).saldo_posterior)).toBe(0)
  })

  it("el reintento de un pago ya hecho con la versión nueva devuelve el pago, sin LS010", async () => {
    const e = await escenario()

    await registrar(e.admin, e, { monto: 500 })

    const clave = randomUUID()
    const pago = await abonar(e.admin, e.clienteId, 200, [efectivo(200)], clave)

    expect(await cobrarComoAntes(e.admin, e.clienteId, 200, [efectivo(200)], clave)).toEqual({ ...pago, repetido: true })
  })
})

describe("corregir y anular", () => {
  it("la corrección cambia el monto vigente, conserva el original y anota antes, después, motivo, quién y cuándo", async () => {
    const e = await escenario()
    const s = await registrar(e.admin, e, { monto: 1000 })
    const clave = randomUUID()

    const r = await corregir(e.admin, s.id, 1250.5, { motivo: "  Faltó una página del libro  ", clave })

    expect([num(r.monto_original), num(r.monto), num(r.pendiente), r.repetido]).toEqual([1000, 1250.5, 1250.5, false])
    expect((await corregir(e.admin, s.id, 1250.5, { clave })).repetido).toBe(true)
    expect((await falla(corregir(e.admin, s.id, 900, { clave }))).code).toBe("LS003")

    const cambios = await filas("select tipo, monto_anterior::float8 as a, monto_nuevo::float8 as n, motivo, usuario_id from cambios_saldo_inicial where saldo_inicial_id = $1", [s.id])

    expect(cambios).toEqual([{ tipo: "correccion", a: 1000, n: 1250.5, motivo: "Faltó una página del libro", usuario_id: e.admin.usuario }])
  })

  it("nunca por debajo de lo abonado, ni igual, ni sin motivo; L 50,000 o más se confirma", async () => {
    const e = await escenario()
    const s = await registrar(e.admin, e, { monto: 1000 })

    await abonar(e.admin, e.clienteId, 600, [efectivo(600)])

    expect((await falla(corregir(e.admin, s.id, 599.99))).code).toBe("LS005")
    expect((await falla(corregir(e.admin, s.id, 1000))).code).toBe("LS009")
    expect((await falla(corregir(e.admin, s.id, 800, { motivo: "no" }))).code).toBe("LS001")
    expect((await falla(corregir(e.admin, s.id, 60000))).code).toBe("LS006")
    expect(num((await corregir(e.admin, s.id, 600)).pendiente)).toBe(0)
    expect(num((await corregir(e.admin, s.id, 60000, { confirmar: true })).pendiente)).toBe(59400)
    expect((await falla(corregir(e.vendedor2, s.id, 700))).code).toBe("42501")
    expect((await falla(corregir(e.contador, s.id, 700))).code).toBe("42501")
  })

  it("se anula sin abonos: queda como historial, deja de deberse y se puede registrar otro", async () => {
    const e = await escenario()
    const s = await registrar(e.admin, e, { monto: 1000 })
    const clave = randomUUID()

    const r = await anular(e.admin, s.id, { clave })

    expect(r).toMatchObject({ estado: "anulado", anulado_por: e.admin.usuario, motivo_anulacion: "Registrado por error", repetido: false })
    expect((await anular(e.admin, s.id, { clave })).repetido).toBe(true)
    expect((await falla(anular(e.admin, s.id))).code).toBe("LS008")
    expect((await falla(corregir(e.admin, s.id, 50))).code).toBe("LS008")
    expect((await falla(abonar(e.admin, e.clienteId, 10, [efectivo(10)]))).code).toBe("LC002")
    expect(await filas("select tipo, monto_anterior::float8 as a, monto_nuevo::float8 as n from cambios_saldo_inicial where saldo_inicial_id = $1", [s.id])).toEqual([
      { tipo: "anulacion", a: 1000, n: 0 },
    ])
    expect((await registrar(e.admin, e, { monto: 900 })).estado).toBe("vigente")
  })

  it("con abonos no se anula (LS007)", async () => {
    const e = await escenario()
    const s = await registrar(e.admin, e, { monto: 1000 })

    await abonar(e.admin, e.clienteId, 1, [efectivo(1)])

    expect((await falla(anular(e.admin, s.id))).code).toBe("LS007")
    expect((await falla(anular(e.vendedor2, s.id))).code).toBe("42501")
    expect((await filas("select estado from saldos_iniciales_cliente where id = $1", [s.id]))[0].estado).toBe("vigente")
  })
})

describe("dos dispositivos a la vez", () => {
  const enSesion = (sql, valores) => async (c) => (await c.query(sql, valores)).rows[0]?.r

  it("dos cobros al mismo cliente: el segundo espera y no gasta el saldo ya cobrado", async () => {
    const e = await escenario()
    const s = await registrar(e.admin, e, { monto: 1000 })
    const cobro = (monto) => enSesion("select public.registrar_abono_de_cuenta($1, $2, $3::jsonb, $4) as r", [e.clienteId, monto, JSON.stringify([efectivo(monto)]), randomUUID()])

    const r = await enDosSesiones(base, db, {
      primera: { authId: e.admin.authId, hacer: cobro(800) },
      segunda: { authId: e.vendedor.authId, hacer: cobro(800) },
    })

    expect(r.espera).toMatch(/^Lock\//)
    expect(r.error.code).toBe("LC001")
    expect(await pendienteDe(s.id)).toBe(200)
  })

  it("una corrección mientras se cobra espera al cobro y no baja de lo abonado", async () => {
    const e = await escenario()
    const s = await registrar(e.admin, e, { monto: 1000 })
    const otroAdmin = await crearVendedor(db, { empresa: e.empresa })

    await db.query("update usuarios set rol = 'admin' where id = $1", [otroAdmin.usuario])

    const r = await enDosSesiones(base, db, {
      primera: { authId: e.admin.authId, hacer: enSesion("select public.registrar_abono_de_cuenta($1, 600, $2::jsonb, $3) as r", [e.clienteId, JSON.stringify([efectivo(600)]), randomUUID()]) },
      segunda: { authId: otroAdmin.authId, hacer: enSesion("select public.corregir_saldo_inicial($1, 500, 'Se corrige el libro', $2) as r", [s.id, randomUUID()]) },
    })

    expect(r.error.code).toBe("LS005")
    expect(await pendienteDe(s.id)).toBe(400)
  })

  it("dos registros del mismo cliente y ubicación: el segundo espera y no duplica", async () => {
    const e = await escenario()
    const otroAdmin = await crearVendedor(db, { empresa: e.empresa })

    await db.query("update usuarios set rol = 'admin' where id = $1", [otroAdmin.usuario])

    const alta = enSesion("select public.registrar_saldo_inicial($1, $2, 1000, '2025-12-31', '', $3) as r", [e.clienteId, e.camion1, randomUUID()])
    const otra = enSesion("select public.registrar_saldo_inicial($1, $2, 1000, '2025-12-31', '', $3) as r", [e.clienteId, e.camion1, randomUUID()])

    const r = await enDosSesiones(base, db, { primera: { authId: e.admin.authId, hacer: alta }, segunda: { authId: otroAdmin.authId, hacer: otra } })

    expect(r.error.code).toBe("LS004")
    expect(await filas("select count(*)::int as n from saldos_iniciales_cliente where cliente_id = $1", [e.clienteId])).toEqual([{ n: 1 }])
  })
})

describe("lo que se lee", () => {
  it("el contador con historial ve todo; otra empresa, nada; sin sesión, nada", async () => {
    const e = await escenario()
    const s = await registrar(e.admin, e, { ubicacion: e.camion2 })

    await abonar(e.admin, e.clienteId, 10, [efectivo(10)])
    await corregir(e.admin, s.id, 2000)

    const otra = await crearEmpresa(db, "Otra")
    const cuenta = async (quien, tabla) => (await como(quien, `select count(*)::int as n from ${tabla}`)).rows[0].n

    for (const tabla of ["saldos_iniciales_cliente", "abonos_saldo_inicial", "cambios_saldo_inicial"]) {
      expect(await cuenta(e.contador.authId, tabla)).toBe(1)
      expect(await cuenta(e.vendedor.authId, tabla)).toBe(0)
      expect(await cuenta(e.vendedor2.authId, tabla)).toBe(1)
      expect(await cuenta(otra.authId, tabla)).toBe(0)
      expect((await falla(cuenta(null, tabla))).code).toBe("42501")
    }
  })
})

describe("anulaciones y devoluciones", () => {
  it("anular una factura del cliente no toca su saldo inicial", async () => {
    const e = await escenario()
    const s = await registrar(e.admin, e, { monto: 1000 })
    const venta = await venderACredito(e)

    await fila(e.admin.authId, "select public.anular_venta($1, 'Venta registrada por error', null, $2) as r", [venta.venta_id, randomUUID()])

    expect(await pendienteDe(s.id)).toBe(1000)

    const pago = await abonar(e.admin, e.clienteId, 1000, [efectivo(1000)])

    expect(pago.aplicaciones.map((a) => a.tipo)).toEqual(["saldo_inicial"])
  })

  it("la devolución de una factura a crédito ajusta esa factura y nunca el saldo inicial, ni cuenta como cobro", async () => {
    const e = await escenario()
    const s = await registrar(e.admin, e, { monto: 1000 })
    const venta = await venderACredito(e)

    await abonar(e.admin, e.clienteId, 300, [efectivo(300)])

    const antes = await reportes(e)

    await fila(e.admin.authId, "select public.registrar_devolucion_de_venta($1, 'El cliente lo devolvió', $2::jsonb, null, $3) as r", [
      venta.venta_id,
      JSON.stringify([{ producto_id: e.cargador.id, cantidad: 1, condicion: "buen_estado" }]),
      randomUUID(),
    ])

    expect(await pendienteDe(s.id)).toBe(700)
    expect(await saldoDeFactura(venta.venta_id)).toBe(115)
    expect(await filas("select count(*)::int as n from abonos_saldo_inicial where saldo_inicial_id = $1", [s.id])).toEqual([{ n: 1 }])

    const despues = await reportes(e)

    expect(despues.diario.indicadores.abonos_total).toEqual(antes.diario.indicadores.abonos_total)
    expect(despues.medios.totales.total).toEqual(antes.medios.totales.total)

    const pago = await abonar(e.admin, e.clienteId, 815, [efectivo(815)])

    expect(pago.aplicaciones.map((a) => [a.tipo, a.monto_aplicado])).toEqual([["saldo_inicial", 700], ["factura", 115]])
  })
})

/*
  Regla del propietario: el saldo inicial es deuda histórica, independiente de las
  facturas. Una devolución solo ajusta la factura devuelta; lo único que cambia con la
  0058 es la deuda que guarda el pago «ajuste», que ahora incluye lo pendiente de los
  saldos iniciales (antes guardaba solo la de las facturas y la cadena de pagos no cuadraba).
*/
describe("devoluciones: el ajuste registra la deuda de toda la cuenta y nunca toca el saldo inicial", () => {
  // Un producto de 1,000 sin ISV, con existencia en el camión 1, para facturas redondas.
  async function conEquipo(e) {
    await db.query("update empresas set tasa_isv = 0 where id = $1", [e.empresa])
    const equipo = (await db.query("insert into productos (empresa_id, codigo, nombre, precio, costo) values ($1, $2, 'Equipo', 1000, 600) returning id", [e.empresa, `EQ-${randomUUID().slice(0, 8)}`])).rows[0].id

    await db.query("insert into inventario_ubicacion (empresa_id, ubicacion_id, producto_id, cantidad) values ($1, $2, $3, 100)", [e.empresa, e.camion1, equipo])

    return equipo
  }

  const venderEquipos = async (e, equipo, cantidad) => {
    const venta = await fila(
      e.vendedor.authId,
      `select public.registrar_venta_con_medios(p_items => $1::jsonb, p_forma_pago => 'credito', p_cobros => null,
         p_cliente_id => $2, p_fecha_vencimiento => '2030-01-01') as r`,
      [JSON.stringify([{ producto_id: equipo, cantidad }]), e.clienteId]
    )

    expect(num((await filas("select total from ventas where id = $1", [venta.venta_id]))[0].total)).toBe(cantidad * 1000)

    return venta.venta_id
  }

  const sqlDevolver = "select public.registrar_devolucion_de_venta($1, 'El cliente lo devolvió', $2::jsonb, null, $3) as r"
  const productos = (equipo, cantidad) => JSON.stringify([{ producto_id: equipo, cantidad, condicion: "buen_estado" }])
  const devolver = (quien, venta, equipo, cantidad, clave = randomUUID()) => fila(quien.authId, sqlDevolver, [venta, productos(equipo, cantidad), clave])

  const ajusteDe = async (venta) =>
    (
      await filas(
        `select p.monto::float8 as monto, p.saldo_anterior::float8 as antes, p.saldo_posterior::float8 as despues, p.nota,
                a.venta_id, a.monto::float8 as abono, a.saldo_anterior::float8 as factura_antes, a.saldo_posterior::float8 as factura_despues
           from abonos a join pagos p on p.id = a.pago_id
          where a.venta_id = $1 and a.devolucion_id is not null and p.estado = 'ajuste'`,
        [venta]
      )
    ).map((x) => ({ ...x, venta_id: String(x.venta_id) }))

  // Todo lo que define un saldo inicial: no debe moverse con una devolución.
  const fotoDelSaldo = async (saldo) => ({
    saldo: await filas("select monto, monto_original, estado, fecha_corte, referencia from saldos_iniciales_cliente where id = $1", [saldo]),
    abonos: await filas("select id, monto, pago_id from abonos_saldo_inicial where saldo_inicial_id = $1 order by id", [saldo]),
    cambios: await filas("select id, tipo, monto_anterior, monto_nuevo from cambios_saldo_inicial where saldo_inicial_id = $1 order by id", [saldo]),
  })

  // Los pagos encadenados: cada uno parte de la deuda en que dejó la cuenta el anterior y el último deja la real.
  async function cadenaCuadra(e) {
    const pagos = (await filas("select monto, saldo_anterior, saldo_posterior from pagos where cliente_id = $1 order by saldo_anterior desc", [e.clienteId])).map(
      (g) => ({ monto: num(g.monto), antes: num(g.saldo_anterior), despues: num(g.saldo_posterior) })
    )
    const deuda = num(
      (
        await filas(
          `select coalesce((select sum(v.total - coalesce((select sum(a.monto) from abonos a where a.venta_id = v.id), 0)) from ventas v
                             where v.cliente_id = $1 and v.forma_pago = 'credito' and v.estado <> 'anulada'), 0)
                + coalesce((select sum(s.monto - coalesce((select sum(b.monto) from abonos_saldo_inicial b where b.saldo_inicial_id = s.id), 0))
                              from saldos_iniciales_cliente s where s.cliente_id = $1 and s.estado = 'vigente'), 0) as d`,
          [e.clienteId]
        )
      )[0].d
    )

    pagos.forEach((g, i) => {
      expect(g.despues).toBe(Math.round((g.antes - g.monto) * 100) / 100)
      if (i > 0) expect(g.antes).toBe(pagos[i - 1].despues)
    })
    expect(pagos.at(-1).despues).toBe(deuda)

    return deuda
  }

  it("15,000 de saldo + 5,000 de factura, abono de 3,000 y devolución de 2,000: el ajuste registra 17,000 → 15,000", async () => {
    const e = await escenario()
    const equipo = await conEquipo(e)
    const s = await registrar(e.admin, e, { monto: 15000, confirmar: true })
    const venta = await venderEquipos(e, equipo, 5)

    const cobro = await abonar(e.admin, e.clienteId, 3000, [efectivo(3000)])

    expect([num(cobro.saldo_anterior), num(cobro.saldo_posterior)]).toEqual([20000, 17000])
    expect(cobro.aplicaciones.map((a) => [a.tipo, num(a.monto_aplicado)])).toEqual([["saldo_inicial", 3000]])

    const saldoAntes = await fotoDelSaldo(s.id)
    const cajaAntes = await reportes(e)
    const pagosAplicados = await filas("select * from pagos where cliente_id = $1 and estado = 'aplicado' order by id", [e.clienteId])
    const cobrosAntes = await filas("select * from cobros_por_medio where empresa_id = $1 order by id", [e.empresa])
    const existenciaAntes = num((await filas("select cantidad from inventario_ubicacion where ubicacion_id = $1 and producto_id = $2", [e.camion1, equipo]))[0].cantidad)

    const dev = await devolver(e.admin, venta, equipo, 2)

    expect([num(dev.valor), num(dev.ajuste_credito), num(dev.a_favor)]).toEqual([2000, 2000, 0])

    // El registro financiero del ajuste: la deuda de la cuenta, y el ajuste solo a la factura.
    expect(await ajusteDe(venta)).toEqual([
      { monto: 2000, antes: 17000, despues: 15000, nota: expect.stringMatching(/^Ajuste por devolución de /), venta_id: venta, abono: 2000, factura_antes: 5000, factura_despues: 3000 },
    ])

    // El saldo inicial, intacto: mismo monto, mismo original, sin abonos ni cambios nuevos.
    expect(await fotoDelSaldo(s.id)).toEqual(saldoAntes)
    expect(await pendienteDe(s.id)).toBe(12000)
    expect(await saldoDeFactura(venta)).toBe(3000)
    expect(await cadenaCuadra(e)).toBe(15000)

    // Sin ingresos ficticios: caja, medios, pagos aplicados y cobros, iguales.
    const caja = await reportes(e)

    expect(caja.diario.indicadores).toEqual(cajaAntes.diario.indicadores)
    expect(caja.medios.totales).toEqual(cajaAntes.medios.totales)
    expect(await filas("select * from pagos where cliente_id = $1 and estado = 'aplicado' order by id", [e.clienteId])).toEqual(pagosAplicados)
    expect(await filas("select * from cobros_por_medio where empresa_id = $1 order by id", [e.empresa])).toEqual(cobrosAntes)

    // Inventario: vuelven las 2 unidades al camión, con su movimiento de devolución.
    expect(num((await filas("select cantidad from inventario_ubicacion where ubicacion_id = $1 and producto_id = $2", [e.camion1, equipo]))[0].cantidad)).toBe(existenciaAntes + 2)
    expect(await filas("select tipo, cantidad::float8 as cantidad from movimientos_inventario where producto_id = $1 and devolucion_venta_id = $2", [equipo, dev.id])).toEqual([
      { tipo: "devolucion", cantidad: 2 },
    ])

    // El orden de cobro no cambia: primero lo que queda del saldo inicial, después la factura.
    const siguiente = await abonar(e.admin, e.clienteId, 15000, [efectivo(15000)])

    expect([num(siguiente.saldo_anterior), num(siguiente.saldo_posterior)]).toEqual([15000, 0])
    expect(siguiente.aplicaciones.map((a) => [a.tipo, num(a.monto_aplicado)])).toEqual([["saldo_inicial", 12000], ["factura", 3000]])
  })

  it("sin saldo inicial, el ajuste registra lo mismo que antes de la 0058: la deuda de las facturas", async () => {
    const e = await escenario()
    const equipo = await conEquipo(e)
    const venta = await venderEquipos(e, equipo, 5)

    await devolver(e.admin, venta, equipo, 2)

    expect((await ajusteDe(venta)).map(({ antes, despues, abono }) => [antes, despues, abono])).toEqual([[5000, 3000, 2000]])
    expect(await cadenaCuadra(e)).toBe(3000)
  })

  it("con saldos en varias ubicaciones cuenta todos los vigentes (no el anulado ni lo ya abonado) y no toca ninguno", async () => {
    const e = await escenario()
    const equipo = await conEquipo(e)
    const enCamion1 = await registrar(e.admin, e, { ubicacion: e.camion1, monto: 1000 })
    const enCamion2 = await registrar(e.admin, e, { ubicacion: e.camion2, monto: 500 })
    const enTienda = await registrar(e.admin, e, { ubicacion: e.tienda, monto: 700 })

    const venta = await venderEquipos(e, equipo, 5)

    await anular(e.admin, enTienda.id)
    // El abono va a los saldos (primero), no a la factura.
    await abonar(e.admin, e.clienteId, 200, [efectivo(200)])
    const fotos = async () => [await fotoDelSaldo(enCamion1.id), await fotoDelSaldo(enCamion2.id), await fotoDelSaldo(enTienda.id)]
    const antes = await fotos()
    // La devuelve un vendedor del camión 1 con permiso de devolución: el alcance de la deuda es el de siempre, todo el cliente.
    const devuelve = await crearVendedor(db, { empresa: e.empresa, ubicacion: e.camion1, permisos: ["pos", "sales-history", "sales-return"] })

    await devolver(devuelve, venta, equipo, 1)

    // 800 + 500 de saldos vigentes pendientes + 5,000 de la factura.
    expect((await ajusteDe(venta)).map(({ antes: a, despues: d, factura_antes: fa, factura_despues: fd }) => [a, d, fa, fd])).toEqual([[6300, 5300, 5000, 4000]])
    expect(await fotos()).toEqual(antes)
    expect(await cadenaCuadra(e)).toBe(5300)
  })

  it("devolución y cobro a la vez: el segundo espera al primero y los dos registran la deuda real", async () => {
    const enSesion = (sql, valores) => async (c) => (await c.query(sql, valores)).rows[0]?.r

    for (const primeroCobra of [true, false]) {
      const e = await escenario()
      const equipo = await conEquipo(e)
      const s = await registrar(e.admin, e, { monto: 15000, confirmar: true })
      const venta = await venderEquipos(e, equipo, 5)
      const cobro = { authId: e.admin.authId, hacer: enSesion("select public.registrar_abono_de_cuenta($1, 3000, $2::jsonb, $3) as r", [e.clienteId, JSON.stringify([efectivo(3000)]), randomUUID()]) }
      const devolucion = { authId: e.admin.authId, hacer: enSesion(sqlDevolver, [venta, productos(equipo, 2), randomUUID()]) }

      const r = await enDosSesiones(base, db, primeroCobra ? { primera: cobro, segunda: devolucion } : { primera: devolucion, segunda: cobro })

      expect(r.espera).toMatch(/^Lock\//)
      expect(r.error).toBeUndefined()
      expect(await pendienteDe(s.id)).toBe(12000)
      expect(await saldoDeFactura(venta)).toBe(3000)
      expect((await ajusteDe(venta)).map(({ antes, despues }) => [antes, despues])).toEqual([primeroCobra ? [17000, 15000] : [20000, 18000]])
      expect(await cadenaCuadra(e)).toBe(15000)
    }
  })

  it("conserva permisos e idempotencia: sin permiso no devuelve, anónimo no ejecuta y el reintento no duplica el ajuste", async () => {
    const e = await escenario()
    const equipo = await conEquipo(e)
    const s = await registrar(e.admin, e, { monto: 1000 })
    const venta = await venderEquipos(e, equipo, 3)
    const sinPermiso = await crearVendedor(db, { empresa: e.empresa, ubicacion: e.camion1, permisos: ["pos", "sales-history"] })

    expect((await falla(devolver(sinPermiso, venta, equipo, 1))).code).toBe("42501")
    expect(await filas("select count(*)::int as n from devoluciones_de_venta where venta_id = $1", [venta])).toEqual([{ n: 0 }])
    expect(await filas("select has_function_privilege('anon', 'public.registrar_devolucion_de_venta(uuid, text, jsonb, uuid, text)', 'execute') as anon")).toEqual([{ anon: false }])

    const clave = randomUUID()

    await devolver(e.admin, venta, equipo, 1, clave)
    expect(await devolver(e.admin, venta, equipo, 1, clave)).toMatchObject({ repetido: true })
    expect((await ajusteDe(venta)).map(({ antes, despues }) => [antes, despues])).toEqual([[4000, 3000]])
    expect(await pendienteDe(s.id)).toBe(1000)
  })
})

describe("reportes de caja", () => {
  it("los abonos a saldos iniciales suman en caja una sola vez y concilian con los medios", async () => {
    const e = await escenario()

    await registrar(e.admin, e, { monto: 2000 })
    await venderACredito(e)

    const antes = await reportes(e)

    // Solo saldo inicial, con tarjeta; mixto (saldo y factura) con enlace; y el del vendedor del otro camión.
    await abonar(e.admin, e.clienteId, 1000, [tarjeta(1000, 17)])
    await abonar(e.admin, e.clienteId, 1100, [efectivo(1000), enlace(100, 1.7)])
    await registrar(e.admin, e, { ubicacion: e.camion2, monto: 500 })
    await abonar(e.vendedor2, e.clienteId, 500, [transferencia(500)])

    const { diario, medios } = await reportes(e)
    const i = diario.indicadores

    expect(num(i.abonos_total) - num(antes.diario.indicadores.abonos_total)).toBe(2600)
    expect(i.abonos_cantidad - antes.diario.indicadores.abonos_cantidad).toBe(4)
    expect(num(i.cargos_total) - num(antes.diario.indicadores.cargos_total)).toBeCloseTo(18.7, 2)
    expect(num(i.total_cobrado) - num(antes.diario.indicadores.total_cobrado)).toBeCloseTo(2618.7, 2)
    expect([i.ventas_total, i.contado_total, i.credito_total, i.ventas_cantidad]).toEqual([
      antes.diario.indicadores.ventas_total, antes.diario.indicadores.contado_total, antes.diario.indicadores.credito_total, antes.diario.indicadores.ventas_cantidad,
    ])

    // La caja y los medios dicen lo mismo, en total y por ubicación.
    expect(num(medios.totales.total)).toBeCloseTo(num(i.cobros_total), 2)
    expect(num(medios.totales.total_cobrado)).toBeCloseTo(num(i.total_cobrado), 2)

    const caja = (u) => num(diario.por_ubicacion.find((x) => x.ubicacion_id === u)?.cobros_total ?? 0)
    const enMedios = (u) => num(medios.por_ubicacion.find((x) => x.ubicacion_id === u)?.total ?? 0)

    expect([caja(e.camion1), caja(e.camion2)]).toEqual([2100, 500])
    expect([enMedios(e.camion1), enMedios(e.camion2)]).toEqual([2100, 500])

    const vendedor2 = diario.por_vendedor.find((x) => x.usuario_id === e.vendedor2.usuario)

    expect(num(vendedor2.abonos_total)).toBe(500)
    expect(num(vendedor2.ventas_total)).toBe(0)

    const deSaldo = diario.abonos.filter((a) => a.tipo === "saldo_inicial")

    expect(deSaldo.map((a) => [a.numero, num(a.monto)]).sort((x, y) => x[1] - y[1])).toEqual([
      ["Saldo inicial", 500], ["Saldo inicial", 1000], ["Saldo inicial", 1000],
    ])
    expect(deSaldo.every((a) => medios.por_abono[a.id]?.length > 0)).toBe(true)
    expect(deSaldo[0].fecha_corte).toBe(CORTE)
  })

  it("un pago sin medios (camino defensivo) cuenta como «sin registrar» y la caja sigue conciliada", async () => {
    const e = await escenario()

    await registrar(e.admin, e, { monto: 300 })

    const c = await base.conectar()

    try {
      await comoUsuario(c, e.admin.authId)
      await c.query("begin")
      await c.query("select set_config('lunacell.cobro_con_saldos_iniciales', 'si', true)")
      await c.query("select public.registrar_pago_cliente($1, 120) as r", [e.clienteId])
      await c.query("commit")
    } finally {
      await c.end()
    }

    const { diario, medios } = await reportes(e)

    expect(num(medios.totales.sin_registrar)).toBe(120)
    expect(num(medios.totales.total)).toBe(num(diario.indicadores.cobros_total))
    expect(num(medios.por_medio.find((m) => m.medio === "sin_registrar").monto)).toBe(120)
    expect(num(medios.por_ubicacion.find((x) => x.ubicacion_id === e.camion1).sin_registrar)).toBe(120)
  })

  it("sin abonos a saldos iniciales, los reportes son los de antes", async () => {
    const e = await escenario()

    await venderACredito(e)
    await cobrarComoAntes(e.vendedor, e.clienteId, 30, [tarjeta(30, 0.51)])

    const r = (sql) => fila(e.admin.authId, sql)

    expect(await r("select public.reporte_diario() as r")).toEqual(await r("select public.reporte_diario_sin_saldos_iniciales() as r"))
    expect(await r("select public.reporte_medios_de_pago() as r")).toEqual(await r("select public.reporte_medios_de_pago_sin_saldos_iniciales() as r"))
  })

  it("los reportes siguen siendo solo para administradores", async () => {
    const e = await escenario()

    expect((await falla(fila(e.vendedor.authId, "select public.reporte_diario() as r"))).code).toBe("42501")
    expect((await falla(fila(e.vendedor.authId, "select public.reporte_medios_de_pago() as r"))).code).toBe("42501")
  })
})
