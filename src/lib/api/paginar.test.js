import { describe, it, expect, vi, beforeEach } from "vitest"

import { traerTodo, porFechaDescendente } from "./paginar"
import { traerClientes } from "./catalogos"
import { traerVentas } from "./ventas"
import { traerCotizaciones } from "./cotizaciones"
import { traerTodosLosPrecios } from "./preciosPorCliente"
import { crearSupabaseFalso } from "../../test/supabaseFalso"

vi.mock("../supabase", () => ({
  get supabase() {
    return globalThis.__supabaseFalso
  },
  hayConexionConfigurada: true,
}))

const id = (n) => `id-${String(n).padStart(5, "0")}`

/*
  Una tabla como la sirve PostgREST: ordena, filtra por id > x y nunca devuelve más
  de `maximo` filas aunque se pidan más (max_rows). `fallarEnPagina` rompe esa página.
*/
function tabla(filas, { maximo = 1000, fallarEnPagina = null } = {}) {
  let pagina = 0

  return () => {
    const estado = { desde: null, tope: Infinity }
    const builder = {
      order: () => builder,
      limit: (n) => ((estado.tope = n), builder),
      gt: (_c, valor) => ((estado.desde = valor), builder),
      then: (resolver, rechazar) => {
        pagina += 1

        const resultado =
          pagina === fallarEnPagina
            ? { data: null, error: { message: "se cayó la red" } }
            : {
                data: filas
                  .filter((f) => estado.desde === null || f.id > estado.desde)
                  .sort((a, b) => (a.id < b.id ? -1 : 1))
                  .slice(0, Math.min(estado.tope, maximo)),
                error: null,
              }

        return Promise.resolve(resultado).then(resolver, rechazar)
      },
    }

    return builder
  }
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {})
})

describe("traerTodo", () => {
  it("trae más de 1000 filas sin repetir ni saltar ninguna", async () => {
    const filas = Array.from({ length: 2345 }, (_, n) => ({ id: id(n) }))

    const todas = await traerTodo(tabla(filas))

    expect(todas).toHaveLength(2345)
    expect(new Set(todas.map((f) => f.id)).size).toBe(2345)
  })

  it("si el servidor corta en menos filas de las pedidas, sigue hasta una página vacía", async () => {
    const filas = Array.from({ length: 1500 }, (_, n) => ({ id: id(n) }))

    expect(await traerTodo(tabla(filas, { maximo: 1000 }), { porPagina: 5000 })).toHaveLength(1500)
  })

  it("si una página falla, lanza el error y no devuelve la lista a medias", async () => {
    const filas = Array.from({ length: 2500 }, (_, n) => ({ id: id(n) }))

    await expect(traerTodo(tabla(filas, { fallarEnPagina: 2 }))).rejects.toEqual({ message: "se cayó la red" })
  })

  it("ordena por fecha, la más reciente primero, y a igual fecha por id", () => {
    const filas = [
      { id: "b", fecha: "2026-01-01" },
      { id: "a", fecha: "2026-01-01" },
      { id: "c", fecha: "2026-02-01" },
    ]

    expect(filas.sort(porFechaDescendente("fecha")).map((f) => f.id)).toEqual(["c", "a", "b"])
  })
})

describe("las listas de la aplicación llegan completas", () => {
  const montar = (tablas) => {
    globalThis.__supabaseFalso = crearSupabaseFalso({ tablas })
  }

  it("clientes: 1200, ordenados por nombre", async () => {
    montar({ clientes: Array.from({ length: 1200 }, (_, n) => ({ id: id(n), nombre: `Cliente ${id(1199 - n)}` })) })

    const clientes = await traerClientes()

    expect(clientes).toHaveLength(1200)
    expect(clientes[0].name).toBe(`Cliente ${id(0)}`)
  })

  it("ventas y cotizaciones: 1100 cada una, la más reciente primero", async () => {
    const fecha = (n) => new Date(Date.UTC(2026, 0, 1) + n * 60000).toISOString()

    montar({
      ventas: Array.from({ length: 1100 }, (_, n) => ({ id: id(n), fecha: fecha(n), total: 1 })),
      cotizaciones: Array.from({ length: 1100 }, (_, n) => ({ id: id(n), fecha: fecha(n), total: 1 })),
    })

    const ventas = await traerVentas()
    const cotizaciones = await traerCotizaciones()

    expect(ventas).toHaveLength(1100)
    expect(ventas[0].id).toBe(id(1099))
    expect(cotizaciones).toHaveLength(1100)
    expect(cotizaciones[0].id).toBe(id(1099))
  })

  it("precios por cliente: 1300 filas", async () => {
    montar({
      precios_por_cliente: Array.from({ length: 1300 }, (_, n) => ({ id: id(n), cliente_id: `c${n % 13}`, producto_id: `p${n}`, precio: 10 })),
    })

    const precios = await traerTodosLosPrecios()

    expect(Object.values(precios).reduce((total, p) => total + Object.keys(p).length, 0)).toBe(1300)
  })

  // 0059: los de la ubicación de la copia, también sin límite, encima de los generales.
  it("precios por ubicación: 1200 filas de la propia, ninguna de otra", async () => {
    montar({
      precios_por_cliente: [{ id: id(0), cliente_id: "c0", producto_id: "p0", precio: 10 }],
      precios_por_ubicacion: [
        ...Array.from({ length: 1200 }, (_, n) => ({ id: id(n), cliente_id: `c${n % 12}`, ubicacion_id: "u1", producto_id: `p${n}`, precio: 8 })),
        ...Array.from({ length: 50 }, (_, n) => ({ id: id(2000 + n), cliente_id: "c0", ubicacion_id: "u2", producto_id: `q${n}`, precio: 1 })),
      ],
    })

    const precios = await traerTodosLosPrecios("u1")

    expect(Object.values(precios).reduce((total, p) => total + Object.keys(p).length, 0)).toBe(1200)
    expect(precios.c0.p0).toBe(8)
    expect(Object.keys(precios.c0).some((p) => p.startsWith("q"))).toBe(false)
  })

  it("si falla la lectura, el historial avisa en vez de quedar vacío", async () => {
    globalThis.__supabaseFalso = crearSupabaseFalso({ tablas: { ventas: [] }, fallarEn: { ventas: { message: "boom" } } })

    await expect(traerVentas()).rejects.toThrow("No se pudo cargar el historial de facturas.")
  })
})
