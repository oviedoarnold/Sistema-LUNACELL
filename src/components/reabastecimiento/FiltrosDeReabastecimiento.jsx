import SearchInput from "../crud/SearchInput"
import SelectorDeFiltro from "../crud/SelectorDeFiltro"
import { FILTROS_DE_ESTADO } from "../../utils/reabastecimiento"

// Búsqueda por nombre o SKU, categoría y estado. No consulta nada: filtra lo cargado.
function FiltrosDeReabastecimiento({ criterio, categorias, onCambiar }) {
  const cambiar = (campo) => (evento) => onCambiar({ ...criterio, [campo]: evento.target.value })

  return (
    <div className="toolbar reabastecimiento-filtros">
      <SearchInput
        value={criterio.busqueda}
        onChange={cambiar("busqueda")}
        placeholder="Buscar por SKU o producto..."
        etiqueta="Buscar por SKU o nombre del producto"
      />

      <SelectorDeFiltro
        etiqueta="Filtrar por categoría"
        todas="Todas las categorías"
        opciones={categorias.map((c) => ({ valor: c, texto: c }))}
        valor={criterio.categoria}
        onCambiar={(categoria) => onCambiar({ ...criterio, categoria })}
      />

      <select className="filter-select" value={criterio.estado} onChange={cambiar("estado")} aria-label="Filtrar por estado">
        {FILTROS_DE_ESTADO.map((f) => (
          <option key={f.id} value={f.id}>
            {f.texto}
          </option>
        ))}
      </select>
    </div>
  )
}

export default FiltrosDeReabastecimiento
