import { describe, it, expect } from "vitest"
import { render, screen, fireEvent, within } from "@testing-library/react"

import BuscadorDeRegalias from "./BuscadorDeRegalias"

/*
  Regalías: la categoría y la marca se aplican ANTES del tope de 50 resultados. Los
  cables están después de los primeros 50 cobertores: sin filtro no se ven, con la
  categoría «Cable» salen todos.
*/
const COBERTORES = Array.from({ length: 55 }, (_, i) => ({
  id: `cob-${i}`,
  code: `COB-${i}`,
  name: `Cobertor ${String(i).padStart(2, "0")}`,
  category: "Cobertor",
  brand: i % 2 ? "Samsung" : "IPHONE",
  price: 50,
}))
const CABLES = [
  { id: "cab-1", code: "CAB-1", name: "Cable USB-C", category: "Cable", brand: "DADU", price: 40 },
  { id: "cab-2", code: "CAB-2", name: "Cable Lightning", category: "Cable", brand: "Samsung", price: 45 },
]

function montar() {
  render(
    <BuscadorDeRegalias
      productos={[...COBERTORES, ...CABLES]}
      filtroDeMarca={{ marcaDe: (p) => p.brand, marcasDisponibles: true }}
      disponibleDe={() => 5}
      cantidadDe={() => 0}
      onAgregar={() => {}}
      onCerrar={() => {}}
    />
  )
}

const elegir = (nombre, texto) => {
  const selector = screen.getByRole("combobox", { name: nombre })
  fireEvent.change(selector, { target: { value: within(selector).getByRole("option", { name: texto }).value } })
}
const nombres = () =>
  within(screen.getByRole("list", { name: "Productos para regalar" }))
    .getAllByRole("listitem")
    .map((li) => li.querySelector("strong").textContent)

describe("Regalías: filtro por categoría y marca antes del tope", () => {
  it("sin filtro el tope deja fuera los cables; con «Cable» aparecen todos", () => {
    montar()

    expect(nombres()).toHaveLength(50)
    expect(nombres()).not.toContain("Cable USB-C")

    elegir("Filtrar por categoría", "Cable")
    expect(nombres()).toEqual(["Cable USB-C", "Cable Lightning"])
  })

  it("la marca, combinada con la categoría y el texto", () => {
    montar()

    elegir("Filtrar por categoría", "Cable")
    elegir("Filtrar por marca", "Samsung")
    expect(nombres()).toEqual(["Cable Lightning"])

    fireEvent.change(screen.getByRole("searchbox", { name: /buscar regalía/i }), { target: { value: "usb" } })
    expect(screen.getByRole("status")).toHaveTextContent("Ningún producto coincide con «usb» en la categoría «Cable» y la marca «Samsung».")
  })
})
