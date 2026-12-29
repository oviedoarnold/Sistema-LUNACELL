import { useState } from "react"

import FormField from "../forms/FormField"
import { MOTIVOS_DE_RETIRO, cuadreDe, diferenciaDelConteo, importeValido, resumenDeCaja } from "../../utils/cajaDiaria"
import { formatMoney } from "../../utils/format"
import { claveDeIdempotencia } from "../../utils/ids"

/*
  Los formularios de la caja: apertura, gasto, retiro y cierre. Cada uno guarda la
  clave de su intento mientras no se registre: un doble clic o un reintento viaja
  con la misma y la base devuelve lo que ya existía. La clave se renueva al
  registrarse, que es cuando empieza un intento distinto.

  `onEnviar` recibe los datos con la clave y devuelve una promesa: si falla, el
  formulario muestra el mensaje y conserva lo escrito.
*/

function useEnvio(onEnviar) {
  const [clave, setClave] = useState(claveDeIdempotencia)
  const [enviando, setEnviando] = useState(false)
  const [error, setError] = useState("")

  const enviar = async (datos, limpiar) => {
    if (enviando) return

    setEnviando(true)
    setError("")

    try {
      await onEnviar({ ...datos, clave })
      setClave(claveDeIdempotencia())
      limpiar?.()
    } catch (problema) {
      setError(problema?.message || "No se pudo registrar.")
    } finally {
      setEnviando(false)
    }
  }

  return { enviar, enviando, error }
}

function MensajeDeError({ texto }) {
  return texto ? (
    <p className="alert-banner caja-error" role="alert">
      {texto}
    </p>
  ) : null
}

/*
  Si ya hubo movimientos en efectivo ese día antes de abrir, se muestran y se
  aclara qué se escribe: el efectivo con el que empezó el día, sin esas ventas.
*/
export function FormularioDeApertura({ antesDeAbrir, onAbrir }) {
  const [monto, setMonto] = useState("")
  const [nota, setNota] = useState("")
  const { enviar, enviando, error } = useEnvio(onAbrir)
  const previo = antesDeAbrir ? resumenDeCaja(antesDeAbrir) : null
  const efectivoPrevio = previo ? previo.ventas.efectivo + previo.abonos.efectivo : 0
  const valor = importeValido(monto, { permitirCero: true })

  return (
    <form
      className="caja-formulario"
      aria-label="Abrir la caja"
      onSubmit={(evento) => {
        evento.preventDefault()
        if (valor !== null) void enviar({ efectivoInicial: valor, nota: nota.trim() })
      }}
    >
      {efectivoPrevio > 0 && (
        <p className="caja-nota caja-nota-destacada">
          Hoy ya entraron {formatMoney(efectivoPrevio)} en efectivo antes de abrir: la caja los cuenta sola. Escribe el
          efectivo con el que empezó el día, sin contar esas ventas.
        </p>
      )}

      <div className="form-grid">
        <FormField etiqueta="Efectivo inicial" ayuda="Puede ser 0." error={monto !== "" && valor === null ? "Escribe un importe válido" : ""}>
          <input id="caja-efectivo-inicial" inputMode="decimal" value={monto} onChange={(e) => setMonto(e.target.value)} autoComplete="off" />
        </FormField>
        <FormField etiqueta="Nota (opcional)">
          <input id="caja-nota-apertura" maxLength={500} value={nota} onChange={(e) => setNota(e.target.value)} />
        </FormField>
      </div>

      <MensajeDeError texto={error} />

      <button type="submit" className="btn btn-primary" disabled={enviando || valor === null}>
        {enviando ? "Abriendo…" : "Abrir caja"}
      </button>
    </form>
  )
}

export function FormularioDeGasto({ onRegistrar }) {
  const [descripcion, setDescripcion] = useState("")
  const [monto, setMonto] = useState("")
  const { enviar, enviando, error } = useEnvio(onRegistrar)
  const valor = importeValido(monto)
  const listo = valor !== null && descripcion.trim() !== ""

  return (
    <form
      className="caja-formulario"
      aria-label="Registrar un gasto"
      onSubmit={(evento) => {
        evento.preventDefault()
        if (listo)
          void enviar({ descripcion: descripcion.trim(), monto: valor }, () => {
            setDescripcion("")
            setMonto("")
          })
      }}
    >
      <div className="form-grid">
        <FormField etiqueta="En qué se gastó">
          <input id="caja-gasto-descripcion" maxLength={300} value={descripcion} onChange={(e) => setDescripcion(e.target.value)} />
        </FormField>
        <FormField etiqueta="Monto" error={monto !== "" && valor === null ? "Escribe un importe mayor que cero" : ""}>
          <input id="caja-gasto-monto" inputMode="decimal" value={monto} onChange={(e) => setMonto(e.target.value)} autoComplete="off" />
        </FormField>
      </div>

      <MensajeDeError texto={error} />

      <button type="submit" className="btn btn-secondary" disabled={enviando || !listo}>
        {enviando ? "Registrando…" : "Registrar gasto"}
      </button>
    </form>
  )
}

export function FormularioDeRetiro({ disponible, onRegistrar }) {
  const [motivo, setMotivo] = useState("deposito_banco")
  const [detalle, setDetalle] = useState("")
  const [recibe, setRecibe] = useState("")
  const [monto, setMonto] = useState("")
  const { enviar, enviando, error } = useEnvio(onRegistrar)
  const valor = importeValido(monto)
  const excede = valor !== null && Math.round(valor * 100) > Math.round(Number(disponible || 0) * 100)
  const listo = valor !== null && !excede && recibe.trim() !== "" && (motivo !== "otro" || detalle.trim() !== "")

  let errorDelMonto = ""
  if (monto !== "" && valor === null) errorDelMonto = "Escribe un importe mayor que cero"
  else if (excede) errorDelMonto = `Supera el efectivo que debe haber (${formatMoney(disponible)})`

  return (
    <form
      className="caja-formulario"
      aria-label="Registrar un retiro de efectivo"
      onSubmit={(evento) => {
        evento.preventDefault()
        if (listo)
          void enviar({ motivo, detalle: detalle.trim(), recibe: recibe.trim(), monto: valor }, () => {
            setDetalle("")
            setRecibe("")
            setMonto("")
          })
      }}
    >
      <div className="form-grid">
        <FormField etiqueta="Motivo">
          <select id="caja-retiro-motivo" value={motivo} onChange={(e) => setMotivo(e.target.value)}>
            {MOTIVOS_DE_RETIRO.map((m) => (
              <option key={m.valor} value={m.valor}>
                {m.texto}
              </option>
            ))}
          </select>
        </FormField>
        <FormField etiqueta="Quién recibe">
          <input id="caja-retiro-recibe" maxLength={120} value={recibe} onChange={(e) => setRecibe(e.target.value)} />
        </FormField>
        {motivo === "otro" && (
          <FormField etiqueta="Detalle" ancho="full">
            <input id="caja-retiro-detalle" maxLength={300} value={detalle} onChange={(e) => setDetalle(e.target.value)} />
          </FormField>
        )}
        <FormField etiqueta="Monto" ayuda={`Disponible: ${formatMoney(disponible)}`} error={errorDelMonto}>
          <input id="caja-retiro-monto" inputMode="decimal" value={monto} onChange={(e) => setMonto(e.target.value)} autoComplete="off" />
        </FormField>
      </div>

      <MensajeDeError texto={error} />

      <button type="submit" className="btn btn-secondary" disabled={enviando || !listo}>
        {enviando ? "Registrando…" : "Registrar retiro"}
      </button>
    </form>
  )
}

/*
  El cierre: el usuario escribe el efectivo contado y ve Cuadra, Falta o Sobra.
  Una diferencia no impide cerrar, pero pide una nota.
*/
export function FormularioDeCierre({ debeHaber, onCerrar }) {
  const [contado, setContado] = useState("")
  const [nota, setNota] = useState("")
  const { enviar, enviando, error } = useEnvio(onCerrar)
  const valor = importeValido(contado, { permitirCero: true })
  const diferencia = valor === null ? null : diferenciaDelConteo(valor, debeHaber)
  const cuadre = diferencia === null ? null : cuadreDe(diferencia)
  const faltaNota = cuadre !== null && cuadre.estado !== "cuadra" && nota.trim() === ""

  return (
    <form
      className="caja-formulario"
      aria-label="Cerrar la caja"
      onSubmit={(evento) => {
        evento.preventDefault()
        if (valor !== null && !faltaNota) void enviar({ efectivoContado: valor, nota: nota.trim() })
      }}
    >
      <p className="caja-nota">
        Debe haber <b>{formatMoney(debeHaber)}</b> en efectivo.
      </p>

      <div className="form-grid">
        <FormField etiqueta="Efectivo contado" error={contado !== "" && valor === null ? "Escribe un importe válido" : ""}>
          <input id="caja-efectivo-contado" inputMode="decimal" value={contado} onChange={(e) => setContado(e.target.value)} autoComplete="off" />
        </FormField>
        <FormField etiqueta={cuadre && cuadre.estado !== "cuadra" ? "Nota (obligatoria con diferencia)" : "Nota (opcional)"} error={faltaNota ? "Explica la diferencia para cerrar" : ""}>
          <input id="caja-nota-cierre" maxLength={500} value={nota} onChange={(e) => setNota(e.target.value)} />
        </FormField>
      </div>

      {cuadre && (
        <p className={`caja-cuadre caja-cuadre-${cuadre.estado}`} role="status">
          {cuadre.texto}
        </p>
      )}

      <MensajeDeError texto={error} />

      <button type="submit" className="btn btn-primary" disabled={enviando || valor === null || faltaNota}>
        {enviando ? "Cerrando…" : "Cerrar caja"}
      </button>
    </form>
  )
}
