const LOCALE = "es-HN"

export const MONEDA_POR_DEFECTO = "L"

export function formatMoney(value, currency = MONEDA_POR_DEFECTO) {
  const amount = Number(value)
  const safeAmount = Number.isFinite(amount) ? amount : 0

  return `${currency} ${safeAmount.toLocaleString(LOCALE, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`
}

export function toISODate(date) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-")
}

export function toISODateInDays(days, from = new Date()) {
  const date = new Date(from)
  date.setDate(date.getDate() + Number(days || 0))

  return toISODate(date)
}

export function formatDateForDisplay(date = new Date()) {
  return date.toLocaleDateString(LOCALE, {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  })
}

export function todayForDisplay() {
  return formatDateForDisplay(new Date())
}

// Solo la hora de un instante del servidor, en hora local; «—» si no hay.
export function hora(iso) {
  if (!iso) return "—"

  return new Date(iso).toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit" })
}

// Fecha y hora de un instante del servidor, en hora local; «—» si no hay.
export function fechaYHora(iso) {
  if (!iso) return "—"

  return new Date(iso).toLocaleString(LOCALE, {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  })
}

/*
  Una fecha de calendario de la base (2027-04-30) como se lee en un documento:
  30/04/2027. Se corta el texto y no se pasa por Date: así no depende de la
  zona horaria y nunca sale un día antes. Lo que no tiene esa forma (una
  fecha ya escrita, o vacía) vuelve igual.
*/
export function fechaDeTexto(valor) {
  const partes = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(valor ?? ""))

  return partes ? `${partes[3]}/${partes[2]}/${partes[1]}` : String(valor ?? "")
}
