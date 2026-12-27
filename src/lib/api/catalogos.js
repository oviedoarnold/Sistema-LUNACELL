import { supabase } from "../supabase"
import { traerTodo } from "./paginar"

/*
  Traduce entre los nombres de la base, en español, y los que ya usan las
  pantallas. Mantener el contrato del frontend evita reescribir cada
  página en la misma tanda que la migración.
*/

/*
  El producto no trae el costo: la vista dejó de darlo (0035) y solo el
  administrador lo pide aparte, con traerCostosDeProductos().
*/
export const aProductoDeApp = (fila) => ({
  id: fila.id,
  code: fila.codigo || "",
  name: fila.nombre,
  category: fila.categoria || "",
  price: Number(fila.precio) || 0,
  stock: Number(fila.stock) || 0,
  minStock: Number(fila.stock_minimo) || 0,
  supplierId: fila.proveedor_id || "",
  imageUrl: fila.imagen_url || "",
})

/*
  El costo va solo si quien guarda lo trae: el administrador que lo vio.
  Mandarlo siempre, con un 0 por omisión, borraría el costo guardado cada
  vez que alguien sin acceso a él corrige un precio, o cada vez que el
  administrador guarda sin haberlo podido cargar.

  La marca (0062), igual: va solo si el formulario ya la conoce. Una versión
  anterior, o un formulario que todavía no la cargó, no la borra al guardar.
*/
const aProductoDeBase = (producto, empresaId) => ({
  empresa_id: empresaId,
  codigo: String(producto.code || "").trim(),
  nombre: String(producto.name || "").trim(),
  categoria: String(producto.category || "").trim(),
  precio: Number(producto.price) || 0,
  ...(producto.costPrice === undefined ? {} : { costo: Number(producto.costPrice) || 0 }),
  stock_minimo: Number(producto.minStock) || 0,
  proveedor_id: producto.supplierId || null,
  imagen_url: producto.imageUrl || null,
  ...(producto.brandId === undefined ? {} : { marca_id: producto.brandId || null }),
})

export const aClienteDeApp = (fila) => ({
  id: fila.id,
  name: fila.nombre,
  rtn: fila.rtn || "",
  phone: fila.telefono || "",
  address: fila.direccion || "",
  email: fila.email || "",
})

const aClienteDeBase = (cliente, empresaId) => ({
  empresa_id: empresaId,
  nombre: String(cliente.name || "").trim(),
  rtn: String(cliente.rtn || "").trim(),
  telefono: String(cliente.phone || "").trim(),
  direccion: String(cliente.address || "").trim(),
  email: String(cliente.email || "").trim(),
})

export const aProveedorDeApp = (fila) => ({
  id: fila.id,
  name: fila.nombre,
  contact: fila.contacto || "",
  phone: fila.telefono || "",
  email: fila.email || "",
  notes: fila.notas || "",
})

const aProveedorDeBase = (proveedor, empresaId) => ({
  empresa_id: empresaId,
  nombre: String(proveedor.name || "").trim(),
  contacto: String(proveedor.contact || "").trim(),
  telefono: String(proveedor.phone || "").trim(),
  email: String(proveedor.email || "").trim(),
  notas: String(proveedor.notes || "").trim(),
})

/*
  42501 es la base diciendo que falta permiso: la sección que exige quien
  escribe (SEC-3a). Reintentar no lo arregla, así que el aviso lo dice.
*/
/*
  La base rechaza por permiso con 42501. Storage traduce ese mismo rechazo
  a un 403 (AccessDenied), que según la versión llega con estado HTTP 400
  o 403 pero siempre con statusCode "403" en el cuerpo.
*/
const esFaltaDePermiso = (error) =>
  error?.code === "42501" ||
  error?.code === "AccessDenied" ||
  String(error?.statusCode) === "403"

function fallo(error, queHacia) {
  console.error(`No se pudo ${queHacia}:`, error)

  if (esFaltaDePermiso(error)) {
    throw new Error(`No tienes permiso para ${queHacia}.`)
  }

  throw new Error(`No se pudo ${queHacia}.`)
}

// ── PRODUCTOS ──────────────────────────────────────────────

export async function traerProductos() {
  const { data, error } = await supabase
    .from("productos_con_stock")
    .select("*")
    .eq("activo", true)
    .order("nombre")

  if (error) fallo(error, "cargar el inventario")

  return (data || []).map(aProductoDeApp)
}

/*
  El costo de cada producto, por id. Solo responde a un administrador: la
  base lo comprueba en costos_de_productos() y a cualquier otro le
  contesta con un rechazo, no con una lista vacía.
*/
export async function traerCostosDeProductos() {
  const { data, error } = await supabase.rpc("costos_de_productos")

  if (error) fallo(error, "cargar los costos")

  return Object.fromEntries((data || []).map((fila) => [fila.producto_id, Number(fila.costo) || 0]))
}

/*
  Los códigos con los que registrar_movimiento_ubicacion() distingue sus
  rechazos. Se traducen aquí para que la pantalla no tenga que leer
  SQLSTATE, igual que hace cobros.js con los del pago.
*/
const MOTIVOS_DE_INVENTARIO = {
  LI001: "ubicacion-inactiva",
  LI002: "dato-invalido",
  LI003: "existencia-insuficiente",
  LI004: "producto-invalido",
  42501: "sin-permiso",
}

export class ErrorDeInventario extends Error {
  constructor(mensaje, motivo) {
    super(mensaje)

    this.name = "ErrorDeInventario"
    this.motivo = motivo
  }
}

/*
  Toda entrada o ajuste de existencia pasa por aquí, y siempre en una
  ubicación.

  Antes se insertaba el movimiento directamente en movimientos_inventario,
  sin ubicación: el stock global cambiaba y la existencia por ubicación
  no. El RPC mueve las dos cosas en una sola transacción, y es el único
  que puede: la escritura de inventario_ubicacion está cerrada para el
  navegador desde la 0014.
*/
async function moverExistencia({ productoId, ubicacionId, tipo, cantidad, motivo }) {
  const { error } = await supabase.rpc("registrar_movimiento_ubicacion", {
    p_producto_id: productoId,
    p_ubicacion_id: ubicacionId,
    p_tipo: tipo,
    p_cantidad: cantidad,
    p_motivo: motivo,
  })

  if (error) {
    const motivoDelRechazo = MOTIVOS_DE_INVENTARIO[error.code]

    /*
      Los rechazos de negocio llevan el mensaje del motor, que ya dice
      cuánto hay y en qué ubicación. Envolverlo en un "no se pudo"
      escondería justo el dato que hace falta para corregir el ajuste.
    */
    if (motivoDelRechazo) {
      throw new ErrorDeInventario(error.message, motivoDelRechazo)
    }

    fallo(error, "registrar el movimiento de inventario")
  }
}

/*
  Se comprueba antes de escribir nada. Crear el producto o guardar su
  nombre y fallar después por falta de ubicación dejaría la mitad de lo
  que el usuario pidió. Se exporta para que quien sube antes una imagen
  pueda comprobarlo también antes de subirla.
*/
export function exigirUbicacion(ubicacionId) {
  if (!ubicacionId) {
    throw new Error(
      "Elige en qué ubicación se registra la existencia antes de guardar."
    )
  }
}

/*
  Las existencias iniciales entran como movimiento y no como columna: el
  stock es la suma del libro, para que siempre haya rastro de cómo llegó
  a su valor actual. Y entran en una ubicación, que es la que las podrá
  vender.
*/
export async function crearProducto(producto, empresaId, { ubicacionId } = {}) {
  const existenciaInicial = Number(producto.stock) || 0

  if (existenciaInicial > 0) exigirUbicacion(ubicacionId)

  const { data, error } = await supabase
    .from("productos")
    .insert(aProductoDeBase(producto, empresaId))
    .select("id")
    .single()

  if (error) {
    if (error.code === "23505") {
      throw new Error("Ya existe un producto con ese código.")
    }

    fallo(error, "crear el producto")
  }

  if (existenciaInicial > 0) {
    await moverExistencia({
      productoId: data.id,
      ubicacionId,
      tipo: "entrada",
      cantidad: existenciaInicial,
      motivo: "Existencia inicial",
    })
  }

  return data.id
}

/*
  Editar un producto no reescribe su stock: si el usuario cambia la
  cantidad, se registra el ajuste por la diferencia. Sobrescribir el
  número borraría el rastro de por qué cambió.

  `stockAnterior` es la existencia de la UBICACIÓN elegida, no el total
  del producto: el ajuste corrige esa ubicación y no reparte nada entre
  las demás.
*/
export async function actualizarProducto(
  id,
  producto,
  { empresaId, stockAnterior, ubicacionId }
) {
  const diferencia = (Number(producto.stock) || 0) - (Number(stockAnterior) || 0)

  if (diferencia !== 0) exigirUbicacion(ubicacionId)

  const { error } = await supabase
    .from("productos")
    .update(aProductoDeBase(producto, empresaId))
    .eq("id", id)

  if (error) {
    if (error.code === "23505") {
      throw new Error("Ya existe un producto con ese código.")
    }

    fallo(error, "actualizar el producto")
  }

  if (diferencia !== 0) {
    await moverExistencia({
      productoId: id,
      ubicacionId,
      tipo: "ajuste",
      cantidad: diferencia,
      motivo: "Ajuste manual desde inventario",
    })
  }
}

/*
  No se borra: se desactiva. Las facturas ya emitidas apuntan al producto
  y deben seguir mostrando qué se vendió.
*/
export async function desactivarProducto(id) {
  const { error } = await supabase
    .from("productos")
    .update({ activo: false })
    .eq("id", id)

  if (error) fallo(error, "eliminar el producto")
}

/*
  Aquí había registrarMovimiento(), que insertaba en movimientos_inventario
  sin ubicación. Se retira y no se deja por si acaso: sin consumidores
  seguía siendo llamable, y llamarla es exactamente cómo el stock global y
  la existencia por ubicación se separan en silencio.
*/

// ── CLIENTES ───────────────────────────────────────────────

export async function traerClientes() {
  try {
    const filas = await traerTodo(() => supabase.from("clientes").select("*"))

    return filas
      .sort((a, b) => String(a.nombre).localeCompare(String(b.nombre), "es") || String(a.id).localeCompare(String(b.id)))
      .map(aClienteDeApp)
  } catch (error) {
    fallo(error, "cargar los clientes")
  }
}

/*
  El alta pasa por crear_cliente() (0059): en la misma transacción el cliente queda
  en la cartera de la ubicación de quien lo registra. El administrador puede elegir
  la ubicación. Los rechazos con mensaje propio (falta el nombre, el RTN ya existe en
  otra cartera, sin ubicación) se muestran tal cual: dicen qué hacer.
*/
const RECHAZOS_DE_CLIENTE = new Set(["CU001", "CU003", "CU006"])

export async function crearCliente(cliente, { ubicacionId = null } = {}) {
  const datos = aClienteDeBase(cliente, null)
  const { data, error } = await supabase.rpc("crear_cliente", {
    p_nombre: datos.nombre,
    p_rtn: datos.rtn,
    p_telefono: datos.telefono,
    p_direccion: datos.direccion,
    p_email: datos.email,
    p_ubicacion: ubicacionId || null,
  })

  if (error) {
    if (RECHAZOS_DE_CLIENTE.has(error.code)) throw new Error(error.message)

    fallo(error, "crear el cliente")
  }

  return aClienteDeApp(data)
}

export async function actualizarCliente(id, cliente, empresaId) {
  const { error } = await supabase
    .from("clientes")
    .update(aClienteDeBase(cliente, empresaId))
    .eq("id", id)

  if (error) fallo(error, "actualizar el cliente")
}

/*
  Un cliente no se borra: sus ventas, facturas y cuentas por cobrar lo
  necesitan, y la base no lo permite a nadie (0025).
*/

// ── PROVEEDORES ────────────────────────────────────────────

export async function traerProveedores() {
  const { data, error } = await supabase
    .from("proveedores")
    .select("*")
    .order("nombre")

  if (error) fallo(error, "cargar los proveedores")

  return (data || []).map(aProveedorDeApp)
}

export async function crearProveedor(proveedor, empresaId) {
  const { data, error } = await supabase
    .from("proveedores")
    .insert(aProveedorDeBase(proveedor, empresaId))
    .select("*")
    .single()

  if (error) fallo(error, "crear el proveedor")

  return aProveedorDeApp(data)
}

export async function actualizarProveedor(id, proveedor, empresaId) {
  const { error } = await supabase
    .from("proveedores")
    .update(aProveedorDeBase(proveedor, empresaId))
    .eq("id", id)

  if (error) fallo(error, "actualizar el proveedor")
}

/*
  Sin el permiso, la base no alcanza la fila y responde sin error. Se pide
  de vuelta lo borrado para no dar por hecho lo que no pasó.
*/
export async function eliminarProveedor(id) {
  const { data, error } = await supabase
    .from("proveedores")
    .delete()
    .eq("id", id)
    .select("id")

  if (error) fallo(error, "eliminar el proveedor")
  if (!data?.length) throw new Error("No tienes permiso para eliminar el proveedor.")
}

// ── EMPRESA ────────────────────────────────────────────────

// Null si la base no la tiene (antes de la 0044): sin ella no se cobra con ese medio.
const tasaDeCargo = (valor) => (valor === null || valor === undefined || valor === "" ? null : Number(valor))

export const aEmpresaDeApp = (fila) => ({
  id: fila.id,
  name: fila.nombre,
  address: fila.direccion || "",
  phone: fila.telefono || "",
  /*
    Razón social y correo para la factura (0066). Sin la 0066 la fila no trae
    esas columnas: tieneDatosDeContacto queda en falso, Configuración no los
    pide y al guardar no se envían, así la pantalla sigue funcionando.
  */
  tieneDatosDeContacto: "razon_social" in fila && "correo" in fila,
  razonSocial: fila.razon_social || "",
  correo: fila.correo || "",
  currency: fila.moneda || "L",
  taxRate: Number(fila.tasa_isv) || 0,
  // El porcentaje adicional de tarjeta y enlace (0044). Lo cambia solo configurarCargosPorMedio().
  cargos: {
    tarjeta: tasaDeCargo(fila.tasa_cargo_tarjeta),
    enlace: tasaDeCargo(fila.tasa_cargo_enlace),
  },
  nextInvoice: Number(fila.proximo_correlativo_factura) || 1,
  nextQuote: Number(fila.proximo_correlativo_cotizacion) || 1,
  fiscal: {
    rtn: fila.rtn || "",
    cai: fila.cai || "",
    establecimiento: fila.establecimiento || "000",
    puntoEmision: fila.punto_emision || "001",
    tipoDocumento: fila.tipo_documento || "01",
    rangoDesde: fila.rango_desde ?? "",
    rangoHasta: fila.rango_hasta ?? "",
    fechaLimiteEmision: fila.fecha_limite_emision || "",
  },
})

export async function traerEmpresa() {
  const { data, error } = await supabase
    .from("empresas")
    .select("*")
    .limit(1)
    .maybeSingle()

  if (error) fallo(error, "cargar los datos de la empresa")

  return data ? aEmpresaDeApp(data) : null
}

/*
  El rango viaja como texto de dígitos y la base lo convierte a bigint. Con
  Number() un número completo de 16 dígitos puede perder precisión.
*/
const digitosDelRango = (valor) => String(valor ?? "").replace(/\D/g, "") || null

export async function actualizarEmpresa(id, empresa) {
  const fiscal = empresa.fiscal || {}

  if (!id) throw new Error("No se guardaron los datos de la empresa: todavía no se han cargado.")

  const { data, error } = await supabase
    .from("empresas")
    .update({
      nombre: String(empresa.name || "").trim(),
      direccion: String(empresa.address || "").trim(),
      telefono: String(empresa.phone || "").trim(),
      moneda: String(empresa.currency || "L").trim(),
      tasa_isv: Number(empresa.taxRate) || 0,
      rtn: String(fiscal.rtn || "").trim(),
      cai: String(fiscal.cai || "").trim(),
      establecimiento: fiscal.establecimiento || "000",
      punto_emision: fiscal.puntoEmision || "001",
      tipo_documento: fiscal.tipoDocumento || "01",
      rango_desde: digitosDelRango(fiscal.rangoDesde),
      rango_hasta: digitosDelRango(fiscal.rangoHasta),
      fecha_limite_emision: fiscal.fechaLimiteEmision || null,
      ...(empresa.tieneDatosDeContacto
        ? { razon_social: String(empresa.razonSocial || "").trim(), correo: String(empresa.correo || "").trim() }
        : {}),
    })
    .eq("id", id)
    .select("id")

  if (error) fallo(error, "guardar los datos de la empresa")

  // Sin fila actualizada no se guardó nada (sin permiso o sin empresa): no es un éxito.
  if (!data?.length) throw new Error("No se guardaron los datos de la empresa: no tienes permiso o la empresa no existe.")
}

/*
  El porcentaje adicional de tarjeta y enlace. Lo decide la base: solo un
  administrador lo cambia, y cada cambio queda en su historial con quién y cuándo.
  Devuelve las tasas que quedaron.
*/
export async function configurarCargosPorMedio({ tarjeta, enlace }) {
  const { data, error } = await supabase.rpc("configurar_cargos_por_medio", {
    p_tarjeta: tarjeta,
    p_enlace: enlace,
  })

  if (error) {
    // Los dos rechazos de negocio ya dicen qué pasó.
    if (error.code === "42501" || error.code === "LM006") throw new Error(`${error.message}.`)

    fallo(error, "guardar el porcentaje adicional")
  }

  return { tarjeta: Number(data.tarjeta), enlace: Number(data.enlace) }
}

// Los últimos cambios del porcentaje adicional. La base solo se los muestra al administrador.
export async function traerCambiosDeCargo({ limite = 6 } = {}) {
  const { data, error } = await supabase
    .from("cambios_de_cargo_por_medio")
    .select("id, medio, tasa_anterior, tasa_nueva, cambiado_por_nombre, cambiado_en")
    .order("cambiado_en", { ascending: false })
    .order("id", { ascending: false })
    .limit(limite)

  if (error) fallo(error, "cargar el historial del porcentaje adicional")

  return (data || []).map((fila) => ({
    id: fila.id,
    medio: fila.medio,
    anterior: Number(fila.tasa_anterior),
    nueva: Number(fila.tasa_nueva),
    por: fila.cambiado_por_nombre,
    en: fila.cambiado_en,
  }))
}

// ── IMÁGENES DE PRODUCTO ───────────────────────────────────

const CUBETA = "productos"

export const TAMANO_MAXIMO_IMAGEN = 2 * 1024 * 1024

export const FORMATOS_DE_IMAGEN = ["image/jpeg", "image/png", "image/webp"]

/*
  Revisa el archivo antes de subirlo. El bucket aplica los mismos límites,
  porque esto es comodidad para el usuario y no una defensa: cualquiera
  puede llamar a la API sin pasar por el formulario.
*/
export function revisarImagen(archivo) {
  if (!FORMATOS_DE_IMAGEN.includes(archivo.type)) {
    throw new Error("La imagen debe ser JPG, PNG o WebP.")
  }

  if (archivo.size > TAMANO_MAXIMO_IMAGEN) {
    const megas = (archivo.size / 1024 / 1024).toFixed(1)

    throw new Error(`La imagen pesa ${megas} MB y el máximo es 2 MB.`)
  }
}

const extensionDe = (archivo) =>
  ({ "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" })[archivo.type]

/*
  El archivo va en una carpeta con el id de la empresa: de ahí sale el
  aislamiento entre empresas, porque las políticas del bucket comparan
  esa carpeta contra la empresa de quien sube.

  Al nombre se le agrega la marca de tiempo para que el navegador no siga
  mostrando la foto anterior desde su caché al reemplazarla.
*/
export async function subirImagenDeProducto(archivo, productoId, empresaId) {
  revisarImagen(archivo)

  const ruta = `${empresaId}/${productoId}-${Date.now()}.${extensionDe(archivo)}`

  const { error } = await supabase.storage
    .from(CUBETA)
    .upload(ruta, archivo, { contentType: archivo.type, upsert: true })

  if (error) fallo(error, "subir la imagen del producto")

  const { data } = supabase.storage.from(CUBETA).getPublicUrl(ruta)

  return data.publicUrl
}

const rutaDentroDelBucket = (url) => {
  const marca = `/${CUBETA}/`
  const corte = String(url || "").indexOf(marca)

  return corte === -1 ? null : url.slice(corte + marca.length)
}

/*
  Borrar la imagen vieja no puede tumbar la operación: si falla, queda un
  archivo huérfano ocupando espacio, que es mucho menos grave que impedirle
  al usuario cambiar la foto de un producto.
*/
export async function borrarImagenDeProducto(url) {
  const ruta = rutaDentroDelBucket(url)

  if (!ruta) return

  const { error } = await supabase.storage.from(CUBETA).remove([ruta])

  if (error) console.error("No se pudo borrar la imagen anterior:", error)
}
