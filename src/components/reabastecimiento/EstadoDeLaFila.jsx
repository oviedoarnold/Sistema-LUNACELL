import { FaTruck } from "react-icons/fa"

import StatusBadge from "../crud/StatusBadge"
import { estadoDeLaFila, porReabastecer } from "../../utils/reabastecimiento"

/*
  El estado físico (agotado, bajo, normal, sin configurar) y, aparte, lo que viene en
  camino: «Cubierto por traslado» acompaña al estado, nunca lo reemplaza, porque el
  tránsito todavía no es existencia.
*/
function EstadoDeLaFila({ fila }) {
  const { texto, variante } = estadoDeLaFila(fila)
  const parcial = porReabastecer(fila) && !fila.covered && fila.inTransit > 0

  return (
    <span className="reabastecimiento-estado">
      <StatusBadge variante={variante}>{texto}</StatusBadge>
      {fila.covered && (
        <StatusBadge variante="proceso" Icono={FaTruck}>
          Cubierto por traslado
        </StatusBadge>
      )}
      {parcial && <span className="reabastecimiento-suave">Traslado parcial: faltan {fila.netShortfall}</span>}
    </span>
  )
}

export default EstadoDeLaFila
