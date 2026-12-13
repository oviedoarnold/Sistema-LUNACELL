/*
  Lo que se dice bajo el selector de clientes en «Enviar pedido» (0060): la lista es la
  cartera de la ubicación que factura. Distingue cargando, error y cartera vacía, y dice
  qué hacer si el cliente no está: el vendedor no registra clientes en una cartera ajena
  (pide el registro al destino o al administrador); el administrador sí, en el destino.
*/
function AvisoDeClientesDelDestino({ destino, clientes, esAdmin }) {
  if (!destino) {
    return (
      <p className="pos-aviso-precios" role="status">
        Elige la ubicación que factura para ver sus clientes.
      </p>
    )
  }

  if (clientes.cargando) {
    return (
      <p className="pos-aviso-precios" role="status">
        Cargando los clientes de {destino.name}…
      </p>
    )
  }

  if (clientes.error) {
    return (
      <div className="pos-aviso-precios is-error" role="alert">
        <span>No se pudieron cargar los clientes de {destino.name}. {clientes.error}</span>{" "}
        <button type="button" className="btn btn-secondary btn-sm" onClick={clientes.recargar}>
          Reintentar
        </button>
      </div>
    )
  }

  const comoRegistrar = esAdmin
    ? `Puedes registrarlo en la cartera de ${destino.name} con «Registrar cliente nuevo».`
    : `Pide a ${destino.name} o al administrador que lo registre en su cartera.`

  if (clientes.clientes.length === 0) {
    return (
      <p className="pos-aviso-precios" role="status">
        {destino.name} todavía no tiene clientes en su cartera. {comoRegistrar}
      </p>
    )
  }

  return (
    <p className="pos-aviso-precios" role="status">
      Clientes de {destino.name}. ¿No está el cliente? {comoRegistrar}
    </p>
  )
}

export default AvisoDeClientesDelDestino
