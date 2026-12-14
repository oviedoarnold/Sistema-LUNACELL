import { useState } from "react"
import { FaClipboardList } from "react-icons/fa"

import FormField from "../forms/FormField"
import ModalShell from "../forms/ModalShell"
import { guardarMinimo } from "../../lib/api/reabastecimiento"
import { CAMPO_DE_CANTIDAD } from "../../utils/camposNumericos"
import { leerMinimo } from "../../utils/reabastecimiento"

/*
  El stock mínimo de un producto en una ubicación. Es solo de esa ubicación: el mínimo
  general del producto (el de Inventario) no se toca ni se copia.

  Se guarda con la versión que vio quien edita. Si otro vendedor lo cambió mientras
  tanto, la base no sobrescribe: devuelve el valor vigente y aquí se muestra, para que
  la persona decida con lo que hay ahora y no con lo que vio hace un rato.
*/
function DialogoDeMinimo({ fila, onCerrar, onGuardado }) {
  const [texto, setTexto] = useState(fila.minimum === null || fila.minimum === undefined ? "" : String(fila.minimum))
  const [version, setVersion] = useState(fila.version ?? null)
  const [error, setError] = useState("")
  const [aviso, setAviso] = useState("")
  const [guardando, setGuardando] = useState(false)

  async function guardar(evento) {
    evento.preventDefault()

    const { valido, valor } = leerMinimo(texto)

    if (!valido || valor === null) {
      setError("Escribe una cantidad entera de 0 en adelante.")
      return
    }

    setError("")
    setGuardando(true)

    try {
      const r = await guardarMinimo({ productoId: fila.productId, ubicacionId: fila.locationId, minimo: valor, version })

      onGuardado({ ...r, fila })
    } catch (e) {
      if (e.motivo === "cambio-concurrente" && e.vigente) {
        setVersion(e.vigente.version)
        setTexto(String(e.vigente.minimo))
        setAviso(
          `${e.vigente.por || "Otro usuario"} acaba de cambiar este mínimo a ${e.vigente.minimo}. Revisa el valor y guarda de nuevo si quieres cambiarlo.`
        )
      } else {
        setError(e.message)
      }
    } finally {
      setGuardando(false)
    }
  }

  return (
    <ModalShell
      titulo="Stock mínimo"
      subtitulo={`${fila.name} · ${fila.locationName}`}
      icono={<FaClipboardList aria-hidden="true" />}
      onCerrar={onCerrar}
      acciones={
        <>
          <button type="button" className="btn btn-secondary" onClick={onCerrar} disabled={guardando}>
            Cancelar
          </button>
          <button type="submit" form="form-minimo-reabastecimiento" className="btn btn-primary" disabled={guardando}>
            {guardando ? "Guardando…" : "Guardar mínimo"}
          </button>
        </>
      }
    >
      <form id="form-minimo-reabastecimiento" className="form-grid reabastecimiento-form" onSubmit={guardar} noValidate>
        {aviso && (
          <p className="alert-banner full" role="alert">
            {aviso}
          </p>
        )}

        <FormField
          etiqueta={`Stock mínimo en ${fila.locationName}`}
          ayuda={`Cuando la existencia en ${fila.locationName} llegue a esta cantidad o baje de ella, el producto aparece en Reabastecimiento. No cambia el mínimo general del producto ni el de otras ubicaciones.`}
          error={error}
          ancho="full"
        >
          <input
            type="number"
            min="0"
            step="1"
            value={texto}
            onChange={(e) => setTexto(e.target.value)}
            {...CAMPO_DE_CANTIDAD}
          />
        </FormField>

        <p className="reabastecimiento-suave full">
          Existencia actual: <strong>{fila.stock}</strong>
          {fila.updatedBy ? ` · Último cambio: ${fila.updatedBy}` : ""}
        </p>
      </form>
    </ModalShell>
  )
}

export default DialogoDeMinimo
