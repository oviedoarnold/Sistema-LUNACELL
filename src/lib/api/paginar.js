/*
  PostgREST devuelve como mucho 1000 filas por consulta (max_rows): una lista más
  larga llegaba cortada sin ningún aviso. traerTodo() pide página tras página por la
  llave (id > la última vista), en un orden total, hasta una página vacía: no repite
  ni salta filas aunque el límite del servidor cambie, y si una página falla lanza el
  error en lugar de devolver la lista a medias. Quien la usa ordena después como la
  pantalla lo necesita.
*/

export const FILAS_POR_PAGINA = 1000

export async function traerTodo(consultar, { porPagina = FILAS_POR_PAGINA } = {}) {
  const filas = []
  const vistas = new Set()
  let ultima = null

  for (;;) {
    let consulta = consultar().order("id", { ascending: true }).limit(porPagina)

    if (ultima !== null) consulta = consulta.gt("id", ultima)

    const { data, error } = await consulta

    if (error) throw error
    if (!data?.length) return filas

    for (const fila of data) {
      if (!vistas.has(fila.id)) {
        vistas.add(fila.id)
        filas.push(fila)
      }
    }

    const siguiente = data[data.length - 1].id

    // Si el servidor no avanzara, cortar aquí evita un ciclo sin fin.
    if (siguiente === ultima) throw new Error("La paginación no avanzó")

    ultima = siguiente
  }
}

// Más reciente primero; a igual fecha, por id, para que el orden no dependa de la página.
export const porFechaDescendente = (columna) => (a, b) =>
  String(b[columna]).localeCompare(String(a[columna])) || String(a.id).localeCompare(String(b.id))
