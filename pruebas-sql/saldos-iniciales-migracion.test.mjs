/*
  0058 aplicada sobre una base con la 0057 y operaciones, como en producción: una
  venta a crédito y un cobro con medios hechos con la versión publicada. Ninguna fila
  cambia; las funciones que no se reemplazan quedan idénticas; las tablas existentes
  conservan políticas, privilegios y RLS; los reportes dicen lo mismo; la versión
  publicada sigue cobrando igual (su respuesta solo gana el campo «tipo»).
*/

import { randomUUID } from "node:crypto"

import { describe, it, expect, beforeAll } from "vitest"

import { aplicarMigracion, filaComo } from "./arnes.mjs"
import { baseConOperaciones, fotoDeDatos } from "./migracion-sobre-operaciones.mjs"

const contexto = baseConOperaciones("0057_precios_especiales_vendedores.sql")
const MIGRACION = "0058_saldos_iniciales_cuentas_por_cobrar.sql"
const TABLAS = ["pagos", "abonos", "movimientos_inventario", "traslados", "precios_por_cliente"]
const NUEVAS = ["saldos_iniciales_cliente", "abonos_saldo_inicial", "cambios_saldo_inicial"]
const REEMPLAZADAS = ["registrar_pago_cliente", "guardar_cobros_de_pago", "registrar_devolucion_de_venta", "reporte_diario", "reporte_medios_de_pago"]
const DEVOLUCION = "registrar_devolucion_de_venta(uuid,text,jsonb,uuid,text)"

const filas = async (consulta, valores) => (await contexto.db.query(consulta, valores)).rows
const como = (authId, consulta, valores) => filaComo(contexto.db, authId, consulta, valores)

const funciones = () =>
  filas(`select p.oid::regprocedure::text as firma, replace(p.prosrc, chr(13), '') as cuerpo, p.prosecdef, p.provolatile,
                p.proconfig::text as config, p.proacl::text as acl, p.proowner::regrole::text as dueno
           from pg_proc p where p.pronamespace = 'public'::regnamespace order by 1`)

const fuera = (lista, tablas) => lista.filter((x) => !tablas.includes(x.tablename ?? x.table_name ?? x.relname ?? x.tabla))

const permisosDeLaBase = async () => ({
  politicas: fuera(await filas("select tablename, policyname, cmd, roles::text, qual, with_check from pg_policies where schemaname = 'public' order by 1, 2"), NUEVAS),
  tablas: fuera(await filas("select table_name, grantee, privilege_type from information_schema.role_table_grants where table_schema = 'public' order by 1, 2, 3"), NUEVAS),
  columnas: fuera(await filas("select table_name, column_name, grantee, privilege_type from information_schema.column_privileges where table_schema = 'public' order by 1, 2, 3, 4"), NUEVAS),
  rls: fuera(await filas("select relname, relrowsecurity, relforcerowsecurity from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' order by 1"), NUEVAS),
  disparadores: fuera(await filas(`select tgrelid::regclass::text as tabla, tgname, pg_get_triggerdef(oid) as def from pg_trigger
                                    where not tgisinternal and tgrelid::regclass::text not like '%.%' order by 1, 2`), NUEVAS),
  restricciones: await filas(`select conrelid::regclass::text as tabla, conname, pg_get_constraintdef(oid) as def from pg_constraint
                               where connamespace = 'public'::regnamespace and conrelid::regclass::text <> all ($1) order by 1, 2`, [NUEVAS]),
  asignados: await filas("select usuario_id, empresa_id, seccion from permisos_usuario order by 1, 3"),
})

const reportes = async (e) => ({
  diario: await como(e.admin.authId, "select public.reporte_diario_de_caja() as r"),
  medios: await como(e.admin.authId, "select public.reporte_medios_de_caja() as r"),
})

const cobrarComoAntes = (e, monto, cobros, clave) =>
  como(e.vendedor.authId, "select public.registrar_pago_con_medios($1, $2, $3::jsonb, $4) as r", [e.clienteId, monto, JSON.stringify(cobros), clave])

describe("la 0058 sobre una base con ventas a crédito y cobros", () => {
  let antes
  let funcionesAntes
  let permisosAntes
  let reportesAntes
  let respuestaAntes
  let clave

  beforeAll(async () => {
    const { db, e } = contexto

    await db.query("insert into permisos_usuario (usuario_id, empresa_id, seccion) values ($1, $2, 'sales-history')", [e.vendedor.usuario, e.empresa])
    await como(
      e.vendedor.authId,
      `select public.registrar_venta_con_medios(p_items => $1::jsonb, p_forma_pago => 'credito', p_cobros => null,
         p_cliente_id => $2, p_fecha_vencimiento => '2030-01-01') as r`,
      [JSON.stringify([{ producto_id: e.cargador.id, cantidad: 2 }]), e.clienteId]
    )

    clave = randomUUID()
    respuestaAntes = await cobrarComoAntes(e, 100, [{ medio: "tarjeta", monto: 100, cargo: 1.7, referencia: "AUT-1" }], clave)

    antes = await fotoDeDatos(contexto, { tablas: TABLAS })
    funcionesAntes = await funciones()
    permisosAntes = await permisosDeLaBase()
    reportesAntes = await reportes(e)

    await aplicarMigracion(db, MIGRACION)
  })

  it("no cambia ninguna fila y las tablas nuevas empiezan vacías", async () => {
    expect(await fotoDeDatos(contexto, { tablas: TABLAS })).toEqual(antes)

    for (const tabla of NUEVAS) {
      expect(await filas(`select count(*)::int as n from ${tabla}`)).toEqual([{ n: 0 }])
    }
  })

  it("las funciones que no se reemplazan quedan idénticas; las anteriores siguen, renombradas, con su código", async () => {
    const despues = await funciones()
    const porFirma = new Map(despues.map((f) => [f.firma, f]))
    const nombre = (firma) => firma.slice(0, firma.indexOf("("))

    for (const f of funcionesAntes) {
      if (["reporte_diario", "reporte_medios_de_pago"].includes(nombre(f.firma))) {
        expect(porFirma.get(f.firma.replace("(", "_sin_saldos_iniciales("))).toEqual({ ...f, firma: f.firma.replace("(", "_sin_saldos_iniciales(") })
      }

      if (!REEMPLAZADAS.includes(nombre(f.firma))) expect(porFirma.get(f.firma)).toEqual(f)
    }

    const nuevas = despues.map((f) => nombre(f.firma)).filter((n) => !funcionesAntes.some((f) => nombre(f.firma) === n)).sort()

    expect(nuevas).toEqual([
      "abono_de_saldo_inicial_valido", "abonos_de_saldos_iniciales_del_dia", "administrador_de_saldos_iniciales",
      "anular_saldo_inicial", "cambio_de_saldo_inicial_valido", "cambio_de_saldo_repetido", "corregir_saldo_inicial",
      "historial_de_saldo_inicial_inmutable", "importe_de_saldo_inicial", "motivo_de_cambio", "obligaciones_de_cuenta",
      "registrar_abono_de_cuenta", "registrar_saldo_inicial", "reporte_diario_sin_saldos_iniciales",
      "reporte_medios_de_pago_sin_saldos_iniciales", "respuesta_de_pago", "saldo_inicial_en_json", "tomar_saldo_inicial",
    ])
  })

  it("las reemplazadas conservan firma, resultado, SECURITY DEFINER, dueño y permisos", async () => {
    const atributos = (lista) =>
      lista
        .filter((f) => REEMPLAZADAS.includes(f.firma.slice(0, f.firma.indexOf("("))))
        .map(({ firma, prosecdef, provolatile, acl, dueno }) => ({ firma, prosecdef, provolatile, acl, dueno }))

    expect(atributos(await funciones())).toEqual(atributos(funcionesAntes))
  })

  it("la devolución es la de la 0052 con un solo cambio: la deuda del ajuste suma los saldos iniciales", async () => {
    const antes = funcionesAntes.find((f) => f.firma === DEVOLUCION)
    const despues = (await funciones()).find((f) => f.firma === DEVOLUCION)
    const inicio = despues.cuerpo.indexOf("\n    -- 0058:")
    const fin = despues.cuerpo.indexOf("'vigente'), 0);\n", inicio) + "'vigente'), 0);\n".length
    const lectura = despues.cuerpo.slice(inicio, fin)

    // Fuera del bloque añadido, el código es idéntico; el bloque solo lee y suma a v_deuda.
    expect(inicio).toBeGreaterThan(0)
    expect(despues.cuerpo.replace(lectura, "")).toBe(antes.cuerpo)
    expect(lectura).toMatch(/^\n {4}-- 0058:[\s\S]*v_deuda := v_deuda \+ coalesce\(/)
    expect(lectura).not.toMatch(/\b(insert|update|delete)\b/i)
    // Misma configuración (search_path = public), SECURITY DEFINER, volatilidad, permisos y dueño.
    expect({ ...despues, cuerpo: null }).toEqual({ ...antes, cuerpo: null })
  })

  it("no amplía políticas, privilegios, RLS, disparadores ni restricciones de las tablas existentes", async () => {
    expect(await permisosDeLaBase()).toEqual(permisosAntes)
  })

  it("las tablas nuevas: solo lectura para la aplicación, con RLS y sin nada para anónimos", async () => {
    expect(await filas(`select table_name, grantee, privilege_type from information_schema.role_table_grants
                         where table_name = any ($1) and grantee in ('anon', 'authenticated', 'PUBLIC') order by 1, 2, 3`, [NUEVAS])).toEqual(
      NUEVAS.slice().sort().map((t) => ({ table_name: t, grantee: "authenticated", privilege_type: "SELECT" }))
    )
    expect(await filas("select relname, relrowsecurity from pg_class where relname = any ($1) order by 1", [NUEVAS])).toEqual(
      NUEVAS.slice().sort().map((t) => ({ relname: t, relrowsecurity: true }))
    )

    const ejecuta = async (rol, firma) => (await filas("select has_function_privilege($1, $2, 'execute') as p", [rol, firma]))[0].p

    for (const firma of [
      "public.registrar_saldo_inicial(uuid, uuid, numeric, date, text, text, boolean)",
      "public.corregir_saldo_inicial(uuid, numeric, text, text, boolean)",
      "public.anular_saldo_inicial(uuid, text, text)",
      "public.registrar_abono_de_cuenta(uuid, numeric, jsonb, text, text)",
    ]) {
      expect([await ejecuta("anon", firma), await ejecuta("authenticated", firma)]).toEqual([false, true])
    }

    for (const firma of [
      "public.obligaciones_de_cuenta(uuid, uuid, uuid)", "public.respuesta_de_pago(uuid, boolean)",
      "public.tomar_saldo_inicial(uuid, uuid)", "public.administrador_de_saldos_iniciales()",
      "public.saldo_inicial_en_json(uuid, boolean)",
    ]) {
      expect([await ejecuta("anon", firma), await ejecuta("authenticated", firma)]).toEqual([false, false])
    }
  })

  it("los reportes de caja dicen exactamente lo mismo", async () => {
    expect(await reportes(contexto.e)).toEqual(reportesAntes)
  })

  it("la versión publicada sigue cobrando igual: el reintento devuelve el mismo pago y la respuesta solo gana «tipo»", async () => {
    const { e } = contexto
    const otraVez = await cobrarComoAntes(e, 100, [{ medio: "tarjeta", monto: 100, cargo: 1.7, referencia: "AUT-1" }], clave)

    expect(otraVez).toEqual({ ...respuestaAntes, repetido: true, aplicaciones: respuestaAntes.aplicaciones.map((a) => ({ ...a, tipo: "factura" })) })

    const nuevo = await cobrarComoAntes(e, 130, [{ medio: "efectivo", monto: 130 }], randomUUID())

    expect([Number(nuevo.saldo_anterior), Number(nuevo.saldo_posterior), nuevo.aplicaciones.length]).toEqual([130, 0, 1])
  })

  it("aplicarla otra vez no cambia nada", async () => {
    const datos = await fotoDeDatos(contexto, { tablas: TABLAS })
    const codigo = await funciones()
    const permisos = await permisosDeLaBase()

    await aplicarMigracion(contexto.db, MIGRACION)

    expect(await fotoDeDatos(contexto, { tablas: TABLAS })).toEqual(datos)
    expect(await funciones()).toEqual(codigo)
    expect(await permisosDeLaBase()).toEqual(permisos)
  })
})
