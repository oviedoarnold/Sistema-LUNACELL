/*
  La cuenta por cobrar de un cliente.

  Un cliente que debe cuatro facturas no tiene cuatro deudas: tiene una. El
  historial las muestra sueltas porque ahí lo que importa es cada documento;
  aquí lo que importa es a quién hay que cobrarle y cuánto.

  No hay nada que guardar: la deuda se calcula. Una columna con el saldo
  acumulado del cliente se desincroniza el día que alguien anule una
  factura, y entonces habría dos respuestas distintas a la misma pregunta.

  El saldo de cada factura sale de getSaleBalance, el mismo que usan el
  historial y el panel, para que las tres pantallas no puedan contradecirse.
*/

import { getSaleBalance, getSalePaid, isCreditSale } from "./salesUtils"

/*
  Una factura anulada no se debe.

  getSaleBalance no lo mira —solo distingue crédito de contado— porque nació
  cuando el historial no tenía anulaciones, y cambiarlo hoy tocaría también
  el panel. Así que el filtro va aquí, que es donde se decide qué entra en
  una cuenta por cobrar. Queda anotado como deuda: el «Saldo por cobrar» del
  historial y el panel sí contarían una anulada a crédito.
*/
function cuentaParaLaDeuda(venta) {
  return (
    isCreditSale(venta) &&
    venta?.status !== "anulada" &&
    getSaleBalance(venta) > 0
  )
}

/*
  Las facturas que forman la deuda, de la más antigua a la más reciente.

  Es el mismo orden en que el motor las va a cobrar, así que la pantalla
  enseña el reparto en el orden en que va a ocurrir sin tener que
  calcularlo: la primera de la lista es la primera que se paga.
*/
function porAntiguedad(una, otra) {
  if (una.timestamp !== otra.timestamp) {
    return una.timestamp - otra.timestamp
  }

  return Number(una.correlativo || 0) - Number(otra.correlativo || 0)
}

function aFacturaPendiente(venta) {
  return {
    tipo: "factura",
    clave: venta.id,
    ventaId: venta.id,
    numero: venta.invoiceNumber,
    correlativo: Number(venta.correlativo || 0),
    fecha: venta.date,
    isoDate: venta.isoDate,
    timestamp: venta.timestamp,
    vencimiento: venta.dueDate || null,
    // Dónde se vendió: decide si un abono que la cubre cobra el porcentaje adicional (0067).
    ubicacionId: venta.locationId || null,
    total: Number(venta.total || 0),
    abonado: getSalePaid(venta),
    saldo: getSaleBalance(venta),
  }
}

/*
  Un saldo inicial (0058) con algo pendiente: deuda de antes de LUNACELL. Se cobra
  antes que cualquier factura, y entre saldos, por fecha de corte e id: el mismo
  orden que registrar_pago_cliente().
*/
const debeSaldoInicial = (saldo) => saldo?.estado === "vigente" && Number(saldo.pendiente) > 0

function porFechaDeCorte(uno, otro) {
  const fecha = String(uno.fechaCorte).localeCompare(String(otro.fechaCorte))

  return fecha !== 0 ? fecha : String(uno.id).localeCompare(String(otro.id))
}

const aSaldoPendiente = (saldo) => ({
  tipo: "saldo_inicial",
  clave: saldo.id,
  saldoInicialId: saldo.id,
  numero: "Saldo inicial",
  fechaCorte: saldo.fechaCorte,
  referencia: saldo.referencia,
  ubicacionId: saldo.ubicacionId,
  total: saldo.monto,
  abonado: saldo.abonado,
  saldo: saldo.pendiente,
})

/*
  Agrupa por cliente y devuelve una cuenta por cada uno que deba algo.

  Se agrupa por clientId y no por nombre: dos clientes pueden llamarse
  igual, y cobrarle a uno el saldo del otro no es un error de presentación.
  Toda venta a crédito tiene cliente —la base lo exige con un check—, así
  que no hace falta un grupo para los que no lo tengan.
*/
export function cuentasPorCobrar(ventas = [], clientes = [], saldosIniciales = []) {
  const porCliente = new Map()
  const saldosPorCliente = new Map()

  for (const venta of ventas) {
    if (!cuentaParaLaDeuda(venta)) continue

    const clienteId = venta.clientId

    if (!clienteId) continue

    if (!porCliente.has(clienteId)) {
      porCliente.set(clienteId, [])
    }

    porCliente.get(clienteId).push(venta)
  }

  // Un cliente que solo debe su saldo inicial también tiene cuenta, sin facturas.
  for (const saldo of saldosIniciales) {
    if (!debeSaldoInicial(saldo)) continue

    if (!porCliente.has(saldo.clienteId)) porCliente.set(saldo.clienteId, [])
    if (!saldosPorCliente.has(saldo.clienteId)) saldosPorCliente.set(saldo.clienteId, [])

    saldosPorCliente.get(saldo.clienteId).push(saldo)
  }

  const fichaDe = new Map(
    clientes.map((cliente) => [cliente.id, cliente])
  )

  const cuentas = []

  for (const [clienteId, suyas] of porCliente) {
    const facturas = suyas.sort(porAntiguedad).map(aFacturaPendiente)
    const saldos = (saldosPorCliente.get(clienteId) || []).sort(porFechaDeCorte).map(aSaldoPendiente)
    const ficha = fichaDe.get(clienteId)
    const sumar = (lista) => redondear(lista.reduce((suma, x) => suma + x.saldo, 0))

    cuentas.push({
      clienteId,

      /*
        El nombre sale de la ficha del cliente cuando existe, y si no, del
        que quedó copiado dentro de la factura. Ese segundo es el que se
        imprimió, así que sirve de respaldo aunque la ficha se haya
        renombrado después.
      */
      nombre: ficha?.name || suyas[0]?.clientName || "Cliente",
      rtn: ficha?.rtn || suyas[0]?.rtn || "",
      telefono: ficha?.phone || "",

      deudaTotal: sumar([...saldos, ...facturas]),

      saldoInicialPendiente: sumar(saldos),
      deudaDeFacturas: sumar(facturas),
      facturasPendientes: facturas.length,

      /* La factura más antigua: después de los saldos iniciales, es la primera que se cobra. */
      masAntigua: facturas[0] || null,

      saldosIniciales: saldos,
      facturas,

      // Todo lo que se debe, en el orden en que se cobra.
      obligaciones: [...saldos, ...facturas],
    })
  }

  /*
    Primero quien más debe. Es el orden en que alguien que cobra quiere
    verlas, y con el nombre como desempate la lista no baila entre recargas
    cuando dos clientes deben lo mismo.
  */
  return cuentas.sort((una, otra) => {
    if (otra.deudaTotal !== una.deudaTotal) {
      return otra.deudaTotal - una.deudaTotal
    }

    return una.nombre.localeCompare(otra.nombre, "es")
  })
}

function redondear(valor) {
  return Math.round(Number(valor || 0) * 100) / 100
}

export function deudaTotalDeLasCuentas(cuentas = []) {
  return redondear(
    cuentas.reduce((suma, cuenta) => suma + cuenta.deudaTotal, 0)
  )
}

/*
  Lo que se le aplicaría a cada factura si el pago entrara ahora.

  Es la misma regla que corre en el motor —los saldos iniciales primero y
  después la factura más vieja, hasta donde alcance—, pero calculada aquí solo para enseñarla antes de
  confirmar. No decide nada: el reparto que vale es el que devuelve
  registrar_pago_cliente(), y la pantalla muestra ese cuando llega.

  Se llama "previa" a propósito, para que nadie la confunda con el reparto.
*/
export function previaDelReparto(obligaciones = [], monto) {
  let restante = redondear(monto)

  if (!Number.isFinite(restante) || restante <= 0) {
    return []
  }

  const previa = []

  for (const obligacion of obligaciones) {
    if (restante <= 0) break

    const aplicado = Math.min(restante, obligacion.saldo)

    if (aplicado <= 0) continue

    previa.push({
      tipo: obligacion.tipo || "factura",
      clave: obligacion.clave ?? obligacion.ventaId,
      ventaId: obligacion.ventaId ?? null,
      ubicacionId: obligacion.ubicacionId ?? null,
      numero: obligacion.numero,
      aplicado: redondear(aplicado),
      saldoAnterior: obligacion.saldo,
      saldoPosterior: redondear(obligacion.saldo - aplicado),
    })

    restante = redondear(restante - aplicado)
  }

  return previa
}
