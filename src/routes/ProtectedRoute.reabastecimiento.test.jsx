import { describe, expect, it, vi } from "vitest"
import { render, screen } from "@testing-library/react"
import { MemoryRouter, Route, Routes } from "react-router-dom"

import { AuthContext } from "../context/contexts"
import { PERMISSIONS } from "../context/permissions"
import ProtectedRoute from "./ProtectedRoute"

/*
  /reabastecimiento (0064) no pide un permiso: la ruta solo exige sesión y la página
  y la base deciden por la ubicación. Por lo mismo nunca es el destino al que se manda
  a quien entró donde no tiene permiso.
*/
function montar(ruta, permisos) {
  const auth = {
    user: { id: "u", name: "Vendedora", role: "vendedor", permissions: permisos },
    cargando: false,
    hasPermission: (p) => Boolean(p) && permisos.includes(p),
    logout: vi.fn(),
  }

  render(
    <AuthContext.Provider value={auth}>
      <MemoryRouter initialEntries={[ruta]}>
        <Routes>
          <Route path="/reabastecimiento" element={<ProtectedRoute><h1>Reabastecimiento</h1></ProtectedRoute>} />
          <Route path="/settings" element={<ProtectedRoute permission={PERMISSIONS.SETTINGS}><h1>Configuración</h1></ProtectedRoute>} />
          <Route path="/pos" element={<ProtectedRoute permission={PERMISSIONS.POS}><h1>Facturar</h1></ProtectedRoute>} />
        </Routes>
      </MemoryRouter>
    </AuthContext.Provider>
  )
}

describe("ProtectedRoute · Reabastecimiento", () => {
  it("un vendedor sin ningún permiso de inventario abre la ruta", () => {
    montar("/reabastecimiento", [])

    expect(screen.getByRole("heading", { name: "Reabastecimiento" })).toBeInTheDocument()
  })

  it("no es el destino de una redirección: se busca la primera página con permiso", () => {
    montar("/settings", [PERMISSIONS.POS])

    expect(screen.getByRole("heading", { name: "Facturar" })).toBeInTheDocument()
  })

  it("sin ninguna página con permiso, el aviso de sin acceso, no Reabastecimiento", () => {
    montar("/settings", [])

    expect(screen.getByText("Sin acceso")).toBeInTheDocument()
  })
})
