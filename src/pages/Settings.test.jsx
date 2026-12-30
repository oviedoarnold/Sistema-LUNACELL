import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react"

import {
  montarSupabaseFalso,
  usuarioDePrueba,
  permisosDe,
  sesionDe,
} from "../test/auth"
import { aFilaDeEmpresa } from "../test/pantallas"

vi.mock("../lib/supabase", () => ({
  get supabase() {
    return globalThis.__supabaseFalso
  },
  hayConexionConfigurada: true,
  exigirSupabase: () => globalThis.__supabaseFalso,
}))

const UBICACIONES = [
  { id: "u-bodega", name: "Lunacell Bodega", type: "bodega" },
  { id: "u-c1", name: "Camión 01", type: "camion" },
  { id: "u-retirado", name: "Camión viejo", type: "camion", active: false },
]

const EMPRESA = {
  name: "Ferretería El Yunque",
  address: "San Pedro Sula",
  phone: "2555-0100",
  currency: "L",
  taxRate: 15,
}

const FISCAL_COMPLETO = {
  rtn: "05019012345678",
  cai: "A1B2C3-D4E5F6-A7B8C9-D1E2F3-A4B5C6-D7",
  establecimiento: "000",
  puntoEmision: "001",
  tipoDocumento: "01",
  rangoDesde: 1,
  rangoHasta: 9999,
  fechaLimiteEmision: "2027-12-31",
}

beforeEach(() => {
  vi.resetModules()
})

async function renderSettings({
  empresa = EMPRESA,
  correlativo = 1000,
  ubicaciones = UBICACIONES,
  usuariosExtra = [],
  bloqueos = [],
  listadoCaido = null,
  permisosExtra = [],
  sinMigraciones = [],
} = {}) {
  const falso = montarSupabaseFalso({
    sinMigraciones,
    usuarios: [
      usuarioDePrueba({ rol: "admin", nombre: "Administrador" }),
      ...usuariosExtra,
    ],
    permisos: [...permisosDe("u-1", ["settings"]), ...permisosExtra],
    sesionInicial: sesionDe("auth-1"),
    tablasExtra: {
      empresas: [
        aFilaDeEmpresa(empresa, { correlativoFactura: correlativo }),
      ],
      productos: [],
      movimientos_inventario: [],
      proveedores: [],
      clientes: [],
      ventas: [],
      detalle_venta: [],
      abonos: [],
      bloqueos_de_acceso: bloqueos,
      traslados: [],
      /*
        Settings ofrece la ubicación operativa, así que necesita las
        ubicaciones activas de la empresa.
      */
      ubicaciones: ubicaciones.map((u) => ({
        id: u.id,
        empresa_id: "empresa-1",
        nombre: u.name,
        tipo: u.type || "camion",
        activa: u.active !== false,
        vende_sin_conexion: u.offline === true,
        creada_en: "2026-01-01",
      })),
    },
  })

  /*
    Solo falla la consulta del listado de usuarios (la que trae permisos);
    el perfil del administrador sí carga. `listadoCaido.activo` se puede
    apagar a mitad de la prueba para simular que la red volvió.
  */
  if (listadoCaido) {
    const original = falso.from.bind(falso)
    falso.from = (nombre) => {
      const consulta = original(nombre)
      if (nombre !== "usuarios") return consulta

      const seleccionar = consulta.select.bind(consulta)
      consulta.select = (columnas) =>
        listadoCaido.activo && String(columnas).includes("permisos_usuario")
          ? { order: () => Promise.resolve({ data: null, error: { code: "PGRST201", message: "ambigua" } }) }
          : seleccionar(columnas)

      return consulta
    }
  }

  const { AuthProvider } = await import("../context/AuthContext")
  const ProductProvider = (await import("../context/ProductContext")).default
  const SalesProvider = (await import("../context/SalesContext")).default
  const LocationsProvider = (await import("../context/LocationsContext")).default
  const Settings = (await import("./Settings")).default

  render(
    <AuthProvider>
      <ProductProvider>
        <LocationsProvider>
          <SalesProvider>
            <Settings />
          </SalesProvider>
        </LocationsProvider>
      </ProductProvider>
    </AuthProvider>
  )

  await screen.findByText(/datos de la empresa/i)

  // El formulario se llena cuando la empresa termina de llegar de la base.
  await waitFor(() => {
    expect(campo("name")).toHaveValue(empresa.name)
  })

  return falso
}

const campo = (nombre) => document.querySelector(`[name="${nombre}"]`)

/*
  Las acciones de cada usuario viven en su menú «⋮»: se abre y se devuelven
  las opciones que ofrece. Las acciones son las mismas de siempre.
*/
const accionesDe = (fila) => {
  fireEvent.click(within(fila).getByRole("button", { name: /^acciones de/i }))

  return within(fila).getByRole("menu")
}

const accion = (fila, nombre) => within(accionesDe(fila)).getByRole("menuitem", { name: nombre })

const escribir = (nombre, valor) =>
  fireEvent.change(campo(nombre), { target: { value: valor } })

describe("Settings: categorías y marcas ya no están aquí (0068)", () => {
  it("ni el administrador ve el apartado ni se pide el catálogo: se administran en Inventario", async () => {
    const falso = await renderSettings()

    expect(screen.getByRole("heading", { name: /porcentaje adicional/i })).toBeInTheDocument()
    expect(screen.queryByRole("heading", { name: /categorías y marcas/i })).not.toBeInTheDocument()
    expect(screen.queryByRole("form", { name: /nueva categoría/i })).not.toBeInTheDocument()
    expect(falso.rpc.mock.calls.filter(([nombre]) => nombre === "catalogo_de_codigos")).toEqual([])
  })
})

describe("Settings: datos de la empresa", () => {
  it("carga los datos guardados en el formulario", async () => {
    await renderSettings()

    expect(campo("name")).toHaveValue("Ferretería El Yunque")
    expect(campo("address")).toHaveValue("San Pedro Sula")
    expect(campo("phone")).toHaveValue("2555-0100")
  })

  it("carga la tasa de ISV", async () => {
    await renderSettings()
    expect(campo("taxRate")).toHaveValue(15)
  })

  it("permite editar el nombre", async () => {
    await renderSettings()
    escribir("name", "Ferretería Nueva")

    expect(campo("name")).toHaveValue("Ferretería Nueva")
  })

  it("deshacer cambios devuelve los valores guardados", async () => {
    await renderSettings()
    escribir("name", "Cambio temporal")

    fireEvent.click(screen.getByRole("button", { name: /deshacer/i }))

    expect(campo("name")).toHaveValue("Ferretería El Yunque")
  })
})

/*
  Guardar espera la respuesta de la base: el aviso de éxito solo si de verdad se
  guardó; si no, el error y el formulario con lo escrito. Con cambios sin guardar
  la actualización automática espera.
*/
describe("Settings: guardar los datos de la empresa", () => {
  const dialogo = async () => (await import("sweetalert2")).default
  const titulos = (Swal) => Swal.fire.mock.calls.map(([o]) => o?.title)
  const guardar = () => fireEvent.click(screen.getByRole("button", { name: "Guardar cambios" }))

  it("guarda y solo entonces avisa que se guardó", async () => {
    const falso = await renderSettings()
    const Swal = await dialogo()

    escribir("name", "Ferretería Renovada")
    guardar()

    await waitFor(() => expect(titulos(Swal)).toContain("Configuración guardada"))
    expect(falso.datos.empresas[0].nombre).toBe("Ferretería Renovada")
  })

  it("si la base no guarda ninguna fila, avisa el error y conserva lo escrito", async () => {
    const falso = await renderSettings()
    const Swal = await dialogo()

    // La fila ya no es la de la empresa cargada: el UPDATE no toca nada.
    falso.datos.empresas = falso.datos.empresas.map((e) => ({ ...e, id: "otra-empresa" }))
    escribir("name", "No se guarda")
    guardar()

    await waitFor(() => expect(titulos(Swal)).toContain("No se guardó la configuración"))
    expect(titulos(Swal)).not.toContain("Configuración guardada")
    expect(campo("name")).toHaveValue("No se guarda")
    expect(screen.getByRole("button", { name: "Guardar cambios" })).toBeEnabled()
  })

  it("con cambios sin guardar, la actualización automática espera", async () => {
    await renderSettings()
    const { hayOperacionEnCurso } = await import("../lib/actualizacion/bloqueos")

    expect(hayOperacionEnCurso()).toBe(false)
    escribir("name", "Cambio pendiente")
    expect(hayOperacionEnCurso()).toBe(true)

    fireEvent.click(screen.getByRole("button", { name: /deshacer/i }))
    expect(hayOperacionEnCurso()).toBe(false)
  })
})

describe("Settings: razón social y correo de la factura (0066)", () => {
  it("sin la 0066 no los pide", async () => {
    await renderSettings()

    expect(screen.queryByLabelText("Razón social")).toBeNull()
    expect(screen.queryByLabelText("Correo de la factura")).toBeNull()
  })

  it("con la 0066 los muestra y los guarda", async () => {
    const falso = await renderSettings({ empresa: { ...EMPRESA, razonSocial: "", correo: "" } })
    const Swal = (await import("sweetalert2")).default

    fireEvent.change(screen.getByLabelText("Razón social"), { target: { name: "razonSocial", value: "Comercial Ficticia S. de R.L." } })
    fireEvent.change(screen.getByLabelText("Correo de la factura"), { target: { name: "correo", value: "ventas@ejemplo.test" } })
    fireEvent.click(screen.getByRole("button", { name: "Guardar cambios" }))

    await waitFor(() => expect(Swal.fire.mock.calls.map(([o]) => o?.title)).toContain("Configuración guardada"))
    expect(falso.datos.empresas[0]).toMatchObject({ razon_social: "Comercial Ficticia S. de R.L.", correo: "ventas@ejemplo.test" })
  })
})

describe("Settings: datos fiscales", () => {
  it("avisa cuando no hay CAI configurado", async () => {
    await renderSettings()

    expect(screen.getByText(/sin datos fiscales/i)).toBeInTheDocument()
  })

  it("muestra los campos fiscales vacíos al inicio", async () => {
    await renderSettings()

    expect(campo("cai")).toHaveValue("")
    expect(campo("rtn")).toHaveValue("")
  })

  it("carga los datos fiscales guardados", async () => {
    await renderSettings({ empresa: { ...EMPRESA, fiscal: FISCAL_COMPLETO } })

    expect(campo("cai")).toHaveValue(FISCAL_COMPLETO.cai)
    expect(campo("rtn")).toHaveValue(FISCAL_COMPLETO.rtn)
  })

  it("informa cuántas facturas quedan del rango", async () => {
    await renderSettings({
      empresa: { ...EMPRESA, fiscal: FISCAL_COMPLETO },
      correlativo: 1000,
    })

    expect(screen.getByText(/quedan 8999 facturas/i)).toBeInTheDocument()
  })

  it("avisa cuando el rango está por agotarse", async () => {
    await renderSettings({
      empresa: { ...EMPRESA, fiscal: FISCAL_COMPLETO },
      correlativo: 9980,
    })

    expect(screen.getByText(/conviene tramitar/i)).toBeInTheDocument()
  })

  it("avisa cuando el rango ya se agotó", async () => {
    await renderSettings({
      empresa: { ...EMPRESA, fiscal: FISCAL_COMPLETO },
      correlativo: 10500,
    })

    expect(screen.getByText(/se agotó el rango/i)).toBeInTheDocument()
  })

  it("avisa cuando el CAI está vencido", async () => {
    await renderSettings({
      empresa: {
        ...EMPRESA,
        fiscal: { ...FISCAL_COMPLETO, fechaLimiteEmision: "2020-01-01" },
      },
    })

    expect(screen.getByText(/venció el/i)).toBeInTheDocument()
  })

  it("actualiza el aviso al escribir los datos fiscales", async () => {
    await renderSettings()

    escribir("cai", "A1B2C3-D4E5F6")
    escribir("rangoDesde", "1")
    escribir("rangoHasta", "5000")
    escribir("fechaLimiteEmision", "2027-06-30")

    expect(screen.getByText(/rango vigente/i)).toBeInTheDocument()
  })

  it("recuerda confirmar la normativa con un contador", async () => {
    await renderSettings()

    expect(screen.getByText(/confirma con tu\s+contador/i)).toBeInTheDocument()
  })
})

describe("Settings: usuarios", () => {
  it("lista los usuarios registrados", async () => {
    await renderSettings()
    expect(
      (await screen.findAllByText("Administrador")).length
    ).toBeGreaterThan(0)
  })

  it("muestra en la tabla al administrador y a cada empleado", async () => {
    await renderSettings({
      usuariosExtra: [usuarioDePrueba({ id: "u-2", authId: "auth-2", nombre: "Vendedor Camión 01", email: "camion01@ferreteria.test" })],
    })

    const tabla = await screen.findByRole("table", { name: /usuarios/i })

    expect(await within(tabla).findByText("Vendedor Camión 01")).toBeInTheDocument()
    expect(within(tabla).getAllByText("Administrador").length).toBeGreaterThan(0)
    expect(screen.queryByText("No hay usuarios")).not.toBeInTheDocument()
  })

  it("si la lista no se pudo cargar, lo dice y deja reintentar, en vez de decir que no hay usuarios", async () => {
    const listadoCaido = { activo: true }
    await renderSettings({ listadoCaido })

    expect(await screen.findByText(/no se pudieron cargar los usuarios/i)).toBeInTheDocument()
    expect(screen.queryByText("No hay usuarios")).not.toBeInTheDocument()

    listadoCaido.activo = false
    fireEvent.click(screen.getByRole("button", { name: /reintentar/i }))

    const tabla = await screen.findByRole("table", { name: /usuarios/i })
    expect((await within(tabla).findAllByText("Administrador")).length).toBeGreaterThan(0)
    expect(screen.queryByText(/no se pudieron cargar los usuarios/i)).not.toBeInTheDocument()
  })

  it("abre el formulario de usuario nuevo", async () => {
    await renderSettings()

    fireEvent.click(screen.getByRole("button", { name: /nuevo usuario/i }))

    expect(
      screen.getByRole("heading", { name: /nuevo usuario/i })
    ).toBeInTheDocument()
  })

  it("el formulario ofrece elegir los permisos por sección", async () => {
    await renderSettings()

    fireEvent.click(screen.getByRole("button", { name: /nuevo usuario/i }))

    const modal = document.querySelector(".modal")

    expect(within(modal).getByText("Facturar")).toBeInTheDocument()
    expect(within(modal).getByText("Inventario")).toBeInTheDocument()
  })

  /*
    0036: el contador solo consulta. Al elegirlo, el formulario deja solo
    las secciones de consulta: sin Facturar, Inventario (el catálogo),
    Anular ventas ni Ubicaciones.
  */
  it("el rol contador ofrece solo las secciones de consulta", async () => {
    await renderSettings()

    fireEvent.click(screen.getByRole("button", { name: /nuevo usuario/i }))
    const modal = document.querySelector(".modal")

    fireEvent.change(within(modal).getByLabelText(/^rol$/i), { target: { value: "contador" } })

    expect(within(modal).getByText(/el contador solo consulta/i)).toBeInTheDocument()
    expect(within(modal).getByText("Historial de facturas")).toBeInTheDocument()
    expect(within(modal).getByText("Clientes")).toBeInTheDocument()

    for (const operativa of ["Facturar", "Inventario", "Anular ventas", "Registrar devoluciones", "Ubicaciones"]) {
      expect(within(modal).queryByText(operativa)).not.toBeInTheDocument()
    }
  })

  /*
    La consulta del catálogo es del contador, y va aparte del inventario:
    marcarla no le da Existencias ni Traslados, y el inventario sugerido
    para un vendedor no se le hereda al elegir el rol.
  */
  it("el rol contador ofrece consultar productos, sin marcarla y sin heredar el inventario", async () => {
    await renderSettings()

    fireEvent.click(screen.getByRole("button", { name: /nuevo usuario/i }))
    const modal = document.querySelector(".modal")

    expect(within(modal).queryByText("Consultar productos")).not.toBeInTheDocument()

    fireEvent.change(within(modal).getByLabelText(/^rol$/i), { target: { value: "contador" } })

    const consultar = within(modal).getByRole("checkbox", { name: /consultar productos/i })
    expect(consultar).not.toBeChecked()

    const inventario = within(modal).getByLabelText(/inventario que puede consultar/i)
    expect(inventario).toHaveDisplayValue("No puede consultar existencias")

    fireEvent.click(consultar)

    expect(consultar).toBeChecked()
    expect(inventario).toHaveDisplayValue("No puede consultar existencias")
  })
})

/*
  USR-1: el administrador crea al empleado con nombre de usuario y correo;
  la contraseña temporal la genera el servidor y se muestra una sola vez.
  Ninguna acción dice que salió bien antes de que el servidor lo confirme.
*/
describe("Settings: alta y acceso de empleados", () => {
  const VENDEDOR = usuarioDePrueba({ id: "u-2", authId: "auth-2", nombre: "Chofer Camión 01", email: "chofer@ferreteria.test" })
  const dialogo = async () => (await import("sweetalert2")).default
  const textosDe = (Swal) => Swal.fire.mock.calls.map(([o]) => JSON.stringify(o)).join("\n")

  const llenarAlta = () => {
    fireEvent.click(screen.getByRole("button", { name: /nuevo usuario/i }))
    escribir("username", "camion01")
    fireEvent.change(document.querySelector('.modal [name="name"]'), { target: { value: "Chofer Nuevo" } })
    escribir("email", "nuevo@ferreteria.test")
  }

  it("pide nombre de usuario y correo, y no pide contraseña", async () => {
    await renderSettings()

    fireEvent.click(screen.getByRole("button", { name: /nuevo usuario/i }))
    const modal = document.querySelector(".modal")

    expect(within(modal).getByLabelText(/nombre de usuario/i)).toBeInTheDocument()
    expect(within(modal).getByLabelText(/^correo/i)).toHaveAttribute("type", "email")
    expect(within(modal).queryByLabelText(/contraseña/i)).toBeNull()
  })

  it("crea al empleado con su correo y muestra la contraseña temporal una sola vez", async () => {
    const falso = await renderSettings()
    llenarAlta()

    fireEvent.submit(document.querySelector("#form-usuario"))

    await waitFor(() =>
      expect(falso.functions.invoke).toHaveBeenCalledWith(
        "acceso",
        expect.objectContaining({
          body: expect.objectContaining({ accion: "crear", usuario: "camion01", email: "nuevo@ferreteria.test", nombre: "Chofer Nuevo" }),
        })
      )
    )
    const Swal = await dialogo()
    await waitFor(() => expect(textosDe(Swal)).toContain("Temporal#2026abc"))
    expect(textosDe(Swal).split("Temporal#2026abc")).toHaveLength(2)
  })

  it("si el servidor rechaza el alta, muestra su motivo y no dice que se creó", async () => {
    const falso = await renderSettings()
    falso.functions.invoke.mockResolvedValueOnce({
      data: null,
      error: { name: "FunctionsHttpError", context: { json: async () => ({ error: "Ese nombre de usuario ya está en uso." }) } },
    })
    llenarAlta()

    fireEvent.submit(document.querySelector("#form-usuario"))

    const Swal = await dialogo()
    await waitFor(() => expect(textosDe(Swal)).toContain("Ese nombre de usuario ya está en uso."))
    expect(textosDe(Swal)).not.toMatch(/usuario creado/i)
  })

  it("al editar no se cambian el nombre de usuario ni el correo", async () => {
    await renderSettings({ usuariosExtra: [{ ...VENDEDOR, nombre_usuario: "chofer01" }] })

    const fila = (await screen.findByText("Chofer Camión 01")).closest("tr")
    fireEvent.click(accion(fila, /editar/i))
    const modal = document.querySelector(".modal")

    expect(within(modal).getByLabelText(/nombre de usuario/i)).toHaveAttribute("readonly")
    expect(within(modal).getByLabelText(/^correo/i)).toHaveAttribute("readonly")
  })

  it("no ofrece eliminar usuarios: se desactivan", async () => {
    await renderSettings({ usuariosExtra: [VENDEDOR] })

    const fila = (await screen.findByText("Chofer Camión 01")).closest("tr")

    const menu = accionesDe(fila)

    expect(within(menu).queryByRole("menuitem", { name: /eliminar/i })).toBeNull()
    expect(within(menu).getByRole("menuitem", { name: /desactivar/i })).toBeInTheDocument()
  })

  it("desactivar espera al servidor y muestra el error si falla", async () => {
    const falso = await renderSettings({ usuariosExtra: [VENDEDOR] })
    const fila = (await screen.findByText("Chofer Camión 01")).closest("tr")
    falso.from.mockImplementationOnce(() => ({
      update: () => ({ eq: () => Promise.resolve({ error: { code: "P0001", message: "La empresa no puede quedarse sin un administrador activo." } }) }),
    }))

    fireEvent.click(accion(fila, /desactivar/i))

    const Swal = await dialogo()
    await waitFor(() => expect(textosDe(Swal)).toContain("La empresa no puede quedarse sin un administrador activo."))
    expect(textosDe(Swal)).not.toMatch(/usuario desactivado/i)
  })

  it("muestra el bloqueo con el tiempo restante y lo desbloquea al confirmar el servidor", async () => {
    const hasta = new Date(Date.now() + 12 * 60000 + 5000).toISOString()
    const falso = await renderSettings({
      usuariosExtra: [VENDEDOR],
      bloqueos: [{ usuario_id: "u-2", intentos: 5, bloqueado_hasta: hasta }],
    })
    const fila = (await screen.findByText("Chofer Camión 01")).closest("tr")

    expect(await within(fila).findByText(/bloqueado/i)).toBeInTheDocument()
    expect(within(fila).getByText(/13 min/i)).toBeInTheDocument()

    fireEvent.click(accion(fila, /desbloquear usuario/i))

    await waitFor(() => expect(falso.rpc).toHaveBeenCalledWith("desbloquear_usuario", { p_usuario: "u-2" }))
    const Swal = await dialogo()
    await waitFor(() => expect(textosDe(Swal)).toMatch(/desbloqueado/i))
  })

  it("sin bloqueo no aparece «Desbloquear usuario»", async () => {
    await renderSettings({ usuariosExtra: [VENDEDOR] })
    const fila = (await screen.findByText("Chofer Camión 01")).closest("tr")

    expect(within(accionesDe(fila)).queryByRole("menuitem", { name: /desbloquear usuario/i })).toBeNull()
  })

  it("restablecer contraseña, al confirmar, muestra la temporal nueva una sola vez", async () => {
    const falso = await renderSettings({ usuariosExtra: [VENDEDOR] })
    const fila = (await screen.findByText("Chofer Camión 01")).closest("tr")
    const Swal = await dialogo()
    Swal.fire.mockResolvedValueOnce({ isConfirmed: true })

    fireEvent.click(accion(fila, /restablecer contraseña/i))

    await waitFor(() =>
      expect(falso.functions.invoke).toHaveBeenCalledWith("acceso", {
        body: { accion: "restablecer", usuario_id: "u-2", desbloquear: true },
      })
    )
    await waitFor(() => expect(textosDe(Swal)).toContain("Temporal#2026xyz"))
  })
})

/*
  Lo que el administrador configura en INV-2.3: desde dónde trabaja cada
  persona y cuánto inventario alcanza a ver.

  Los permisos no se presentan crudos. Quien reparte accesos no tiene por
  qué saber qué es «inventory-all»; lo que necesita elegir es si esa
  persona ve solo lo suyo o lo de todos.
*/
describe("Settings: inventario y ubicación operativa", () => {
  const abrirFormulario = async () => {
    await renderSettings()

    fireEvent.click(screen.getByRole("button", { name: /nuevo usuario/i }))

    return document.querySelector(".modal")
  }

  it("ofrece asignar una ubicación operativa", async () => {
    await abrirFormulario()

    expect(
      screen.getByLabelText(/ubicación operativa/i)
    ).toBeInTheDocument()
  })

  /* Una ubicación retirada no es un sitio desde el que nadie trabaje. */
  it("el selector solo ofrece ubicaciones activas", async () => {
    await abrirFormulario()

    const selector = screen.getByLabelText(/ubicación operativa/i)
    const opciones = within(selector)
      .getAllByRole("option")
      .map((o) => o.textContent)

    expect(opciones).toContain("Lunacell Bodega")
    expect(opciones).toContain("Camión 01")
    expect(opciones).not.toContain("Camión viejo")
  })

  it("se puede dejar sin asignar", async () => {
    await abrirFormulario()

    const selector = screen.getByLabelText(/ubicación operativa/i)

    expect(within(selector).getByText("Sin asignar")).toBeInTheDocument()
    expect(selector).toHaveValue("")
  })

  it("elegir una ubicación la deja seleccionada", async () => {
    await abrirFormulario()

    const selector = screen.getByLabelText(/ubicación operativa/i)
    fireEvent.change(selector, { target: { value: "u-c1" } })

    expect(selector).toHaveValue("u-c1")
  })

  it("ofrece los tres niveles de consulta en palabras, no en permisos", async () => {
    await abrirFormulario()

    const selector = screen.getByLabelText(/inventario que puede consultar/i)
    const opciones = within(selector)
      .getAllByRole("option")
      .map((o) => o.textContent)

    expect(opciones).toEqual([
      "No puede consultar existencias",
      "Solo el inventario de su ubicación",
      "El inventario de todas las ubicaciones",
    ])

    for (const opcion of opciones) {
      expect(opcion).not.toMatch(/inventory-/)
    }
  })

  /*
    Un vendedor nuevo nace viendo lo de su ubicación, así que el selector
    tiene que abrirse ya en ese nivel y no en «ninguno».
  */
  it("un vendedor nuevo arranca viendo el inventario de su ubicación", async () => {
    await abrirFormulario()

    expect(
      screen.getByLabelText(/inventario que puede consultar/i)
    ).toHaveValue("propia")
  })

  it("se puede subir a ver todas las ubicaciones", async () => {
    await abrirFormulario()

    const selector = screen.getByLabelText(/inventario que puede consultar/i)
    fireEvent.change(selector, { target: { value: "todas" } })

    expect(selector).toHaveValue("todas")
  })

  it("y se puede quitar del todo", async () => {
    await abrirFormulario()

    const selector = screen.getByLabelText(/inventario que puede consultar/i)
    fireEvent.change(selector, { target: { value: "ninguno" } })

    expect(selector).toHaveValue("ninguno")
  })

  /*
    Al administrador no se le reparte: los tiene todos por su rol, y un
    selector editable sugeriría que se le pueden quitar.
  */
  it("para un administrador el nivel no se edita", async () => {
    await abrirFormulario()

    fireEvent.change(screen.getByLabelText(/^rol$/i), {
      target: { value: "admin" },
    })

    const selector = screen.getByLabelText(/inventario que puede consultar/i)

    expect(selector).toBeDisabled()
    expect(selector).toHaveValue("todas")
  })
})

/*
  Cambiar la ubicación de quien trabaja en una ubicación que vende sin
  conexión: sus ventas sin sincronizar llegarían a conciliación. Se avisa
  antes, sin impedirlo.
*/
describe("Settings: cambiar la ubicación de un vendedor que vende sin conexión", () => {
  const VENDEDOR_CAMION = {
    ...usuarioDePrueba({ id: "u-2", authId: "auth-2", nombre: "Chofer Camión 01", email: "chofer@ferreteria.test" }),
    ubicacion_id: "u-c1",
  }
  const CON_CAMION_SIN_CONEXION = UBICACIONES.map((u) => (u.id === "u-c1" ? { ...u, offline: true } : u))

  async function cambiarABodega() {
    const falso = await renderSettings({ usuariosExtra: [VENDEDOR_CAMION], ubicaciones: CON_CAMION_SIN_CONEXION })
    const fila = (await screen.findByText("Chofer Camión 01")).closest("tr")
    fireEvent.click(accion(fila, /editar/i))
    fireEvent.change(document.querySelector('.modal [name="locationId"]'), { target: { value: "u-bodega" } })
    fireEvent.submit(document.querySelector("#form-usuario"))

    return falso
  }

  it("avisa que sus ventas sin sincronizar irían a conciliación y, si se vuelve, no cambia nada", async () => {
    const Swal = (await import("sweetalert2")).default
    Swal.fire.mockClear()

    const falso = await cambiarABodega()

    await waitFor(() => expect(Swal.fire).toHaveBeenCalledWith(expect.objectContaining({ title: "¿Cambiar la ubicación de este usuario?" })))
    expect(Swal.fire.mock.calls.at(-1)[0].text).toMatch(/vende sin conexión.*conciliación/)
    expect(falso.datos.usuarios.find((u) => u.id === "u-2").ubicacion_id).toBe("u-c1")
  })

  it("si confirma, la cambia", async () => {
    const Swal = (await import("sweetalert2")).default
    Swal.fire.mockClear()
    Swal.fire.mockResolvedValueOnce({ isConfirmed: true })

    const falso = await cambiarABodega()

    await waitFor(() => expect(falso.datos.usuarios.find((u) => u.id === "u-2").ubicacion_id).toBe("u-bodega"))
  })
})

/*
  A-5: «Anular ventas» es un permiso propio, aparte del historial. Ningún
  vendedor nuevo lo trae marcado, y el administrador lo da o lo quita a
  cada uno sin tocar sus otros permisos.
*/
describe("Settings: el permiso «Anular ventas»", () => {
  const VENDEDOR = usuarioDePrueba({ id: "u-2", authId: "auth-2", nombre: "Chofer Camión 01", email: "chofer@ferreteria.test" })

  it("se ofrece aparte del historial y un vendedor nuevo no lo trae marcado", async () => {
    await renderSettings()

    fireEvent.click(screen.getByRole("button", { name: /nuevo usuario/i }))

    const modal = document.querySelector(".modal")
    expect(within(modal).getByRole("checkbox", { name: /^anular ventas/i })).not.toBeChecked()
    expect(within(modal).getByRole("checkbox", { name: /^historial de facturas/i })).toBeChecked()
    expect(within(modal).getByText(/necesita también «historial de facturas»/i)).toBeInTheDocument()
  })

  it("se asigna a un usuario concreto y se guarda junto a los que ya tenía", async () => {
    const falso = await renderSettings({ usuariosExtra: [VENDEDOR] })
    const fila = (await screen.findByText("Chofer Camión 01")).closest("tr")

    fireEvent.click(accion(fila, /editar/i))
    fireEvent.click(screen.getByRole("checkbox", { name: /^historial de facturas/i }))
    fireEvent.click(screen.getByRole("checkbox", { name: /^anular ventas/i }))
    fireEvent.submit(document.querySelector("#form-usuario"))

    await waitFor(() =>
      expect(falso.rpc).toHaveBeenCalledWith("guardar_permisos_usuario", expect.objectContaining({ p_usuario: "u-2" }))
    )
    const [, { p_secciones }] = falso.rpc.mock.calls.findLast(([nombre]) => nombre === "guardar_permisos_usuario")
    expect([...p_secciones].sort()).toEqual(["sales-history", "sales-void"])
  })
})

/*
  0045: «Resolver pedidos interubicación» y «Autorizar cancelación de pedidos»
  son privilegios propios del sistema de permisos. El administrador los da y
  los quita uno por uno; ningún vendedor nuevo los trae y al contador no se le
  ofrecen. La base los vuelve a comprobar (usuario_puede_resolver_pedido()).
*/
describe("Settings: los privilegios de pedidos", () => {
  const ENCARGADO = usuarioDePrueba({ id: "u-3", authId: "auth-3", nombre: "Encargado de Bodega", email: "bodega@ferreteria.test" })
  const casilla = (nombre) => screen.getByRole("checkbox", { name: new RegExp(`^${nombre}`, "i") })
  const editar = async () => {
    const fila = (await screen.findByText("Encargado de Bodega")).closest("tr")

    fireEvent.click(accion(fila, /editar/i))
  }
  const seccionesGuardadas = async (falso) => {
    await waitFor(() =>
      expect(falso.rpc).toHaveBeenCalledWith("guardar_permisos_usuario", expect.objectContaining({ p_usuario: "u-3" }))
    )

    return [...falso.rpc.mock.calls.findLast(([nombre]) => nombre === "guardar_permisos_usuario")[1].p_secciones].sort()
  }

  it("se ofrecen a un vendedor, sin marcar, y no al contador", async () => {
    await renderSettings()

    fireEvent.click(screen.getByRole("button", { name: /nuevo usuario/i }))
    const modal = document.querySelector(".modal")

    expect(within(modal).getByRole("checkbox", { name: /^resolver pedidos interubicación/i })).not.toBeChecked()
    expect(within(modal).getByRole("checkbox", { name: /^autorizar cancelación de pedidos/i })).not.toBeChecked()

    fireEvent.change(within(modal).getByLabelText(/^rol$/i), { target: { value: "contador" } })

    expect(within(modal).queryByText("Resolver pedidos interubicación")).not.toBeInTheDocument()
    expect(within(modal).queryByText("Autorizar cancelación de pedidos")).not.toBeInTheDocument()
  })

  it("el administrador le da los dos al encargado de Bodega sin tocar sus otros permisos", async () => {
    const falso = await renderSettings({ usuariosExtra: [ENCARGADO], permisosExtra: permisosDe("u-3", ["pos"]) })

    await editar()
    fireEvent.click(casilla("resolver pedidos interubicación"))
    fireEvent.click(casilla("autorizar cancelación de pedidos"))
    fireEvent.submit(document.querySelector("#form-usuario"))

    expect(await seccionesGuardadas(falso)).toEqual(["orders-cancel", "orders-resolve", "pos"])
  })

  it("y se los puede retirar por separado", async () => {
    const falso = await renderSettings({ usuariosExtra: [ENCARGADO], permisosExtra: permisosDe("u-3", ["pos", "orders-resolve", "orders-cancel"]) })

    await editar()
    expect(casilla("resolver pedidos interubicación")).toBeChecked()
    fireEvent.click(casilla("autorizar cancelación de pedidos"))
    fireEvent.submit(document.querySelector("#form-usuario"))

    expect(await seccionesGuardadas(falso)).toEqual(["orders-resolve", "pos"])
  })
})

/*
  0072: el permiso «Eliminar productos». Se ofrece solo si la base ya lo
  acepta, necesita «Inventario» y no se manda nunca sin la 0072 (la base
  lo rechazaría y no se podría guardar ni a un administrador).
*/
describe("Settings: permiso «Eliminar productos»", () => {
  const VENDEDOR = usuarioDePrueba({ id: "u-2", authId: "auth-2", nombre: "Chofer Camión 01", email: "chofer@ferreteria.test" })
  const casilla = (modal) => within(modal).queryByRole("checkbox", { name: /eliminar productos/i })
  const casillaInventario = (modal) => within(modal).getByRole("checkbox", { name: /^inventario/i })
  const llamadasA = (falso, nombre) => falso.rpc.mock.calls.filter(([n]) => n === nombre)

  async function editar(falso, nombre) {
    const fila = (await screen.findByText(nombre)).closest("tr")
    fireEvent.click(accion(fila, /editar/i))
    return document.querySelector(".modal")
  }

  it("con la 0072 se ofrece, desactivada mientras no tenga Inventario", async () => {
    await renderSettings()

    fireEvent.click(screen.getByRole("button", { name: /nuevo usuario/i }))
    const modal = document.querySelector(".modal")

    await waitFor(() => expect(casilla(modal)).not.toBeNull())
    if (casillaInventario(modal).checked) fireEvent.click(casillaInventario(modal))
    expect(casilla(modal)).toBeDisabled()

    fireEvent.click(casillaInventario(modal))
    expect(casilla(modal)).toBeEnabled()
    fireEvent.click(casilla(modal))
    expect(casilla(modal)).toBeChecked()
  })

  it("quitar Inventario quita también «Eliminar productos»", async () => {
    const falso = await renderSettings({ usuariosExtra: [VENDEDOR], permisosExtra: permisosDe("u-2", ["products", "products-delete"]) })
    const modal = await editar(falso, "Chofer Camión 01")

    await waitFor(() => expect(casilla(modal)).toBeChecked())
    fireEvent.click(casillaInventario(modal))

    expect(casilla(modal)).not.toBeChecked()
    expect(casilla(modal)).toBeDisabled()
  })

  it("el contador no la ve", async () => {
    await renderSettings()

    fireEvent.click(screen.getByRole("button", { name: /nuevo usuario/i }))
    const modal = document.querySelector(".modal")
    fireEvent.change(within(modal).getByLabelText(/^rol$/i), { target: { value: "contador" } })

    expect(casilla(modal)).toBeNull()
  })

  it("se guarda con la 0072", async () => {
    const falso = await renderSettings({ usuariosExtra: [VENDEDOR], permisosExtra: permisosDe("u-2", ["products"]) })
    const modal = await editar(falso, "Chofer Camión 01")

    await waitFor(() => expect(casilla(modal)).toBeEnabled())
    fireEvent.click(casilla(modal))
    fireEvent.submit(document.querySelector("#form-usuario"))

    await waitFor(() => expect(llamadasA(falso, "guardar_permisos_usuario")).toHaveLength(1))
    expect(llamadasA(falso, "guardar_permisos_usuario")[0][1].p_secciones).toEqual(expect.arrayContaining(["products", "products-delete"]))
  })

  it("sin la 0072 no se ofrece y no se manda, ni al guardar a un administrador", async () => {
    const ADMIN_2 = usuarioDePrueba({ id: "u-3", authId: "auth-3", nombre: "Segunda Administradora", email: "admin2@ferreteria.test", rol: "admin" })
    const falso = await renderSettings({
      usuariosExtra: [ADMIN_2],
      sinMigraciones: ["0072"],
    })
    const modal = await editar(falso, "Segunda Administradora")

    expect(casilla(modal)).toBeNull()
    fireEvent.submit(document.querySelector("#form-usuario"))

    await waitFor(() => expect(llamadasA(falso, "guardar_permisos_usuario")).toHaveLength(1))
    const secciones = llamadasA(falso, "guardar_permisos_usuario")[0][1].p_secciones
    expect(secciones).toContain("products")
    expect(secciones).not.toContain("products-delete")
  })
})
