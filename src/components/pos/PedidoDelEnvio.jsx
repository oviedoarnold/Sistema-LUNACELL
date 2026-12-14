import { fechaYHora } from "../../utils/format"

/*
  ¿A qué pedido va este envío? (0061). Lo normal es un pedido nuevo, como siempre. Con
  «Agregar a un pedido existente» se elige, de forma expresa, uno de los pedidos abiertos
  del mismo cliente en la misma ubicación que factura: un pedido consolidado (PCO) o un
  envío individual pendiente (PED), con el que se forma un consolidado. Así esa ubicación
  emite una sola factura. Nunca se agrega solo.

  Un pedido que lleva otro ISV no se puede elegir: no caben en una misma factura.
*/
function PedidoDelEnvio({ eleccion, onElegir, abiertos, conIsv, destino }) {
  const agregar = eleccion.modo === "agregar"

  return (
    <div className="field pos-campo pos-pedido-del-envio" role="group" aria-labelledby="pos-pedido-del-envio">
      <span id="pos-pedido-del-envio" className="rotulo-de-grupo">
        Pedido
      </span>

      <div className="pay-toggle">
        <button type="button" className={agregar ? "" : "active"} aria-pressed={!agregar} onClick={() => onElegir({ modo: "nuevo" })}>
          Crear nuevo pedido
        </button>

        <button type="button" className={agregar ? "active" : ""} aria-pressed={agregar} onClick={() => onElegir({ modo: "agregar" })}>
          Agregar a un pedido existente
        </button>
      </div>

      {agregar && abiertos.cargando && (
        <p className="pos-aviso-precios" role="status">
          Cargando los pedidos abiertos del cliente…
        </p>
      )}

      {agregar && abiertos.error && (
        <div className="pos-aviso-precios is-error" role="alert">
          <span>No se pudieron cargar los pedidos abiertos. {abiertos.error}</span>{" "}
          <button type="button" className="btn btn-secondary btn-sm" onClick={abiertos.recargar}>
            Reintentar
          </button>
        </div>
      )}

      {agregar && !abiertos.cargando && !abiertos.error && abiertos.opciones.length === 0 && (
        <p className="pos-aviso-precios" role="status">
          El cliente no tiene pedidos abiertos en {destino?.name || "esa ubicación"}. Crea un pedido nuevo.
        </p>
      )}

      {agregar && abiertos.opciones.length > 0 && (
        <ul className="pos-pedidos-abiertos">
          {abiertos.opciones.map((opcion) => {
            const otroIsv = opcion.conIsv !== conIsv
            const elegido = eleccion.id === opcion.id

            return (
              <li key={opcion.id}>
                <label className={elegido ? "pos-pedido-abierto is-elegido" : "pos-pedido-abierto"}>
                  <input
                    type="radio"
                    name="pos-pedido-abierto"
                    checked={elegido}
                    disabled={otroIsv}
                    onChange={() => onElegir({ modo: "agregar", id: opcion.id, tipo: opcion.tipo, numero: opcion.numero })}
                  />
                  <span>
                    <b>{opcion.numero}</b> · {fechaYHora(opcion.fecha)} · {opcion.envios} {opcion.envios === 1 ? "envío" : "envíos"} · {opcion.origenes.join(", ")}
                    {otroIsv && <span className="etiqueta-suave"> · lleva {opcion.conIsv ? "ISV" : "sin ISV"}: no se combina</span>}
                  </span>
                </label>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

export default PedidoDelEnvio
