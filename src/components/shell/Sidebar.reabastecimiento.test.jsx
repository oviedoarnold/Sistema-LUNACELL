import { describe, expect, it, vi } from "vitest"
import { render, screen } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"

import { ReabastecimientoContext } from "../../context/contexts"
import { PERMISSIONS } from "../../context/permissions"
import { textoDelAviso } from "./menuDelPanel"

const sesion = vi.hoisted(() => ({ user: null, permisos: [] }))

vi.mock("../../hooks/useAuth", () => ({
  useAuth: () => ({
    user: sesion.user,
    isAdmin: sesion.user?.role === "admin",
    hasPermission: (p) => sesion.user?.role === "admin" || sesion.permisos.includes(p),
  }),
}))
vi.mock("../../hooks/useTrasladosPorRecibir", () => ({ useTrasladosPorRecibir: () => ({ cantidad: 0 }) }))
vi.mock("./useCerrarSesion", async (original) => ({ ...(await original()), useCerrarSesion: () => () => {} }))

const { default: Sidebar } = await import("./Sidebar")

/*
  Reabastecimiento (0064) no cuelga de un permiso: el menú lo muestra cuando la base
  dice que el usuario lo tiene (su ubicación está habilitada), sin «products» ni
  ningún permiso nuevo, y lo esconde cuando no.
*/
function montar({ rol = "vendedor", permisos = [], resumen }) {
  sesion.user = { id: "u", name: "Vendedora", role: rol, locationId: "bodega" }
  sesion.permisos = permisos

  const valor = resumen ? { resumen, cargado: true, actualizadoEn: null, recargar: () => {} } : null

  render(
    <ReabastecimientoContext.Provider value={valor}>
      <MemoryRouter initialEntries={["/dashboard"]}>
        <Sidebar />
      </MemoryRouter>
    </ReabastecimientoContext.Provider>
  )
}

const enlace = () => screen.queryByRole("link", { name: /reabastecimiento/i })

describe("Sidebar · Reabastecimiento", () => {
  it("el vendedor de una ubicación habilitada lo ve sin ningún permiso de catálogo", () => {
    montar({ permisos: [PERMISSIONS.POS], resumen: { acceso: true, porReabastecer: 0 } })

    expect(enlace()).toHaveAttribute("href", "/reabastecimiento")
  })

  it("sin acceso no aparece, aunque tenga todos los permisos de inventario", () => {
    montar({ permisos: [PERMISSIONS.PRODUCTS, PERMISSIONS.INVENTORY_ALL], resumen: { acceso: false } })

    expect(enlace()).not.toBeInTheDocument()
  })

  it("sin proveedor (sin respuesta de la base) no aparece", () => {
    montar({ rol: "admin" })

    expect(enlace()).not.toBeInTheDocument()
  })

  it("muestra el contador de productos por reabastecer y lo dice al lector de pantalla", () => {
    montar({ resumen: { acceso: true, porReabastecer: 7 } })

    expect(enlace().textContent).toContain("7")
    expect(enlace().textContent).toContain("7 productos por reabastecer")
  })

  it("sin productos por reabastecer no muestra contador", () => {
    montar({ resumen: { acceso: true, porReabastecer: 0 } })

    expect(enlace().querySelector(".sidebar-contador")).toBeNull()
  })

  it("va en el grupo Inventario, después de Traslados", () => {
    montar({ permisos: [PERMISSIONS.INVENTORY_OWN], resumen: { acceso: true, porReabastecer: 0 } })

    expect(screen.getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual(["/inventory", "/inventory/transfers", "/reabastecimiento"])
  })
})

describe("texto de los avisos del menú", () => {
  it.each([
    ["reabastecimiento", 1, "1 producto por reabastecer"],
    ["reabastecimiento", 3, "3 productos por reabastecer"],
    ["traslados-por-recibir", 1, "1 por recibir"],
    ["traslados-por-recibir", 2, "2 por recibir"],
  ])("%s con %i", (aviso, n, texto) => {
    expect(textoDelAviso(aviso, n)).toBe(texto)
  })
})
