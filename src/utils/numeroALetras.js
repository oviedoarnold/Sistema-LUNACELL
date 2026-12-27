/*
  El total de la factura en letras, como se escribe en un cheque:
  «MIL QUINIENTOS OCHENTA Y UN LEMPIRAS CON 25/100».

  Solo convierte: el importe es el que guardó la venta, ya redondeado a
  centavos. No decide nada de impuestos ni de redondeo de caja.
*/

const UNIDADES = [
  "", "UNO", "DOS", "TRES", "CUATRO", "CINCO", "SEIS", "SIETE", "OCHO", "NUEVE",
  "DIEZ", "ONCE", "DOCE", "TRECE", "CATORCE", "QUINCE", "DIECISÉIS", "DIECISIETE", "DIECIOCHO", "DIECINUEVE",
  "VEINTE", "VEINTIUNO", "VEINTIDÓS", "VEINTITRÉS", "VEINTICUATRO", "VEINTICINCO", "VEINTISÉIS", "VEINTISIETE",
  "VEINTIOCHO", "VEINTINUEVE",
]

const DECENAS = ["", "", "", "TREINTA", "CUARENTA", "CINCUENTA", "SESENTA", "SETENTA", "OCHENTA", "NOVENTA"]

const CENTENAS = [
  "", "CIENTO", "DOSCIENTOS", "TRESCIENTOS", "CUATROCIENTOS", "QUINIENTOS",
  "SEISCIENTOS", "SETECIENTOS", "OCHOCIENTOS", "NOVECIENTOS",
]

function menosDeCien(n) {
  if (n < 30) return UNIDADES[n]

  const decena = DECENAS[Math.floor(n / 10)]
  const unidad = n % 10

  return unidad ? `${decena} Y ${UNIDADES[unidad]}` : decena
}

function menosDeMil(n) {
  if (n === 100) return "CIEN"

  const centena = CENTENAS[Math.floor(n / 100)]
  const resto = menosDeCien(n % 100)

  return [centena, resto].filter(Boolean).join(" ")
}

/*
  Delante de un sustantivo «uno» se apocopa: «veintiún lempiras», «un mil» no
  se dice pero sí «trescientos un mil». Se aplica a lo que va antes de
  «MIL», «MILLONES» y «LEMPIRAS».
*/
const apocopar = (texto) => texto.replace(/VEINTIUNO$/, "VEINTIÚN").replace(/UNO$/, "UN")

function enteroEnLetras(n) {
  if (n === 0) return "CERO"

  const millones = Math.floor(n / 1_000_000)
  const miles = Math.floor((n % 1_000_000) / 1000)
  const resto = n % 1000
  const partes = []

  if (millones === 1) partes.push("UN MILLÓN")
  else if (millones > 1) partes.push(`${apocopar(enteroEnLetras(millones))} MILLONES`)

  if (miles === 1) partes.push("MIL")
  else if (miles > 1) partes.push(`${apocopar(menosDeMil(miles))} MIL`)

  if (resto) partes.push(menosDeMil(resto))

  return partes.join(" ")
}

export function totalEnLetras(monto, { singular = "LEMPIRA", plural = "LEMPIRAS" } = {}) {
  const centavosTotales = Math.round(Math.abs(Number(monto) || 0) * 100)
  const entero = Math.floor(centavosTotales / 100)
  const centavos = String(centavosTotales % 100).padStart(2, "0")

  const letras = enteroEnLetras(entero)
  // «Un millón de lempiras», «dos millones de lempiras»: sin miles ni unidades detrás, lleva «de».
  const conDe = entero >= 1_000_000 && entero % 1_000_000 === 0 ? `${letras} DE` : apocopar(letras)
  const moneda = entero === 1 ? singular : plural

  return `${conDe} ${moneda} CON ${centavos}/100`
}
