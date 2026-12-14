import { useCallback, useEffect, useState } from "react"
import { FaExclamationTriangle } from "react-icons/fa"

import EmptyState from "../crud/EmptyState"
import StatusBadge from "../crud/StatusBadge"
import { configurarUbicacion, traerConfiguracion } from "../../lib/api/reabastecimiento"

function textoDelBoton(ubicacion, cambiando) {
  if (cambiando === ubicacion.id) return "Guardando…"

  return ubicacion.enabled ? "Deshabilitar" : "Habilitar"
}

/*
  Qué ubicaciones usan Reabastecimiento. Solo el administrador la ve y la base lo vuelve
  a exigir. Habilitar una ubicación es lo único que hace falta para que todos sus
  vendedores activos tengan el módulo: no hay permisos individuales que repartir.
  Deshabilitarla quita el acceso sin borrar los mínimos que se configuraron.
*/
function ConfiguracionDeUbicaciones({ enLinea, onCambio }) {
  const [estado, setEstado] = useState({ cargando: true, ubicaciones: [], error: "" })
  const [cambiando, setCambiando] = useState(null)
  const [error, setError] = useState("")

  const cargar = useCallback(
    () =>
      traerConfiguracion().then(
        (ubicaciones) => setEstado({ cargando: false, ubicaciones, error: "" }),
        (e) => setEstado({ cargando: false, ubicaciones: [], error: e.message })
      ),
    []
  )

  useEffect(() => {
    void cargar()
  }, [cargar])

  async function alternar(ubicacion) {
    setError("")
    setCambiando(ubicacion.id)

    try {
      await configurarUbicacion(ubicacion.id, !ubicacion.enabled)
      await cargar()
      onCambio()
    } catch (e) {
      setError(e.message)
    } finally {
      setCambiando(null)
    }
  }

  if (estado.cargando) return <p className="crud-cargando" role="status">Cargando ubicaciones…</p>

  if (estado.error) {
    return <EmptyState Icono={FaExclamationTriangle} titulo="No se pudo cargar la configuración" descripcion={estado.error} />
  }

  return (
    <section aria-label="Ubicaciones con Reabastecimiento">
      <p className="reabastecimiento-nota">
        Los vendedores activos asignados a una ubicación habilitada ven Reabastecimiento solos y configuran los mínimos de
        su ubicación. Al deshabilitarla dejan de verlo; los mínimos configurados se conservan.
      </p>

      {error && (
        <p className="alert-banner" role="alert">
          {error}
        </p>
      )}

      <div className="table-wrap reabastecimiento-tabla">
        <table className="tabla-adaptable">
          <thead>
            <tr>
              <th scope="col">Ubicación</th>
              <th scope="col" className="num">Vendedores activos</th>
              <th scope="col">Reabastecimiento</th>
              <th scope="col">Último cambio</th>
              <th scope="col">
                <span className="solo-lector">Acciones</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {estado.ubicaciones.map((u) => (
              <tr key={u.id}>
                <td>
                  <span className="product-name">{u.name}</span>
                </td>
                <td className="num" data-etiqueta="Vendedores activos">{u.sellers}</td>
                <td data-etiqueta="Reabastecimiento">
                  <StatusBadge variante={u.enabled ? "ok" : "neutral"}>{u.enabled ? "Habilitada" : "No habilitada"}</StatusBadge>
                </td>
                <td data-etiqueta="Último cambio">{u.updatedBy || "—"}</td>
                <td className="celda-acciones">
                  <button
                    type="button"
                    className={u.enabled ? "btn btn-secondary btn-sm" : "btn btn-primary btn-sm"}
                    disabled={!enLinea || cambiando !== null}
                    onClick={() => alternar(u)}
                    aria-label={`${u.enabled ? "Deshabilitar" : "Habilitar"} Reabastecimiento en ${u.name}`}
                  >
                    {textoDelBoton(u, cambiando)}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}

export default ConfiguracionDeUbicaciones
