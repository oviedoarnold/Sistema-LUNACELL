import { supabase } from "../supabase"

/*
  Códigos SKU por categoría (0062): LC-CAR-SAM-10001.

  La base hace todo lo que importa: sugerir el siguiente código sin consumir nada,
  y asignarlo al guardar con la categoría bajo candado. Aquí solo se traducen los
  nombres y los rechazos. Ninguna categoría, prefijo ni rango vive en el frontend.
*/

const MOTIVOS = {
  SK001: "dato-invalido",
  SK002: "no-existe",
  SK003: "desactivada",
  SK004: "codigo-no-disponible",
  SK005: "rango-agotado",
  SK006: "clave-usada",
  SK007: "formato-reservado",
  SK008: "numero-asignado",
  SK009: "ya-en-uso",
  SK010: "con-codigos",
  SK011: "codigo-previo",
  SK012: "permanente",
  42501: "sin-permiso",
}

export class ErrorDeCodigo extends Error {
  constructor(mensaje, motivo, { sugerido = null, campo = null } = {}) {
    super(mensaje)

    this.name = "ErrorDeCodigo"
    this.motivo = motivo
    // Con SK004, el código que ahora sí es el siguiente.
    this.sugerido = sugerido
    // Con SK009 de las altas (0063), qué se repite: nombre, prefijo, bloque o abreviatura.
    this.campo = campo
  }
}

/*
  Los rechazos de negocio llevan el mensaje de la base, que dice qué pasó y con qué
  categoría o código. Cualquier otro error se dice sin tecnicismos.
*/
function rechazo(error, queHacia) {
  const motivo = MOTIVOS[error.code]

  if (motivo) {
    return new ErrorDeCodigo(motivo === "sin-permiso" ? `No tienes permiso para ${queHacia}.` : error.message, motivo, {
      sugerido: error.code === "SK004" ? error.details || null : null,
      campo: error.code === "SK009" ? error.details || null : null,
    })
  }

  console.error(`No se pudo ${queHacia}:`, error)

  return new ErrorDeCodigo(`No se pudo ${queHacia}.`, "fallo")
}

async function llamar(funcion, argumentos, queHacia) {
  const { data, error } = await supabase.rpc(funcion, argumentos)

  if (error) throw rechazo(error, queHacia)

  return data
}

const aCategoria = (c) => ({
  id: c.id,
  name: c.nombre,
  prefix: c.prefijo,
  block: c.bloque,
  from: c.rango_desde,
  to: c.rango_hasta,
  active: c.activa,
  next: c.siguiente,
  free: c.libres,
  assigned: c.asignados,
})

const aMarca = (m) => ({ id: m.id, name: m.nombre, abbreviation: m.abreviatura, active: m.activa, used: m.usada })

export async function traerCatalogoDeCodigos() {
  const data = await llamar("catalogo_de_codigos", {}, "cargar las categorías y marcas")

  return {
    categorias: (data?.categorias || []).map(aCategoria),
    marcas: (data?.marcas || []).map(aMarca),
    bloquesLibres: data?.bloques_libres || [],
  }
}

// Solo lee: pedirla cuantas veces se quiera no consume ningún número.
export async function sugerirCodigo({ categoriaId, marcaId }) {
  const data = await llamar("sugerir_codigo_de_producto", { p_categoria: categoriaId, p_marca: marcaId }, "generar el código")

  return { codigo: data.codigo, libres: data.libres, categoria: data.categoria, marca: data.marca }
}

/*
  El alta con el código sugerido: producto, número y existencia inicial juntos o nada.
  `clave` es la del formulario: un reintento con ella devuelve el mismo producto.
*/
export async function crearProductoConCodigo(producto, { clave, categoriaId, marcaId, ubicacionId }) {
  const existencia = Number(producto.stock) || 0

  const data = await llamar(
    "crear_producto_con_codigo",
    {
      p_clave: clave,
      p_categoria: categoriaId,
      p_marca: marcaId,
      p_codigo: String(producto.code || "").trim(),
      p_nombre: String(producto.name || "").trim(),
      p_precio: Number(producto.price) || 0,
      p_costo: producto.costPrice === undefined ? null : Number(producto.costPrice) || 0,
      p_stock_minimo: Number(producto.minStock) || 0,
      p_proveedor: producto.supplierId || null,
      p_ubicacion: existencia > 0 ? ubicacionId || null : null,
      p_existencia: existencia,
    },
    "crear el producto"
  )

  return { id: data.producto_id, codigo: data.codigo, repetido: Boolean(data.repetido) }
}

export function guardarCategoria({ id = null, name, prefix, block = null, active = true }) {
  return llamar(
    "guardar_categoria_de_producto",
    { p_id: id, p_nombre: name, p_prefijo: prefix, p_bloque: block, p_activa: active },
    "guardar la categoría"
  )
}

export function eliminarCategoria(id) {
  return llamar("eliminar_categoria_de_producto", { p_id: id }, "eliminar la categoría")
}

export function guardarMarca({ id = null, name, abbreviation, active = true }) {
  return llamar(
    "guardar_marca_de_producto",
    { p_id: id, p_nombre: name, p_abreviatura: abbreviation, p_activa: active },
    "guardar la marca"
  )
}

/*
  Las altas desde el formulario de producto (0063), para quien tiene «products». Solo
  crean: no cambian ni reactivan nada. La base elige el bloque de la categoría.
*/
export async function crearCategoria({ name, prefix }) {
  const data = await llamar("crear_categoria_de_producto", { p_nombre: name, p_prefijo: prefix }, "crear la categoría")

  return { id: data.id, name: data.nombre, prefix: data.prefijo, block: data.bloque, from: data.rango_desde, to: data.rango_hasta }
}

export async function crearMarca({ name, abbreviation }) {
  const data = await llamar("crear_marca_de_producto", { p_nombre: name, p_abreviatura: abbreviation }, "crear la marca")

  return { id: data.id, name: data.nombre, abbreviation: data.abreviatura }
}

// La marca del producto no viene en la vista del inventario: se pide al editarlo.
export async function traerMarcaDeProducto(productoId) {
  const { data, error } = await supabase.from("productos").select("marca_id").eq("id", productoId).maybeSingle()

  if (error) throw rechazo(error, "cargar la marca del producto")

  return data?.marca_id || ""
}
