import { useContext, useEffect, useState } from "react"
import Swal from "sweetalert2"

import { LocationsContext, ProductContext } from "../../context/contexts"
import { useAuth } from "../../hooks/useAuth"
import { traerCambiosDeIsvIncluido } from "../../lib/api/ubicaciones"
import { getLocationTypeLabel } from "../../utils/locations"
import { fechaYHoraEnHonduras } from "../../utils/reporteDiario"
import { precioSinIsv } from "../../utils/isvIncluido"

/*
  «Los precios incluyen ISV» (0069), en la ubicación que emite factura fiscal.

  Encendida, el precio del producto es el final: la base saca el ISV de él en vez
  de sumarlo encima. Lo cambia solo un administrador, y la base lo vuelve a
  comprobar: a quien no lo es se lo rechaza aunque llegara a enviar, y en una
  ubicación sin factura fiscal no se puede encender. Cada cambio queda en el
  historial con quién, cuándo, el valor anterior y el nuevo. Lo ya facturado
  conserva sus importes.

  Sin la 0069 la base no tiene la propiedad, y sin ubicación fiscal no aplica: no
  se muestra nada.
*/

const formato = (valor) => valor.toLocaleString("es-HN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })

function IsvIncluidoPorUbicacion() {
  const { locations = [], cambiarIsvIncluidoDeUbicacion } = useContext(LocationsContext) || {}
  const { company } = useContext(ProductContext) || {}
  const { isAdmin } = useAuth()

  const [cambiando, setCambiando] = useState(null)
  const [cambios, setCambios] = useState([])
  // Sube al guardar, para volver a leer el historial.
  const [version, setVersion] = useState(0)

  const fiscales = locations.filter((u) => u.isvIncluidoConfigurable && u.fiscal && u.active)
  const disponible = fiscales.length > 0
  const tasa = Number(company?.taxRate ?? 15)

  useEffect(() => {
    if (!isAdmin || !disponible) return

    let vigente = true

    traerCambiosDeIsvIncluido()
      .then((lista) => {
        if (vigente) setCambios(lista)
      })
      .catch(() => {})

    return () => {
      vigente = false
    }
  }, [isAdmin, disponible, version])

  if (!disponible) return null

  const nombreDe = (id) => locations.find((u) => String(u.id) === String(id))?.name || "Ubicación"
  const ejemplo = precioSinIsv(299, tasa)

  const cambiar = async (ubicacion) => {
    if (!isAdmin || cambiando) return

    const incluira = !ubicacion.pricesIncludeTax

    const respuesta = await Swal.fire({
      icon: "question",
      title: incluira
        ? `¿Los precios de «${ubicacion.name}» ya incluyen el ISV?`
        : `¿Sumar el ISV encima de los precios en «${ubicacion.name}»?`,
      text: incluira
        ? `Desde ahora el precio del producto es el que paga el cliente: un producto de L 299.00 se cobra L 299.00 (gravado L ${formato(ejemplo)} + ISV L ${formato(299 - ejemplo)}). Lo ya facturado no cambia.`
        : `Desde ahora el ISV (${tasa} %) se suma encima del precio, como antes. Lo ya facturado no cambia.`,
      showCancelButton: true,
      confirmButtonText: incluira ? "Sí, ya incluyen el ISV" : "Sí, sumar el ISV",
      cancelButtonText: "Volver",
    })

    if (!respuesta.isConfirmed) return

    setCambiando(ubicacion.id)

    try {
      await cambiarIsvIncluidoDeUbicacion(ubicacion.id, incluira)
      setVersion((v) => v + 1)

      Swal.fire({
        icon: "success",
        title: "Guardado",
        text: incluira
          ? `En «${ubicacion.name}» los precios ya incluyen el ISV.`
          : `En «${ubicacion.name}» el ISV se suma encima del precio.`,
      })
    } catch (error) {
      Swal.fire({ icon: "error", title: "No se guardó el cambio", text: error.message })
    } finally {
      setCambiando(null)
    }
  }

  return (
    <section className="config-card" aria-labelledby="config-isv-incluido">
      <div className="config-section">
        <h2 className="config-titulo" id="config-isv-incluido">
          Los precios incluyen ISV
        </h2>

        <p className="config-descripcion">
          Solo en la ubicación que emite factura fiscal. Encendido, el precio del producto es el final: la factura saca
          el ISV de él en vez de sumarlo encima.
        </p>

        <ul className="config-cargo-ubicaciones" aria-label="Ubicaciones fiscales cuyos precios incluyen el ISV">
          {fiscales.map((u) => (
            <li key={u.id}>
              <label className="config-cargo-ubicacion">
                <span className="config-cargo-nombre">
                  {u.name}
                  <span className="config-cargo-tipo">{getLocationTypeLabel(u.type)}</span>
                </span>

                <span className="config-cargo-interruptor">
                  <input
                    type="checkbox"
                    role="switch"
                    checked={u.pricesIncludeTax}
                    disabled={!isAdmin || Boolean(cambiando)}
                    aria-label={`Los precios incluyen ISV en ${u.name}`}
                    onChange={() => cambiar(u)}
                  />
                  <span aria-hidden="true">{u.pricesIncludeTax ? "Incluyen ISV" : "ISV encima"}</span>
                </span>
              </label>
            </li>
          ))}
        </ul>

        {!isAdmin && <p className="config-descripcion config-nota">Solo un administrador puede cambiarlo.</p>}

        {isAdmin && cambios.length > 0 && (
          <ul className="config-historial" aria-label="Últimos cambios de «Los precios incluyen ISV»">
            {cambios.map((c) => (
              <li key={c.id}>
                <span>{fechaYHoraEnHonduras(c.en)}</span>
                <span>
                  {nombreDe(c.ubicacionId)}: {c.incluia ? "incluían ISV" : "ISV encima"} → {c.incluye ? "incluyen ISV" : "ISV encima"}
                </span>
                <span>{c.por}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  )
}

export default IsvIncluidoPorUbicacion
