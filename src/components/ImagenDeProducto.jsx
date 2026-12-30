import { useEffect, useMemo, useRef, useState } from "react"
import { createPortal } from "react-dom"

import { revisarImagen } from "../lib/api/catalogos"
import ModalShell from "./forms/ModalShell"

/*
  La foto en grande, con el nombre y el código del producto.

  Es la única ventana de foto del sistema: la abren todas las miniaturas.
  Se monta en el body y no dentro de la pantalla que la abrió: Nuevo
  traslado, Regalías y el formulario del producto ya son ventanas, y la
  foto tiene que quedar encima de ellas sin heredar su tamaño ni su
  desplazamiento. Cerrarla (X, Escape o tocar fuera) cierra solo la foto:
  la ventana de abajo sigue con todo lo escrito.

  Los clics no salen de aquí: un clic en la foto no puede llegar a la fila,
  la tarjeta o el formulario que hay detrás.
*/
export function FotoAmpliada({ url, nombre, codigo, onCerrar }) {
  const [fallo, setFallo] = useState(false)
  const titulo = String(nombre || "").trim() || "Producto"

  return createPortal(
    <div
      className="foto-ampliada-capa"
      onClick={(evento) => evento.stopPropagation()}
      onMouseDown={(evento) => evento.stopPropagation()}
    >
      <ModalShell
        titulo={titulo}
        subtitulo={codigo ? `Código: ${codigo}` : "Sin código"}
        onCerrar={onCerrar}
        cerrarAlPulsarFuera
        ancho="modal-foto"
      >
        {fallo ? (
          <p className="foto-ampliada-error" role="status">No se pudo cargar la foto</p>
        ) : (
          <img
            className="foto-ampliada"
            src={url}
            alt={`Foto de ${titulo}`}
            onError={() => setFallo(true)}
          />
        )}
      </ModalShell>
    </div>,
    document.body
  )
}

/*
  Cuando un producto no tiene foto no se deja el hueco vacío: se muestra su
  inicial. Un catálogo con recuadros en blanco se lee peor que uno donde
  cada renglón tiene algo, y el cajero ubica el producto por la forma de la
  fila aunque la empresa nunca suba una sola imagen.

  Con foto, la miniatura es un botón que la abre en grande. Solo eso: no
  agrega el producto ni envía el formulario en el que esté (type="button"
  y el clic no sigue hacia la fila). La inicial no se puede tocar.
*/
export function MiniaturaDeProducto({ url, nombre, codigo, tamano = 40 }) {
  // Se recuerda qué foto falló: otra (la recién elegida en el formulario) se vuelve a intentar.
  const [urlFallida, setUrlFallida] = useState(null)
  const [abierta, setAbierta] = useState(false)

  const fallo = Boolean(url) && urlFallida === url
  const estilo = { width: tamano, height: tamano }

  if (!url || fallo) {
    return (
      <div className="miniatura miniatura-vacia" style={estilo} aria-hidden="true">
        {String(nombre || "?").trim().charAt(0).toUpperCase()}
      </div>
    )
  }

  const abrir = (evento) => {
    evento.preventDefault()
    evento.stopPropagation()
    setAbierta(true)
  }

  return (
    <>
      <button
        type="button"
        className="miniatura-boton"
        aria-label={`Ver foto de ${String(nombre || "").trim() || "producto"}`}
        onClick={abrir}
        onMouseDown={(evento) => evento.stopPropagation()}
      >
        <img
          className="miniatura"
          style={estilo}
          src={url}
          alt=""
          loading="lazy"
          onError={() => setUrlFallida(url)}
        />
      </button>

      {abierta && (
        <FotoAmpliada url={url} nombre={nombre} codigo={codigo} onCerrar={() => setAbierta(false)} />
      )}
    </>
  )
}

/*
  Deja elegir la foto y la muestra antes de guardar. La imagen elegida no
  se sube todavía: se sube al guardar el producto, para que cancelar el
  formulario no deje archivos sueltos en el almacenamiento.
*/
export function SelectorDeImagen({ urlGuardada, archivo, onElegir, onQuitar, nombre, codigo }) {
  const entrada = useRef(null)
  const [error, setError] = useState("")

  const urlDelArchivo = useMemo(
    () => (archivo ? URL.createObjectURL(archivo) : ""),
    [archivo]
  )

  useEffect(() => {
    if (!urlDelArchivo) return

    return () => URL.revokeObjectURL(urlDelArchivo)
  }, [urlDelArchivo])

  const urlMostrada = urlDelArchivo || urlGuardada
  const hayImagen = Boolean(urlMostrada)

  const elegir = (evento) => {
    const elegido = evento.target.files?.[0]

    if (!elegido) return

    try {
      revisarImagen(elegido)
      setError("")
      onElegir(elegido)
    } catch (problema) {
      setError(problema.message)
      onElegir(null)
    }

    // Permite volver a elegir el mismo archivo después de un error.
    evento.target.value = ""
  }

  const quitar = () => {
    setError("")
    onQuitar()
  }

  return (
    <div className="selector-imagen">
      <MiniaturaDeProducto url={urlMostrada} nombre={nombre} codigo={codigo} tamano={92} />

      <div className="selector-imagen-acciones">
        <input
          ref={entrada}
          id="products-imagen"
          type="file"
          accept="image/jpeg,image/png,image/webp"
          onChange={elegir}
          style={{ display: "none" }}
        />

        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={() => entrada.current?.click()}
        >
          {hayImagen ? "Cambiar imagen" : "Subir imagen"}
        </button>

        {hayImagen && (
          <button
            type="button"
            className="btn btn-danger btn-sm"
            onClick={quitar}
          >
            Quitar
          </button>
        )}

        {error ? (
          <span className="selector-imagen-error">{error}</span>
        ) : (
          <span className="selector-imagen-ayuda">JPG, PNG o WebP · máximo 2 MB</span>
        )}
      </div>
    </div>
  )
}
