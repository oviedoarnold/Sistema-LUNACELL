import { describe, it, expect, vi } from "vitest"

import { traerVentas, conFormaDeApp } from "./ventas"
import { crearSupabaseFalso } from "../../test/supabaseFalso"

vi.mock("../supabase", () => ({
  get supabase() {
    return globalThis.__supabaseFalso
  },
  hayConexionConfigurada: true,
}))

/*
  Quién emitió la factura (0059): el nombre guardado al emitirla; en las anteriores, el
  nombre actual de su usuario marcado como tal; nunca el de quien la mira.
*/
const venta = (extra) => ({ id: "v1", fecha: "2026-12-01T10:00:00Z", total: 100, usuario_id: "u-ana", ...extra })

const montar = (ventas, { nombres = [{ id: "u-ana", nombre: "Ana Pérez" }], falla = false } = {}) => {
  globalThis.__supabaseFalso = crearSupabaseFalso({
    tablas: { ventas },
    rpcsExtra: {
      nombres_de_usuarios: ({ p_ids }) =>
        falla ? { data: null, error: { message: "boom" } } : { data: nombres.filter((u) => p_ids.includes(u.id)), error: null },
    },
  })
}

const emisor = async () => conFormaDeApp(await traerVentas(), {})[0]

describe("el emisor de cada factura", () => {
  it("usa el nombre guardado al emitirla aunque el usuario ya se llame distinto", async () => {
    montar([venta({ usuario_nombre: "Ana" })])

    expect(await emisor()).toMatchObject({ soldBy: "Ana", soldByEsActual: false })
    expect(globalThis.__supabaseFalso.rpc).not.toHaveBeenCalled()
  })

  it("una factura anterior muestra el nombre actual de su usuario, marcado", async () => {
    montar([venta({ usuario_nombre: null })])

    expect(await emisor()).toMatchObject({ soldBy: "Ana Pérez (nombre actual)", soldByEsActual: true })
  })

  it("si no se puede saber, queda vacío: no se inventa", async () => {
    montar([venta({ usuario_nombre: null })], { falla: true })

    expect(await emisor()).toMatchObject({ soldBy: "", soldByEsActual: false })
  })

  it("pide los nombres de 100 en 100", async () => {
    montar(Array.from({ length: 250 }, (_, n) => venta({ id: `v${String(n).padStart(3, "0")}`, usuario_id: `u${n}`, usuario_nombre: null })))

    await traerVentas()

    expect(globalThis.__supabaseFalso.rpc.mock.calls.map(([, a]) => a.p_ids.length)).toEqual([100, 100, 50])
  })
})
