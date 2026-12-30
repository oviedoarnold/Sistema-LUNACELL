import { supabase } from "../supabase"
import { traerTodo } from "./paginar"

/*
  La marca de cada producto activo, para el filtro de los buscadores (0071). La da
  marcas_para_buscar_productos() a cualquier usuario activo de la empresa, también al
  vendedor sin «products»: el nombre de la marca no sale de productos_con_stock.

  Devuelve un Map del id del producto al nombre de su marca ("" si no tiene). Si
  falla, o la 0071 todavía no está instalada, lanza: quien la llama oculta el filtro
  por marca y todo lo demás sigue igual.
*/
export async function traerMarcasParaBuscar() {
  try {
    const filas = await traerTodo(() => supabase.rpc("marcas_para_buscar_productos"))

    return new Map(filas.map((f) => [String(f.id), f.marca || ""]))
  } catch (error) {
    console.error("No se pudieron cargar las marcas de los productos:", error)

    throw new Error("No se pudieron cargar las marcas de los productos.", { cause: error })
  }
}
