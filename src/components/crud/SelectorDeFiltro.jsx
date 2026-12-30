/*
  Un selector de filtro con «Todas …» primero, con el estilo `filter-select`. Solo
  presentación: las opciones ({ valor, texto }) y qué se filtra las decide quien lo usa.
*/
function SelectorDeFiltro({ etiqueta, todas, opciones, valor, onCambiar, desactivado = false }) {
  return (
    <select
      className="filter-select"
      aria-label={etiqueta}
      value={valor}
      disabled={desactivado}
      onChange={(evento) => onCambiar(evento.target.value)}
    >
      <option value="">{todas}</option>

      {opciones.map((o) => (
        <option key={o.valor} value={o.valor}>
          {o.texto}
        </option>
      ))}
    </select>
  )
}

export default SelectorDeFiltro
