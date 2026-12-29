import { supabase } from "../supabase"
import { traerTodo, porFechaDescendente } from "./paginar"
import { clasificarError } from "../sinConexion/clasificar"

/*
  Acceso a facturas y abonos.

  La factura guarda su propia copia de los datos fiscales y del nombre de
  cada producto: lo emitido no puede cambiar porque después se renueve el
  CAI o se corrija el catálogo.
*/

const COLUMNAS_VENTA = `
  *,
  detalle_venta (*),
  abonos (*),
  anulaciones_venta (*),
  devoluciones_de_venta (*),
  regalias_venta (id, producto_id, nombre, codigo, cantidad, motivo, detalle_motivo, usuario_nombre, creado_en)
`

function fallo(error, queHacia) {
  console.error(`No se pudo ${queHacia}:`, error)

  throw new Error(`No se pudo ${queHacia}.`)
}

const aFechaLocal = (iso) =>
  new Date(iso).toLocaleDateString("es-HN", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  })

const aRenglonDeApp = (fila) => ({
  productId: fila.producto_id,
  id: fila.producto_id,
  code: fila.codigo || "",
  name: fila.nombre,
  category: "",
  qty: Number(fila.cantidad),
  quantity: Number(fila.cantidad),
  price: Number(fila.precio),
  subtotal: Number(fila.subtotal),
  // 0061: en una factura consolidada, el envío de donde salió el renglón.
  pedidoId: fila.pedido_id || null,
  ...(fila.negociado_en
    ? {
        negociacion: {
          referencia: Number(fila.precio_referencia),
          motivo: fila.motivo_negociacion || "",
          por: fila.negociado_por_nombre || "",
          en: fila.negociado_en,
        },
      }
    : {}),
})

const aAbonoDeApp = (fila) => ({
  id: fila.id,
  amount: Number(fila.monto),
  date: aFechaLocal(fila.fecha),
  isoDate: fila.fecha,
  timestamp: new Date(fila.fecha).getTime(),
  note: fila.nota || "",
  // El ajuste de una devolución a crédito (0052): rebaja el saldo, pero no es dinero que entró.
  ajuste: Boolean(fila.devolucion_id),
})

// Cada devolución registrada (0052): lo que vale, el cargo devuelto y en qué se fue.
const aDevolucionDeApp = (fila) => ({
  id: fila.id,
  isoDate: fila.devuelto_en,
  motivo: fila.motivo,
  valor: Number(fila.valor),
  cargo: Number(fila.cargo),
  ajusteCredito: Number(fila.ajuste_credito),
  aFavor: Number(fila.a_favor),
  usuarioNombre: fila.usuario_nombre,
})

/*
  Lo entregado sin cargo con la venta (0054). Sin costo: esa columna no se
  concede a nadie por la API, y pedirla haría fallar toda la consulta.
*/
const aRegaliaDeApp = (fila) => ({
  id: fila.id,
  productId: fila.producto_id,
  name: fila.nombre,
  code: fila.codigo || "",
  qty: Number(fila.cantidad),
  motivo: fila.motivo,
  detalleMotivo: fila.detalle_motivo || "",
  usuarioNombre: fila.usuario_nombre || "",
})

/*
  El registro de la anulación, si la venta se anuló. Es uno por venta: el
  embebido llega como objeto, pero se acepta también como lista de uno.
*/
const aAnulacionDeApp = (dato) => {
  const fila = Array.isArray(dato) ? dato[0] : dato

  if (!fila) return null

  return {
    id: fila.id,
    fecha: aFechaLocal(fila.anulada_en),
    isoDate: fila.anulada_en,
    motivo: fila.motivo,
    usuarioNombre: fila.usuario_nombre,
    usuarioRol: fila.usuario_rol,
    tratamientoDinero: fila.tratamiento_dinero,
    estadoAnterior: fila.estado_anterior,
  }
}

/*
  Establecimiento, punto y tipo del número emitido (000-001-01-00000777). Con
  ellos el rango guardado como solo correlativo se imprime con el prefijo de
  la propia factura y no con el configurado hoy.
*/
function prefijoDelNumero(numero) {
  const partes = /^(\d{3})-(\d{3})-(\d{2})-\d+$/.exec(String(numero || ""))

  return partes ? { establecimiento: partes[1], puntoEmision: partes[2], tipoDocumento: partes[3] } : {}
}

/*
  Si una fila de ventas es fiscal. Se mira la marca Y el CAI (ver isFiscal
  más abajo). La usan también los avisos de Pedidos.
*/
export const esFilaFiscal = (fila) => Boolean(fila?.es_fiscal) || Boolean(String(fila?.cai_emision || "").trim())

export function aVentaDeApp(fila, empresa) {
  const nombreCliente = fila.nombre_cliente || "Consumidor Final"

  return {
    id: fila.id,
    invoiceNumber: fila.numero_factura,
    correlativo: Number(fila.correlativo),

    date: aFechaLocal(fila.fecha),
    isoDate: fila.fecha,
    timestamp: new Date(fila.fecha).getTime(),

    // 0059: quién la emitió.
    usuarioId: fila.usuario_id || "",
    ...emisorDe(fila),

    clientId: fila.cliente_id,
    clientName: nombreCliente,
    customerName: nombreCliente,
    customer: nombreCliente,
    rtn: fila.rtn_comprador || "",

    items: (fila.detalle_venta || []).map(aRenglonDeApp),
    payments: (fila.abonos || [])
      .map(aAbonoDeApp)
      .sort((a, b) => a.timestamp - b.timestamp),

    subtotal: Number(fila.subtotal),
    tax: Number(fila.isv),
    taxRate: Number(fila.tasa_isv),
    total: Number(fila.total),
    // Lo que paga el comprador es el total más este cargo, y va aparte en el documento.
    cargo: Number(fila.cargo_por_medio || 0),
    // Con qué porcentaje se cobró (0044). Vacío en lo anterior, o si tarjeta y enlace llevaron distintos.
    tasaCargo: fila.tasa_cargo === null || fila.tasa_cargo === undefined ? null : Number(fila.tasa_cargo),

    paymentType: fila.forma_pago,
    type: fila.forma_pago,
    dueDate: fila.fecha_vencimiento,
    status: fila.estado,
    note: fila.nota || "",

    locationId: fila.ubicacion_id || null,
    origin: fila.origen || "en_linea",
    // Factura de un pedido interubicación (0045): la mercadería salió de otra ubicación.
    pedidoId: fila.pedido_id || null,
    // Factura de un pedido consolidado (0061): varios envíos, una factura.
    consolidadoId: fila.consolidado_id || null,
    anulacion: aAnulacionDeApp(fila.anulaciones_venta),
    devoluciones: (fila.devoluciones_de_venta || []).map(aDevolucionDeApp).sort((a, b) => a.isoDate.localeCompare(b.isoDate)),
    regalias: (fila.regalias_venta || []).map(aRegaliaDeApp).sort((a, b) => a.name.localeCompare(b.name)),

    /*
      Si la venta no es fiscal, NO lleva bloque fiscal.

      Antes se construía siempre, aunque cai_emision viniera vacío, y la
      plantilla lo pintaba con `{sale.fiscal && …}`: un documento que no es
      una factura autorizada acababa imprimiendo un «CAI» en blanco, que es
      peor que no imprimir nada porque aparenta serlo.

      Se mira la marca Y el CAI, no solo la marca, porque durante la
      transición conviven dos caminos: el RPC de INV-3.2 escribe es_fiscal,
      y el camino anterior —que el punto de venta sigue usando hasta
      INV-3.3— sella cai_emision sin escribir la marca. Mirar solo una de
      las dos dejaría fuera las facturas del otro.
    */
    isFiscal: esFilaFiscal(fila),

    fiscal: esFilaFiscal(fila)
        ? {
            cai: fila.cai_emision || "",
            /*
              El RTN del emisor no se copia en la venta: es el de la empresa,
              también al reimprimir. Sin él la factura guardada salía sin RTN.
            */
            rtn: empresa?.fiscal?.rtn || "",
            ...prefijoDelNumero(fila.numero_factura),
            rangoDesde: fila.rango_desde_emision ?? "",
            rangoHasta: fila.rango_hasta_emision ?? "",
            fechaLimiteEmision: fila.fecha_limite_emision_emision || "",
            correlativo: Number(fila.correlativo),
            numero: fila.numero_factura,
          }
        : null,

    company: {
      name: empresa?.name || "",
      address: empresa?.address || "",
      phone: empresa?.phone || "",
      // Razón social y correo (0066). Vacíos mientras la 0066 no esté instalada.
      razonSocial: empresa?.razonSocial || "",
      correo: empresa?.correo || "",
      currency: empresa?.currency || "L",
      taxRate: Number(fila.tasa_isv),
    },
  }
}

/*
  Devuelve las filas tal como vienen. Darles la forma que espera la
  pantalla necesita los datos de la empresa, y ese es un dato de
  presentación: mezclarlo aquí obligaría a recargar el historial completo
  cada vez que cambia el encabezado de la factura.
*/
export async function traerVentas() {
  let filas

  try {
    filas = await traerTodo(() => supabase.from("ventas").select(COLUMNAS_VENTA))
  } catch (error) {
    fallo(error, "cargar el historial de facturas")
  }

  return conNombresActuales(filas).then((lista) => lista.sort(porFechaDescendente("fecha")))
}

/*
  Quién emitió cada factura. Desde la 0059 la base guarda el nombre del emisor al
  registrarla (usuario_nombre), y ese es el que se imprime siempre. Las anteriores no
  lo tienen: se muestra el nombre ACTUAL de su usuario, marcado como tal, sacado de
  nombres_de_usuarios() (solo id y nombre, de la propia empresa, 100 por llamada).
  Nunca el de quien la mira o la reimprime. Si la consulta falla, queda sin nombre.
*/
const NOMBRES_POR_LLAMADA = 100

async function conNombresActuales(filas) {
  const ids = [...new Set(filas.filter((f) => !f.usuario_nombre && f.usuario_id).map((f) => f.usuario_id))]
  const nombres = new Map()

  for (let desde = 0; desde < ids.length; desde += NOMBRES_POR_LLAMADA) {
    const { data, error } = await supabase.rpc("nombres_de_usuarios", { p_ids: ids.slice(desde, desde + NOMBRES_POR_LLAMADA) })

    if (error) break

    for (const u of data || []) nombres.set(u.id, u.nombre)
  }

  return filas.map((f) => (nombres.has(f.usuario_id) && !f.usuario_nombre ? { ...f, nombre_actual_del_usuario: nombres.get(f.usuario_id) } : f))
}

const emisorDe = (fila) => {
  if (fila.usuario_nombre) return { soldBy: fila.usuario_nombre, soldByEsActual: false }
  if (fila.nombre_actual_del_usuario) return { soldBy: `${fila.nombre_actual_del_usuario} (nombre actual)`, soldByEsActual: true }

  return { soldBy: "", soldByEsActual: false }
}

export const conFormaDeApp = (filas, empresa) =>
  filas
    .map((fila) => aVentaDeApp(fila, empresa))
    .sort((a, b) => b.timestamp - a.timestamp)

/*
  El número de las COTIZACIONES. Las ventas ya no lo piden: lo asigna
  registrar_venta_ubicacion() dentro de su transacción.
*/
export async function pedirCorrelativo(tipo) {
  const { data, error } = await supabase.rpc("siguiente_correlativo", {
    p_tipo: tipo,
  })

  if (error) fallo(error, "obtener el número de documento")

  return Number(data)
}

/*
  Los códigos con los que registrar_venta_ubicacion() distingue sus
  rechazos. Se traducen aquí para que la pantalla no tenga que leer
  SQLSTATE, igual que cobros.js con los del pago.
*/
const MOTIVOS_DE_VENTA = {
  LV001: "sin-ubicacion",
  LV002: "ubicacion-inactiva",
  LV003: "venta-invalida",
  LV004: "credito-sin-cliente",
  LV005: "clave-reusada",
  LV006: "producto-invalido",
  LV007: "existencia-insuficiente",
  LV008: "ubicacion-no-vende",
  LM001: "medios-invalidos",
  LM002: "medios-no-suman",
  LM003: "credito-con-medios",
  LM005: "clave-reusada",
  LM007: "porcentaje-cambiado",
  LN001: "precio-negociado-invalido",
  // Factura fuera del rango autorizado del CAI (0065). El mensaje dice qué pasó.
  FS001: "fuera-de-rango-fiscal",
  // Factura fiscal con el CAI vencido (0065).
  FS002: "cai-vencido",
  42501: "sin-permiso",
  // Devoluciones y reembolsos (0052). Los mensajes de la base ya dicen qué corregir.
  DV001: "datos-invalidos",
  DV002: "no-encontrada",
  DV003: "anulada",
  DV004: "fiscal",
  DV005: "excede-lo-vendido",
  DV006: "clave-reusada",
  DV007: "reembolso-invalido",
  // Regalías (0054). El mensaje de la base dice qué corregir.
  RG001: "regalias-invalidas",
  RG002: "motivo-de-regalia",
  RG003: "regalias-sin-cliente",
  RG004: "regalias-fiscal",
  RG005: "clave-reusada",
  RG006: "producto-invalido",
  RG007: "existencia-insuficiente",
  // Los precios incluyen el ISV (0069): el total cambió con el carrito abierto, o la aplicación es vieja.
  II002: "total-cambiado",
  II003: "actualizar-aplicacion",
  // Caja diaria (0070): la ubicación exige abrir la caja para vender. No se gastó número.
  CJ001: "caja-sin-abrir",
}

export class ErrorDeVenta extends Error {
  constructor(mensaje, motivo, codigo) {
    super(mensaje)

    this.name = "ErrorDeVenta"
    this.motivo = motivo
    this.codigo = codigo
  }
}

/*
  Qué función registra la venta. Con regalías, registrar_venta_con_regalias()
  (0054): la misma venta más lo entregado sin cargo, en una transacción. Con
  medios de pago, sin ISV, con un precio negociado o con el total que vio el
  vendedor (ubicación fiscal, 0069), registrar_venta_con_medios(). También
  donde se exige abrir la caja (0070): es la función que lo comprueba. Una venta
  a crédito con ISV sigue por el camino de siempre.
*/
function llamarRegistro(venta, argumentos, { sinIsv, conNegociacion }) {
  const conTotalVisto = typeof venta.totalVisto === "number"
  const conMedios = { ...argumentos, p_cobros: venta.cobros || [], ...(sinIsv ? { p_con_isv: false } : {}) }

  if (venta.regalias?.length) {
    return supabase.rpc("registrar_venta_con_regalias", {
      ...conMedios,
      p_regalias: venta.regalias.map((r) => ({ producto_id: r.productId, cantidad: Number(r.qty) })),
      p_motivo_regalia: venta.motivoRegalia || null,
      p_detalle_motivo: venta.detalleMotivoRegalia || "",
    })
  }

  return venta.cobros?.length || sinIsv || conNegociacion || conTotalVisto || venta.exigeCaja
    ? supabase.rpc("registrar_venta_con_medios", { ...conMedios, ...(conTotalVisto ? { p_total_visto: venta.totalVisto } : {}) })
    : supabase.rpc("registrar_venta_ubicacion", argumentos)
}

/*
  Registra la venta y devuelve su id.

  Es UNA llamada a registrar_venta_ubicacion(), que hace en una sola
  transacción lo que antes orquestaba el navegador en cuatro pasos: pide
  el número, guarda la cabecera y los renglones, descuenta la existencia
  de la ubicación del usuario y anota la salida en el libro. Si algo falla
  no queda nada, y no hay cabecera que borrar a mano.

  Solo viaja lo que eligió el cajero: qué productos y cuántos, cómo paga y
  a quién, y el precio que negoció, si lo hizo. Empresa, usuario, ubicación,
  los demás precios, importes, número y si el documento es fiscal los decide
  la base; mandarlos sería invitar a manipularlos.

  La clave identifica el intento de cobro. Si la red se cae sin respuesta
  y el cajero reintenta con la misma, el servidor devuelve la venta que ya
  existía —con `repetida`— en vez de emitir otra.
*/
export async function crearVenta(venta, { clave = null } = {}) {
  const esCredito = venta.paymentType === "credito"

  const argumentos = {
    p_items: (venta.items || []).map((item) => ({
      producto_id: item.productId ?? item.id,
      cantidad: Number(item.qty ?? item.quantity),
      ...(item.precioNegociado === undefined
        ? {}
        : { precio_negociado: item.precioNegociado, motivo_negociacion: item.motivoNegociacion || null }),
    })),
    p_forma_pago: venta.paymentType,
    p_cliente_id: venta.clientId || null,
    p_nombre_cliente: venta.customerName || null,
    p_rtn_comprador: venta.rtn || "",
    p_fecha_vencimiento: esCredito ? venta.dueDate || null : null,
    p_nota: venta.note || "",
    p_clave_idempotencia: clave,
  }

  const sinIsv = venta.conIsv === false
  const conNegociacion = argumentos.p_items.some((item) => item.precio_negociado !== undefined)
  const { data, error, status } = await llamarRegistro(venta, argumentos, { sinIsv, conNegociacion })

  if (error) {
    const motivo = MOTIVOS_DE_VENTA[error.code]

    /*
      Los rechazos de negocio llevan el mensaje del motor, que ya dice qué
      hacer: cuánto hay y en qué ubicación, o que falta asignarla. El
      código viaja también, para poder diagnosticar sin adivinar.
    */
    if (motivo) {
      throw new ErrorDeVenta(error.message, motivo, error.code)
    }

    /*
      Sin respuesta no se sabe si la venta quedó registrada: no es lo mismo
      que un rechazo. Reintentar con la misma clave es seguro; registrarla
      de otra forma no, hasta saber qué pasó.
    */
    if (clasificarError(error, status) === "red") {
      throw new ErrorDeVenta(
        "No hubo respuesta del servidor: la venta pudo haberse registrado o no.",
        "sin-respuesta",
        error.code || ""
      )
    }

    fallo(error, "registrar la venta")
  }

  return data.venta_id
}

/*
  Aquí estaban ventaConClave(), guardarRenglones() y descargarInventario(),
  y el borrado de compensación de crearVenta(). Se retiran y no se dejan
  por si acaso: escribir la venta por partes desde el navegador es lo que
  permitía una factura sin renglones, una salida sin ubicación o un número
  gastado en una venta que no llegó a existir.
*/

/*
  Escribir un abono ya no se hace desde aquí.

  Existían crearAbono(), eliminarAbono() y ajustarEstadoPorSaldo(): un abono
  contra una factura concreta, y después, en otra llamada, el estado de esa
  factura. Entre las dos cabía que se cayera la red y dejara el dinero
  cobrado con la factura abierta, y ninguna tomaba un candado, así que dos
  cajeros podían gastar el mismo saldo.

  Ahora el dinero entra por registrar_pago_cliente(), que reparte el pago
  entre las facturas del cliente dentro de una sola transacción y con la
  cuenta bloqueada. Vive en lib/api/cobros.js.

  Se retiran y no se dejan por si acaso: sin consumidores seguían siendo
  llamables, y eliminarAbono() en particular ya no era solo insegura sino
  incorrecta —borrar un abono que pertenece a un pago dejaría al pago
  diciendo que repartió un dinero que ya no está en ningún renglón—.

  Leer abonos sigue igual: aAbonoDeApp los traduce dentro de cada venta,
  porque son parte de su historia y se siguen mostrando.
*/

/*
  Anular una venta.

  Todo lo decide anular_venta(): quién puede, de qué ubicación, el plazo,
  qué ventas no se anulan, la devolución de la mercadería y el registro.
  Desde aquí viajan la venta, el motivo y qué pasa con el dinero; nada más.
  Un botón oculto no protege nada: la base vuelve a comprobarlo todo.

  La clave identifica el intento: si se repite (doble clic, red caída), la
  base responde «ya_anulada» en vez de devolver la mercadería dos veces.
*/
const MOTIVOS_DE_ANULACION = {
  AV001: "motivo-invalido",
  AV002: "no-encontrada",
  AV003: "fuera-de-plazo",
  AV004: "fiscal",
  AV005: "con-abonos",
  AV006: "sin-ubicacion",
  AV007: "inventario-no-cuadra",
  AV008: "conciliacion",
  AV009: "clave-reusada",
  // La venta ya tiene devoluciones (0052): no se anula; se devuelve lo que falta.
  AV010: "con-devoluciones",
  // Factura de un pedido (0051): el pedido ya no está facturado, o su efectivo está en una liquidación por confirmar.
  PI001: "datos-invalidos",
  PI012: "estado-del-pedido",
  PI013: "liquidacion-por-confirmar",
  42501: "sin-permiso",
}

export class ErrorDeAnulacion extends Error {
  constructor(mensaje, motivo, codigo) {
    super(mensaje)
    this.name = "ErrorDeAnulacion"
    this.motivo = motivo
    this.codigo = codigo
  }
}

async function llamarAnulacion(funcion, argumentos, queHacia = "anular la venta") {
  const { data, error, status } = await supabase.rpc(funcion, argumentos)

  if (error) {
    const razon = MOTIVOS_DE_ANULACION[error.code]

    if (razon) {
      throw new ErrorDeAnulacion(error.message, razon, error.code)
    }

    if (clasificarError(error, status) === "red") {
      throw new ErrorDeAnulacion(
        "No hubo respuesta del servidor: revisa el historial antes de intentarlo de nuevo.",
        "sin-respuesta",
        error.code || ""
      )
    }

    fallo(error, queHacia)
  }

  return data
}

export const anularVenta = (ventaId, { motivo, tratamientoDinero = null, clave = null }) =>
  llamarAnulacion("anular_venta", { p_venta_id: ventaId, p_motivo: motivo, p_tratamiento_dinero: tratamientoDinero, p_clave_idempotencia: clave })

/*
  La factura de un pedido interubicación (0051, etapa C3). No devuelve la
  mercadería ni el dinero por su cuenta: el pedido queda cancelado y desde él
  se reciben los productos y se registran los reembolsos (C2a).
*/
export const anularFacturaDePedido = (ventaId, { motivo, clave }) =>
  llamarAnulacion("anular_factura_de_pedido", { p_venta_id: ventaId, p_motivo: motivo, p_clave_idempotencia: clave })

// La de un pedido consolidado (0061): lo mismo para todos sus envíos a la vez.
export const anularFacturaDeConsolidado = (ventaId, { motivo, clave }) =>
  llamarAnulacion("anular_factura_de_consolidado", { p_venta_id: ventaId, p_motivo: motivo, p_clave_idempotencia: clave })

/*
  Devoluciones después de facturar (0052, etapas C4 y C5). La base decide el
  valor, el ajuste del crédito, lo que queda a favor del cliente y quién puede;
  desde aquí viajan los productos, el motivo, dónde se recibieron y la clave.
  Mismos errores que anular: el mensaje de la base dice qué corregir.
*/
export const traerDevolucion = (ventaId) => llamarAnulacion("devolucion_de_venta", { p_venta: ventaId }, "cargar las devoluciones")

export const registrarDevolucion = (ventaId, { motivo, productos, ubicacionId = null, clave }) =>
  llamarAnulacion(
    "registrar_devolucion_de_venta",
    { p_venta: ventaId, p_motivo: motivo, p_productos: productos, p_ubicacion: ubicacionId, p_clave_idempotencia: clave },
    "registrar la devolución"
  )

export const registrarReembolsoDeVenta = (ventaId, { medio, importe, referencia = "", clave }) =>
  llamarAnulacion(
    "registrar_reembolso_de_venta",
    { p_venta: ventaId, p_medio: medio, p_importe: importe, p_referencia: referencia, p_clave_idempotencia: clave },
    "registrar el reembolso"
  )
