/*
  Las cifras de lo que se está mirando. En el consolidado un producto que falta en dos
  ubicaciones cuenta una vez como producto y dos como necesidad: se muestran las dos
  cosas para que no se confundan.
*/
function Indicadores({ datos, consolidado = false }) {
  const tarjetas = [
    {
      id: "por-reabastecer",
      etiqueta: "Por reabastecer",
      valor: datos.productos,
      detalle: consolidado ? `${datos.necesidades} necesidades por ubicación` : "En su mínimo o por debajo",
      tono: datos.productos > 0 ? "warn" : "ok",
    },
    {
      id: "agotados",
      etiqueta: "Agotados",
      valor: datos.agotados,
      detalle: consolidado ? `${datos.necesidadesAgotadas} por ubicación` : "Sin existencia",
      tono: datos.agotados > 0 ? "danger" : "ok",
    },
    {
      id: "faltante",
      etiqueta: "Unidades faltantes",
      valor: datos.faltante,
      detalle: `${datos.faltanteNeto} sin cubrir con traslados`,
      tono: "",
    },
    { id: "en-transito", etiqueta: "En tránsito", valor: datos.enTransito, detalle: "Unidades en traslados", tono: "blue" },
    {
      id: "sin-configurar",
      etiqueta: "Sin configurar",
      valor: datos.sinConfigurar,
      detalle: consolidado ? `${datos.paresSinConfigurar} por ubicación` : "Productos sin mínimo",
      tono: "",
    },
  ]

  return (
    <section className="dash-grid reabastecimiento-indicadores" aria-label="Indicadores de reabastecimiento">
      {tarjetas.map((t) => (
        <div key={t.id} className={`stat-card ${t.tono}`.trim()} data-indicador={t.id}>
          <span className="label">{t.etiqueta}</span>
          <span className="value">{t.valor}</span>
          <span className="sub-val">{t.detalle}</span>
        </div>
      ))}
    </section>
  )
}

export default Indicadores
