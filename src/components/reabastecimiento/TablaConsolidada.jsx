import EstadoDeLaFila from "./EstadoDeLaFila"

/*
  Una fila por producto y una columna por ubicación habilitada, con lo de cada una por
  separado: existencias y mínimos no se suman entre ubicaciones. Solo se suman los
  faltantes y el tránsito, que son necesidades, y aun así el total no es lo que hay que
  comprar: parte puede salir de otra ubicación.
*/
function CeldaDeUbicacion({ fila }) {
  if (!fila) return "—"

  return (
    <span className="reabastecimiento-celda">
      <span>
        <strong>{fila.stock}</strong> / {fila.minimum ?? "—"}
        {fila.inTransit > 0 && <span className="reabastecimiento-suave"> · {fila.inTransit} en tránsito</span>}
      </span>
      <EstadoDeLaFila fila={fila} />
    </span>
  )
}

function TablaConsolidada({ productos, ubicaciones }) {
  return (
    <div className="table-wrap reabastecimiento-tabla">
      <table className="tabla-adaptable">
        <thead>
          <tr>
            <th scope="col">Producto</th>
            <th scope="col">SKU</th>
            <th scope="col">Categoría</th>
            {ubicaciones.map((u) => (
              <th scope="col" key={u.id}>
                {u.name}
                <span className="reabastecimiento-suave"> (existencia / mínimo)</span>
              </th>
            ))}
            <th scope="col" className="num">Faltante total</th>
            <th scope="col" className="num">En tránsito</th>
          </tr>
        </thead>

        <tbody>
          {productos.map((p) => (
            <tr key={p.productId}>
              <td>
                <span className="product-name">{p.name}</span>
              </td>
              <td data-etiqueta="SKU">
                <span className="inventory-codigo">{p.code || "—"}</span>
              </td>
              <td data-etiqueta="Categoría">{p.category || "—"}</td>
              {ubicaciones.map((u) => (
                <td key={u.id} data-etiqueta={u.name}>
                  <CeldaDeUbicacion fila={p.porUbicacion[u.id]} />
                </td>
              ))}
              <td className="num" data-etiqueta="Faltante total">
                <strong>{p.shortfall}</strong>
              </td>
              <td className="num" data-etiqueta="En tránsito">{p.inTransit}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export default TablaConsolidada
