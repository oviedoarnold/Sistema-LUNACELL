import EstadoDeLaFila from "./EstadoDeLaFila"

const guion = (valor) => (valor === null || valor === undefined ? "—" : valor)

/*
  La lista de una ubicación. Un producto sin celda en la ubicación (nunca tuvo
  existencia allí) se muestra con 0 y la aclaración: para reabastecer cuenta como cero,
  pero no es lo mismo que haberlo tenido y agotarlo.
*/
function TablaDeUbicacion({ filas, puedeEditar, onConfigurar }) {
  return (
    <div className="table-wrap reabastecimiento-tabla">
      <table className="tabla-adaptable">
        <thead>
          <tr>
            <th scope="col">Producto</th>
            <th scope="col">SKU</th>
            <th scope="col">Categoría</th>
            <th scope="col" className="num">Existencia</th>
            <th scope="col" className="num">Mínimo</th>
            <th scope="col" className="num">Faltante</th>
            <th scope="col" className="num">En tránsito</th>
            <th scope="col">Estado</th>
            {puedeEditar && (
              <th scope="col">
                <span className="solo-lector">Acciones</span>
              </th>
            )}
          </tr>
        </thead>

        <tbody>
          {filas.map((fila) => (
            <tr key={`${fila.locationId}-${fila.productId}`} data-estado={fila.status}>
              <td>
                <span className="product-name">{fila.name}</span>
              </td>
              <td data-etiqueta="SKU">
                <span className="inventory-codigo">{fila.code || "—"}</span>
              </td>
              <td data-etiqueta="Categoría">{fila.category || "—"}</td>
              <td className="num" data-etiqueta="Existencia">
                <strong>{fila.stock}</strong>
                {!fila.hasCell && <span className="reabastecimiento-suave"> · sin registro</span>}
              </td>
              <td className="num" data-etiqueta="Mínimo">{guion(fila.minimum)}</td>
              <td className="num" data-etiqueta="Faltante">{fila.minimum === null ? "—" : fila.shortfall}</td>
              <td className="num" data-etiqueta="En tránsito">{fila.inTransit}</td>
              <td data-etiqueta="Estado">
                <EstadoDeLaFila fila={fila} />
              </td>
              {puedeEditar && (
                <td className="celda-acciones">
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => onConfigurar(fila)}
                    aria-label={`${fila.minimum === null ? "Configurar" : "Cambiar"} el mínimo de ${fila.name} en ${fila.locationName}`}
                  >
                    {fila.minimum === null ? "Configurar" : "Cambiar mínimo"}
                  </button>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export default TablaDeUbicacion
