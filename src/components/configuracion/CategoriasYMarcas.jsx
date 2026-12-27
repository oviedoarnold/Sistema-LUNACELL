import { useCallback, useEffect, useState } from "react"
import Swal from "sweetalert2"

import { PERMISSIONS } from "../../context/permissions"
import { useAuth } from "../../hooks/useAuth"
import {
  eliminarCategoria,
  guardarCategoria,
  guardarMarca,
  traerCatalogoDeCodigos,
} from "../../lib/api/codigosDeProducto"

/*
  Categorías y marcas de los códigos automáticos (0062), en la ventana «Categorías y
  marcas» de Inventario. Las administra quien tiene «products» (0068), y la base lo
  vuelve a comprobar. Corregir el nombre de una categoría lo lleva también a sus
  productos, en la base y en la misma operación; `onCambio` avisa a Inventario para que
  vuelva a leer la lista.

  Cada categoría ocupa un bloque de 10 000 números (bloque 1: 10001–19999). Al crear
  una se sugiere el siguiente bloque libre y se puede elegir otro. Con códigos
  asignados, su prefijo y su bloque ya no cambian y no se borra: se desactiva. Una
  marca usada conserva su abreviatura. Nada de esto toca los códigos existentes.
*/

const rango = (bloque) => `${bloque * 10000 + 1}–${bloque * 10000 + 9999}`

const CATEGORIA_NUEVA = { id: null, name: "", prefix: "", block: "", assigned: 0 }
const MARCA_NUEVA = { id: null, name: "", abbreviation: "", used: false }

const avisar = (titulo, error) => Swal.fire({ icon: "error", title: titulo, text: error.message })

function FormularioDeCategoria({ editando, bloquesLibres, onGuardar, onDescartar }) {
  const [datos, setDatos] = useState(editando)
  const fijo = datos.assigned > 0
  const bloques = datos.id ? [...new Set([Number(editando.block), ...bloquesLibres])].sort((a, b) => a - b) : bloquesLibres
  const bloque = datos.block === "" ? bloques[0] : Number(datos.block)

  const enviar = (evento) => {
    evento.preventDefault()
    onGuardar({ ...datos, block: bloque })
  }

  return (
    <form onSubmit={enviar} aria-label={datos.id ? "Editar categoría" : "Nueva categoría"}>
      <div className="form-grid cols-3">
        <div className="field">
          <label htmlFor="cym-categoria-nombre">Nombre</label>
          <input id="cym-categoria-nombre" value={datos.name} maxLength={60} onChange={(e) => setDatos({ ...datos, name: e.target.value })} placeholder="Ej. Cargadores" />
        </div>

        <div className="field">
          <label htmlFor="cym-categoria-prefijo">Prefijo</label>
          <input id="cym-categoria-prefijo" value={datos.prefix} maxLength={4} disabled={fijo} autoComplete="off"
            onChange={(e) => setDatos({ ...datos, prefix: e.target.value.toUpperCase() })} placeholder="Ej. CAR" />
        </div>

        <div className="field">
          <label htmlFor="cym-categoria-bloque">Bloque</label>
          <select id="cym-categoria-bloque" value={bloque ?? ""} disabled={fijo} onChange={(e) => setDatos({ ...datos, block: e.target.value })}>
            {bloques.map((b, i) => (
              <option key={b} value={b}>
                Bloque {b} · {rango(b)}{!datos.id && i === 0 ? " (sugerido)" : ""}
              </option>
            ))}
          </select>
        </div>
      </div>

      <p className="config-descripcion config-nota">
        {fijo
          ? "Ya tiene códigos asignados: su prefijo y su bloque no cambian."
          : "El prefijo lleva de 2 a 4 letras. Prefijo y bloque quedan fijos al asignarse el primer código."}
      </p>

      <div className="config-acciones">
        <button type="submit" className="btn btn-primary">{datos.id ? "Guardar categoría" : "Crear categoría"}</button>
        {datos.id && <button type="button" className="btn btn-secondary" onClick={onDescartar}>Descartar cambios</button>}
      </div>
    </form>
  )
}

function FormularioDeMarca({ editando, onGuardar, onDescartar }) {
  const [datos, setDatos] = useState(editando)

  const enviar = (evento) => {
    evento.preventDefault()
    onGuardar(datos)
  }

  return (
    <form onSubmit={enviar} aria-label={datos.id ? "Editar marca" : "Nueva marca"}>
      <div className="form-grid">
        <div className="field">
          <label htmlFor="cym-marca-nombre">Nombre</label>
          <input id="cym-marca-nombre" value={datos.name} maxLength={60} onChange={(e) => setDatos({ ...datos, name: e.target.value })} placeholder="Ej. Samsung" />
        </div>

        <div className="field">
          <label htmlFor="cym-marca-abreviatura">Abreviatura</label>
          <input id="cym-marca-abreviatura" value={datos.abbreviation} maxLength={4} disabled={datos.used} autoComplete="off"
            onChange={(e) => setDatos({ ...datos, abbreviation: e.target.value.toUpperCase() })} placeholder="Ej. SAM" />
        </div>
      </div>

      <p className="config-descripcion config-nota">
        {datos.used
          ? "Ya se usó en códigos: su abreviatura no cambia."
          : "De 2 a 4 letras o cifras. Para productos sin marca, registra «Genérica» (GEN)."}
      </p>

      <div className="config-acciones">
        <button type="submit" className="btn btn-primary">{datos.id ? "Guardar marca" : "Registrar marca"}</button>
        {datos.id && <button type="button" className="btn btn-secondary" onClick={onDescartar}>Descartar cambios</button>}
      </div>
    </form>
  )
}

// Lo que se dice al guardar una categoría: si cambió el nombre, cuántos productos lo siguieron.
function avisoDeCategoria(datos, respuesta) {
  if (!datos.id) return { icon: "success", title: "Categoría creada" }

  const productos = Number(respuesta?.productos) || 0

  return {
    icon: "success",
    title: "Categoría guardada",
    text: productos > 0 ? `${productos} producto${productos === 1 ? "" : "s"} pasa${productos === 1 ? "" : "n"} al nombre nuevo. Sus códigos no cambian.` : undefined,
  }
}

function CategoriasYMarcas({ onCambio = () => {} }) {
  const { hasPermission } = useAuth()
  const puedeAdministrar = hasPermission(PERMISSIONS.PRODUCTS)
  const [catalogo, setCatalogo] = useState({ categorias: [], marcas: [], bloquesLibres: [] })
  const [error, setError] = useState("")
  // Al cambiar de elemento editado, el formulario se vuelve a montar con sus datos.
  const [categoria, setCategoria] = useState(CATEGORIA_NUEVA)
  const [marca, setMarca] = useState(MARCA_NUEVA)
  const [version, setVersion] = useState(0)

  // Lo guardado se vuelve a leer aquí y se avisa a Inventario.
  const recargar = useCallback(() => {
    setVersion((v) => v + 1)
    onCambio()
  }, [onCambio])

  useEffect(() => {
    if (!puedeAdministrar) return undefined

    let vigente = true

    traerCatalogoDeCodigos().then(
      (datos) => {
        if (!vigente) return
        setCatalogo(datos)
        setError("")
      },
      (e) => vigente && setError(e.message)
    )

    return () => {
      vigente = false
    }
  }, [puedeAdministrar, version])

  if (!puedeAdministrar) return null

  const guardarLaCategoria = async (datos) => {
    try {
      const respuesta = await guardarCategoria({ id: datos.id, name: datos.name, prefix: datos.prefix, block: datos.block, active: datos.active ?? true })
      setCategoria(CATEGORIA_NUEVA)
      recargar()
      Swal.fire(avisoDeCategoria(datos, respuesta))
    } catch (e) {
      avisar("No se guardó la categoría", e)
    }
  }

  const cambiarEstadoDeCategoria = async (c) => {
    try {
      await guardarCategoria({ id: c.id, name: c.name, prefix: c.prefix, block: c.block, active: !c.active })
      recargar()
    } catch (e) {
      avisar("No se cambió la categoría", e)
    }
  }

  const borrarCategoria = async (c) => {
    const r = await Swal.fire({ icon: "warning", title: `¿Eliminar «${c.name}»?`, text: "No tiene códigos asignados: su prefijo y su bloque quedan libres.", showCancelButton: true, confirmButtonText: "Sí, eliminar", cancelButtonText: "Volver" })

    if (!r.isConfirmed) return

    try {
      await eliminarCategoria(c.id)
      recargar()
    } catch (e) {
      avisar("No se eliminó la categoría", e)
    }
  }

  const guardarLaMarca = async (datos) => {
    try {
      await guardarMarca({ id: datos.id, name: datos.name, abbreviation: datos.abbreviation, active: datos.active ?? true })
      setMarca(MARCA_NUEVA)
      recargar()
      Swal.fire({ icon: "success", title: datos.id ? "Marca guardada" : "Marca registrada" })
    } catch (e) {
      avisar("No se guardó la marca", e)
    }
  }

  const cambiarEstadoDeMarca = async (m) => {
    try {
      await guardarMarca({ id: m.id, name: m.name, abbreviation: m.abbreviation, active: !m.active })
      recargar()
    } catch (e) {
      avisar("No se cambió la marca", e)
    }
  }

  return (
    <div className="categorias-y-marcas">
      <p className="config-descripcion">
        Generan los códigos automáticos de producto, como LC-CAR-SAM-10001: prefijo de la categoría, abreviatura de
        la marca y el correlativo de la categoría. Los códigos ya registrados no cambian; si corriges el nombre de una
        categoría, sus productos pasan al nombre nuevo.
      </p>

      {error && <p className="form-aviso" role="alert">{error}</p>}

      <h3 className="config-subtitulo">Categorías</h3>

      {catalogo.categorias.length > 0 && (
        <table className="tabla-compacta tabla-adaptable">
          <thead>
            <tr>
              <th scope="col">Categoría</th>
              <th scope="col">Prefijo</th>
              <th scope="col">Rango</th>
              <th scope="col" className="num">Siguiente</th>
              <th scope="col" className="num">Disponibles</th>
              <th scope="col">Estado</th>
              <th scope="col" className="th-acciones">Acciones</th>
            </tr>
          </thead>
          <tbody>
            {catalogo.categorias.map((c) => (
              <tr key={c.id}>
                <td data-etiqueta="Categoría">{c.name}</td>
                <td data-etiqueta="Prefijo"><span className="celda-codigo">{c.prefix}</span></td>
                <td data-etiqueta="Rango">Bloque {c.block} · {c.from}–{c.to}</td>
                <td className="num" data-etiqueta="Siguiente">{c.next ?? "Agotado"}</td>
                <td className="num" data-etiqueta="Disponibles">{c.free}</td>
                <td data-etiqueta="Estado">{c.active ? "Activa" : "Desactivada"}</td>
                <td className="celda-acciones">
                  <div className="acciones-en-linea">
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => setCategoria({ ...c })}>Editar</button>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => cambiarEstadoDeCategoria(c)}>{c.active ? "Desactivar" : "Activar"}</button>
                    {c.assigned === 0 && <button type="button" className="btn btn-secondary btn-sm" onClick={() => borrarCategoria(c)}>Eliminar</button>}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <FormularioDeCategoria
        key={categoria.id || `nueva-${version}`}
        editando={categoria}
        bloquesLibres={catalogo.bloquesLibres}
        onGuardar={guardarLaCategoria}
        onDescartar={() => setCategoria(CATEGORIA_NUEVA)}
      />

      <div className="config-subseccion">
        <h3 className="config-subtitulo">Marcas</h3>

        {catalogo.marcas.length > 0 && (
          <table className="tabla-compacta tabla-adaptable">
            <thead>
              <tr>
                <th scope="col">Marca</th>
                <th scope="col">Abreviatura</th>
                <th scope="col">Estado</th>
                <th scope="col" className="th-acciones">Acciones</th>
              </tr>
            </thead>
            <tbody>
              {catalogo.marcas.map((m) => (
                <tr key={m.id}>
                  <td data-etiqueta="Marca">{m.name}</td>
                  <td data-etiqueta="Abreviatura"><span className="celda-codigo">{m.abbreviation}</span></td>
                  <td data-etiqueta="Estado">{m.active ? "Activa" : "Desactivada"}</td>
                  <td className="celda-acciones">
                    <div className="acciones-en-linea">
                      <button type="button" className="btn btn-secondary btn-sm" onClick={() => setMarca({ ...m })}>Editar</button>
                      <button type="button" className="btn btn-secondary btn-sm" onClick={() => cambiarEstadoDeMarca(m)}>{m.active ? "Desactivar" : "Activar"}</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        <FormularioDeMarca
          key={marca.id || `nueva-${version}`}
          editando={marca}
          onGuardar={guardarLaMarca}
          onDescartar={() => setMarca(MARCA_NUEVA)}
        />
      </div>
    </div>
  )
}

export default CategoriasYMarcas
