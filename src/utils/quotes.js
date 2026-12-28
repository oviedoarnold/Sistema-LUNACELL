import { calculateCartSubtotal, hasEnoughStock } from "./cart"
import { crearId } from "./ids"
import { precioSinIsv, totalesConIsvIncluido } from "./isvIncluido"

export const VIGENTE = "vigente"
export const POR_VENCER = "por-vencer"
export const VENCIDA = "vencida"
export const SIN_VIGENCIA = "sin-vigencia"

export const DIAS_PARA_AVISAR_VENCIMIENTO = 3

export function buildQuoteNumber(sequence) {
  return `COT-${String(sequence).padStart(5, "0")}`
}

export function createQuoteId() {
  return crearId("Q")
}

export function getQuoteItemQuantity(item) {
  return Number(item?.quantity ?? item?.qty ?? 0)
}

/*
  `pricesIncludeTax` (0069): en la ubicación cuyos precios ya traen el ISV, el
  ISV se saca del precio, con la misma regla que la venta.
*/
export function calculateQuoteTotals(items, { includeTax, taxRate, pricesIncludeTax = false }) {
  const rate = Number(taxRate) || 0

  if (pricesIncludeTax && rate > 0) {
    const { subtotal, tax, total } = totalesConIsvIncluido(
      (items || []).map((item) => ({ precio: item.price, cantidad: getQuoteItemQuantity(item) })),
      rate
    )

    return { subtotal, tax, taxRate: rate, total }
  }

  const subtotal = calculateCartSubtotal(
    (items || []).map((item) => ({
      price: item.price,
      quantity: getQuoteItemQuantity(item),
    }))
  )

  const tax = includeTax ? subtotal * (rate / 100) : 0

  return { subtotal, tax, taxRate: rate, total: subtotal + tax }
}

function startOfDay(date) {
  const copy = new Date(date)
  copy.setHours(0, 0, 0, 0)

  return copy
}

export function getDaysUntilExpiry(validity, today = new Date()) {
  if (!validity) {
    return null
  }

  const expiry = new Date(`${validity}T00:00:00`)

  if (Number.isNaN(expiry.getTime())) {
    return null
  }

  const millisecondsPerDay = 24 * 60 * 60 * 1000

  return Math.round(
    (startOfDay(expiry) - startOfDay(today)) / millisecondsPerDay
  )
}

export function getQuoteStatus(quote, today = new Date()) {
  const daysLeft = getDaysUntilExpiry(quote?.validity, today)

  if (daysLeft === null) {
    return { code: SIN_VIGENCIA, daysLeft: null, label: "Sin vigencia" }
  }

  if (daysLeft < 0) {
    return { code: VENCIDA, daysLeft, label: "Vencida" }
  }

  if (daysLeft === 0) {
    return { code: POR_VENCER, daysLeft, label: "Vence hoy" }
  }

  if (daysLeft <= DIAS_PARA_AVISAR_VENCIMIENTO) {
    return {
      code: POR_VENCER,
      daysLeft,
      label: `Vence en ${daysLeft} ${daysLeft === 1 ? "día" : "días"}`,
    }
  }

  return { code: VIGENTE, daysLeft, label: "Vigente" }
}

export function isQuoteExpired(quote, today = new Date()) {
  return getQuoteStatus(quote, today).code === VENCIDA
}

export function filterQuotesBySearchText(quotes, searchText) {
  const query = String(searchText || "").trim().toLowerCase()

  return (quotes || []).filter((quote) =>
    [quote.clientName, quote.quoteNumber]
      .filter(Boolean)
      .join(" ")
      .toLowerCase()
      .includes(query)
  )
}

/*
  Un renglón del carrito como renglón de la cotización. Con `tasaIncluida` (los
  precios de la ubicación ya traen el ISV, 0069) el renglón muestra el precio sin
  ISV, como la factura, y guarda el final en `finalPrice` para facturarla después
  al mismo precio.
*/
export function lineaDeCotizacion(item, tasaIncluida = null) {
  const final = Number(item.price || 0)
  const cantidad = Number(item.quantity || 0)
  const incluida = typeof tasaIncluida === "number"
  const price = incluida ? precioSinIsv(final, tasaIncluida) : final

  return {
    productId: item.id,
    id: item.id,
    code: item.code || "",
    name: item.name,
    category: item.category || "",
    price,
    qty: cantidad,
    quantity: cantidad,
    subtotal: incluida ? Math.round(price * 100 * cantidad) / 100 : price * cantidad,
    ...(incluida ? { finalPrice: final } : {}),
  }
}

export function convertQuoteToCartLines(quote) {
  return (quote?.items || []).map((item) => ({
    id: item.productId ?? item.id,
    code: item.code || "",
    name: item.name,
    category: item.category || "",
    // Con el ISV incluido (0069), al carrito vuelve el precio final.
    price: Number(item.finalPrice ?? item.price ?? 0),
    quantity: getQuoteItemQuantity(item),
  }))
}

export function buildSaleDraftFromQuote(quote) {
  if (!quote) {
    return null
  }

  return {
    quoteId: quote.id,
    quoteNumber: quote.quoteNumber,
    clientId: quote.clientId || null,
    clientName: quote.clientName || "",
    rtn: quote.rtn || "",
    cart: convertQuoteToCartLines(quote),
  }
}

/*
  Qué renglones de la cotización no se podrían servir hoy. Es informativo:
  una cotización es una oferta y no reserva inventario, así que el usuario
  puede pasar al punto de venta de todos modos.

  `existenciaDe` dice cuánto hay en la ubicación desde la que se va a
  facturar: la operativa de quien convierte, que es de donde descontará
  la venta. No el total del catálogo, que suma todas las ubicaciones.
*/
export function findUnavailableItems(cartLines, products, existenciaDe) {
  return (cartLines || []).reduce((unavailable, line) => {
    const product = (products || []).find(
      (candidate) => String(candidate.id) === String(line.id)
    )

    if (!product) {
      return [...unavailable, { name: line.name, reason: "no-existe" }]
    }

    const disponible = existenciaDe(product)

    if (!hasEnoughStock(line.quantity, disponible)) {
      return [
        ...unavailable,
        {
          name: line.name,
          reason: "stock-insuficiente",
          requested: line.quantity,
          available: disponible,
        },
      ]
    }

    return unavailable
  }, [])
}
