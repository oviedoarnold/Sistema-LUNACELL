/*
  Sugerencias para crear una categoría o una marca desde el formulario de producto (0063):
  el prefijo, la abreviatura y los nombres parecidos a uno que ya existe. Solo sugieren:
  quien crea puede cambiarlas, y la base valida y decide el bloque.
*/

const sinTildes = (texto) => String(texto || "").normalize("NFD").replace(/[̀-ͯ]/g, "")

// Lo que la base compara: espacios de más fuera y sin distinguir mayúsculas.
export const mismoNombre = (a, b) =>
  String(a || "").trim().replace(/\s+/g, " ").toLowerCase() === String(b || "").trim().replace(/\s+/g, " ").toLowerCase()

/*
  Para avisar de nombres parecidos: sin tildes, sin mayúsculas y cada palabra sin su
  plural («Cargadores» y «cargador» se parecen; «Cables» y «Cable» también).
*/
const raiz = (texto) =>
  sinTildes(texto)
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map((palabra) => palabra.replace(/s$/, "").replace(/e$/, ""))
    .join(" ")

// Los del catálogo que se parecen al nombre escrito sin ser el mismo. No se fusionan.
export function nombresParecidos(nombre, registros) {
  const buscado = raiz(nombre)

  if (buscado.length < 3) return []

  return registros.filter((r) => {
    const otro = raiz(r.name)

    return !mismoNombre(r.name, nombre) && (otro === buscado || (otro.length >= 4 && buscado.length >= 4 && (otro.startsWith(buscado) || buscado.startsWith(otro))))
  })
}

/*
  La asignación inicial recomendada (docs/codigos-de-producto.md). La base guarda los
  bloques 1 a 6 para estos prefijos; aquí solo se sugiere el prefijo por el nombre.
*/
const PREFIJOS_RECOMENDADOS = {
  cargador: "CAR",
  cabl: "CAB",
  auricular: "AUD",
  audifono: "AUD",
  "vidrio templado": "VID",
  vidrio: "VID",
  cobertor: "COB",
  parlant: "PAR",
}

const GENERICA = new Set(["generica", "generico", "sin marca", "generic"])

// Candidatos de 2 a 4 caracteres, de más a menos natural, sin repetir.
function candidatos(nombre, permitidos) {
  const limpio = sinTildes(nombre).toUpperCase()
  const palabras = limpio.split(/\s+/).map((p) => p.replace(permitidos, "")).filter(Boolean)
  const todo = palabras.join("")

  if (todo.length < 2) return []

  const lista = [
    (palabras[0].length >= 3 ? palabras[0] : todo).slice(0, 3),
    palabras.length > 1 ? palabras.map((p) => p[0]).join("").slice(0, 4) : "",
    todo[0] + todo.slice(1).replace(/[AEIOU]/g, "").slice(0, 2),
    todo.slice(0, 4),
    ...Array.from(todo.slice(2), (letra) => todo.slice(0, 2) + letra),
    todo.slice(0, 2),
  ]

  return [...new Set(lista.filter((c) => c.length >= 2 && c.length <= 4))]
}

/*
  El primer candidato libre, o "" si ninguno lo está: quien crea escribe uno.
  `ocupados` son los prefijos o abreviaturas que ya existen.
*/
const primeroLibre = (lista, ocupados) => lista.find((c) => !ocupados.has(c)) || ""

export function sugerirPrefijo(nombre, ocupados = new Set()) {
  const recomendado = PREFIJOS_RECOMENDADOS[raiz(nombre)]

  return primeroLibre([...(recomendado ? [recomendado] : []), ...candidatos(nombre, /[^A-Z]/g)], ocupados)
}

export function sugerirAbreviatura(nombre, ocupadas = new Set()) {
  const base = candidatos(nombre, /[^A-Z0-9]/g)
  const conCifra = base[0] ? Array.from({ length: 8 }, (_, i) => base[0].slice(0, 2) + (i + 2)) : []

  return primeroLibre([...(GENERICA.has(raiz(nombre)) ? ["GEN"] : []), ...base, ...conCifra], ocupadas)
}

// Como lo guarda la base: mayúsculas y sin espacios.
export const comoCodigo = (texto) => sinTildes(texto).toUpperCase().replace(/\s+/g, "")
