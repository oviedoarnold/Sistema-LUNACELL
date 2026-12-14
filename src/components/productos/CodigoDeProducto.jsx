import { cloneElement } from "react"
import { FaMagic, FaPlus } from "react-icons/fa"

import { categoriaDelCatalogo } from "../../hooks/useCodigoGenerado"

/*
  Los campos del código automático en el formulario de producto (0062): el código
  con su botón «Generar código», las categorías del catálogo como sugerencias y el
  selector de marca. El estado vive en useCodigoGenerado.
*/

/*
  Por qué el botón está deshabilitado, o qué se generó. Una sola frase bajo el campo,
  enlazada al campo y al botón.
*/
function ayudaDelCodigo({ catalogo, sugerencia, categoria, marca, codigo }) {
  if (sugerencia && codigo.trim() === sugerencia.codigo) {
    return `Código generado para ${sugerencia.categoria} · ${sugerencia.marca}. Se asigna al guardar.`
  }

  if (sugerencia) return "Código manual: se guarda tal como lo escribiste."
  if (!catalogo.cargado) return "Cargando las categorías y marcas…"
  if (catalogo.error) return `${catalogo.error} Puedes escribir el código a mano.`
  if (catalogo.categorias.length === 0) return "Para generar códigos, crea la categoría con «Nueva categoría» y la marca con «Nueva marca»."
  if (!categoria) return "Para generar el código, elige una categoría activa del catálogo o créala con «Nueva categoría»."
  if (!marca) return "Para generar el código, elige también la marca (Genérica si no tiene) o créala con «Nueva marca»."

  return ""
}

export function CampoDeCodigo({ form, onCambiar, onGenerar, codigo: estado, esNuevo }) {
  const { catalogo, sugerencia, generando } = estado
  const categoria = categoriaDelCatalogo(catalogo.categorias, form.category)
  const marca = catalogo.marcas.find((m) => m.active && m.id === form.brandId) || null
  const ayuda = esNuevo ? ayudaDelCodigo({ catalogo, sugerencia, categoria, marca, codigo: form.code }) : ""
  const idAyuda = ayuda ? "products-codigo-ayuda" : undefined

  return (
    <div className="field campo-codigo">
      <label htmlFor="products-codigo">Código</label>

      <div className="campo-codigo-fila">
        <input
          id="products-codigo"
          value={form.code}
          onChange={(e) => onCambiar(e.target.value)}
          placeholder="Ej. CEM-001"
          aria-describedby={idAyuda}
        />

        {esNuevo && (
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => onGenerar({ categoria, marcaId: marca.id })}
            disabled={!categoria || !marca || generando}
            aria-describedby={idAyuda}
          >
            <FaMagic aria-hidden="true" />
            {generando ? "Generando…" : "Generar código"}
          </button>
        )}
      </div>

      {ayuda && <span className="hint" id={idAyuda}>{ayuda}</span>}
    </div>
  )
}

// Las categorías activas del catálogo como sugerencias del campo Categoría, que sigue admitiendo texto.
export function OpcionesDeCategoria({ categorias }) {
  return (
    <datalist id="products-categorias-catalogo">
      {categorias.filter((c) => c.active).map((c) => <option key={c.id} value={c.name} />)}
    </datalist>
  )
}

/*
  Las marcas activas y, si el producto ya tiene una desactivada, también esa: editar
  no debe quitarle la marca sin que nadie lo pida. Hasta saber la marca del producto
  (undefined) el selector espera.
*/
export function SelectorDeMarca({ marcas, valor, onCambiar, ...atributos }) {
  const visibles = marcas.filter((m) => m.active || m.id === valor)

  // id y aria-describedby llegan de FormField, que asocia la etiqueta.
  return (
    <select {...atributos} value={valor ?? ""} disabled={valor === undefined} onChange={(e) => onCambiar(e.target.value)}>
      <option value="">— Sin marca —</option>
      {visibles.map((m) => (
        <option key={m.id} value={m.id}>
          {m.name} ({m.abbreviation}){m.active ? "" : " · desactivada"}
        </option>
      ))}
    </select>
  )
}

/*
  Categoría o Marca con su botón «Nueva categoría» o «Nueva marca» al lado (0063), en
  la misma fila que «Generar código». El control llega como hijo y aquí recibe su id y
  la ayuda; el panel de alta lo pinta el formulario, debajo de los dos campos.
*/
export function CampoConAlta({ id, etiqueta, tipo, ayuda = "", aviso = null, puedeCrear, abierto, onAlternar, children }) {
  const mensaje = aviso?.tipo === tipo ? aviso.mensaje : ""
  const describe = [ayuda && `${id}-ayuda`, mensaje && `${id}-aviso`].filter(Boolean).join(" ") || undefined
  const nombre = tipo === "categoria" ? "Nueva categoría" : "Nueva marca"

  return (
    <div className="field">
      <label htmlFor={id}>{etiqueta}</label>

      <div className="campo-codigo-fila">
        {cloneElement(children, { id, "aria-describedby": describe })}

        {puedeCrear && (
          <button
            type="button"
            className="btn btn-secondary"
            aria-expanded={abierto}
            aria-controls={abierto ? `products-nueva-${tipo}` : undefined}
            onClick={() => onAlternar(tipo)}
          >
            <FaPlus aria-hidden="true" />
            {nombre}
          </button>
        )}
      </div>

      {ayuda && <span className="hint" id={`${id}-ayuda`}>{ayuda}</span>}
      <span className="hint alta-en-catalogo-aviso" id={`${id}-aviso`} role="status">{mensaje}</span>
    </div>
  )
}
