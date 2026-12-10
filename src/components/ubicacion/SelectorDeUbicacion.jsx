import { useContext, useId } from "react"

import { LocationsContext } from "../../context/contexts"
import { SIN_UBICACION, TODAS_LAS_UBICACIONES } from "../../hooks/useFiltroDeUbicacion"

/*
  El selector del filtro de ubicación (useFiltroDeUbicacion). Primero la ubicación
  propia, luego las demás y al final «Todas las ubicaciones». `conSinDeterminar`
  añade los documentos sin ubicación (cotizaciones anteriores a la 0059). Al vendedor
  no se le muestra.
*/
function SelectorDeUbicacion({ filtro, conSinDeterminar = false, etiquetaSinDeterminar = "Ubicación no determinada" }) {
  const { locations = [] } = useContext(LocationsContext) || {}
  const id = useId()

  if (!filtro.visible) return null

  const propia = locations.find((u) => String(u.id) === String(filtro.propia))
  const otras = locations
    .filter((u) => String(u.id) !== String(filtro.propia))
    .sort((a, b) => String(a.name).localeCompare(String(b.name), "es"))

  return (
    <div className="selector-de-ubicacion">
      <label htmlFor={id}>Ubicación</label>

      <select id={id} className="filter-select" value={filtro.ubicacion} onChange={(event) => filtro.elegir(event.target.value)}>
        {propia && <option value={propia.id}>{`${propia.name} (mi ubicación)`}</option>}

        {otras.map((u) => (
          <option key={u.id} value={u.id}>
            {u.name}
          </option>
        ))}

        <option value={TODAS_LAS_UBICACIONES}>Todas las ubicaciones</option>

        {conSinDeterminar && <option value={SIN_UBICACION}>{etiquetaSinDeterminar}</option>}
      </select>

      {filtro.sinUbicacionPropia && (
        <p className="selector-de-ubicacion-aviso" role="note">
          No tienes una ubicación asignada: se muestran todas las ubicaciones.
        </p>
      )}
    </div>
  )
}

export default SelectorDeUbicacion
