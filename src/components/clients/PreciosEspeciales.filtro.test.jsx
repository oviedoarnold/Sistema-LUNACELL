import { describe, it, expect } from "vitest"
import { render, screen, fireEvent, within } from "@testing-library/react"
import { useState } from "react"

import { ProductContext } from "../../context/contexts"
import PreciosEspeciales from "./PreciosEspeciales"

/*
  Precios especiales: con categoría o marca elegida se muestran TODOS los productos
  que faltan por agregar (con desplazamiento) y los filtros quedan puestos al agregar.
  Con solo texto, los primeros 6. Sin nada, ninguno.
*/
const COBERTORES = Array.from({ length: 9 }, (_, i) => ({ id: `cob-${i}`, code: `COB-${i}`, name: `Cobertor ${i}`, category: "Cobertor", price: 50 }))
const PRODUCTOS = [...COBERTORES, { id: "car-1", code: "CAR-1", name: "Cargador", category: "Cargador", price: 180 }]
const MARCAS = new Map([...COBERTORES.map((p, i) => [p.id, i < 3 ? "DADU" : "Samsung"]), ["car-1", "Samsung"]])

function ConEstado() {
  const [filas, setFilas] = useState([])

  return (
    <ProductContext.Provider value={{ marcasDeProductos: MARCAS }}>
      <PreciosEspeciales filas={filas} onCambiar={setFilas} productos={PRODUCTOS} editable moneda="L" />
    </ProductContext.Provider>
  )
}

const elegir = (nombre, texto) => {
  const selector = screen.getByRole("combobox", { name: nombre })
  fireEvent.change(selector, { target: { value: within(selector).getByRole("option", { name: texto }).value } })
}
const resultados = () => screen.queryByRole("list", { name: "Productos para agregar" })
const nombres = () => (resultados() ? within(resultados()).getAllByRole("listitem").map((li) => li.querySelector("span").firstChild.textContent.trim()) : [])
const buscar = (texto) => fireEvent.change(screen.getByPlaceholderText("Buscar producto para agregar..."), { target: { value: texto } })

describe("Precios especiales: filtro por categoría y marca", () => {
  it("sin texto ni filtro no muestra nada; con solo texto, los primeros 6", () => {
    render(<ConEstado />)

    expect(resultados()).toBeNull()

    buscar("cobertor")
    expect(nombres()).toHaveLength(6)
  })

  it("con una categoría muestra todos los que faltan, en una lista con desplazamiento", () => {
    render(<ConEstado />)

    elegir("Filtrar por categoría", "Cobertor")

    expect(nombres()).toHaveLength(9)
    expect(resultados()).toHaveClass("precios-especiales-resultados-todos")
  })

  it("al agregar uno, el filtro se mantiene y ese producto sale de la lista", () => {
    render(<ConEstado />)

    elegir("Filtrar por categoría", "Cobertor")
    elegir("Filtrar por marca", "DADU")
    expect(nombres()).toEqual(["Cobertor 0", "Cobertor 1", "Cobertor 2"])

    fireEvent.click(within(resultados()).getAllByRole("button", { name: /agregar/i })[0])

    expect(screen.getByRole("combobox", { name: "Filtrar por categoría" })).toHaveValue("cobertor")
    expect(screen.getByRole("combobox", { name: "Filtrar por marca" })).toHaveValue("dadu")
    expect(nombres()).toEqual(["Cobertor 1", "Cobertor 2"])
  })

  it("sin resultados, lo dice nombrando lo que está puesto", () => {
    render(<ConEstado />)

    elegir("Filtrar por categoría", "Cargador")
    buscar("cobertor")

    expect(screen.getByText("No quedan productos por agregar con «cobertor» y la categoría «Cargador».")).toBeInTheDocument()
  })
})
