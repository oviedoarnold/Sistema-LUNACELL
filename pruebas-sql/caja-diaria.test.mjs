/*
  Caja diaria (0070) contra PostgreSQL de verdad.

  Todo se inventa aquí, en la base desechable: una empresa con tienda, bodega y
  camión, un producto de 50.00 sin ISV (la empresa tiene tasa 0 para que los
  importes del ejemplo sean exactos) y vendedores con y sin permiso. Nada sale de
  producción.
*/

import { randomUUID } from "node:crypto"
import { describe, it, expect } from "vitest"

import { usarBaseDePrueba, num, falla } from "./ayudantes.mjs"
import { crearEmpresa, crearCliente, crearVendedor } from "./fixtures.mjs"
import { comoUsuario, esperarBloqueo } from "./arnes.mjs"

let db = null
let base = null

const { como, fila } = usarBaseDePrueba((b) => {
  base = b
  db = b.admin
})

async function escenario({ conCargo = false } = {}) {
  const admin = await crearEmpresa(db, "Caja de prueba")
  const { empresa } = admin

  await db.query("update empresas set tasa_isv = 0, tasa_cargo_tarjeta = 1.7, tasa_cargo_enlace = 1.7 where id = $1", [empresa])

  const ubicacion = async (nombre, tipo) =>
    (await db.query("insert into ubicaciones (empresa_id, nombre, tipo, cobra_cargo) values ($1, $2, $3, $4) returning id", [empresa, nombre, tipo, conCargo]))
      .rows[0].id

  const tienda = await ubicacion("Tienda", "tienda")
  const bodega = await ubicacion("Bodega", "bodega")
  const camion = await ubicacion("Camión 01", "camion")

  const producto = (await db.query("insert into productos (empresa_id, codigo, nombre, precio, costo) values ($1, $2, 'Artículo', 50, 10) returning id", [empresa, `CJ-${randomUUID().slice(0, 8)}`])).rows[0].id

  for (const u of [tienda, bodega, camion]) {
    await db.query("insert into inventario_ubicacion (empresa_id, ubicacion_id, producto_id, cantidad) values ($1, $2, $3, 5000)", [empresa, u, producto])
  }

  const cliente = await crearCliente(db, empresa, "Cliente caja")
  const vendedor = (u, permisos) => crearVendedor(db, { empresa, ubicacion: u, permisos })
  const contador = await vendedor(null, ["sales-history", "settings"])

  await db.query("update usuarios set rol = 'contador' where id = $1", [contador.usuario])
  await db.query("update usuarios set ubicacion_id = $2 where id = $1", [admin.usuario, tienda])

  return {
    admin, empresa, tienda, bodega, camion, producto, cliente, contador,
    enTienda: await vendedor(tienda, ["pos", "sales-history", "sales-void", "sales-return", "clients"]),
    enBodega: await vendedor(bodega, ["pos", "sales-history"]),
    enCamion: await vendedor(camion, ["pos", "sales-history", "sales-void"]),
    sinPos: await vendedor(tienda, ["sales-history"]),
    otra: await crearEmpresa(db, "Otra empresa"),
  }
}

const efectivo = (monto) => ({ medio: "efectivo", monto, referencia: "" })
const electronico = (medio, monto, cargo = 0) => ({ medio, monto, referencia: "REF-1", ...(cargo ? { tasa: 1.7, cargo } : {}) })

const configurar = (quien, ubicacion, usa, exige = false) =>
  fila(quien.authId, "select public.configurar_caja_de_ubicacion($1, $2, $3) as r", [ubicacion, usa, exige])

const abrir = (quien, monto, { clave = randomUUID(), nota = "", ubicacion = null } = {}) =>
  fila(quien.authId, "select public.abrir_caja($1, $2, $3, $4) as r", [monto, nota, clave, ubicacion])

const gasto = (quien, descripcion, monto, clave = randomUUID()) =>
  fila(quien.authId, "select public.registrar_gasto_de_caja($1, $2, $3) as r", [descripcion, monto, clave])

const retiro = (quien, monto, { motivo = "deposito_banco", detalle = "", recibe = "Banco Atlántida", clave = randomUUID() } = {}) =>
  fila(quien.authId, "select public.registrar_retiro_de_caja($1, $2, $3, $4, $5) as r", [motivo, detalle, recibe, monto, clave])

const anular = (quien, movimiento, motivo = "Registrado por error") =>
  fila(quien.authId, "select public.anular_movimiento_de_caja($1, $2) as r", [movimiento, motivo])

const cerrar = (quien, caja, contado, nota = "", clave = randomUUID()) =>
  fila(quien.authId, "select public.cerrar_caja($1, $2, $3, $4) as r", [caja, contado, nota, clave])

const estado = (quien, ubicacion = null) => fila(quien.authId, "select public.estado_de_caja($1) as r", [ubicacion])
const detalle = (quien, caja) => fila(quien.authId, "select public.detalle_de_caja($1) as r", [caja])

const vender = (quien, e, cantidad, { forma = "contado", cobros, clave = randomUUID(), cliente = null } = {}) =>
  fila(
    quien.authId,
    `select public.registrar_venta_con_medios(
       p_items => $1::jsonb, p_forma_pago => $2, p_cobros => $3::jsonb, p_cliente_id => $4,
       p_fecha_vencimiento => $5, p_clave_idempotencia => $6) as r`,
    [
      JSON.stringify([{ producto_id: e.producto, cantidad }]),
      forma,
      JSON.stringify(cobros ?? (forma === "credito" ? [] : [efectivo(cantidad * 50)])),
      forma === "credito" ? (cliente ?? e.cliente) : cliente,
      forma === "credito" ? "2031-01-31" : null,
      clave,
    ]
  )

const ventaPorLaVieja = (quien, e, cantidad, clave = randomUUID()) =>
  fila(quien.authId, "select public.registrar_venta_ubicacion(p_items => $1::jsonb, p_forma_pago => 'contado', p_clave_idempotencia => $2) as r", [
    JSON.stringify([{ producto_id: e.producto, cantidad }]),
    clave,
  ])

const abonar = (quien, e, monto, cobros) =>
  fila(quien.authId, "select public.registrar_pago_con_medios($1, $2, $3::jsonb, $4) as r", [e.cliente, monto, JSON.stringify(cobros), randomUUID()])

const proximoNumero = async (empresa) =>
  (await db.query("select proximo_correlativo_factura as f, proximo_correlativo_interno as i from empresas where id = $1", [empresa])).rows[0]

const contarVentas = async (empresa) => num((await db.query("select count(*) from ventas where empresa_id = $1", [empresa])).rows[0].count)

const r = (estadoDeCaja) => estadoDeCaja.caja.resumen
const n = (resumen, ruta) => num(ruta.split(".").reduce((o, k) => o?.[k], resumen))

/*
  Las ventas del ejemplo del prompt en la tienda: efectivo 8,450; tarjeta 3,200 y
  transferencia 2,600 en una venta mixta; enlace 1,150; crédito 1,800; abono en
  efectivo 500.
*/
async function ventasDelEjemplo(e, quien = e.enTienda) {
  await vender(quien, e, 169)
  await vender(quien, e, 116, { cobros: [electronico("tarjeta", 3200), electronico("transferencia", 2600)] })
  await vender(quien, e, 23, { cobros: [electronico("enlace", 1150)] })
  await vender(quien, e, 36, { forma: "credito" })
  await abonar(quien, e, 500, [efectivo(500)])
}

describe("los interruptores de cada ubicación", () => {
  it("nacen apagados en todas, también en las nuevas", async () => {
    const e = await escenario()
    const nueva = (await db.query("insert into ubicaciones (empresa_id, nombre, tipo) values ($1, 'Camión 02', 'camion') returning usa_caja_diaria, exige_apertura_de_caja", [e.empresa])).rows[0]
    const { rows } = await db.query("select usa_caja_diaria, exige_apertura_de_caja from ubicaciones where empresa_id = $1", [e.empresa])

    expect(nueva).toEqual({ usa_caja_diaria: false, exige_apertura_de_caja: false })
    expect(rows.every((u) => !u.usa_caja_diaria && !u.exige_apertura_de_caja)).toBe(true)
  })

  it("3. se encienden y apagan en tienda, bodega y camión, y queda el historial", async () => {
    const e = await escenario()

    for (const u of [e.tienda, e.bodega, e.camion]) {
      expect(await configurar(e.admin, u, true)).toMatchObject({ usaba: false, usa: true, exigia: false, exige: false })
      expect(await configurar(e.admin, u, true, true)).toMatchObject({ usa: true, exige: true })
      expect(await configurar(e.admin, u, false, true).catch((x) => x.code)).toBe("CJ009")
      // Apagar «Usar» apaga también «Exigir».
      expect(await configurar(e.admin, u, false)).toMatchObject({ usaba: true, usa: false, exigia: true, exige: false })
    }

    const historial = (await como(e.admin.authId, "select propiedad, anterior, nuevo, cambiado_por from cambios_de_caja_por_ubicacion where ubicacion_id = $1 order by id", [e.camion])).rows

    expect(historial.map((h) => [h.propiedad, h.anterior, h.nuevo])).toEqual([
      ["usa_caja_diaria", false, true],
      ["exige_apertura_de_caja", false, true],
      ["usa_caja_diaria", true, false],
      ["exige_apertura_de_caja", true, false],
    ])
    expect(historial.every((h) => h.cambiado_por === e.admin.usuario)).toBe(true)
  })

  it("solo el administrador los cambia; exigir sin usar no pasa ni por la tabla", async () => {
    const e = await escenario()

    expect((await falla(configurar(e.enTienda, e.tienda, true))).code).toBe("42501")
    expect((await falla(configurar(e.contador, e.tienda, true))).code).toBe("42501")
    expect((await falla(configurar(e.otra, e.tienda, true))).code).toBe("42501")
    expect((await falla(como(e.enTienda.authId, "update ubicaciones set usa_caja_diaria = true where id = $1", [e.tienda]))).code).toBe("42501")
    expect((await falla(db.query("update ubicaciones set exige_apertura_de_caja = true where id = $1", [e.tienda]))).code).toBe("23514")
  })

  it("el historial no se modifica ni se borra, y solo lo lee el administrador", async () => {
    const e = await escenario()

    await configurar(e.admin, e.tienda, true)

    expect((await falla(db.query("delete from cambios_de_caja_por_ubicacion where ubicacion_id = $1", [e.tienda]))).code).toBe("42501")
    expect((await falla(db.query("update cambios_de_caja_por_ubicacion set nuevo = false where ubicacion_id = $1", [e.tienda]))).code).toBe("42501")
    expect((await como(e.enTienda.authId, "select * from cambios_de_caja_por_ubicacion")).rows).toHaveLength(0)
  })
})

describe("1. el ejemplo del prompt", () => {
  it("debe haber 13,500.00; con 13,480 contados falta 20.00; con un retiro de 6,000 debe haber 7,500.00 y los gastos siguen en 450.00", async () => {
    const e = await escenario()

    await configurar(e.admin, e.tienda, true)
    const caja = await abrir(e.enTienda, 5000)
    await ventasDelEjemplo(e)
    await gasto(e.enTienda, "Agua para la tienda", 300)
    await gasto(e.enTienda, "Bolsas", 150)

    const antes = r(await estado(e.enTienda))

    expect(n(antes, "ventas.efectivo")).toBe(8450)
    expect(n(antes, "ventas.tarjeta")).toBe(3200)
    expect(n(antes, "ventas.transferencia")).toBe(2600)
    expect(n(antes, "ventas.enlace")).toBe(1150)
    expect(n(antes, "ventas.total")).toBe(15400)
    expect(n(antes, "credito.total")).toBe(1800)
    expect(n(antes, "abonos.efectivo")).toBe(500)
    expect(n(antes, "gastos.total")).toBe(450)
    expect(n(antes, "efectivo_inicial")).toBe(5000)
    expect(n(antes, "debe_haber")).toBe(13500)

    const ret = await retiro(e.enTienda, 6000)
    const conRetiro = r(await estado(e.enTienda))

    expect(n(conRetiro, "debe_haber")).toBe(7500)
    expect(n(conRetiro, "gastos.total")).toBe(450)
    expect(n(conRetiro, "retiros.total")).toBe(6000)

    // Anulado, deja de restar y queda visible.
    await anular(e.enTienda, ret.id, "Se registró dos veces")
    expect(n(r(await estado(e.enTienda)), "debe_haber")).toBe(13500)

    const sinNota = await falla(cerrar(e.enTienda, caja.id, 13480))

    expect(sinNota.code).toBe("CJ008")
    expect(sinNota.message).toContain("falta en 20.00")

    const cerrada = await cerrar(e.enTienda, caja.id, 13480, "Faltan 20 por un vuelto")

    expect(cerrada).toMatchObject({ estado: "cerrada" })
    expect(num(cerrada.debe_haber)).toBe(13500)
    expect(num(cerrada.diferencia)).toBe(-20)

    const d = await detalle(e.enTienda, caja.id)

    expect(d.movimientos.map((m) => [m.tipo, num(m.monto), m.anulado])).toEqual([
      ["gasto", 300, false],
      ["gasto", 150, false],
      ["retiro", 6000, true],
    ])
    expect(d.posterior.hay).toBe(false)
  })

  it("el cuadre con el retiro: 7,480 contados son una falta de 20.00", async () => {
    const e = await escenario()

    await configurar(e.admin, e.tienda, true)
    const caja = await abrir(e.enTienda, 5000)
    await ventasDelEjemplo(e)
    await gasto(e.enTienda, "Agua", 300)
    await gasto(e.enTienda, "Bolsas", 150)
    await retiro(e.enTienda, 6000, { motivo: "entrega_propietario", recibe: "Propietario" })

    const cerrada = await cerrar(e.enTienda, caja.id, 7480, "Faltan 20")

    expect(num(cerrada.debe_haber)).toBe(7500)
    expect(num(cerrada.diferencia)).toBe(-20)
    expect(n(cerrada.resumen, "gastos.total")).toBe(450)
  })

  it("el cargo de tarjeta se muestra incluido una sola vez y no toca el efectivo", async () => {
    const e = await escenario({ conCargo: true })

    await configurar(e.admin, e.bodega, true)
    await abrir(e.enBodega, 100)
    await vender(e.enBodega, e, 20, { cobros: [electronico("tarjeta", 1000, 17)] })
    await vender(e.enBodega, e, 2)

    const res = r(await estado(e.enBodega))

    expect(n(res, "ventas.tarjeta")).toBe(1017)
    expect(n(res, "ventas.cargo")).toBe(17)
    expect(n(res, "ventas.total")).toBe(1117)
    expect(n(res, "debe_haber")).toBe(200)
  })
})

describe("2. la caja nunca compromete las ventas", () => {
  it("contado, crédito y mixto se venden sin abrir, con caja abierta y después del cierre", async () => {
    const e = await escenario()

    await configurar(e.admin, e.tienda, true)

    const tres = async () => {
      await vender(e.enTienda, e, 2)
      await vender(e.enTienda, e, 2, { forma: "credito" })
      await vender(e.enTienda, e, 2, { cobros: [efectivo(50), electronico("tarjeta", 50)] })
    }

    await tres()
    const caja = await abrir(e.enTienda, 0)
    await tres()
    await cerrar(e.enTienda, caja.id, 300, "")
    await tres()

    expect(await contarVentas(e.empresa)).toBe(9)
  })

  it("con los dos apagados la venta no lee la caja aunque haya una abierta", async () => {
    const e = await escenario()

    await configurar(e.admin, e.tienda, true, true)
    await abrir(e.enTienda, 0)
    await configurar(e.admin, e.tienda, false)
    await vender(e.enTienda, e, 1)

    // La caja quedó abierta: al volver a encender sigue donde estaba.
    await configurar(e.admin, e.tienda, true)
    expect((await estado(e.enTienda)).estado).toBe("abierta")
    expect(n(r(await estado(e.enTienda)), "ventas.efectivo")).toBe(50)
  })

  it("con la ubicación apagada no se abre ni se registran gastos, pero la caja abierta se puede cerrar", async () => {
    const e = await escenario()

    expect((await falla(abrir(e.enTienda, 0))).code).toBe("CJ002")

    await configurar(e.admin, e.tienda, true)
    const caja = await abrir(e.enTienda, 0)
    await configurar(e.admin, e.tienda, false)

    expect((await falla(gasto(e.enTienda, "Agua", 10))).code).toBe("CJ002")
    expect(await cerrar(e.enTienda, caja.id, 0)).toMatchObject({ estado: "cerrada" })
  })
})

describe("4. exigir la apertura", () => {
  it("rechaza sin gastar número ni existencia, y vende en cuanto se abre", async () => {
    const e = await escenario()

    await configurar(e.admin, e.tienda, true, true)
    const antes = await proximoNumero(e.empresa)

    expect((await falla(vender(e.enTienda, e, 1))).code).toBe("CJ001")
    expect((await falla(vender(e.enTienda, e, 1, { forma: "credito" }))).code).toBe("CJ001")
    expect(await proximoNumero(e.empresa)).toEqual(antes)
    expect(await contarVentas(e.empresa)).toBe(0)

    await abrir(e.enTienda, 0)
    await vender(e.enTienda, e, 1)
    expect(await contarVentas(e.empresa)).toBe(1)
  })

  it("solo en la ubicación que lo exige: las demás venden igual", async () => {
    const e = await escenario()

    await configurar(e.admin, e.tienda, true, true)
    await vender(e.enBodega, e, 1)
    await vender(e.enCamion, e, 1)

    expect(await contarVentas(e.empresa)).toBe(2)
  })

  it("un reintento de una venta ya registrada pasa aunque la caja se haya cerrado", async () => {
    const e = await escenario()

    await configurar(e.admin, e.tienda, true, true)
    const caja = await abrir(e.enTienda, 0)
    const clave = randomUUID()
    const primera = await vender(e.enTienda, e, 1, { clave })

    await cerrar(e.enTienda, caja.id, 50)
    const otra = await vender(e.enTienda, e, 1, { clave })

    expect(otra).toMatchObject({ venta_id: primera.venta_id, repetida: true })
  })

  it("la venta sin conexión no se bloquea: se sincroniza sin caja abierta", async () => {
    const e = await escenario()

    await db.query("update ubicaciones set vende_sin_conexion = true where id = $1", [e.camion])
    await configurar(e.admin, e.camion, true, true)

    const ahora = Date.now()
    const venta = await fila(
      e.enCamion.authId,
      `select public.sincronizar_venta_con_medios(
         p_clave_idempotencia => $1, p_usuario_auth => $2, p_ubicacion_id => $3, p_dispositivo => 'DISP0001',
         p_numero_provisional => 'PROV-DISP0001-0001', p_registrada_en => $4, p_reloj_dispositivo => $5, p_tasa_isv => 0,
         p_renglones => $6::jsonb, p_total_cobrado => 100, p_forma_pago => 'contado', p_cliente_id => null,
         p_nombre_cliente => 'Consumidor Final', p_rtn_comprador => '', p_fecha_vencimiento => null, p_nota => '',
         p_cobros => $7::jsonb) as r`,
      [
        `off-DISP0001-${randomUUID()}`, e.enCamion.authId, e.camion,
        new Date(ahora - 5 * 60000).toISOString(), new Date(ahora).toISOString(),
        JSON.stringify([{ producto_id: e.producto, codigo: "X", nombre: "Artículo", cantidad: 2, precio_unitario: 50 }]),
        JSON.stringify([efectivo(100)]),
      ]
    )

    expect(venta.venta_id).toBeTruthy()
    expect(await contarVentas(e.empresa)).toBe(1)
  })
})

describe("5. concurrencia, doble clic y reintentos", () => {
  it("dos aperturas a la vez dejan una sola caja, compartida", async () => {
    const e = await escenario()

    await configurar(e.admin, e.tienda, true)

    const a = await base.conectar()
    const b = await base.conectar()

    try {
      await comoUsuario(a, e.enTienda.authId)
      await comoUsuario(b, e.admin.authId)
      const pidB = (await b.query("select pg_backend_pid() as pid")).rows[0].pid

      await a.query("begin")
      await b.query("begin")
      const primera = (await a.query("select public.abrir_caja(100, '', $1) as r", [randomUUID()])).rows[0].r
      const deB = b.query("select public.abrir_caja(200, '', $1) as r", [randomUUID()])

      await esperarBloqueo(db, pidB)
      await a.query("commit")
      const segunda = (await deB).rows[0].r
      await b.query("commit")

      expect(segunda).toMatchObject({ id: primera.id, ya_abierta: true })
      expect(num((await db.query("select count(*) from cajas where ubicacion_id = $1", [e.tienda])).rows[0].count)).toBe(1)
    } finally {
      await a.end()
      await b.end()
    }
  })

  it("doble clic y reintento con la misma clave no duplican apertura, gasto, retiro ni cierre", async () => {
    const e = await escenario()

    await configurar(e.admin, e.tienda, true)
    const claveA = randomUUID()
    const [a1, a2] = await Promise.all([abrir(e.enTienda, 100, { clave: claveA }), abrir(e.enTienda, 100, { clave: claveA })].map((p) => p.catch((x) => x)))

    expect(a1.id ?? a2.id).toBeTruthy()
    expect((await abrir(e.enTienda, 100, { clave: claveA })).repetida).toBe(true)
    expect((await falla(abrir(e.enTienda, 999, { clave: claveA }))).code).toBe("CJ006")

    const claveG = randomUUID()
    const g1 = await gasto(e.enTienda, "Agua", 10, claveG)
    const g2 = await gasto(e.enTienda, "Agua", 10, claveG)
    expect(g2).toMatchObject({ id: g1.id, repetida: true })
    expect((await falla(gasto(e.enTienda, "Agua", 11, claveG))).code).toBe("CJ006")

    const claveR = randomUUID()
    const r1 = await retiro(e.enTienda, 50, { clave: claveR })
    expect(await retiro(e.enTienda, 50, { clave: claveR })).toMatchObject({ id: r1.id, repetida: true })

    const caja = (await estado(e.enTienda)).caja
    const claveC = randomUUID()
    await cerrar(e.enTienda, caja.id, 40, "", claveC)
    expect(await cerrar(e.enTienda, caja.id, 40, "", claveC)).toMatchObject({ repetida: true })
    expect((await falla(cerrar(e.enTienda, caja.id, 40, "", randomUUID()))).code).toBe("CJ007")

    const cuenta = (await db.query("select tipo, count(*)::int as n from movimientos_de_caja where ubicacion_id = $1 group by tipo order by tipo", [e.tienda])).rows
    expect(cuenta).toEqual([{ tipo: "gasto", n: 1 }, { tipo: "retiro", n: 1 }])
  })

  it("una venta en curso durante el cierre no espera ni falla, y aparece como diferencia posterior", async () => {
    const e = await escenario()

    await configurar(e.admin, e.tienda, true)
    const caja = await abrir(e.enTienda, 0)
    await vender(e.enTienda, e, 2)

    const a = await base.conectar()

    try {
      await comoUsuario(a, e.enTienda.authId)
      await a.query("begin")
      await a.query("select public.registrar_venta_con_medios(p_items => $1::jsonb, p_forma_pago => 'contado', p_cobros => $2::jsonb, p_clave_idempotencia => $3)", [
        JSON.stringify([{ producto_id: e.producto, cantidad: 3 }]),
        JSON.stringify([efectivo(150)]),
        randomUUID(),
      ])

      // El cierre no espera a la venta: termina mientras ella sigue sin confirmar.
      const cerrada = await cerrar(e.admin, caja.id, 100)
      expect(num(cerrada.debe_haber)).toBe(100)

      await a.query("commit")
    } finally {
      await a.end()
    }

    expect(await contarVentas(e.empresa)).toBe(2)

    const d = await detalle(e.enTienda, caja.id)
    expect(num(d.diferencia)).toBe(0)
    expect(d.posterior).toMatchObject({ hay: true })
    expect(num(d.posterior.ventas)).toBe(150)
    expect(num(d.posterior.efectivo)).toBe(150)

    // La caja siguiente empieza en el cierre: no la cuenta otra vez.
    await abrir(e.enTienda, 0)
    expect(n(r(await estado(e.enTienda)), "ventas.total")).toBe(0)
  })
})

describe("6. días, aperturas tardías y cajas sin cerrar", () => {
  it("la apertura tardía cuenta desde el inicio del día y muestra lo vendido antes", async () => {
    const e = await escenario()

    await configurar(e.admin, e.tienda, true)
    await vender(e.enTienda, e, 4)

    const sinAbrir = await estado(e.enTienda)

    expect(sinAbrir.estado).toBe("sin_abrir")
    expect(n(sinAbrir.sin_caja, "ventas.efectivo")).toBe(200)

    await abrir(e.enTienda, 1000)
    const res = r(await estado(e.enTienda))

    expect(n(res, "ventas.efectivo")).toBe(200)
    expect(n(res, "debe_haber")).toBe(1200)
  })

  it("una segunda caja del día incluye las ventas después del cierre", async () => {
    const e = await escenario()

    await configurar(e.admin, e.tienda, true)
    const primera = await abrir(e.enTienda, 0)
    await vender(e.enTienda, e, 1)
    await cerrar(e.enTienda, primera.id, 50)
    await vender(e.enTienda, e, 2)

    const despues = await estado(e.enTienda)

    expect(despues.estado).toBe("cerrada")
    expect(n(despues.sin_caja, "ventas.efectivo")).toBe(100)

    const segunda = await abrir(e.enTienda, 0)

    expect(num(segunda.numero)).toBe(num(primera.numero) + 1)
    expect(n(r(await estado(e.enTienda)), "ventas.efectivo")).toBe(100)
  })

  it("la caja del día anterior sin cerrar se avisa, no se cierra sola y se cierra después con todo lo del cajón", async () => {
    const e = await escenario()

    await configurar(e.admin, e.tienda, true)
    // Abierta ayer (en Honduras) y nadie la cerró.
    const ayer = (
      await db.query(
        `insert into cajas (empresa_id, ubicacion_id, numero, dia, cubre_desde, abierta_en, abierta_por, abierta_por_nombre, efectivo_inicial, clave_apertura)
         values ($1, $2, 1, (now() at time zone 'America/Tegucigalpa')::date - 1,
                 public.inicio_del_dia_en_honduras(now()) - interval '1 day', public.inicio_del_dia_en_honduras(now()) - interval '16 hours',
                 $3, 'Usuario', 300, $4) returning id`,
        [e.empresa, e.tienda, e.admin.usuario, randomUUID()]
      )
    ).rows[0].id

    await vender(e.enTienda, e, 2)
    const est = await estado(e.enTienda)

    expect(est.estado).toBe("abierta")
    expect(est.caja).toMatchObject({ id: ayer, de_otro_dia: true })
    // No se abre otra encima.
    expect((await abrir(e.enTienda, 0)).ya_abierta).toBe(true)

    const cerrada = await cerrar(e.enTienda, ayer, 400)
    expect(num(cerrada.debe_haber)).toBe(400)

    const hoy = await abrir(e.enTienda, 0)
    expect(new Date(hoy.cubre_desde).getTime()).toBe(new Date(cerrada.cerrada_en).getTime())
  })

  it("el cambio de día en Honduras: lo vendido después de un cierre de ayer queda fuera de caja y se ve en el historial", async () => {
    const e = await escenario()

    await configurar(e.admin, e.tienda, true)
    const ayer = (
      await db.query(
        `insert into cajas (empresa_id, ubicacion_id, numero, dia, cubre_desde, abierta_en, abierta_por, abierta_por_nombre, efectivo_inicial, clave_apertura)
         values ($1, $2, 1, (now() at time zone 'America/Tegucigalpa')::date - 1,
                 public.inicio_del_dia_en_honduras(now()) - interval '1 day', public.inicio_del_dia_en_honduras(now()) - interval '16 hours',
                 $3, 'Usuario', 0, $4) returning id`,
        [e.empresa, e.tienda, e.admin.usuario, randomUUID()]
      )
    ).rows[0].id

    await db.query(
      `update cajas set estado = 'cerrada', cerrada_en = public.inicio_del_dia_en_honduras(now()) - interval '1 hour', cerrada_por_nombre = 'Usuario',
         efectivo_contado = 0, debe_haber = 0, diferencia = 0, nota_cierre = '', resumen_cierre = '{}'::jsonb, clave_cierre = $2 where id = $1`,
      [ayer, randomUUID()]
    )

    await vender(e.enTienda, e, 3)
    const hoy = (await db.query("select (now() at time zone 'America/Tegucigalpa')::date as d")).rows[0].d
    const hist = await fila(e.admin.authId, "select public.historial_de_cajas($1::date - 1, $1::date) as r", [hoy])

    expect(hist.cajas).toHaveLength(1)
    expect(hist.fuera_de_caja).toHaveLength(1)
    expect(n(hist.fuera_de_caja[0].resumen, "ventas.efectivo")).toBe(150)

    // Abierta hoy, empieza al inicio del día de hoy, no en el cierre de ayer: y lo de hoy entra en ella.
    const nueva = await abrir(e.enTienda, 0)
    const inicio = (await db.query("select public.inicio_del_dia_en_honduras(now()) as i")).rows[0].i

    expect(new Date(nueva.cubre_desde).getTime()).toBe(inicio.getTime())
    expect(n(r(await estado(e.enTienda)), "ventas.efectivo")).toBe(150)
  })

  it("el inicio del día es el de Honduras (UTC−6)", async () => {
    const { rows } = await db.query(
      "select public.inicio_del_dia_en_honduras('2026-12-28T05:30:00Z') as antes, public.inicio_del_dia_en_honduras('2026-12-28T06:30:00Z') as despues"
    )

    expect(rows[0].antes.toISOString()).toBe("2026-12-27T06:00:00.000Z")
    expect(rows[0].despues.toISOString()).toBe("2026-12-28T06:00:00.000Z")
  })
})

describe("7. otros caminos del dinero, sin duplicar", () => {
  it("una venta anulada deja de contar; con reembolso pendiente queda el aviso", async () => {
    const e = await escenario()

    await configurar(e.admin, e.tienda, true)
    await abrir(e.enTienda, 0)
    const a = await vender(e.enTienda, e, 2)
    const b = await vender(e.enTienda, e, 4)

    await fila(e.enTienda.authId, "select public.anular_venta($1, 'Venta registrada por error', 'no_cobrado', $2) as r", [a.venta_id, randomUUID()])
    await fila(e.enTienda.authId, "select public.anular_venta($1, 'El cliente se arrepintió', 'reembolso_pendiente', $2) as r", [b.venta_id, randomUUID()])

    const res = r(await estado(e.enTienda))

    expect(n(res, "ventas.total")).toBe(0)
    expect(res.avisos.anulaciones_con_reembolso_pendiente).toHaveLength(1)
    expect(num(res.avisos.anulaciones_con_reembolso_pendiente[0].total)).toBe(200)
  })

  it("una anulación después del cierre no cambia la foto: es diferencia posterior", async () => {
    const e = await escenario()

    await configurar(e.admin, e.tienda, true)
    const caja = await abrir(e.enTienda, 0)
    const v = await vender(e.enTienda, e, 2)
    await cerrar(e.enTienda, caja.id, 100)
    await fila(e.enTienda.authId, "select public.anular_venta($1, 'Venta registrada por error', 'no_cobrado', $2) as r", [v.venta_id, randomUUID()])

    const d = await detalle(e.enTienda, caja.id)

    expect(num(d.debe_haber)).toBe(100)
    expect(n(d.resumen, "ventas.total")).toBe(100)
    expect(num(d.posterior.ventas)).toBe(-100)
  })

  it("el reembolso en efectivo de una devolución sale del cajón una vez", async () => {
    const e = await escenario()

    await configurar(e.admin, e.tienda, true)
    await abrir(e.enTienda, 0)
    const v = await vender(e.enTienda, e, 4)

    await fila(e.enTienda.authId, "select public.registrar_devolucion_de_venta($1, 'Lo devolvió', $2::jsonb, null, $3) as r", [
      v.venta_id,
      JSON.stringify([{ producto_id: e.producto, cantidad: 1, condicion: "buen_estado" }]),
      randomUUID(),
    ])
    const clave = randomUUID()
    await fila(e.enTienda.authId, "select public.registrar_reembolso_de_venta($1, 'efectivo', 50, '', $2) as r", [v.venta_id, clave])
    await fila(e.enTienda.authId, "select public.registrar_reembolso_de_venta($1, 'efectivo', 50, '', $2) as r", [v.venta_id, clave])

    const res = r(await estado(e.enTienda))

    expect(n(res, "ventas.efectivo")).toBe(200)
    expect(n(res, "salidas_efectivo.reembolsos")).toBe(50)
    expect(n(res, "debe_haber")).toBe(150)
  })

  it("el abono cuenta donde entró el dinero, y el crédito no se suma", async () => {
    const e = await escenario()

    await configurar(e.admin, e.tienda, true)
    await configurar(e.admin, e.bodega, true)
    await abrir(e.enTienda, 0)
    await abrir(e.enBodega, 0)
    await vender(e.enTienda, e, 10, { forma: "credito" })
    await abonar(e.enTienda, e, 120, [efectivo(70), electronico("transferencia", 50)])

    const t = r(await estado(e.enTienda))
    const b = r(await estado(e.enBodega))

    expect(n(t, "credito.total")).toBe(500)
    expect(n(t, "abonos.efectivo")).toBe(70)
    expect(n(t, "abonos.total")).toBe(120)
    expect(n(t, "ventas.total")).toBe(0)
    expect(n(t, "debe_haber")).toBe(70)
    expect(n(b, "abonos.total")).toBe(0)
  })

  it("liquidaciones: la entrega sale del origen al registrarse y entra al destino al confirmarse; rechazada deja de restar", async () => {
    const e = await escenario()

    await configurar(e.admin, e.tienda, true)
    await configurar(e.admin, e.camion, true)
    await abrir(e.enTienda, 0)
    await abrir(e.enCamion, 1000)

    const liquidacion = async (monto, metodo) =>
      (
        await db.query(
          `insert into liquidaciones_ubicacion (empresa_id, numero, correlativo, origen_id, destino_id, monto, metodo, fecha_efectiva,
             registrada_por, registrada_por_nombre, clave_idempotencia, huella)
           values ($1, $2, $3, $4, $5, $6, $7, current_date, $8, 'Vendedor', $9, 'x') returning id`,
          [e.empresa, `LQ-${randomUUID().slice(0, 6)}`, Math.floor(Math.random() * 1e9) + 1, e.camion, e.tienda, monto, metodo, e.enCamion.usuario, randomUUID()]
        )
      ).rows[0].id

    const efectivoLq = await liquidacion(300, "entrega_en_efectivo")
    await liquidacion(200, "deposito_a_cuenta")
    const rechazada = await liquidacion(100, "entrega_en_efectivo")

    expect(n(r(await estado(e.enCamion)), "salidas_efectivo.liquidaciones_entregadas")).toBe(600)
    expect(n(r(await estado(e.enTienda)), "entradas_efectivo.total")).toBe(0)

    await db.query("update liquidaciones_ubicacion set estado = 'confirmada', resuelta_en = now(), resuelta_por_nombre = 'Admin' where id = $1", [efectivoLq])
    await db.query("update liquidaciones_ubicacion set estado = 'rechazada', resuelta_en = now(), resuelta_por_nombre = 'Admin', motivo_rechazo = 'No llegó' where id = $1", [rechazada])

    expect(n(r(await estado(e.enCamion)), "salidas_efectivo.liquidaciones_entregadas")).toBe(500)
    expect(n(r(await estado(e.enCamion)), "debe_haber")).toBe(500)
    expect(n(r(await estado(e.enTienda)), "entradas_efectivo.total")).toBe(300)
    expect(n(r(await estado(e.enTienda)), "debe_haber")).toBe(300)
  })

  it("el pedido pagado en Bodega y facturado en el camión cuenta en la caja de Bodega", async () => {
    const e = await escenario()

    await configurar(e.admin, e.bodega, true)
    await configurar(e.admin, e.camion, true)
    await abrir(e.enBodega, 0)
    await abrir(e.enCamion, 0)

    const pedido = await fila(
      e.enBodega.authId,
      `select public.entregar_pedido(p_destino => $1, p_cliente_id => $2, p_items => $3::jsonb, p_forma_pago => 'contado',
         p_cobros => $4::jsonb, p_con_isv => true, p_fecha_vencimiento => null, p_nota => '', p_clave_idempotencia => $5) as r`,
      [e.camion, e.cliente, JSON.stringify([{ producto_id: e.producto, cantidad: 2 }]), JSON.stringify([efectivo(100)]), randomUUID()]
    )

    await fila(e.enCamion.authId, "select public.facturar_pedido($1) as r", [pedido.pedido_id])

    const b = r(await estado(e.enBodega))
    const c = r(await estado(e.enCamion))

    expect(n(b, "ventas.efectivo")).toBe(100)
    expect(n(b, "ventas.de_pedidos")).toBe(100)
    expect(n(c, "ventas.total")).toBe(0)
    expect(n(c, "sin_medio.total")).toBe(0)
  })

  it("lo cobrado sin medio se avisa y no entra en el efectivo", async () => {
    const e = await escenario()

    await configurar(e.admin, e.tienda, true)
    await abrir(e.enTienda, 0)
    await ventaPorLaVieja(e.enTienda, e, 2)

    const res = r(await estado(e.enTienda))

    expect(n(res, "sin_medio.total")).toBe(100)
    expect(n(res, "debe_haber")).toBe(0)
  })
})

describe("8. retiros", () => {
  async function conEfectivo(e, monto) {
    await configurar(e.admin, e.tienda, true)
    await abrir(e.enTienda, monto)
  }

  it("no pasa uno mayor que lo disponible; el exacto sí", async () => {
    const e = await escenario()

    await conEfectivo(e, 500)

    const mucho = await falla(retiro(e.enTienda, 500.01))

    expect(mucho.code).toBe("CJ004")
    expect(mucho.message).toContain("500.00")
    expect(num((await retiro(e.enTienda, 500)).debe_haber)).toBe(0)
    expect((await falla(retiro(e.enTienda, 0.01))).code).toBe("CJ004")
  })

  it("dos retiros a la vez: el segundo espera y no pasa si ya no alcanza", async () => {
    const e = await escenario()

    await conEfectivo(e, 500)

    const a = await base.conectar()
    const b = await base.conectar()

    try {
      await comoUsuario(a, e.enTienda.authId)
      await comoUsuario(b, e.admin.authId)
      const pidB = (await b.query("select pg_backend_pid() as pid")).rows[0].pid
      const sql = "select public.registrar_retiro_de_caja('deposito_banco', '', 'Banco', 300, $1) as r"

      await a.query("begin")
      await b.query("begin")
      await a.query(sql, [randomUUID()])
      const deB = b.query(sql, [randomUUID()]).then((x) => ({ x }), (error) => ({ error }))

      await esperarBloqueo(db, pidB)
      await a.query("commit")
      const segunda = await deB
      await b.query("rollback")

      expect(segunda.error?.code).toBe("CJ004")
    } finally {
      await a.end()
      await b.end()
    }

    expect(n(r(await estado(e.enTienda)), "retiros.total")).toBe(300)
  })

  it("piden motivo, quién recibe y detalle si es «Otro»; se anulan con motivo y solo con la caja abierta", async () => {
    const e = await escenario()

    await conEfectivo(e, 500)

    expect((await falla(retiro(e.enTienda, 10, { recibe: "" }))).code).toBe("CJ003")
    expect((await falla(retiro(e.enTienda, 10, { motivo: "otro" }))).code).toBe("CJ003")
    expect((await falla(retiro(e.enTienda, 10, { motivo: "prestamo" }))).code).toBe("CJ003")
    expect((await falla(retiro(e.enTienda, 0))).code).toBe("CJ003")
    expect((await falla(gasto(e.enTienda, "  ", 10))).code).toBe("CJ003")

    const ret = await retiro(e.enTienda, 10, { motivo: "otro", detalle: "Pago de flete", recibe: "Transportes" })

    expect(ret).toMatchObject({ motivo: "otro", descripcion: "Pago de flete", recibe: "Transportes" })
    expect((await falla(anular(e.enTienda, ret.id, " "))).code).toBe("CJ003")
    expect(await anular(e.enTienda, ret.id, "Error")).toMatchObject({ anulado: true })
    expect(await anular(e.enTienda, ret.id, "Error")).toMatchObject({ repetida: true })
    expect((await falla(anular(e.enTienda, ret.id, "Otro motivo"))).code).toBe("CJ007")

    const g = await gasto(e.enTienda, "Agua", 10)
    await cerrar(e.enTienda, (await estado(e.enTienda)).caja.id, 490)

    expect((await falla(anular(e.enTienda, g.id))).code).toBe("CJ007")
    expect((await falla(gasto(e.enTienda, "Agua", 10))).code).toBe("CJ005")
  })
})

describe("9. permisos", () => {
  it("vendedor de otra ubicación, contador, sin permiso de facturar y otra empresa", async () => {
    const e = await escenario()

    await configurar(e.admin, e.tienda, true)
    const caja = await abrir(e.enTienda, 100)
    const g = await gasto(e.enTienda, "Agua", 10)

    // Otra ubicación: ni ve ni opera la de la tienda.
    expect((await falla(estado(e.enBodega, e.tienda))).code).toBe("42501")
    expect((await falla(detalle(e.enBodega, caja.id))).code).toBe("42501")
    expect((await falla(cerrar(e.enBodega, caja.id, 90))).code).toBe("42501")
    expect((await falla(anular(e.enBodega, g.id))).code).toBe("42501")
    expect((await como(e.enBodega.authId, "select id from cajas")).rows).toHaveLength(0)

    // El contador consulta y no opera.
    expect((await estado(e.contador, e.tienda)).estado).toBe("abierta")
    expect((await detalle(e.contador, caja.id)).id).toBe(caja.id)
    expect((await falla(cerrar(e.contador, caja.id, 90))).code).toBe("42501")
    expect((await falla(abrir(e.contador, 0, { ubicacion: e.tienda }))).code).toBe("42501")
    expect((await como(e.contador.authId, "select id from cajas")).rows).toHaveLength(1)

    // Sin permiso de facturar en su misma ubicación.
    expect((await falla(estado(e.sinPos))).code).toBe("42501")
    expect((await falla(gasto(e.sinPos, "Agua", 10))).code).toBe("42501")

    // Otra empresa.
    expect((await falla(estado(e.otra, e.tienda))).code).toBe("42501")
    expect((await falla(detalle(e.otra, caja.id))).code).toBe("42501")
    expect((await como(e.otra.authId, "select id from cajas")).rows).toHaveLength(0)

    // Nadie escribe directo en las tablas.
    expect((await falla(como(e.admin.authId, "update cajas set efectivo_inicial = 0 where id = $1", [caja.id]))).code).toBe("42501")
    expect((await falla(como(e.admin.authId, "delete from movimientos_de_caja where id = $1", [g.id]))).code).toBe("42501")

    // El administrador opera la de cualquier ubicación indicándola.
    await configurar(e.admin, e.camion, true)
    expect((await abrir(e.admin, 0, { ubicacion: e.camion })).ubicacion_id).toBe(e.camion)
  })

  it("una caja cerrada no se modifica ni se borra; el administrador agrega una corrección aparte", async () => {
    const e = await escenario()

    await configurar(e.admin, e.tienda, true)
    const caja = await abrir(e.enTienda, 100)
    await cerrar(e.enTienda, caja.id, 90, "Faltan 10")

    expect((await falla(db.query("update cajas set efectivo_contado = 100 where id = $1", [caja.id]))).code).toBe("CJ007")
    expect((await falla(db.query("delete from cajas where id = $1", [caja.id]))).code).toBe("42501")
    expect((await falla(fila(e.enTienda.authId, "select public.corregir_caja($1, 'Se encontraron 10', 100, $2) as r", [caja.id, randomUUID()]))).code).toBe("42501")

    const clave = randomUUID()
    const k = await fila(e.admin.authId, "select public.corregir_caja($1, 'Se encontraron 10 en el cajón', 100, $2) as r", [caja.id, clave])

    expect(num(k.diferencia)).toBe(0)
    expect((await fila(e.admin.authId, "select public.corregir_caja($1, 'Se encontraron 10 en el cajón', 100, $2) as r", [caja.id, clave])).repetida).toBe(true)

    const d = await detalle(e.contador, caja.id)

    expect(num(d.diferencia)).toBe(-10)
    expect(d.correcciones).toHaveLength(1)
    expect(d.correcciones[0]).toMatchObject({ motivo: "Se encontraron 10 en el cajón" })
  })
})

describe("10. importes grandes", () => {
  it("cuadra con millones sin perder centavos", async () => {
    const e = await escenario()

    await configurar(e.admin, e.tienda, true)
    const caja = await abrir(e.enTienda, 9876543.21)
    await gasto(e.enTienda, "Compra grande ".repeat(20).trim(), 1234567.89)
    const cerrada = await cerrar(e.enTienda, caja.id, 8641975.32)

    expect(num(cerrada.debe_haber)).toBe(8641975.32)
    expect(num(cerrada.diferencia)).toBe(0)
  })
})

describe("historial", () => {
  it("el vendedor ve solo su ubicación; el administrador y el contador, todas o la que pidan", async () => {
    const e = await escenario()

    await configurar(e.admin, e.tienda, true)
    await configurar(e.admin, e.bodega, true)
    await abrir(e.enTienda, 0)
    await abrir(e.enBodega, 0)

    const hoy = (await db.query("select (now() at time zone 'America/Tegucigalpa')::date as d")).rows[0].d
    const de = async (quien, ubicacion = null) => (await fila(quien.authId, "select public.historial_de_cajas($1, $1, $2) as r", [hoy, ubicacion])).cajas

    expect((await de(e.enTienda)).map((c) => c.ubicacion_id)).toEqual([e.tienda])
    expect((await de(e.enTienda, e.bodega)).map((c) => c.ubicacion_id)).toEqual([e.tienda])
    expect(await de(e.admin)).toHaveLength(2)
    expect(await de(e.contador)).toHaveLength(2)
    expect((await de(e.contador, e.bodega)).map((c) => c.ubicacion_id)).toEqual([e.bodega])
    expect((await falla(fila(e.otra.authId, "select public.historial_de_cajas($1, $1, $2) as r", [hoy, e.tienda]))).code).toBe("42501")
  })
})
