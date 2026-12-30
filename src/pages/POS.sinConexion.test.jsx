import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { screen, fireEvent, waitFor, within, act } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { IDBFactory } from "fake-indexeddb"
import Swal from "sweetalert2"

import { AuthProvider } from "../context/AuthContext"
import ProductProvider from "../context/ProductContext"
import ClientsProvider from "../context/ClientsContext"
import SalesProvider from "../context/SalesContext"
import { SinConexionProvider } from "../context/SinConexionContext"
import { abrirAlmacen } from "../lib/sinConexion/almacen"
import { renderizarPantalla, EMPRESA } from "../test/pantallas"
import { agregarProducto as agregar, filaDelCarrito } from "../test/carrito"
import POS from "./POS"

vi.mock("../lib/supabase", () => ({
  get supabase() {
    return globalThis.__supabaseFalso
  },
  hayConexionConfigurada: true,
}))

/*
  El POS sin conexión de punta a punta (OFF-1.3): el motor real sobre una
  IndexedDB en memoria, la sesión y los datos sobre el doble de Supabase,
  y la RPC de sincronización simulada como la de 0027 (idempotente).

  La conexión la decide la prueba: `conexion.disponible` es lo que
  responde el servidor, y los eventos online/offline del navegador avisan.
*/

// La marca (brandId) solo cuenta en las pruebas que siembran `marcas_producto` (0071).
const PRODUCTOS = [
  { id: "p1", code: "M-001", name: "Martillo de uña", category: "Herramientas", brandId: "m1", price: 180, stock: 3 },
  { id: "p2", code: "C-001", name: "Cemento gris", category: "Construcción", brandId: "m2", price: 250, stock: 5 },
]

const CLIENTES = [{ id: "c1", name: "Ferremax", rtn: "0801199912345", phone: "9999-0000", address: "SPS", email: "" }]

const CAMION = { id: "camion-01", name: "Camión 01", type: "camion", offline: true }

const EXISTENCIAS = [
  { locationId: "camion-01", productId: "p1", quantity: 2 },
  { locationId: "camion-01", productId: "p2", quantity: 5 },
]

let conexion
let servidor
let navegador

function servidorDeSincronizacion() {
  const porClave = new Map()
  const estado = { recibidas: [], respuestas: [] }

  estado.rpc = (argumentos) => {
    estado.recibidas.push(argumentos)

    const forzada = estado.respuestas.shift()
    if (forzada) return forzada

    if (!porClave.has(argumentos.p_clave_idempotencia)) {
      const n = porClave.size + 1
      porClave.set(argumentos.p_clave_idempotencia, { venta_id: `v-${n}`, numero_factura: `000-001-01-0000010${n}` })

      return { data: { estado: "registrada", ...porClave.get(argumentos.p_clave_idempotencia) }, error: null, status: 200 }
    }

    return { data: { estado: "ya_registrada", ...porClave.get(argumentos.p_clave_idempotencia) }, error: null, status: 200 }
  }

  return estado
}

async function renderPOS({ ubicacion = CAMION, rpcsExtra = {}, fallarEn = {}, tablasExtra = {}, permisosExtra = [] } = {}) {
  const resultado = await renderizarPantalla(
    <AuthProvider>
      <SinConexionProvider
        abrir={() => abrirAlmacen({ indexedDB: navegador })}
        comprobarServidor={async () => conexion.disponible}
      >
        <ProductProvider>
          <ClientsProvider>
            <SalesProvider>
              <MemoryRouter initialEntries={["/pos"]}>
                <POS />
              </MemoryRouter>
            </SalesProvider>
          </ClientsProvider>
        </ProductProvider>
      </SinConexionProvider>
    </AuthProvider>,
    {
      productos: PRODUCTOS,
      clientes: CLIENTES,
      ubicaciones: [ubicacion],
      existencias: EXISTENCIAS,
      ubicacionOperativa: ubicacion.id,
      rolDelUsuario: "vendedor",
      permisosDelUsuario: ["pos", "clients", "inventory-own", "sales-history", ...permisosExtra],
      fallarEn,
      tablasExtra,
      rpcsExtra: {
        sincronizar_venta_sin_conexion: (a) => servidor.rpc(a),
        sincronizar_venta_con_medios: (a) => servidor.rpc(a),
        ...rpcsExtra,
      },
      esperar: ["ventas"],
    }
  )

  return resultado
}

// Con conexión: la copia de la ubicación quedó descargada.
const esperarCopia = () => waitFor(() => expect(screen.getByText(/sin ventas pendientes/i)).toBeInTheDocument())

async function quitarConexion() {
  conexion.disponible = false
  await act(async () => {
    window.dispatchEvent(new Event("offline"))
  })
  await waitFor(() => expect(screen.getAllByText(/^sin conexión$/i).length).toBeGreaterThan(0))
}

async function devolverConexion() {
  conexion.disponible = true
  await act(async () => {
    window.dispatchEvent(new Event("online"))
  })
}

const elegirEfectivo = () => fireEvent.click(screen.getByRole("radio", { name: "Efectivo" }))

const botonGuardarSinConexion = () => screen.getByRole("button", { name: /guardar venta sin conexión/i })

const filaDelCatalogo = (nombre) => screen.getAllByText(nombre)[0].closest(".picker-item")

beforeEach(() => {
  conexion = { disponible: true }
  servidor = servidorDeSincronizacion()
  navegador = new IDBFactory()
  Swal.fire.mockClear()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe("POS con conexión", () => {
  it("vende en línea como siempre y muestra el estado de la conexión", async () => {
    const { falso } = await renderPOS()
    await esperarCopia()

    expect(screen.getByText(/en línea/i)).toBeInTheDocument()

    agregar("Martillo de uña")
    elegirEfectivo()
    fireEvent.click(screen.getByRole("button", { name: /generar factura/i }))

    await waitFor(() => expect(falso.datos.ventas).toHaveLength(1))
    expect(servidor.recibidas).toEqual([])
    expect(screen.queryByText(/comprobante provisional/i)).not.toBeInTheDocument()

    // El aviso dice «Factura» solo si la base la emitió como fiscal; esta ubicación no lo es.
    const venta = falso.datos.ventas[0]
    expect(venta.es_fiscal).toBe(false)
    await waitFor(() =>
      expect(Swal.fire).toHaveBeenCalledWith(expect.objectContaining({ title: `Documento interno ${venta.numero_factura}` }))
    )
  })

  it("después de vender en línea actualiza la copia, para que sin conexión no se venda lo ya vendido", async () => {
    const { falso } = await renderPOS()
    await esperarCopia()
    const consultasDeUbicacion = () => falso.from.mock.calls.filter(([t]) => t === "ubicaciones").length
    const antes = consultasDeUbicacion()

    agregar("Martillo de uña")
    elegirEfectivo()
    fireEvent.click(screen.getByRole("button", { name: /generar factura/i }))
    await waitFor(() => expect(falso.datos.ventas).toHaveLength(1))

    await waitFor(() => expect(consultasDeUbicacion()).toBeGreaterThan(antes))
    await quitarConexion()
    await waitFor(() => expect(within(filaDelCatalogo("Martillo de uña")).getByText("1 disp.")).toBeInTheDocument())
  })
})

describe("POS sin conexión en una ubicación habilitada", () => {
  /*
    Regalías (0054): solo con conexión. Una venta sin regalías se guarda sin
    conexión como siempre aunque el vendedor tenga el permiso; una que ya las
    lleva no se guarda dejándolas fuera sin decirlo.
  */
  it("24. con el permiso de regalías, la venta sin regalías se guarda sin conexión como siempre", async () => {
    await renderPOS({ permisosExtra: ["regalias"] })
    await esperarCopia()
    await quitarConexion()

    const seccion = screen.getByRole("region", { name: /regalías/i })
    expect(within(seccion).getByRole("button", { name: /agregar regalía/i })).toBeDisabled()
    expect(within(seccion).getByText(/necesitan conexión/i)).toBeInTheDocument()

    agregar("Martillo de uña")
    elegirEfectivo()
    fireEvent.click(botonGuardarSinConexion())

    await waitFor(() => expect(screen.getByText("COMPROBANTE PROVISIONAL")).toBeInTheDocument())
  })

  it("25. si la conexión se cae con regalías ya agregadas, no guarda la venta sin ellas", async () => {
    const { falso } = await renderPOS({ permisosExtra: ["regalias"] })
    await esperarCopia()

    fireEvent.focus(screen.getByPlaceholderText(/nombre/i))
    fireEvent.click(screen.getByText("Ferremax"))
    agregar("Martillo de uña")
    fireEvent.click(screen.getByRole("button", { name: /agregar regalía/i }))
    const ventana = screen.getByRole("dialog", { name: /agregar regalía/i })
    fireEvent.click(within(ventana).getByRole("button", { name: "Agregar Cemento gris como regalía" }))
    fireEvent.click(within(ventana).getByRole("button", { name: "Listo" }))
    fireEvent.change(screen.getByLabelText("Motivo de la regalía"), { target: { value: "cortesia_comercial" } })

    await quitarConexion()
    elegirEfectivo()
    fireEvent.click(botonGuardarSinConexion())

    expect(Swal.fire).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Revisa las regalías", text: expect.stringMatching(/necesitan conexión/i) })
    )
    expect(screen.queryByText("COMPROBANTE PROVISIONAL")).not.toBeInTheDocument()
    expect(falso.datos.ventas).toHaveLength(0)
    expect(screen.queryByText(/1 venta pendiente de sincronizar/i)).not.toBeInTheDocument()
  })

  it("guarda la venta en el teléfono con comprobante provisional, sin llamar al servidor y sin presentarla como factura", async () => {
    const { falso } = await renderPOS()
    await esperarCopia()
    await quitarConexion()

    expect(screen.getByText(/modo sin conexión/i)).toBeInTheDocument()

    agregar("Martillo de uña")
    elegirEfectivo()
    fireEvent.click(botonGuardarSinConexion())

    await waitFor(() => expect(screen.getByText("COMPROBANTE PROVISIONAL")).toBeInTheDocument())
    expect(screen.getByText(/no es una factura\./i)).toBeInTheDocument()
    expect(screen.getAllByText(/^PROV-[A-Z0-9]{4}-000001$/).length).toBeGreaterThan(0)
    expect(screen.queryByText(/^CAI$/)).not.toBeInTheDocument()
    expect(falso.datos.ventas).toHaveLength(0)
    expect(falso.rpc).not.toHaveBeenCalledWith("registrar_venta_con_medios", expect.anything())
    expect(Swal.fire).toHaveBeenCalledWith(expect.objectContaining({ title: "Venta guardada en este teléfono" }))
    await waitFor(() => expect(screen.getByText(/1 venta pendiente de sincronizar/i)).toBeInTheDocument())
  })

  it("sin elegir el medio de pago no se puede guardar la venta", async () => {
    await renderPOS()
    await esperarCopia()
    await quitarConexion()

    agregar("Martillo de uña")

    expect(botonGuardarSinConexion()).toBeDisabled()
  })

  it("guarda y envía un pago mixto con el mismo contrato de siempre", async () => {
    await renderPOS()
    await esperarCopia()
    await quitarConexion()

    agregar("Martillo de uña")
    fireEvent.click(screen.getByRole("radio", { name: "Pago mixto" }))
    fireEvent.click(screen.getByRole("checkbox", { name: "Efectivo" }))
    fireEvent.click(screen.getByRole("checkbox", { name: "Tarjeta" }))
    fireEvent.change(screen.getByLabelText("Importe de Efectivo"), { target: { value: "107" } })
    fireEvent.change(screen.getByLabelText(/^Referencia de Tarjeta/), { target: { value: "AUT-1" } })
    fireEvent.click(botonGuardarSinConexion())
    await waitFor(() => expect(screen.getByText(/1 venta pendiente de sincronizar/i)).toBeInTheDocument())

    await devolverConexion()

    await waitFor(() => expect(servidor.recibidas).toHaveLength(1))
    expect(servidor.recibidas[0].p_cobros).toEqual([
      { medio: "efectivo", monto: 107, referencia: "" },
      { medio: "tarjeta", monto: 73, referencia: "AUT-1", tasa: 1.7, cargo: 1.24 },
    ])
  })

  it("guarda y envía una venta sin referencia", async () => {
    await renderPOS()
    await esperarCopia()
    await quitarConexion()

    agregar("Martillo de uña")
    fireEvent.click(screen.getByRole("radio", { name: "Enlace de pago" }))
    fireEvent.click(botonGuardarSinConexion())
    await waitFor(() => expect(screen.getByText(/1 venta pendiente de sincronizar/i)).toBeInTheDocument())

    await devolverConexion()

    await waitFor(() => expect(servidor.recibidas).toHaveLength(1))
    expect(servidor.recibidas[0].p_cobros).toEqual([{ medio: "enlace", monto: 180, referencia: "", tasa: 1.7, cargo: 3.06 }])
  })

  it("si al tomar la copia la ubicación no cobraba el porcentaje adicional, vende sin cargo (0067)", async () => {
    await renderPOS({ ubicacion: { ...CAMION, chargesFee: false } })
    await esperarCopia()
    await quitarConexion()

    agregar("Martillo de uña")
    fireEvent.click(screen.getByRole("radio", { name: "Enlace de pago" }))

    expect(screen.queryByText(/cargo por medio de pago/i)).not.toBeInTheDocument()

    fireEvent.click(botonGuardarSinConexion())
    await waitFor(() => expect(screen.getByText(/1 venta pendiente de sincronizar/i)).toBeInTheDocument())

    await devolverConexion()

    await waitFor(() => expect(servidor.recibidas).toHaveLength(1))
    expect(servidor.recibidas[0].p_cobros).toEqual([{ medio: "enlace", monto: 180, referencia: "", tasa: 0, cargo: 0 }])
  })

  it("una venta hecha antes de apagar el interruptor se sincroniza después con el cargo de su momento (0067)", async () => {
    const { falso } = await renderPOS({ ubicacion: { ...CAMION, chargesFee: true } })
    await esperarCopia()
    await quitarConexion()

    agregar("Martillo de uña")
    fireEvent.click(screen.getByRole("radio", { name: "Enlace de pago" }))
    fireEvent.click(botonGuardarSinConexion())
    await waitFor(() => expect(screen.getByText(/1 venta pendiente de sincronizar/i)).toBeInTheDocument())

    // Mientras estaba sin conexión, el administrador apagó el interruptor.
    falso.datos.ubicaciones.find((u) => u.id === "camion-01").cobra_cargo = false

    await devolverConexion()

    await waitFor(() => expect(servidor.recibidas).toHaveLength(1))
    expect(servidor.recibidas[0].p_cobros).toEqual([{ medio: "enlace", monto: 180, referencia: "", tasa: 1.7, cargo: 3.06 }])
  })

  it("en un camión la casilla de ISV nace desmarcada, y sin ella sincroniza con tasa 0", async () => {
    await renderPOS()
    await esperarCopia()
    await quitarConexion()

    agregar("Martillo de uña")

    expect(screen.getByRole("checkbox", { name: /isv/i })).not.toBeChecked()

    elegirEfectivo()
    fireEvent.click(botonGuardarSinConexion())
    await waitFor(() => expect(screen.getByText(/1 venta pendiente de sincronizar/i)).toBeInTheDocument())

    await devolverConexion()

    await waitFor(() => expect(servidor.recibidas).toHaveLength(1))
    expect(servidor.recibidas[0]).toMatchObject({ p_tasa_isv: 0, p_total_cobrado: 180 })
  })

  it("si el vendedor marca el ISV, la venta sale con la tasa de la empresa", async () => {
    await renderPOS()
    await esperarCopia()
    await quitarConexion()

    agregar("Martillo de uña")
    fireEvent.click(screen.getByRole("checkbox", { name: /isv/i }))
    fireEvent.click(screen.getByRole("radio", { name: "Tarjeta" }))
    fireEvent.click(botonGuardarSinConexion())
    await waitFor(() => expect(screen.getByText(/1 venta pendiente de sincronizar/i)).toBeInTheDocument())

    await devolverConexion()

    await waitFor(() => expect(servidor.recibidas).toHaveLength(1))
    expect(servidor.recibidas[0]).toMatchObject({
      p_tasa_isv: 15,
      p_total_cobrado: 207,
      p_cobros: [{ medio: "tarjeta", monto: 207, referencia: "", tasa: 1.7, cargo: 3.52 }],
    })
  })

  it("usa el precio especial de la copia local y lo guarda con la venta", async () => {
    await renderPOS({ tablasExtra: { precios_por_cliente: [{ id: "e1", cliente_id: "c1", producto_id: "p1", precio: 100 }] } })
    await esperarCopia()
    await quitarConexion()

    fireEvent.focus(screen.getByPlaceholderText(/nombre/i))
    fireEvent.click(screen.getByText(CLIENTES[0].name))
    agregar("Martillo de uña")

    expect(screen.getByLabelText("Precio de Martillo de uña")).toHaveValue("100.00")
    expect(filaDelCarrito("Martillo de uña")).toHaveTextContent(/precio especial/i)

    elegirEfectivo()
    fireEvent.click(botonGuardarSinConexion())
    await waitFor(() => expect(screen.getByText(/1 venta pendiente de sincronizar/i)).toBeInTheDocument())

    await devolverConexion()

    await waitFor(() => expect(servidor.recibidas).toHaveLength(1))
    expect(servidor.recibidas[0]).toMatchObject({ p_cliente_id: "c1", p_total_cobrado: 100, p_tasa_isv: 0 })
    expect(servidor.recibidas[0].p_renglones[0]).toMatchObject({ precio_unitario: 100 })
  })

  it("conserva el precio negociado en la venta local y lo envía al sincronizar", async () => {
    await renderPOS()
    await esperarCopia()
    await quitarConexion()

    agregar("Martillo de uña")
    fireEvent.focus(screen.getByLabelText("Precio de Martillo de uña"))
    fireEvent.change(screen.getByLabelText("Precio de Martillo de uña"), { target: { value: "150" } })
    fireEvent.blur(screen.getByLabelText("Precio de Martillo de uña"))
    fireEvent.change(screen.getByLabelText("Motivo del precio de Martillo de uña"), { target: { value: "mayoreo" } })

    expect(filaDelCarrito("Martillo de uña")).toHaveTextContent("Precio negociado")

    elegirEfectivo()
    fireEvent.click(botonGuardarSinConexion())
    await waitFor(() => expect(screen.getByText(/1 venta pendiente de sincronizar/i)).toBeInTheDocument())

    await devolverConexion()

    await waitFor(() => expect(servidor.recibidas).toHaveLength(1))
    expect(servidor.recibidas[0]).toMatchObject({ p_total_cobrado: 150 })
    expect(servidor.recibidas[0].p_renglones[0]).toMatchObject({
      precio_unitario: 150,
      negociado: true,
      precio_referencia: 180,
      motivo_negociacion: "mayoreo",
    })
  })

  it("un pago mixto sin los dos importes no se puede guardar", async () => {
    await renderPOS()
    await esperarCopia()
    await quitarConexion()

    agregar("Martillo de uña")
    fireEvent.click(screen.getByRole("radio", { name: "Pago mixto" }))
    fireEvent.click(screen.getByRole("checkbox", { name: "Efectivo" }))
    fireEvent.click(screen.getByRole("checkbox", { name: "Tarjeta" }))
    fireEvent.change(screen.getByLabelText("Importe de Efectivo"), { target: { value: "207" } })

    expect(botonGuardarSinConexion()).toBeDisabled()
  })

  it("descuenta del disponible lo que ya vendió el teléfono y no deja vender de más", async () => {
    await renderPOS()
    await esperarCopia()
    await quitarConexion()

    expect(within(filaDelCatalogo("Martillo de uña")).getByText("2 disp.")).toBeInTheDocument()

    agregar("Martillo de uña")
    agregar("Martillo de uña")
    elegirEfectivo()
    fireEvent.click(botonGuardarSinConexion())
    await waitFor(() => expect(screen.getByText(/2 ventas? pendientes? de sincronizar|1 venta pendiente/i)).toBeInTheDocument())

    await waitFor(() => expect(within(filaDelCatalogo("Martillo de uña")).getByText("0 disp.")).toBeInTheDocument())
    expect(within(filaDelCatalogo("Martillo de uña")).getByRole("button", { name: /agregar/i })).toBeDisabled()
  })

  it("a crédito solo con un cliente de la copia, y sin dar de alta clientes nuevos", async () => {
    await renderPOS()
    await esperarCopia()
    await quitarConexion()

    fireEvent.click(screen.getByRole("button", { name: /crédito/i }))
    const buscador = screen.getByPlaceholderText(/busca el nombre del cliente/i)
    fireEvent.change(buscador, { target: { value: "Ferre" } })

    expect(screen.queryByRole("button", { name: /nuevo cliente|crear/i })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: /ferremax/i }))
    agregar("Cemento gris")
    fireEvent.click(botonGuardarSinConexion())

    await waitFor(() => expect(screen.getByText("COMPROBANTE PROVISIONAL")).toBeInTheDocument())
    expect(screen.getAllByText("Crédito").length).toBeGreaterThan(0)
    expect(screen.getAllByText("Ferremax").length).toBeGreaterThan(0)
  })

  it("al volver la conexión se sincroniza sola y la venta queda registrada con su factura", async () => {
    await renderPOS()
    await esperarCopia()
    await quitarConexion()

    agregar("Martillo de uña")
    elegirEfectivo()
    fireEvent.click(botonGuardarSinConexion())
    await waitFor(() => expect(screen.getByText(/1 venta pendiente de sincronizar/i)).toBeInTheDocument())

    await devolverConexion()

    await waitFor(() => expect(servidor.recibidas).toHaveLength(1))
    expect(servidor.recibidas[0]).toMatchObject({ p_ubicacion_id: "camion-01", p_forma_pago: "contado" })
    expect(servidor.recibidas[0].p_clave_idempotencia).toMatch(/^off-/)
    expect(servidor.recibidas[0].p_cobros).toEqual([{ medio: "efectivo", monto: 180, referencia: "" }])
    await waitFor(() => expect(screen.getByText(/sin ventas pendientes/i)).toBeInTheDocument())

    fireEvent.click(screen.getByRole("button", { name: /ventas sin conexión/i }))
    const panel = await screen.findByRole("dialog", { name: /ventas sin conexión de este teléfono/i })
    expect(within(panel).getByText("Registrada")).toBeInTheDocument()
    expect(within(panel).getByText("Factura 000-001-01-00000101")).toBeInTheDocument()
  })

  it("si el servidor la deja en conciliación, se ve en conciliación y no como registrada", async () => {
    servidor.respuestas.push({
      data: { estado: "en_conciliacion", conciliacion_id: "conc-1", motivo: "existencia-insuficiente" },
      error: null,
      status: 200,
    })
    await renderPOS()
    await esperarCopia()
    await quitarConexion()

    agregar("Martillo de uña")
    elegirEfectivo()
    fireEvent.click(botonGuardarSinConexion())
    await waitFor(() => expect(screen.getByText(/1 venta pendiente de sincronizar/i)).toBeInTheDocument())
    await devolverConexion()

    await waitFor(() => expect(screen.getByText(/1 en conciliación/i)).toBeInTheDocument())
    fireEvent.click(screen.getByRole("button", { name: /ventas sin conexión/i }))
    const panel = await screen.findByRole("dialog", { name: /ventas sin conexión de este teléfono/i })
    expect(within(panel).getByText("En conciliación")).toBeInTheDocument()
    expect(within(panel).queryByText("Registrada")).not.toBeInTheDocument()
    expect(within(panel).getByText(/no había existencia suficiente/i)).toBeInTheDocument()
  })

  it("exporta un respaldo cifrado sin borrar ni cambiar las ventas", async () => {
    const descargas = []
    vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
      descargas.push(blob)
      return "blob:respaldo"
    })
    globalThis.URL.revokeObjectURL = () => {}
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {})

    await renderPOS()
    await esperarCopia()
    await quitarConexion()
    agregar("Martillo de uña")
    elegirEfectivo()
    fireEvent.click(botonGuardarSinConexion())
    await waitFor(() => expect(screen.getByText(/1 venta pendiente de sincronizar/i)).toBeInTheDocument())

    fireEvent.click(screen.getByRole("button", { name: /ventas sin conexión/i }))
    fireEvent.click(await screen.findByRole("button", { name: /respaldo cifrado/i }))
    fireEvent.change(screen.getByLabelText(/frase de protección/i), { target: { value: "frase-larga-2026" } })
    fireEvent.change(screen.getByLabelText(/repite la frase/i), { target: { value: "frase-larga-2026" } })
    fireEvent.click(screen.getByRole("button", { name: /generar archivo cifrado/i }))

    await waitFor(() => expect(screen.getByText(/archivo generado/i)).toBeInTheDocument(), { timeout: 5000 })
    expect(screen.getByText(/las ventas siguen guardadas en este teléfono/i)).toBeInTheDocument()
    expect(descargas).toHaveLength(1)

    const contenido = JSON.parse(await descargas[0].text())
    expect(contenido).toMatchObject({ formato: "lunacell-rescate-v1", algoritmo: "AES-GCM" })
    expect(JSON.stringify(contenido)).not.toContain("Martillo")
    expect(screen.getByText(/1 venta pendiente de sincronizar/i)).toBeInTheDocument()
  })
})

describe("venta en línea que se queda sin respuesta", () => {
  // registrar_venta_con_medios SÍ registra, pero la respuesta no llega.
  const registrarSinRespuesta = (argumentos, { datos }) => {
    datos.ventas.push({
      id: "v-en-linea",
      empresa_id: EMPRESA,
      numero_factura: "000-001-01-00000077",
      clave_idempotencia: argumentos.p_clave_idempotencia,
      fecha: "2026-10-10T12:00:00.000Z",
      forma_pago: "contado",
      estado: "pagada",
      subtotal: 180,
      isv: 27,
      tasa_isv: 15,
      total: 207,
    })

    return { data: null, error: { code: "", message: "TypeError: Failed to fetch" }, status: 0 }
  }

  it("ofrece guardarla en el teléfono; al volver la conexión comprueba que ya existía y no la registra dos veces", async () => {
    await renderPOS({ rpcsExtra: { registrar_venta_con_medios: registrarSinRespuesta } })
    await esperarCopia()

    Swal.fire.mockResolvedValueOnce({ isConfirmed: false, isDenied: true, isDismissed: false })
    agregar("Martillo de uña")
    elegirEfectivo()
    fireEvent.click(screen.getByRole("button", { name: /generar factura/i }))

    await waitFor(() =>
      expect(Swal.fire).toHaveBeenCalledWith(
        expect.objectContaining({
          title: "No hubo respuesta del servidor",
          denyButtonText: "Guardar sin conexión",
          cancelButtonText: "Cerrar sin reintentar",
          text: expect.stringContaining("Comprueba el historial antes de repetirla."),
        })
      )
    )
    await waitFor(() => expect(screen.getByText("COMPROBANTE PROVISIONAL")).toBeInTheDocument())

    await devolverConexion()

    await waitFor(() => expect(screen.getByText(/sin ventas pendientes/i)).toBeInTheDocument())
    expect(servidor.recibidas).toEqual([])
    fireEvent.click(screen.getByRole("button", { name: /ventas sin conexión/i }))
    const panel = await screen.findByRole("dialog", { name: /ventas sin conexión de este teléfono/i })
    expect(within(panel).getByText("Factura 000-001-01-00000077")).toBeInTheDocument()
  })

  it("si el cajero elige reintentar, vuelve a enviar la misma venta en línea", async () => {
    let intentos = 0
    const { falso } = await renderPOS({
      rpcsExtra: {
        registrar_venta_con_medios: (argumentos, contexto) => {
          intentos += 1
          if (intentos === 1) return { data: null, error: { code: "", message: "TypeError: Failed to fetch" }, status: 0 }
          contexto.datos.ventas.push({ id: "v-2", empresa_id: EMPRESA, numero_factura: "000-001-01-00000078", fecha: "2026-10-10T12:00:00Z", total: 207, subtotal: 180, isv: 27, tasa_isv: 15, forma_pago: "contado", estado: "pagada" })
          return { data: { venta_id: "v-2", numero_factura: "000-001-01-00000078" }, error: null }
        },
      },
    })
    await esperarCopia()

    Swal.fire.mockResolvedValueOnce({ isConfirmed: true, isDenied: false, isDismissed: false })
    agregar("Martillo de uña")
    elegirEfectivo()
    fireEvent.click(screen.getByRole("button", { name: /generar factura/i }))

    await waitFor(() => expect(intentos).toBe(2))
    const claves = falso.rpc.mock.calls.filter(([n]) => n === "registrar_venta_con_medios").map(([, a]) => a.p_clave_idempotencia)
    expect(new Set(claves).size).toBe(1)
    expect(screen.queryByText("COMPROBANTE PROVISIONAL")).not.toBeInTheDocument()
  })
})

describe("POS sin conexión en una ubicación sin autorización", () => {
  it("no deja vender y explica por qué", async () => {
    const { falso } = await renderPOS({ ubicacion: { ...CAMION, offline: false } })
    // La primera consulta es el tipo de la ubicación; la segunda, la copia.
    await waitFor(() => expect(falso.from.mock.calls.filter(([tabla]) => tabla === "ubicaciones").length).toBeGreaterThan(1))
    await quitarConexion()

    expect(await screen.findByText(/no está habilitada para vender sin conexión/i)).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /guardar venta sin conexión/i })).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: /generar factura/i })).toBeDisabled()
    // Sin habilitación no se descarga catálogo ni clientes para vender sin conexión.
    expect(falso.from.mock.calls.filter(([t]) => t === "productos_con_stock")).toHaveLength(1)
  })

  it("una ubicación fiscal no vende sin conexión", async () => {
    const { falso } = await renderPOS({ ubicacion: { ...CAMION, offline: false, fiscal: true } })
    // La primera consulta es el tipo de la ubicación; la segunda, la copia.
    await waitFor(() => expect(falso.from.mock.calls.filter(([tabla]) => tabla === "ubicaciones").length).toBeGreaterThan(1))
    await quitarConexion()

    expect(await screen.findByText(/emite facturas fiscales y no vende sin conexión/i)).toBeInTheDocument()
    expect(screen.getByRole("button", { name: /generar factura/i })).toBeDisabled()
  })
})

describe("venta guardada tras un intento en línea que no se registró", () => {
  it("se envía como venta sin conexión y lleva en la nota la clave del intento, para revisar duplicados", async () => {
    await renderPOS({ fallarEn: { registrar_venta_con_medios: { code: "", message: "TypeError: Failed to fetch" } } })
    await esperarCopia()

    Swal.fire.mockResolvedValueOnce({ isConfirmed: false, isDenied: true, isDismissed: false })
    agregar("Martillo de uña")
    elegirEfectivo()
    fireEvent.click(screen.getByRole("button", { name: /generar factura/i }))
    await waitFor(() => expect(screen.getByText("COMPROBANTE PROVISIONAL")).toBeInTheDocument())

    await devolverConexion()

    await waitFor(() => expect(servidor.recibidas).toHaveLength(1))
    expect(servidor.recibidas[0].p_nota).toMatch(/^Intento en línea sin respuesta: \S+/)
  })
})

describe("decisión del administrador sobre una venta en conciliación", () => {
  it("el vendedor ve que se aplicó y deja de contarla como en conciliación", async () => {
    servidor.respuestas.push({
      data: { estado: "en_conciliacion", conciliacion_id: "conc-1", motivo: "existencia-insuficiente" },
      error: null,
      status: 200,
    })
    const { falso } = await renderPOS()
    await esperarCopia()
    await quitarConexion()
    agregar("Martillo de uña")
    elegirEfectivo()
    fireEvent.click(botonGuardarSinConexion())
    await waitFor(() => expect(screen.getByText(/1 venta pendiente de sincronizar/i)).toBeInTheDocument())
    await devolverConexion()
    await waitFor(() => expect(screen.getByText(/1 en conciliación/i)).toBeInTheDocument())

    falso.datos.ventas_por_conciliar = [
      {
        id: "conc-1",
        empresa_id: EMPRESA,
        clave_idempotencia: servidor.recibidas[0].p_clave_idempotencia,
        estado: "aplicada",
        resuelta_en: "2026-10-10T13:00:00.000Z",
        venta_id: "v-77",
      },
    ]
    fireEvent.click(screen.getByRole("button", { name: /sincronizar ahora/i }))

    await waitFor(() => expect(screen.queryByText(/1 en conciliación/i)).not.toBeInTheDocument())
    fireEvent.click(screen.getByRole("button", { name: /ventas sin conexión/i }))
    const panel = await screen.findByRole("dialog", { name: /ventas sin conexión de este teléfono/i })
    expect(within(panel).getByText("Aplicada en conciliación")).toBeInTheDocument()
    expect(within(panel).getByText(/un administrador la aplicó/i)).toBeInTheDocument()
  })
})

/*
  Filtro por categoría y marca sin conexión (0071): la copia guarda la marca de cada
  producto. Una copia sin marcas (anterior, o tomada sin la 0071) vende igual y solo
  oculta el selector de marca. El filtro nunca cambia el carrito.
*/
describe("POS sin conexión: filtro por categoría y marca", () => {
  const MARCAS = [
    { id: "m1", empresa_id: EMPRESA, nombre: "Truper" },
    { id: "m2", empresa_id: EMPRESA, nombre: "Argos" },
  ]
  const categoria = () => screen.getByRole("combobox", { name: "Filtrar por categoría" })
  const marca = () => screen.queryByRole("combobox", { name: "Filtrar por marca" })
  const elegir = (selector, texto) =>
    fireEvent.change(selector, { target: { value: within(selector).getByRole("option", { name: texto }).value } })
  const enElCatalogo = () => [...document.querySelectorAll(".picker-item .info strong")].map((n) => n.textContent)

  it("con la marca en la copia: filtra por categoría y marca, y el carrito no cambia", async () => {
    await renderPOS({ tablasExtra: { marcas_producto: MARCAS } })
    await esperarCopia()
    await quitarConexion()

    await waitFor(() => expect(marca()).not.toBeNull())
    agregar("Martillo de uña")

    elegir(marca(), "Argos")
    expect(enElCatalogo()).toEqual(["Cemento gris"])

    elegir(marca(), "Todas las marcas")
    elegir(categoria(), "Construcción")
    expect(enElCatalogo()).toEqual(["Cemento gris"])
    expect(within(filaDelCarrito("Martillo de uña")).getByText("L 180.00")).toBeInTheDocument()
  })

  it("una copia sin marcas vende igual: sin selector de marca y la categoría funciona", async () => {
    await renderPOS()
    await esperarCopia()
    await quitarConexion()

    expect(marca()).toBeNull()
    elegir(categoria(), "Herramientas")
    expect(enElCatalogo()).toEqual(["Martillo de uña"])

    agregar("Martillo de uña")
    elegirEfectivo()
    fireEvent.click(botonGuardarSinConexion())

    await waitFor(() => expect(screen.getByText("COMPROBANTE PROVISIONAL")).toBeInTheDocument())
  })
})
