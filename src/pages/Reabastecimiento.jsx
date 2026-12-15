import { useMemo, useState } from "react"
import { FaCheckCircle, FaClipboardList, FaExclamationTriangle, FaLock, FaWifi } from "react-icons/fa"

import EmptyState from "../components/crud/EmptyState"
import PageHeader from "../components/crud/PageHeader"
import Paginacion from "../components/crud/Paginacion"
import ConfiguracionDeUbicaciones from "../components/reabastecimiento/ConfiguracionDeUbicaciones"
import DialogoDeMinimo from "../components/reabastecimiento/DialogoDeMinimo"
import FiltrosDeReabastecimiento from "../components/reabastecimiento/FiltrosDeReabastecimiento"
import Indicadores from "../components/reabastecimiento/Indicadores"
import TablaConsolidada from "../components/reabastecimiento/TablaConsolidada"
import TablaDeUbicacion from "../components/reabastecimiento/TablaDeUbicacion"
import { useAuth } from "../hooks/useAuth"
import { useEnLinea, useListaDeReabastecimiento } from "../hooks/useListaDeReabastecimiento"
import { avisarCambioDeReabastecimiento, useReabastecimiento } from "../hooks/useReabastecimiento"
import { rebanada } from "../utils/paginacion"
import "../styles/reabastecimiento.css"
import { categoriasDe, consolidar, filtrar, filtrarConsolidado, indicadores, ordenar } from "../utils/reabastecimiento"

/*
  Reabastecimiento (0064): qué productos llegaron a su stock mínimo, o bajaron de él,
  en cada ubicación habilitada. Solo avisa: no compra, no traslada y no muestra costos.

  El vendedor ve su ubicación y configura sus mínimos. El administrador ve el
  consolidado, cada ubicación habilitada y la configuración. Qué ve cada uno lo decide
  la base; esta pantalla solo dibuja lo que llegó.
*/

const POR_PAGINA = 25
const CRITERIO_INICIAL = { busqueda: "", categoria: "", estado: "por-reabastecer" }

const hora = (fecha) => (fecha ? fecha.toLocaleTimeString("es-HN", { hour: "2-digit", minute: "2-digit" }) : "")

function pestanasDe(resumen) {
  if (!resumen.administrador) return []

  return [
    { id: "consolidado", texto: "Consolidado" },
    ...resumen.ubicaciones.map((u) => ({ id: u.id, texto: u.name })),
    { id: "configuracion", texto: "Configuración" },
  ]
}

function AvisoSinConexion({ actualizadoEn }) {
  return (
    <p className="alert-banner reabastecimiento-sin-conexion" role="status">
      <FaWifi aria-hidden="true" /> Sin conexión. Reabastecimiento necesita conexión para estar al día
      {actualizadoEn ? `: lo que ves es de las ${hora(actualizadoEn)} y puede haber cambiado.` : "."} No se pueden
      cambiar mínimos hasta que vuelva.
    </p>
  )
}

function Reabastecimiento() {
  const { resumen, cargado } = useReabastecimiento()
  const enLinea = useEnLinea()

  if (!cargado) {
    return (
      <div className="view active crud reabastecimiento">
        <p className="crud-cargando" role="status">
          Cargando Reabastecimiento…
        </p>
      </div>
    )
  }

  if (!resumen.acceso) {
    return (
      <div className="view active crud reabastecimiento">
        <PageHeader descripcion="Productos que llegaron a su stock mínimo en tu ubicación." />
        <EmptyState
          Icono={enLinea ? FaLock : FaWifi}
          titulo={enLinea ? "Reabastecimiento no está disponible para tu ubicación" : "Reabastecimiento necesita conexión"}
          descripcion={
            enLinea
              ? "Lo tienen los vendedores de las ubicaciones habilitadas por el administrador."
              : "Vuelve a abrir esta sección cuando haya conexión."
          }
        />
      </div>
    )
  }

  return <VistaDeReabastecimiento resumen={resumen} enLinea={enLinea} />
}

function VistaDeReabastecimiento({ resumen, enLinea }) {
  const { user } = useAuth()
  const { actualizadoEn: marca, recargar: recargarResumen } = useReabastecimiento()
  const lista = useListaDeReabastecimiento({ clave: `${user?.id || ""}|${resumen.administrador}`, marca })

  const pestanas = pestanasDe(resumen)
  const [eleccion, setEleccion] = useState("consolidado")
  const pestana = pestanas.length === 0 || pestanas.some((p) => p.id === eleccion) ? eleccion : "consolidado"

  // El vendedor ve su ubicación; el administrador, la de la pestaña elegida.
  const ubicacionId = resumen.administrador ? pestana : resumen.propia?.id
  const vista = pestana === "consolidado" && resumen.administrador ? "consolidado" : "ubicacion"

  const [criterio, setCriterio] = useState(CRITERIO_INICIAL)
  const [pagina, setPagina] = useState({ clave: "", n: 1 })
  const [editando, setEditando] = useState(null)
  const [mensaje, setMensaje] = useState("")

  const filasDeLaVista = useMemo(
    () => (vista === "consolidado" ? lista.filas : lista.filas.filter((f) => f.locationId === ubicacionId)),
    [lista.filas, vista, ubicacionId]
  )

  const datos = useMemo(() => indicadores(filasDeLaVista), [filasDeLaVista])
  const categorias = useMemo(() => categoriasDe(filasDeLaVista), [filasDeLaVista])

  const visibles = useMemo(
    () =>
      vista === "consolidado" ? filtrarConsolidado(consolidar(filasDeLaVista), criterio) : ordenar(filtrar(filasDeLaVista, criterio)),
    [vista, filasDeLaVista, criterio]
  )

  const claveDePagina = `${pestana}|${criterio.busqueda}|${criterio.categoria}|${criterio.estado}`
  const paginaActual = pagina.clave === claveDePagina ? pagina.n : 1
  const deLaPagina = rebanada(visibles, paginaActual, POR_PAGINA)

  function alGuardar({ fila, minimum, unchanged }) {
    setEditando(null)
    setMensaje(unchanged ? `El mínimo de ${fila.name} ya era ${minimum}.` : `Mínimo de ${fila.name} en ${fila.locationName}: ${minimum}.`)
    void lista.recargar()
    avisarCambioDeReabastecimiento()
  }

  const ubicacionVisible = resumen.administrador ? resumen.ubicaciones.find((u) => u.id === pestana) : resumen.propia

  return (
    <div className="view active crud reabastecimiento">
      <PageHeader
        descripcion={
          resumen.administrador
            ? "Productos en su stock mínimo o por debajo, en cada ubicación habilitada. No incluye costos ni compras."
            : `Productos en su stock mínimo o por debajo en ${resumen.propia?.name}. Aquí configuras los mínimos de tu ubicación.`
        }
      />

      {!enLinea && <AvisoSinConexion actualizadoEn={lista.actualizadoEn} />}

      {pestanas.length > 0 && (
        <div className="conciliacion-pestanas reabastecimiento-pestanas" role="tablist" aria-label="Vistas de reabastecimiento">
          {pestanas.map(({ id, texto }) => (
            <button
              key={id}
              type="button"
              role="tab"
              id={`pestana-${id}`}
              aria-selected={pestana === id}
              aria-controls="panel-reabastecimiento"
              className={pestana === id ? "btn btn-primary" : "btn btn-ghost"}
              onClick={() => {
                setEleccion(id)
                setMensaje("")
              }}
            >
              {texto}
            </button>
          ))}
        </div>
      )}

      <div role={pestanas.length > 0 ? "tabpanel" : undefined} id="panel-reabastecimiento" aria-labelledby={pestanas.length > 0 ? `pestana-${pestana}` : undefined}>
        {pestana === "configuracion" ? (
          <ConfiguracionDeUbicaciones enLinea={enLinea} onCambio={recargarResumen} />
        ) : (
          <ContenidoDeLaLista
            {...{ lista, vista, datos, categorias, criterio, visibles, deLaPagina, paginaActual, mensaje, enLinea, resumen }}
            ubicacion={ubicacionVisible}
            onCriterio={setCriterio}
            onPagina={(n) => setPagina({ clave: claveDePagina, n })}
            onConfigurar={setEditando}
          />
        )}
      </div>

      {editando && <DialogoDeMinimo fila={editando} onCerrar={() => setEditando(null)} onGuardado={alGuardar} />}
    </div>
  )
}

function ContenidoDeLaLista({
  lista,
  vista,
  datos,
  categorias,
  criterio,
  visibles,
  deLaPagina,
  paginaActual,
  mensaje,
  enLinea,
  resumen,
  ubicacion,
  onCriterio,
  onPagina,
  onConfigurar,
}) {
  if (lista.cargando) return <p className="crud-cargando" role="status">Cargando la lista…</p>

  if (lista.error && lista.filas.length === 0) {
    return <EmptyState Icono={FaExclamationTriangle} titulo="No se pudo cargar Reabastecimiento" descripcion={lista.error} />
  }

  if (vista === "consolidado" && resumen.ubicaciones.length === 0) {
    return (
      <EmptyState
        Icono={FaClipboardList}
        titulo="Ninguna ubicación habilitada"
        descripcion="Habilita en la pestaña Configuración las ubicaciones que usarán Reabastecimiento."
      />
    )
  }

  const consolidado = vista === "consolidado"

  return (
    <>
      {mensaje && (
        <p className="reabastecimiento-mensaje" role="status">
          <FaCheckCircle aria-hidden="true" /> {mensaje}
        </p>
      )}

      {ubicacion && !consolidado && (
        <p className="reabastecimiento-ubicacion">
          Ubicación: <strong>{ubicacion.name}</strong>
        </p>
      )}

      <Indicadores datos={datos} consolidado={consolidado} />

      {consolidado && (
        <p className="reabastecimiento-nota">
          El faltante total suma lo que necesita cada ubicación para llegar a su mínimo. No es una cantidad de compra:
          parte puede cubrirse con traslados entre ubicaciones.
        </p>
      )}

      <FiltrosDeReabastecimiento criterio={criterio} categorias={categorias} onCambiar={onCriterio} />

      {visibles.length === 0 ? (
        <SinResultados criterio={criterio} datos={datos} onCriterio={onCriterio} />
      ) : (
        <>
          {consolidado ? (
            <TablaConsolidada productos={deLaPagina} ubicaciones={resumen.ubicaciones} />
          ) : (
            <TablaDeUbicacion filas={deLaPagina} puedeEditar={enLinea} onConfigurar={onConfigurar} />
          )}
          <Paginacion pagina={paginaActual} total={visibles.length} porPagina={POR_PAGINA} onCambiar={onPagina} etiqueta="Páginas de reabastecimiento" />
        </>
      )}
    </>
  )
}

/*
  Sin nada que reabastecer no es lo mismo que sin mínimos: si hay productos sin
  configurar se dice, porque esos nunca van a aparecer en la lista por sí solos.
*/
function SinResultados({ criterio, datos, onCriterio }) {
  const porDefecto = criterio.estado === "por-reabastecer" && !criterio.busqueda.trim() && !criterio.categoria

  if (!porDefecto) {
    return <EmptyState Icono={FaClipboardList} titulo="Ningún producto coincide" descripcion="Prueba con otro SKU, nombre, categoría o estado." />
  }

  return (
    <EmptyState
      Icono={FaCheckCircle}
      titulo="Nada por reabastecer"
      descripcion={
        datos.sinConfigurar > 0
          ? `Ningún producto está en su mínimo o por debajo. Hay ${datos.sinConfigurar} sin mínimo configurado: no aparecerán aquí hasta configurarlos.`
          : "Ningún producto está en su mínimo o por debajo."
      }
    >
      {datos.sinConfigurar > 0 && (
        <button type="button" className="btn btn-secondary" onClick={() => onCriterio({ ...criterio, estado: "sin_configurar" })}>
          Ver productos sin configurar
        </button>
      )}
    </EmptyState>
  )
}

export default Reabastecimiento
