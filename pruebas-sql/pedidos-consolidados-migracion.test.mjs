/*
  0061 aplicada sobre una base con la 0060 y operaciones, como en producción: una venta,
  un pedido facturado, uno pendiente y uno a crédito con prima. La migración agrega
  tablas, columnas vacías y funciones; reescribe solo las ocho funciones que iban de la
  factura al pedido. Ninguna fila cambia, las pantallas de la versión publicada dan lo
  mismo (salvo el campo nuevo «consolidado», vacío) y se puede aplicar otra vez.
*/

import { randomUUID } from "node:crypto"

import { describe, it, expect, beforeAll } from "vitest"

import { aplicarMigracion, filaComo } from "./arnes.mjs"
import { crearVendedor } from "./fixtures.mjs"
import { baseConOperaciones, fotoDeDatos, pedirEntrega, salidasDeLaAplicacion } from "./migracion-sobre-operaciones.mjs"

const contexto = baseConOperaciones("0060_clientes_del_destino_para_pedidos.sql")
const MIGRACION = "0061_pedidos_consolidados.sql"
const TABLAS = ["pagos", "abonos", "pedidos_ubicacion", "pedido_detalle", "eventos_de_pedido", "anulaciones_venta", "devoluciones_de_venta", "clientes_ubicaciones"]

const NUEVAS = [
  "agregar_envio(pedidos_consolidados,uuid,usuarios)",
  "anulacion_de_consolidado_por_su_ruta()",
  "anular_factura_de_consolidado(uuid,text,text)",
  "bandeja_de_consolidados(text)",
  "cancelar_consolidado(uuid,text,jsonb,text)",
  "cerrar_consolidado(uuid)",
  "consolidado_del_envio(uuid)",
  "consolidado_solo_avanza()",
  "consolidado_visible(uuid,uuid)",
  "consolidados_abiertos(uuid,uuid)",
  "crear_consolidado(pedidos_ubicacion,usuarios,text,text)",
  "cuentas_de_consolidado(uuid)",
  "detalle_de_consolidado(uuid)",
  "entregar_envio(uuid,uuid,jsonb,text,jsonb,boolean,date,text,text,text,uuid,uuid)",
  "envio_de_consolidado_solo_se_retira()",
  "envio_sale_del_consolidado()",
  "factura_del_pedido_valida()",
  "facturar_consolidado(uuid,date)",
  "incorporar_pedido_a_consolidado(uuid,uuid,uuid,text)",
  "motivo_de_incompatibilidad(pedidos_ubicacion,pedidos_consolidados)",
  "productos_con_su_envio(uuid,jsonb)",
  "renglones_de_la_venta(uuid)",
  "usuario_de_consolidados(text)",
]

const REESCRITAS = [
  "bandeja_de_pedidos(text,text)",
  "caja_de_pedidos_del_dia(timestamp with time zone,timestamp with time zone,uuid)",
  "devolucion_de_venta(uuid)",
  "dinero_de_la_venta(uuid)",
  "registrar_devolucion_de_venta(uuid,text,jsonb,uuid,text)",
  "reporte_medios_de_caja_base(date,uuid)",
  "resumen_de_pedido(uuid)",
  "venta_con_cliente_de_cartera()",
]

const filas = async (consulta, valores) => (await contexto.db.query(consulta, valores)).rows
const como = (authId, consulta, valores) => filaComo(contexto.db, authId, consulta, valores)

const funciones = () =>
  filas(`select replace(p.oid::regprocedure::text, 'public.', '') as firma, md5(p.prosrc) as cuerpo, p.prosecdef, p.provolatile,
                p.proconfig::text as config, p.proacl::text as acl
           from pg_proc p where p.pronamespace = 'public'::regnamespace order by 1`)

const politicas = () => filas("select tablename, policyname, cmd, roles::text, qual, with_check from pg_policies where schemaname = 'public' order by 1, 2")

// Los datos sin las columnas nuevas (vacías): así se ve que no cambió ninguna fila.
const sinColumnasNuevas = (foto) => ({
  ...foto,
  ventas: foto.ventas.map(({ consolidado_id, ...resto }) => resto),
  detalle: foto.detalle.map(({ pedido_id, ...resto }) => resto),
})

// Lo que agrega la 0061 a las salidas de siempre: «consolidado», vacío en los pedidos de antes.
const sinCamposNuevos = (salidas) =>
  JSON.parse(JSON.stringify(salidas), (clave, valor) => (clave === "consolidado" && valor === null ? undefined : valor))

describe("la 0061 sobre una base con la 0060 y operaciones", () => {
  let antes
  let funcionesAntes
  let politicasAntes
  let salidasAntes
  let pendiente

  beforeAll(async () => {
    const { db, e } = contexto
    const entrega = await crearVendedor(db, { empresa: e.empresa, ubicacion: e.camion2, permisos: ["pos"] })
    const destino = await crearVendedor(db, { empresa: e.empresa, ubicacion: e.camion1, permisos: ["pos"] })
    const pedir = pedirEntrega(contexto, entrega)

    await como(
      e.vendedor.authId,
      `select public.registrar_venta_con_medios(p_items => $1::jsonb, p_forma_pago => 'contado', p_cobros => $2::jsonb,
         p_cliente_id => $3, p_clave_idempotencia => $4) as r`,
      [JSON.stringify([{ producto_id: e.cargador.id, cantidad: 1 }]), JSON.stringify([{ medio: "efectivo", monto: 115 }]), e.clienteId, randomUUID()]
    )

    const facturado = await pedir("credito", [{ medio: "efectivo", monto: 20 }])
    await como(destino.authId, "select public.facturar_pedido($1) as r", [facturado.pedido_id])
    pendiente = await pedir("contado", [{ medio: "efectivo", monto: 115 }])

    antes = sinColumnasNuevas(await fotoDeDatos(contexto, { tablas: TABLAS }))
    funcionesAntes = await funciones()
    politicasAntes = await politicas()
    salidasAntes = await salidasDeLaAplicacion(contexto, facturado.pedido_id)

    await aplicarMigracion(db, MIGRACION)
  })

  it("agrega sus funciones, reescribe solo las ocho que iban de la factura al pedido y deja las demás idénticas", async () => {
    const despues = await funciones()
    const nuevas = despues.filter((f) => !funcionesAntes.some((a) => a.firma === f.firma)).map((f) => f.firma)
    const cambiadas = despues.filter((f) => funcionesAntes.some((a) => a.firma === f.firma && JSON.stringify(a) !== JSON.stringify(f))).map((f) => f.firma)

    expect(nuevas.sort()).toEqual(NUEVAS)
    expect(cambiadas.sort()).toEqual(REESCRITAS)
    expect(funcionesAntes.filter((a) => !despues.some((f) => f.firma === a.firma))).toEqual([])
  })

  it("las reescritas conservan su seguridad, volatilidad, configuración y privilegios", async () => {
    const despues = await funciones()

    for (const firma of REESCRITAS) {
      const { cuerpo: _a, ...antesSinCuerpo } = funcionesAntes.find((f) => f.firma === firma)
      const { cuerpo: _d, ...despuesSinCuerpo } = despues.find((f) => f.firma === firma)

      expect(despuesSinCuerpo).toEqual(antesSinCuerpo)
    }
  })

  it("no cambia ninguna fila ni las políticas existentes", async () => {
    expect(sinColumnasNuevas(await fotoDeDatos(contexto, { tablas: TABLAS }))).toEqual(antes)

    const despues = await politicas()

    expect(despues.filter((p) => !["pedidos_consolidados", "envios_de_consolidado"].includes(p.tablename))).toEqual(politicasAntes)
  })

  it("las pantallas de la versión publicada dan lo mismo", async () => {
    const facturado = (await filas("select id from pedidos_ubicacion where estado = 'facturado' order by entregado_en desc limit 1"))[0].id

    expect(sinCamposNuevos(await salidasDeLaAplicacion(contexto, facturado))).toEqual(sinCamposNuevos(salidasAntes))
  })

  it("se puede aplicar otra vez sin cambiar nada", async () => {
    const funcionesDespues = await funciones()
    const politicasDespues = await politicas()

    await aplicarMigracion(contexto.db, MIGRACION)

    expect(await funciones()).toEqual(funcionesDespues)
    expect(await politicas()).toEqual(politicasDespues)
    expect(sinColumnasNuevas(await fotoDeDatos(contexto, { tablas: TABLAS }))).toEqual(antes)
  })

  it("la versión publicada sigue facturando el pedido pendiente de antes como siempre", async () => {
    const { db, e } = contexto
    const destino = await crearVendedor(db, { empresa: e.empresa, ubicacion: e.camion1, permisos: ["pos"] })
    const f = await como(destino.authId, "select public.facturar_pedido($1) as r", [pendiente.pedido_id])
    const venta = (await filas("select pedido_id, consolidado_id from ventas where id = $1", [f.venta_id]))[0]

    expect(venta).toEqual({ pedido_id: pendiente.pedido_id, consolidado_id: null })
  })
})
