import SearchInput from "../crud/SearchInput"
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

      <select className="filter-select" value={criterio.categoria} onChange={cambiar("categoria")} aria-label="Filtrar por categoría">
        <option value="">Todas las categorías</option>
        {categorias.map((c) => (
          <option key={c} value={c}>
            {c}
          </option>
        ))}
      </select>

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
