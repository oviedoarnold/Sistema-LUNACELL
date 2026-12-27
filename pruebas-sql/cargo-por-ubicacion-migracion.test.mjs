/*
  0067 aplicada sobre una base con la 0066 y operaciones, como llegaría a producción.
  Deja todas las ubicaciones cobrando el porcentaje adicional, no cambia ventas, cobros,
  contadores, porcentajes ni permisos, la versión publicada (`main`) sigue vendiendo,
  cobrando abonos y entregando pedidos igual, y se puede aplicar otra vez.
*/

import { randomUUID } from "node:crypto"
import { describe, it, expect, beforeAll } from "vitest"

import { aplicarMigracion, filaComo } from "./arnes.mjs"
import { crearVendedor } from "./fixtures.mjs"
import { baseConOperaciones, fotoDeDatos, pedirEntrega, venderComoLaVersionPublicada } from "./migracion-sobre-operaciones.mjs"

const contexto = baseConOperaciones("0066_razon_social_y_correo_de_la_empresa.sql")
const MIGRACION = "0067_cargo_por_ubicacion.sql"

// Un cargador de 100 con ISV: 115, y el 1.7 % de la versión publicada.
const TARJETA = [{ medio: "tarjeta", monto: 115, referencia: "", tasa: 1.7, cargo: 1.96 }]

const filas = async (consulta, valores) => (await contexto.db.query(consulta, valores)).rows

const ubicacionesSinLoNuevo = async () =>
  (await filas("select to_jsonb(u) - 'cobra_cargo' as fila from ubicaciones u order by id")).map((f) => f.fila)

const empresas = () => filas("select id, tasa_cargo_tarjeta, tasa_cargo_enlace, proximo_correlativo_factura, proximo_correlativo_interno from empresas order by id")

const permisosDeUbicaciones = () =>
  filas("select policyname, cmd, qual, with_check from pg_policies where tablename = 'ubicaciones' order by policyname")

const ventaGuardada = (id) =>
  filas("select total::float8 as total, cargo_por_medio::float8 as cargo, tasa_cargo::float8 as tasa from ventas where id = $1", [id])

describe("0067: el porcentaje adicional por ubicación", () => {
  let antes
  let ventaAnterior

  beforeAll(async () => {
    ventaAnterior = await venderComoLaVersionPublicada(contexto, TARJETA)

    antes = {
      datos: await fotoDeDatos(contexto, { tablas: ["pagos", "cambios_de_cargo_por_medio"] }),
      ubicaciones: await ubicacionesSinLoNuevo(),
      empresas: await empresas(),
      politicas: await permisosDeUbicaciones(),
    }

    await aplicarMigracion(contexto.db, MIGRACION)
  })

  it("deja todas las ubicaciones cobrando, sin historial", async () => {
    expect(await filas("select count(*)::int as n from ubicaciones where not cobra_cargo")).toEqual([{ n: 0 }])
    expect(await filas("select count(*)::int as n from cambios_de_cargo_por_ubicacion")).toEqual([{ n: 0 }])
  })

  it("no cambia ventas, cobros, contadores, porcentajes ni políticas de las ubicaciones", async () => {
    expect(await fotoDeDatos(contexto, { tablas: ["pagos", "cambios_de_cargo_por_medio"] })).toEqual(antes.datos)
    expect(await ubicacionesSinLoNuevo()).toEqual(antes.ubicaciones)
    expect(await empresas()).toEqual(antes.empresas)
    expect(await permisosDeUbicaciones()).toEqual(antes.politicas)
    expect(await ventaGuardada(ventaAnterior.venta_id)).toEqual([{ total: 115, cargo: 1.96, tasa: 1.7 }])
  })

  it("la versión publicada sigue vendiendo con el 1.7 % en todas las ubicaciones, también un reintento", async () => {
    const clave = randomUUID()
    const nueva = await venderComoLaVersionPublicada(contexto, TARJETA, clave)
    const repetida = await venderComoLaVersionPublicada(contexto, TARJETA, clave)

    expect(repetida.venta_id).toBe(nueva.venta_id)
    expect(await ventaGuardada(nueva.venta_id)).toEqual([{ total: 115, cargo: 1.96, tasa: 1.7 }])
  })

  it("la versión publicada sigue cobrando abonos y entregando pedidos con el 1.7 %", async () => {
    const { db, e } = contexto

    await db.query(
      "insert into permisos_usuario (usuario_id, empresa_id, seccion) values ($1, $2, 'sales-history') on conflict do nothing",
      [e.vendedor.usuario, e.empresa]
    )

    const credito = await filaComo(
      db,
      e.vendedor.authId,
      `select public.registrar_venta_con_medios(p_items => $1::jsonb, p_forma_pago => 'credito', p_cobros => '[]'::jsonb,
         p_cliente_id => $2, p_fecha_vencimiento => '2030-01-01') as r`,
      [JSON.stringify([{ producto_id: e.cargador.id, cantidad: 1 }]), e.clienteId]
    )
    const pago = await filaComo(
      db,
      e.vendedor.authId,
      "select public.registrar_abono_de_cuenta($1, 100, $2::jsonb, $3) as r",
      [e.clienteId, JSON.stringify([{ medio: "enlace", monto: 100, referencia: "", tasa: 1.7, cargo: 1.7 }]), randomUUID()]
    )

    expect(credito.venta_id).toBeTruthy()
    expect(await filas("select cargo_por_medio::float8 as cargo, tasa_cargo::float8 as tasa from pagos where id = $1", [pago.pago_id])).toEqual([
      { cargo: 1.7, tasa: 1.7 },
    ])

    const entregaCamion2 = await crearVendedor(db, { empresa: e.empresa, ubicacion: e.camion2, permisos: ["pos"] })
    const pedido = await pedirEntrega(contexto, entregaCamion2)("contado", TARJETA)

    expect(await filas("select cargo_por_medio::float8 as cargo, tasa_cargo::float8 as tasa from pedidos_ubicacion where id = $1", [pedido.pedido_id])).toEqual([
      { cargo: 1.96, tasa: 1.7 },
    ])
  })

  it("una ubicación creada después de instalar también nace cobrando", async () => {
    const { rows } = await contexto.db.query(
      "insert into ubicaciones (empresa_id, nombre, tipo) values ($1, 'Camión 03', 'camion') returning cobra_cargo",
      [contexto.e.empresa]
    )

    expect(rows).toEqual([{ cobra_cargo: true }])
  })

  it("se puede aplicar otra vez sin cambiar lo decidido", async () => {
    const { db, e } = contexto

    await filaComo(db, e.admin.authId, "select public.configurar_cargo_de_ubicacion($1, false) as r", [e.tienda])
    await aplicarMigracion(db, MIGRACION)

    expect(await filas("select cobra_cargo from ubicaciones where id = $1", [e.tienda])).toEqual([{ cobra_cargo: false }])
    expect(await filas("select count(*)::int as n from cambios_de_cargo_por_ubicacion")).toEqual([{ n: 1 }])
  })
})
