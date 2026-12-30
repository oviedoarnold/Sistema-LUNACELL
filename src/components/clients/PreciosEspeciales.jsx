import { useId, useMemo, useState } from "react"
import { FaPlus, FaTrash } from "react-icons/fa"

import FiltroDeProductos from "../crud/FiltroDeProductos"
import SearchInput from "../crud/SearchInput"
import { useFiltroDeProductos } from "../../hooks/useFiltroDeProductos"
import { filterProductsBySearchText } from "../../utils/cart"
import { formatMoney } from "../../utils/format"
import { sinCambioConLaRueda } from "../../utils/camposNumericos"

const RESULTADOS_A_MOSTRAR = 6

/*
  Los productos habituales de un cliente y su precio especial, en el alcance elegido
  (0059): el precio GENERAL del cliente (vale en todas sus ubicaciones) o el de UNA
  ubicación (vale solo ahí, antes que el general). Solo guarda el estado en la
  pantalla que lo usa: la lista de cada alcance se envía completa al guardar.

  En el de una ubicación, el general se muestra como referencia, de solo lectura, y
  cada producto dice qué precio se cobra: el de la ubicación, si no el general y si
  no el del catálogo. Quitar el de la ubicación vuelve al general (o al catálogo).

  Un producto ya agregado no aparece en la búsqueda, para que no se pueda repetir.
  Con una categoría o una marca elegida se muestran TODOS los que faltan por agregar,
  en una lista con desplazamiento, y los filtros quedan puestos al agregar. Con solo
  texto, los primeros 6. Sin nada, ninguno.
*/
function PreciosEspeciales({
  filas,
  onCambiar,
  productos,
  editable,
  cargando,
  fallo,
  moneda,
  alcances = [{ id: "", nombre: "Precio general" }],
  alcance = "",
  onAlcance,
  general = {},
  notaSinPermiso = "Solo un administrador puede cambiarlos.",
}) {
  const [busqueda, setBusqueda] = useState("")
  const idAlcance = useId()
  const enUbicacion = Boolean(alcance)
  const nombreDelAlcance = alcances.find((a) => a.id === alcance)?.nombre || ""

  const filtro = useFiltroDeProductos(productos)
  const conFiltro = filtro.activo

  const porTexto = useMemo(() => {
    if (!busqueda.trim() && !conFiltro) return []

    const agregados = new Set(filas.map((f) => f.productoId))

    return filterProductsBySearchText(productos, busqueda).filter((p) => !agregados.has(p.id))
  }, [busqueda, conFiltro, filas, productos])

  const resultados = conFiltro ? filtro.filtrar(porTexto) : porTexto.slice(0, RESULTADOS_A_MOSTRAR)

  // En una ubicación, los generales que valen ahí porque la ubicación no tiene uno propio.
  const generalesQueValen = useMemo(() => {
    if (!enUbicacion) return []

    const propios = new Set(filas.map((f) => f.productoId))

    return Object.entries(general)
      .filter(([productoId]) => !propios.has(productoId))
      .map(([productoId, precio]) => {
        const producto = productos.find((p) => p.id === productoId)

        return { productoId, precio, nombre: producto?.name || "Producto inactivo", catalogo: producto?.price ?? 0 }
      })
  }, [enUbicacion, filas, general, productos])

  const agregar = (producto) => {
    // En una ubicación se empieza por el precio que ya se cobra ahí: el general o el del catálogo.
    const inicial = enUbicacion && general[producto.id] !== undefined ? general[producto.id] : producto.price

    onCambiar([
      ...filas,
      {
        productoId: producto.id,
        nombre: producto.name,
        codigo: producto.code || "",
        precioGeneral: producto.price,
        precio: String(inicial),
      },
    ])
    setBusqueda("")
  }

  const cambiarPrecio = (productoId, precio) =>
    onCambiar(filas.map((f) => (f.productoId === productoId ? { ...f, precio } : f)))

  const quitar = (productoId) => onCambiar(filas.filter((f) => f.productoId !== productoId))

  const quitarTexto = (f) => {
    if (!enUbicacion) return `Quitar ${f.nombre} de la lista`

    const vuelve = general[f.productoId] === undefined ? "al precio del catálogo" : "al precio general"

    return `Quitar ${f.nombre}: volverá ${vuelve}`
  }

  return (
    <section className="precios-especiales" aria-labelledby="precios-especiales-titulo">
      <h3 id="precios-especiales-titulo" className="precios-especiales-titulo">Productos y precios especiales</h3>

      {alcances.length > 1 ? (
        <div className="selector-de-ubicacion">
          <label htmlFor={idAlcance}>Precios de</label>
          <select id={idAlcance} className="filter-select" value={alcance} onChange={(e) => onAlcance?.(e.target.value)}>
            {alcances.map((a) => (
              <option key={a.id || "general"} value={a.id}>{a.nombre}</option>
            ))}
          </select>
        </div>
      ) : (
        nombreDelAlcance && <p className="precios-especiales-nota"><strong>Precios de {nombreDelAlcance}</strong></p>
      )}

      <p className="precios-especiales-nota">
        {enUbicacion
          ? "Valen solo en esta ubicación. Donde no hay uno, se cobra el precio general del cliente y, si no tiene, el del catálogo."
          : "Valen en todas las ubicaciones del cliente, salvo donde la ubicación tenga su propio precio."}
      </p>

      {cargando && <p className="crud-cargando" role="status">Cargando precios…</p>}

      {fallo && (
        <p className="precios-especiales-aviso" role="alert">
          No se pudieron cargar los precios. Vuelve a abrir el cliente para cambiarlos.
        </p>
      )}

      {!cargando && !fallo && !editable && <p className="precios-especiales-nota">{notaSinPermiso}</p>}

      {!cargando && !fallo && editable && (
        <>
          <SearchInput
            value={busqueda}
            onChange={(e) => setBusqueda(e.target.value)}
            placeholder="Buscar producto para agregar..."
            etiqueta="Buscar producto para agregar a la lista del cliente"
          />

          <FiltroDeProductos filtro={filtro} />

          {resultados.length > 0 && (
            <ul
              className={`precios-especiales-resultados${conFiltro ? " precios-especiales-resultados-todos" : ""}`}
              aria-label="Productos para agregar"
            >
              {resultados.map((p) => (
                <li key={p.id}>
                  <span>{p.name} <small>{formatMoney(p.price, moneda)}</small></span>

                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => agregar(p)}>
                    <FaPlus aria-hidden="true" />
                    Agregar
                  </button>
                </li>
              ))}
            </ul>
          )}

          {(busqueda.trim() || conFiltro) && resultados.length === 0 && (
            <p className="precios-especiales-nota">
              {conFiltro ? `No quedan productos por agregar con ${filtro.puestos(busqueda)}.` : "No hay más productos con ese nombre."}
            </p>
          )}
        </>
      )}

      {!cargando && !fallo && filas.length === 0 && generalesQueValen.length === 0 && (
        <p className="precios-especiales-nota">
          {enUbicacion ? "En esta ubicación el cliente paga los precios del catálogo." : "Este cliente usa los precios del catálogo."}
        </p>
      )}

      {filas.length > 0 && (
        <ul className="precios-especiales-lista" aria-label={enUbicacion ? `Precios de ${nombreDelAlcance}` : "Precios generales del cliente"}>
          {filas.map((f) => (
            <li key={f.productoId}>
              <div className="precios-especiales-producto">
                <strong>{f.nombre}</strong>
                <small>
                  Catálogo: {formatMoney(f.precioGeneral, moneda)}
                  {enUbicacion && general[f.productoId] !== undefined && ` · General: ${formatMoney(general[f.productoId], moneda)}`}
                </small>
                {enUbicacion && <small>Se cobra: el de esta ubicación</small>}
              </div>

              {editable ? (
                <>
                  <label className="field">
                    <span className="solo-lector">
                      {enUbicacion ? `Precio de ${f.nombre} en ${nombreDelAlcance}` : `Precio general de ${f.nombre}`}
                    </span>
                    <input
                      type="number" onWheel={sinCambioConLaRueda}
                      min="0.01"
                      step="0.01"
                      inputMode="decimal"
                      value={f.precio}
                      onChange={(e) => cambiarPrecio(f.productoId, e.target.value)}
                    />
                  </label>

                  <button
                    type="button"
                    className="icon-btn danger"
                    aria-label={quitarTexto(f)}
                    title={quitarTexto(f)}
                    onClick={() => quitar(f.productoId)}
                  >
                    <FaTrash aria-hidden="true" />
                  </button>
                </>
              ) : (
                <b>{formatMoney(f.precio, moneda)}</b>
              )}
            </li>
          ))}
        </ul>
      )}

      {generalesQueValen.length > 0 && (
        <>
          <p className="precios-especiales-nota">Precios generales del cliente que se cobran aquí (solo lectura):</p>

          <ul className="precios-especiales-lista" aria-label="Precios generales que se cobran en esta ubicación">
            {generalesQueValen.map((g) => (
              <li key={g.productoId}>
                <div className="precios-especiales-producto">
                  <strong>{g.nombre}</strong>
                  <small>Catálogo: {formatMoney(g.catalogo, moneda)}</small>
                  <small>Se cobra: el general</small>
                </div>

                <b>{formatMoney(g.precio, moneda)}</b>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  )
}

export default PreciosEspeciales
