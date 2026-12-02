import { describe, it, expect } from "vitest"
import { render, screen } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"

import Landing from "./Landing"

/*
  La portada no tenía pruebas. Se agregan ahora porque es la única página
  que ve alguien que todavía no entró al sistema, y porque acaba de
  reescribirse entera: sin nada que lo sujete, es la primera que vuelve a
  llenarse de texto heredado o de cifras de adorno.
*/

const renderLanding = () =>
  render(
    <MemoryRouter>
      <Landing />
    </MemoryRouter>
  )

describe("Landing · identidad", () => {
  /*
    El logo oficial sustituyo al emoji provisional. Se comprueba por su
    texto alternativo, que es lo que oye quien no ve la imagen.
  */
  it("muestra el logo oficial en la cabecera, la portada y el pie", () => {
    renderLanding()

    const logos = screen.getAllByAltText("LunaCell & Asociados")

    expect(logos.length).toBe(3)
    logos.forEach((logo) =>
      expect(logo.getAttribute("src")).toContain("/brand/")
    )
  })

  /*
    El emblema oficial en las tres: la cabecera y el pie con el archivo del
    Sidebar, la portada con su versión de 600px, sacada del mismo original.
  */
  it("la cabecera, la portada y el pie usan el emblema del Sidebar", () => {
    const { container } = renderLanding()

    expect(container.querySelector(".lp-nav img")).toHaveAttribute("src", "/brand/lunacell-emblema.png")
    expect(container.querySelector(".lp-hero img")).toHaveAttribute("src", "/brand/lunacell-emblema-portada.webp")
    expect(container.querySelector(".lp-footer img")).toHaveAttribute("src", "/brand/lunacell-emblema.png")
  })

  it("se presenta como LUNACELL & ASOCS.", () => {
    renderLanding()

    expect(screen.getAllByText("LUNACELL & ASOCS.").length).toBeGreaterThan(0)
  })

  it("muestra el lema de la empresa", () => {
    renderLanding()

    expect(
      screen.getAllByText(/accesorios que marcan la diferencia/i).length
    ).toBeGreaterThan(0)
  })

  it("no queda ni una mención al sistema anterior", () => {
    const { container } = renderLanding()

    expect(container.textContent).not.toMatch(/ferreter/i)
  })
})

describe("Landing · acceso al sistema", () => {
  it("ofrece el botón de ingreso", () => {
    renderLanding()

    expect(
      screen.getAllByRole("link", { name: /ingresar al sistema/i }).length
    ).toBeGreaterThan(0)
  })

  it("todos los accesos llevan a /login", () => {
    renderLanding()

    screen
      .getAllByRole("link", { name: /ingresar al sistema/i })
      .forEach((enlace) => expect(enlace).toHaveAttribute("href", "/login"))
  })

  it("el enlace de módulos lleva al recorrido", () => {
    renderLanding()

    expect(screen.getByRole("link", { name: /ver los módulos/i })).toHaveAttribute(
      "href",
      "/demo"
    )
  })
})

describe("Landing · nada inventado", () => {
  /*
    La portada anterior enseñaba un panel con ventas de adorno —L 18,450 en
    el día, L 312,900 en el mes— que ningún dato respaldaba. Quien las leyera
    las tomaría por cifras de la empresa.
  */
  it("no muestra importes de ventas", () => {
    const { container } = renderLanding()

    expect(container.textContent).not.toMatch(/L\s?[\d,]{4,}/)
  })

  it("no inventa teléfonos ni direcciones", () => {
    const { container } = renderLanding()

    expect(container.textContent).not.toMatch(/\d{4}-\d{4}/)
  })

  it("no inventa antigüedad ni número de clientes", () => {
    const { container } = renderLanding()

    expect(container.textContent).not.toMatch(/\+?\d+\s*(años|clientes|sucursales)/i)
  })

  /*
    La portada es pública: no enseña nombres de ubicaciones. Los que
    mostraba la vista previa anterior eran de demostración y ya no
    coincidían con los de la empresa.
  */
  it("no muestra nombres de ubicaciones", () => {
    const { container } = renderLanding()

    expect(container.textContent).not.toMatch(/Bodega Principal|Lunacell Store|Lunacell Bodega|Camión 0\d|Ruta (local|gira)/i)
  })

  // Los seis módulos que el sistema tiene publicados hoy.
  it("lista los módulos que el sistema hace hoy", () => {
    renderLanding()

    const titulos = screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent)

    expect(titulos).toEqual(expect.arrayContaining([
      "Punto de venta y facturación",
      "Cotizaciones",
      "Inventario por ubicación",
      "Traslados y pedidos",
      "Clientes y cobros",
      "Regalías y reportes",
    ]))
  })
})
