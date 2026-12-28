import { describe, it, expect, vi } from "vitest"

import { aCotizacionDeApp, crearCotizacion, eliminarCotizacion } from "./cotizaciones"
import { crearSupabaseFalso } from "../../test/supabaseFalso"

vi.mock("../supabase", () => ({
  get supabase() {
    return globalThis.__supabaseFalso
  },
  hayConexionConfigurada: true,
}))

const montar = ({ tablas = {}, fallarEn = {} } = {}) => {
  const falso = crearSupabaseFalso({ tablas: { cotizaciones: [], ...tablas }, fallarEn })

  globalThis.__supabaseFalso = falso

  return falso
}

describe("eliminarCotizacion", () => {
  it("borra la cotización indicada", async () => {
    const falso = montar({ tablas: { cotizaciones: [{ id: "q1" }] } })

    await eliminarCotizacion("q1")

    expect(falso.datos.cotizaciones).toHaveLength(0)
  })

  /*
    Solo su autor o un administrador la borra (0025). A cualquier otro la
    base no le alcanza ninguna fila y responde sin error: la pantalla no
    puede decir que la eliminó.
  */
  it("avisa que no tiene permiso si no se borró ninguna", async () => {
    const falso = montar({ tablas: { cotizaciones: [{ id: "q1" }] } })

    await expect(eliminarCotizacion("ajena")).rejects.toThrow(
      "No tienes permiso para eliminar la cotización."
    )
    expect(falso.datos.cotizaciones).toHaveLength(1)
  })

  it("dice que no tiene permiso si la base lo rechaza por permiso", async () => {
    montar({ fallarEn: { cotizaciones: { delete: { code: "42501", message: "permission denied" } } } })

    await expect(eliminarCotizacion("q1")).rejects.toThrow(
      "No tienes permiso para eliminar la cotización."
    )
  })

  it("no confunde otro fallo con falta de permiso", async () => {
    montar({ fallarEn: { cotizaciones: { delete: { message: "red caída" } } } })

    await expect(eliminarCotizacion("q1")).rejects.toThrow("No se pudo eliminar la cotización.")
  })
})

/*
  0069: con el ISV incluido en el precio, el renglón guarda el precio sin ISV y el
  final en precio_con_isv; sin él, la fila es la de siempre (la columna no se manda).
*/
describe("renglones con el ISV incluido", () => {
  const cotizacion = (items) => ({ clientName: "Cliente de prueba", includeTax: true, taxRate: 15, subtotal: 260, tax: 39, total: 299, items })

  it("guarda el precio final solo cuando lo hay", async () => {
    const falso = montar({ tablas: { detalle_cotizacion: [], empresas: [{ id: "e1", proximo_correlativo_cotizacion: 1 }] } })

    await crearCotizacion(
      cotizacion([
        { productId: "p1", name: "Audífonos", qty: 1, price: 260, subtotal: 260, finalPrice: 299 },
        { productId: "p2", name: "Cable", qty: 1, price: 50, subtotal: 50 },
      ]),
      { empresaId: "e1", usuarioId: "u1" }
    )

    const [conIsv, sinIsv] = falso.datos.detalle_cotizacion

    expect(conIsv).toMatchObject({ precio: 260, subtotal: 260, precio_con_isv: 299 })
    expect(sinIsv).not.toHaveProperty("precio_con_isv")
  })

  it("al leerla, el renglón trae el precio final para facturarla", () => {
    const fila = {
      id: "q1",
      numero: "COT-00001",
      correlativo: 1,
      fecha: "2026-12-28T15:00:00.000Z",
      incluye_isv: true,
      tasa_isv: 15,
      subtotal: 260,
      isv: 39,
      total: 299,
      detalle_cotizacion: [
        { producto_id: "p1", nombre: "Audífonos", cantidad: 1, precio: 260, subtotal: 260, precio_con_isv: 299 },
        { producto_id: "p2", nombre: "Cable", cantidad: 1, precio: 50, subtotal: 50, precio_con_isv: null },
      ],
    }

    const [conIsv, sinIsv] = aCotizacionDeApp(fila).items

    expect(conIsv).toMatchObject({ price: 260, finalPrice: 299 })
    expect(sinIsv).not.toHaveProperty("finalPrice")
  })
})
