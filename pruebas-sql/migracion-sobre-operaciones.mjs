/*
  Ayudantes de las pruebas que aplican una migración sobre una base que ya tiene
  operaciones, como en producción: base, escenario, una venta con la versión publicada
  y el código de las funciones para comparar lo que cambió.
*/

import { randomUUID } from "node:crypto"
import { beforeAll, afterAll } from "vitest"

import { levantarBase, consultarComo, filaComo } from "./arnes.mjs"
import { escenarioSinConexion } from "./escenario-sin-conexion.mjs"

// Levanta la base hasta `hasta` y arma el escenario; el contexto se llena en beforeAll.
export function baseConOperaciones(hasta) {
  const contexto = {}

  beforeAll(async () => {
    contexto.base = await levantarBase({ hasta })
    contexto.db = contexto.base.admin
    contexto.e = await escenarioSinConexion(contexto.db, { enCamion1: 100 })
  }, 180000)

  afterAll(async () => {
    await contexto.base?.cerrar()
  })

  return contexto
}

// Una venta tal como la manda la versión publicada del POS.
export async function venderComoLaVersionPublicada({ db, e }, cobros, clave = null) {
  const { rows } = await consultarComo(
    db,
    e.vendedor.authId,
    `select public.registrar_venta_con_medios(
       p_items => $1::jsonb, p_forma_pago => 'contado', p_cobros => $2::jsonb,
       p_cliente_id => $3, p_clave_idempotencia => $4) as r`,
    [JSON.stringify([{ producto_id: e.cargador.id, cantidad: 1 }]), JSON.stringify(cobros), e.clienteId, clave]
  )

  return rows[0].r
}

/*
  Lo que muestran las pantallas antes y después de la migración: la caja, el
  control de liquidaciones, los avisos, el detalle de un pedido y la bandeja.
*/
export async function salidasDeLaAplicacion({ db, e }, pedidoId) {
  const r = (authId, consulta, valores) => filaComo(db, authId, consulta, valores)

  return {
    diario: await r(e.admin.authId, "select public.reporte_diario_de_caja() as r"),
    medios: await r(e.admin.authId, "select public.reporte_medios_de_caja() as r"),
    control: await r(e.admin.authId, "select public.control_de_liquidaciones() as r"),
    avisos: await r(e.vendedor.authId, "select public.avisos_de_pedidos() as r"),
    detalle: await r(e.vendedor.authId, "select public.detalle_de_pedido($1) as r", [pedidoId]),
    bandeja: await r(e.vendedor.authId, "select public.bandeja_de_pedidos('recibidos', 'todos') as r"),
  }
}

/*
  Un pedido de una unidad del cargador que `entrega` (Camión 02) le entrega a
  Camión 01 y cobra; a crédito vence en 2030. Devuelve la función que lo pide.
*/
export const pedirEntrega =
  ({ db, e }, entrega) =>
  (forma, cobros) =>
    filaComo(
      db,
      entrega.authId,
      `select public.entregar_pedido(p_destino => $1, p_cliente_id => $2, p_items => $3::jsonb, p_forma_pago => $4,
         p_cobros => $5::jsonb, p_fecha_vencimiento => $6, p_clave_idempotencia => $7) as r`,
      [e.camion1, e.clienteId, JSON.stringify([{ producto_id: e.cargador.id, cantidad: 1 }]), forma, JSON.stringify(cobros), forma === "credito" ? "2030-01-01" : null, randomUUID()]
    )

export const firmaDe = async (db, nombre) =>
  (await db.query("select oid::regprocedure::text as firma from pg_proc where proname = $1 and pronamespace = 'public'::regnamespace", [nombre])).rows[0].firma

export const cuerpoDe = async (db, firma) =>
  (await db.query("select replace(prosrc, chr(13), '') as cuerpo from pg_proc where oid = $1::regprocedure", [firma])).rows[0].cuerpo

// Quita los comentarios /* … */ recorriendo el texto una vez, sin expresiones regulares.
function sinComentariosDeBloque(texto) {
  let resultado = ""
  let desde = 0

  for (let inicio = texto.indexOf("/*"); inicio !== -1; inicio = texto.indexOf("/*", desde)) {
    const fin = texto.indexOf("*/", inicio + 2)

    resultado += texto.slice(desde, inicio)

    if (fin === -1) return resultado

    desde = fin + 2
  }

  return resultado + texto.slice(desde)
}

// Sin comentarios ni espacios de más: lo que se compara es el código.
export const soloCodigo = (cuerpo) =>
  sinComentariosDeBloque(cuerpo)
    .split("\n")
    .map((linea) => (linea.includes("--") ? linea.slice(0, linea.indexOf("--")) : linea))
    .join(" ")
    .split(/\s+/)
    .filter(Boolean)
    .join(" ")

// Un reintento de la venta guardada antes de migrar, y una nueva: las dos como siempre.
export async function siguenVendiendoIgual(contexto, clave) {
  const tarjeta = [{ medio: "tarjeta", monto: 115, referencia: "", cargo: 8.05 }]
  const repetida = await venderComoLaVersionPublicada(contexto, tarjeta, clave)
  const nueva = await venderComoLaVersionPublicada(contexto, [{ medio: "efectivo", monto: 115 }])

  return { repetida, nueva }
}

// Lo que una migración no debe cambiar. `detalle` elige las columnas que ya existían.
export async function fotoDeDatos({ db, e }, { detalle = "*", tablas = [] } = {}) {
  const filas = async (consulta, valores) => (await db.query(consulta, valores)).rows
  const foto = {
    ventas: await filas("select * from ventas order by id"),
    detalle: await filas(`select ${detalle} from detalle_venta order by id`),
    correlativos: await filas("select proximo_correlativo_factura, proximo_correlativo_interno from empresas where id = $1", [e.empresa]),
    inventario: await filas("select * from inventario_ubicacion order by ubicacion_id, producto_id"),
  }

  for (const tabla of ["cobros_por_medio", "clientes", "productos", ...tablas]) {
    foto[tabla] = await filas(`select * from ${tabla} order by id`)
  }

  return foto
}

/*
  La estructura de `public` para comparar antes y después de una migración: cada
  función (cuerpo, modo, search_path, permisos de ejecución y resultado), las políticas,
  los disparadores, las columnas, las restricciones, los índices y los privilegios.
*/
export async function estructuraPublica(db) {
  const filas = async (consulta) => (await db.query(consulta)).rows

  return {
    funciones: await filas(`select replace(p.oid::regprocedure::text, 'public.', '') as firma, md5(p.prosrc) as cuerpo, p.prosecdef,
                                   p.provolatile, p.proconfig::text as config, p.proacl::text as acl, pg_get_function_result(p.oid) as resultado
                              from pg_proc p where p.pronamespace = 'public'::regnamespace order by 1`),
    politicas: await filas("select tablename, policyname, cmd, roles::text, qual, with_check from pg_policies where schemaname = 'public' order by 1, 2"),
    disparadores: await filas(`select tgrelid::regclass::text as tabla, tgname as nombre, tgenabled::text as estado from pg_trigger
                                where not tgisinternal and tgrelid::regclass::text not like 'auth.%' order by 1, 2`),
    columnas: await filas(`select table_name as tabla, column_name as columna, data_type as tipo, is_nullable as nula, column_default as omision
                             from information_schema.columns where table_schema = 'public' order by 1, 2`),
    restricciones: await filas(`select conrelid::regclass::text as tabla, conname as nombre, pg_get_constraintdef(oid) as definicion
                                  from pg_constraint where connamespace = 'public'::regnamespace order by 1, 2`),
    indices: await filas("select tablename as tabla, indexname as nombre, indexdef as definicion from pg_indexes where schemaname = 'public' order by 1, 2"),
    privilegios: await filas(`select table_name as tabla, grantee as rol, privilege_type as privilegio
                                from information_schema.role_table_grants where table_schema = 'public' order by 1, 2, 3`),
  }
}
