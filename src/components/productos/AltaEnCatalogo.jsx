import { useEffect, useRef, useState } from "react"

import { crearCategoria, crearMarca } from "../../lib/api/codigosDeProducto"
import { comoCodigo, mismoNombre, nombresParecidos, sugerirAbreviatura, sugerirPrefijo } from "../../utils/sugerenciasDeCatalogo"

/*
  «+ Nueva categoría» y «+ Nueva marca» dentro del formulario de producto (0063). Un
  panel en el mismo formulario: no lo cierra ni toca lo ya escrito. Lo creado queda
  elegido. Cambiar, desactivar, reactivar o eliminar se hace en la ventana «Categorías
  y marcas» de Inventario, que abre el mismo permiso «products» (0068).

  La base decide: valida, asigna el bloque y rechaza lo repetido. Si dice que el nombre
  ya existe (otro usuario lo acaba de crear), se recarga el catálogo y se elige ese, si
  está activo. Si lo repetido es solo el prefijo o la abreviatura, se pide otro.
*/

const TIPOS = {
  categoria: {
    titulo: "Nueva categoría",
    etiquetaNombre: "Nombre de la categoría",
    ejemplo: "Ej. Baterías",
    etiquetaCodigo: "Prefijo",
    ayudaCodigo: "2 a 4 letras, sin tildes ni cifras; va en el código (LC-CAR-…). El bloque de números se asigna solo.",
    patron: /^[A-Z]{2,4}$/,
    invalido: "El prefijo lleva de 2 a 4 letras, sin tildes ni cifras.",
    boton: "Crear categoría",
    registros: (catalogo) => catalogo.categorias,
    codigoDe: (r) => r.prefix,
    sugerir: sugerirPrefijo,
    crear: (nombre, codigo) => crearCategoria({ name: nombre, prefix: codigo }),
    creada: (r) => `Categoría «${r.name}» creada (${r.prefix}, bloque ${r.block}: ${r.from}–${r.to}). Quedó elegida.`,
  },
  marca: {
    titulo: "Nueva marca",
    etiquetaNombre: "Nombre de la marca",
    ejemplo: "Ej. Samsung",
    etiquetaCodigo: "Abreviatura",
    ayudaCodigo: "2 a 4 letras o cifras, sin tildes; va en el código (LC-…-SAM-…). Sirve para cualquier categoría.",
    patron: /^[A-Z0-9]{2,4}$/,
    invalido: "La abreviatura lleva de 2 a 4 letras o cifras, sin tildes.",
    boton: "Crear marca",
    registros: (catalogo) => catalogo.marcas,
    codigoDe: (r) => r.abbreviation,
    sugerir: sugerirAbreviatura,
    crear: (nombre, codigo) => crearMarca({ name: nombre, abbreviation: codigo }),
    creada: (r) => `Marca «${r.name}» (${r.abbreviation}) creada. Quedó elegida.`,
  },
}

const desactivada = (nombre) => `«${nombre}» ya existe, desactivada: reactívala en «Categorías y marcas», en Inventario.`

export default function AltaEnCatalogo({ tipo, id, catalogo, nombreInicial = "", onRecargar, onElegida, onCerrar }) {
  const t = TIPOS[tipo]
  const [nombre, setNombre] = useState(nombreInicial)
  const [codigoEscrito, setCodigoEscrito] = useState(null)
  const [guardando, setGuardando] = useState(false)
  const [error, setError] = useState("")
  const enviando = useRef(false)
  const primerCampo = useRef(null)

  useEffect(() => {
    primerCampo.current?.focus()
  }, [])

  const registros = t.registros(catalogo)
  const ocupados = new Set(registros.map(t.codigoDe))
  // Mientras no lo escriba, el código sigue al nombre; escrito a mano, se respeta.
  const codigo = codigoEscrito ?? t.sugerir(nombre, ocupados)
  const parecidos = nombresParecidos(nombre, registros.filter((r) => r.active))
  const hayGenerica = tipo === "marca" && registros.some((r) => r.abbreviation === "GEN" || mismoNombre(r.name, "Genérica"))

  // Uno que ya existe: activo se elige; desactivado, se dice dónde reactivarlo.
  const elegirExistente = (registro, mensaje) => {
    if (registro.active) onElegida(registro, mensaje)
    else setError(desactivada(registro.name))
  }

  const crear = async () => {
    if (enviando.current) return

    const limpio = nombre.trim().replace(/\s+/g, " ")
    const existente = registros.find((r) => mismoNombre(r.name, limpio))

    setError("")

    if (!limpio) {
      setError("Escribe el nombre.")
      return
    }

    if (existente) {
      elegirExistente(existente, `«${existente.name}» ya existía: quedó elegida.`)
      return
    }

    if (!t.patron.test(codigo)) {
      setError(t.invalido)
      return
    }

    enviando.current = true
    setGuardando(true)

    try {
      const creado = await t.crear(limpio, codigo)
      let aviso = t.creada(creado)

      try {
        await onRecargar()
      } catch {
        aviso += " No se pudo actualizar la lista: si no puedes generar el código, cierra y vuelve a abrir el formulario."
      }

      onElegida({ ...creado, active: true }, aviso)
    } catch (e) {
      await resolverRechazo(e, limpio)
    } finally {
      enviando.current = false
      setGuardando(false)
    }
  }

  /*
    Otro usuario se adelantó (SK009): con la lista vigente se decide. El mismo nombre
    se elige; si lo repetido es el prefijo o la abreviatura de otro registro, se sugiere
    uno libre y se pide volver a crear.
  */
  async function resolverRechazo(e, limpio) {
    if (e.motivo !== "ya-en-uso") {
      setError(e.message)
      return
    }

    const vigente = await onRecargar().catch(() => null)
    const mismo = t.registros(vigente || catalogo).find((r) => mismoNombre(r.name, limpio))

    if (e.campo === "nombre" && mismo) {
      elegirExistente(mismo, `Otro usuario acaba de crear «${mismo.name}»: quedó elegida.`)
      return
    }

    /*
      Sin la lista vigente, el aviso de la base (0063) todavía diría «pide al
      administrador»: se dice dónde se reactiva ahora.
    */
    if (e.campo === "nombre" && /desactivada/i.test(e.message)) {
      setError(desactivada(limpio))
      return
    }

    setCodigoEscrito(null)
    setError(e.message)
  }

  // En los campos, Enter crea y Escape cierra solo el panel, no el formulario del producto.
  const alPulsarTecla = (evento) => {
    if (evento.key === "Enter") {
      evento.preventDefault()
      void crear()
    } else if (evento.key === "Escape") {
      evento.stopPropagation()
      onCerrar()
    }
  }

  return (
    <fieldset className="alta-en-catalogo" aria-busy={guardando}>
      <legend>{t.titulo}</legend>

      <div className="alta-en-catalogo-campos">
        <div className="field">
          <label htmlFor={`${id}-nombre`}>{t.etiquetaNombre}</label>
          <input
            ref={primerCampo}
            id={`${id}-nombre`}
            value={nombre}
            maxLength={60}
            placeholder={t.ejemplo}
            autoComplete="off"
            onKeyDown={alPulsarTecla}
            onChange={(e) => setNombre(e.target.value)}
          />
        </div>

        <div className="field">
          <label htmlFor={`${id}-codigo`}>{t.etiquetaCodigo}</label>
          <input
            id={`${id}-codigo`}
            value={codigo}
            maxLength={4}
            autoComplete="off"
            aria-describedby={`${id}-codigo-ayuda`}
            onKeyDown={alPulsarTecla}
            onChange={(e) => setCodigoEscrito(comoCodigo(e.target.value))}
          />
          <span className="hint" id={`${id}-codigo-ayuda`}>{t.ayudaCodigo}</span>
        </div>
      </div>

      {parecidos.length > 0 && (
        <p className="alta-en-catalogo-parecidos">
          Se parece a {parecidos.map((r) => `«${r.name}»`).join(", ")}. Si es la misma, elígela en lugar de crear otra.{" "}
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => onElegida(parecidos[0], `«${parecidos[0].name}» quedó elegida.`)}>
            Usar «{parecidos[0].name}»
          </button>
        </p>
      )}

      {error && <p className="alta-en-catalogo-error" role="alert">{error}</p>}

      <div className="alta-en-catalogo-acciones">
        {tipo === "marca" && !hayGenerica && (
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => { setNombre("Genérica"); setCodigoEscrito(null) }}>
            Genérica (GEN)
          </button>
        )}
        <button type="button" className="btn btn-secondary btn-sm" onClick={onCerrar}>Cancelar</button>
        <button type="button" className="btn btn-primary btn-sm" onClick={crear} disabled={guardando}>
          {guardando ? "Creando…" : t.boton}
        </button>
      </div>
    </fieldset>
  )
}
