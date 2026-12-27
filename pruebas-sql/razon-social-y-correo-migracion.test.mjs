/*
  0066 aplicada sobre una base con la 0065 y operaciones, como llegaría a producción. Solo
  agrega razón social y correo a `empresas`, vacíos: no cambia ventas, contadores, CAI,
  rango ni permisos; el administrador los edita y el vendedor no; la versión publicada sigue
  vendiendo igual; y se puede aplicar otra vez.
*/

import { describe, it, expect, beforeAll } from "vitest"

import { aplicarMigracion, consultarComo } from "./arnes.mjs"
import { baseConOperaciones, fotoDeDatos, venderComoLaVersionPublicada } from "./migracion-sobre-operaciones.mjs"

const contexto = baseConOperaciones("0065_rango_fiscal_en_la_emision.sql")
const MIGRACION = "0066_razon_social_y_correo_de_la_empresa.sql"
const EFECTIVO = [{ medio: "efectivo", monto: 115 }]

const filas = async (consulta, valores) => (await contexto.db.query(consulta, valores)).rows

// La empresa sin las columnas nuevas: lo que no puede cambiar.
const empresaSinLoNuevo = async () =>
  (await filas("select to_jsonb(e) - 'razon_social' - 'correo' as fila from empresas e order by id")).map((f) => f.fila)

const columnas = () =>
  filas(`select column_name, data_type, is_nullable, column_default from information_schema.columns
          where table_schema = 'public' and table_name = 'empresas' order by column_name`)

const politicas = () => filas("select policyname, cmd, qual, with_check from pg_policies where tablename = 'empresas' order by policyname")

describe("0066: razón social y correo de la empresa", () => {
  let antes

  beforeAll(async () => {
    await venderComoLaVersionPublicada(contexto, EFECTIVO)

    antes = {
      datos: await fotoDeDatos(contexto),
      empresa: await empresaSinLoNuevo(),
      columnas: await columnas(),
      politicas: await politicas(),
    }

    await aplicarMigracion(contexto.db, MIGRACION)
  })

  it("agrega solo las dos columnas, vacías y obligatorias", async () => {
    const nuevas = (await columnas()).filter((c) => !antes.columnas.some((a) => a.column_name === c.column_name))

    expect(nuevas.map((c) => [c.column_name, c.data_type, c.is_nullable])).toEqual([
      ["correo", "text", "NO"],
      ["razon_social", "text", "NO"],
    ])
    expect(await filas("select count(*)::int as n from empresas where razon_social <> '' or correo <> ''")).toEqual([{ n: 0 }])
  })

  it("no cambia ventas, contadores, CAI, rango ni permisos", async () => {
    expect(await fotoDeDatos(contexto)).toEqual(antes.datos)
    expect(await empresaSinLoNuevo()).toEqual(antes.empresa)
    expect(await politicas()).toEqual(antes.politicas)
  })

  it("el administrador los guarda; el vendedor no puede cambiarlos", async () => {
    const { e } = contexto

    await consultarComo(contexto.db, e.admin.authId, "update empresas set razon_social = $1, correo = $2 where id = $3", [
      "Razón Social de Prueba S. de R.L.",
      "ventas@prueba.local",
      e.empresa,
    ])
    const r = await consultarComo(contexto.db, e.vendedor.authId, "update empresas set correo = 'otro@prueba.local' where id = $1", [e.empresa])

    expect(r.rowCount).toBe(0)
    expect(await filas("select razon_social, correo from empresas where id = $1", [e.empresa])).toEqual([
      { razon_social: "Razón Social de Prueba S. de R.L.", correo: "ventas@prueba.local" },
    ])
  })

  it("rechaza textos demasiado largos", async () => {
    await expect(contexto.db.query("update empresas set razon_social = repeat('a', 201)")).rejects.toThrow(/empresas_razon_social_largo/)
    await expect(contexto.db.query("update empresas set correo = repeat('a', 121)")).rejects.toThrow(/empresas_correo_largo/)
  })

  it("se puede aplicar otra vez y se sigue vendiendo igual", async () => {
    await aplicarMigracion(contexto.db, MIGRACION)

    const venta = await venderComoLaVersionPublicada(contexto, EFECTIVO)

    expect(venta.venta_id).toBeTruthy()
    expect(await filas("select razon_social from empresas where id = $1", [contexto.e.empresa])).toEqual([
      { razon_social: "Razón Social de Prueba S. de R.L." },
    ])
  })
})
