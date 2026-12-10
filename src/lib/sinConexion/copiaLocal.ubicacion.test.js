// @vitest-environment node
import { describe, it, expect } from "vitest"

import { nuevoNavegador } from "./pruebas/ayudas"
import { descartarCopiasDeOtrasUbicaciones, guardarCopia, leerCopia } from "./copiaLocal"

/*
  0059: al cambiar de ubicación, la copia de la anterior (con los clientes y precios
  de una cartera que ya no es suya) se descarta. Las ventas pendientes no se tocan.
*/
const dueno = (ubicacionId, usuarioAuth = "auth-1") => ({ empresaId: "e1", usuarioAuth, ubicacionId })

describe("copias de otras ubicaciones", () => {
  it("descarta solo las copias del mismo usuario en otras ubicaciones, sin tocar ventas", async () => {
    const almacen = await nuevoNavegador().abrir()

    await guardarCopia(almacen, { ...dueno("ruta"), clientes: [{ id: "c-ruta" }], tomadaEn: "2026-12-01T00:00:00Z" })
    await guardarCopia(almacen, { ...dueno("tienda"), clientes: [{ id: "c-tienda" }], tomadaEn: "2026-12-01T00:00:00Z" })
    await guardarCopia(almacen, { ...dueno("ruta", "otro"), clientes: [], tomadaEn: "2026-12-01T00:00:00Z" })
    await almacen.transaccion(["ventas"], "readwrite", (t) => t.poner("ventas", { clave: "off-1", estado: "pendiente", ...dueno("ruta") }))

    expect(await descartarCopiasDeOtrasUbicaciones(almacen, dueno("tienda"))).toBe(1)

    expect(await leerCopia(almacen, dueno("ruta"))).toBeUndefined()
    expect((await leerCopia(almacen, dueno("tienda"))).clientes).toEqual([{ id: "c-tienda" }])
    expect(await leerCopia(almacen, dueno("ruta", "otro"))).toBeTruthy()
    expect(await almacen.todos("ventas")).toHaveLength(1)
  })

  it("sin ubicación, no le queda ninguna copia", async () => {
    const almacen = await nuevoNavegador().abrir()

    await guardarCopia(almacen, { ...dueno("ruta"), clientes: [], tomadaEn: "2026-12-01T00:00:00Z" })

    expect(await descartarCopiasDeOtrasUbicaciones(almacen, dueno(""))).toBe(1)
  })
})
