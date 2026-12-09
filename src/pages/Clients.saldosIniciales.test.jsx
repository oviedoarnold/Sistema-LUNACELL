import { describe, it, expect, vi, beforeEach } from "vitest"
import { screen, fireEvent, waitFor, within } from "@testing-library/react"
import Swal from "sweetalert2"

import { AuthProvider } from "../context/AuthContext"
import ClientsProvider from "../context/ClientsContext"
import LocationsProvider from "../context/LocationsContext"
import ProductProvider from "../context/ProductContext"
import SalesProvider from "../context/SalesContext"
import { EMPRESA, renderizarPantalla } from "../test/pantallas"
import { hoyEnHonduras } from "../utils/saldosIniciales"
import Clients from "./Clients"

/*
  Saldo inicial de cuentas por cobrar (0058) en la ficha del cliente: solo el
  administrador lo registra, corrige o anula. La base vuelve a comprobarlo todo;
  aquí se prueba qué viaja, cuándo, y qué ve el administrador si algo falla.
*/

vi.mock("../lib/supabase", () => ({
  get supabase() {
    return globalThis.__supabaseFalso
  },
  hayConexionConfigurada: true,
}))

vi.mock("sweetalert2", () => ({ default: { fire: vi.fn(() => Promise.resolve({ isConfirmed: true })) } }))

const CLIENTES = [{ id: "c1", name: "Ferremax", rtn: "", phone: "9999-0000", address: "SPS", email: "" }]

const UBICACIONES = [
  { id: "u1", name: "Tienda Central", type: "tienda" },
  { id: "u2", name: "Camión 01", type: "camion" },
  { id: "u3", name: "Bodega cerrada", type: "bodega", active: false },
]

const filaDeSaldo = (extra = {}) => ({
  id: "s1",
  empresa_id: EMPRESA,
  cliente_id: "c1",
  ubicacion_id: "u1",
  monto_original: 15000,
  monto: 15000,
  fecha_corte: "2026-11-30",
  referencia: "Libro 2, página 45",
  estado: "vigente",
  registrado_por_nombre: "Administradora",
  registrado_en: "2026-12-01T16:00:00Z",
  ...extra,
})

const credito = {
  id: "v1",
  invoiceNumber: "FAC-00001",
  correlativo: 1,
  clientId: "c1",
  clientName: "Ferremax",
  isoDate: "2026-12-02T16:00:00Z",
  total: 2500,
  paymentType: "credito",
  type: "credito",
  status: "pendiente",
  payments: [],
}

/* Responde como registrar_saldo_inicial(): guarda la fila y repite la clave sin duplicar. */
function registrarEnElDoble(argumentos, { datos }) {
  datos.saldos_iniciales_cliente ||= []

  const previo = datos.saldos_iniciales_cliente.find((s) => s.clave_idempotencia === argumentos.p_clave_idempotencia)

  if (previo) return { data: { saldo_inicial_id: previo.id, repetido: true }, error: null }

  const fila = filaDeSaldo({
    id: `s-${datos.saldos_iniciales_cliente.length + 10}`,
    cliente_id: argumentos.p_cliente_id,
    ubicacion_id: argumentos.p_ubicacion_id,
    monto_original: argumentos.p_monto,
    monto: argumentos.p_monto,
    fecha_corte: argumentos.p_fecha_corte,
    referencia: argumentos.p_referencia,
    clave_idempotencia: argumentos.p_clave_idempotencia,
  })

  datos.saldos_iniciales_cliente.push(fila)

  return { data: { saldo_inicial_id: fila.id, repetido: false }, error: null }
}

async function renderClientes({ saldos = [], abonos = [], cambios = [], ventas = [], rpcsExtra = {}, ...opciones } = {}) {
  return renderizarPantalla(
    <AuthProvider>
      <ProductProvider>
        <LocationsProvider>
          <ClientsProvider>
            <SalesProvider>
              <Clients />
            </SalesProvider>
          </ClientsProvider>
        </LocationsProvider>
      </ProductProvider>
    </AuthProvider>,
    {
      clientes: CLIENTES,
      ubicaciones: UBICACIONES,
      ventas,
      tablasExtra: {
        saldos_iniciales_cliente: saldos,
        abonos_saldo_inicial: abonos,
        cambios_saldo_inicial: cambios,
        precios_por_cliente: [],
      },
      rpcsExtra: { registrar_saldo_inicial: registrarEnElDoble, ...rpcsExtra },
      esperar: ["clientes", "ubicaciones", "saldos_iniciales_cliente"],
      ...opciones,
    }
  )
}

const seccion = () => screen.getByRole("region", { name: /saldo inicial de cuentas por cobrar/i })
const guardar = () => fireEvent.click(screen.getByRole("button", { name: /guardar cliente/i }))
const llamadasA = (falso, nombre) => falso.rpc.mock.calls.filter(([n]) => n === nombre)

const abrirFerremax = async () => {
  fireEvent.click(screen.getByRole("button", { name: /editar/i }))
  await screen.findByRole("heading", { name: /saldo inicial de cuentas por cobrar/i })
}

const abrirNuevo = () => {
  fireEvent.click(screen.getByRole("button", { name: /nuevo cliente/i }))
  fireEvent.change(screen.getByLabelText("Nombre"), { target: { value: "Taller Díaz" } })
  fireEvent.change(screen.getByLabelText("Teléfono"), { target: { value: "8888-1111" } })
  fireEvent.change(screen.getByLabelText("Dirección"), { target: { value: "Choloma" } })
}

const llenarSaldo = ({ monto = "15000", ubicacion = "u2", referencia = "Cuaderno 2025", confirmar = true } = {}) => {
  fireEvent.change(screen.getByLabelText(/monto pendiente/i), { target: { value: monto } })
  fireEvent.change(screen.getByLabelText(/ubicación de la deuda/i), { target: { value: ubicacion } })
  fireEvent.change(screen.getByLabelText(/referencia del libro/i), { target: { value: referencia } })
  if (confirmar) fireEvent.click(screen.getByRole("checkbox", { name: /no incluye deudas/i }))
}

beforeEach(() => {
  Swal.fire.mockClear()
  Swal.fire.mockImplementation(() => Promise.resolve({ isConfirmed: true }))
})

describe("quién ve la sección", () => {
  it("el administrador la ve con su texto exacto, debajo de los precios especiales", async () => {
    await renderClientes()
    await abrirFerremax()

    expect(
      within(seccion()).getByText(
        "Registra las deudas anteriores al uso de LUNACELL. Este registro no genera facturas ni movimientos de inventario o caja."
      )
    ).toBeInTheDocument()

    const titulos = screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent)
    expect(titulos.indexOf("Saldo inicial de cuentas por cobrar")).toBeGreaterThan(titulos.indexOf("Productos y precios especiales"))
  })

  it("un vendedor con permiso de Clientes no la ve", async () => {
    await renderClientes({ rolDelUsuario: "vendedor", permisosDelUsuario: ["clients"], esperar: ["clientes"] })

    fireEvent.click(screen.getByRole("button", { name: /editar/i }))
    await screen.findByRole("heading", { name: /productos y precios especiales/i })

    expect(screen.queryByRole("heading", { name: /saldo inicial/i })).not.toBeInTheDocument()
  })

  it("solo ofrece ubicaciones activas, elegidas a mano", async () => {
    await renderClientes()
    await abrirFerremax()

    const opciones = within(screen.getByLabelText(/ubicación de la deuda/i)).getAllByRole("option").map((o) => o.textContent)

    expect(opciones).toEqual(["Elige una ubicación", "Camión 01", "Tienda Central"])
    expect(screen.getByLabelText(/ubicación de la deuda/i)).toHaveValue("")
    expect(screen.getByLabelText(/fecha de corte/i)).toHaveValue(hoyEnHonduras())
  })
})

describe("registrar al guardar el cliente", () => {
  it("un cliente nuevo se crea y después se registra su saldo, con los datos escritos", async () => {
    const { falso } = await renderClientes()

    abrirNuevo()
    llenarSaldo()
    guardar()

    await waitFor(() => expect(llamadasA(falso, "registrar_saldo_inicial")).toHaveLength(1))

    const nuevo = falso.datos.clientes.find((c) => c.nombre === "Taller Díaz")
    const [, argumentos] = llamadasA(falso, "registrar_saldo_inicial")[0]

    expect(argumentos).toEqual({
      p_cliente_id: nuevo.id,
      p_ubicacion_id: "u2",
      p_monto: 15000,
      p_fecha_corte: hoyEnHonduras(),
      p_referencia: "Cuaderno 2025",
      p_clave_idempotencia: expect.any(String),
      p_confirmar_monto_alto: false,
    })
    await waitFor(() => expect(Swal.fire).toHaveBeenCalledWith(expect.objectContaining({ title: "Cliente agregado" })))
  })

  it("sin monto, el cliente se guarda como siempre y no se registra nada", async () => {
    const { falso } = await renderClientes()

    abrirNuevo()
    guardar()

    await waitFor(() => expect(Swal.fire).toHaveBeenCalledWith(expect.objectContaining({ title: "Cliente agregado" })))
    expect(llamadasA(falso, "registrar_saldo_inicial")).toHaveLength(0)
  })

  it.each([
    [{ ubicacion: "" }, "Elige la ubicación de la deuda."],
    [{ confirmar: false }, "Confirma que el monto no incluye deudas ya registradas en LUNACELL."],
    [{ monto: "10.555" }, "El monto admite hasta dos decimales."],
  ])("un saldo incompleto (%o) no deja crear el cliente a medias", async (cambio, problema) => {
    const { falso } = await renderClientes()

    abrirNuevo()
    llenarSaldo(cambio)
    guardar()

    await waitFor(() => expect(Swal.fire).toHaveBeenCalledWith(expect.objectContaining({ title: "Revisa el saldo inicial", text: problema })))
    expect(falso.datos.clientes.some((c) => c.nombre === "Taller Díaz")).toBe(false)
    expect(llamadasA(falso, "registrar_saldo_inicial")).toHaveLength(0)
  })

  it("desde L 50,000.00 pide confirmación y la manda; si el administrador duda, no guarda nada", async () => {
    const { falso } = await renderClientes()

    abrirNuevo()
    llenarSaldo({ monto: "50000" })
    Swal.fire.mockImplementationOnce(() => Promise.resolve({ isConfirmed: false }))
    guardar()

    await waitFor(() => expect(Swal.fire).toHaveBeenCalledWith(expect.objectContaining({ title: "Confirma el monto" })))
    expect(falso.datos.clientes.some((c) => c.nombre === "Taller Díaz")).toBe(false)

    guardar()

    await waitFor(() => expect(llamadasA(falso, "registrar_saldo_inicial")).toHaveLength(1))
    expect(llamadasA(falso, "registrar_saldo_inicial")[0][1].p_confirmar_monto_alto).toBe(true)
  })

  it("si el saldo falla, dice que el cliente sí se creó y el reintento no duplica nada", async () => {
    let fallar = true
    const { falso } = await renderClientes({
      rpcsExtra: {
        registrar_saldo_inicial: (argumentos, contexto) =>
          fallar
            ? { data: null, error: { code: "LS002", message: "La ubicación no está activa." } }
            : registrarEnElDoble(argumentos, contexto),
      },
    })

    abrirNuevo()
    llenarSaldo()
    guardar()

    await waitFor(() =>
      expect(Swal.fire).toHaveBeenCalledWith(
        expect.objectContaining({ title: "El cliente fue creado, pero su saldo inicial no se registró" })
      )
    )
    expect(screen.getByRole("button", { name: /guardar cliente/i })).toBeInTheDocument()

    fallar = false
    guardar()

    await waitFor(() => expect(llamadasA(falso, "registrar_saldo_inicial")).toHaveLength(2))

    const [primero, segundo] = llamadasA(falso, "registrar_saldo_inicial").map(([, a]) => a)

    expect(segundo.p_clave_idempotencia).toBe(primero.p_clave_idempotencia)
    expect(segundo.p_cliente_id).toBe(primero.p_cliente_id)
    expect(falso.datos.clientes.filter((c) => c.nombre === "Taller Díaz")).toHaveLength(1)
    expect(falso.datos.saldos_iniciales_cliente).toHaveLength(1)
    await waitFor(() => expect(Swal.fire).toHaveBeenCalledWith(expect.objectContaining({ title: "Cliente actualizado" })))
  })

  it("avisa de las facturas pendientes del cliente para no contarlas dos veces", async () => {
    await renderClientes({ ventas: [credito] })
    await abrirFerremax()

    expect(within(seccion()).getByRole("note")).toHaveTextContent(/1 factura pendiente en LUNACELL por L 2,500\.00/)
  })
})

describe("un saldo ya registrado", () => {
  const conAbono = {
    saldos: [filaDeSaldo()],
    abonos: [{ id: "a1", empresa_id: EMPRESA, saldo_inicial_id: "s1", monto: 5000, fecha: "2026-12-03T16:00:00Z", pago_id: "p1" }],
    cambios: [
      {
        id: "k1", empresa_id: EMPRESA, saldo_inicial_id: "s1", tipo: "correccion", monto_anterior: 14000, monto_nuevo: 15000,
        motivo: "Faltaba una nota", usuario_nombre: "Administradora", cambiado_en: "2026-12-01T17:00:00Z",
      },
    ],
  }

  it("muestra sus cifras, quién lo registró y su historial, y no deja anularlo si tiene abonos", async () => {
    await renderClientes(conAbono)
    await abrirFerremax()

    const tarjeta = screen.getByRole("article", { name: "Saldo inicial en Tienda Central" })

    expect(within(tarjeta).getByText("Monto original").nextSibling).toHaveTextContent("L 15,000.00")
    expect(within(tarjeta).getByText("Abonado").nextSibling).toHaveTextContent("L 5,000.00")
    expect(within(tarjeta).getByText("Pendiente").nextSibling).toHaveTextContent("L 10,000.00")
    expect(within(tarjeta).getByText(/Registrado por Administradora/)).toBeInTheDocument()
    expect(within(tarjeta).getByText(/Historial de cambios \(1\)/)).toBeInTheDocument()
    expect(within(tarjeta).getByText(/Faltaba una nota/)).toBeInTheDocument()
    expect(within(tarjeta).queryByRole("button", { name: "Anular" })).not.toBeInTheDocument()

    // Esa ubicación ya tiene su saldo: solo se ofrece la otra.
    const opciones = within(screen.getByLabelText(/ubicación de la deuda/i)).getAllByRole("option").map((o) => o.textContent)
    expect(opciones).toEqual(["Elige una ubicación", "Camión 01"])
  })

  it("corregir pide motivo, no baja de lo abonado y manda monto, motivo y clave", async () => {
    const { falso } = await renderClientes({
      ...conAbono,
      rpcsExtra: { corregir_saldo_inicial: () => ({ data: { saldo_inicial_id: "s1" }, error: null }) },
    })
    await abrirFerremax()

    const tarjeta = screen.getByRole("article", { name: "Saldo inicial en Tienda Central" })

    fireEvent.click(within(tarjeta).getByRole("button", { name: /corregir monto/i }))
    fireEvent.change(within(tarjeta).getByLabelText(/monto corregido/i), { target: { value: "4000" } })
    fireEvent.change(within(tarjeta).getByLabelText(/motivo de la corrección/i), { target: { value: "Pagó en efectivo antes" } })
    fireEvent.click(within(tarjeta).getByRole("button", { name: /guardar corrección/i }))

    expect(await within(tarjeta).findByText(/No puede ser menor que lo ya abonado \(L 5,000\.00\)/)).toBeInTheDocument()
    expect(llamadasA(falso, "corregir_saldo_inicial")).toHaveLength(0)

    fireEvent.change(within(tarjeta).getByLabelText(/monto corregido/i), { target: { value: "12000" } })
    fireEvent.change(within(tarjeta).getByLabelText(/motivo de la corrección/i), { target: { value: "abc" } })
    fireEvent.click(within(tarjeta).getByRole("button", { name: /guardar corrección/i }))

    expect(await within(tarjeta).findByText(/al menos 5 caracteres/)).toBeInTheDocument()

    fireEvent.change(within(tarjeta).getByLabelText(/motivo de la corrección/i), { target: { value: "Pagó en efectivo antes" } })
    fireEvent.click(within(tarjeta).getByRole("button", { name: /guardar corrección/i }))

    await waitFor(() => expect(llamadasA(falso, "corregir_saldo_inicial")).toHaveLength(1))
    expect(llamadasA(falso, "corregir_saldo_inicial")[0][1]).toEqual({
      p_saldo_id: "s1",
      p_monto: 12000,
      p_motivo: "Pagó en efectivo antes",
      p_clave_idempotencia: expect.any(String),
      p_confirmar_monto_alto: false,
    })
  })

  it("sin abonos se puede anular con motivo; el rechazo del servidor se muestra tal cual", async () => {
    const { falso } = await renderClientes({
      saldos: [filaDeSaldo()],
      rpcsExtra: {
        anular_saldo_inicial: () => ({ data: null, error: { code: "LS007", message: "El saldo ya tiene abonos." } }),
      },
    })
    await abrirFerremax()

    const tarjeta = screen.getByRole("article", { name: "Saldo inicial en Tienda Central" })

    fireEvent.click(within(tarjeta).getByRole("button", { name: "Anular" }))
    fireEvent.change(within(tarjeta).getByLabelText(/motivo de la anulación/i), { target: { value: "Registrado dos veces" } })
    fireEvent.click(within(tarjeta).getByRole("button", { name: /confirmar anulación/i }))

    await waitFor(() => expect(llamadasA(falso, "anular_saldo_inicial")).toHaveLength(1))
    expect(llamadasA(falso, "anular_saldo_inicial")[0][1]).toEqual({
      p_saldo_id: "s1",
      p_motivo: "Registrado dos veces",
      p_clave_idempotencia: expect.any(String),
    })
    expect(await within(tarjeta).findByText("El saldo ya tiene abonos.")).toBeInTheDocument()
  })

  it("un saldo anulado lo dice y ya no ofrece corregir ni anular", async () => {
    await renderClientes({
      saldos: [
        filaDeSaldo({
          estado: "anulado", anulado_por_nombre: "Administradora", anulado_en: "2026-12-02T16:00:00Z", motivo_anulacion: "Duplicado",
        }),
      ],
    })
    await abrirFerremax()

    const tarjeta = screen.getByRole("article", { name: "Saldo inicial en Tienda Central" })

    expect(within(tarjeta).getByText("Anulado")).toBeInTheDocument()
    expect(within(tarjeta).getByText("Pendiente").nextSibling).toHaveTextContent("L 0.00")
    expect(within(tarjeta).queryByRole("button", { name: /corregir/i })).not.toBeInTheDocument()
  })
})
