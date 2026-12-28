import { supabase } from "../supabase"
import { clasificarError } from "../sinConexion/clasificar"

/*
  Pedidos interubicación (0045): una ubicación entrega y otra factura.

  Todo pasa por funciones de la base. Desde aquí viajan solo la intención
  —destino, cliente, productos, cantidades, precio negociado, medios— y la
  clave del intento. El origen, los precios, los importes y la numeración los
  decide el servidor.

  Crear, revisar y facturar necesitan conexión: no hay versión sin conexión.
*/

const MOTIVOS = {
  PI001: "datos-invalidos",
  PI002: "sin-origen",
  PI003: "destino-invalido",
  PI004: "cliente-requerido",
  PI005: "clave-reusada",
  PI006: "producto-invalido",
  PI007: "stock-insuficiente",
  PI008: "no-facturable",
  PI009: "isv-obligatorio",
  PI010: "prima-invalida",
  PI011: "clave-reusada",
  PI012: "estado-no-permite",
  PI013: "liquidacion-registrada",
  PI014: "recepcion-invalida",
  PI015: "reembolso-invalido",
  LM001: "medios-invalidos",
  LM002: "medios-no-cuadran",
  LM007: "porcentaje-cambiado",
  LN001: "precio-negociado-invalido",
  PC001: "datos-invalidos",
  PC002: "no-facturable",
  PC003: "consolidado-incompatible",
  PC004: "estado-no-permite",
  PC005: "clave-reusada",
  PC006: "envio-por-resolver",
  PC007: "vencimiento-invalido",
  PC008: "consolidado-cambio",
  PC009: "actualizar-aplicacion",
  // Factura fuera del rango autorizado del CAI (0065).
  FS001: "fuera-de-rango-fiscal",
  // Factura fiscal con el CAI vencido (0065).
  FS002: "cai-vencido",
  // 0069: el total cambió con el carrito abierto (los precios del destino incluyen el ISV o dejaron de incluirlo).
  II002: "total-cambiado",
  42501: "sin-permiso",
}

const MENSAJE_DEL_PAGO_PARCIAL = "El pago parcial debe ser menor que el total del pedido. Si el cliente paga todo, envíalo al contado."

export class ErrorDePedido extends Error {
  constructor(mensaje, motivo, codigo) {
    super(mensaje)

    this.name = "ErrorDePedido"
    this.motivo = motivo
    this.codigo = codigo
  }
}

/*
  Los rechazos de negocio llevan el mensaje del motor, que ya dice qué hacer.
  Sin respuesta, la operación pudo hacerse o no: reintentar con la misma
  clave es seguro.
*/
async function llamar(funcion, argumentos, queHacia) {
  const { data, error, status } = await supabase.rpc(funcion, argumentos)

  if (!error) return data

  const motivo = MOTIVOS[error.code]

  // En la base se llama «prima»; en pantalla, «pago parcial».
  if (error.code === "PI010") throw new ErrorDePedido(MENSAJE_DEL_PAGO_PARCIAL, motivo, error.code)

  if (motivo) throw new ErrorDePedido(error.message, motivo, error.code)

  if (clasificarError(error, status) === "red") {
    throw new ErrorDePedido(
      `No hubo respuesta del servidor: ${queHacia} pudo haberse registrado o no. Reintentar es seguro.`,
      "sin-respuesta",
      error.code || ""
    )
  }

  console.error(`No se pudo ${queHacia}:`, error)

  throw new ErrorDePedido(`No se pudo ${queHacia}.`, "desconocido", error.code || "")
}

const numero = (valor) => (valor === null || valor === undefined ? null : Number(valor))

export const aPedidoDeApp = (fila) => ({
  id: fila.pedido_id,
  numero: fila.numero,
  estado: fila.estado,
  origenId: fila.origen_id,
  origen: fila.origen,
  destinoId: fila.destino_id,
  destino: fila.destino,
  cliente: fila.nombre_cliente,
  formaPago: fila.forma_pago,
  total: numero(fila.total),
  cobrado: numero(fila.cobrado),
  saldo: numero(fila.saldo),
  entregadoEn: fila.entregado_en,
  entregadoPor: fila.entregado_por || "",
  facturadoEn: fila.facturado_en || null,
  numeroFactura: fila.numero_factura || null,
  ventaId: fila.venta_id || null,
  leido: Boolean(fila.leido),
  // En la campanita, el rechazo que espera decisión.
  motivo: fila.motivo || "",
  rechazadoEn: fila.rechazado_en || null,
  // 0061: el pedido consolidado del envío y si sigue en él.
  consolidadoId: fila.consolidado_id || null,
  consolidado: fila.consolidado || null,
  enConsolidado: Boolean(fila.en_consolidado),
})

const aDetalleDeApp = (fila) => ({
  ...aPedidoDeApp(fila),
  subtotal: numero(fila.subtotal),
  isv: numero(fila.isv),
  tasaIsv: numero(fila.tasa_isv),
  cargo: numero(fila.cargo),
  tasaCargo: numero(fila.tasa_cargo),
  rtn: fila.rtn_comprador || "",
  fechaVencimiento: fila.fecha_vencimiento || null,
  nota: fila.nota || "",
  facturadoPor: fila.facturado_por || "",
  destinoEmiteFiscal: Boolean(fila.destino_emite_fiscal),
  // Un envío consolidado se factura con su consolidado, nunca solo.
  puedeFacturar: Boolean(fila.puede_facturar) && !fila.en_consolidado,
  puedeRechazar: Boolean(fila.puede_rechazar),
  puedeResolver: Boolean(fila.puede_resolver),
  puedeFacturarEnOrigen: Boolean(fila.puede_facturar_en_origen),
  facturaEnOrigen: Boolean(fila.factura_en_origen),
  bloqueoPorLiquidacion: fila.bloqueo_por_liquidacion || null,
  rechazo: fila.rechazo
    ? { motivo: fila.rechazo.motivo || "", usuario: fila.rechazo.usuario || "", ubicacion: fila.rechazo.ubicacion || "", fecha: fila.rechazo.fecha }
    : null,
  destinosParaReenviar: (fila.destinos_para_reenviar || []).map((d) => ({ id: d.id, nombre: d.nombre })),
  productos: (fila.productos || []).map((p) => ({
    id: p.producto_id,
    codigo: p.codigo || "",
    nombre: p.nombre,
    cantidad: Number(p.cantidad),
    precio: numero(p.precio),
    subtotal: numero(p.subtotal),
    precioGeneral: numero(p.precio_general),
    precioEspecial: numero(p.precio_especial),
    precioReferencia: numero(p.precio_referencia),
    motivoNegociacion: p.motivo_negociacion || null,
    negociadoPor: p.negociado_por || "",
    entregado: Number(p.entregado || 0),
  })),
  cobros: (fila.cobros || []).map((c) => ({
    medio: c.medio,
    monto: numero(c.monto),
    cargo: numero(c.cargo),
    tasa: numero(c.tasa),
    referencia: c.referencia || "",
    ubicacion: c.ubicacion || "",
    fecha: c.fecha,
  })),
  eventos: (fila.eventos || []).map((e) => ({
    tipo: e.tipo,
    usuario: e.usuario,
    motivo: e.motivo || "",
    fecha: e.fecha,
    ubicacion: e.ubicacion || "",
    rechazadoEn: e.rechazado_en || "",
    desde: e.desde || "",
    hacia: e.hacia || "",
  })),
})

/*
  Entrega en la ubicación del usuario y envía el pedido. `cobros`: al contado,
  los medios del total; a crédito, el pago parcial («prima» en la base) o nada.
  Con `consolidadoId` o `pedidoBaseId` (0061), el envío se agrega en la misma
  operación a ese pedido consolidado, o junta un consolidado con ese pedido.
*/
export async function entregarPedido(pedido, clave) {
  const agregar = pedido.consolidadoId || pedido.pedidoBaseId
  const data = await llamar(
    agregar ? "entregar_envio" : "entregar_pedido",
    {
      ...(agregar ? { p_consolidado: pedido.consolidadoId || null, p_pedido_base: pedido.pedidoBaseId || null } : {}),
      p_destino: pedido.destinoId,
      p_cliente_id: pedido.clienteId,
      p_items: pedido.items.map((item) => ({
        producto_id: item.productId,
        cantidad: Number(item.qty),
        ...(item.precioNegociado === undefined
          ? {}
          : { precio_negociado: item.precioNegociado, motivo_negociacion: item.motivoNegociacion || null }),
      })),
      p_forma_pago: pedido.formaPago,
      p_cobros: pedido.cobros || [],
      p_con_isv: pedido.conIsv !== false,
      p_fecha_vencimiento: pedido.formaPago === "credito" ? pedido.fechaVencimiento || null : null,
      p_rtn_comprador: pedido.rtn || null,
      p_nota: pedido.nota || "",
      p_clave_idempotencia: clave,
      // 0069: el total que vio quien entrega, si el destino es fiscal. La base rechaza otro.
      ...(typeof pedido.totalVisto === "number" ? { p_total_visto: pedido.totalVisto } : {}),
    },
    "entregar el pedido"
  )

  return { ...aPedidoDeApp(data), repetido: Boolean(data.repetido) }
}

/*
  El cliente de un pedido es de la cartera de la ubicación que factura (0059). La base
  da la cartera activa de ese destino a quien puede enviarle pedidos (0060): solo nombre,
  RTN y teléfono, con la forma de los clientes de la aplicación para el selector.
*/
export async function traerClientesParaPedido(destinoId) {
  const filas = await llamar("clientes_para_pedido", { p_destino: destinoId }, "cargar los clientes de la ubicación que factura")

  return (filas || []).map((fila) => ({
    id: fila.id,
    name: fila.nombre,
    rtn: fila.rtn || "",
    phone: fila.telefono || "",
    address: "",
    email: "",
  }))
}

/* { productoId: precio } especiales del cliente que valen en el destino (0060). */
export async function traerPreciosDePedido(clienteId, destinoId) {
  const precios = await llamar(
    "precios_de_pedido",
    { p_cliente: clienteId, p_destino: destinoId },
    "cargar los precios del cliente en la ubicación que factura"
  )

  return Object.fromEntries(Object.entries(precios || {}).map(([producto, precio]) => [producto, Number(precio)]))
}

export async function facturarPedido(pedidoId) {
  const data = await llamar("facturar_pedido", { p_pedido: pedidoId }, "facturar el pedido")

  return { ...aPedidoDeApp(data), yaFacturado: Boolean(data.ya_facturado), esFiscal: Boolean(data.es_fiscal) }
}

/*
  Rechazar (destino) y resolver (origen), etapa C1: antes de facturar, sin tocar
  inventario, cobros ni liquidaciones. La clave es la del intento: un reintento
  sin respuesta con la misma clave devuelve lo que ya se hizo.
*/
export async function rechazarPedido(pedidoId, motivo, clave) {
  const data = await llamar("rechazar_pedido", { p_pedido: pedidoId, p_motivo: motivo, p_clave_idempotencia: clave }, "rechazar el pedido")

  return { ...aPedidoDeApp(data), repetido: Boolean(data.repetido) }
}

// `decision`: "reenviar" (con `destinoId`) o "facturar_en_origen", que emite la factura en la misma operación.
export async function resolverPedido(pedidoId, { decision, destinoId = null, nota = "" }, clave) {
  const data = await llamar(
    "resolver_pedido",
    {
      p_pedido: pedidoId,
      p_decision: decision,
      p_destino: decision === "reenviar" ? destinoId : null,
      p_nota: nota,
      p_clave_idempotencia: clave,
    },
    decision === "reenviar" ? "enviar el pedido a otra ubicación" : "facturar el pedido"
  )

  return { ...aPedidoDeApp(data), repetido: Boolean(data.repetido) }
}

/*
  Cancelar antes de facturar (0049, etapa C2a). Tres hechos aparte: la
  cancelación, los productos que vuelven y el dinero que se devuelve. Los dos
  últimos pueden ir con la cancelación o registrarse después.

  Desde la 0050 (C2b): solo una liquidación por confirmar bloquea cancelar o
  devolver efectivo; el administrador puede devolverlo desde otra ubicación,
  y el pedido cancelado dice quién le debe a quién.
*/
const aCancelacionDeApp = (fila) => ({
  puedeCancelar: Boolean(fila.puede_cancelar),
  puedeRegistrar: Boolean(fila.puede_registrar),
  esAdmin: Boolean(fila.es_admin),
  bloqueoPorLiquidacion: fila.bloqueo_por_liquidacion || null,
  bloqueoDeReembolsos: fila.bloqueo_de_reembolsos || null,
  cancelacion: fila.cancelacion
    ? {
        motivo: fila.cancelacion.motivo,
        usuario: fila.cancelacion.usuario,
        fecha: fila.cancelacion.fecha,
        principal: numero(fila.cancelacion.principal),
        cargo: numero(fila.cancelacion.cargo),
        // «facturado»: se canceló al anular su factura (0051).
        estadoAnterior: fila.cancelacion.estado_anterior || "",
      }
    : null,
  productos: (fila.productos || []).map((p) => ({
    id: p.producto_id,
    nombre: p.nombre,
    entregado: Number(p.entregado),
    buenEstado: Number(p.buen_estado),
    danado: Number(p.danado),
    pendiente: Number(p.pendiente),
  })),
  dinero: (fila.dinero || []).map((d) => ({
    medio: d.medio,
    monto: numero(d.monto),
    cargo: numero(d.cargo),
    total: numero(d.total),
    devuelto: numero(d.devuelto),
    pendiente: numero(d.pendiente),
  })),
  recepciones: (fila.recepciones || []).map((r) => ({
    ubicacion: r.ubicacion,
    enOtraUbicacion: Boolean(r.en_otra_ubicacion),
    nota: r.nota || "",
    usuario: r.usuario,
    fecha: r.fecha,
    productos: (r.productos || []).map((p) => ({ nombre: p.nombre, cantidad: Number(p.cantidad), condicion: p.condicion })),
  })),
  reembolsos: (fila.reembolsos || []).map((r) => ({
    medio: r.medio,
    importe: numero(r.importe),
    ubicacion: r.ubicacion || "",
    referencia: r.referencia || "",
    usuario: r.usuario,
    fecha: r.fecha,
    enOtraUbicacion: Boolean(r.en_otra_ubicacion),
  })),
  ubicacionesParaRecibir: (fila.ubicaciones_para_recibir || []).map((u) => ({ id: u.id, nombre: u.nombre, otra: Boolean(u.otra) })),
  ubicacionesParaReembolsar: (fila.ubicaciones_para_reembolsar || []).map((u) => ({ id: u.id, nombre: u.nombre, otra: Boolean(u.otra) })),
  puedeReembolsarElectronico: Boolean(fila.puede_reembolsar_electronico),
  obligaciones: (fila.obligaciones || []).map((o) => ({
    debe: o.debe,
    recibe: o.recibe,
    monto: numero(o.monto),
    porConfirmar: numero(o.por_confirmar),
    liquidado: numero(o.liquidado),
    pendiente: numero(o.pendiente),
  })),
})

export async function traerCancelacion(pedidoId) {
  return aCancelacionDeApp(await llamar("cancelacion_de_pedido", { p_pedido: pedidoId }, "cargar la cancelación"))
}

const aRecepcionDeServidor = (recepcion) =>
  recepcion
    ? {
        ubicacion_id: recepcion.ubicacionId,
        nota: recepcion.nota || "",
        productos: recepcion.productos.map((p) => ({ producto_id: p.productoId, cantidad: p.cantidad, condicion: p.condicion })),
      }
    : null

const aReembolsoDeServidor = (r) => ({ medio: r.medio, importe: r.importe, ubicacion_id: r.ubicacionId || null, referencia: r.referencia || "" })

// `recepcion`: {ubicacionId, nota, productos: [{productoId, cantidad, condicion}]} o null; `reembolsos`: [{medio, importe, ubicacionId, referencia}].
export async function cancelarPedido(pedidoId, { motivo, recepcion = null, reembolsos = [] }, clave) {
  const data = await llamar(
    "cancelar_pedido",
    {
      p_pedido: pedidoId,
      p_motivo: motivo,
      p_recepcion: aRecepcionDeServidor(recepcion),
      p_reembolsos: reembolsos.map(aReembolsoDeServidor),
      p_clave_idempotencia: clave,
    },
    "cancelar el pedido"
  )

  return { ...aPedidoDeApp(data), repetido: Boolean(data.repetido) }
}

export async function recibirProductosDelPedido(pedidoId, recepcion, clave) {
  const r = aRecepcionDeServidor(recepcion)
  const data = await llamar(
    "registrar_recepcion_de_pedido",
    { p_pedido: pedidoId, p_ubicacion: r.ubicacion_id, p_productos: r.productos, p_nota: r.nota, p_clave_idempotencia: clave },
    "registrar los productos recibidos"
  )

  return { repetido: Boolean(data.repetido) }
}

export async function reembolsarAlCliente(pedidoId, reembolso, clave) {
  const r = aReembolsoDeServidor(reembolso)
  const data = await llamar(
    "registrar_reembolso_de_pedido",
    { p_pedido: pedidoId, p_medio: r.medio, p_importe: r.importe, p_ubicacion: r.ubicacion_id, p_referencia: r.referencia, p_clave_idempotencia: clave },
    "registrar el reembolso"
  )

  return { repetido: Boolean(data.repetido) }
}

export async function traerBandeja({ vista = "recibidos", estado = "pendiente" } = {}) {
  const data = await llamar("bandeja_de_pedidos", { p_vista: vista, p_estado: estado }, "cargar los pedidos")

  return (data || []).map(aPedidoDeApp)
}

export async function traerDetalleDePedido(pedidoId) {
  return aDetalleDeApp(await llamar("detalle_de_pedido", { p_pedido: pedidoId }, "cargar el pedido"))
}

export async function marcarPedidoLeido(pedidoId) {
  await llamar("marcar_pedido_leido", { p_pedido: pedidoId }, "marcar el aviso como leído")
}

export async function traerAvisosDePedidos() {
  const data = await llamar("avisos_de_pedidos", {}, "consultar los avisos")

  return {
    pendientes: Number(data?.pendientes || 0),
    sinLeer: Number(data?.sin_leer || 0),
    porResolver: Number(data?.por_resolver || 0),
    porResolverSinLeer: Number(data?.por_resolver_sin_leer || 0),
    ultimos: (data?.ultimos || []).map(aPedidoDeApp),
  }
}

export const ESTADOS_DE_PEDIDO = {
  pendiente: "Pendiente de facturar",
  facturado: "Facturado",
  por_resolver: "Por resolver",
  cancelado: "Cancelado",
}

/*
  Pedidos consolidados (0061): varios envíos del mismo cliente y destino, una factura.
  Lo que ve cada quien lo decide la base (D3): un origen recibe solo número, fecha,
  cantidad de envíos y orígenes de lo ajeno.
*/
export async function traerPedidosAbiertos(destinoId, clienteId) {
  const data = await llamar("consolidados_abiertos", { p_destino: destinoId, p_cliente: clienteId }, "cargar los pedidos abiertos del cliente")

  return {
    consolidados: (data?.consolidados || []).map((c) => ({
      tipo: "consolidado",
      id: c.consolidado_id,
      numero: c.numero,
      fecha: c.creado_en,
      envios: Number(c.envios || 0),
      origenes: c.origenes || [],
      conIsv: Boolean(c.con_isv),
    })),
    pedidos: (data?.pedidos || []).map((p) => ({
      tipo: "pedido",
      id: p.pedido_id,
      numero: p.numero,
      fecha: p.entregado_en,
      envios: 1,
      origenes: [p.origen],
      conIsv: Boolean(p.con_isv),
    })),
  }
}

const aConsolidadoDeApp = (fila) => ({
  id: fila.consolidado_id,
  numero: fila.numero,
  estado: fila.estado,
  creadoEn: fila.creado_en,
  creadoPor: fila.creado_por || "",
  envios: Number(fila.envios || 0),
  origenes: fila.origenes || [],
  completo: Boolean(fila.completo),
  cliente: fila.nombre_cliente || "",
  destinoId: fila.destino_id || null,
  destino: fila.destino || "",
  total: numero(fila.total),
  cobrado: numero(fila.cobrado),
  saldo: numero(fila.saldo),
  formaPago: fila.forma_pago || null,
  bloqueado: Boolean(fila.bloqueado),
  numeroFactura: fila.numero_factura || null,
})

const aDetalleDeConsolidadoDeApp = (fila) => ({
  ...aConsolidadoDeApp(fila),
  facturadoEn: fila.facturado_en || null,
  facturadoPor: fila.facturado_por || "",
  cerradoEn: fila.cerrado_en || null,
  canceladoEn: fila.cancelado_en || null,
  ventaId: fila.venta_id || null,
  estadoFactura: fila.estado_factura || null,
  cuentas: fila.cuentas
    ? {
        envios: Number(fila.cuentas.envios || 0),
        subtotal: numero(fila.cuentas.subtotal),
        isv: numero(fila.cuentas.isv),
        total: numero(fila.cuentas.total),
        cobrado: numero(fila.cuentas.cobrado),
        saldo: numero(fila.cuentas.saldo),
        cargo: numero(fila.cuentas.cargo),
        formaPago: fila.cuentas.forma_pago,
        vencimientoSugerido: fila.cuentas.vencimiento_sugerido || null,
        bloqueos: (fila.cuentas.bloqueos || []).map((b) => ({ id: b.pedido_id, numero: b.numero, estado: b.estado })),
      }
    : null,
  saldoFactura: fila.dinero ? numero(fila.dinero.saldo) : null,
  puedeCerrar: Boolean(fila.puede_cerrar),
  puedeFacturar: Boolean(fila.puede_facturar),
  puedeCancelar: Boolean(fila.puede_cancelar),
  lista: (fila.lista || []).map((e) => ({
    ...aPedidoDeApp(e),
    activo: Boolean(e.activo),
    motivoRetiro: e.motivo_retiro || null,
    agregadoEn: e.agregado_en,
    agregadoPor: e.agregado_por || "",
    fechaVencimiento: e.fecha_vencimiento || null,
    productos: (e.productos || []).map((p) => ({
      id: p.producto_id,
      codigo: p.codigo || "",
      nombre: p.nombre,
      cantidad: Number(p.cantidad),
      precio: numero(p.precio),
      subtotal: numero(p.subtotal),
    })),
  })),
})

export async function traerBandejaDeConsolidados(estado = "abierto") {
  const data = await llamar("bandeja_de_consolidados", { p_estado: estado }, "cargar los pedidos consolidados")

  return (data || []).map(aConsolidadoDeApp)
}

export async function traerDetalleDeConsolidado(consolidadoId) {
  return aDetalleDeConsolidadoDeApp(await llamar("detalle_de_consolidado", { p_consolidado: consolidadoId }, "cargar el pedido consolidado"))
}

export async function cerrarConsolidado(consolidadoId) {
  return aDetalleDeConsolidadoDeApp(await llamar("cerrar_consolidado", { p_consolidado: consolidadoId }, "cerrar el pedido consolidado"))
}

export async function facturarConsolidado(consolidadoId, fechaVencimiento = null) {
  const data = await llamar(
    "facturar_consolidado",
    { p_consolidado: consolidadoId, p_fecha_vencimiento: fechaVencimiento || null },
    "facturar el pedido consolidado"
  )

  // es_fiscal solo viene cuando se emite ahora; en una repetición queda en null.
  return {
    ...aDetalleDeConsolidadoDeApp(data),
    yaFacturado: Boolean(data.ya_facturado),
    esFiscal: typeof data.es_fiscal === "boolean" ? data.es_fiscal : null,
  }
}

export async function cancelarConsolidado(consolidadoId, motivo, clave) {
  return aDetalleDeConsolidadoDeApp(
    await llamar(
      "cancelar_consolidado",
      { p_consolidado: consolidadoId, p_motivo: motivo, p_envios: [], p_clave_idempotencia: clave },
      "cancelar el pedido consolidado"
    )
  )
}

export const ESTADOS_DE_CONSOLIDADO = {
  abierto: "Abierto",
  cerrado: "Cerrado",
  facturado: "Facturado",
  cancelado: "Cancelado",
}
