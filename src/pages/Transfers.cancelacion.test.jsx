import { describe, it, expect, vi, beforeEach } from "vitest"
import { screen, fireEvent, waitFor, within } from "@testing-library/react"
import Swal from "sweetalert2"

import { AuthProvider } from "../context/AuthContext"
import ProductProvider from "../context/ProductContext"
import LocationsProvider from "../context/LocationsContext"
import { productosDeTraslado, renderizarPantalla } from "../test/pantallas"
import Transfers from "./Transfers"

vi.mock("../lib/supabase", () => ({
  get supabase() {
    return globalThis.__supabaseFalso
  },
  hayConexionConfigurada: true,
}))

/*
  Cancelar o rechazar un traslado en la pantalla (0072). Quién puede
  cancelar, que la existencia vuelva una sola vez al origen, la otra
  empresa, anon y la carrera con la confirmación se prueban contra
  PostgreSQL real en pruebas-sql/cancelar-traslados-y-permiso-eliminar.test.mjs;
  aquí, que cada lado vea el botón que le toca, que se pida el motivo con
  el aviso, que se mande exactamente eso, que las existencias cuadren y
  que sin la 0072 no aparezca nada nuevo.
*/

const PRODUCTOS = productosDeTraslado()

const UBICACIONES = [
  { id: "bodega", name: "Lunacell Bodega", type: "bodega" },
  { id: "store", name: "Ruta local", type: "camion" },
]

const PENDIENTE = {
  id: "t-pend",
  origen_id: "bodega",
  destino_id: "store",
  usuario_id: "u-gladys",
  estado: "pendiente",
  unidades: 5,
  creado_en: "2026-11-26T15:40:00Z",
  renglones: [
    { producto_id: "p1", cantidad: 3 },
    { producto_id: "p2", cantidad: 2 },
  ],
}

function renderCancelacion({ rol = "vendedor", permisos = ["inventory-own", "pos"], ubicacion = "store", traslados = [PENDIENTE], sinMigraciones = [] } = {}) {
  return renderizarPantalla(
    <AuthProvider>
      <ProductProvider>
        <LocationsProvider>
          <Transfers />
        </LocationsProvider>
      </ProductProvider>
    </AuthProvider>,
    {
      productos: PRODUCTOS,
      ubicaciones: UBICACIONES,
      existencias: [{ locationId: "bodega", productId: "p1", quantity: 7 }],
      rolDelUsuario: rol,
      permisosDelUsuario: permisos,
      ubicacionOperativa: ubicacion,
      otrosUsuarios: [{ id: "u-gladys", nombre: "Gladys Luna", ubicacion_id: "bodega" }],
      traslados,
      sinMigraciones,
      esperar: ["productos_con_stock", "ubicaciones", "existencias_por_ubicacion", "traslados"],
    }
  )
}

const llamadasA = (falso, nombre) => falso.rpc.mock.calls.filter(([n]) => n === nombre)
const celda = (falso, u, p) => falso.datos.inventario_ubicacion.find((c) => c.ubicacion_id === u && c.producto_id === p)?.cantidad ?? 0
const sumaDe = (falso, p) => falso.datos.inventario_ubicacion.filter((c) => c.producto_id === p).reduce((s, c) => s + c.cantidad, 0)

async function abrirDetalle() {
  const historial = await screen.findByRole("table", { name: /historial de traslados/i })
  const fila = await waitFor(() => {
    const encontrada = within(historial).getAllByRole("row").find((f) => f.textContent.includes("TR-"))
    expect(encontrada).toBeTruthy()
    return encontrada
  })
  fireEvent.click(within(fila).getByRole("button", { name: /ver detalle/i }))
  return screen.getByRole("dialog", { name: /detalle del traslado/i })
}

const botonCancelar = (dialogo) => within(dialogo).queryByRole("button", { name: /cancelar traslado/i })
const botonRechazar = (dialogo) => within(dialogo).queryByRole("button", { name: /rechazar traslado/i })

beforeEach(() => {
  Swal.fire.mockClear()
})

describe("Traslados: quién ve cancelar o rechazar", () => {
  it("quien lo envió ve «Cancelar traslado» y no «Rechazar»", async () => {
    await renderCancelacion({ permisos: ["inventory-all"], ubicacion: "bodega", traslados: [{ ...PENDIENTE, usuario_id: "u-prueba" }] })
    const dialogo = await abrirDetalle()

    await waitFor(() => expect(botonCancelar(dialogo)).toBeEnabled())
    expect(botonRechazar(dialogo)).toBeNull()
  })

  it("el destino ve «Rechazar traslado», también con incidencia", async () => {
    await renderCancelacion({ traslados: [{ ...PENDIENTE, estado: "con_incidencia", nota_incidencia: "Falta un cubo" }] })
    const dialogo = await abrirDetalle()

    await waitFor(() => expect(botonRechazar(dialogo)).toBeEnabled())
    expect(botonCancelar(dialogo)).toBeNull()
  })

  it("el administrador ve «Cancelar traslado»", async () => {
    await renderCancelacion({ rol: "admin", permisos: [], ubicacion: "bodega" })
    const dialogo = await abrirDetalle()

    await waitFor(() => expect(botonCancelar(dialogo)).toBeEnabled())
  })

  it("el contador no ve ninguno de los dos", async () => {
    await renderCancelacion({ rol: "contador", permisos: ["inventory-own"] })
    const dialogo = await abrirDetalle()

    expect(botonCancelar(dialogo)).toBeNull()
    expect(botonRechazar(dialogo)).toBeNull()
  })

  it("un tercero que ni lo envió ni lo recibe no ve nada", async () => {
    await renderCancelacion({ permisos: ["inventory-all"], ubicacion: "bodega" })
    const dialogo = await abrirDetalle()

    expect(botonCancelar(dialogo)).toBeNull()
    expect(botonRechazar(dialogo)).toBeNull()
  })

  it("un traslado recibido no se puede cancelar", async () => {
    await renderCancelacion({
      rol: "admin",
      permisos: [],
      traslados: [{ ...PENDIENTE, estado: "recibido", recibido_por: "u-otro", recibido_por_nombre: "Vendedor Ruta", recibido_en: "2026-11-26T16:00:00Z" }],
    })
    const dialogo = await abrirDetalle()

    expect(botonCancelar(dialogo)).toBeNull()
  })

  it("sin la 0072 no aparece ningún botón nuevo y recibir sigue igual", async () => {
    await renderCancelacion({ sinMigraciones: ["0072"] })
    const dialogo = await abrirDetalle()

    expect(within(dialogo).getByRole("button", { name: /confirmar recepción/i })).toBeEnabled()
    expect(botonRechazar(dialogo)).toBeNull()
    expect(botonCancelar(dialogo)).toBeNull()
  })
})

describe("Traslados: cancelar y rechazar", () => {
  it("rechazar pide el motivo con el aviso, devuelve al origen y deja la suma igual", async () => {
    const { falso } = await renderCancelacion()
    const antes = [sumaDe(falso, "p1"), sumaDe(falso, "p2")]
    const dialogo = await abrirDetalle()

    Swal.fire.mockResolvedValueOnce({ isConfirmed: true, value: "  No llegó al camión  " })
    fireEvent.click(await waitFor(() => botonRechazar(dialogo)))

    await waitFor(() => expect(llamadasA(falso, "cancelar_traslado")).toHaveLength(1))
    const pedido = Swal.fire.mock.calls[0][0]
    expect(pedido).toMatchObject({ title: "Rechazar traslado", input: "textarea", inputLabel: "Motivo" })
    expect(pedido.text).toMatch(/la existencia volverá a Lunacell Bodega\. Asegúrate de que la mercadería regrese\./)
    expect(pedido.inputValidator("abc")).toMatch(/5 a 500/)
    expect(pedido.inputValidator("x".repeat(501))).toMatch(/5 a 500/)
    expect(pedido.inputValidator("No llegó")).toBeUndefined()
    expect(llamadasA(falso, "cancelar_traslado")[0][1]).toEqual({ p_traslado: "t-pend", p_motivo: "No llegó al camión" })

    expect([celda(falso, "bodega", "p1"), celda(falso, "bodega", "p2")]).toEqual([antes[0] + 3, antes[1] + 2])
    expect(celda(falso, "store", "p1")).toBe(0)

    await waitFor(() => expect(screen.getAllByText("Rechazado por el destino").length).toBeGreaterThan(0))
    expect(screen.queryByRole("dialog", { name: /detalle del traslado/i })).toBeNull()
    expect(screen.queryByRole("region", { name: /por recibir/i })).toBeNull()
  })

  it("después, el detalle muestra quién, cuándo y el motivo, sin botones", async () => {
    const { falso } = await renderCancelacion({ permisos: ["inventory-all"], ubicacion: "bodega", traslados: [{ ...PENDIENTE, usuario_id: "u-prueba" }] })
    let dialogo = await abrirDetalle()

    Swal.fire.mockResolvedValueOnce({ isConfirmed: true, value: "Se envió por error" })
    fireEvent.click(await waitFor(() => botonCancelar(dialogo)))
    await waitFor(() => expect(llamadasA(falso, "cancelar_traslado")).toHaveLength(1))
    await waitFor(() => expect(screen.getAllByText("Cancelado por el origen").length).toBeGreaterThan(0))

    dialogo = await abrirDetalle()
    expect(within(dialogo).getByText("Se envió por error")).toBeInTheDocument()
    expect(botonCancelar(dialogo)).toBeNull()
    expect(within(dialogo).queryByRole("button", { name: /confirmar recepción/i })).toBeNull()
  })

  it("si se descarta el motivo no se llama a la base", async () => {
    const { falso } = await renderCancelacion({ rol: "admin", permisos: [], ubicacion: "bodega" })
    const dialogo = await abrirDetalle()

    fireEvent.click(await waitFor(() => botonCancelar(dialogo)))

    await waitFor(() => expect(Swal.fire).toHaveBeenCalled())
    expect(llamadasA(falso, "cancelar_traslado")).toHaveLength(0)
  })

  it("si otro lo confirmó primero se muestra el mensaje de la base", async () => {
    const { falso } = await renderCancelacion({ rol: "admin", permisos: [], ubicacion: "bodega" })
    const dialogo = await abrirDetalle()
    const original = falso.rpc.getMockImplementation()
    falso.rpc.mockImplementation((nombre, args) =>
      nombre === "cancelar_traslado"
        ? Promise.resolve({ data: null, error: { code: "LT011", message: "El traslado TR-000001 ya se recibió en su destino: no se puede cancelar." } })
        : original(nombre, args)
    )

    Swal.fire.mockResolvedValueOnce({ isConfirmed: true, value: "Cancelación del admin" })
    fireEvent.click(await waitFor(() => botonCancelar(dialogo)))

    await waitFor(() => expect(Swal.fire.mock.calls.find(([o]) => o?.icon === "error")).toBeTruthy())
    expect(Swal.fire.mock.calls.find(([o]) => o?.icon === "error")[0].text).toMatch(/ya se recibió en su destino/)
  })
})
