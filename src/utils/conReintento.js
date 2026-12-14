import Swal from "sweetalert2"

import { CERRAR_SIN_REINTENTAR, textoSinRespuesta } from "./sinRespuesta"

/*
  Sin respuesta del servidor, la operación pudo hacerse o no. Se ofrece
  reintentar con la misma clave, que nunca la repite. null si se desiste.
*/
export async function conReintento(llamada, queSePudoHacer) {
  for (;;) {
    try {
      return await llamada()
    } catch (problema) {
      if (problema.motivo !== "sin-respuesta") throw problema

      const otraVez = await Swal.fire({
        icon: "warning",
        title: "No hubo respuesta del servidor",
        text: textoSinRespuesta(`${queSePudoHacer} Reintentar es seguro: el servidor no lo hace dos veces.`),
        showCancelButton: true,
        confirmButtonText: "Reintentar",
        cancelButtonText: CERRAR_SIN_REINTENTAR,
      })

      if (!otraVez.isConfirmed) return null
    }
  }
}
