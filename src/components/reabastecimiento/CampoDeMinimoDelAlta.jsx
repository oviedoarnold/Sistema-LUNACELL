import FormField from "../forms/FormField"
import { CAMPO_DE_CANTIDAD } from "../../utils/camposNumericos"

/*
  El campo de «Nuevo producto» para el mínimo de Reabastecimiento de una ubicación. La
  etiqueta nombra la ubicación para que no se confunda con el mínimo general.
*/
function CampoDeMinimoDelAlta({ ubicacion, texto, setTexto, valido }) {
  if (!ubicacion) return null

  return (
    <FormField
      etiqueta={`Stock mínimo en ${ubicacion.name} (Reabastecimiento)`}
      ayuda={`Solo para ${ubicacion.name}: cuando su existencia llegue a esta cantidad o baje de ella, el producto aparece en Reabastecimiento. Déjalo vacío para configurarlo después.`}
      error={valido ? "" : "Escribe una cantidad entera de 0 en adelante, o déjalo vacío."}
    >
      <input
        id="products-minimo-ubicacion"
        type="number"
        {...CAMPO_DE_CANTIDAD}
        min="0"
        step="1"
        value={texto}
        onChange={(e) => setTexto(e.target.value)}
      />
    </FormField>
  )
}

export default CampoDeMinimoDelAlta
