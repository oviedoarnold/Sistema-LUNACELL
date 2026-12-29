import { useContext, useEffect, useState } from "react"
import Swal from "sweetalert2"

import { LocationsContext } from "../../context/contexts"
import { useAuth } from "../../hooks/useAuth"
import { traerCambiosDeCaja } from "../../lib/api/ubicaciones"
import { getLocationTypeLabel } from "../../utils/locations"
import { fechaYHoraEnHonduras } from "../../utils/reporteDiario"

/*
  Caja diaria por ubicación (0070).

  «Usar caja diaria» muestra en Facturar la apertura, los gastos, los retiros y el
  cierre de esa ubicación. «Exigir apertura para vender» solo se enciende donde se
  usa la caja: encendido, no se cobra en línea sin caja abierta (las ventas sin
  conexión nunca se bloquean). Apagar «Usar» apaga también «Exigir».

  Lo cambia solo un administrador y la base lo vuelve a comprobar. Cada cambio
  queda en el historial con quién, cuándo, el valor anterior y el nuevo. Sin la
  0070 la base no tiene los interruptores: no se muestra nada.
*/

const NOMBRE = { usa: "Usar caja diaria", exige: "Exigir apertura para vender" }

function preguntaDe(ubicacion, cambio) {
  if (cambio.propiedad === "usa") {
    return cambio.valor
      ? {
          title: `¿Usar la caja diaria en «${ubicacion.name}»?`,
          text: "En Facturar aparecerán la apertura, los gastos, los retiros y el cierre de esta ubicación. Las ventas siguen igual: no se exige abrir la caja.",
          confirmButtonText: "Sí, usar la caja",
        }
      : {
          title: `¿Dejar de usar la caja diaria en «${ubicacion.name}»?`,
          text: "Facturar volverá a verse como antes. También se apaga «Exigir apertura para vender». Lo registrado se conserva y una caja abierta sigue abierta.",
          confirmButtonText: "Sí, dejar de usarla",
        }
  }

  return cambio.valor
    ? {
        title: `¿Exigir la apertura de caja para vender en «${ubicacion.name}»?`,
        text: "Sin caja abierta no se podrá cobrar en línea en esta ubicación: la pantalla ofrecerá abrirla. Las ventas sin conexión nunca se bloquean.",
        confirmButtonText: "Sí, exigir la apertura",
      }
    : {
        title: `¿Dejar de exigir la apertura en «${ubicacion.name}»?`,
        text: "Se podrá vender con la caja abierta, cerrada o sin abrir.",
        confirmButtonText: "Sí, dejar de exigirla",
      }
}

function CajaDiariaPorUbicacion() {
  const { locations = [], cambiarCajaDeUbicacion } = useContext(LocationsContext) || {}
  const { isAdmin } = useAuth()

  const [cambiando, setCambiando] = useState(null)
  const [cambios, setCambios] = useState([])
  const [version, setVersion] = useState(0)

  const ubicaciones = locations.filter((u) => u.cajaConfigurable && u.active)
  const disponible = ubicaciones.length > 0

  useEffect(() => {
    if (!isAdmin || !disponible) return

    let vigente = true

    traerCambiosDeCaja()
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

  const cambiar = async (ubicacion, cambio) => {
    if (!isAdmin || cambiando) return

    const respuesta = await Swal.fire({ icon: "question", showCancelButton: true, cancelButtonText: "Volver", ...preguntaDe(ubicacion, cambio) })

    if (!respuesta.isConfirmed) return

    const usa = cambio.propiedad === "usa" ? cambio.valor : ubicacion.usesCashRegister
    const exige = cambio.propiedad === "exige" ? cambio.valor : usa && ubicacion.requiresCashOpening

    setCambiando(ubicacion.id)

    try {
      await cambiarCajaDeUbicacion(ubicacion.id, { usa, exige })
      setVersion((v) => v + 1)
      Swal.fire({ icon: "success", title: "Guardado", text: `${NOMBRE[cambio.propiedad]} en «${ubicacion.name}»: ${cambio.valor ? "encendido" : "apagado"}.` })
    } catch (error) {
      Swal.fire({ icon: "error", title: "No se guardó el cambio", text: error.message })
    } finally {
      setCambiando(null)
    }
  }

  const bloqueado = !isAdmin || Boolean(cambiando)

  return (
    <section className="config-card" aria-labelledby="config-caja-diaria">
      <div className="config-section">
        <h2 className="config-titulo" id="config-caja-diaria">
          Caja diaria
        </h2>

        <p className="config-descripcion">
          Apertura, gastos, retiros y cierre de la caja en Facturar. La caja nunca impide vender, salvo donde se exige
          abrirla; las ventas sin conexión nunca se bloquean.
        </p>

        <ul className="config-cargo-ubicaciones config-caja-ubicaciones" aria-label="Caja diaria por ubicación">
          {ubicaciones.map((u) => (
            <li key={u.id} className="config-caja-ubicacion">
              <span className="config-cargo-nombre">
                {u.name}
                <span className="config-cargo-tipo">{getLocationTypeLabel(u.type)}</span>
              </span>

              <label className="config-cargo-interruptor">
                <input
                  type="checkbox"
                  role="switch"
                  checked={u.usesCashRegister}
                  disabled={bloqueado}
                  aria-label={`${NOMBRE.usa} en ${u.name}`}
                  onChange={() => cambiar(u, { propiedad: "usa", valor: !u.usesCashRegister })}
                />
                <span>{NOMBRE.usa}</span>
              </label>

              <label className="config-cargo-interruptor">
                <input
                  type="checkbox"
                  role="switch"
                  checked={u.requiresCashOpening}
                  disabled={bloqueado || !u.usesCashRegister}
                  aria-label={`${NOMBRE.exige} en ${u.name}`}
                  onChange={() => cambiar(u, { propiedad: "exige", valor: !u.requiresCashOpening })}
                />
                <span>{NOMBRE.exige}</span>
              </label>
            </li>
          ))}
        </ul>

        {!isAdmin && <p className="config-descripcion config-nota">Solo un administrador puede cambiarlo.</p>}

        {isAdmin && cambios.length > 0 && (
          <ul className="config-historial" aria-label="Últimos cambios de la caja diaria">
            {cambios.map((c) => (
              <li key={c.id}>
                <span>{fechaYHoraEnHonduras(c.en)}</span>
                <span>
                  {nombreDe(c.ubicacionId)}: {NOMBRE[c.propiedad] || c.propiedad} {c.nuevo ? "encendido" : "apagado"}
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

export default CajaDiariaPorUbicacion
