import { describe, it, expect, vi, beforeAll, afterAll } from "vitest"
import { useState } from "react"
import { render, screen, fireEvent, within } from "@testing-library/react"

import { MiniaturaDeProducto, SelectorDeImagen } from "./ImagenDeProducto"
import ModalShell from "./forms/ModalShell"

/*
  Ver en grande la foto de un producto.

  Lo que más importa: cerrar la foto cierra SOLO la foto (la ventana de abajo
  sigue con lo escrito) y tocarla no hace nada más (no agrega, no envía).
*/
const URL_FOTO = "https://ejemplo.test/cargador.png"

const fotoAbierta = () => screen.queryByRole("dialog", { name: "Cargador rápido" })
const abrir = () => fireEvent.click(screen.getByRole("button", { name: "Ver foto de Cargador rápido" }))
const escape = () => fireEvent.keyDown(document, { key: "Escape" })

describe("Foto ampliada: abrir", () => {
  it("al tocar la miniatura muestra la foto completa con el nombre y el código", () => {
    render(<MiniaturaDeProducto url={URL_FOTO} nombre="Cargador rápido" codigo="CAR-1" />)

    abrir()

    const dialogo = screen.getByRole("dialog", { name: "Cargador rápido" })
    expect(within(dialogo).getByText("Código: CAR-1")).toBeInTheDocument()
    const foto = within(dialogo).getByRole("img", { name: "Foto de Cargador rápido" })
    expect(foto).toHaveAttribute("src", URL_FOTO)
    expect(foto).toHaveClass("foto-ampliada")
  })

  it("la miniatura es un botón con la etiqueta «Ver foto de …»: se llega con el teclado", () => {
    render(<MiniaturaDeProducto url={URL_FOTO} nombre="Cargador rápido" codigo="CAR-1" />)

    const boton = screen.getByRole("button", { name: "Ver foto de Cargador rápido" })
    expect(boton).toHaveAttribute("type", "button")
    boton.focus()
    expect(boton).toHaveFocus()
  })

  it("sin código lo dice, en vez de dejar el hueco", () => {
    render(<MiniaturaDeProducto url={URL_FOTO} nombre="Cargador rápido" />)

    abrir()

    expect(within(fotoAbierta()).getByText("Sin código")).toBeInTheDocument()
  })

  it("sin foto queda la inicial y no hay nada que tocar", () => {
    render(<MiniaturaDeProducto nombre="Cargador rápido" />)

    expect(screen.getByText("C")).toBeInTheDocument()
    expect(screen.queryByRole("button")).not.toBeInTheDocument()
  })

  it("si la foto ya ampliada no carga, dice «No se pudo cargar la foto»", () => {
    render(<MiniaturaDeProducto url={URL_FOTO} nombre="Cargador rápido" codigo="CAR-1" />)

    abrir()
    fireEvent.error(within(fotoAbierta()).getByRole("img"))

    expect(within(fotoAbierta()).getByText("No se pudo cargar la foto")).toBeInTheDocument()
  })
})

describe("Foto ampliada: cerrar", () => {
  const montar = () => render(<MiniaturaDeProducto url={URL_FOTO} nombre="Cargador rápido" codigo="CAR-1" />)

  it("se cierra con la X", () => {
    montar()
    abrir()

    fireEvent.click(within(fotoAbierta()).getByRole("button", { name: "Cerrar" }))

    expect(fotoAbierta()).not.toBeInTheDocument()
  })

  it("se cierra con Escape", () => {
    montar()
    abrir()

    escape()

    expect(fotoAbierta()).not.toBeInTheDocument()
  })

  it("se cierra tocando fuera, pero no tocando la foto", () => {
    montar()
    abrir()

    fireEvent.mouseDown(within(fotoAbierta()).getByRole("img"))
    expect(fotoAbierta()).toBeInTheDocument()

    fireEvent.mouseDown(fotoAbierta().parentElement)
    expect(fotoAbierta()).not.toBeInTheDocument()
  })

  it("al cerrarse, el foco vuelve a la miniatura", () => {
    montar()
    const boton = screen.getByRole("button", { name: "Ver foto de Cargador rápido" })
    boton.focus()
    abrir()

    escape()

    expect(boton).toHaveFocus()
  })
})

/*
  Una ventana como Nuevo traslado, Regalías o el formulario del producto: con
  algo escrito, un formulario que se puede enviar y su propio cierre.
*/
function VentanaDeAbajo({ onCerrar, onEnviar, onFila }) {
  const [nota, setNota] = useState("")

  return (
    <ModalShell titulo="Nuevo traslado" onCerrar={onCerrar} cerrarAlPulsarFuera>
      <form onSubmit={(e) => { e.preventDefault(); onEnviar() }}>
        <label htmlFor="nota">Nota</label>
        <input id="nota" value={nota} onChange={(e) => setNota(e.target.value)} />
        <ul>
          {/* La fila responde a los clics, como una tarjeta del catálogo. */}
          <li onClick={onFila} onMouseDown={onFila}>
            <MiniaturaDeProducto url={URL_FOTO} nombre="Cargador rápido" codigo="CAR-1" />
            <span>Cargador rápido</span>
          </li>
        </ul>
      </form>
    </ModalShell>
  )
}

describe("Foto ampliada encima de otra ventana", () => {
  const montar = () => {
    const onCerrar = vi.fn()
    const onEnviar = vi.fn()
    const onFila = vi.fn()
    render(<VentanaDeAbajo onCerrar={onCerrar} onEnviar={onEnviar} onFila={onFila} />)
    fireEvent.change(screen.getByLabelText("Nota"), { target: { value: "Para la feria" } })
    return { onCerrar, onEnviar, onFila }
  }

  it("Escape cierra solo la foto; la ventana de abajo sigue con lo escrito", () => {
    const { onCerrar } = montar()
    abrir()

    escape()

    expect(fotoAbierta()).not.toBeInTheDocument()
    expect(onCerrar).not.toHaveBeenCalled()
    expect(screen.getByRole("dialog", { name: "Nuevo traslado" })).toBeInTheDocument()
    expect(screen.getByLabelText("Nota")).toHaveValue("Para la feria")

    // Sin la foto, Escape vuelve a ser de la ventana de abajo.
    escape()
    expect(onCerrar).toHaveBeenCalledTimes(1)
  })

  it("la X de la foto cierra solo la foto", () => {
    const { onCerrar } = montar()
    abrir()

    fireEvent.click(within(fotoAbierta()).getByRole("button", { name: "Cerrar" }))

    expect(fotoAbierta()).not.toBeInTheDocument()
    expect(onCerrar).not.toHaveBeenCalled()
    expect(screen.getByLabelText("Nota")).toHaveValue("Para la feria")
  })

  it("tocar fuera de la foto cierra solo la foto", () => {
    const { onCerrar } = montar()
    abrir()

    fireEvent.mouseDown(fotoAbierta().parentElement)

    expect(fotoAbierta()).not.toBeInTheDocument()
    expect(onCerrar).not.toHaveBeenCalled()
    expect(screen.getByLabelText("Nota")).toHaveValue("Para la feria")
  })

  it("la foto queda fuera de la ventana de abajo, encima de ella", () => {
    montar()
    abrir()

    const abajo = screen.getByRole("dialog", { name: "Nuevo traslado" })
    expect(abajo.contains(fotoAbierta())).toBe(false)
    expect(document.body.lastElementChild.contains(fotoAbierta())).toBe(true)
  })

  it("tocar la miniatura no envía el formulario ni llega a la fila", () => {
    const { onEnviar, onFila } = montar()

    fireEvent.mouseDown(screen.getByRole("button", { name: "Ver foto de Cargador rápido" }))
    abrir()
    fireEvent.click(within(fotoAbierta()).getByRole("img"))
    fireEvent.click(within(fotoAbierta()).getByRole("button", { name: "Cerrar" }))

    expect(onEnviar).not.toHaveBeenCalled()
    expect(onFila).not.toHaveBeenCalled()
  })
})

describe("Foto ampliada en el formulario del producto", () => {
  const original = { crear: URL.createObjectURL, revocar: URL.revokeObjectURL }

  beforeAll(() => {
    URL.createObjectURL = vi.fn(() => "blob:foto-elegida")
    URL.revokeObjectURL = vi.fn()
  })

  afterAll(() => {
    URL.createObjectURL = original.crear
    URL.revokeObjectURL = original.revocar
  })

  it("la foto recién elegida, antes de guardar, también se amplía", () => {
    const archivo = new File(["x"], "foto.jpg", { type: "image/jpeg" })
    render(
      <SelectorDeImagen
        nombre="Cargador rápido"
        codigo="CAR-1"
        archivo={archivo}
        onElegir={vi.fn()}
        onQuitar={vi.fn()}
      />
    )

    abrir()

    expect(within(fotoAbierta()).getByRole("img")).toHaveAttribute("src", "blob:foto-elegida")
    expect(within(fotoAbierta()).getByText("Código: CAR-1")).toBeInTheDocument()
  })

  it("si una foto falló, la siguiente que se elija se vuelve a intentar", () => {
    const { rerender } = render(<MiniaturaDeProducto url="https://ejemplo.test/rota.png" nombre="Cargador rápido" />)

    fireEvent.error(screen.getByRole("button", { name: "Ver foto de Cargador rápido" }).querySelector("img"))
    expect(screen.queryByRole("button")).not.toBeInTheDocument()

    rerender(<MiniaturaDeProducto url="blob:otra" nombre="Cargador rápido" />)
    expect(screen.getByRole("button", { name: "Ver foto de Cargador rápido" })).toBeInTheDocument()
  })
})
