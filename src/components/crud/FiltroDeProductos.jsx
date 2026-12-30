import SelectorDeFiltro from "./SelectorDeFiltro"

/*
  «Todas las categorías» y «Todas las marcas», juntos, al lado del buscador de
  productos. Recibe lo que da useFiltroDeProductos(). El de marca solo aparece cuando
  las marcas están disponibles. `desactivado`: se ven, pero todavía no se pueden usar.
*/
function FiltroDeProductos({ filtro, desactivado = false }) {
  return (
    <div className="filtro-de-productos" role="group" aria-label="Filtrar productos">
      <SelectorDeFiltro
        etiqueta="Filtrar por categoría"
        todas="Todas las categorías"
        opciones={filtro.categorias}
        valor={filtro.categoria}
        onCambiar={filtro.elegirCategoria}
        desactivado={desactivado}
      />

      {filtro.marcasDisponibles && (
        <SelectorDeFiltro
          etiqueta="Filtrar por marca"
          todas="Todas las marcas"
          opciones={filtro.marcas}
          valor={filtro.marca}
          onCambiar={filtro.elegirMarca}
          desactivado={desactivado}
        />
      )}
    </div>
  )
}

export default FiltroDeProductos
