import { aVentaDeApp } from "../lib/api/ventas"

/*
  Una factura fiscal de prueba, armada como la arma la aplicación: una fila
  de la base pasada por aVentaDeApp con los datos de la empresa. Todos los
  datos son ficticios: el CAI, el RTN, el rango y el cliente no son de nadie.
*/

export const EMPRESA_FICTICIA = {
  id: "empresa-ficticia",
  name: "Tienda de Prueba",
  razonSocial: "Comercial Ficticia S. de R.L.",
  address: "Barrio Ejemplo, 3 calle, frente al parque. Ciudad de Prueba",
  phone: "0000-0000",
  correo: "ventas@ejemplo.test",
  currency: "L",
  taxRate: 15,
  fiscal: {
    rtn: "00000000000000",
    cai: "AAAAAA-BBBBBB-CCCCCC-DDDDDD-EEEEEE-00",
    establecimiento: "000",
    puntoEmision: "001",
    tipoDocumento: "01",
    rangoDesde: "0000010100000001",
    rangoHasta: "0000010100009999",
    fechaLimiteEmision: "2099-12-31",
  },
}

export const NOMBRE_LARGO =
  "CARGADOR ORIGINAL DE CARGA RÁPIDA CON CABLE USB TIPO C DE DOS METROS REFORZADO PARA TELÉFONOS Y TABLETAS DE VARIAS MARCAS"

export function renglonesDePrueba(cantidad, { precio = 60, nombre = null } = {}) {
  return Array.from({ length: cantidad }, (_, i) => ({
    id: `d${i + 1}`,
    producto_id: `p${i + 1}`,
    codigo: `CAB-${String(i + 1).padStart(3, "0")}`,
    nombre: nombre || `Producto de prueba ${i + 1}`,
    cantidad: 10,
    precio,
    subtotal: Math.round(10 * precio * 100) / 100,
  }))
}

export function filaDeFactura({
  renglones = renglonesDePrueba(3),
  formaPago = "contado",
  estado = formaPago === "credito" ? "pendiente" : "pagada",
  abonos = [],
  cargo = 0,
  tasaCargo = null,
  subtotal = null,
  isv = null,
  total = null,
  extra = {},
} = {}) {
  const base = subtotal ?? Math.round(renglones.reduce((s, r) => s + r.subtotal, 0) * 100) / 100
  const impuesto = isv ?? Math.round(base * 15) / 100

  return {
    id: "venta-ficticia",
    numero_factura: "000-001-01-00000777",
    correlativo: 777,
    fecha: "2026-12-26T16:30:00Z",
    usuario_nombre: "Vendedora de Prueba",
    cliente_id: "cliente-ficticio",
    nombre_cliente: "Cliente de Prueba",
    rtn_comprador: "11111111111111",
    detalle_venta: renglones,
    abonos,
    subtotal: base,
    isv: impuesto,
    tasa_isv: 15,
    total: total ?? Math.round((base + impuesto) * 100) / 100,
    cargo_por_medio: cargo,
    tasa_cargo: tasaCargo,
    forma_pago: formaPago,
    fecha_vencimiento: formaPago === "credito" ? "2027-01-25" : null,
    estado,
    ubicacion_id: "tienda",
    es_fiscal: true,
    cai_emision: EMPRESA_FICTICIA.fiscal.cai,
    rango_desde_emision: 10100000001,
    rango_hasta_emision: 10100009999,
    fecha_limite_emision_emision: "2099-12-31",
    ...extra,
  }
}

export const facturaDePrueba = (opciones, empresa = EMPRESA_FICTICIA) => aVentaDeApp(filaDeFactura(opciones), empresa)

// El mismo tipo de venta en una ubicación sin numeración: documento interno.
export const documentoInternoDePrueba = (opciones, empresa = EMPRESA_FICTICIA) =>
  aVentaDeApp(
    filaDeFactura({
      ...opciones,
      extra: {
        numero_factura: "INT-000045",
        ubicacion_id: "bodega",
        es_fiscal: false,
        cai_emision: "",
        rango_desde_emision: null,
        rango_hasta_emision: null,
        fecha_limite_emision_emision: null,
        ...opciones?.extra,
      },
    }),
    empresa
  )
